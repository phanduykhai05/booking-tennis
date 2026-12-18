import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { hash } from 'bcryptjs';
import { randomBytes } from 'node:crypto';

import {
  activityTypeToApi,
  bookingSourceToApi,
  bookingStatusFromApi,
  bookingStatusToApi,
  courtStatusFromApi,
  courtStatusToApi,
  courtSurfaceFromApi,
  courtSurfaceToApi,
  paymentMethodToApi,
  paymentStatusFromApi,
  paymentStatusToApi,
  ticketStatusToApi,
  userStatusFromApi,
  userStatusToApi,
  venueStatusToApi,
} from '../../common/api-mapping';
import {
  todayInAppTimezone,
  toDateString,
  toDbDate,
} from '../../common/date.util';
import { PrismaService } from '../../common/prisma/prisma.service';
import { BookingsService } from '../bookings/bookings.service';
import {
  AdminCourtDto,
  AdminCreateBookingDto,
  AdminEventDto,
} from './dto/admin.dto';

/** Khu quản trị chỉ tải lịch và giao dịch từ chừng này ngày trước trở đi. */
const adminDataDays = 60;

@Injectable()
export class AdminService {
  constructor(
    private readonly bookingsService: BookingsService,
    private readonly prisma: PrismaService,
  ) {}

  /** Trả về đúng hình dạng `AdminDataState` mà AdminDataProvider đang dùng. */
  async data() {
    // shortcut: chỉ gửi lịch/giao dịch `adminDataDays` ngày gần đây (cũ hơn không xem được trên lưới);
    // khi cần tra lịch cũ thì thêm API lọc theo khoảng ngày thay vì tải hết.
    const since = toDbDate(todayInAppTimezone());
    since.setUTCDate(since.getUTCDate() - adminDataDays);

    const [activityEvents, bookings, courts, customers, payments, venues] =
      await Promise.all([
        this.prisma.activityEvent.findMany({
          orderBy: { createdAt: 'desc' },
          take: 50,
        }),
        this.prisma.booking.findMany({
          orderBy: { bookingDate: 'desc' },
          where: { bookingDate: { gte: since } },
        }),
        this.prisma.court.findMany({ orderBy: { sortOrder: 'asc' } }),
        // Không lọc theo role: tài khoản quản trị cũng đặt sân được, mà lưới lịch tra
        // khách theo danh sách này — thiếu ai thì lịch của người đó biến mất khỏi lưới.
        this.prisma.user.findMany({ orderBy: { createdAt: 'asc' } }),
        this.prisma.payment.findMany({
          orderBy: { createdAt: 'desc' },
          where: {
            OR: [
              { createdAt: { gte: since } },
              { booking: { bookingDate: { gte: since } } },
            ],
          },
        }),
        this.prisma.venue.findMany({ orderBy: { name: 'asc' } }),
      ]);

    return {
      activityEvents: activityEvents.map((event) => ({
        createdAt: event.createdAt.toISOString(),
        entityId: event.entityId,
        id: event.id,
        message: event.message,
        type: activityTypeToApi[event.type],
      })),
      bookings: bookings.map((booking) => ({
        bookingDate: toDateString(booking.bookingDate),
        code: booking.code,
        courtId: booking.courtId,
        customerId: booking.userId,
        endMinute: booking.endMinute,
        id: booking.id,
        note: booking.note ?? undefined,
        paymentStatus: paymentStatusToApi[booking.paymentStatus],
        source: bookingSourceToApi[booking.source],
        startMinute: booking.startMinute,
        status: bookingStatusToApi[booking.status],
        totalPrice: booking.totalPrice,
        venueId: booking.venueId,
      })),
      courts: courts.map((court) => ({
        hourlyRate: court.hourlyRate,
        id: court.id,
        isIndoor: court.isIndoor,
        name: court.name,
        status: courtStatusToApi[court.status],
        surface: courtSurfaceToApi[court.surface],
        venueId: court.venueId,
      })),
      customers: customers.map((customer) => ({
        email: customer.email ?? '',
        id: customer.id,
        joinedAt: toDateString(customer.createdAt),
        name: customer.fullName,
        phone: customer.phone,
        status: userStatusToApi[customer.status],
      })),
      payments: payments.map((payment) => ({
        amount: payment.amount,
        bookingId: payment.bookingId,
        createdAt: payment.createdAt.toISOString(),
        customerId: payment.userId,
        id: payment.id,
        method: paymentMethodToApi[payment.method],
        paidAmount: payment.paidAmount,
        paidAt: payment.paidAt?.toISOString(),
        status: paymentStatusToApi[payment.status],
        ticketId: payment.ticketId,
        transactionCode: payment.transactionCode,
      })),
      venues: venues.map((venue) => ({
        address: venue.address,
        closingMinute: venue.closingMinute,
        id: venue.id,
        name: venue.name,
        openingMinute: venue.openingMinute,
        status: venueStatusToApi[venue.status],
        timezone: venue.timezone,
      })),
    };
  }

  async createCourt(dto: AdminCourtDto) {
    const group = await this.prisma.courtGroup.findFirst({
      where: { venueId: dto.venueId },
    });

    const count = await this.prisma.court.count({
      where: { venueId: dto.venueId },
    });

    const court = await this.prisma.court.create({
      data: {
        groupId: group?.id ?? null,
        hourlyRate: dto.hourlyRate,
        isIndoor: dto.isIndoor,
        name: dto.name,
        sortOrder: count + 1,
        status: courtStatusFromApi[dto.status],
        surface: courtSurfaceFromApi[dto.surface],
        venueId: dto.venueId,
      },
    });

    await this.logActivity('COURT_UPDATED', court.id, `Đã thêm ${court.name}.`);

    return { id: court.id };
  }

  async updateCourt(courtId: string, dto: AdminCourtDto) {
    const court = await this.prisma.court.update({
      data: {
        hourlyRate: dto.hourlyRate,
        isIndoor: dto.isIndoor,
        name: dto.name,
        status: courtStatusFromApi[dto.status],
        surface: courtSurfaceFromApi[dto.surface],
        venueId: dto.venueId,
      },
      where: { id: courtId },
    });

    await this.logActivity(
      'COURT_UPDATED',
      court.id,
      `Đã cập nhật ${court.name}.`,
    );

    return { id: court.id };
  }

  async createBooking(dto: AdminCreateBookingDto) {
    const court = await this.prisma.court.findUnique({
      where: { id: dto.courtId },
    });

    if (!court) throw new NotFoundException('Không tìm thấy sân');

    const customer =
      (await this.prisma.user.findUnique({
        where: { phone: dto.customerPhone },
      })) ??
      (await this.prisma.user.create({
        data: {
          fullName: dto.customerName,
          // Mật khẩu ngẫu nhiên không ai biết; khách tự đặt mật khẩu qua "Quên mật khẩu".
          passwordHash: await hash(randomBytes(24).toString('hex'), 10),
          phone: dto.customerPhone,
        },
      }));

    // Cùng đường với đặt online: giá theo khung giá, chặn trùng lịch/sự kiện/khoá sân, giờ mở cửa.
    const { bookings } = await this.bookingsService.reserve({
      date: dto.bookingDate,
      note: dto.note,
      slots: [
        {
          courtId: dto.courtId,
          endMinute: dto.endMinute,
          startMinute: dto.startMinute,
        },
      ],
      source: 'COUNTER',
      userId: customer.id,
      venueId: court.venueId,
    });

    return { code: bookings[0].code, id: bookings[0].id };
  }

  async updateBookingStatus(bookingId: string, status: string) {
    const mapped =
      bookingStatusFromApi[status as keyof typeof bookingStatusFromApi];
    if (!mapped) throw new BadRequestException('Trạng thái lịch không hợp lệ');

    // Huỷ đi chung đường với khách tự huỷ để khoản chưa trả cũng được đóng lại.
    if (mapped === 'CANCELLED') {
      await this.bookingsService.cancel('', bookingId, true);
      return { id: bookingId };
    }

    const booking = await this.prisma.booking.update({
      data: { status: mapped },
      where: { id: bookingId },
    });

    await this.logActivity(
      'BOOKING_UPDATED',
      booking.id,
      `Lịch ${booking.code} chuyển sang trạng thái ${status}.`,
    );

    return { id: booking.id };
  }

  async updatePaymentStatus(paymentId: string, status: string) {
    const mapped =
      paymentStatusFromApi[status as keyof typeof paymentStatusFromApi];
    if (!mapped)
      throw new BadRequestException('Trạng thái thanh toán không hợp lệ');

    const before = await this.prisma.payment.findUnique({
      where: { id: paymentId },
    });

    if (!before) throw new NotFoundException('Không tìm thấy giao dịch');

    const payment = await this.prisma.payment.update({
      data: {
        paidAmount: mapped === 'PAID' ? before.amount : before.paidAmount,
        paidAt: mapped === 'PAID' ? new Date() : null,
        status: mapped,
      },
      where: { id: paymentId },
    });

    if (payment.bookingId) {
      await this.prisma.booking.update({
        data: { paymentStatus: mapped },
        where: { id: payment.bookingId },
      });
    }

    // Vé chờ trả mà admin đánh dấu thất bại thì huỷ vé để nhả chỗ cho người khác.
    if (payment.ticketId && mapped === 'FAILED') {
      await this.prisma.eventTicket.updateMany({
        data: { status: 'CANCELLED' },
        where: { id: payment.ticketId, status: 'PENDING' },
      });
    }

    // Vé sự kiện: đánh dấu tay là đã trả thì phải chốt vé và cộng số đã bán,
    // nếu không vé sẽ treo ở PENDING và giữ chỗ vĩnh viễn.
    if (payment.ticketId && before.status !== 'PAID' && mapped === 'PAID') {
      await this.prisma.$transaction(async (tx) => {
        const ticket = await tx.eventTicket.update({
          data: { status: 'PAID' },
          where: { id: payment.ticketId! },
        });

        await tx.venueEvent.update({
          data: { soldCount: { increment: ticket.quantity } },
          where: { id: ticket.eventId },
        });
      });
    }

    await this.logActivity(
      'PAYMENT_UPDATED',
      payment.id,
      `Giao dịch ${payment.transactionCode} chuyển sang ${status}.`,
    );

    return { id: payment.id };
  }

  async updateCustomerStatus(customerId: string, status: string) {
    const mapped = userStatusFromApi[status as keyof typeof userStatusFromApi];
    if (!mapped)
      throw new BadRequestException('Trạng thái khách hàng không hợp lệ');

    const customer = await this.prisma.user.update({
      data: { status: mapped },
      where: { id: customerId },
    });

    return { id: customer.id };
  }

  /** Chặn sự kiện đè lên lịch đã đặt hoặc lên sự kiện khác trên cùng một sân. */
  private async assertCourtFree(dto: AdminEventDto, ignoreEventId?: string) {
    if (dto.endMinute <= dto.startMinute) {
      throw new BadRequestException('Giờ kết thúc phải sau giờ bắt đầu');
    }

    if (!dto.courtId) return;

    const court = await this.prisma.court.findUnique({
      where: { id: dto.courtId },
    });

    if (!court || court.venueId !== dto.venueId) {
      throw new BadRequestException('Sân không thuộc địa điểm đã chọn');
    }

    const eventDate = toDbDate(dto.eventDate);

    const clashingBooking = await this.prisma.booking.findFirst({
      where: {
        bookingDate: eventDate,
        courtId: dto.courtId,
        endMinute: { gt: dto.startMinute },
        startMinute: { lt: dto.endMinute },
        status: { not: 'CANCELLED' },
      },
    });

    if (clashingBooking) {
      throw new BadRequestException(
        `Khung giờ này đã có lịch đặt ${clashingBooking.code}`,
      );
    }

    const clashingEvent = await this.prisma.venueEvent.findFirst({
      where: {
        courtId: dto.courtId,
        endMinute: { gt: dto.startMinute },
        eventDate,
        id: ignoreEventId ? { not: ignoreEventId } : undefined,
        startMinute: { lt: dto.endMinute },
      },
    });

    if (clashingEvent) {
      throw new BadRequestException(
        `Khung giờ này đã có sự kiện "${clashingEvent.title}"`,
      );
    }
  }

  /** Chỉ màn Sự kiện cần danh sách này, nên tách khỏi /admin/data cho payload chung nhẹ đi. */
  async events() {
    const rows = await this.prisma.venueEvent.findMany({
      include: { _count: { select: { tickets: true } } },
      orderBy: [{ eventDate: 'desc' }, { startMinute: 'asc' }],
    });

    return rows.map((event) => ({
      capacity: event.capacity,
      courtId: event.courtId,
      courtLabel: event.courtLabel,
      endMinute: event.endMinute,
      eventDate: toDateString(event.eventDate),
      id: event.id,
      price: event.price,
      soldCount: event.soldCount,
      startMinute: event.startMinute,
      ticketCount: event._count.tickets,
      title: event.title,
      venueId: event.venueId,
    }));
  }

  async createEvent(dto: AdminEventDto) {
    await this.assertCourtFree(dto);

    const event = await this.prisma.venueEvent.create({
      data: {
        capacity: dto.capacity,
        courtId: dto.courtId ?? null,
        courtLabel: dto.courtLabel,
        endMinute: dto.endMinute,
        eventDate: toDbDate(dto.eventDate),
        price: dto.price,
        startMinute: dto.startMinute,
        title: dto.title,
        venueId: dto.venueId,
      },
    });

    await this.logActivity(
      'COURT_UPDATED',
      event.id,
      `Đã tạo sự kiện ${event.title}.`,
    );

    return { id: event.id };
  }

  async updateEvent(eventId: string, dto: AdminEventDto) {
    const current = await this.prisma.venueEvent.findUnique({
      where: { id: eventId },
    });

    if (!current) throw new NotFoundException('Không tìm thấy sự kiện');

    if (dto.capacity < current.soldCount) {
      throw new BadRequestException(
        `Đã bán ${current.soldCount} vé, không thể hạ sức chứa xuống ${dto.capacity}`,
      );
    }

    await this.assertCourtFree(dto, eventId);

    const event = await this.prisma.venueEvent.update({
      data: {
        capacity: dto.capacity,
        courtId: dto.courtId ?? null,
        courtLabel: dto.courtLabel,
        endMinute: dto.endMinute,
        eventDate: toDbDate(dto.eventDate),
        price: dto.price,
        startMinute: dto.startMinute,
        title: dto.title,
        venueId: dto.venueId,
      },
      where: { id: eventId },
    });

    await this.logActivity(
      'COURT_UPDATED',
      event.id,
      `Đã cập nhật sự kiện ${event.title}.`,
    );

    return { id: event.id };
  }

  async deleteEvent(eventId: string) {
    const event = await this.prisma.venueEvent.findUnique({
      include: { _count: { select: { tickets: true } } },
      where: { id: eventId },
    });

    if (!event) throw new NotFoundException('Không tìm thấy sự kiện');

    if (event._count.tickets > 0) {
      throw new BadRequestException(
        'Sự kiện đã có vé bán ra, không thể xoá. Hãy hạ sức chứa hoặc đổi ngày.',
      );
    }

    await this.prisma.venueEvent.delete({ where: { id: eventId } });
    await this.logActivity(
      'COURT_UPDATED',
      eventId,
      `Đã xoá sự kiện ${event.title}.`,
    );

    return { id: eventId };
  }

  /** Danh sách người đã mua vé của một sự kiện. */
  async eventTickets(eventId: string) {
    const tickets = await this.prisma.eventTicket.findMany({
      include: { user: true },
      orderBy: { createdAt: 'desc' },
      where: { eventId },
    });

    return tickets.map((ticket) => ({
      createdAt: ticket.createdAt.toISOString(),
      customerId: ticket.userId,
      customerName: ticket.user.fullName,
      id: ticket.id,
      phone: ticket.phone,
      quantity: ticket.quantity,
      status: ticketStatusToApi[ticket.status],
      totalPrice: ticket.totalPrice,
    }));
  }

  private logActivity(
    type:
      | 'BOOKING_CREATED'
      | 'BOOKING_UPDATED'
      | 'COURT_UPDATED'
      | 'PAYMENT_UPDATED',
    entityId: string,
    message: string,
  ) {
    return this.prisma.activityEvent.create({
      data: { entityId, message, type },
    });
  }
}
