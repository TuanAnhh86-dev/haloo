"use client";

import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { Icon } from "@/components/chat/shared/chat-icons";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import { useGlobalMedia } from "@/lib/media/global-media-context";

function FallbackVideoPipWindow({
  videoPip,
  closeFallbackVideoPip,
}: {
  videoPip: NonNullable<ReturnType<typeof useGlobalMedia>["videoPip"]>;
  closeFallbackVideoPip: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const [isPlaying, setIsPlaying] = useState(videoPip.isPlaying);
  const [isMuted, setIsMuted] = useState(videoPip.muted);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = videoPip.muted;
    el.volume = videoPip.volume;
    const seekAndPlay = () => {
      try {
        if (videoPip.currentTime > 0 && Number.isFinite(videoPip.currentTime)) {
          el.currentTime = videoPip.currentTime;
        }
      } catch {
        // Ignore seek error
      }
      if (videoPip.isPlaying) {
        void el.play().catch(() => {});
      }
    };
    if (el.readyState >= 1) {
      seekAndPlay();
    } else {
      el.addEventListener("loadedmetadata", seekAndPlay, { once: true });
      return () => el.removeEventListener("loadedmetadata", seekAndPlay);
    }
  }, [videoPip]);

  const handleHeaderPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button")) return;
    const box = containerRef.current?.getBoundingClientRect();
    if (!box) return;
    dragStateRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: position ? position.x : box.left,
      originY: position ? position.y : box.top,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore
    }
  };

  const handleHeaderPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const boxWidth = containerRef.current?.offsetWidth ?? 300;
    const boxHeight = containerRef.current?.offsetHeight ?? 200;
    const maxLeft = Math.max(8, window.innerWidth - boxWidth - 8);
    const maxTop = Math.max(8, window.innerHeight - boxHeight - 8);
    const nextX = Math.max(8, Math.min(maxLeft, drag.originX + (event.clientX - drag.startX)));
    const nextY = Math.max(8, Math.min(maxTop, drag.originY + (event.clientY - drag.startY)));
    setPosition({ x: nextX, y: nextY });
  };

  const handleHeaderPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragStateRef.current?.pointerId === event.pointerId) {
      dragStateRef.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    }
  };

  return (
    <div
      className="fixed z-[94] w-[min(320px,calc(100vw-24px))] overflow-hidden rounded-2xl border border-white/15 bg-[#121212] text-white shadow-2xl"
      ref={containerRef}
      style={
        position
          ? { left: `${position.x}px`, top: `${position.y}px` }
          : { right: "16px", bottom: "16px" }
      }
    >
      <div
        className="flex cursor-grab items-center justify-between gap-2 bg-black/75 px-3 py-1.5 text-xs active:cursor-grabbing"
        onPointerCancel={handleHeaderPointerUp}
        onPointerDown={handleHeaderPointerDown}
        onPointerMove={handleHeaderPointerMove}
        onPointerUp={handleHeaderPointerUp}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <Icon className="size-3.5 shrink-0 text-white/80" name="picture-in-picture" />
          <span className="truncate font-medium text-white/90">{videoPip.fileName}</span>
        </div>
        <button
          aria-label={translateCurrentUiText("Đóng trình phát thu nhỏ")}
          className="grid size-6 shrink-0 place-items-center rounded-full text-white/80 hover:bg-white/15 hover:text-white"
          onClick={closeFallbackVideoPip}
          type="button"
        >
          <Icon className="size-3.5" name="close" />
        </button>
      </div>
      <div className="relative aspect-video w-full bg-black">
        <video
          className="size-full object-contain"
          muted={isMuted}
          onPause={() => setIsPlaying(false)}
          onPlay={() => setIsPlaying(true)}
          playsInline
          poster={videoPip.poster}
          ref={videoRef}
          src={videoPip.src}
        />
        <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/80 to-transparent px-2.5 py-2">
          <button
            aria-label={translateCurrentUiText(isPlaying ? "Tạm dừng" : "Phát")}
            className="grid size-7 place-items-center rounded-full bg-white/15 text-white hover:bg-white/25"
            onClick={() => {
              const v = videoRef.current;
              if (!v) return;
              if (v.paused) void v.play().catch(() => {});
              else v.pause();
            }}
            type="button"
          >
            <Icon className="size-3.5" name={isPlaying ? "pause" : "play"} />
          </button>
          <button
            aria-label={translateCurrentUiText(isMuted ? "Bật âm thanh" : "Tắt âm thanh")}
            className="grid size-7 place-items-center rounded-full bg-white/15 text-white hover:bg-white/25"
            onClick={() => {
              const v = videoRef.current;
              if (!v) return;
              v.muted = !v.muted;
              setIsMuted(v.muted);
            }}
            type="button"
          >
            <Icon className="size-3.5" name={isMuted ? "volume-off" : "volume"} />
          </button>
        </div>
      </div>
    </div>
  );
}

export function GlobalMediaDock() {
  const { videoPip, closeFallbackVideoPip } = useGlobalMedia();

  if (!videoPip) return null;

  return (
    <FallbackVideoPipWindow
      closeFallbackVideoPip={closeFallbackVideoPip}
      key={videoPip.id}
      videoPip={videoPip}
    />
  );
}
