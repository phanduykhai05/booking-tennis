import { calculatePrice, hasOverlappingSlots } from './bookings.service';

describe('calculatePrice', () => {
  // 200k/giờ mặc định, khung 17:00-21:00 giá 300k/giờ, slot 30 phút.
  const rules = [{ endMinute: 1260, pricePerHour: 300000, startMinute: 1020 }];

  it('tính từng slot theo khung giá chứa nó, kể cả khi vắt qua ranh giới', () => {
    // 16:00-18:00 = 1 giờ giá thường + 1 giờ giá cao điểm.
    expect(calculatePrice(rules, 200000, 960, 1080, 30)).toBe(500000);
  });

  it('slot cuối lẻ chỉ tính phần thời gian thực có', () => {
    // 07:00-07:45 với slot 30 phút: 30 + 15 phút ở giá thường.
    expect(calculatePrice(rules, 200000, 420, 465, 30)).toBe(150000);
  });
});

describe('hasOverlappingSlots', () => {
  const slot = (
    startMinute: number,
    endMinute: number,
    courtId = 'court-1',
  ) => ({
    courtId,
    endMinute,
    startMinute,
  });

  it('phát hiện hai khung chồng nhau trên cùng một sân', () => {
    expect(hasOverlappingSlots([slot(420, 480), slot(450, 510)])).toBe(true);
  });

  it('cho phép hai khung chạm mép và khung ở sân khác', () => {
    expect(
      hasOverlappingSlots([
        slot(420, 480),
        slot(480, 540),
        slot(420, 480, 'court-2'),
      ]),
    ).toBe(false);
  });
});
