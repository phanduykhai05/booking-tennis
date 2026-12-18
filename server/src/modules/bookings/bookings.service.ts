import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import {
  bookingSourceToApi,
  bookingStatusToApi,
  paymentStatusToApi,
} from '../../common/api-mapping';
import {
  formatMinutes,
  nowMinuteInAppTimezone,
  overlaps,
  toDateString,
  toDbDate,
  todayInAppTimezone,
} from '../../common/date.util';
import { PrismaService } from '../../common/prisma/prisma.service';
import { randomCode } from '../../common/random-code';
import type { Prisma, PriceRule } from '../../generated/prisma/client';
import type { BookingSlotDto, CreateBookingDto } from './dto/booking.dto';

type BookingWithRelations = Prisma.BookingGetPayload<{
  include: { court: true; venue: true };
}>;

/** Số khung online chưa thanh toán một tài khoản được giữ cùng lúc, để một người không chiếm cả sân. */
const maxPendingOnlineBookings = 10;

export const buildBookingCode = (date: string) =>
  `TH${date.replaceAll('-', '').slice(2)}${randomCode(4)}`;

/** Có hai khung nào trong cùng request chồng nhau trên cùng một sân không (DB chưa có chúng). */
export const hasOverlappingSlots = (slots: BookingSlotDto[]) =>
  slots.some((slot, index) =>
    slots.some(
      (other, otherIndex) =>
        otherIndex > index &&
        other.courtId === slot.courtId &&
        overlaps(
          slot.startMinute,
          slot.endMinute,
          other.startMinute,
          other.endMinute,
        ),
    ),
  );

/** Giá cộng dồn theo từng slot, rơi vào khung giá nào thì tính theo khung đó. */
export function calculatePrice(
  priceRules: Pick<PriceRule, 'endMinute' | 'pricePerHour' | 'startMinute'>[],
  hourlyRate: number,
  startMinute: number,
  endMinute: number,
  slotMinutes: number,
) {
  let total = 0;

  for (let minute = startMinute; minute < endMinute; minute += slotMinutes) {
    const rule = priceRules.find(
      (priceRule) =>
        minute >= priceRule.startMinute && minute < priceRule.endMinute,
    );
    const rate = rule?.pricePerHour ?? hourlyRate;
    const span = Math.min(slotMinutes, endMinute - minute);
    total += Math.round((rate * span) / 60);
  }

  return total;
}

type ReserveInput = {
  date: string;
  note?: string;
  slots: BookingSlotDto[];
  /** COUNTER: admin đặt tại quầy, xác nhận luôn và thu tiền mặt. */
  source: 'COUNTER' | 'ONLINE';
  userId: string;
  venueId: string;
};

@Injectable()
export class BookingsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(userId: string, dto: CreateBookingDto) {
    const today = todayInAppTimezone();
    const nowMinute = nowMinuteInAppTimezone();

    if (
      dto.date < today ||
      (dto.date === today &&
        dto.slots.some((slot) => slot.startMinute <= nowMinute))
    ) {
      throw new BadRequestException('Không thể đặt khung giờ đã qua');
    }

    const pending = await this.prisma.booking.count({
      where: {
        bookingDate: { gte: toDbDate(today) },
        source: 'ONLINE',
        status: 'PENDING',
        userId,
      },
    });

    if (pending + dto.slots.length > maxPendingOnlineBookings) {
      throw new ConflictException(
        `Bạn đang giữ ${pending} khung giờ chưa thanh toán. Vui lòng thanh toán trước khi đặt thêm (tối đa ${maxPendingOnlineBookings} khung).`,
      );
    }

    return this.reserve({ ...dto, source: 'ONLINE', userId });
  }

  /**
   * Kiểm tra và tạo lịch, dùng chung cho đặt online và đặt tại quầy để giá và luật chống
   * trùng giống hệt nhau. Ràng buộc `Booking_no_overlap` trong DB là lớp chặn cuối.
   */
  async reserve(dto: ReserveInput) {
    const venue = await this.prisma.venue.findUnique({
      include: { priceRules: { orderBy: { sortOrder: 'asc' } } },
      where: { id: dto.venueId },
    });

    if (!venue) throw new NotFoundException('Không tìm thấy sân');

    const bookingDate = toDbDate(dto.date);
    const courtIds = [...new Set(dto.slots.map((slot) => slot.courtId))];
    const courts = await this.prisma.court.findMany({
      where: { id: { in: courtIds }, venueId: venue.id },
    });

    if (courts.length !== courtIds.length) {
      throw new BadRequestException('Có sân không thuộc địa điểm này');
    }

    const unavailable = courts.find((court) => court.status !== 'AVAILABLE');
    if (unavailable) {
      throw new ConflictException(
        `${unavailable.name} hiện không nhận đặt lịch`,
      );
    }

    for (const slot of dto.slots) {
      if (slot.endMinute <= slot.startMinute) {
        throw new BadRequestException('Khung giờ không hợp lệ');
      }

      if (
        slot.startMinute < venue.openingMinute ||
        slot.endMinute > venue.closingMinute
      ) {
        throw new BadRequestException(
          `Sân chỉ nhận đặt trong khung ${formatMinutes(venue.openingMinute)} - ${formatMinutes(venue.closingMinute)}`,
        );
      }
    }

    if (hasOverlappingSlots(dto.slots)) {
      throw new BadRequestException('Các khung giờ đã chọn bị trùng nhau');
    }

    const [blocks, events] = await Promise.all([
      this.prisma.courtBlock.findMany({
        where: { blockDate: bookingDate, courtId: { in: courtIds } },
      }),
      this.prisma.venueEvent.findMany({
        where: { courtId: { in: courtIds }, eventDate: bookingDate },
      }),
    ]);

    const courtById = new Map(courts.map((court) => [court.id, court]));

    for (const slot of dto.slots) {
      const clashBlock = blocks.find(
        (block) =>
          block.courtId === slot.courtId &&
          overlaps(
            slot.startMinute,
            slot.endMinute,
            block.startMinute,
            block.endMinute,
          ),
      );

      if (clashBlock) {
        throw new ConflictException(
          `${courtById.get(slot.courtId)?.name ?? 'Sân'} đang bận: ${clashBlock.title}`,
        );
      }

      // Sự kiện gắn sân thật cũng chiếm chỗ; muốn tham gia thì mua vé chứ không đặt sân.
      const clashEvent = events.find(
        (event) =>
          event.courtId === slot.courtId &&
          overlaps(
            slot.startMinute,
            slot.endMinute,
            event.startMinute,
            event.endMinute,
          ),
      );

      if (clashEvent) {
        throw new ConflictException(
          `${courtById.get(slot.courtId)?.name ?? 'Sân'} có sự kiện "${clashEvent.title}" khung ${formatMinutes(clashEvent.startMinute)} - ${formatMinutes(clashEvent.endMinute)}. Vui lòng mua vé để tham gia.`,
        );
      }
    }

    const created = await this.prisma.$transaction(async (tx) => {
      // Khoá theo (sân, ngày) tới hết transaction: hai người bấm đặt cùng lúc phải xếp hàng,
      // người sau mới thấy lịch của người trước. Sắp xếp để mọi request khoá cùng thứ tự, tránh deadlock.
      for (const courtId of [...courtIds].sort()) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${courtId}:${dto.date}`}))`;
      }

      const existingBookings = await tx.booking.findMany({
        where: {
          bookingDate,
          courtId: { in: courtIds },
          status: { not: 'CANCELLED' },
        },
      });

      for (const slot of dto.slots) {
        const clashBooking = existingBookings.find(
          (booking) =>
            booking.courtId === slot.courtId &&
            overlaps(
              slot.startMinute,
              slot.endMinute,
              booking.startMinute,
              booking.endMinute,
            ),
        );

        if (clashBooking) {
          throw new ConflictException(
            `${courtById.get(slot.courtId)?.name ?? 'Sân'} đã có người đặt khung ${formatMinutes(clashBooking.startMinute)} - ${formatMinutes(clashBooking.endMinute)}`,
          );
        }
      }

      const bookings: BookingWithRelations[] = [];
      const isCounter = dto.source === 'COUNTER';

      for (const slot of dto.slots) {
        const court = courtById.get(slot.courtId)!;
        const totalPrice = calculatePrice(
          venue.priceRules,
          court.hourlyRate,
          slot.startMinute,
          slot.endMinute,
          venue.slotMinutes,
        );

        const booking = await tx.booking.create({
          data: {
            bookingDate,
            code: buildBookingCode(dto.date),
            courtId: slot.courtId,
            endMinute: slot.endMinute,
            note: dto.note ?? null,
            paymentStatus: 'UNPAID',
            source: dto.source,
            startMinute: slot.startMinute,
            status: isCounter ? 'CONFIRMED' : 'PENDING',
            totalPrice,
            userId: dto.userId,
            venueId: venue.id,
          },
          include: { court: true, venue: true },
        });

        // Dòng chờ thanh toán mang đúng giá; QR SePay sau này dùng lại chính dòng này.
        await tx.payment.create({
          data: {
            amount: totalPrice,
            bookingId: booking.id,
            method: isCounter ? 'CASH' : 'E_WALLET',
            status: 'UNPAID',
            transactionCode: `PAY${booking.code}`,
            userId: dto.userId,
          },
        });

        await tx.activityEvent.create({
          data: {
            entityId: booking.id,
            message: `Lịch ${booking.code} được tạo từ ${isCounter ? 'quầy' : 'ứng dụng'}.`,
            type: 'BOOKING_CREATED',
          },
        });

        bookings.push(booking);
      }

      if (!isCounter) {
        await tx.notification.create({
          data: {
            kind: 'BOOKING',
            message: `Bạn đã giữ ${bookings.length} khung giờ tại ${venue.name} ngày ${dto.date}. Vui lòng thanh toán để xác nhận.`,
            title: 'Giữ chỗ thành công',
            userId: dto.userId,
          },
        });
      }

      return bookings;
    });

    return {
      bookings: created.map((booking) => this.toApiBooking(booking)),
      total: created.reduce((sum, booking) => sum + booking.totalPrice, 0),
    };
  }

  async listMine(userId: string, date?: string) {
    const bookings = await this.prisma.booking.findMany({
      include: { court: true, venue: true },
      orderBy: [{ bookingDate: 'desc' }, { startMinute: 'asc' }],
      where: { userId, ...(date ? { bookingDate: toDbDate(date) } : {}) },
    });

    return bookings.map((booking) => this.toApiBooking(booking));
  }

  async cancel(userId: string, bookingId: string, isAdmin: boolean) {
    const booking = await this.prisma.booking.findUnique({
      include: { court: true, venue: true },
      where: { id: bookingId },
    });

    if (!booking) throw new NotFoundException('Không tìm thấy lịch đặt');
    if (!isAdmin && booking.userId !== userId) {
      throw new ForbiddenException('Bạn không thể huỷ lịch của người khác');
    }

    if (booking.status === 'CANCELLED') {
      throw new ConflictException('Lịch này đã được huỷ trước đó');
    }

    if (booking.status === 'COMPLETED') {
      throw new ConflictException('Lịch đã hoàn thành, không thể huỷ');
    }

    const [updated] = await this.prisma.$transaction([
      this.prisma.booking.update({
        data: {
          status: 'CANCELLED',
          ...(booking.paymentStatus === 'UNPAID'
            ? { paymentStatus: 'FAILED' as const }
            : {}),
        },
        include: { court: true, venue: true },
        where: { id: bookingId },
      }),
      // Đóng khoản chưa trả để QR cũ không còn khớp webhook; khoản đã nhận tiền giữ lại để hoàn.
      this.prisma.payment.updateMany({
        data: { status: 'FAILED' },
        where: { bookingId, status: 'UNPAID' },
      }),
      this.prisma.activityEvent.create({
        data: {
          entityId: booking.id,
          message: `Lịch ${booking.code} đã huỷ.`,
          type: 'BOOKING_UPDATED',
        },
      }),
    ]);

    return this.toApiBooking(updated);
  }

  toApiBooking(booking: {
    bookingDate: Date;
    code: string;
    court: { name: string };
    createdAt: Date;
    endMinute: number;
    id: string;
    note: string | null;
    paymentStatus: keyof typeof paymentStatusToApi;
    source: keyof typeof bookingSourceToApi;
    startMinute: number;
    status: keyof typeof bookingStatusToApi;
    totalPrice: number;
    venue: { id: string; name: string };
  }) {
    return {
      code: booking.code,
      courtName: booking.court.name,
      createdAt: booking.createdAt.toISOString(),
      date: toDateString(booking.bookingDate),
      endMinute: booking.endMinute,
      id: booking.id,
      note: booking.note,
      paymentStatus: paymentStatusToApi[booking.paymentStatus],
      priceLabel: `${booking.totalPrice.toLocaleString('vi-VN')} ₫`,
      source: bookingSourceToApi[booking.source],
      startMinute: booking.startMinute,
      status: bookingStatusToApi[booking.status],
      timeEnd: formatMinutes(booking.endMinute),
      timeStart: formatMinutes(booking.startMinute),
      totalPrice: booking.totalPrice,
      venueId: booking.venue.id,
      venueName: booking.venue.name,
    };
  }
}
