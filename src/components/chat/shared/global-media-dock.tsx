"use client";

import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { Icon } from "@/components/chat/shared/chat-icons";
import { LocalizedText } from "@/components/common/localized-text";
import { formatMediaDuration } from "@/lib/chat/chat-utils";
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
  const {
    activeAudio,
    audioCurrentTime,
    audioDuration,
    isAudioPlaying,
    audioPlaybackRate,
    audioError,
    isActiveVoiceVisible,
    toggleVoicePlayPause,
    seekVoice,
    cycleVoicePlaybackRate,
    stopVoice,
    jumpToActiveVoice,
    videoPip,
    closeFallbackVideoPip,
  } = useGlobalMedia();

  const scrubTrackRef = useRef<HTMLDivElement | null>(null);
  const scrubPointerIdRef = useRef<number | null>(null);

  const barVisible = Boolean(activeAudio && !isActiveVoiceVisible);

  const progressRatio =
    audioDuration > 0 ? Math.max(0, Math.min(1, audioCurrentTime / audioDuration)) : 0;

  const seekFromClientX = (clientX: number) => {
    const el = scrubTrackRef.current;
    if (!el || audioDuration <= 0) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    seekVoice(ratio * audioDuration);
  };

  return (
    <>
      {barVisible && activeAudio ? (
        <aside
          aria-label={translateCurrentUiText("Trình phát tin nhắn thoại toàn cục")}
          className="fixed left-1/2 top-3 z-[88] flex w-[min(34rem,calc(100vw-24px))] -translate-x-1/2 items-center gap-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)]/95 px-3 py-2 text-[var(--foreground)] shadow-xl backdrop-blur-md"
        >
          <button
            aria-label={translateCurrentUiText(isAudioPlaying ? "Tạm dừng" : "Phát")}
            className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--accent)] text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            onClick={toggleVoicePlayPause}
            type="button"
          >
            <Icon className="size-4" name={isAudioPlaying ? "pause" : "play"} />
          </button>

          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2 text-xs">
              <button
                className="truncate font-semibold text-[var(--foreground)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={jumpToActiveVoice}
                title={translateCurrentUiText("Đi tới tin nhắn")}
                type="button"
              >
                {activeAudio.senderName}
              </button>
              <span className="shrink-0 tabular-nums text-[11px] text-[var(--text-secondary)]">
                {audioError ? (
                  <LocalizedText text="Lỗi phát âm thanh" />
                ) : (
                  `${formatMediaDuration(audioCurrentTime)} / ${formatMediaDuration(audioDuration)}`
                )}
              </span>
            </div>
            <div
              aria-label={translateCurrentUiText("Thanh tua tin nhắn thoại")}
              aria-valuemax={Math.round(audioDuration || 1)}
              aria-valuemin={0}
              aria-valuenow={Math.round(audioCurrentTime)}
              className="mt-1.5 flex h-3 cursor-pointer touch-none items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] rounded"
              onKeyDown={(event) => {
                if (audioDuration <= 0) return;
                if (event.key === "ArrowLeft") {
                  event.preventDefault();
                  seekVoice(Math.max(0, audioCurrentTime - 3));
                } else if (event.key === "ArrowRight") {
                  event.preventDefault();
                  seekVoice(Math.min(audioDuration, audioCurrentTime + 3));
                }
              }}
              onPointerCancel={(event) => {
                if (scrubPointerIdRef.current !== event.pointerId) return;
                scrubPointerIdRef.current = null;
                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                  event.currentTarget.releasePointerCapture(event.pointerId);
                }
              }}
              onPointerDown={(event) => {
                if (audioDuration <= 0) return;
                scrubPointerIdRef.current = event.pointerId;
                try {
                  event.currentTarget.setPointerCapture(event.pointerId);
                } catch {
                  // Ignore
                }
                seekFromClientX(event.clientX);
              }}
              onPointerMove={(event) => {
                if (scrubPointerIdRef.current !== event.pointerId) return;
                seekFromClientX(event.clientX);
              }}
              onPointerUp={(event) => {
                if (scrubPointerIdRef.current !== event.pointerId) return;
                scrubPointerIdRef.current = null;
                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                  event.currentTarget.releasePointerCapture(event.pointerId);
                }
                seekFromClientX(event.clientX);
              }}
              ref={scrubTrackRef}
              role="slider"
              tabIndex={0}
            >
              <div className="relative h-1 w-full overflow-hidden rounded-full bg-[var(--surface-hover)]">
                <div
                  className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-75"
                  style={{ width: `${progressRatio * 100}%` }}
                />
              </div>
            </div>
          </div>

          <button
            aria-label={translateCurrentUiText("Tốc độ phát")}
            className="h-7 shrink-0 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2 text-[11px] font-semibold tabular-nums text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)]"
            onClick={cycleVoicePlaybackRate}
            type="button"
          >
            {audioPlaybackRate}x
          </button>

          {activeAudio.messageId ? (
            <button
              aria-label={translateCurrentUiText("Đi tới tin nhắn")}
              className="grid size-7 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"
              onClick={jumpToActiveVoice}
              title={translateCurrentUiText("Đi tới tin nhắn")}
              type="button"
            >
              <Icon className="size-3.5" name="forward" />
            </button>
          ) : null}

          <button
            aria-label={translateCurrentUiText("Đóng")}
            className="grid size-7 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"
            onClick={stopVoice}
            title={translateCurrentUiText("Đóng")}
            type="button"
          >
            <Icon className="size-3.5" name="close" />
          </button>
        </aside>
      ) : null}

      {videoPip ? (
        <FallbackVideoPipWindow
          closeFallbackVideoPip={closeFallbackVideoPip}
          key={videoPip.id}
          videoPip={videoPip}
        />
      ) : null}
    </>
  );
}
