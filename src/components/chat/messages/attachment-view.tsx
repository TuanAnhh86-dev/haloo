"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/chat/shared/chat-icons";
import { CHAT_ATTACHMENT_BUCKET, formatFileSize } from "@/lib/chat/chat-utils";
import { downloadFolderArchive } from "@/lib/chat/folder-archive";
import { createClient } from "@/lib/supabase/client";
import type { ChatAttachment } from "@/types/chat";

function useAttachmentUrl(attachment: ChatAttachment, enabled: boolean) {
  const [url, setUrl] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let isActive = true;
    let objectUrl: string | null = null;
    if (!enabled) return;
    if (!attachment.storage_path) return;
    const client = createClient();
    if (!client) return;
    void client.storage
      .from(CHAT_ATTACHMENT_BUCKET)
      .download(attachment.storage_path)
      .then(({ data, error }) => {
        if (!isActive) return;
        if (error || !data) {
          setLoadError(true);
          return;
        }
        objectUrl = URL.createObjectURL(data);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (!isActive) return;
        setLoadError(true);
      });

    return () => {
      isActive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [attachment.id, attachment.local_send_state, attachment.storage_path, enabled]);

  return { url, isLoading: enabled && !url && !loadError, loadError };
}

export function ChatAttachmentView({
  attachment,
  isPending,
  onOpenImage,
}: {
  attachment: ChatAttachment;
  isPending: boolean;
  onOpenImage: (attachment: ChatAttachment) => void;
}) {
  const previewRef = useRef<HTMLDivElement>(null);
  const [isPreviewVisible, setIsPreviewVisible] = useState(false);
  const wantsPreview = attachment.file_kind === "image" || attachment.file_kind === "video";
  const { url, isLoading, loadError } = useAttachmentUrl(
    attachment,
    wantsPreview &&
      isPreviewVisible &&
      (!isPending || attachment.local_send_state === "uploaded"),
  );
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState(false);
  const extension = attachment.file_name.split(".").pop()?.slice(0, 5).toUpperCase() || "FILE";
  const uploadStatus =
    attachment.local_send_state === "uploading"
      ? "Đang tải lên…"
      : attachment.local_send_state === "uploaded"
        ? "Đã tải lên"
        : attachment.local_send_state === "failed"
          ? "Tải lên thất bại"
          : "Đang chờ tải lên";

  useEffect(() => {
    if (!wantsPreview || !previewRef.current) return;
    if (typeof IntersectionObserver === "undefined") {
      const timeoutId = window.setTimeout(() => setIsPreviewVisible(true), 0);
      return () => window.clearTimeout(timeoutId);
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setIsPreviewVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "120px" },
    );
    observer.observe(previewRef.current);
    return () => observer.disconnect();
  }, [attachment.id, wantsPreview]);

  async function downloadAttachment() {
    const client = createClient();
    if (!client || !attachment.storage_path) return;
    setIsDownloading(true);
    setDownloadError(false);
    try {
      const { data, error } = await client.storage
        .from(CHAT_ATTACHMENT_BUCKET)
        .download(attachment.storage_path);
      if (error || !data) {
        setDownloadError(true);
        return;
      }

      const objectUrl = URL.createObjectURL(data);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = attachment.file_name;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch {
      setDownloadError(true);
    } finally {
      setIsDownloading(false);
    }
  }

  if (attachment.file_kind === "image") {
    return (
      <div className="max-w-[min(18rem,68vw)] overflow-hidden rounded-xl bg-black/15" ref={previewRef}>
        {url ? (
          <button
            aria-label={`Mở ảnh ${attachment.file_name}`}
            className="block max-h-64 w-full cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            onClick={() => onOpenImage(attachment)}
            type="button"
          >
            {/* Supabase Storage downloads use the signed-in session and Storage RLS. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              alt={attachment.file_name}
              className="max-h-64 w-full object-contain"
              loading="lazy"
              src={url}
            />
          </button>
        ) : (
          <div className="grid h-36 w-56 place-items-center text-xs text-[var(--text-secondary)]" role="status">
            {attachment.local_send_state === "failed"
              ? "Tải ảnh lên thất bại"
              : loadError
                ? "Không tải được ảnh"
                : isLoading || isPreviewVisible
                  ? isPending ? "Đang tải ảnh lên…" : "Đang tải ảnh…"
                  : "Ảnh sẽ tải khi hiển thị"}
          </div>
        )}
        <div className="flex items-center justify-between gap-3 px-2.5 py-1.5 text-xs text-white/80">
          <span className="min-w-0 truncate">{attachment.file_name}</span>
          <span className="flex shrink-0 items-center gap-2">
            {downloadError ? <span className="text-[#ffb4ab]" role="alert">Lỗi tải</span> : null}
            {isPending ? <span>{uploadStatus}</span> : null}
            <button
              aria-label={`Tải xuống ${attachment.file_name}`}
              className="grid size-8 place-items-center rounded-full text-white/80 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50"
              disabled={isDownloading || isPending || !attachment.storage_path}
              onClick={() => void downloadAttachment()}
              type="button"
            >
              {isDownloading ? "…" : <Icon className="size-4" name="download" />}
            </button>
          </span>
        </div>
      </div>
    );
  }

  if (attachment.file_kind === "video") {
    return (
      <div className="w-[min(18rem,68vw)] overflow-hidden rounded-xl bg-black/20" ref={previewRef}>
        {url ? (
          <video
            aria-label={attachment.file_name}
            className="max-h-64 w-full bg-black"
            controls
            preload="metadata"
            src={url}
          />
        ) : (
          <div className="grid h-32 place-items-center text-xs text-[var(--text-secondary)]" role="status">
            {attachment.local_send_state === "failed"
              ? "Tải video lên thất bại"
              : loadError
                ? "Không tải được video"
                : isLoading || isPreviewVisible
                  ? isPending ? "Đang tải video lên…" : "Đang tải video…"
                  : "Video sẽ tải khi hiển thị"}
          </div>
        )}
        <div className="flex items-center justify-between gap-3 px-2.5 py-1.5 text-xs text-white/80">
          <span className="min-w-0 truncate">{attachment.file_name}</span>
          <span className="flex shrink-0 items-center gap-2">
            <span>{isPending ? uploadStatus : formatFileSize(attachment.file_size)}</span>
            {downloadError ? <span className="text-[#ffb4ab]" role="alert">Lỗi tải</span> : null}
            <button
              aria-label={`Tải xuống ${attachment.file_name}`}
              className="grid size-8 place-items-center rounded-full text-white/80 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50"
              disabled={isDownloading || isPending || !attachment.storage_path}
              onClick={() => void downloadAttachment()}
              type="button"
            >
              {isDownloading ? "…" : <Icon className="size-4" name="download" />}
            </button>
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex w-[min(18rem,68vw)] min-w-0 items-center gap-3 rounded-xl bg-black/10 px-3 py-2.5">
      <span
        aria-hidden="true"
        className="grid size-10 shrink-0 place-items-center rounded-lg bg-black/15 text-[10px] font-bold tracking-wide text-white"
      >
        {extension}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-white">{attachment.file_name}</span>
        <span className="mt-0.5 block text-xs text-white/70">
          {isPending ? uploadStatus : formatFileSize(attachment.file_size)}
        </span>
        {downloadError ? (
          <span className="mt-0.5 block text-[10px] text-[#ffb4ab]" role="alert">Không tải được tệp.</span>
        ) : null}
      </span>
      <button
        aria-label={`Tải xuống ${attachment.file_name}`}
        className="grid size-9 shrink-0 place-items-center rounded-full text-white/80 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-60"
        disabled={isDownloading || isPending || !attachment.storage_path}
        onClick={() => void downloadAttachment()}
        type="button"
      >
        {isDownloading ? "…" : <Icon className="size-4" name="download" />}
      </button>
    </div>
  );
}

export function FolderAttachmentView({
  attachments,
  sendState,
  onOpenImage,
}: {
  attachments: ChatAttachment[];
  sendState?: "sending" | "failed";
  onOpenImage: (attachment: ChatAttachment) => void;
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [isDownloadingZip, setIsDownloadingZip] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const folderName = attachments[0]?.folder_name ?? "Thư mục";
  const isPending = Boolean(sendState);
  const uploadedCount = attachments.filter(
    (attachment) => attachment.local_send_state === "uploaded",
  ).length;
  const totalSize = attachments.reduce((total, attachment) => total + attachment.file_size, 0);

  async function downloadZip() {
    const client = createClient();
    if (!client || isPending) return;
    setIsDownloadingZip(true);
    setDownloadError(null);
    try {
      const archive = await downloadFolderArchive(client, folderName, attachments);
      const objectUrl = URL.createObjectURL(archive);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = `${folderName}.zip`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch {
      setDownloadError("Không tạo được tệp ZIP. Hãy thử lại.");
    } finally {
      setIsDownloadingZip(false);
    }
  }

  return (
    <section className="w-[min(22rem,72vw)] overflow-hidden rounded-xl bg-black/10" aria-label={`Thư mục ${folderName}`}>
      <button
        aria-expanded={isExpanded}
        className="flex w-full items-center gap-3 p-3 text-left transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        onClick={() => setIsExpanded((expanded) => !expanded)}
        type="button"
      >
        <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-lg bg-black/15 text-white/80">
          <Icon className="size-5" name="folder" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-white">{folderName}</span>
          <span className="block text-xs text-white/70">
            {attachments.length} tệp · {formatFileSize(totalSize)}
          </span>
        </span>
        <span className="text-xs text-white/70">{isExpanded ? "Thu gọn" : "Mở"}</span>
      </button>
      {sendState === "sending" ? (
        <div className="px-3 pb-2" aria-live="polite" role="status">
          <div className="mb-1 flex justify-between text-[10px] text-white/70">
            <span>Đã tải {uploadedCount}/{attachments.length} tệp</span>
            <span>{Math.floor((uploadedCount / Math.max(attachments.length, 1)) * 100)}%</span>
          </div>
          <div className="h-1 overflow-hidden rounded-full bg-black/30">
            <div
              className="h-full rounded-full bg-white/80 transition-[width]"
              style={{ width: `${(uploadedCount / Math.max(attachments.length, 1)) * 100}%` }}
            />
          </div>
        </div>
      ) : null}
      <div className="flex items-center justify-between gap-2 border-t border-white/10 px-3 py-2">
        <span className="min-w-0 truncate text-[10px] text-white/60">
          {sendState === "sending"
            ? `Đang gửi ${uploadedCount}/${attachments.length} tệp`
            : sendState === "failed"
              ? `Gửi thất bại · đã tải ${uploadedCount}/${attachments.length} tệp`
              : "Thư mục đã gửi"}
        </span>
        <button
          className="shrink-0 rounded-md px-2 py-1 text-xs font-medium text-white/85 hover:bg-white/10 disabled:opacity-50"
          disabled={isPending || isDownloadingZip}
          onClick={() => void downloadZip()}
          type="button"
        >
          {isDownloadingZip ? "Đang nén…" : "Tải ZIP"}
        </button>
      </div>
      {downloadError ? <p className="px-3 pb-2 text-xs text-[#ffb4ab]" role="alert">{downloadError}</p> : null}
      {isExpanded ? (
        <div className="max-h-72 space-y-2 overflow-y-auto border-t border-white/10 p-2" role="list" aria-label={`Tệp trong ${folderName}`}>
          {attachments.map((attachment) => (
            <div className="rounded-lg bg-black/10 p-1" key={attachment.id} role="listitem">
              <p className="truncate px-2 py-1 text-[10px] text-white/60" title={attachment.relative_path ?? attachment.file_name}>
                {attachment.relative_path ?? attachment.file_name}
              </p>
              <ChatAttachmentView
                attachment={attachment}
                isPending={isPending}
                onOpenImage={onOpenImage}
              />
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

export function AttachmentLightbox({
  attachment,
  onClose,
}: {
  attachment: ChatAttachment;
  onClose: () => void;
}) {
  const { url, loadError, isLoading } = useAttachmentUrl(attachment, true);

  useEffect(() => {
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  return (
    <div
      aria-label={attachment.file_name}
      aria-modal="true"
      className="fixed inset-0 z-50 grid place-items-center bg-black/90 p-4"
      onClick={onClose}
      role="dialog"
    >
      <button
        aria-label="Đóng ảnh"
        className="absolute right-4 top-4 grid size-11 place-items-center rounded-full bg-white/10 text-xl text-white hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        onClick={onClose}
        type="button"
      >
        ×
      </button>
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          alt={attachment.file_name}
          className="max-h-[90dvh] max-w-full object-contain"
          onClick={(event) => event.stopPropagation()}
          src={url}
        />
      ) : (
        <p className="text-sm text-white" role={loadError ? "alert" : "status"}>
          {loadError ? "Không tải được ảnh." : isLoading ? "Đang tải ảnh…" : "Ảnh chưa sẵn sàng."}
        </p>
      )}
    </div>
  );
}

