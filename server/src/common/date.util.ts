import { BadRequestException } from '@nestjs/common';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;

/** "2026-08-17" -> Date ở UTC midnight, khớp với cột `@db.Date` của Prisma. */
export function toDbDate(value: string): Date {
  if (!datePattern.test(value)) {
    throw new BadRequestException('Ngày phải theo định dạng YYYY-MM-DD');
  }

  const date = new Date(`${value}T00:00:00.000Z`);

  // new Date tự cuộn "2027-02-30" sang 02/03 thay vì báo lỗi; so lại chuỗi để bắt ngày không tồn tại.
  if (Number.isNaN(date.getTime()) || toDateString(date) !== value) {
    throw new BadRequestException('Ngày không hợp lệ');
  }

  return date;
}

/** Date -> "2026-08-17" để trả về client. */
export function toDateString(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export const appTimezone = 'Asia/Bangkok';

/** Giờ Việt Nam lệch UTC +7 và không đổi theo mùa. */
export const appTimezoneOffsetMinutes = 7 * 60;

export const weekdayLabels = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

/**
 * "Hôm nay" theo giờ Việt Nam. Dùng UTC sẽ lệch một ngày trong khoảng 00:00-07:00
 * giờ địa phương, khiến lịch sân nhảy sang ngày hôm trước.
 */
export function todayInAppTimezone(): string {
  return new Intl.DateTimeFormat('en-CA', {
    day: '2-digit',
    month: '2-digit',
    timeZone: appTimezone,
    year: 'numeric',
  }).format(new Date());
}

/** Số phút đã trôi qua trong ngày hôm nay theo giờ Việt Nam (0-1439). */
export function nowMinuteInAppTimezone(): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    hourCycle: 'h23',
    minute: '2-digit',
    timeZone: appTimezone,
  }).formatToParts(new Date());
  const get = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);

  return get('hour') * 60 + get('minute');
}

/** Khung giờ kết thúc vào ngày `date` (YYYY-MM-DD) lúc `endMinute` đã trôi qua theo giờ Việt Nam chưa. */
export function hasEnded(date: string, endMinute: number): boolean {
  const today = todayInAppTimezone();
  return (
    date < today || (date === today && endMinute <= nowMinuteInAppTimezone())
  );
}

export function formatMinutes(minute: number): string {
  const hours = Math.floor(minute / 60);
  const minutes = minute % 60;
  return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}`;
}

/** Hai khoảng phút có giao nhau hay không (chạm mép không tính là trùng). */
export function overlaps(
  firstStart: number,
  firstEnd: number,
  secondStart: number,
  secondEnd: number,
): boolean {
  return firstStart < secondEnd && firstEnd > secondStart;
}
