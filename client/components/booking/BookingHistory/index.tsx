import { ArrowLeft } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";

import BookingHistoryCard from "@/components/booking/BookingHistory/components/BookingHistoryCard";
import DateFilter from "@/components/booking/BookingHistory/components/DateFilter";
import { bookingHistoryContent } from "@/components/booking/BookingHistory/content";
import Button from "@/components/ui/Button";
import { ErrorMessage, LoadingState } from "@/components/ui/Feedback";
import Touch from "@/components/ui/Pressable";
import Screen from "@/components/ui/Screen";
import Sheet from "@/components/ui/Sheet";
import { cancelBooking, getMyBookings } from "@/lib/api/endpoints";
import { ApiError } from "@/lib/api/http";
import { useSession } from "@/lib/api/session";
import type { ApiBooking } from "@/lib/api/types";

type BookingHistoryProps = { embedded?: boolean };

/** embedded: làm cột phải của trang Tài khoản trên desktop, không có nút quay lại. */
export default function BookingHistory({ embedded = false }: BookingHistoryProps) {
  const navigate = useNavigate();
  const { isReady, token } = useSession();
  const [bookings, setBookings] = useState<ApiBooking[]>([]);
  const [isFetching, setIsFetching] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [cancellingId, setCancellingId] = useState("");
  /** Lịch đang chờ người dùng xác nhận huỷ; huỷ là thao tác không hoàn tác được nên luôn hỏi lại. */
  const [confirmingId, setConfirmingId] = useState("");
  const [selectedDate, setSelectedDate] = useState("all");

  // setState nằm trong callback của promise để effect không cập nhật state ngay trong thân hàm.
  useEffect(() => {
    if (!isReady || !token) return;

    let isActive = true;

    getMyBookings(token)
      .then((items) => {
        if (!isActive) return;
        setBookings(items);
        setErrorMessage("");
      })
      .catch((error: unknown) => {
        if (isActive) setErrorMessage(error instanceof ApiError ? error.message : "Không tải được lịch đặt");
      })
      .finally(() => {
        if (isActive) setIsFetching(false);
      });

    return () => {
      isActive = false;
    };
  }, [isReady, token]);

  const isLoading = token ? isFetching : !isReady;

  const cancel = async (bookingId: string) => {
    if (!token) return;
    setCancellingId(bookingId);
    setErrorMessage("");

    try {
      const updated = await cancelBooking(token, bookingId);
      setBookings((items) => items.map((item) => (item.id === updated.id ? updated : item)));
    } catch (error) {
      setErrorMessage(error instanceof ApiError ? error.message : "Không huỷ được lịch");
    } finally {
      setCancellingId("");
      setConfirmingId("");
    }
  };

  const confirming = bookings.find((item) => item.id === confirmingId);
  const hasPaid = confirming?.paymentStatus === "paid" || confirming?.paymentStatus === "partial";

  const dates = [...new Set(bookings.map((booking) => booking.date))];
  const visibleBookings = selectedDate === "all" ? bookings : bookings.filter((booking) => booking.date === selectedDate);
  const emptyMessage = token ? bookingHistoryContent.empty : bookingHistoryContent.signInRequired;

  return (
    <Screen backgroundColor="#007346" statusBarStyle="light">
      <div className="flex-1 bg-white">
        <div className="h-[59px] flex-row items-center justify-center bg-[#00925a]">
          {embedded ? null : (
            <Touch
              accessibilityLabel="Quay lại trang tài khoản"
              className="absolute left-5 rounded p-1"
              onPress={() => navigate("/account")}
            >
              <ArrowLeft color="#ffffff" size={21} strokeWidth={2.6} />
            </Touch>
          )}
          <span className="text-[17px] font-bold text-white">{bookingHistoryContent.title}</span>
        </div>

        <div className="flex-row justify-end px-[10px] pt-[9px]">
          <DateFilter
            allDatesLabel={bookingHistoryContent.allDates}
            dates={dates}
            onChange={setSelectedDate}
            value={selectedDate}
          />
        </div>

        {errorMessage ? (
          <div className="mx-[10px] mt-2">
            <ErrorMessage text={errorMessage} />
          </div>
        ) : null}

        {isLoading ? (
          <LoadingState label={bookingHistoryContent.loading} />
        ) : visibleBookings.length === 0 ? (
          <span className="py-16 text-center text-[14px] text-[#064b30]">{emptyMessage}</span>
        ) : (
          <div className="grow shrink overflow-y-auto overflow-x-hidden">
            <div className="gap-3 px-[10px] py-3 pb-10">
              {visibleBookings.map((booking) => (
                <BookingHistoryCard
                  booking={booking}
                  isCancelling={cancellingId === booking.id}
                  key={booking.id}
                  onCancel={setConfirmingId}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      <Sheet
        closeLabel={bookingHistoryContent.cancelConfirm.keep}
        footer={
          <div className="gap-2">
            <Button
              fullWidth
              isLoading={cancellingId !== ""}
              label={bookingHistoryContent.cancelLabel}
              onPress={() => void cancel(confirmingId)}
              tone="danger"
            />
            <Button fullWidth label={bookingHistoryContent.cancelConfirm.keep} onPress={() => setConfirmingId("")} tone="outline" />
          </div>
        }
        isOpen={confirming !== undefined}
        onClose={() => setConfirmingId("")}
        title={bookingHistoryContent.cancelConfirm.title}
      >
        <div className="gap-2">
          <span className="text-[14px] text-[#49544f]">
            {confirming ? `${confirming.venueName} · ${confirming.courtName} · ${confirming.timeStart} - ${confirming.timeEnd}` : ""}
          </span>
          <span className="text-[14px] text-[#172720]">{bookingHistoryContent.cancelConfirm.question}</span>
          {hasPaid ? <ErrorMessage text={bookingHistoryContent.cancelConfirm.paidWarning} /> : null}
        </div>
      </Sheet>
    </Screen>
  );
}
