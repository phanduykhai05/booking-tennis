-- Khoá đăng nhập tạm sau nhiều lần sai mật khẩu.
ALTER TABLE "User" ADD COLUMN "failedLogins" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "lockedUntil" TIMESTAMP(3);

-- Trước đây giao dịch không qua SePay lưu "số đã nhận" ở `amount`. Từ giờ `amount` là số phải trả
-- và `paidAmount` là số đã nhận, giống giao dịch SePay. Vế phải của SET đọc giá trị cũ.
UPDATE "Payment" AS p
SET "paidAmount" = p."amount", "amount" = b."totalPrice"
FROM "Booking" AS b
WHERE p."bookingId" = b."id" AND p."transferContent" IS NULL;

-- Cùng một sân, cùng ngày, hai lịch chưa huỷ không được giao nhau (chạm mép thì được, như range [)).
-- Advisory lock trong BookingsService đã xếp hàng các request đặt sân; ràng buộc này chặn nốt mọi
-- đường ghi khác (admin đổi trạng thái lịch đã huỷ về "đã xác nhận"...).
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_no_overlap" EXCLUDE USING gist (
    "courtId" WITH =,
    "bookingDate" WITH =,
    int4range("startMinute", "endMinute") WITH &&
) WHERE ("status" <> 'CANCELLED');
