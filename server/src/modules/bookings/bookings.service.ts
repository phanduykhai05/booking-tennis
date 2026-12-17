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
  overlaps,
  todayInAppTimezone,
  toDateString,
  toDbDate,
} from '../../common/date.util';
import { PrismaService } from '../../common/prisma/prisma.service';
import { randomCode } from '../../common/random-code';
import type { Prisma, PriceRule } from '../../generated/prisma/client';
import type { BookingSlotDto, CreateBookingDto } from './dto/booking.dto';

type BookingWithRelations = Prisma.BookingGetPayload<{
  include: { court: true; venue: true };
}>;

type Busy = BookingSlotDto & { message: string };

/** Số khung online chưa thanh toán một tài khoản được giữ cùng lúc, để một người không chiếm cả sân. */
const maxPendingOnlineBookings = 10;

export const buildBookingCode = (date: string) =>
  `TH${date.replaceAll('-', '').slice(2)}${randomCode(4)}`;

/**
 * Thông điệp lỗi của khung đầu tiên đụng chỗ đã bận, hoặc null nếu không đụng.
 * Các khung trong cùng request cũng được so với nhau, vì DB chưa có chúng.
 */
export function findClash(
  slots: BookingSlotDto[],
  busy: Busy[],
  courtName: (courtId: string) => string,
): string | null {
  const taken = [...busy];

  for (const slot of slots) {
    const clash = taken.find(
      (item) =>
        item.courtId === slot.courtId &&
        overlaps(
          slot.startMinute,
          slot.endMinute,
          item.startMinute,
          item.endMinute,
        ),
    );

    if (clash) return clash.message;

    taken.push({
      ...slot,
      message: `${courtName(slot.courtId)} bị chọn trùng khung ${formatMinutes(slot.startMinute)} - ${formatMinutes(slot.endMinute)}`,
    });
  }

  return null;
}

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

    if (dto.date < today) {
      throw new BadRequestException('Không thể đặt lịch cho ngày đã qua');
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
   * Kiểm tra và tạo lịch, dùng chung cho đặt online và đặt tại quầy để giá và luật
   * chống trùng giống hệt nhau. Ràng buộc `Booking_no_overlap` trong DB chặn nốt
   * trường hợp hai request cùng lọt qua bước kiểm tra này.
   */
  async reserve(input: ReserveInput) {
    const venue = await this.prisma.venue.findUnique({
      include: { priceRules: { orderBy: { sortOrder: 'asc' } } },
      where: { id: input.venueId },
    });

    if (!venue) throw new NotFoundException('Không tìm thấy sân');

    const bookingDate = toDbDate(input.date);
    const courtIds = [...new Set(input.slots.map((slot) => slot.courtId))];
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

    for (const slot of input.slots) {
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

    const [existingBookings, blocks, events] = await Promise.all([
      this.prisma.booking.findMany({
        where: {
          bookingDate,
          courtId: { in: courtIds },
          status: { not: 'CANCELLED' },
        },
      }),
      this.prisma.courtBlock.findMany({
        where: { blockDate: bookingDate, courtId: { in: courtIds } },
      }),
      this.prisma.venueEvent.findMany({
        where: { courtId: { in: courtIds }, eventDate: bookingDate },
      }),
    ]);

    const courtById = new Map(courts.map((court) => [court.id, court]));
    const courtName = (courtId: string) =>
      courtById.get(courtId)?.name ?? 'Sân';
    const range = (item: { endMinute: number; startMinute: number }) =>
      `${formatMinutes(item.startMinute)} - ${formatMinutes(item.endMinute)}`;

    const clash = findClash(
      input.slots,
      [
        ...existingBookings.map((booking) => ({
          ...booking,
          message: `${courtName(booking.courtId)} đã có người đặt khung ${range(booking)}`,
        })),
        ...blocks.map((block) => ({
          ...block,
          message: `${courtName(block.courtId)} đang bận: ${block.title}`,
        })),
        // Sự kiện gắn sân thật cũng chiếm chỗ; muốn tham gia thì mua vé chứ không đặt sân.
        ...events.map((event) => ({
          ...event,
          courtId: event.courtId ?? '',
          message: `${courtName(event.courtId ?? '')} có sự kiện "${event.title}" khung ${range(event)}. Vui lòng mua vé để tham gia.`,
        })),
      ],
      courtName,
    );

    if (clash) throw new ConflictException(clash);

    const isCounter = input.source === 'COUNTER';

    const created = await this.prisma.$transaction(async (tx) => {
      const bookings: BookingWithRelations[] = [];

      for (const slot of input.slots) {
        const totalPrice = calculatePrice(
          venue.priceRules,
          courtById.get(slot.courtId)!.hourlyRate,
          slot.startMinute,
          slot.endMinute,
          venue.slotMinutes,
        );

        const booking = await tx.booking.create({
          data: {
            bookingDate,
            code: buildBookingCode(input.date),
            courtId: slot.courtId,
            endMinute: slot.endMinute,
            note: input.note ?? null,
            paymentStatus: 'UNPAID',
            source: input.source,
            startMinute: slot.startMinute,
            status: isCounter ? 'CONFIRMED' : 'PENDING',
            totalPrice,
            userId: input.userId,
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
            userId: input.userId,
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
            message: `Bạn đã giữ ${bookings.length} khung giờ tại ${venue.name} ngày ${input.date}. Vui lòng thanh toán để xác nhận.`,
            title: 'Giữ chỗ thành công',
            userId: input.userId,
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
