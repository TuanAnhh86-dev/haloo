"use client";

import { useEffect, useRef } from "react";
import type { ChatAttachment } from "@/types/chat";
import { formatFileSize } from "@/lib/chat/chat-utils";
import { LocalizedText } from "@/components/common/localized-text";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";

export function SelectedImageAttachment({
  attachment,
  onRemove,
  onRetry,
}: {
  attachment: ChatAttachment;
  onRemove: () => void;
  onRetry?: () => void;
}) {
  const imageRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    if (!attachment.local_file) return;
    const url = URL.createObjectURL(attachment.local_file);
    const image = imageRef.current;
    if (image) image.src = url;
    return () => {
      if (image) image.removeAttribute("src");
      URL.revokeObjectURL(url);
    };
  }, [attachment.local_file]);

  const progress =
    typeof attachment.local_upload_progress === "number"
      ? Math.max(0, Math.min(100, attachment.local_upload_progress))
      : 0;
  const statusLabel =
    attachment.local_send_state === "uploading"
      ? attachment.local_upload_phase === "preparing"
        ? translateCurrentUiText("Đang nén ảnh…")
        : progress > 0
          ? `${translateCurrentUiText("Đang tải lên")} ${progress}%…`
          : translateCurrentUiText("Đang tải lên…")
      : attachment.local_send_state === "failed"
        ? translateCurrentUiText("Tải lên thất bại")
        : attachment.local_send_state === "uploaded"
          ? `${translateCurrentUiText("Đã tải lên")} · ${formatFileSize(attachment.file_size)}`
          : translateCurrentUiText("Đang chờ tải lên");

  return (
    <div className="group relative min-w-0 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)]" role="listitem">
      <div className="relative aspect-square overflow-hidden bg-[var(--surface-input)]">
        {attachment.local_file ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img alt="" className="h-full w-full object-cover" ref={imageRef} />
        ) : (
          <span aria-hidden="true" className="grid h-full place-items-center text-xs text-[var(--text-muted)]"><LocalizedText text={"Ảnh"} /></span>
        )}
        {attachment.local_send_state === "failed" && onRetry ? (
          <div className="absolute inset-0 grid place-items-center bg-black/60 p-1.5">
            <button
              aria-label={`${translateCurrentUiText("Thử lại tải")} ${attachment.file_name}`}
              className="rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-neutral-900 shadow hover:bg-neutral-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              onClick={onRetry}
              type="button"
            >
              <LocalizedText text={"Thử lại"} />
            </button>
          </div>
        ) : null}
        {attachment.local_send_state === "uploading" && progress > 0 ? (
          <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-1 bg-black/45">
            <div className="h-full bg-white/90 transition-[width]" style={{ width: `${progress}%` }} />
          </div>
        ) : null}
        <button
          aria-label={`Bỏ ${attachment.file_name}`}
          className="absolute right-1 top-1 grid size-7 place-items-center rounded-full bg-black/75 text-sm text-white opacity-100 transition-colors hover:bg-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
          onClick={onRemove}
          type="button"
        >
          <LocalizedText text={"×"} /></button>
      </div>
      <div className="px-1.5 py-1">
        <p className="truncate text-[10px] leading-4 text-[var(--foreground)]" title={attachment.file_name}>{attachment.file_name}</p>
        <p
          className={`truncate text-[10px] leading-4 ${attachment.local_send_state === "failed" ? "text-[var(--status-error)]" : "text-[var(--text-secondary)]"}`}
          title={attachment.local_error}
        >
          {statusLabel}
        </p>
      </div>
    </div>
  );
}
