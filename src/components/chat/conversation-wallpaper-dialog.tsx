"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/chat/shared/chat-icons";
import { LocalizedText } from "@/components/common/localized-text";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import {
  computeInitialWallpaperCrop,
  exportCroppedWallpaperFile,
  type NormalizedCropRect,
} from "@/lib/chat/conversation-wallpaper";

type DragInteraction =
  | {
      kind: "move";
      pointerId: number;
      startClientX: number;
      startClientY: number;
      startCrop: NormalizedCropRect;
      stageWidth: number;
      stageHeight: number;
    }
  | {
      kind: "resize";
      corner: "nw" | "ne" | "sw" | "se";
      pointerId: number;
      anchorX: number; // normalized [0..1] opposite corner X
      anchorY: number; // normalized [0..1] opposite corner Y
      stageWidth: number;
      stageHeight: number;
    };

const MIN_CROP_FRACTION = 0.22;

export function ConversationWallpaperDialog({
  file,
  targetAspectRatio,
  targetDimensions = null,
  isSaving = false,
  onCancel,
  onChangeFile,
  onConfirm,
}: {
  file: File;
  targetAspectRatio: number;
  targetDimensions?: { width: number; height: number } | null;
  isSaving?: boolean;
  onCancel: () => void;
  onChangeFile: () => void;
  onConfirm: (croppedFile: File) => Promise<void> | void;
}) {
  const safeRatio = Math.min(2.4, Math.max(0.4, targetAspectRatio || 1.4));
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [crop, setCrop] = useState<NormalizedCropRect>({ x: 0, y: 0, w: 1, h: 1 });
  const [cropError, setCropError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const dragRef = useRef<DragInteraction | null>(null);

  useEffect(() => {
    let active = true;
    const objectUrl = URL.createObjectURL(file);
    queueMicrotask(() => {
      if (!active) return;
      setImageUrl(objectUrl);
      setNaturalSize(null);
      setCropError(null);
    });
    return () => {
      active = false;
      URL.revokeObjectURL(objectUrl);
    };
  }, [file]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !isSaving && !isExporting) {
        onCancel();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isExporting, isSaving, onCancel]);

  const isOversizedOrMismatched = useMemo(() => {
    if (!naturalSize) return false;
    const imgRatio = naturalSize.width / Math.max(1, naturalSize.height);
    const ratioDiff = Math.abs(imgRatio - safeRatio);
    const exceedsTargetWidth = targetDimensions ? naturalSize.width > targetDimensions.width : naturalSize.width > 960;
    const exceedsTargetHeight = targetDimensions ? naturalSize.height > targetDimensions.height : naturalSize.height > 720;
    return ratioDiff > 0.06 || exceedsTargetWidth || exceedsTargetHeight;
  }, [naturalSize, safeRatio, targetDimensions]);

  const selectedPixelSize = useMemo(() => {
    if (!naturalSize) return null;
    return {
      width: Math.max(1, Math.round(crop.w * naturalSize.width)),
      height: Math.max(1, Math.round(crop.h * naturalSize.height)),
    };
  }, [crop.h, crop.w, naturalSize]);

  function resetCropToCenter() {
    if (!naturalSize) return;
    setCrop(computeInitialWallpaperCrop(naturalSize.width, naturalSize.height, safeRatio));
  }

  function snapCropToCorner(corner: "tl" | "tr" | "bl" | "br") {
    setCrop((current) => ({
      ...current,
      x: corner === "tl" || corner === "bl" ? 0 : Math.max(0, 1 - current.w),
      y: corner === "tl" || corner === "tr" ? 0 : Math.max(0, 1 - current.h),
    }));
  }

  function handleMovePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    const stage = stageRef.current;
    if (!stage || isSaving || isExporting) return;
    event.preventDefault();
    event.stopPropagation();
    const bounds = stage.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return;

    dragRef.current = {
      kind: "move",
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startCrop: crop,
      stageWidth: bounds.width,
      stageHeight: bounds.height,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handleResizePointerDown(
    corner: "nw" | "ne" | "sw" | "se",
    event: ReactPointerEvent<HTMLButtonElement>,
  ) {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    const stage = stageRef.current;
    if (!stage || isSaving || isExporting) return;
    event.preventDefault();
    event.stopPropagation();
    const bounds = stage.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return;

    const anchorX = corner === "nw" || corner === "sw" ? crop.x + crop.w : crop.x;
    const anchorY = corner === "nw" || corner === "ne" ? crop.y + crop.h : crop.y;

    dragRef.current = {
      kind: "resize",
      corner,
      pointerId: event.pointerId,
      anchorX,
      anchorY,
      stageWidth: bounds.width,
      stageHeight: bounds.height,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLElement>) {
    const activeDrag = dragRef.current;
    if (!activeDrag || activeDrag.pointerId !== event.pointerId) return;

    if (activeDrag.kind === "move") {
      const dx = (event.clientX - activeDrag.startClientX) / activeDrag.stageWidth;
      const dy = (event.clientY - activeDrag.startClientY) / activeDrag.stageHeight;
      const nextX = Math.max(0, Math.min(1 - activeDrag.startCrop.w, activeDrag.startCrop.x + dx));
      const nextY = Math.max(0, Math.min(1 - activeDrag.startCrop.h, activeDrag.startCrop.y + dy));
      setCrop({
        ...activeDrag.startCrop,
        x: nextX,
        y: nextY,
      });
      return;
    }

    const stage = stageRef.current;
    if (!stage || !naturalSize) return;
    const bounds = stage.getBoundingClientRect();
    const pointerX = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
    const pointerY = Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height));

    const imageRatio = naturalSize.width / Math.max(1, naturalSize.height);
    // In normalized [0..1] coords: (normW * imageRatio) / normH === safeRatio => normH = normW * (imageRatio / safeRatio)
    const widthToHeightFactor = imageRatio / safeRatio;

    const isLeft = activeDrag.corner === "nw" || activeDrag.corner === "sw";
    const isTop = activeDrag.corner === "nw" || activeDrag.corner === "ne";

    const maxWidthFromAnchor = isLeft ? activeDrag.anchorX : 1 - activeDrag.anchorX;
    const maxHeightFromAnchor = isTop ? activeDrag.anchorY : 1 - activeDrag.anchorY;
    const maxWidthFromHeightLimit = maxHeightFromAnchor / widthToHeightFactor;
    const maxWidth = Math.min(maxWidthFromAnchor, maxWidthFromHeightLimit);

    const minW = Math.min(
      maxWidth,
      Math.max(MIN_CROP_FRACTION, MIN_CROP_FRACTION / widthToHeightFactor),
    );

    const rawDeltaW = isLeft ? activeDrag.anchorX - pointerX : pointerX - activeDrag.anchorX;
    const rawDeltaH = isTop ? activeDrag.anchorY - pointerY : pointerY - activeDrag.anchorY;
    const desiredW = Math.max(rawDeltaW, rawDeltaH / widthToHeightFactor);

    const nextW = Math.max(minW, Math.min(maxWidth, desiredW));
    const nextH = nextW * widthToHeightFactor;

    const nextX = isLeft ? activeDrag.anchorX - nextW : activeDrag.anchorX;
    const nextY = isTop ? activeDrag.anchorY - nextH : activeDrag.anchorY;

    setCrop({
      x: Math.max(0, Math.min(1 - nextW, nextX)),
      y: Math.max(0, Math.min(1 - nextH, nextY)),
      w: nextW,
      h: nextH,
    });
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLElement>) {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
    }
  }

  async function confirmCrop() {
    const img = imageRef.current;
    if (!img || !naturalSize || isSaving || isExporting) return;
    setCropError(null);
    setIsExporting(true);
    try {
      const croppedFile = await exportCroppedWallpaperFile(img, crop, file.name);
      await onConfirm(croppedFile);
    } catch (err) {
      setCropError(err instanceof Error ? err.message : "Không thể xử lý vùng ảnh đã chọn.");
    } finally {
      setIsExporting(false);
    }
  }

  const busy = isSaving || isExporting;

  const modal = (
    <div
      aria-label={translateCurrentUiText("Chọn góc ảnh làm nền")}
      aria-modal="true"
      className="motion-overlay fixed inset-0 z-[125] flex items-center justify-center bg-[var(--overlay-backdrop)] p-3 sm:p-5 backdrop-blur-[2px]"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
      role="dialog"
    >
      <section className="motion-card flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] shadow-2xl">
        <header className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-[var(--foreground)]">
              <LocalizedText text={"Chọn góc ảnh làm nền"} />
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              {isOversizedOrMismatched
                ? translateCurrentUiText("Ảnh lớn hơn khung trò chuyện — kéo hình chữ nhật đến góc muốn lấy làm nền.")
                : translateCurrentUiText("Kéo hình chữ nhật đến góc ảnh muốn chọn làm nền cuộc trò chuyện.")}
            </p>
          </div>
          <button
            aria-label={translateCurrentUiText("Đóng")}
            className="grid size-8 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50"
            disabled={busy}
            onClick={onCancel}
            type="button"
          >
            <Icon className="size-4" name="close" />
          </button>
        </header>

        <div className="flex min-h-[260px] flex-1 items-center justify-center overflow-hidden bg-black/85 p-3 sm:p-5">
          {imageUrl ? (
            <div
              className="relative max-h-[54dvh] max-w-full overflow-hidden rounded-lg select-none"
              ref={stageRef}
              style={
                naturalSize
                  ? {
                      aspectRatio: `${naturalSize.width} / ${naturalSize.height}`,
                      maxHeight: "54dvh",
                      maxWidth: "100%",
                    }
                  : undefined
              }
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                alt={translateCurrentUiText("Xem trước ảnh nền")}
                className="pointer-events-none block h-full w-full max-h-[54dvh] object-contain select-none"
                draggable={false}
                onLoad={(event) => {
                  const img = event.currentTarget;
                  const dims = {
                    width: Math.max(1, img.naturalWidth),
                    height: Math.max(1, img.naturalHeight),
                  };
                  setNaturalSize(dims);
                  setCrop(computeInitialWallpaperCrop(dims.width, dims.height, safeRatio));
                }}
                ref={imageRef}
                src={imageUrl}
              />

              {naturalSize ? (
                <div
                  aria-label={translateCurrentUiText("Khung chọn góc ảnh")}
                  className="absolute cursor-move touch-none border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.58)]"
                  onPointerCancel={handlePointerUp}
                  onPointerDown={handleMovePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  role="application"
                  style={{
                    left: `${crop.x * 100}%`,
                    top: `${crop.y * 100}%`,
                    width: `${crop.w * 100}%`,
                    height: `${crop.h * 100}%`,
                  }}
                >
                  {/* Subtle rule-of-thirds grid inside the selection box */}
                  <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3 opacity-40">
                    <span className="border-r border-b border-white/60" />
                    <span className="border-r border-b border-white/60" />
                    <span className="border-b border-white/60" />
                    <span className="border-r border-b border-white/60" />
                    <span className="border-r border-b border-white/60" />
                    <span className="border-b border-white/60" />
                    <span className="border-r border-white/60" />
                    <span className="border-r border-white/60" />
                    <span />
                  </div>

                  {/* Corner resize handles */}
                  {(["nw", "ne", "sw", "se"] as const).map((corner) => {
                    const posClass =
                      corner === "nw"
                        ? "-left-2 -top-2 cursor-nwse-resize"
                        : corner === "ne"
                          ? "-right-2 -top-2 cursor-nesw-resize"
                          : corner === "sw"
                            ? "-bottom-2 -left-2 cursor-nesw-resize"
                            : "-bottom-2 -right-2 cursor-nwse-resize";
                    return (
                      <button
                        aria-label={translateCurrentUiText("Chỉnh kích thước vùng chọn")}
                        className={`absolute size-4 touch-none rounded-full border-2 border-white bg-[var(--accent)] shadow-md ${posClass}`}
                        key={corner}
                        onPointerCancel={handlePointerUp}
                        onPointerDown={(event) => handleResizePointerDown(corner, event)}
                        onPointerMove={handlePointerMove}
                        onPointerUp={handlePointerUp}
                        type="button"
                      />
                    );
                  })}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--surface-panel)] px-4 py-2.5 text-xs text-[var(--text-secondary)] sm:px-5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[11px] font-medium text-[var(--text-muted)]">
              <LocalizedText text={"Chọn nhanh góc:"} />
            </span>
            <button className="rounded-md bg-[var(--surface-elevated)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)]" disabled={busy || !naturalSize} onClick={() => snapCropToCorner("tl")} type="button"><LocalizedText text={"Trên trái"} /></button>
            <button className="rounded-md bg-[var(--surface-elevated)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)]" disabled={busy || !naturalSize} onClick={() => snapCropToCorner("tr")} type="button"><LocalizedText text={"Trên phải"} /></button>
            <button className="rounded-md bg-[var(--surface-elevated)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)]" disabled={busy || !naturalSize} onClick={resetCropToCenter} type="button"><LocalizedText text={"Giữa"} /></button>
            <button className="rounded-md bg-[var(--surface-elevated)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)]" disabled={busy || !naturalSize} onClick={() => snapCropToCorner("bl")} type="button"><LocalizedText text={"Dưới trái"} /></button>
            <button className="rounded-md bg-[var(--surface-elevated)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)]" disabled={busy || !naturalSize} onClick={() => snapCropToCorner("br")} type="button"><LocalizedText text={"Dưới phải"} /></button>
          </div>
          {selectedPixelSize ? (
            <span className="tabular-nums text-[11px] text-[var(--text-muted)]">
              {selectedPixelSize.width} × {selectedPixelSize.height} px
            </span>
          ) : null}
        </div>

        {cropError ? (
          <p className="mx-4 mt-2 rounded-lg bg-[var(--status-error-surface)] px-3 py-2 text-xs text-[var(--status-error)] sm:mx-5" role="alert">
            <LocalizedText text={cropError} />
          </p>
        ) : null}

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] px-4 py-3 sm:px-5">
          <button
            className="min-h-9 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50"
            disabled={busy}
            onClick={onChangeFile}
            type="button"
          >
            <LocalizedText text={"Chọn ảnh khác"} />
          </button>
          <div className="flex items-center gap-2">
            <button
              className="min-h-9 rounded-xl bg-[var(--surface-elevated)] px-3.5 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50"
              disabled={busy}
              onClick={onCancel}
              type="button"
            >
              <LocalizedText text={"Hủy"} />
            </button>
            <button
              className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-foreground)] hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-55"
              disabled={busy || !naturalSize}
              onClick={() => void confirmCrop()}
              type="button"
            >
              {busy ? (
                <span className="size-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
              ) : null}
              <span>
                {busy
                  ? translateCurrentUiText("Đang lưu ảnh nền…")
                  : translateCurrentUiText("Áp dụng hình nền")}
              </span>
            </button>
          </div>
        </footer>
      </section>
    </div>
  );

  return typeof document !== "undefined"
    ? createPortal(modal, document.body)
    : modal;
}
