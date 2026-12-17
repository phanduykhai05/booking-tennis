import { Check } from "lucide-react";

import { scheduleLayout } from "@/components/booking/CourtScheduleBooking/components/scheduleLayout";
import { pastSlotColor, selectedSlotColor, slotStatusColor } from "@/components/booking/CourtScheduleBooking/components/slotStatusStyles";
import type { SlotStatus } from "@/components/booking/CourtScheduleBooking/types";
import Touch from "@/components/ui/Pressable";

type ScheduleSlotCellProps = {
  isPast: boolean;
  isSelected: boolean;
  label: string;
  onSelect: () => void;
  status: SlotStatus;
};

export default function ScheduleSlotCell({ isPast, isSelected, label, onSelect, status }: ScheduleSlotCellProps) {
  return (
    <Touch
      accessibilityLabel={label}
      aria-pressed={isSelected}
      className="h-full shrink-0 items-center justify-center border-r border-[#e2ebe6]"
      disabled={status !== "available" || isPast}
      onPress={onSelect}
      style={{
        // Ô đã qua giờ: xám nhạt như ô khoá để không ai bấm rồi mới bị báo lỗi.
        backgroundColor: isSelected ? selectedSlotColor : isPast ? pastSlotColor : slotStatusColor[status],
        width: scheduleLayout.slotWidth,
      }}
    >
      {isSelected ? <Check color="#ffffff" size={16} strokeWidth={3} /> : null}
    </Touch>
  );
}
