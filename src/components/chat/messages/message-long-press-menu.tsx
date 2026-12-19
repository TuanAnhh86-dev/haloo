"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/chat/shared/chat-icons";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";

export type LongPressAnchorRect = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

export type MessageLongPressSubView = "bar" | "more" | "react";

export type MessageLongPressMenuProps = {
  open: boolean;
  isOwn: boolean;
  anchorRect: LongPressAnchorRect | null;
  focusedMessage: ReactNode;
  onClose: () => void;
  onMore: () => void;
  onReply: () => void;
  onReact: () => void;
  canReact?: boolean;
  subView?: MessageLongPressSubView;
  moreContent?: ReactNode;
  reactContent?: ReactNode;
  moreLabel?: string;
  replyLabel?: string;
  reactLabel?: string;
};

type OverlayLayout = {
  anchorKey: string;
  bubbleLeft: number;
  bubbleTop: number;
  bubbleMaxHeight: number;
  floatingLeft: number;
  floatingTop: number;
  placement: "above" | "below";
};

const EDGE_PADDING_PX = 14;
const VERTICAL_GAP_PX = 10;

export function MessageLongPressContextMenu({
  open,
  isOwn,
  anchorRect,
  focusedMessage,
  onClose,
  onMore,
  onReply,
  onReact,
  canReact = true,
  subView = "bar",
  moreContent,
  reactContent,
  moreLabel = "Thao tác khác",
  replyLabel = "Trả lời tin nhắn",
  reactLabel = "Bày tỏ cảm xúc",
}: MessageLongPressMenuProps) {
  const floatingRef = useRef<HTMLDivElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<OverlayLayout | null>(null);

  // Dismiss any open on-screen keyboard cleanly when the context menu opens
  useEffect(() => {
    if (!open) return;
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // Ignore selection API errors on restricted browsers
    }
  }, [open]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose, open]);

  const anchorKey =
    open && anchorRect
      ? `${anchorRect.left}:${anchorRect.top}:${anchorRect.width}:${anchorRect.height}`
      : "";

  useLayoutEffect(() => {
    if (!open || !anchorRect) {
      return;
    }

    const computeLayout = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const bubbleMaxHeight = Math.max(180, vh - 140);
      const measuredBubbleHeight = Math.min(
        bubbleMaxHeight,
        bubbleRef.current?.offsetHeight || anchorRect.height,
      );
      const measuredBubbleWidth = bubbleRef.current?.offsetWidth || anchorRect.width;

      const bubbleLeft = Math.max(
        EDGE_PADDING_PX,
        Math.min(anchorRect.left, vw - measuredBubbleWidth - EDGE_PADDING_PX),
      );
      const bubbleTop = Math.max(
        68,
        Math.min(anchorRect.top, vh - measuredBubbleHeight - 68),
      );
      const bubbleRight = bubbleLeft + measuredBubbleWidth;
      const bubbleBottom = bubbleTop + measuredBubbleHeight;

      const floatingEl = floatingRef.current;
      const floatingWidth = floatingEl?.offsetWidth || (subView === "more" ? 196 : 140);
      const floatingHeight = floatingEl?.offsetHeight || (subView === "more" ? 240 : 46);

      // Vertical placement: prefer directly above (8-12px gap); flip below if too close to top
      const spaceAbove = bubbleTop - EDGE_PADDING_PX;
      const spaceBelow = vh - bubbleBottom - EDGE_PADDING_PX;
      const fitsAbove = spaceAbove >= floatingHeight + VERTICAL_GAP_PX;
      const placement: "above" | "below" =
        fitsAbove || spaceAbove >= spaceBelow ? "above" : "below";

      const rawTop =
        placement === "above"
          ? bubbleTop - floatingHeight - VERTICAL_GAP_PX
          : bubbleBottom + VERTICAL_GAP_PX;
      const floatingTop = Math.max(
        EDGE_PADDING_PX,
        Math.min(rawTop, vh - floatingHeight - EDGE_PADDING_PX),
      );

      // Horizontal alignment:
      // Outgoing (isOwn): anchor to outer left edge of bubble, extending leftward
      // Incoming (!isOwn): anchor to outer right edge of bubble, extending rightward
      let preferredLeft: number;
      if (subView === "more" || subView === "react") {
        preferredLeft = isOwn ? bubbleRight - floatingWidth : bubbleLeft;
      } else {
        preferredLeft = isOwn ? bubbleLeft - floatingWidth : bubbleRight;
      }

      const floatingLeft = Math.max(
        EDGE_PADDING_PX,
        Math.min(preferredLeft, vw - floatingWidth - EDGE_PADDING_PX),
      );

      setLayout({
        anchorKey,
        bubbleLeft,
        bubbleTop,
        bubbleMaxHeight,
        floatingLeft,
        floatingTop,
        placement,
      });
    };

    const frame = window.requestAnimationFrame(computeLayout);
    window.addEventListener("resize", computeLayout);
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(computeLayout);
      if (bubbleRef.current) observer.observe(bubbleRef.current);
      if (floatingRef.current) observer.observe(floatingRef.current);
    }
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", computeLayout);
      observer?.disconnect();
    };
  }, [anchorKey, anchorRect, isOwn, open, subView]);

  if (!open || !anchorRect || typeof document === "undefined") {
    return null;
  }

  const isLayoutReady = Boolean(layout && layout.anchorKey === anchorKey);

  const translatedMore = translateCurrentUiText(moreLabel);
  const translatedReply = translateCurrentUiText(replyLabel);
  const translatedReact = translateCurrentUiText(reactLabel);

  const floatingOrigin =
    layout?.placement === "below"
      ? isOwn
        ? "origin-top-right"
        : "origin-top-left"
      : isOwn
        ? "origin-bottom-right"
        : "origin-bottom-left";

  const overlay = (
    <div
      aria-label={translateCurrentUiText("Thao tác tin nhắn")}
      aria-modal="true"
      className="fixed inset-0 z-[140] select-none"
      role="dialog"
    >
      {/* Full-screen dimmed blurred backdrop */}
      <div
        aria-hidden="true"
        className="long-press-backdrop-in fixed inset-0 bg-black/58 backdrop-blur-[8px]"
        onClick={onClose}
        onPointerDown={(event) => {
          if (event.target === event.currentTarget) {
            event.preventDefault();
          }
        }}
      />

      {/* Selected message bubble elevated sharply above the blur */}
      <div
        className={`long-press-bubble-in fixed z-[142] overflow-y-auto overscroll-contain rounded-[18px] shadow-[0_18px_48px_rgba(0,0,0,0.48)] ${
          isOwn ? "origin-right" : "origin-left"
        }`}
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
        ref={bubbleRef}
        style={{
          left: layout?.bubbleLeft ?? anchorRect.left,
          top: layout?.bubbleTop ?? anchorRect.top,
          width: anchorRect.width,
          maxWidth: "calc(100vw - 28px)",
          maxHeight: layout?.bubbleMaxHeight ?? "calc(100dvh - 140px)",
          visibility: isLayoutReady ? "visible" : "hidden",
        }}
      >
        <div className="pointer-events-none">{focusedMessage}</div>
      </div>

      {/* Floating 3-button action bar (or active sub-panel when user taps More / React) */}
      <div
        className={`fixed z-[145] ${floatingOrigin}`}
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
        ref={floatingRef}
        style={{
          left: layout?.floatingLeft ?? EDGE_PADDING_PX,
          top: layout?.floatingTop ?? EDGE_PADDING_PX,
          visibility: isLayoutReady ? "visible" : "hidden",
        }}
      >
        {subView === "more" && moreContent ? (
          <div className="chat-action-menu-open">{moreContent}</div>
        ) : subView === "react" && reactContent ? (
          <div className="chat-reaction-picker-open">{reactContent}</div>
        ) : (
          <div
            aria-label={translateCurrentUiText("Thao tác nhanh tin nhắn")}
            className="long-press-bar-in flex items-center gap-2"
            role="toolbar"
          >
            <button
              aria-label={translatedMore}
              className="grid size-[42px] shrink-0 place-items-center rounded-full border border-white/15 bg-[#1b1f1d]/95 text-[#e4e6eb] shadow-xl transition-transform duration-150 hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={onMore}
              title={translatedMore}
              type="button"
            >
              <Icon className="size-[18px]" name="more" />
            </button>

            <button
              aria-label={translatedReply}
              className="grid size-[42px] shrink-0 place-items-center rounded-full border border-white/15 bg-[#1b1f1d]/95 text-[#e4e6eb] shadow-xl transition-transform duration-150 hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={onReply}
              title={translatedReply}
              type="button"
            >
              <Icon className="size-[18px]" name="forward" />
            </button>

            {canReact ? (
              <button
                aria-label={translatedReact}
                className="grid size-[42px] shrink-0 place-items-center rounded-full border border-white/15 bg-[#1b1f1d]/95 text-[#e4e6eb] shadow-xl transition-transform duration-150 hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={onReact}
                title={translatedReact}
                type="button"
              >
                <Icon className="size-[18px]" name="smile" />
              </button>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );

  return createPortal(overlay, document.body);
}
