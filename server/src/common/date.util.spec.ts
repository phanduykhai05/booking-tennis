import { hasEnded, toDbDate } from './date.util';

describe('hasEnded', () => {
  afterEach(() => jest.useRealTimers());

  // 14:00 UTC = 21:00 giờ Việt Nam ngày 17/12/2026.
  const at = () =>
    jest.useFakeTimers().setSystemTime(new Date('2026-12-17T14:00:00Z'));

  it('sự kiện hôm nay đã kết thúc trước giờ hiện tại', () => {
    at();
    expect(hasEnded('2026-12-17', 12 * 60)).toBe(true);
  });

  it('sự kiện hôm nay chưa kết thúc và sự kiện ngày mai thì chưa', () => {
    at();
    expect(hasEnded('2026-12-17', 22 * 60)).toBe(false);
    expect(hasEnded('2026-12-18', 60)).toBe(false);
  });

  it('ngày hôm qua đã kết thúc', () => {
    at();
    expect(hasEnded('2026-12-16', 23 * 60)).toBe(true);
  });
});

describe('toDbDate', () => {
  it('từ chối ngày không tồn tại thay vì cuộn sang tháng sau', () => {
    expect(() => toDbDate('2026-02-31')).toThrow();
  });
});
