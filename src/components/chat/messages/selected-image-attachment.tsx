"use client";

import { useEffect, useRef } from "react";
import type { ChatAttachment } from "@/types/chat";
import { formatFileSize } from "@/lib/chat/chat-utils";

export function SelectedImageAttachment({
  attachment,
  onRemove,
}: {
  attachment: ChatAttachment;
  onRemove: () => void;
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

  return (
    <div className="group relative min-w-0 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)]" role="listitem">
      <div className="relative aspect-square overflow-hidden bg-black/20">
        {attachment.local_file ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img alt="" className="h-full w-full object-cover" ref={imageRef} />
        ) : (
          <span aria-hidden="true" className="grid h-full place-items-center text-xs text-[var(--text-muted)]">Ảnh</span>
        )}
        <button
          aria-label={`Bỏ ${attachment.file_name}`}
          className="absolute right-1 top-1 grid size-7 place-items-center rounded-full bg-black/75 text-sm text-white opacity-100 transition-colors hover:bg-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
          onClick={onRemove}
          type="button"
        >
          ×
        </button>
      </div>
      <div className="px-1.5 py-1">
        <p className="truncate text-[10px] leading-4 text-[var(--foreground)]" title={attachment.file_name}>{attachment.file_name}</p>
        <p
          className={`truncate text-[10px] leading-4 ${attachment.local_send_state === "failed" ? "text-[var(--status-error)]" : "text-[var(--text-secondary)]"}`}
          title={attachment.local_error}
        >
          {attachment.local_send_state === "uploading"
            ? "Đang tải lên…"
            : attachment.local_send_state === "failed"
              ? "Lỗi tải lên · sẽ thử lại khi gửi"
              : attachment.local_send_state === "uploaded"
                ? `Đã tải lên · ${formatFileSize(attachment.file_size)}`
                : formatFileSize(attachment.file_size)}
        </p>
      </div>
    </div>
  );
}
