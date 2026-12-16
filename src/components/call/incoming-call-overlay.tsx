"use client";

import { Icon } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { LocalizedText } from "@/components/common/localized-text";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import type { CallType } from "@/lib/call/call-types";

export function IncomingCallOverlay({
  callerId,
  callerName,
  callerAvatar,
  title,
  callType,
  onDecline,
  onAccept,
  onAcceptAudioOnly,
  onMinimize,
}: {
  callerId: string;
  callerName: string;
  callerAvatar: string | null;
  title: string;
  callType: CallType;
  onDecline: () => void;
  onAccept: () => void;
  onAcceptAudioOnly?: () => void;
  onMinimize?: () => void;
}) {
  const isVideo = callType === "video";

  return (
    <div
      aria-live="assertive"
      aria-modal="true"
      aria-label={translateCurrentUiText(isVideo ? "Cuộc gọi video đến" : "Cuộc gọi thoại đến")}
      className="fixed inset-0 z-[9995] flex h-[100dvh] w-[100dvw] flex-col items-center justify-between overflow-hidden bg-[var(--call-stage-bg)] text-[var(--call-stage-text)]"
      style={{
        paddingTop: "max(3rem, env(safe-area-inset-top))",
        paddingBottom: "max(2.75rem, env(safe-area-inset-bottom))",
        paddingLeft: "max(1.5rem, env(safe-area-inset-left))",
        paddingRight: "max(1.5rem, env(safe-area-inset-right))",
      }}
      role="dialog"
    >
      {/* Subtle blurred avatar backdrop */}
      {callerAvatar ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 scale-125 bg-cover bg-center opacity-20 blur-3xl"
          style={{ backgroundImage: `url(${callerAvatar})` }}
        />
      ) : null}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[var(--call-stage-bg)]/80 backdrop-blur-[2px]"
      />

      {/* Call type badge & optional minimize-to-chat button */}
      <div className="relative z-10 flex w-full items-center justify-center">
        {onMinimize ? (
          <button
            aria-label={translateCurrentUiText("Thu nhỏ cuộc gọi")}
            className="absolute left-0 grid size-10 place-items-center rounded-full border border-[var(--call-stage-border)] bg-[var(--call-stage-surface)] text-[var(--call-stage-muted)] backdrop-blur-md transition-colors hover:bg-[var(--call-stage-control)] hover:text-[var(--call-stage-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            onClick={onMinimize}
            type="button"
          >
            <Icon className="size-4" name="minimize" />
          </button>
        ) : null}
        <div className="flex items-center gap-2 rounded-full border border-[var(--call-stage-border)] bg-[var(--call-stage-surface)] px-4 py-1.5 text-xs font-medium text-[var(--call-stage-text)] backdrop-blur-md">
          <Icon
            className="size-4 text-[var(--call-stage-accent)]"
            name={isVideo ? "video" : "phone"}
          />
          <span>
            <LocalizedText
              text={isVideo ? "Cuộc gọi video đến..." : "Cuộc gọi thoại đến..."}
            />
          </span>
        </div>
      </div>

      {/* Caller identity center stage */}
      <div className="relative z-10 flex flex-col items-center text-center">
        <div className="relative">
          <span className="pointer-events-none absolute -inset-5 animate-ping rounded-full bg-[var(--status-success)]/20 motion-reduce:animate-none" />
          <span className="pointer-events-none absolute -inset-2.5 rounded-full bg-[var(--call-stage-accent)]/15" />
          <ProfileAvatar
            className="relative size-28 text-3xl shadow-2xl sm:size-32"
            profile={{
              id: callerId,
              username: null,
              display_name: callerName,
              avatar_url: callerAvatar,
            }}
          />
        </div>
        <h2 className="mt-7 max-w-[20rem] truncate text-2xl font-semibold tracking-tight text-[var(--call-stage-text)] sm:max-w-[28rem] sm:text-3xl">
          {title}
        </h2>
      </div>

      {/* Primary Circular Answer / Decline Action Controls */}
      <div className="relative z-10 flex w-full max-w-xs flex-col items-center gap-5">
        {isVideo && onAcceptAudioOnly ? (
          <button
            aria-label={translateCurrentUiText("Chỉ nghe thoại")}
            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-full border border-[var(--call-stage-border)] bg-[var(--call-stage-surface)] px-5 text-xs font-medium text-[var(--call-stage-text)] backdrop-blur-md transition-colors hover:bg-[var(--call-stage-control)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            onClick={onAcceptAudioOnly}
            type="button"
          >
            <Icon className="size-4 text-[var(--call-stage-muted)]" name="video-off" />
            <span><LocalizedText text={"Chỉ nghe thoại"} /></span>
          </button>
        ) : null}

        <div className="flex w-full items-center justify-around gap-8">
          <div className="flex flex-col items-center gap-2">
            <button
              aria-label={translateCurrentUiText("Từ chối cuộc gọi")}
              className="grid size-16 place-items-center rounded-full bg-[#ea4335] text-white shadow-2xl transition-transform duration-150 hover:bg-[#d93025] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] sm:size-[4.5rem]"
              onClick={onDecline}
              type="button"
            >
              <Icon className="size-7 rotate-[135deg]" name="phone" />
            </button>
            <span className="text-xs font-medium text-[var(--call-stage-muted)]">
              <LocalizedText text={"Từ chối"} />
            </span>
          </div>

          <div className="flex flex-col items-center gap-2">
            <button
              aria-label={translateCurrentUiText("Nghe máy")}
              className="grid size-16 place-items-center rounded-full bg-[#34a853] text-white shadow-2xl transition-transform duration-150 hover:bg-[#2d9247] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] sm:size-[4.5rem]"
              onClick={onAccept}
              type="button"
            >
              <Icon className="size-7" name={isVideo ? "video" : "phone"} />
            </button>
            <span className="text-xs font-medium text-[var(--call-stage-muted)]">
              <LocalizedText text={"Nghe máy"} />
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
