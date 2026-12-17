-- Giới hạn thử sai mật khẩu / mã khôi phục.
ALTER TABLE "PasswordReset" ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "User" ADD COLUMN "failedLogins" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "lockedUntil" TIMESTAMP(3);

-- Mã giao dịch SePay đã xử lý, chặn cộng tiền hai lần khi SePay gửi lại webhook.
CREATE TABLE "SepayTransaction" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SepayTransaction_pkey" PRIMARY KEY ("id")
);

-- Trước đây giao dịch không qua SePay lưu "số đã nhận" ở `amount`. Từ giờ `amount` là số phải trả
-- và `paidAmount` là số đã nhận, giống giao dịch SePay. Vế phải của SET đọc giá trị cũ.
UPDATE "Payment" AS p
SET "paidAmount" = p."amount", "amount" = b."totalPrice"
FROM "Booking" AS b
WHERE p."bookingId" = b."id" AND p."transferContent" IS NULL;

-- Cùng một sân, cùng ngày, hai lịch chưa huỷ không được giao nhau (chạm mép thì được, như range [)).
-- Chặn cả hai người bấm đặt cùng lúc lẫn một request gửi hai khung chồng nhau.
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_no_overlap" EXCLUDE USING gist (
    "courtId" WITH =,
    "bookingDate" WITH =,
    int4range("startMinute", "endMinute") WITH &&
) WHERE ("status" <> 'CANCELLED');
