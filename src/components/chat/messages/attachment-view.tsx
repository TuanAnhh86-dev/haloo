"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { Icon } from "@/components/chat/shared/chat-icons";
import { CHAT_ATTACHMENT_BUCKET, formatFileSize } from "@/lib/chat/chat-utils";
import { downloadFolderArchive } from "@/lib/chat/folder-archive";
import { useAnimatedClose } from "@/hooks/use-animated-close";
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
  onDoubleClickImage,
  hideImageFileName = false,
  imageFit = "cover",
  compact = false,
}: {
  attachment: ChatAttachment;
  isPending: boolean;
  onOpenImage: (attachment: ChatAttachment) => void;
  onDoubleClickImage?: () => void;
  hideImageFileName?: boolean;
  imageFit?: "cover" | "contain";
  compact?: boolean;
}) {
  const previewRef = useRef<HTMLDivElement>(null);
  const openImageTimerRef = useRef<number | null>(null);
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
    return () => {
      if (openImageTimerRef.current !== null) window.clearTimeout(openImageTimerRef.current);
    };
  }, []);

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

  if (compact) {
    const preview = attachment.file_kind === "image" && url ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img alt="" className="h-full w-full object-contain" loading="lazy" src={url} />
    ) : (
      <span className="text-[9px] font-bold tracking-wide text-white/70">
        {attachment.file_name.split(".").pop()?.slice(0, 4).toUpperCase() || "FILE"}
      </span>
    );
    return (
      <div className="flex min-w-0 items-center gap-2 rounded-lg px-1.5 py-1" ref={previewRef}>
        {attachment.file_kind === "image" ? (
          <button aria-label={`Mở ảnh ${attachment.file_name}`} className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-md bg-black/20" onClick={() => onOpenImage(attachment)} type="button">
            {preview}
          </button>
        ) : (
          <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-md bg-white/5">{preview}</span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs text-white/90" title={attachment.relative_path ?? attachment.file_name}>{attachment.relative_path ?? attachment.file_name}</span>
          <span className="block truncate text-[10px] text-white/55">{isPending ? uploadStatus : formatFileSize(attachment.file_size)}</span>
        </span>
        <button aria-label={`Tải xuống ${attachment.file_name}`} className="grid size-8 shrink-0 place-items-center rounded-full text-white/65 hover:bg-white/10 hover:text-white disabled:opacity-40" disabled={isDownloading || isPending || !attachment.storage_path} onClick={() => void downloadAttachment()} type="button">
          {isDownloading ? "…" : <Icon className="size-4" name="download" />}
        </button>
      </div>
    );
  }

  if (attachment.file_kind === "image") {
    return (
      <div className={`${hideImageFileName ? "relative w-[min(24rem,72vw)]" : "max-w-[min(18rem,68vw)]"} overflow-hidden rounded-xl bg-black/15`} ref={previewRef}>
        {url ? (
          <button
            aria-label={`Mở ảnh ${attachment.file_name}`}
            data-message-image="true"
            className={`block w-full cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${hideImageFileName ? imageFit === "cover" ? "aspect-square" : "max-h-[min(32rem,65vh)]" : "max-h-64"}`}
            onClick={() => {
              if (openImageTimerRef.current !== null) window.clearTimeout(openImageTimerRef.current);
              openImageTimerRef.current = window.setTimeout(() => {
                onOpenImage(attachment);
                openImageTimerRef.current = null;
              }, 220);
            }}
            onDoubleClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              if (openImageTimerRef.current !== null) window.clearTimeout(openImageTimerRef.current);
              openImageTimerRef.current = null;
              if (onDoubleClickImage) onDoubleClickImage();
              else onOpenImage(attachment);
            }}
            type="button"
          >
            {/* Supabase Storage downloads use the signed-in session and Storage RLS. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              alt={attachment.file_name}
              className={hideImageFileName ? imageFit === "cover" ? "h-full w-full object-cover" : "max-h-[min(32rem,65vh)] w-full object-contain" : "max-h-64 w-full object-contain"}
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
        <div className={`flex items-center justify-between gap-3 text-xs text-white/80 ${hideImageFileName ? "absolute bottom-1 right-1 rounded-full bg-black/65 p-0.5" : "px-2.5 py-1.5"}`}>
          {!hideImageFileName ? <span className="min-w-0 truncate">{attachment.file_name}</span> : null}
          <span className="flex shrink-0 items-center gap-2">
            {downloadError ? <span className="text-[var(--status-error)]" role="alert">Lỗi tải</span> : null}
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
            {downloadError ? <span className="text-[var(--status-error)]" role="alert">Lỗi tải</span> : null}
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
    <div className="flex w-[min(18rem,68vw)] min-w-0 items-center gap-3 rounded-xl border border-white/10 bg-black/10 px-3 py-2.5">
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
          <span className="mt-0.5 block text-[10px] text-[var(--status-error)]" role="alert">Không tải được tệp.</span>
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

export function ImageGrid({
  attachments,
  isPending,
  onOpenImage,
  onDoubleClickImage,
}: {
  attachments: ChatAttachment[];
  isPending: boolean;
  onOpenImage: (attachment: ChatAttachment) => void;
  onDoubleClickImage?: () => void;
}) {
  const shown = attachments.slice(0, 4);
  const columns = shown.length === 1 ? "grid-cols-1" : "grid-cols-2";
  return (
    <div aria-label={`${attachments.length} ảnh`} className={`grid ${columns} w-full max-w-[min(24rem,72vw)] gap-1.5 overflow-hidden rounded-xl`}>
      {shown.map((attachment, index) => (
        <div className={`relative min-h-20 overflow-hidden rounded-lg bg-black/20 ${shown.length === 3 && index === 0 ? "row-span-2" : ""}`} key={attachment.id}>
          <ChatAttachmentView attachment={attachment} hideImageFileName imageFit="contain" isPending={isPending} onOpenImage={onOpenImage} onDoubleClickImage={onDoubleClickImage} />
          {index === 3 && attachments.length > 4 ? (
            <button aria-label={`Mở ảnh, còn ${attachments.length - 4} ảnh khác`} className="absolute inset-0 grid place-items-center bg-black/60 text-xl font-semibold text-white" onClick={() => onOpenImage(attachment)} type="button">+{attachments.length - 4}</button>
          ) : null}
        </div>
      ))}
    </div>
  );
}

export function FolderAttachmentView({
  attachments,
  sendState,
  onOpenImage,
  onDoubleClickImage,
  onDoubleClickFolder,
}: {
  attachments: ChatAttachment[];
  sendState?: "sending" | "failed";
  onOpenImage: (attachment: ChatAttachment) => void;
  onDoubleClickImage?: () => void;
  onDoubleClickFolder?: () => void;
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [isDownloadingZip, setIsDownloadingZip] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const folderClickTimerRef = useRef<number | null>(null);
  const folderName = attachments[0]?.folder_name ?? "Thư mục";
  const isPending = Boolean(sendState);
  const uploadedCount = attachments.filter(
    (attachment) => attachment.local_send_state === "uploaded",
  ).length;
  const totalSize = attachments.reduce((total, attachment) => total + attachment.file_size, 0);

  useEffect(() => () => {
    if (folderClickTimerRef.current !== null) window.clearTimeout(folderClickTimerRef.current);
  }, []);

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
    <section className="w-[min(24rem,72vw)] overflow-hidden rounded-xl border border-white/10 bg-black/10" aria-label={`Thư mục ${folderName}`}>
      <button
        aria-expanded={isExpanded}
        onDoubleClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (folderClickTimerRef.current !== null) window.clearTimeout(folderClickTimerRef.current);
          folderClickTimerRef.current = null;
          onDoubleClickFolder?.();
        }}
        className="flex w-full items-center gap-3 p-3 text-left transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        onClick={() => {
          if (folderClickTimerRef.current !== null) window.clearTimeout(folderClickTimerRef.current);
          folderClickTimerRef.current = window.setTimeout(() => {
            setIsExpanded((expanded) => !expanded);
            folderClickTimerRef.current = null;
          }, 220);
        }}
        type="button"
      >
        <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-xl bg-white/5 text-white/80 ring-1 ring-white/10">
          <Icon className="size-5" name="folder" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-white">{folderName}</span>
          <span className="block text-xs text-white/70">
            {attachments.length} tệp · {formatFileSize(totalSize)}
          </span>
        </span>
        <span className="rounded-md bg-white/5 px-2.5 py-1.5 text-xs font-medium text-white/80">{isExpanded ? "Thu gọn" : "Xem tệp"}</span>
      </button>
      {!isExpanded ? (
        <div className="space-y-1 border-t border-white/10 px-3 py-2" aria-label="Một số tệp trong thư mục">
          {attachments.slice(0, 3).map((attachment) => (
            <div className="flex min-w-0 items-center gap-2 rounded-md px-1 py-1" key={attachment.id}>
              <span className="grid size-7 shrink-0 place-items-center rounded-md bg-white/5 text-[8px] font-bold text-white/65">
                {attachment.file_name.split(".").pop()?.slice(0, 3).toUpperCase() || "FILE"}
              </span>
              <span className="min-w-0 flex-1 truncate text-xs text-white/80" title={attachment.relative_path ?? attachment.file_name}>
                {attachment.relative_path ?? attachment.file_name}
              </span>
              <span className="shrink-0 text-[10px] tabular-nums text-white/50">{formatFileSize(attachment.file_size)}</span>
            </div>
          ))}
          {attachments.length > 3 ? <p className="px-1 pt-0.5 text-[10px] text-white/50">Và {attachments.length - 3} tệp khác</p> : null}
        </div>
      ) : null}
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
      {downloadError ? <p className="px-3 pb-2 text-xs text-[var(--status-error)]" role="alert">{downloadError}</p> : null}
      {isExpanded ? (
        <div className="max-h-72 space-y-2 overflow-y-auto border-t border-white/10 p-2" role="list" aria-label={`Tệp trong ${folderName}`}>
          {attachments.map((attachment) => (
            <div className="rounded-lg bg-black/10 p-1" key={attachment.id} role="listitem">
              <p className="truncate px-2 py-1 text-[10px] text-white/60" title={attachment.relative_path ?? attachment.file_name}>
                {attachment.relative_path ?? attachment.file_name}
              </p>
              <ChatAttachmentView
                attachment={attachment}
                compact
                isPending={isPending}
                onOpenImage={onOpenImage}
                onDoubleClickImage={onDoubleClickImage}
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
  attachments = [attachment],
  onClose,
}: {
  attachment: ChatAttachment;
  attachments?: ChatAttachment[];
  onClose: () => void;
}) {
  const { isClosing, closeWithAnimation } = useAnimatedClose(onClose);
  const gallery = attachments.filter((item) => item.file_kind === "image");
  const [index, setIndex] = useState(Math.max(0, gallery.findIndex((item) => item.id === attachment.id)));
  const current = gallery[index] ?? attachment;
  const { url, loadError, isLoading } = useAttachmentUrl(current, true);
  const imageRef = useRef<HTMLImageElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [color, setColor] = useState("#ff3b30");
  const [brushSize, setBrushSize] = useState(5);
  const [tool, setTool] = useState<"draw" | "erase" | "pan">("draw");
  const [isDrawing, setIsDrawing] = useState(false);
  const [undoStack, setUndoStack] = useState<ImageData[]>([]);
  const [redoStack, setRedoStack] = useState<ImageData[]>([]);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const pointerRef = useRef<{ x: number; y: number } | null>(null);

  const moveGallery = useCallback((delta: number) => {
    if (gallery.length < 2) return;
    setIndex((currentIndex) => (currentIndex + delta + gallery.length) % gallery.length);
    setZoom(1);
    setRotation(0);
    setPan({ x: 0, y: 0 });
    setUndoStack([]);
    setRedoStack([]);
  }, [gallery.length]);

  useEffect(() => {
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") closeWithAnimation();
      if (event.key === "ArrowLeft" && gallery.length > 1) moveGallery(-1);
      if (event.key === "ArrowRight" && gallery.length > 1) moveGallery(1);
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [closeWithAnimation, gallery.length, moveGallery]);

  function saveCanvasState() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    setUndoStack((currentStack) => [...currentStack, context.getImageData(0, 0, canvas.width, canvas.height)]);
    setRedoStack([]);
  }

  function undo() {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context || undoStack.length === 0) return;
    setRedoStack((stack) => [...stack, context.getImageData(0, 0, canvas.width, canvas.height)]);
    const previous = undoStack.at(-1)!;
    context.putImageData(previous, 0, 0);
    setUndoStack((stack) => stack.slice(0, -1));
  }

  function redo() {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context || redoStack.length === 0) return;
    setUndoStack((stack) => [...stack, context.getImageData(0, 0, canvas.width, canvas.height)]);
    context.putImageData(redoStack.at(-1)!, 0, 0);
    setRedoStack((stack) => stack.slice(0, -1));
  }

  function onCanvasPointerDown(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (tool === "pan") {
      pointerRef.current = { x: event.clientX - pan.x, y: event.clientY - pan.y };
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    const canvas = event.currentTarget;
    const bounds = canvas.getBoundingClientRect();
    const context = canvas.getContext("2d");
    if (!context) return;
    saveCanvasState();
    context.globalCompositeOperation = tool === "erase" ? "destination-out" : "source-over";
    context.strokeStyle = color;
    context.lineWidth = brushSize * (canvas.width / bounds.width);
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.moveTo((event.clientX - bounds.left) * canvas.width / bounds.width, (event.clientY - bounds.top) * canvas.height / bounds.height);
    canvas.setPointerCapture(event.pointerId);
    setIsDrawing(true);
  }

  function onCanvasPointerMove(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (tool === "pan" && pointerRef.current) {
      setPan({ x: event.clientX - pointerRef.current.x, y: event.clientY - pointerRef.current.y });
      return;
    }
    if (!isDrawing) return;
    const canvas = event.currentTarget;
    const bounds = canvas.getBoundingClientRect();
    const context = canvas.getContext("2d");
    if (!context) return;
    context.lineTo((event.clientX - bounds.left) * canvas.width / bounds.width, (event.clientY - bounds.top) * canvas.height / bounds.height);
    context.stroke();
  }

  function finishCanvasPointer() {
    setIsDrawing(false);
    pointerRef.current = null;
  }

  async function downloadEditedImage() {
    const image = imageRef.current;
    if (!image?.naturalWidth) return;
    const overlay = canvasRef.current;
    const hasDrawing = Boolean(overlay?.getContext("2d")?.getImageData(0, 0, overlay.width, overlay.height).data.some((value, index) => index % 4 === 3 && value > 0));
    if (!hasDrawing && rotation % 360 === 0) {
      const client = createClient();
      if (!client) return;
      const { data, error } = await client.storage.from(CHAT_ATTACHMENT_BUCKET).download(current.storage_path);
      if (error || !data) return;
      const originalUrl = URL.createObjectURL(data);
      const originalLink = document.createElement("a");
      originalLink.href = originalUrl;
      originalLink.download = current.file_name;
      originalLink.click();
      window.setTimeout(() => URL.revokeObjectURL(originalUrl), 1000);
      return;
    }
    const swap = Math.abs(rotation % 180) === 90;
    const output = document.createElement("canvas");
    output.width = swap ? image.naturalHeight : image.naturalWidth;
    output.height = swap ? image.naturalWidth : image.naturalHeight;
    const context = output.getContext("2d");
    if (!context) return;
    context.translate(output.width / 2, output.height / 2);
    context.rotate(rotation * Math.PI / 180);
    context.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
    if (overlay) context.drawImage(overlay, -image.naturalWidth / 2, -image.naturalHeight / 2);
    const blob = await new Promise<Blob | null>((resolve) => output.toBlob(resolve, "image/png"));
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = current.file_name.replace(/\.[^.]+$/, "") + "-edited.png";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function restoreImage() {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (canvas && context) context.clearRect(0, 0, canvas.width, canvas.height);
    setRotation(0);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setUndoStack([]);
    setRedoStack([]);
  }

  return (
    <div
      aria-label={`Trình xem ảnh: ${current.file_name}`}
      aria-modal="true"
      className="motion-overlay fixed inset-0 z-50 flex flex-col bg-black/95 p-3 sm:p-5"
      data-motion-closing={isClosing || undefined}
      onClick={(event) => { if (event.target === event.currentTarget) closeWithAnimation(); }}
      role="dialog"
    >
      <header className="flex shrink-0 items-center justify-between gap-3 pb-3 text-sm text-white">
        <span className="min-w-0 truncate">{current.file_name}{gallery.length > 1 ? ` · ${index + 1}/${gallery.length}` : ""}</span>
        <div className="flex items-center gap-2">
          {gallery.length > 1 ? <><button aria-label="Ảnh trước" className="grid size-9 place-items-center rounded-full bg-white/10" onClick={() => moveGallery(-1)} type="button">‹</button><button aria-label="Ảnh tiếp" className="grid size-9 place-items-center rounded-full bg-white/10" onClick={() => moveGallery(1)} type="button">›</button></> : null}
          <button aria-label="Đóng ảnh" className="grid size-9 place-items-center rounded-full bg-white/10 text-lg" onClick={closeWithAnimation} type="button">×</button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden" onClick={(event) => event.stopPropagation()}>
      {url ? (
        <div className="relative flex max-h-full max-w-full items-center justify-center" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rotation}deg)` }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img alt={current.file_name} className="max-h-[72dvh] max-w-[90vw] select-none object-contain" draggable={false} onLoad={(event) => {
            const canvas = canvasRef.current;
            if (!canvas) return;
            canvas.width = event.currentTarget.naturalWidth;
            canvas.height = event.currentTarget.naturalHeight;
          }} ref={imageRef} src={url} />
          <canvas aria-label="Vẽ lên ảnh" className="absolute inset-0 h-full w-full touch-none" onPointerCancel={finishCanvasPointer} onPointerDown={onCanvasPointerDown} onPointerMove={onCanvasPointerMove} onPointerUp={finishCanvasPointer} ref={canvasRef} />
        </div>
      ) : (
        <p className="text-sm text-white" role={loadError ? "alert" : "status"}>
          {loadError ? "Không tải được ảnh." : isLoading ? "Đang tải ảnh…" : "Ảnh chưa sẵn sàng."}
        </p>
      )}
      </div>
      <footer className="max-h-36 shrink-0 overflow-y-auto pt-3">
        <div className="flex flex-wrap items-center justify-center gap-2">
        <button className={`rounded-lg px-3 py-2 text-xs ${tool === "draw" ? "bg-[var(--accent)] text-white" : "bg-white/10 text-white"}`} onClick={() => setTool("draw")} type="button">Vẽ</button>
        <input aria-label="Màu nét vẽ" className="size-9 rounded-lg border-0 bg-transparent" onChange={(event) => setColor(event.target.value)} type="color" value={color} />
        <input aria-label="Độ dày nét" className="w-20 accent-blue-500" max="24" min="1" onChange={(event) => setBrushSize(Number(event.target.value))} type="range" value={brushSize} />
        <button className={`rounded-lg px-3 py-2 text-xs ${tool === "erase" ? "bg-[var(--accent)] text-white" : "bg-white/10 text-white"}`} onClick={() => setTool("erase")} type="button">Tẩy</button>
        <button aria-label="Hoàn tác" className="rounded-lg bg-white/10 px-3 py-2 text-white disabled:opacity-40" disabled={!undoStack.length} onClick={undo} type="button">↶</button>
        <button aria-label="Làm lại" className="rounded-lg bg-white/10 px-3 py-2 text-white disabled:opacity-40" disabled={!redoStack.length} onClick={redo} type="button">↷</button>
        <button className="rounded-lg bg-white/10 px-3 py-2 text-xs text-white" onClick={() => setRotation((value) => value - 90)} type="button">Xoay trái</button>
        <button className="rounded-lg bg-white/10 px-3 py-2 text-xs text-white" onClick={() => setRotation((value) => value + 90)} type="button">Xoay phải</button>
        <button aria-label="Thu nhỏ" className="rounded-lg bg-white/10 px-3 py-2 text-white" onClick={() => setZoom((value) => Math.max(0.5, value - 0.25))} type="button">−</button>
        <button aria-label="Phóng to" className="rounded-lg bg-white/10 px-3 py-2 text-white" onClick={() => setZoom((value) => Math.min(3, value + 0.25))} type="button">+</button>
        <button className={`rounded-lg px-3 py-2 text-xs ${tool === "pan" ? "bg-[var(--accent)] text-white" : "bg-white/10 text-white"}`} onClick={() => setTool("pan")} type="button">Kéo ảnh</button>
        <button className="rounded-lg bg-white/10 px-3 py-2 text-xs text-white" onClick={restoreImage} type="button">Khôi phục</button>
        <button className="rounded-lg bg-[var(--accent)] px-3 py-2 text-xs font-semibold text-white" onClick={() => void downloadEditedImage()} type="button">Tải ảnh</button>
        </div>
      </footer>
    </div>
  );
}
