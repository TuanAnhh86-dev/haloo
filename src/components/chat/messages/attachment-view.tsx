"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { Icon } from "@/components/chat/shared/chat-icons";
import type { IconName } from "@/components/chat/shared/chat-icons";
import {
  CHAT_ATTACHMENT_BUCKET,
  formatFileSize,
  getAttachmentBadgeAppearance,
} from "@/lib/chat/chat-utils";
import { downloadFolderArchive } from "@/lib/chat/folder-archive";
import { useAnimatedClose } from "@/hooks/use-animated-close";
import { createClient } from "@/lib/supabase/client";
import type { ChatAttachment } from "@/types/chat";

const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();

function getCachedSignedUrl(path: string): string | null {
  const cached = signedUrlCache.get(path);
  if (!cached) return null;
  if (Date.now() > cached.expiresAt - 60_000) {
    signedUrlCache.delete(path);
    return null;
  }
  return cached.url;
}

function setCachedSignedUrl(path: string, url: string, expiresInSeconds = 3600) {
  signedUrlCache.set(path, {
    url,
    expiresAt: Date.now() + expiresInSeconds * 1000,
  });
}

function useAttachmentUrl(attachment: ChatAttachment, enabled: boolean) {
  const sourceKey = [
    attachment.id,
    attachment.storage_path,
    attachment.local_file
      ? `${attachment.local_file.name}:${attachment.local_file.size}:${attachment.local_file.lastModified}`
      : "",
    enabled ? "enabled" : "disabled",
  ].join(":");
  const cachedUrl = enabled && attachment.storage_path ? getCachedSignedUrl(attachment.storage_path) : null;
  const [result, setResult] = useState<{
    sourceKey: string;
    url: string | null;
    loadError: boolean;
  } | null>(null);

  useEffect(() => {
    let isActive = true;
    let objectUrl: string | null = null;
    if (!enabled) return;

    if (attachment.local_file) {
      objectUrl = URL.createObjectURL(attachment.local_file);
      const frameId = window.requestAnimationFrame(() => {
        if (isActive && objectUrl) {
          setResult({ sourceKey, url: objectUrl, loadError: false });
        }
      });
      return () => {
        isActive = false;
        window.cancelAnimationFrame(frameId);
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      };
    }

    if (cachedUrl) return;

    const client = createClient();
    if (!attachment.storage_path || !client) {
      void Promise.resolve().then(() => {
        if (isActive) setResult({ sourceKey, url: null, loadError: true });
      });
      return () => {
        isActive = false;
      };
    }

    void client.storage
      .from(CHAT_ATTACHMENT_BUCKET)
      .createSignedUrl(attachment.storage_path, 60 * 60)
      .then(({ data, error }) => {
        if (!isActive) return;
        if (error || !data?.signedUrl) {
          setResult({ sourceKey, url: null, loadError: true });
          return;
        }
        setCachedSignedUrl(attachment.storage_path, data.signedUrl);
        setResult({ sourceKey, url: data.signedUrl, loadError: false });
      })
      .catch(() => {
        if (!isActive) return;
        setResult({ sourceKey, url: null, loadError: true });
      });

    return () => {
      isActive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [attachment.id, attachment.local_file, attachment.storage_path, cachedUrl, enabled, sourceKey]);

  const isCurrent = result?.sourceKey === sourceKey;
  const url = cachedUrl ?? (isCurrent ? result.url : null);
  const loadError = !cachedUrl && isCurrent ? result.loadError : false;
  return { url, isLoading: enabled && !url && !loadError, loadError };
}

function formatAudioTime(seconds: number) {
  const safeSeconds = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const remainder = String(safeSeconds % 60).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${remainder}`
    : `${minutes}:${remainder}`;
}

function buildVoiceWaveformBars(seedSource: string, barCount = 24): number[] {
  let hash = 2166136261;
  for (let index = 0; index < seedSource.length; index += 1) {
    hash ^= seedSource.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  return Array.from({ length: barCount }, (_, index) => {
    hash = Math.imul(hash ^ (index + 17), 1664525) + 1013904223;
    const pseudo = ((hash >>> 0) % 1000) / 1000;
    const position = index / Math.max(1, barCount - 1);
    const speechEnvelope =
      0.32 +
      0.42 * Math.sin(position * Math.PI) +
      0.24 * Math.abs(Math.sin(position * Math.PI * 3.1 + pseudo * 1.4));
    const amplitude = Math.max(0.24, Math.min(1, speechEnvelope * (0.72 + pseudo * 0.42)));
    return Math.round(6 + amplitude * 16);
  });
}

function EditorIconButton({
  label,
  icon,
  onClick,
  active,
  disabled = false,
}: {
  label: string;
  icon: IconName;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      aria-label={label}
      aria-pressed={active}
      className={`relative grid size-8 shrink-0 place-items-center rounded-lg transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:cursor-not-allowed disabled:opacity-30 ${
        active
          ? "bg-[var(--accent)] text-white shadow-sm ring-1 ring-white/20"
          : "text-white/70 hover:bg-white/10 hover:text-white"
      }`}
      disabled={disabled}
      onClick={onClick}
      title={label}
      type="button"
    >
      <Icon className="size-4" name={icon} />
    </button>
  );
}

function VideoAttachmentPlayer({
  url,
  fileName,
  onDownload,
}: {
  url: string;
  fileName: string;
  onDownload?: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const volumeTrackRef = useRef<HTMLDivElement>(null);
  const scrubPointerIdRef = useRef<number | null>(null);
  const volumeScrubPointerIdRef = useRef<number | null>(null);
  const lastNonZeroVolumeRef = useRef(1);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [hasEnded, setHasEnded] = useState(false);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [isAdjustingVolume, setIsAdjustingVolume] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hasLoadedData, setHasLoadedData] = useState(false);
  const [hasUndecodableVideo, setHasUndecodableVideo] = useState(false);
  const [usePlainSrc, setUsePlainSrc] = useState(false);
  const [playbackError, setPlaybackError] = useState(false);
  const previewSrc = url.startsWith("blob:") || url.includes("#") ? url : `${url}#t=0.001`;
  const mediaSrc = usePlainSrc ? url : previewSrc;

  const inspectVideoFrameSupport = useCallback((video: HTMLVideoElement) => {
    const quality =
      typeof video.getVideoPlaybackQuality === "function"
        ? video.getVideoPlaybackQuality()
        : null;
    if (quality && quality.totalVideoFrames > 0 && video.videoWidth > 0 && video.videoHeight > 0) {
      setHasUndecodableVideo(false);
      return;
    }
    if (video.readyState >= 2 && (video.videoWidth === 0 || video.videoHeight === 0)) {
      setHasUndecodableVideo(true);
      return;
    }
    if (
      !video.paused &&
      video.currentTime >= 0.35 &&
      video.readyState >= 2 &&
      quality !== null &&
      quality.totalVideoFrames === 0
    ) {
      setHasUndecodableVideo(true);
    }
  }, []);

  useEffect(() => {
    function handleFullscreenChange() {
      setIsFullscreen(document.fullscreenElement === containerRef.current);
    }
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  useEffect(() => {
    if (!isPlaying || isScrubbing) return;
    let frameId = 0;
    const syncFrame = () => {
      const video = videoRef.current;
      if (video) {
        setCurrentTime(video.currentTime);
        if (Number.isFinite(video.duration) && video.duration > 0) {
          setDuration(video.duration);
        }
        inspectVideoFrameSupport(video);
        if (video.ended) {
          setHasEnded(true);
          setIsPlaying(false);
          return;
        }
      }
      frameId = window.requestAnimationFrame(syncFrame);
    };
    frameId = window.requestAnimationFrame(syncFrame);
    return () => window.cancelAnimationFrame(frameId);
  }, [inspectVideoFrameSupport, isPlaying, isScrubbing]);

  const resolvedDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const displayTime = hasEnded && resolvedDuration > 0
    ? resolvedDuration
    : resolvedDuration > 0
      ? Math.min(currentTime, resolvedDuration)
      : currentTime;
  const progress = hasEnded
    ? 1
    : resolvedDuration > 0
      ? Math.max(0, Math.min(1, displayTime / resolvedDuration))
      : 0;
  const progressPercent = Math.round(progress * 1000) / 10;
  const effectiveVolume = isMuted ? 0 : volume;
  const effectiveVolumePercent = Math.round(effectiveVolume * 100);

  const getSeekTimeFromClientX = (clientX: number): number | null => {
    const track = trackRef.current;
    const video = videoRef.current;
    const total = resolvedDuration > 0
      ? resolvedDuration
      : (Number.isFinite(video?.duration) ? (video?.duration ?? 0) : 0);
    if (!track || !video || total <= 0) return null;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return ratio * total;
  };

  const applyVideoSeek = (targetTime: number) => {
    const video = videoRef.current;
    const total = resolvedDuration > 0
      ? resolvedDuration
      : (Number.isFinite(video?.duration) ? (video?.duration ?? 0) : 0);
    const clamped = total > 0 ? Math.max(0, Math.min(total, targetTime)) : Math.max(0, targetTime);
    setCurrentTime(clamped);
    setHasEnded(total > 0 && clamped >= total - 0.02);
    if (!video) return;
    try {
      video.currentTime = clamped;
    } catch {
      // Ignore seek error while metadata loads
    }
  };

  const getVolumeFromClientX = (clientX: number): number | null => {
    const track = volumeTrackRef.current;
    if (!track) return null;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return null;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const applyVideoVolume = (nextVolume: number) => {
    const clamped = Math.max(0, Math.min(1, nextVolume));
    if (clamped > 0.01) {
      lastNonZeroVolumeRef.current = clamped;
    }
    setVolume(clamped);
    setIsMuted(clamped === 0);
    const video = videoRef.current;
    if (!video) return;
    try {
      video.volume = clamped;
      video.muted = clamped === 0;
    } catch {
      // iOS Safari treats video.volume as read-only; fallback cleanly to muted toggle
      video.muted = clamped === 0;
    }
  };

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused || video.ended) {
      if (hasEnded || video.ended || (resolvedDuration > 0 && video.currentTime >= resolvedDuration - 0.05)) {
        try {
          video.currentTime = 0;
        } catch {
          // Ignore reset error
        }
        setCurrentTime(0);
      }
      setHasEnded(false);
      setPlaybackError(false);
      void video.play().catch(() => {
        setPlaybackError(true);
        setIsPlaying(false);
      });
    } else {
      video.pause();
    }
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    if (isMuted || volume === 0) {
      const restored = lastNonZeroVolumeRef.current > 0 ? lastNonZeroVolumeRef.current : 1;
      applyVideoVolume(restored);
    } else {
      setIsMuted(true);
      video.muted = true;
    }
  };

  const toggleFullscreen = () => {
    const container = containerRef.current;
    const video = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (document.fullscreenElement === container) {
      void document.exitFullscreen().catch(() => {});
      return;
    }
    if (container?.requestFullscreen) {
      void container.requestFullscreen().catch(() => {
        video?.webkitEnterFullscreen?.();
      });
      return;
    }
    video?.webkitEnterFullscreen?.();
  };

  const handleTrackPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    const targetTime = getSeekTimeFromClientX(event.clientX);
    if (targetTime === null) return;
    scrubPointerIdRef.current = event.pointerId;
    setIsScrubbing(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore pointer capture errors
    }
    applyVideoSeek(targetTime);
  };

  const handleTrackPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (scrubPointerIdRef.current !== event.pointerId) return;
    event.stopPropagation();
    const targetTime = getSeekTimeFromClientX(event.clientX);
    if (targetTime !== null) applyVideoSeek(targetTime);
  };

  const handleTrackPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (scrubPointerIdRef.current !== event.pointerId) return;
    event.stopPropagation();
    const targetTime = getSeekTimeFromClientX(event.clientX);
    if (targetTime !== null) applyVideoSeek(targetTime);
    scrubPointerIdRef.current = null;
    setIsScrubbing(false);
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore pointer capture errors
    }
  };

  const handleTrackKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (resolvedDuration <= 0) return;
    if (event.key === "ArrowRight" || event.key === "ArrowUp") {
      event.preventDefault();
      applyVideoSeek(displayTime + 5);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
      event.preventDefault();
      applyVideoSeek(displayTime - 5);
    }
  };

  const handleVolumePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    const nextVolume = getVolumeFromClientX(event.clientX);
    if (nextVolume === null) return;
    volumeScrubPointerIdRef.current = event.pointerId;
    setIsAdjustingVolume(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore pointer capture errors
    }
    applyVideoVolume(nextVolume);
  };

  const handleVolumePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (volumeScrubPointerIdRef.current !== event.pointerId) return;
    event.stopPropagation();
    const nextVolume = getVolumeFromClientX(event.clientX);
    if (nextVolume !== null) applyVideoVolume(nextVolume);
  };

  const handleVolumePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (volumeScrubPointerIdRef.current !== event.pointerId) return;
    event.stopPropagation();
    const nextVolume = getVolumeFromClientX(event.clientX);
    if (nextVolume !== null) applyVideoVolume(nextVolume);
    volumeScrubPointerIdRef.current = null;
    setIsAdjustingVolume(false);
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore pointer capture errors
    }
  };

  const handleVolumeKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowRight" || event.key === "ArrowUp") {
      event.preventDefault();
      applyVideoVolume(effectiveVolume + 0.1);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
      event.preventDefault();
      applyVideoVolume(effectiveVolume - 0.1);
    }
  };

  return (
    <div
      className={`group/video relative flex w-full items-center justify-center overflow-hidden bg-black select-none ${
        isFullscreen ? "h-full w-full" : "min-h-44"
      }`}
      data-video-player="true"
      ref={containerRef}
    >
      <video
        aria-label={fileName}
        className={`block h-auto w-full max-w-full cursor-pointer bg-black object-contain ${
          isFullscreen ? "max-h-full" : "max-h-72"
        }`}
        onCanPlay={(event) => {
          setHasLoadedData(true);
          inspectVideoFrameSupport(event.currentTarget);
        }}
        onClick={togglePlay}
        onDurationChange={(event) => {
          const nextDuration = event.currentTarget.duration;
          if (Number.isFinite(nextDuration) && nextDuration > 0) {
            setDuration(nextDuration);
          }
        }}
        onEnded={(event) => {
          const video = event.currentTarget;
          const nextDuration = Number.isFinite(video.duration) && video.duration > 0
            ? video.duration
            : video.currentTime;
          if (nextDuration > 0) setDuration(nextDuration);
          setCurrentTime(nextDuration);
          setHasEnded(true);
          setIsPlaying(false);
        }}
        onError={() => {
          if (!usePlainSrc && mediaSrc !== url) {
            setUsePlainSrc(true);
            return;
          }
          setPlaybackError(true);
          setIsPlaying(false);
        }}
        onLoadedData={(event) => {
          setHasLoadedData(true);
          setPlaybackError(false);
          inspectVideoFrameSupport(event.currentTarget);
        }}
        onLoadedMetadata={(event) => {
          const nextDuration = event.currentTarget.duration;
          if (Number.isFinite(nextDuration) && nextDuration > 0) {
            setDuration(nextDuration);
          }
        }}
        onPause={() => setIsPlaying(false)}
        onPlay={() => {
          setPlaybackError(false);
          setHasEnded(false);
        }}
        onPlaying={() => {
          setHasLoadedData(true);
          setHasEnded(false);
          setIsPlaying(true);
        }}
        onTimeUpdate={(event) => {
          if (scrubPointerIdRef.current !== null) return;
          const video = event.currentTarget;
          if (Number.isFinite(video.duration) && video.duration > 0) {
            setDuration(video.duration);
          }
          inspectVideoFrameSupport(video);
          if (video.ended) {
            setHasEnded(true);
            return;
          }
          setCurrentTime(video.currentTime);
        }}
        onVolumeChange={(event) => {
          if (volumeScrubPointerIdRef.current !== null) return;
          const video = event.currentTarget;
          setIsMuted(video.muted || video.volume === 0);
          if (video.volume > 0) {
            setVolume(video.volume);
            lastNonZeroVolumeRef.current = video.volume;
          }
        }}
        playsInline
        preload="auto"
        ref={videoRef}
        src={mediaSrc}
      />
      {playbackError ? (
        <div
          className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/85 px-4 text-center"
          onClick={(event) => event.stopPropagation()}
        >
          <p className="text-xs font-medium text-white/85">
            Không phát được video trực tiếp trên trình duyệt này
          </p>
          {onDownload ? (
            <button
              className="rounded-lg bg-white/15 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              onClick={onDownload}
              type="button"
            >
              Tải video xuống
            </button>
          ) : null}
        </div>
      ) : null}
      {!hasLoadedData && !playbackError && !hasUndecodableVideo ? (
        <span className="pointer-events-none absolute left-3 top-2.5 rounded-md bg-black/60 px-2 py-0.5 text-[10px] text-white/80">
          Đang tải khung hình…
        </span>
      ) : null}
      {hasUndecodableVideo && !playbackError ? (
        <div
          className="pointer-events-none absolute inset-x-3 top-3 bottom-16 flex flex-col items-center justify-center gap-2 rounded-xl bg-black/75 px-3 py-2 text-center"
        >
          <Icon className="size-6 text-white/75" name="video-off" />
          <p className="text-xs leading-relaxed text-white/90">
            Trình duyệt chưa hỗ trợ giải mã hình ảnh video này (thường gặp với chuẩn HEVC/H.265 từ điện thoại).
          </p>
          {onDownload ? (
            <button
              className="pointer-events-auto rounded-lg bg-white/15 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              onClick={(event) => {
                event.stopPropagation();
                onDownload();
              }}
              type="button"
            >
              Tải video xuống
            </button>
          ) : null}
        </div>
      ) : null}
      {!isPlaying && !isScrubbing && !playbackError && !hasUndecodableVideo ? (
        <button
          aria-label={hasEnded ? `Phát lại ${fileName}` : `Phát ${fileName}`}
          className="absolute left-1/2 top-1/2 grid size-12 -translate-x-1/2 -translate-y-1/2 place-items-center text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          onClick={(event) => {
            event.stopPropagation();
            togglePlay();
          }}
          type="button"
        >
          {hasEnded ? (
            <Icon className="size-8" name="replay" />
          ) : (
            <svg
              aria-hidden="true"
              className="size-9 fill-current"
              stroke="rgba(0, 0, 0, 0.45)"
              strokeLinejoin="round"
              strokeWidth="0.9"
              viewBox="0 0 24 24"
            >
              <path d="M7.5 6Q7.5 4.2 9.01 5.18L17.99 11.02Q19.5 12 17.99 12.98L9.01 18.82Q7.5 19.8 7.5 18Z" />
            </svg>
          )}
        </button>
      ) : null}
      <div
        className={`absolute inset-x-0 bottom-0 bg-black/65 px-3 py-2 transition-opacity duration-150 ${
          !isPlaying || isScrubbing || isAdjustingVolume || playbackError || hasUndecodableVideo
            ? "opacity-100"
            : "opacity-90 sm:opacity-0 sm:group-hover/video:opacity-100 sm:group-focus-within/video:opacity-100"
        }`}
        onClick={(event) => event.stopPropagation()}
      >
        <div
          aria-label="Thanh tiến trình video"
          aria-valuemax={Math.round(resolvedDuration)}
          aria-valuemin={0}
          aria-valuenow={Math.round(displayTime)}
          aria-valuetext={`${formatAudioTime(displayTime)} / ${formatAudioTime(resolvedDuration)}`}
          className="group/track flex h-5 w-full cursor-pointer touch-none items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          onKeyDown={handleTrackKeyDown}
          onPointerCancel={handleTrackPointerEnd}
          onPointerDown={handleTrackPointerDown}
          onPointerMove={handleTrackPointerMove}
          onPointerUp={handleTrackPointerEnd}
          ref={trackRef}
          role="slider"
          tabIndex={resolvedDuration > 0 ? 0 : -1}
        >
          <div className="relative h-1.5 w-full rounded-full bg-white/30 transition-[height] group-hover/track:h-2">
            <div
              className="h-full rounded-full bg-white"
              style={{ width: `${progressPercent}%` }}
            />
            {resolvedDuration > 0 && (isScrubbing || progress > 0) ? (
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow transition-opacity ${
                  isScrubbing
                    ? "opacity-100"
                    : "opacity-0 group-hover/track:opacity-100 group-focus/track:opacity-100"
                }`}
                style={{ left: `${progressPercent}%` }}
              />
            ) : null}
          </div>
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-2 text-xs text-white">
          <div className="flex min-w-0 items-center gap-1.5">
            <button
              aria-label={isPlaying ? `Tạm dừng ${fileName}` : `Phát ${fileName}`}
              className="grid size-7 shrink-0 place-items-center rounded-full hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              onClick={togglePlay}
              type="button"
            >
              <Icon className="size-4" name={isPlaying ? "pause" : "play"} />
            </button>
            <span className="shrink-0 tabular-nums text-[11px] font-medium text-white/95">
              {playbackError
                ? "Lỗi phát video"
                : `${formatAudioTime(displayTime)} / ${formatAudioTime(resolvedDuration)}`}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              aria-label={isMuted || volume === 0 ? "Bật âm thanh" : "Tắt âm thanh"}
              className="grid size-7 shrink-0 place-items-center rounded-full hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              onClick={toggleMute}
              type="button"
            >
              <Icon className="size-4" name={isMuted || volume === 0 ? "volume-off" : "volume"} />
            </button>
            <div
              aria-label="Âm lượng video"
              aria-valuemax={100}
              aria-valuemin={0}
              aria-valuenow={effectiveVolumePercent}
              aria-valuetext={`${effectiveVolumePercent}%`}
              className="group/vol flex h-6 w-14 sm:w-16 shrink-0 cursor-pointer touch-none items-center px-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              onKeyDown={handleVolumeKeyDown}
              onPointerCancel={handleVolumePointerEnd}
              onPointerDown={handleVolumePointerDown}
              onPointerMove={handleVolumePointerMove}
              onPointerUp={handleVolumePointerEnd}
              ref={volumeTrackRef}
              role="slider"
              tabIndex={0}
              title={`Âm lượng: ${effectiveVolumePercent}%`}
            >
              <div className="relative h-1 w-full rounded-full bg-white/30">
                <div
                  className="h-full rounded-full bg-white"
                  style={{ width: `${effectiveVolumePercent}%` }}
                />
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow transition-transform ${
                    isAdjustingVolume ? "scale-125" : "group-hover/vol:scale-110"
                  }`}
                  style={{ left: `${effectiveVolumePercent}%` }}
                />
              </div>
            </div>
            <button
              aria-label={isFullscreen ? "Thu nhỏ video" : "Phóng to toàn màn hình"}
              className="grid size-7 shrink-0 place-items-center rounded-full hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              onClick={toggleFullscreen}
              type="button"
            >
              <Icon className="size-4" name={isFullscreen ? "minimize" : "maximize"} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function AttachmentFileBadge({
  fileName,
  mimeType,
  className,
}: {
  fileName: string;
  mimeType: string;
  className: string;
}) {
  const { label, tone } = getAttachmentBadgeAppearance(fileName, mimeType);
  return (
    <span
      aria-hidden="true"
      className={`attachment-file-badge grid shrink-0 place-items-center rounded-lg font-bold tracking-wide ${className}`}
      data-tone={tone}
    >
      {label}
    </span>
  );
}

export function ChatAttachmentView({
  attachment,
  isPending,
  onOpenImage,
  onDoubleClickImage,
  hideImageFileName = false,
  imageFit = "cover",
  imageFrame = false,
  compact = false,
  fillWidth = false,
  deliveryStatus,
}: {
  attachment: ChatAttachment;
  isPending: boolean;
  isOwnMessage?: boolean;
  onOpenImage: (attachment: ChatAttachment) => void;
  onDoubleClickImage?: () => void;
  hideImageFileName?: boolean;
  imageFit?: "cover" | "contain";
  imageFrame?: boolean;
  compact?: boolean;
  fillWidth?: boolean;
  deliveryStatus?: React.ReactNode;
}) {
  const previewRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const voiceTrackRef = useRef<HTMLDivElement>(null);
  const scrubPointerIdRef = useRef<number | null>(null);
  const openImageTimerRef = useRef<number | null>(null);
  const [isPreviewVisible, setIsPreviewVisible] = useState(false);
  const [audioMetadata, setAudioMetadata] = useState<{
    sourceKey: string;
    duration: number;
    isReady: boolean;
  } | null>(null);
  const audioMetadataSourceKey = `${attachment.id}:${attachment.duration_seconds ?? ""}`;
  const hasCurrentAudioMetadata = audioMetadata?.sourceKey === audioMetadataSourceKey;
  const audioDuration = hasCurrentAudioMetadata
    ? audioMetadata.duration
    : attachment.duration_seconds ?? 0;
  const hasAudioMetadata = hasCurrentAudioMetadata
    ? audioMetadata.isReady
    : (attachment.duration_seconds ?? 0) > 0;
  const [audioCurrentTime, setAudioCurrentTime] = useState(0);
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);
  const [isScrubbingAudio, setIsScrubbingAudio] = useState(false);
  const [audioPlaybackError, setAudioPlaybackError] = useState(false);
  const voiceWaveformBars = useMemo(
    () => buildVoiceWaveformBars(`${attachment.id}:${attachment.file_name}`),
    [attachment.file_name, attachment.id],
  );
  const isAudio = attachment.mime_type.startsWith("audio/");
  const isActuallyVideo =
    (attachment.file_kind === "video" || attachment.mime_type.startsWith("video/")) &&
    (attachment.mime_type.startsWith("video/") ||
      /\.(mp4|m4v|webm|mov|mkv|avi|wmv|3gp)$/i.test(attachment.file_name));
  const wantsPreview = isAudio || attachment.file_kind === "image" || isActuallyVideo;
  const { url, isLoading, loadError } = useAttachmentUrl(
    attachment,
    wantsPreview && (isPreviewVisible || Boolean(attachment.local_file)),
  );
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState(false);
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
    if (attachment.local_file) {
      const objectUrl = URL.createObjectURL(attachment.local_file);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = attachment.file_name;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      return;
    }
    const client = createClient();
    if (!client || !attachment.storage_path) return;
    setIsDownloading(true);
    setDownloadError(false);
    try {
      const { data, error } = await client.storage
        .from(CHAT_ATTACHMENT_BUCKET)
        .createSignedUrl(attachment.storage_path, 60 * 60, {
          download: attachment.file_name,
        });
      if (error || !data?.signedUrl) {
        setDownloadError(true);
        return;
      }

      const link = document.createElement("a");
      link.href = data.signedUrl;
      link.rel = "noopener";
      document.body.append(link);
      link.click();
      link.remove();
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
      <AttachmentFileBadge
        className="size-10 rounded-md text-[9px]"
        fileName={attachment.file_name}
        mimeType={attachment.mime_type}
      />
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
      <div className={`${hideImageFileName ? imageFrame ? "relative h-full w-full" : "relative w-fit max-w-[min(20rem,72vw)]" : "max-w-[min(18rem,68vw)]"} overflow-hidden rounded-xl bg-black/15`} ref={previewRef}>
        {url ? (
          <button
            aria-label={`Mở ảnh ${attachment.file_name}`}
            data-message-image="true"
            className={`block max-w-full cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${hideImageFileName ? imageFrame ? "h-full w-full" : imageFit === "cover" ? "aspect-square w-full" : "max-h-[min(20rem,55vh)]" : "max-h-64 w-full"}`}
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
              className={hideImageFileName ? imageFrame ? "h-full w-full object-contain" : imageFit === "cover" ? "h-full w-full object-cover" : "block h-auto max-h-[min(20rem,55vh)] max-w-full object-contain" : "max-h-64 w-full object-contain"}
              loading="lazy"
              src={url}
            />
          </button>
        ) : (
          <div className={`grid place-items-center text-xs text-[var(--text-secondary)] ${imageFrame ? "h-full w-full" : "h-36 w-56"}`} role="status">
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

  if (isActuallyVideo) {
    return (
      <div className="w-[min(20rem,calc(100vw-4.5rem))] max-w-full overflow-hidden rounded-2xl bg-black/30 shadow-md" ref={previewRef}>
        {url ? (
          <VideoAttachmentPlayer
            fileName={attachment.file_name}
            key={url}
            onDownload={() => void downloadAttachment()}
            url={url}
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

  if (isAudio) {
    const resolvedTotalDuration = audioDuration > 0 ? audioDuration : 0;
    const progress = resolvedTotalDuration > 0
      ? Math.max(0, Math.min(1, audioCurrentTime / resolvedTotalDuration))
      : 0;
    const activeBarIndex = resolvedTotalDuration > 0 && (audioCurrentTime > 0 || isAudioPlaying || isScrubbingAudio)
      ? Math.min(voiceWaveformBars.length - 1, Math.floor(progress * voiceWaveformBars.length))
      : -1;

    const getSeekTimeFromClientX = (clientX: number): number | null => {
      const audio = audioRef.current;
      const track = voiceTrackRef.current;
      const total = audioDuration > 0 ? audioDuration : (Number.isFinite(audio?.duration) ? (audio?.duration ?? 0) : 0);
      if (!audio || !track || total <= 0) return null;
      const rect = track.getBoundingClientRect();
      if (rect.width <= 0) return null;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      return ratio * total;
    };

    const applyAudioSeek = (targetTime: number) => {
      const audio = audioRef.current;
      setAudioCurrentTime(targetTime);
      if (!audio) return;
      try {
        audio.currentTime = targetTime;
      } catch {
        // Ignore seek error if duration not yet resolved
      }
    };

    return (
      <div
        aria-label={`Tin nhắn thoại: ${attachment.file_name}`}
        className={`group/voice relative flex ${fillWidth ? "w-full" : "w-fit"} max-w-full items-center gap-2 sm:gap-2.5 rounded-full bg-[var(--voice-message)] py-1.5 pl-2.5 pr-3.5 text-white shadow-sm ring-1 ring-black/10 select-none transition-colors`}
        ref={previewRef}
      >
        {url ? (
          <>
            <audio
              aria-label={`Phát tin nhắn thoại ${attachment.file_name}`}
              onLoadStart={() => {
                const storedDuration = attachment.duration_seconds ?? 0;
                setAudioMetadata({
                  sourceKey: audioMetadataSourceKey,
                  duration: storedDuration,
                  isReady: storedDuration > 0,
                });
                setAudioCurrentTime(0);
                setIsAudioPlaying(false);
                setIsScrubbingAudio(false);
                setAudioPlaybackError(false);
              }}
              onLoadedMetadata={(event) => {
                const duration = event.currentTarget.duration;
                if (Number.isFinite(duration) && duration > 0) {
                  setAudioMetadata({ sourceKey: audioMetadataSourceKey, duration, isReady: true });
                }
              }}
              onDurationChange={(event) => {
                const duration = event.currentTarget?.duration ?? audioRef.current?.duration ?? 0;
                if (Number.isFinite(duration) && duration > 0) {
                  setAudioMetadata({ sourceKey: audioMetadataSourceKey, duration, isReady: true });
                }
              }}
              onEnded={() => {
                const actualDuration = audioRef.current?.currentTime ?? 0;
                if (!hasAudioMetadata && actualDuration > 0) {
                  setAudioMetadata({
                    sourceKey: audioMetadataSourceKey,
                    duration: actualDuration,
                    isReady: true,
                  });
                }
                setIsAudioPlaying(false);
                setAudioCurrentTime(0);
              }}
              onError={() => {
                setAudioPlaybackError(true);
                setIsAudioPlaying(false);
              }}
              onPause={() => setIsAudioPlaying(false)}
              onPlay={() => {
                setAudioPlaybackError(false);
              }}
              onPlaying={() => {
                setIsAudioPlaying(true);
              }}
              onWaiting={() => setIsAudioPlaying(false)}
              onTimeUpdate={(event) => {
                if (scrubPointerIdRef.current !== null) return;
                const audio = audioRef.current;
                const currentTime = event.currentTarget?.currentTime ?? audio?.currentTime ?? 0;
                setAudioCurrentTime(currentTime);
                const duration = audio?.duration ?? 0;
                if (Number.isFinite(duration) && duration > 0) {
                  setAudioMetadata({ sourceKey: audioMetadataSourceKey, duration, isReady: true });
                }
              }}
              preload="metadata"
              ref={audioRef}
              src={url}
            />
            <button
              aria-label={isAudioPlaying ? "Tạm dừng tin nhắn thoại" : "Phát tin nhắn thoại"}
              className="grid size-8 shrink-0 place-items-center rounded-full bg-transparent text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              onClick={() => {
                const audio = audioRef.current;
                if (!audio) return;
                if (isAudioPlaying) {
                  audio.pause();
                } else {
                  const maxDuration = audioDuration || (Number.isFinite(audio.duration) ? audio.duration : 0);
                  if (audio.ended || (maxDuration > 0 && audioCurrentTime >= maxDuration - 0.2)) {
                    try {
                      audio.currentTime = 0;
                    } catch {
                      audio.load();
                    }
                  }
                  void audio.play().catch(() => {
                    setAudioPlaybackError(true);
                    setIsAudioPlaying(false);
                  });
                }
              }}
              type="button"
            >
              <Icon className="size-5" name={isAudioPlaying ? "pause" : "play"} />
            </button>
            <div
              ref={voiceTrackRef}
              aria-label="Thanh tiến trình phát âm thanh"
              aria-valuemax={Math.round(audioDuration || 1)}
              aria-valuemin={0}
              aria-valuenow={Math.round(audioCurrentTime)}
              aria-valuetext={
                hasAudioMetadata
                  ? `${formatAudioTime(audioCurrentTime)} / ${formatAudioTime(audioDuration)}`
                  : "Đang tải thời lượng"
              }
              className={`group/wave touch-none flex h-7 ${fillWidth ? "min-w-0 flex-1" : "min-w-[112px] sm:min-w-[136px]"} cursor-pointer items-center justify-between gap-[2px] rounded-full px-1 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/85`}
              onKeyDown={(event) => {
                const audio = audioRef.current;
                const total = audioDuration > 0 ? audioDuration : (Number.isFinite(audio?.duration) ? (audio?.duration ?? 0) : 0);
                if (!audio || total <= 0) return;
                if (event.key === "ArrowLeft") {
                  event.preventDefault();
                  applyAudioSeek(Math.max(0, audioCurrentTime - 3));
                } else if (event.key === "ArrowRight") {
                  event.preventDefault();
                  applyAudioSeek(Math.min(total, audioCurrentTime + 3));
                } else if (event.key === "Home") {
                  event.preventDefault();
                  applyAudioSeek(0);
                } else if (event.key === "End") {
                  event.preventDefault();
                  applyAudioSeek(total);
                }
              }}
              onPointerCancel={(event) => {
                if (scrubPointerIdRef.current !== event.pointerId) return;
                scrubPointerIdRef.current = null;
                setIsScrubbingAudio(false);
                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                  event.currentTarget.releasePointerCapture(event.pointerId);
                }
              }}
              onPointerDown={(event) => {
                event.stopPropagation();
                if (event.button !== 0 && event.pointerType === "mouse") return;
                const targetTime = getSeekTimeFromClientX(event.clientX);
                if (targetTime === null) return;
                scrubPointerIdRef.current = event.pointerId;
                event.currentTarget.setPointerCapture(event.pointerId);
                setIsScrubbingAudio(true);
                setAudioCurrentTime(targetTime);
              }}
              onPointerMove={(event) => {
                if (scrubPointerIdRef.current !== event.pointerId) return;
                const targetTime = getSeekTimeFromClientX(event.clientX);
                if (targetTime !== null) {
                  setAudioCurrentTime(targetTime);
                }
              }}
              onPointerUp={(event) => {
                if (scrubPointerIdRef.current !== event.pointerId) return;
                const targetTime = getSeekTimeFromClientX(event.clientX);
                scrubPointerIdRef.current = null;
                setIsScrubbingAudio(false);
                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                  event.currentTarget.releasePointerCapture(event.pointerId);
                }
                if (targetTime !== null) {
                  applyAudioSeek(targetTime);
                }
              }}
              role="slider"
              tabIndex={0}
            >
              {voiceWaveformBars.map((height, index) => {
                const barThreshold = (index + 0.5) / voiceWaveformBars.length;
                const isPlayed = resolvedTotalDuration > 0 && progress >= barThreshold;
                const isActiveHead = index === activeBarIndex;
                return (
                  <span
                    className={`w-[2.5px] sm:w-[3px] shrink-0 rounded-full transition-[background-color,transform] duration-100 ${
                      isActiveHead
                        ? isScrubbingAudio
                          ? "bg-white scale-y-125"
                          : "bg-white scale-y-110"
                        : isPlayed
                          ? "bg-white"
                          : "bg-white/35 group-hover/wave:bg-white/45"
                    }`}
                    key={index}
                    style={{ height: `${height}px` }}
                  />
                );
              })}
            </div>
            <span
              aria-label={hasAudioMetadata ? undefined : "Đang tải thời lượng"}
              aria-live={audioPlaybackError || !hasAudioMetadata ? "polite" : "off"}
              className={`min-w-[2.45rem] shrink-0 text-right font-sans text-[13px] font-semibold tabular-nums tracking-tight text-white ${audioPlaybackError ? "text-red-200" : ""}`}
              role={
                audioPlaybackError
                  ? "alert"
                  : hasAudioMetadata
                    ? undefined
                    : "status"
              }
            >
              {audioPlaybackError
                ? "Lỗi phát"
                : hasAudioMetadata
                  ? formatAudioTime(audioCurrentTime > 0 || isAudioPlaying || isScrubbingAudio ? audioCurrentTime : audioDuration)
                  : attachment.duration_seconds
                    ? formatAudioTime(attachment.duration_seconds)
                    : "…"}
            </span>
            {deliveryStatus ? (
              <span className="ml-0.5 flex shrink-0 items-center text-white/95">
                {deliveryStatus}
              </span>
            ) : null}
          </>
        ) : (
          <>
            <span className="flex min-w-0 flex-1 items-center gap-2 text-xs text-white/80" role={loadError || audioPlaybackError ? "alert" : "status"}>
              <Icon className="size-4 shrink-0" name="mic" />
              <span className="truncate">
                {attachment.local_send_state === "failed"
                  ? "Tải tin nhắn thoại lên thất bại"
                  : loadError || audioPlaybackError
                    ? "Không phát được tin nhắn thoại"
                    : isPending
                      ? uploadStatus
                      : isLoading
                        ? "Đang tải tin nhắn thoại…"
                        : "Tin nhắn thoại sẽ tải khi hiển thị"}
              </span>
            </span>
            {deliveryStatus ? (
              <span className="shrink-0 flex items-center -ml-0.5 text-white">
                {deliveryStatus}
              </span>
            ) : null}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="flex w-[min(18rem,68vw)] min-w-0 items-center gap-3 rounded-xl border border-white/10 bg-black/10 px-3 py-2.5">
      <AttachmentFileBadge
        className="size-10 rounded-lg text-[10px]"
        fileName={attachment.file_name}
        mimeType={attachment.mime_type}
      />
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
  const albumLayout = shown.length === 1
    ? "w-fit max-w-[min(20rem,72vw)]"
    : shown.length === 2
      ? "aspect-[2/1]"
      : "aspect-[4/3] grid-rows-2";
  return (
    <div aria-label={`${attachments.length} ảnh`} className={`grid ${columns} ${albumLayout} ${shown.length > 1 ? "w-full" : ""} max-w-[min(20rem,72vw)] gap-1.5 overflow-hidden rounded-xl`}>
      {shown.map((attachment, index) => (
        <div className={`relative min-h-0 min-w-0 overflow-hidden rounded-lg bg-black/20 ${shown.length === 3 && index === 0 ? "row-span-2" : ""}`} key={attachment.id}>
          <ChatAttachmentView attachment={attachment} hideImageFileName imageFit="contain" imageFrame={shown.length > 1} isPending={isPending} onOpenImage={onOpenImage} onDoubleClickImage={onDoubleClickImage} />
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
        <span aria-hidden="true" className="attachment-folder-badge grid size-11 shrink-0 place-items-center rounded-xl ring-1 ring-white/10">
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
              <AttachmentFileBadge
                className="size-7 rounded-md text-[8px]"
                fileName={attachment.file_name}
                mimeType={attachment.mime_type}
              />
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
  onForward,
  onSendEditedImage,
}: {
  attachment: ChatAttachment;
  attachments?: ChatAttachment[];
  onClose: () => void;
  onForward?: (attachment: ChatAttachment) => void;
  onSendEditedImage?: (file: File) => string | null;
}) {
  const { isClosing, closeWithAnimation } = useAnimatedClose(onClose);
  const gallery = attachments.filter((item) => item.file_kind === "image");
  const [index, setIndex] = useState(Math.max(0, gallery.findIndex((item) => item.id === attachment.id)));
  const current = gallery[index] ?? attachment;
  const { url, loadError, isLoading } = useAttachmentUrl(current, true);
  const imageRef = useRef<HTMLImageElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const setCanvasElement = useCallback((canvas: HTMLCanvasElement | null) => {
    canvasRef.current = canvas;
    const image = imageRef.current;
    if (!canvas || !image?.naturalWidth) return;
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
  }, []);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [color, setColor] = useState("#ff3b30");
  const [brushSize, setBrushSize] = useState(5);
  const [tool, setTool] = useState<"draw" | "erase" | "pan">("draw");
  const [isEditing, setIsEditing] = useState(false);
  const [isDrawing, setIsDrawing] = useState(false);
  const [isSendingEditedImage, setIsSendingEditedImage] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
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
    const context = canvas.getContext("2d");
    if (!context) return;
    const point = getCanvasPoint(canvas, event.clientX, event.clientY);
    if (!point) return;
    saveCanvasState();
    context.globalCompositeOperation = tool === "erase" ? "destination-out" : "source-over";
    context.strokeStyle = color;
    context.lineWidth = brushSize * (canvas.width / canvas.clientWidth);
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.moveTo(point.x, point.y);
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
    const context = canvas.getContext("2d");
    if (!context) return;
    const point = getCanvasPoint(canvas, event.clientX, event.clientY);
    if (!point) return;
    context.lineTo(point.x, point.y);
    context.stroke();
  }

  function finishCanvasPointer() {
    setIsDrawing(false);
    pointerRef.current = null;
  }

  function getCanvasPoint(canvas: HTMLCanvasElement, clientX: number, clientY: number) {
    const frame = canvas.parentElement;
    if (!frame) return null;
    const rect = canvas.getBoundingClientRect();
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return null;
    const transformValue = window.getComputedStyle(frame).transform;
    const transform = transformValue === "none" ? new DOMMatrix() : new DOMMatrix(transformValue);
    const corners = [
      new DOMPoint(-width / 2, -height / 2),
      new DOMPoint(width / 2, -height / 2),
      new DOMPoint(width / 2, height / 2),
      new DOMPoint(-width / 2, height / 2),
    ].map((point) => transform.transformPoint(point));
    const minX = Math.min(...corners.map((point) => point.x));
    const minY = Math.min(...corners.map((point) => point.y));
    const localPoint = transform.inverse().transformPoint(
      new DOMPoint(clientX - rect.left + minX, clientY - rect.top + minY),
    );
    return {
      x: (localPoint.x + width / 2) * (canvas.width / width),
      y: (localPoint.y + height / 2) * (canvas.height / height),
    };
  }

  function rotateBy(degrees: number) {
    setRotation((currentRotation) => {
      const nextRotation = (currentRotation + degrees) % 360;
      return nextRotation > 180 ? nextRotation - 360 : nextRotation < -180 ? nextRotation + 360 : nextRotation;
    });
  }

  async function createEditedImage() {
    const image = imageRef.current;
    if (!image?.naturalWidth) throw new Error("Ảnh chưa tải xong. Hãy thử lại.");
    const overlay = canvasRef.current;
    const radians = rotation * Math.PI / 180;
    const outputWidth = Math.abs(image.naturalWidth * Math.cos(radians)) +
      Math.abs(image.naturalHeight * Math.sin(radians));
    const outputHeight = Math.abs(image.naturalWidth * Math.sin(radians)) +
      Math.abs(image.naturalHeight * Math.cos(radians));
    const output = document.createElement("canvas");
    output.width = Math.ceil(outputWidth);
    output.height = Math.ceil(outputHeight);
    const context = output.getContext("2d");
    if (!context) throw new Error("Trình duyệt không hỗ trợ chỉnh sửa ảnh.");
    context.translate(output.width / 2, output.height / 2);
    context.rotate(radians);
    context.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
    if (overlay) context.drawImage(overlay, -image.naturalWidth / 2, -image.naturalHeight / 2);
    const outputMimeType = ["image/jpeg", "image/png", "image/webp"].includes(current.mime_type)
      ? current.mime_type
      : "image/png";
    const blob = await new Promise<Blob | null>((resolve) =>
      output.toBlob(resolve, outputMimeType, outputMimeType === "image/jpeg" ? 0.92 : undefined),
    );
    if (!blob) throw new Error("Không thể tạo ảnh đã chỉnh sửa.");
    const extension = outputMimeType === "image/jpeg" ? "jpg" : outputMimeType.split("/")[1];
    return new File(
      [blob],
      `${current.file_name.replace(/\.[^.]+$/, "")}-edited.${extension}`,
      { type: outputMimeType },
    );
  }

  async function resendEditedImage() {
    if (!onSendEditedImage || isSendingEditedImage) return;
    setIsSendingEditedImage(true);
    setEditError(null);
    try {
      const error = onSendEditedImage(await createEditedImage());
      if (error) {
        setEditError(error);
        return;
      }
      closeWithAnimation();
    } catch (error) {
      setEditError(error instanceof Error ? error.message : "Không thể gửi ảnh đã chỉnh sửa.");
    } finally {
      setIsSendingEditedImage(false);
    }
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

  async function handleDownloadCurrent() {
    if (!url) return;
    try {
      let downloadUrl = url;
      if (!current.local_file) {
        const client = createClient();
        if (!client || !current.storage_path) throw new Error("Ảnh chưa sẵn sàng để tải xuống.");
        const { data, error } = await client.storage
          .from(CHAT_ATTACHMENT_BUCKET)
          .createSignedUrl(current.storage_path, 60 * 60, { download: current.file_name });
        if (error || !data?.signedUrl) throw error ?? new Error("Không tạo được liên kết tải ảnh.");
        downloadUrl = data.signedUrl;
      }
      const anchor = document.createElement("a");
      anchor.href = downloadUrl;
      if (current.local_file) anchor.download = current.file_name;
      anchor.rel = "noopener";
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      if (current.local_file) {
        window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
      }
      setEditError(null);
    } catch (error) {
      setEditError(error instanceof Error ? error.message : "Không tải được ảnh. Hãy thử lại.");
    }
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
      <header className="z-10 flex shrink-0 items-center justify-between gap-3 pb-3 text-sm text-white">
        <div className="min-w-0 truncate text-sm">
          <span className="font-medium">{current.file_name}</span>
          {gallery.length > 1 ? <span className="ml-2 text-white/70">· {index + 1}/{gallery.length}</span> : null}
        </div>

        <div className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] p-1.5 backdrop-blur-sm">
          <button
            aria-label="Chỉnh sửa ảnh"
            className="grid size-9 place-items-center rounded-full text-white/80 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!url}
            onClick={() => {
              setIsEditing(true);
              setEditError(null);
            }}
            title="Chỉnh sửa"
            type="button"
          >
            <Icon className="size-4" name="compose" />
          </button>
          <button
            aria-label="Tải xuống ảnh"
            className="grid size-9 place-items-center rounded-full text-white/80 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!url}
            onClick={handleDownloadCurrent}
            title="Tải xuống"
            type="button"
          >
            <Icon className="size-4" name="download" />
          </button>
          <button
            aria-label="Chuyển tiếp ảnh"
            className="grid size-9 place-items-center rounded-full text-white/80 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
            disabled={!onForward}
            onClick={() => {
              if (!onForward) return;
              onForward(current);
              closeWithAnimation();
            }}
            title="Chuyển tiếp"
            type="button"
          >
            <Icon className="size-4" name="forward" />
          </button>
          <button aria-label="Đóng ảnh" className="grid size-9 place-items-center rounded-full text-white/80 transition-colors hover:bg-[#ff5a5a]/15 hover:text-[#ff8b8b] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80" onClick={closeWithAnimation} title="Đóng" type="button"><Icon className="size-4" name="close" /></button>
        </div>
      </header>

      <div className={`relative flex min-h-0 flex-1 items-center justify-center overflow-hidden ${isEditing ? "pt-16 sm:pt-20" : ""}`} onClick={(event) => event.stopPropagation()}>
        {gallery.length > 1 ? (
          <>
            <button
              aria-label="Ảnh trước"
              className="absolute left-2 top-1/2 z-10 grid size-10 -translate-y-1/2 place-items-center rounded-full border border-white/10 bg-black/35 text-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
              onClick={() => moveGallery(-1)}
              type="button"
            >
              <Icon className="size-5" name="back" />
            </button>
            <button
              aria-label="Ảnh tiếp"
              className="absolute right-2 top-1/2 z-10 grid size-10 -translate-y-1/2 place-items-center rounded-full border border-white/10 bg-black/35 text-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
              onClick={() => moveGallery(1)}
              type="button"
            >
              <Icon className="size-5 -scale-x-100" name="back" />
            </button>
          </>
        ) : null}

        {url ? (
          <div className="relative flex max-h-full max-w-full items-center justify-center" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rotation}deg)` }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              alt={current.file_name}
              className={`max-w-[90vw] select-none object-contain ${isEditing ? "max-h-[min(72dvh,calc(100dvh-15rem))]" : "max-h-[72dvh]"}`}
              crossOrigin="anonymous"
              draggable={false}
              onLoad={(event) => {
              const canvas = canvasRef.current;
              if (!canvas) return;
              canvas.width = event.currentTarget.naturalWidth;
              canvas.height = event.currentTarget.naturalHeight;
              }}
              ref={imageRef}
              src={url}
            />
            {isEditing ? (
              <canvas aria-label="Vẽ lên ảnh" className="absolute inset-0 h-full w-full touch-none" onPointerCancel={finishCanvasPointer} onPointerDown={onCanvasPointerDown} onPointerMove={onCanvasPointerMove} onPointerUp={finishCanvasPointer} ref={setCanvasElement} />
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-white" role={loadError ? "alert" : "status"}>
            {loadError ? "Không tải được ảnh." : isLoading ? "Đang tải ảnh…" : "Ảnh chưa sẵn sàng."}
          </p>
        )}
      </div>

      {editError && !isEditing ? (
        <p className="absolute bottom-4 left-1/2 z-20 -translate-x-1/2 rounded-lg border border-red-300/20 bg-[#241b1b] px-3 py-2 text-center text-xs text-red-200" role="alert">
          {editError}
        </p>
      ) : null}

      {isEditing ? (
        <footer className="absolute left-1/2 top-[3.75rem] z-20 flex w-full -translate-x-1/2 shrink-0 flex-col items-center justify-center px-2 sm:top-[4.25rem]">
          <div
            aria-label="Công cụ chỉnh sửa ảnh"
            className="chat-scrollbar flex max-w-full items-center gap-1.5 overflow-x-auto rounded-2xl border border-white/10 bg-[#202124] p-1.5 shadow-lg sm:gap-2 sm:px-3 sm:py-2"
            role="toolbar"
          >
            {/* Phân nhóm: Công cụ vẽ */}
            <div aria-label="Công cụ vẽ" className="flex items-center gap-0.5 rounded-xl bg-white/[0.04] p-1 border border-white/[0.06] shrink-0" role="group">
              <EditorIconButton active={tool === "draw"} icon="draw" label="Vẽ bút" onClick={() => setTool("draw")} />
              <EditorIconButton active={tool === "erase"} icon="eraser" label="Tẩy nét vẽ" onClick={() => setTool("erase")} />
              <EditorIconButton active={tool === "pan"} icon="move" label="Di chuyển ảnh" onClick={() => setTool("pan")} />
            </div>

            {/* Phân nhóm: Màu và kích thước nét vẽ */}
            <div aria-label="Thuộc tính nét vẽ" className="flex items-center gap-2.5 rounded-xl bg-white/[0.04] px-2.5 py-1 border border-white/[0.06] shrink-0" role="group">
              <label className="relative grid size-7 cursor-pointer place-items-center rounded-full ring-2 ring-white/30 transition-all hover:scale-105 hover:ring-white/70 overflow-hidden" title="Màu nét vẽ">
                <input
                  aria-label="Màu nét vẽ"
                  className="absolute inset-0 size-full cursor-pointer opacity-0"
                  onChange={(event) => setColor(event.target.value)}
                  type="color"
                  value={color}
                />
                <span className="size-full rounded-full shadow-inner" style={{ backgroundColor: color }} />
              </label>
              <label className="flex items-center gap-2 text-xs text-white/70" title="Độ dày nét vẽ">
                <input
                  aria-label="Độ dày nét vẽ"
                  className="h-1.5 w-16 cursor-pointer rounded-full accent-[var(--accent)] sm:w-20"
                  max="24"
                  min="1"
                  onChange={(event) => setBrushSize(Number(event.target.value))}
                  type="range"
                  value={brushSize}
                />
                <span className="w-9 rounded-md bg-white/[0.08] py-0.5 text-center font-mono text-[11px] font-medium tabular-nums text-white/90">
                  {brushSize}px
                </span>
              </label>
            </div>

            {/* Phân nhóm: Lịch sử thao tác */}
            <div aria-label="Lịch sử chỉnh sửa" className="flex items-center gap-0.5 rounded-xl bg-white/[0.04] p-1 border border-white/[0.06] shrink-0" role="group">
              <EditorIconButton disabled={!undoStack.length} icon="undo" label="Hoàn tác" onClick={undo} />
              <EditorIconButton disabled={!redoStack.length} icon="redo" label="Làm lại" onClick={redo} />
            </div>

            {/* Phân nhóm: Xoay và thu phóng */}
            <div aria-label="Xoay và thu phóng" className="flex items-center gap-0.5 rounded-xl bg-white/[0.04] p-1 border border-white/[0.06] shrink-0" role="group">
              <EditorIconButton icon="rotate-left" label="Xoay trái 90 độ" onClick={() => rotateBy(-90)} />
              <EditorIconButton icon="rotate-right" label="Xoay phải 90 độ" onClick={() => rotateBy(90)} />
              <EditorIconButton disabled={zoom <= 0.5} icon="zoom-out" label="Thu nhỏ" onClick={() => setZoom((value) => Math.max(0.5, Math.round((value - 0.25) * 100) / 100))} />
              <EditorIconButton disabled={zoom >= 3} icon="zoom-in" label="Phóng to" onClick={() => setZoom((value) => Math.min(3, Math.round((value + 0.25) * 100) / 100))} />
            </div>

            {/* Phân nhóm: Khôi phục và gửi */}
            <div aria-label="Thao tác ảnh" className="flex items-center gap-1.5 rounded-xl bg-white/[0.04] p-1 border border-white/[0.06] shrink-0" role="group">
              <EditorIconButton icon="replay" label="Khôi phục ảnh gốc" onClick={restoreImage} />
              <EditorIconButton icon="close" label="Thoát chỉnh sửa" onClick={() => setIsEditing(false)} />
              <button
                aria-label={isSendingEditedImage ? "Đang gửi ảnh đã chỉnh sửa" : "Gửi ảnh đã chỉnh sửa"}
                className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-white shadow-sm transition-all hover:bg-[var(--accent-strong)] hover:shadow-[0_0_12px_rgba(8,102,255,0.4)] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:cursor-wait disabled:opacity-50"
                disabled={!onSendEditedImage || isSendingEditedImage || !url}
                onClick={() => void resendEditedImage()}
                title="Gửi ảnh đã chỉnh sửa"
                type="button"
              >
                <Icon className="size-3.5" name="send" />
                <span>{isSendingEditedImage ? "Đang gửi…" : "Gửi"}</span>
              </button>
            </div>
          </div>

          {editError ? <p className="mt-2 text-center text-xs text-red-300" role="alert">{editError}</p> : null}
        </footer>
      ) : null}
    </div>
  );
}
