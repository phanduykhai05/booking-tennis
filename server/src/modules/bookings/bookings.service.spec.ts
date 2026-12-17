import { calculatePrice, findClash } from './bookings.service';

const courtName = () => 'Sân 1';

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

describe('findClash', () => {
  const slot = (startMinute: number, endMinute: number) => ({
    courtId: 'court-1',
    endMinute,
    startMinute,
  });

  it('chặn hai khung chồng nhau trong cùng một request', () => {
    expect(findClash([slot(420, 480), slot(450, 510)], [], courtName)).toMatch(
      /trùng/,
    );
  });

  it('chặn khung đụng lịch đã có', () => {
    const busy = [{ ...slot(400, 440), message: 'đã có người đặt' }];
    expect(findClash([slot(420, 480)], busy, courtName)).toBe(
      'đã có người đặt',
    );
  });

  it('cho phép hai khung chạm mép và khung ở sân khác', () => {
    const busy = [{ ...slot(360, 420), message: 'bận' }];
    const otherCourt = { ...slot(420, 480), courtId: 'court-2' };
    expect(
      findClash([slot(420, 480), slot(480, 540), otherCourt], busy, courtName),
    ).toBeNull();
  });
});
