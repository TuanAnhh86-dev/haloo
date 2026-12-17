"use client";

import { useState, type ReactNode } from "react";
import { Icon } from "@/components/chat/shared/chat-icons";
import { LocalizedText } from "@/components/common/localized-text";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";

export function SpoilerShield({
  isSpoiler,
  variant = "bubble",
  children,
}: {
  isSpoiler?: boolean;
  variant?: "bubble" | "media";
  children: ReactNode;
}) {
  const [revealed, setRevealed] = useState(false);

  if (!isSpoiler) {
    return <>{children}</>;
  }

  return (
    <div className="group/spoiler relative max-w-full overflow-hidden rounded-[inherit]">
      <div
        className={`transition-[filter] duration-200 motion-reduce:transition-none ${
          revealed ? "blur-none" : "pointer-events-none select-none blur-[10px]"
        }`}
      >
        {children}
      </div>

      {!revealed ? (
        <button
          aria-label={translateCurrentUiText("Hiện nội dung che mờ (Spoiler)")}
          className="haloo-spoiler-overlay absolute inset-0 z-10 flex cursor-pointer items-center justify-center bg-black/35 px-3 text-center text-white backdrop-blur-md transition-opacity hover:bg-black/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          onClick={(event) => {
            event.stopPropagation();
            setRevealed(true);
          }}
          type="button"
        >
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-black/55 font-medium text-white shadow-sm ${
              variant === "media" ? "px-3 py-1.5 text-xs" : "px-2.5 py-0.5 text-[11px]"
            }`}
          >
            <Icon className="size-3.5 shrink-0" name="eye-off" />
            <LocalizedText text={variant === "media" ? "Nhấn để xem ảnh ẩn" : "Xem tin nhắn ẩn"} />
          </span>
        </button>
      ) : (
        <button
          aria-label={translateCurrentUiText("Che mờ lại (Spoiler)")}
          className="absolute right-1.5 top-1.5 z-10 inline-flex items-center gap-1 rounded-full bg-black/55 px-1.5 py-0.5 text-[10px] font-medium text-white opacity-0 transition-opacity group-hover/spoiler:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          onClick={(event) => {
            event.stopPropagation();
            setRevealed(false);
          }}
          title={translateCurrentUiText("Ẩn lại")}
          type="button"
        >
          <Icon className="size-3" name="eye-off" />
        </button>
      )}
    </div>
  );
}
