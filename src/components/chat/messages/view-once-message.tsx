"use client";

import { useEffect, type ReactNode } from "react";
import { Icon } from "@/components/chat/shared/chat-icons";
import { OpenMojiText } from "@/components/chat/messages/openmoji-text";
import { useAttachmentUrl, isVideoAttachment, isAudioAttachment } from "@/components/chat/messages/attachment-view";
import { LocalizedText } from "@/components/common/localized-text";
import { getCloudinaryVideoUrls, isCloudinaryVideoUrl } from "@/lib/chat/cloudinary";
import { formatMessageTime } from "@/lib/chat/chat-utils";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import type { ChatAttachment, ChatMessage } from "@/types/chat";

function getViewOnceTitle(mediaKind?: ChatMessage["view_once_media_kind"]) {
  if (mediaKind === "image") return "Ảnh đọc 1 lần";
  if (mediaKind === "video") return "Video đọc 1 lần";
  if (mediaKind === "audio") return "Ghi âm đọc 1 lần";
  if (mediaKind === "file") return "Tệp đọc 1 lần";
  return "Tin nhắn đọc 1 lần";
}

export function ViewOnceMessageCard({
  message,
  isOwnMessage,
  isOpening = false,
  onOpen,
  deliveryStatus,
}: {
  message: ChatMessage;
  isOwnMessage: boolean;
  isOpening?: boolean;
  onOpen: () => void;
  deliveryStatus?: ReactNode;
}) {
  const isConsumed = Boolean(message.view_once_consumed);
  const titleText = getViewOnceTitle(message.view_once_media_kind);

  if (isOwnMessage) {
    return (
      <div className="flex items-center gap-2.5 select-none">
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-white/15">
          <Icon className="size-4" name="view-once" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold leading-tight">
            <LocalizedText text={titleText} />
          </p>
          <p className="mt-0.5 flex items-center gap-1.5 text-[11px] opacity-80">
            <LocalizedText text={isConsumed ? "Đã mở" : "Chưa mở"} />
            {message.is_silent ? <Icon className="size-3 shrink-0" name="bell-off" /> : null}
          </p>
        </div>
        {deliveryStatus}
      </div>
    );
  }

  if (isConsumed) {
    return (
      <div className="flex items-center gap-2 py-0.5 text-[var(--text-secondary)] select-none">
        <Icon className="size-4 shrink-0 opacity-75" name="view-once" />
        <span className="text-[13px] italic">
          <LocalizedText text="Tin nhắn đọc 1 lần đã hết hạn" />
        </span>
        {message.is_silent ? <Icon className="size-3 shrink-0 opacity-70" name="bell-off" /> : null}
      </div>
    );
  }

  return (
    <button
      className="flex w-full items-center gap-2.5 text-left transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
      disabled={isOpening || Boolean(message.local_send_state)}
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
      type="button"
    >
      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[var(--accent)]/15 text-[var(--accent)]">
        <Icon className="size-4" name="view-once" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-semibold leading-tight text-[var(--foreground)]">
          <LocalizedText text={titleText} />
        </span>
        <span className="mt-0.5 flex items-center gap-1.5 text-[11px] font-medium text-[var(--accent)]">
          <LocalizedText text={isOpening ? "Đang mở…" : "Nhấn để mở"} />
          {message.is_silent ? (
            <Icon className="size-3 shrink-0 text-[var(--text-secondary)]" name="bell-off" />
          ) : null}
        </span>
      </span>
    </button>
  );
}

function ViewOnceAttachmentPreview({ attachment }: { attachment: ChatAttachment }) {
  const { url, loadError } = useAttachmentUrl(attachment, true);
  const isVideo = isVideoAttachment(attachment);
  const isAudio = isAudioAttachment(attachment);
  const isImage = attachment.file_kind === "image" || attachment.mime_type.startsWith("image/");

  if (loadError) {
    return (
      <div className="rounded-xl border border-white/10 bg-white/5 px-4 py-6 text-center text-xs text-white/70">
        <LocalizedText text="Không tải được tệp đính kèm." />
      </div>
    );
  }

  if (!url) {
    return (
      <div className="flex h-48 items-center justify-center rounded-xl bg-white/5 text-xs text-white/70">
        <LocalizedText text="Đang tải..." />
      </div>
    );
  }

  if (isImage) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- Ephemeral signed image URL for view-once media
      <img
        alt={attachment.file_name}
        className="max-h-[65dvh] w-full rounded-xl object-contain select-none"
        draggable={false}
        onContextMenu={(event) => event.preventDefault()}
        src={url}
      />
    );
  }

  if (isVideo) {
    const cloud = isCloudinaryVideoUrl(url) ? getCloudinaryVideoUrls(url) : null;
    return (
      <video
        autoPlay
        className="max-h-[65dvh] w-full rounded-xl bg-black object-contain"
        controls
        controlsList="nodownload noplaybackrate"
        onContextMenu={(event) => event.preventDefault()}
        playsInline
        poster={cloud?.posterUrl}
        src={cloud?.playUrl ?? url}
      />
    );
  }

  if (isAudio) {
    return (
      <audio
        autoPlay
        className="w-full"
        controls
        controlsList="nodownload"
        src={url}
      />
    );
  }

  return (
    <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-3.5 py-3 text-xs text-white">
      <Icon className="size-5 shrink-0 text-white/80" name="file" />
      <span className="min-w-0 flex-1 truncate">{attachment.file_name}</span>
    </div>
  );
}

export type ActiveViewOnceContent = {
  messageId: string;
  conversationId: string;
  senderName: string;
  createdAt: string;
  body: string;
  attachments: ChatAttachment[];
  error: string | null;
};

export function ViewOnceViewerModal({
  content,
  onClose,
}: {
  content: ActiveViewOnceContent | null;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!content) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [content, onClose]);

  if (!content) return null;

  return (
    <div
      aria-label={translateCurrentUiText("Tin nhắn đọc 1 lần")}
      aria-modal="true"
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
      onClick={onClose}
      role="dialog"
    >
      <div
        className="flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#18181b] text-white shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-white/10 text-[var(--accent)]">
              <Icon className="size-4" name="view-once" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">
                {content.senderName}
              </p>
              <p className="truncate text-[11px] text-white/60">
                <LocalizedText text="Đọc 1 lần · Biến mất sau khi đóng" />
                {content.createdAt ? ` · ${formatMessageTime(content.createdAt)}` : ""}
              </p>
            </div>
          </div>
          <button
            aria-label={translateCurrentUiText("Đóng")}
            className="grid size-8 shrink-0 place-items-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            onClick={onClose}
            type="button"
          >
            <Icon className="size-4" name="close" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 select-none">
          {content.error ? (
            <p className="rounded-xl bg-red-500/15 px-3 py-2 text-center text-xs text-red-300">
              {content.error}
            </p>
          ) : (
            <>
              {content.attachments.map((attachment) => (
                <ViewOnceAttachmentPreview attachment={attachment} key={attachment.id} />
              ))}
              {content.body.trim() ? (
                <div className="rounded-xl bg-white/8 px-3.5 py-3 text-[15px] leading-relaxed text-white whitespace-pre-wrap [overflow-wrap:anywhere]">
                  <OpenMojiText text={content.body} />
                </div>
              ) : null}
            </>
          )}
        </div>

        <div className="border-t border-white/10 px-4 py-2.5 text-center">
          <button
            className="w-full rounded-xl bg-white/12 py-2 text-xs font-semibold text-white transition-colors hover:bg-white/20"
            onClick={onClose}
            type="button"
          >
            <LocalizedText text="Đã xem · Đóng" />
          </button>
        </div>
      </div>
    </div>
  );
}
