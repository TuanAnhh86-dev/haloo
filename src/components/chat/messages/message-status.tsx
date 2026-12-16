"use client";

import { useAppSettings } from "@/hooks/use-app-settings";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";

export function MessageDeliveryIcon({
  delivered,
  className = "text-white",
}: {
  delivered: boolean;
  className?: string;
}) {
  useAppSettings();
  return (
    <svg
      aria-label={translateCurrentUiText(delivered ? "Đã nhận" : "Đã gửi")}
      className={`size-[19px] shrink-0 ${className}`}
      fill="none"
      role="img"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 23 16"
    >
      {delivered ? (
        <path d="m1 8 4.3 4.3L14 3m-6 5 4.3 4.3L21 3" />
      ) : (
        <path d="m3 8 4.3 4.3L16 3" />
      )}
    </svg>
  );
}

