"use client";

import { Icon } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { LocalizedText } from "@/components/common/localized-text";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import type { CallType } from "@/lib/call/call-types";

export function IncomingCallBanner({
  callerId,
  callerName,
  callerAvatar,
  title,
  callType,
  onDecline,
  onAccept,
  onAcceptAudioOnly,
}: {
  callerId: string;
  callerName: string;
  callerAvatar: string | null;
  title: string;
  callType: CallType;
  onDecline: () => void;
  onAccept: () => void;
  onAcceptAudioOnly?: () => void;
}) {
  const isVideo = callType === "video";

  return (
    <div
      aria-live="assertive"
      aria-label={translateCurrentUiText(isVideo ? "Cuộc gọi video đến" : "Cuộc gọi thoại đến")}
      className="fixed right-4 top-4 z-[120] w-[min(23rem,calc(100vw-2rem))] rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4 text-[var(--foreground)] shadow-2xl"
      role="dialog"
    >
      <div className="flex items-center gap-3.5">
        <div className="relative shrink-0">
          <span className="pointer-events-none absolute -inset-1.5 animate-ping rounded-full bg-emerald-500/25 motion-reduce:animate-none" />
          <ProfileAvatar
            className="relative size-12 text-base"
            profile={{
              id: callerId,
              username: null,
              display_name: callerName,
              avatar_url: callerAvatar,
            }}
          />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-semibold text-[var(--foreground)]">
            {title}
          </p>
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
            <Icon
              className={`size-3.5 ${isVideo ? "text-[var(--call-video)]" : "text-emerald-500"}`}
              name={isVideo ? "video" : "phone"}
            />
            <span>
              <LocalizedText
                text={isVideo ? "Cuộc gọi video đến..." : "Cuộc gọi thoại đến..."}
              />
            </span>
          </p>
        </div>
      </div>

      <div className="mt-4 flex flex-col gap-2">
        <div className="flex items-center gap-2.5">
          <button
            aria-label={translateCurrentUiText("Từ chối cuộc gọi")}
            className="flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#e53935] px-3 text-sm font-semibold text-white transition-colors hover:bg-[#d32f2f] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            onClick={onDecline}
            type="button"
          >
            <Icon className="size-4 rotate-[135deg]" name="phone" />
            <span><LocalizedText text={"Từ chối"} /></span>
          </button>
          <button
            aria-label={translateCurrentUiText(isVideo ? "Chấp nhận video" : "Trả lời cuộc gọi")}
            className="flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-sm font-semibold text-white transition-colors hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            onClick={onAccept}
            type="button"
          >
            <Icon className="size-4" name={isVideo ? "video" : "phone"} />
            <span>
              <LocalizedText text={isVideo ? "Chấp nhận video" : "Chấp nhận"} />
            </span>
          </button>
        </div>

        {isVideo && onAcceptAudioOnly ? (
          <button
            aria-label={translateCurrentUiText("Chỉ nghe thoại")}
            className="flex min-h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            onClick={onAcceptAudioOnly}
            type="button"
          >
            <Icon className="size-3.5 text-[var(--text-secondary)]" name="video-off" />
            <span><LocalizedText text={"Chỉ nghe thoại"} /></span>
          </button>
        ) : null}
      </div>
    </div>
  );
}
