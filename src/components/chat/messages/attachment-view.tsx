"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/chat/shared/chat-icons";
import type { IconName } from "@/components/chat/shared/chat-icons";
import {
  CHAT_ATTACHMENT_BUCKET,
  formatFileSize,
  formatMediaDuration,
  getAttachmentBadgeAppearance,
} from "@/lib/chat/chat-utils";
import { getCloudinaryVideoUrls, isCloudinaryVideoUrl } from "@/lib/chat/cloudinary";
import { downloadFolderArchive } from "@/lib/chat/folder-archive";
import { useAnimatedClose } from "@/hooks/use-animated-close";
import { useAppSettings } from "@/hooks/use-app-settings";
import {
  encodeAudioBufferToWavBlob,
  resolveAudioMimeTypeFromData,
} from "@/lib/media/audio-wav-fallback";
import { useGlobalMedia } from "@/lib/media/global-media-context";
import { createClient } from "@/lib/supabase/client";
import type { ChatAttachment } from "@/types/chat";
import { LocalizedText } from "@/components/common/localized-text";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";

const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();
const CLOUDINARY_PROCESSING_RETRY_DELAYS_MS = [3_000, 6_000, 10_000, 16_000] as const;

interface BrowserSpeechRecognitionAlternative {
  transcript: string;
}

interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  0: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionEvent extends Event {
  results: ArrayLike<BrowserSpeechRecognitionResult>;
}

interface BrowserSpeechRecognitionErrorEvent extends Event {
  error: string;
}

interface BrowserSpeechRecognition extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type BrowserSpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionConstructor(): BrowserSpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: BrowserSpeechRecognitionCtor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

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

export function useAttachmentUrl(attachment: ChatAttachment, enabled: boolean) {
  const canLoad = enabled && !attachment.recalled_at;
  const sourceKey = [
    attachment.id,
    attachment.storage_path,
    attachment.recalled_at ?? "",
    attachment.local_file
      ? `${attachment.local_file.name}:${attachment.local_file.size}:${attachment.local_file.lastModified}`
      : "",
    canLoad ? "enabled" : "disabled",
  ].join(":");
  const isCloudinaryVideo = isCloudinaryVideoUrl(attachment.storage_path);
  const directCloudinaryUrl = canLoad && isCloudinaryVideo ? attachment.storage_path : null;
  const cachedUrl = canLoad && attachment.storage_path
    ? (directCloudinaryUrl ?? getCachedSignedUrl(attachment.storage_path))
    : null;
  const [result, setResult] = useState<{
    sourceKey: string;
    url: string | null;
    loadError: boolean;
  } | null>(null);

  useEffect(() => {
    let isActive = true;
    let objectUrl: string | null = null;
    if (!canLoad || directCloudinaryUrl) return;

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
  }, [attachment.id, attachment.local_file, attachment.storage_path, cachedUrl, canLoad, directCloudinaryUrl, sourceKey]);

  const isCurrent = result?.sourceKey === sourceKey;
  const url = canLoad ? (cachedUrl ?? (isCurrent ? result.url : null)) : null;
  const loadError = canLoad && !cachedUrl && isCurrent ? result.loadError : false;
  return { url, isLoading: canLoad && !url && !loadError, loadError };
}

export async function downloadChatAttachment(attachment: ChatAttachment): Promise<boolean> {
  if (attachment.recalled_at) return false;
  if (isCloudinaryVideoUrl(attachment.storage_path)) {
    const { downloadUrl } = getCloudinaryVideoUrls(attachment.storage_path);
    const link = document.createElement("a");
    link.href = downloadUrl;
    link.download = attachment.file_name;
    link.rel = "noopener";
    document.body.append(link);
    link.click();
    link.remove();
    return true;
  }
  if (attachment.local_file) {
    const objectUrl = URL.createObjectURL(attachment.local_file);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = attachment.file_name;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    return true;
  }
  const client = createClient();
  if (!client || !attachment.storage_path) return false;
  try {
    const { data, error } = await client.storage
      .from(CHAT_ATTACHMENT_BUCKET)
      .createSignedUrl(attachment.storage_path, 60 * 60, {
        download: attachment.file_name,
      });
    if (error || !data?.signedUrl) {
      return false;
    }

    const link = document.createElement("a");
    link.href = data.signedUrl;
    link.rel = "noopener";
    document.body.append(link);
    link.click();
    link.remove();
    return true;
  } catch {
    return false;
  }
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
          ? "bg-[var(--accent)] text-[var(--accent-foreground)] shadow-sm ring-1 ring-white/20"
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

export function isAudioAttachment(
  attachment: Pick<ChatAttachment, "file_kind" | "mime_type" | "file_name" | "duration_seconds">,
): boolean {
  const normalizedMime = (attachment.mime_type || "").split(";")[0].trim().toLowerCase();
  const normalizedName = (attachment.file_name || "").trim().toLowerCase();
  if (
    attachment.file_kind === "audio" ||
    normalizedMime.startsWith("audio/") ||
    normalizedName.startsWith("tin-nhan-thoai-")
  ) {
    return true;
  }
  if (
    typeof attachment.duration_seconds === "number" &&
    attachment.duration_seconds > 0 &&
    attachment.file_kind !== "video" &&
    !normalizedMime.startsWith("video/")
  ) {
    return true;
  }
  return false;
}

export function isVideoAttachment(
  attachment: Pick<ChatAttachment, "file_kind" | "mime_type" | "file_name" | "duration_seconds">,
): boolean {
  const normalizedMime = (attachment.mime_type || "").split(";")[0].trim().toLowerCase();
  const normalizedName = (attachment.file_name || "").trim().toLowerCase();
  if (isAudioAttachment(attachment)) {
    return false;
  }
  return (
    (attachment.file_kind === "video" || normalizedMime.startsWith("video/")) &&
    (normalizedMime.startsWith("video/") ||
      /\.(mp4|m4v|webm|mov|mkv|avi|wmv|3gp|ts|mts|mpeg|mpg)$/i.test(normalizedName))
  );
}

export function VideoAttachmentPlayer({
  url,
  fileName,
  poster,
  isModal = false,
  compact = false,
  onDownload,
  onOpenModal,
  onWebmAudioOnly,
}: {
  url: string;
  fileName: string;
  poster?: string;
  isModal?: boolean;
  compact?: boolean;
  onDownload?: () => void;
  onOpenModal?: () => void;
  onWebmAudioOnly?: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  useAppSettings();
  const { openFallbackVideoPip, videoPip, closeFallbackVideoPip } = useGlobalMedia();
  const videoRef = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const volumeTrackRef = useRef<HTMLDivElement>(null);
  const scrubPointerIdRef = useRef<number | null>(null);
  const volumeScrubPointerIdRef = useRef<number | null>(null);
  const lastNonZeroVolumeRef = useRef(1);
  const hasAutoSeekedPreviewRef = useRef(false);
  const undecodableTimerRef = useRef<number | null>(null);
  const postPlayTimerRef = useRef<number | null>(null);
  const cloudinaryRetryTimerRef = useRef<number | null>(null);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [hasEnded, setHasEnded] = useState(false);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [isAdjustingVolume, setIsAdjustingVolume] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isInPip, setIsInPip] = useState(false);
  const [hasLoadedData, setHasLoadedData] = useState(false);
  const [hasUndecodableVideo, setHasUndecodableVideo] = useState(false);
  const [usePlainSrc, setUsePlainSrc] = useState(false);
  const [cloudinaryRetryCount, setCloudinaryRetryCount] = useState(0);
  const [isCloudinaryProcessing, setIsCloudinaryProcessing] = useState(false);
  const [playbackError, setPlaybackError] = useState(false);
  const cloudinaryMedia = useMemo(() => getCloudinaryVideoUrls(url), [url]);
  const effectivePlayUrl = cloudinaryMedia.playUrl;
  const effectivePoster = poster ?? cloudinaryMedia.posterUrl;
  const retryableCloudinaryUrl =
    cloudinaryMedia.isCloudinary && cloudinaryRetryCount > 0
      ? `${effectivePlayUrl}${effectivePlayUrl.includes("?") ? "&" : "?"}retry=${cloudinaryRetryCount}`
      : effectivePlayUrl;
  const previewSrc =
    cloudinaryMedia.isCloudinary ||
    retryableCloudinaryUrl.startsWith("blob:") ||
    retryableCloudinaryUrl.includes("#")
      ? retryableCloudinaryUrl
      : `${retryableCloudinaryUrl}#t=0.001`;
  const mediaSrc = usePlainSrc ? retryableCloudinaryUrl : previewSrc;

  const inspectVideoFrameSupport = useCallback((video: HTMLVideoElement, forceCheckMetadata = false) => {
    const quality =
      typeof video.getVideoPlaybackQuality === "function"
        ? video.getVideoPlaybackQuality()
        : null;
    if (quality && quality.totalVideoFrames > 0 && video.videoWidth > 0 && video.videoHeight > 0) {
      setHasUndecodableVideo(false);
      return;
    }
    if (
      (video.readyState >= 2 || forceCheckMetadata || !video.paused || video.currentTime > 0) &&
      (video.videoWidth === 0 || video.videoHeight === 0)
    ) {
      if (
        onWebmAudioOnly &&
        fileName.trim().toLowerCase().endsWith(".webm") &&
        video.readyState >= 1 &&
        Number.isFinite(video.duration) &&
        video.duration > 0
      ) {
        if (!video.paused) {
          video.pause();
          setIsPlaying(false);
        }
        onWebmAudioOnly();
        return;
      }
      setHasUndecodableVideo(true);
      if (!video.paused) {
        video.pause();
        setIsPlaying(false);
      }
      return;
    }
    if (
      !video.paused &&
      video.currentTime >= 0.35 &&
      video.readyState >= 1 &&
      quality !== null &&
      quality.totalVideoFrames === 0
    ) {
      setHasUndecodableVideo(true);
      video.pause();
      setIsPlaying(false);
    }
  }, [fileName, onWebmAudioOnly]);

  const pipHandoffRef = useRef({
    url,
    mediaSrc,
    effectivePoster,
    fileName,
    openFallbackVideoPip,
  });
  useEffect(() => {
    pipHandoffRef.current = {
      url,
      mediaSrc,
      effectivePoster,
      fileName,
      openFallbackVideoPip,
    };
  }, [effectivePoster, fileName, mediaSrc, openFallbackVideoPip, url]);

  useEffect(() => {
    const video = videoRef.current;
    return () => {
      const pipDoc = document as Document & {
        pictureInPictureElement?: Element | null;
        exitPictureInPicture?: () => Promise<void>;
      };
      if (video && pipDoc.pictureInPictureElement === video) {
        const snap = pipHandoffRef.current;
        const wasPlaying = !video.paused;
        const savedTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
        const muted = video.muted;
        const vol = video.volume;
        void pipDoc.exitPictureInPicture?.().catch(() => {});
        snap.openFallbackVideoPip({
          id: snap.url,
          src: video.currentSrc || snap.mediaSrc,
          poster: snap.effectivePoster,
          fileName: snap.fileName,
          currentTime: savedTime,
          isPlaying: wasPlaying,
          muted,
          volume: vol,
        });
      }
      if (undecodableTimerRef.current !== null) {
        window.clearTimeout(undecodableTimerRef.current);
      }
      if (postPlayTimerRef.current !== null) {
        window.clearTimeout(postPlayTimerRef.current);
      }
      if (cloudinaryRetryTimerRef.current !== null) {
        window.clearTimeout(cloudinaryRetryTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    function handleFullscreenChange() {
      setIsFullscreen(document.fullscreenElement === containerRef.current);
    }
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    function onEnterPip() {
      setIsInPip(true);
    }
    function onLeavePip() {
      setIsInPip(false);
    }
    video.addEventListener("enterpictureinpicture", onEnterPip);
    video.addEventListener("leavepictureinpicture", onLeavePip);
    return () => {
      video.removeEventListener("enterpictureinpicture", onEnterPip);
      video.removeEventListener("leavepictureinpicture", onLeavePip);
    };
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

  const togglePictureInPicture = async () => {
    const video = videoRef.current as
      | (HTMLVideoElement & {
          requestPictureInPicture?: () => Promise<PictureInPictureWindow>;
          disablePictureInPicture?: boolean;
        })
      | null;
    if (!video) return;

    const pipDoc = document as Document & {
      pictureInPictureElement?: Element | null;
      pictureInPictureEnabled?: boolean;
      exitPictureInPicture?: () => Promise<void>;
    };

    if (pipDoc.pictureInPictureElement === video) {
      await pipDoc.exitPictureInPicture?.().catch(() => {});
      return;
    }

    if (videoPip?.id === url) {
      closeFallbackVideoPip();
      return;
    }

    if (
      pipDoc.pictureInPictureEnabled &&
      !video.disablePictureInPicture &&
      typeof video.requestPictureInPicture === "function"
    ) {
      try {
        if (video.readyState < 1) {
          await video.play().catch(() => {});
        }
        await video.requestPictureInPicture();
        return;
      } catch {
        // Fall through to draggable floating mini-player
      }
    }

    const wasPlaying = !video.paused;
    const savedTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    video.pause();
    openFallbackVideoPip({
      id: url,
      src: mediaSrc,
      poster: effectivePoster,
      fileName,
      currentTime: savedTime,
      isPlaying: wasPlaying,
      muted: video.muted,
      volume: video.volume,
    });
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
      className={`chat-video-player group/video relative flex w-full min-w-0 items-center justify-center overflow-hidden bg-black select-none ${
        isFullscreen ? "h-full w-full" : isModal ? "min-h-56" : compact ? "min-h-28" : "min-h-44"
      }`}
      data-video-player="true"
      ref={containerRef}
    >
      <video
        aria-label={fileName}
        className={`block h-auto w-full max-w-full cursor-pointer bg-black object-contain ${
          isFullscreen ? "max-h-full" : isModal ? "max-h-[76dvh]" : compact ? "max-h-36" : "max-h-72"
        }`}
        onCanPlay={(event) => {
          setHasLoadedData(true);
          setIsCloudinaryProcessing(false);
          if (cloudinaryRetryTimerRef.current !== null) {
            window.clearTimeout(cloudinaryRetryTimerRef.current);
            cloudinaryRetryTimerRef.current = null;
          }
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
        onError={(event) => {
          const mediaError = event.currentTarget.error;
          if (process.env.NODE_ENV === "development") {
            console.error("[Haloo][VideoPlayer] Lỗi phát video:", {
              playUrl: mediaSrc,
              errorCode: mediaError?.code ?? null,
              errorMessage: mediaError?.message ?? null,
              retryAttempt: cloudinaryRetryCount,
            });
          }
          if (!usePlainSrc && mediaSrc !== effectivePlayUrl && !cloudinaryMedia.isCloudinary) {
            setUsePlainSrc(true);
            return;
          }
          if (
            cloudinaryMedia.isCloudinary &&
            cloudinaryRetryCount < CLOUDINARY_PROCESSING_RETRY_DELAYS_MS.length
          ) {
            setIsCloudinaryProcessing(true);
            setPlaybackError(false);
            setIsPlaying(false);
            if (cloudinaryRetryTimerRef.current !== null) {
              window.clearTimeout(cloudinaryRetryTimerRef.current);
            }
            cloudinaryRetryTimerRef.current = window.setTimeout(() => {
              cloudinaryRetryTimerRef.current = null;
              setCloudinaryRetryCount((count) => count + 1);
              window.requestAnimationFrame(() => {
                videoRef.current?.load();
              });
            }, CLOUDINARY_PROCESSING_RETRY_DELAYS_MS[cloudinaryRetryCount]);
            return;
          }
          setIsCloudinaryProcessing(false);
          setPlaybackError(true);
          setIsPlaying(false);
        }}
        onLoadedData={(event) => {
          setHasLoadedData(true);
          setIsCloudinaryProcessing(false);
          setPlaybackError(false);
          if (cloudinaryRetryTimerRef.current !== null) {
            window.clearTimeout(cloudinaryRetryTimerRef.current);
            cloudinaryRetryTimerRef.current = null;
          }
          inspectVideoFrameSupport(event.currentTarget);
        }}
        onLoadedMetadata={(event) => {
          const video = event.currentTarget;
          const nextDuration = video.duration;
          if (Number.isFinite(nextDuration) && nextDuration > 0) {
            setDuration(nextDuration);
            if (
              !effectivePoster &&
              url.startsWith("blob:") &&
              !hasAutoSeekedPreviewRef.current &&
              video.paused &&
              video.currentTime === 0 &&
              nextDuration > 0.3
            ) {
              hasAutoSeekedPreviewRef.current = true;
              try {
                video.currentTime = Math.min(0.15, nextDuration * 0.1);
              } catch {
                // Ignore seek error while metadata settles
              }
            }
          }
          if (video.videoWidth === 0 || video.videoHeight === 0) {
            if (undecodableTimerRef.current !== null) {
              window.clearTimeout(undecodableTimerRef.current);
            }
            undecodableTimerRef.current = window.setTimeout(() => {
              const currentVideo = videoRef.current;
              if (currentVideo && currentVideo.readyState >= 1) {
                inspectVideoFrameSupport(currentVideo, true);
              }
              undecodableTimerRef.current = null;
            }, 350);
          } else {
            inspectVideoFrameSupport(video);
          }
        }}
        onPause={() => {
          setIsPlaying(false);
          if (postPlayTimerRef.current !== null) {
            window.clearTimeout(postPlayTimerRef.current);
            postPlayTimerRef.current = null;
          }
        }}
        onPlay={(event) => {
          const video = event.currentTarget;
          setPlaybackError(false);
          setHasEnded(false);
          inspectVideoFrameSupport(video, true);
          if (postPlayTimerRef.current !== null) {
            window.clearTimeout(postPlayTimerRef.current);
          }
          postPlayTimerRef.current = window.setTimeout(() => {
            const currentVideo = videoRef.current;
            if (currentVideo) {
              inspectVideoFrameSupport(currentVideo, true);
            }
            postPlayTimerRef.current = null;
          }, 400);
        }}
        onPlaying={(event) => {
          setHasLoadedData(true);
          setIsCloudinaryProcessing(false);
          setHasEnded(false);
          setIsPlaying(true);
          inspectVideoFrameSupport(event.currentTarget, true);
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
        poster={effectivePoster}
        preload="metadata"
        ref={videoRef}
        src={mediaSrc}
      />
      {onOpenModal && !isModal && !isFullscreen && !compact ? (
        <button
          aria-label={`Xem chi tiết video ${fileName}`}
          className="absolute right-2.5 top-2.5 z-10 grid size-8 place-items-center rounded-full bg-black/60 text-white/90 opacity-100 transition-opacity hover:bg-black/80 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:opacity-0 sm:group-hover/video:opacity-100 sm:group-focus-within/video:opacity-100"
          data-static-button="true"
          onClick={(event) => {
            event.stopPropagation();
            const currentVideo = videoRef.current;
            if (currentVideo && !currentVideo.paused) {
              currentVideo.pause();
            }
            onOpenModal();
          }}
          title={translateCurrentUiText("Mở trình xem video")}
          type="button"
        >
          <Icon className="size-4" name="maximize" />
        </button>
      ) : null}
      {playbackError ? (
        <div
          className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/85 px-4 text-center"
          onClick={(event) => event.stopPropagation()}
        >
          <Icon className="size-6 text-white/75" name="video-off" />
          <p className="text-xs leading-relaxed font-medium text-white/90">
            <LocalizedText text={"Trình duyệt không phát được định dạng video này (thường gặp với chuẩn HEVC/H.265 từ điện thoại)."} /></p>
          {onDownload ? (
            <button
              className="rounded-lg bg-white/15 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              onClick={onDownload}
              type="button"
            >
              {translateCurrentUiText("Tải video xuống")}
            </button>
          ) : null}
          {cloudinaryMedia.isCloudinary ? (
            <button
              aria-label={`${translateCurrentUiText("Thử lại")} ${fileName}`}
              className="rounded-lg bg-white/15 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              onClick={() => {
                setIsCloudinaryProcessing(true);
                setPlaybackError(false);
                setHasLoadedData(false);
                setCloudinaryRetryCount((count) => count + 1);
              }}
              type="button"
            >
              {translateCurrentUiText("Thử lại")}
            </button>
          ) : null}
        </div>
      ) : null}
      {isCloudinaryProcessing && !playbackError && !hasUndecodableVideo ? (
        <span className="pointer-events-none absolute left-3 top-2.5 rounded-md bg-black/75 px-2.5 py-1 text-[11px] font-medium text-white/90" role="status">
          <LocalizedText text={"Đang xử lý video…"} /></span>
      ) : !hasLoadedData && !playbackError && !hasUndecodableVideo ? (
        <span className="pointer-events-none absolute left-3 top-2.5 rounded-md bg-black/60 px-2 py-0.5 text-[10px] text-white/80">
          <LocalizedText text={"Đang tải khung hình…"} /></span>
      ) : null}
      {hasUndecodableVideo && !playbackError ? (
        <div
          className={`pointer-events-none absolute inset-x-3 top-3 ${compact ? "bottom-3" : "bottom-16"} flex flex-col items-center justify-center gap-1.5 rounded-xl bg-black/80 px-3 py-2 text-center`}
        >
          <Icon className="size-5 text-white/75" name="video-off" />
          <p className={`${compact ? "text-[11px] leading-snug" : "text-xs leading-relaxed"} text-white/90`}>
            <LocalizedText text={"Trình duyệt chưa hỗ trợ giải mã hình ảnh video này (thường gặp với chuẩn HEVC/H.265 từ điện thoại)."} /></p>
          {onDownload ? (
            <button
              className="pointer-events-auto rounded-lg bg-white/15 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              onClick={(event) => {
                event.stopPropagation();
                onDownload();
              }}
              type="button"
            >
              {translateCurrentUiText("Tải video xuống")}
            </button>
          ) : null}
          {cloudinaryMedia.isCloudinary ? (
            <button
              aria-label={`${translateCurrentUiText("Thử lại")} ${fileName}`}
              className="pointer-events-auto rounded-lg bg-white/15 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              onClick={(event) => {
                event.stopPropagation();
                setHasUndecodableVideo(false);
                setIsCloudinaryProcessing(true);
                setHasLoadedData(false);
                setCloudinaryRetryCount((count) => count + 1);
              }}
              type="button"
            >
              {translateCurrentUiText("Thử lại")}
            </button>
          ) : null}
        </div>
      ) : null}
      {!isPlaying && !isScrubbing && !playbackError && !hasUndecodableVideo ? (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <button
            aria-label={hasEnded ? `Phát lại ${fileName}` : `Phát ${fileName}`}
            className="pointer-events-auto grid size-12 place-items-center rounded-full text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            data-static-button="true"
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
        </div>
      ) : null}
      <div
        className={`chat-video-controls absolute inset-x-0 bottom-0 bg-black/65 transition-opacity duration-150 ${
          !isPlaying || !hasLoadedData || isScrubbing || isAdjustingVolume || playbackError || hasUndecodableVideo
            ? "opacity-100"
            : "opacity-90 sm:opacity-0 sm:group-hover/video:opacity-100 sm:group-focus-within/video:opacity-100"
        }`}
        onClick={(event) => event.stopPropagation()}
      >
        <div
          aria-label={translateCurrentUiText("Thanh tiến trình video")}
          aria-valuemax={Math.round(resolvedDuration)}
          aria-valuemin={0}
          aria-valuenow={Math.round(displayTime)}
          aria-valuetext={`${formatMediaDuration(displayTime)} / ${formatMediaDuration(resolvedDuration)}`}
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
        <div className="mt-0.5 flex min-w-0 items-center justify-between gap-1.5 text-xs text-white">
          <div className="flex min-w-0 items-center gap-1">
            <button
              aria-label={isPlaying ? `Tạm dừng ${fileName}` : `Phát ${fileName}`}
              className="chat-video-btn grid shrink-0 place-items-center rounded-full hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              data-static-button="true"
              onClick={togglePlay}
              type="button"
            >
              <Icon className="size-3.5 sm:size-4" name={isPlaying ? "pause" : "play"} />
            </button>
            <span className="chat-video-time truncate tabular-nums font-medium text-white/95">
              {playbackError
                ? translateCurrentUiText("Lỗi phát video")
                : `${formatMediaDuration(displayTime)} / ${formatMediaDuration(resolvedDuration)}`}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              aria-label={translateCurrentUiText(isMuted || volume === 0 ? "Bật âm thanh" : "Tắt âm thanh")}
              className="chat-video-btn grid shrink-0 place-items-center rounded-full hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              data-static-button="true"
              onClick={toggleMute}
              type="button"
            >
              <Icon className="size-3.5 sm:size-4" name={isMuted || volume === 0 ? "volume-off" : "volume"} />
            </button>
            <div
              aria-label={translateCurrentUiText("Âm lượng video")}
              aria-valuemax={100}
              aria-valuemin={0}
              aria-valuenow={effectiveVolumePercent}
              aria-valuetext={`${effectiveVolumePercent}%`}
              className="chat-video-volume-slider group/vol h-6 w-14 shrink-0 cursor-pointer touch-none items-center px-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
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
              aria-label={translateCurrentUiText(
                isInPip || videoPip?.id === url ? "Thoát Picture-in-Picture" : "Phát trong cửa sổ nổi (PiP)",
              )}
              className="chat-video-btn grid shrink-0 place-items-center rounded-full hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              data-static-button="true"
              onClick={() => void togglePictureInPicture()}
              title={translateCurrentUiText("Thu nhỏ phát nổi (PiP)")}
              type="button"
            >
              <Icon className="size-3.5 sm:size-4" name="picture-in-picture" />
            </button>
            <button
              aria-label={translateCurrentUiText(isFullscreen ? "Thu nhỏ video" : "Phóng to toàn màn hình")}
              className="chat-video-btn grid shrink-0 place-items-center rounded-full hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              data-static-button="true"
              onClick={toggleFullscreen}
              type="button"
            >
              <Icon className="size-3.5 sm:size-4" name={isFullscreen ? "minimize" : "maximize"} />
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
  isOwnMessage = false,
  senderName,
  onOpenImage,
  onDoubleClickImage,
  hideImageFileName = false,
  imageFit = "cover",
  imageFrame = false,
  compact = false,
  fillWidth = false,
  deliveryStatus,
  mobileActionTrigger,
  onRetryAttachment,
}: {
  attachment: ChatAttachment;
  isPending: boolean;
  isOwnMessage?: boolean;
  senderName?: string;
  onOpenImage: (attachment: ChatAttachment) => void;
  onDoubleClickImage?: () => void;
  hideImageFileName?: boolean;
  imageFit?: "cover" | "contain";
  imageFrame?: boolean;
  compact?: boolean;
  fillWidth?: boolean;
  deliveryStatus?: React.ReactNode;
  mobileActionTrigger?: React.ReactNode;
  onRetryAttachment?: (attachment: ChatAttachment) => void;
}) {
  const previewRef = useRef<HTMLDivElement>(null);
  const { language } = useAppSettings();
  const globalMedia = useGlobalMedia();
  const audioRef = useRef<HTMLAudioElement>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const sttAttemptActiveRef = useRef(false);
  const sttTranscriptRef = useRef("");
  const sttErrorRef = useRef(false);
  const wasPlayingForSttRef = useRef(false);
  const sttTimeoutRef = useRef<number | null>(null);
  const sttAbortControllerRef = useRef<AbortController | null>(null);
  const [isTranscriptOpen, setIsTranscriptOpen] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [transcriptText, setTranscriptText] = useState("");
  const [transcriptNotice, setTranscriptNotice] = useState<string | null>(null);
  const savedAttachmentTranscript = attachment.transcript?.trim() ?? "";
  const effectiveTranscriptText = transcriptText.trim() || savedAttachmentTranscript;
  const voiceTrackRef = useRef<HTMLDivElement>(null);
  const scrubPointerIdRef = useRef<number | null>(null);
  const openImageTimerRef = useRef<number | null>(null);
  const resolvingDurationSourceRef = useRef<string | null>(null);
  const isResolvingInfinitySeekRef = useRef(false);
  const audioFallbackObjectUrlsRef = useRef<string[]>([]);
  const [audioFallback, setAudioFallback] = useState<{
    sourceKey: string;
    url: string;
    stage: "blob" | "wav";
  } | null>(null);
  const audioFallbackStageRef = useRef<{ sourceKey: string; blobTried: boolean; wavTried: boolean }>({
    sourceKey: "",
    blobTried: false,
    wavTried: false,
  });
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
  const [detectedAudioOnlyId, setDetectedAudioOnlyId] = useState<string | null>(null);
  const voiceWaveformBars = useMemo(
    () => buildVoiceWaveformBars(`${attachment.id}:${attachment.file_name}`),
    [attachment.file_name, attachment.id],
  );
  const isRecalled = Boolean(attachment.recalled_at);
  const isAudio = isAudioAttachment(attachment) || detectedAudioOnlyId === attachment.id;
  const isActuallyVideo = !isAudio && isVideoAttachment(attachment);
  const wantsPreview = !isRecalled && (isAudio || attachment.file_kind === "image" || isActuallyVideo);
  const { url, isLoading, loadError } = useAttachmentUrl(
    attachment,
    wantsPreview && (isPreviewVisible || Boolean(attachment.local_file)),
  );
  const resolvedAudioSrc =
    audioFallback && audioFallback.sourceKey === audioMetadataSourceKey
      ? audioFallback.url
      : url;

  useEffect(() => {
    const objectUrls = audioFallbackObjectUrlsRef.current;
    return () => {
      for (const objUrl of objectUrls) {
        URL.revokeObjectURL(objUrl);
      }
      objectUrls.length = 0;
    };
  }, []);

  const stopVoiceTranscription = useCallback(() => {
    sttAttemptActiveRef.current = false;
    wasPlayingForSttRef.current = false;
    if (sttTimeoutRef.current !== null) {
      window.clearTimeout(sttTimeoutRef.current);
      sttTimeoutRef.current = null;
    }
    if (sttAbortControllerRef.current) {
      sttAbortControllerRef.current.abort();
      sttAbortControllerRef.current = null;
    }
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    if (recognition) {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      try {
        recognition.abort();
      } catch {
        // Ignore abort cleanup errors
      }
    }
    setIsTranscribing(false);
  }, []);

  useEffect(() => stopVoiceTranscription, [stopVoiceTranscription]);

  const sttShouldListenPlaying =
    isAudio &&
    (globalMedia.activeAudio?.attachmentId === attachment.id
      ? globalMedia.isAudioPlaying
      : isAudioPlaying);

  useEffect(() => {
    if (!isTranscribing) {
      wasPlayingForSttRef.current = false;
      return;
    }
    if (sttShouldListenPlaying) {
      wasPlayingForSttRef.current = true;
      return;
    }
    if (wasPlayingForSttRef.current && recognitionRef.current) {
      wasPlayingForSttRef.current = false;
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore stop errors when audio finishes
      }
    }
  }, [isTranscribing, sttShouldListenPlaying]);

  const startVoiceTranscription = useCallback(async (forceRetry = false) => {
    if (!resolvedAudioSrc || isPending || isRecalled) return;
    stopVoiceTranscription();

    if (!forceRetry && savedAttachmentTranscript) {
      setIsTranscriptOpen(true);
      setTranscriptText(savedAttachmentTranscript);
      setTranscriptNotice(null);
      setIsTranscribing(false);
      return;
    }

    sttTranscriptRef.current = "";
    sttErrorRef.current = false;
    sttAttemptActiveRef.current = true;
    setIsTranscriptOpen(true);
    setTranscriptText("");
    setTranscriptNotice(null);
    setIsTranscribing(true);

    // 1. Try server Speech-to-Text API first if configured (OPENAI_API_KEY / GEMINI_API_KEY)
    try {
      const controller = new AbortController();
      sttAbortControllerRef.current = controller;
      const audioRes = await fetch(resolvedAudioSrc, { signal: controller.signal });
      if (audioRes.ok && sttAttemptActiveRef.current) {
        const audioBlob = await audioRes.blob();
        const formData = new FormData();
        formData.append("file", audioBlob, attachment.file_name || "voice.webm");
        formData.append("language", language === "en" ? "en" : "vi");

        const sttRes = await fetch("/api/voice/transcribe", {
          method: "POST",
          body: formData,
          signal: controller.signal,
        });
        if (sttRes.ok && sttAttemptActiveRef.current) {
          const sttData = (await sttRes.json()) as { transcript?: unknown };
          const text = typeof sttData.transcript === "string" ? sttData.transcript.trim() : "";
          sttAttemptActiveRef.current = false;
          sttAbortControllerRef.current = null;
          setIsTranscribing(false);
          if (text) {
            setTranscriptText(text);
            setTranscriptNotice(null);
          } else {
            setTranscriptNotice(translateCurrentUiText("Không nhận diện được lời nói trong bản ghi âm."));
          }
          return;
        }
      }
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === "AbortError") {
        return;
      }
      // Fall through cleanly to browser SpeechRecognition + strict timeout when server STT is unavailable
    } finally {
      sttAbortControllerRef.current = null;
    }

    if (!sttAttemptActiveRef.current) return;

    // 2. Fallback to browser Web Speech API with strict 12s timeout so UI never hangs
    const SpeechRecognitionCtor = getSpeechRecognitionConstructor();
    if (!SpeechRecognitionCtor) {
      sttAttemptActiveRef.current = false;
      setIsTranscribing(false);
      setTranscriptNotice(
        translateCurrentUiText("Trình duyệt chưa hỗ trợ nhận diện giọng nói trực tiếp."),
      );
      return;
    }

    const recognition = new SpeechRecognitionCtor();
    recognition.lang = language === "en" ? "en-US" : "vi-VN";
    recognition.continuous = true;
    recognition.interimResults = true;

    const clearSttTimeout = () => {
      if (sttTimeoutRef.current !== null) {
        window.clearTimeout(sttTimeoutRef.current);
        sttTimeoutRef.current = null;
      }
    };

    sttTimeoutRef.current = window.setTimeout(() => {
      sttTimeoutRef.current = null;
      if (!sttAttemptActiveRef.current) return;
      sttAttemptActiveRef.current = false;
      sttErrorRef.current = true;
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
      }
      try {
        recognition.abort();
      } catch {
        // Ignore abort errors on timeout
      }
      setIsTranscribing(false);
      if (!sttTranscriptRef.current.trim()) {
        setTranscriptNotice(
          translateCurrentUiText(
            "Hết thời gian nhận diện giọng nói. Bản ghi chưa có sẵn văn bản và trình duyệt không thu được âm thanh rõ từ loa.",
          ),
        );
      }
    }, 12_000);

    recognition.onresult = (event) => {
      const parts: string[] = [];
      for (let idx = 0; idx < event.results.length; idx += 1) {
        const piece = event.results[idx]?.[0]?.transcript ?? "";
        if (piece.trim()) {
          parts.push(piece.trim());
        }
      }
      const nextTranscript = parts.join(" ").trim();
      sttTranscriptRef.current = nextTranscript;
      if (nextTranscript) {
        setTranscriptText(nextTranscript);
        setTranscriptNotice(null);
      }
    };

    recognition.onerror = (event) => {
      clearSttTimeout();
      sttErrorRef.current = true;
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
      }
      setIsTranscribing(false);
      sttAttemptActiveRef.current = false;
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        setTranscriptNotice(
          translateCurrentUiText("Cần cấp quyền micro để nhận diện giọng nói từ loa."),
        );
      } else if (event.error === "network") {
        setTranscriptNotice(translateCurrentUiText("Lỗi kết nối dịch vụ nhận diện giọng nói."));
      } else if (!sttTranscriptRef.current.trim()) {
        setTranscriptNotice(
          translateCurrentUiText(
            "Không nhận diện được giọng nói rõ ràng (hãy bật loa ngoài và cho phép micro).",
          ),
        );
      }
    };

    recognition.onend = () => {
      clearSttTimeout();
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
      }
      setIsTranscribing(false);
      if (sttAttemptActiveRef.current && !sttTranscriptRef.current.trim() && !sttErrorRef.current) {
        setTranscriptNotice(
          translateCurrentUiText(
            "Không nhận diện được giọng nói rõ ràng (hãy bật loa ngoài và cho phép micro).",
          ),
        );
      }
      sttAttemptActiveRef.current = false;
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      clearSttTimeout();
      recognitionRef.current = null;
      sttAttemptActiveRef.current = false;
      setIsTranscribing(false);
      setTranscriptNotice(
        translateCurrentUiText("Không thể khởi động trình nhận diện giọng nói."),
      );
      return;
    }

    const total = audioDuration > 0 ? audioDuration : 0;
    if (globalMedia.activeAudio?.attachmentId === attachment.id) {
      if (!globalMedia.isAudioPlaying) {
        globalMedia.toggleVoicePlayPause();
      }
    } else {
      globalMedia.playVoice(
        {
          attachmentId: attachment.id,
          messageId: attachment.message_id ?? null,
          conversationId: attachment.conversation_id,
          senderName: senderName?.trim() || translateCurrentUiText("Tin nhắn thoại"),
          fileName: attachment.file_name,
          mimeType: attachment.mime_type,
          src: resolvedAudioSrc,
          duration: total,
        },
        0,
      );
    }
  }, [
    attachment.conversation_id,
    attachment.file_name,
    attachment.id,
    attachment.message_id,
    attachment.mime_type,
    audioDuration,
    globalMedia,
    isPending,
    isRecalled,
    language,
    resolvedAudioSrc,
    savedAttachmentTranscript,
    senderName,
    stopVoiceTranscription,
  ]);
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState(false);
  const uploadProgress =
    typeof attachment.local_upload_progress === "number"
      ? Math.max(0, Math.min(100, attachment.local_upload_progress))
      : 0;
  const uploadProgressSuffix = uploadProgress > 0 ? ` ${uploadProgress}%` : "";
  const uploadStatus =
    attachment.local_send_state === "uploading"
      ? attachment.local_upload_phase === "preparing"
        ? attachment.file_kind === "image"
          ? `${translateCurrentUiText("Đang nén ảnh")}${uploadProgressSuffix}…`
          : `${translateCurrentUiText("Đang tối ưu video")}${uploadProgressSuffix}…`
        : `${translateCurrentUiText("Đang tải lên")}${uploadProgressSuffix}…`
      : attachment.local_send_state === "uploaded"
        ? translateCurrentUiText("Đã tải lên")
        : attachment.local_send_state === "failed"
          ? translateCurrentUiText("Tải lên thất bại")
          : translateCurrentUiText("Đang chờ tải lên");
  const canRetryFailedAttachment =
    isPending && attachment.local_send_state === "failed" && Boolean(onRetryAttachment);
  const showUploadProgressBar =
    isPending && attachment.local_send_state === "uploading" && uploadProgress > 0;

  useEffect(() => {
    return () => {
      if (openImageTimerRef.current !== null) window.clearTimeout(openImageTimerRef.current);
    };
  }, []);

  const handleDetectedWebmAudioOnly = useCallback(() => {
    setDetectedAudioOnlyId(attachment.id);
  }, [attachment.id]);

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

  const isAudioPlayingGlobalMatch =
    globalMedia.activeAudio?.attachmentId === attachment.id;
  const effectiveAudioPlaying = isAudioPlayingGlobalMatch
    ? globalMedia.isAudioPlaying
    : isAudioPlaying;
  const effectiveAudioCurrentTime =
    isAudioPlayingGlobalMatch && !isScrubbingAudio
      ? globalMedia.audioCurrentTime
      : audioCurrentTime;
  const effectiveAudioDuration =
    isAudioPlayingGlobalMatch && globalMedia.audioDuration > 0
      ? globalMedia.audioDuration
      : audioDuration;
  const effectiveAudioPlaybackError = isAudioPlayingGlobalMatch
    ? globalMedia.audioError
    : audioPlaybackError;

  async function downloadAttachment() {
    if (attachment.local_file) {
      await downloadChatAttachment(attachment);
      return;
    }
    setIsDownloading(true);
    setDownloadError(false);
    try {
      const ok = await downloadChatAttachment(attachment);
      if (!ok) setDownloadError(true);
    } finally {
      setIsDownloading(false);
    }
  }

  if (isRecalled) {
    const recalledLabel = translateCurrentUiText(
      attachment.file_kind === "image"
        ? "Ảnh đã được thu hồi"
        : isActuallyVideo
          ? "Video đã được thu hồi"
          : isAudio
            ? "Tin nhắn thoại đã được thu hồi"
            : "Tệp đã được thu hồi",
    );
    if (compact && !isAudio && !isActuallyVideo) {
      return (
        <div className="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-xs italic text-[var(--text-secondary)]">
          <span className="truncate">{recalledLabel}</span>
        </div>
      );
    }
    return (
      <div
        className={`grid place-items-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3.5 py-2.5 text-xs italic text-[var(--text-secondary)] ${
          imageFrame ? "h-full w-full" : "w-fit max-w-[min(18rem,68vw)]"
        }`}
      >
        {recalledLabel}
      </div>
    );
  }

  if (compact && !isAudio && !isActuallyVideo) {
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
      <div className="flex min-w-0 max-w-full items-center gap-2 overflow-hidden rounded-lg px-1.5 py-1" ref={previewRef}>
        {attachment.file_kind === "image" || isActuallyVideo ? (
          <button
            aria-label={isActuallyVideo ? `Mở video ${attachment.file_name}` : `Mở ảnh ${attachment.file_name}`}
            className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-md bg-[var(--surface-input)] hover:ring-1 hover:ring-[var(--border-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            onClick={() => onOpenImage(attachment)}
            type="button"
          >
            {preview}
          </button>
        ) : (
          <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-md bg-[var(--surface-elevated)]">{preview}</span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs text-[var(--foreground)]" title={attachment.relative_path ?? attachment.file_name}>{attachment.relative_path ?? attachment.file_name}</span>
          <span
            className={`block truncate text-[10px] ${attachment.local_send_state === "failed" ? "text-[var(--status-error)]" : "text-[var(--text-secondary)]"}`}
            title={attachment.local_error}
          >
            {isPending ? uploadStatus : formatFileSize(attachment.file_size)}
          </span>
          {showUploadProgressBar ? (
            <span aria-hidden="true" className="mt-1 block h-1 overflow-hidden rounded-full bg-[var(--surface-input)]">
              <span className="block h-full rounded-full bg-[var(--accent)] transition-[width]" style={{ width: `${uploadProgress}%` }} />
            </span>
          ) : null}
        </span>
        {canRetryFailedAttachment ? (
          <button
            aria-label={`Thử lại tải ${attachment.file_name}`}
            className="shrink-0 rounded-full bg-[var(--surface-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            onClick={() => onRetryAttachment?.(attachment)}
            type="button"
          >
            Thử lại
          </button>
        ) : (
          <button aria-label={`Tải xuống ${attachment.file_name}`} className="grid size-8 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] disabled:opacity-40" disabled={isDownloading || isPending || !attachment.storage_path} onClick={() => void downloadAttachment()} type="button">
            {isDownloading ? "…" : <Icon className="size-4" name="download" />}
          </button>
        )}
      </div>
    );
  }

  if (attachment.file_kind === "image") {
    return (
      <div className={`${hideImageFileName ? imageFrame ? "relative h-full w-full" : "relative w-fit max-w-full" : "max-w-full w-[min(18rem,100%)]"} overflow-hidden rounded-xl bg-[var(--surface-elevated)]`} ref={previewRef}>
        <div className="relative">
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
                ? translateCurrentUiText("Tải ảnh lên thất bại")
                : loadError
                  ? translateCurrentUiText("Không tải được ảnh")
                  : isLoading || isPreviewVisible
                    ? isPending ? translateCurrentUiText("Đang tải ảnh lên…") : translateCurrentUiText("Đang tải ảnh…")
                    : translateCurrentUiText("Ảnh sẽ tải khi hiển thị")}
            </div>
          )}
          {canRetryFailedAttachment ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-black/65 p-2 text-center">
              <span className="text-xs font-medium text-white" title={attachment.local_error}><LocalizedText text={"Tải lên thất bại"} /></span>
              <button
                aria-label={`${translateCurrentUiText("Thử lại")} ${attachment.file_name}`}
                className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-neutral-900 shadow hover:bg-neutral-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                onClick={() => onRetryAttachment?.(attachment)}
                type="button"
              >
                {translateCurrentUiText("Thử lại")}
              </button>
            </div>
          ) : null}
          {showUploadProgressBar ? (
            <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-1 bg-black/40">
              <div className="h-full bg-white/90 transition-[width]" style={{ width: `${uploadProgress}%` }} />
            </div>
          ) : null}
        </div>
        <div className={`flex items-center justify-between gap-3 text-xs ${hideImageFileName ? "absolute bottom-1 right-1 rounded-full bg-black/65 p-0.5 text-white/90" : "px-2.5 py-1.5 text-[var(--text-secondary)]"}`}>
          {!hideImageFileName ? <span className="min-w-0 truncate">{attachment.file_name}</span> : null}
          <span className="flex shrink-0 items-center gap-2">
            {downloadError ? <span className="text-[var(--status-error)]" role="alert">{translateCurrentUiText("Lỗi tải")}</span> : null}
            {isPending ? (
              <span className={attachment.local_send_state === "failed" ? "text-[var(--status-error)]" : undefined} title={attachment.local_error}>
                {uploadStatus}
              </span>
            ) : null}
            {!hideImageFileName && canRetryFailedAttachment ? (
              <button
                aria-label={`${translateCurrentUiText("Thử lại")} ${attachment.file_name}`}
                className="rounded-full bg-[var(--surface-elevated)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={() => onRetryAttachment?.(attachment)}
                type="button"
              >
                {translateCurrentUiText("Thử lại")}
              </button>
            ) : null}
            <button
              aria-label={`Tải xuống ${attachment.file_name}`}
              className={`grid size-8 place-items-center rounded-full transition-colors focus-visible:outline-none disabled:opacity-50 ${
                hideImageFileName
                  ? "text-white/90 hover:bg-white/15 hover:text-white focus-visible:ring-2 focus-visible:ring-white"
                  : "text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              }`}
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
      <div className="w-[min(20rem,100%)] min-w-0 max-w-full overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] shadow-sm" ref={previewRef}>
        {url ? (
          <VideoAttachmentPlayer
            compact={compact}
            fileName={attachment.file_name}
            key={url}
            onDownload={() => void downloadAttachment()}
            onOpenModal={() => onOpenImage(attachment)}
            onWebmAudioOnly={handleDetectedWebmAudioOnly}
            url={url}
          />
        ) : (
          <div className="grid h-32 place-items-center text-xs text-[var(--text-secondary)]" role="status">
            {attachment.local_send_state === "failed"
              ? translateCurrentUiText("Tải video lên thất bại")
              : loadError
                ? translateCurrentUiText("Không tải được video")
                : isLoading || isPreviewVisible
                  ? isPending ? translateCurrentUiText("Đang tải video lên…") : translateCurrentUiText("Đang tải video…")
                  : translateCurrentUiText("Video sẽ tải khi hiển thị")}
          </div>
        )}
        {showUploadProgressBar ? (
          <div aria-hidden="true" className="h-1 bg-[var(--surface-input)]">
            <div className="h-full bg-[var(--accent)] transition-[width]" style={{ width: `${uploadProgress}%` }} />
          </div>
        ) : null}
        <div className="flex min-w-0 items-center justify-between gap-2 px-2.5 py-1.5 text-xs text-[var(--text-secondary)]">
          <span className="min-w-0 flex-1 truncate text-[var(--foreground)]" title={attachment.file_name}>{attachment.file_name}</span>
          <span className="flex shrink-0 items-center gap-1.5">
            <span
              className={`mr-0.5 ${attachment.local_send_state === "failed" ? "text-[var(--status-error)]" : ""}`}
              title={attachment.local_error}
            >
              {isPending ? uploadStatus : formatFileSize(attachment.file_size)}
            </span>
            {canRetryFailedAttachment ? (
              <button
                aria-label={translateCurrentUiText(`Thử lại tải ${attachment.file_name}`)}
                className="rounded-md bg-[var(--surface-elevated)] px-2 py-0.5 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={() => onRetryAttachment?.(attachment)}
                type="button"
              >
                <LocalizedText text={"Thử lại"} />
              </button>
            ) : null}
            {downloadError ? <span className="text-[var(--status-error)]" role="alert"><LocalizedText text={"Lỗi tải"} /></span> : null}
            <button
              aria-label={translateCurrentUiText(`Tải xuống ${attachment.file_name}`)}
              className="grid size-8 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50"
              disabled={isDownloading || isPending || !attachment.storage_path}
              onClick={() => void downloadAttachment()}
              type="button"
            >
              {isDownloading ? "…" : <Icon className="size-4" name="download" />}
            </button>
            {mobileActionTrigger}
          </span>
        </div>
      </div>
    );
  }

  if (isAudio) {
    const resolvedTotalDuration = effectiveAudioDuration > 0 ? effectiveAudioDuration : 0;
    const progress = resolvedTotalDuration > 0
      ? Math.max(0, Math.min(1, effectiveAudioCurrentTime / resolvedTotalDuration))
      : 0;
    const activeBarIndex =
      resolvedTotalDuration > 0 &&
      (effectiveAudioCurrentTime > 0 || effectiveAudioPlaying || isScrubbingAudio)
        ? Math.min(voiceWaveformBars.length - 1, Math.floor(progress * voiceWaveformBars.length))
        : -1;

    const getSeekTimeFromClientX = (clientX: number): number | null => {
      const audio = audioRef.current;
      const track = voiceTrackRef.current;
      const total = effectiveAudioDuration > 0 ? effectiveAudioDuration : (Number.isFinite(audio?.duration) ? (audio?.duration ?? 0) : 0);
      if (!track || total <= 0) return null;
      const rect = track.getBoundingClientRect();
      if (rect.width <= 0) return null;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      return ratio * total;
    };

    const applyAudioSeek = (targetTime: number) => {
      setAudioCurrentTime(targetTime);
      if (isAudioPlayingGlobalMatch) {
        globalMedia.seekVoice(targetTime);
        return;
      }
      const audio = audioRef.current;
      if (!audio) return;
      try {
        audio.currentTime = targetTime;
      } catch {
        // Ignore seek error if duration not yet resolved
      }
    };

    return (
      <div
        className={`flex flex-col gap-1.5 ${fillWidth || compact ? "w-full" : "w-fit"} max-w-full ${isOwnMessage ? "items-end" : "items-start"}`}
        ref={previewRef}
      >
        <div
          aria-label={`Tin nhắn thoại: ${attachment.file_name}`}
          className={`group/voice relative flex ${fillWidth || compact ? "w-full" : "w-fit"} min-w-0 max-w-full overflow-hidden items-center ${compact ? "gap-1.5 py-1 pl-2 pr-2.5" : "gap-2 sm:gap-2.5 py-1.5 pl-2.5 pr-3.5"} rounded-full bg-[var(--voice-message)] text-[var(--bubble-sent-text)] shadow-sm ring-1 ring-black/10 select-none transition-colors`}
        >
        {resolvedAudioSrc ? (
          <>
            <audio
              aria-label={`Phát tin nhắn thoại ${attachment.file_name}`}
              onLoadStart={() => {
                const storedDuration = attachment.duration_seconds ?? 0;
                isResolvingInfinitySeekRef.current = false;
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
                const audio = event.currentTarget;
                const duration = audio.duration;
                if (Number.isFinite(duration) && duration > 0) {
                  setAudioMetadata({ sourceKey: audioMetadataSourceKey, duration, isReady: true });
                  return;
                }
                if (
                  (attachment.duration_seconds ?? 0) <= 0 &&
                  audio.readyState >= 1 &&
                  resolvingDurationSourceRef.current !== audioMetadataSourceKey
                ) {
                  resolvingDurationSourceRef.current = audioMetadataSourceKey;
                  isResolvingInfinitySeekRef.current = true;
                  try {
                    audio.currentTime = 1e101;
                  } catch {
                    isResolvingInfinitySeekRef.current = false;
                  }
                }
              }}
              onDurationChange={(event) => {
                const audio = event.currentTarget ?? audioRef.current;
                const duration = audio?.duration ?? 0;
                if (Number.isFinite(duration) && duration > 0) {
                  isResolvingInfinitySeekRef.current = false;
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
              onError={(event) => {
                isResolvingInfinitySeekRef.current = false;
                const audioEl = event.currentTarget;
                const mediaError = audioEl.error;
                if (process.env.NODE_ENV === "development") {
                  console.warn("[voice] audio playback error", {
                    code: mediaError?.code ?? null,
                    message: mediaError?.message ?? null,
                    mimeType: attachment.mime_type,
                    fileName: attachment.file_name,
                  });
                }

                if (audioFallbackStageRef.current.sourceKey !== audioMetadataSourceKey) {
                  audioFallbackStageRef.current = {
                    sourceKey: audioMetadataSourceKey,
                    blobTried: false,
                    wavTried: false,
                  };
                }

                const stageState = audioFallbackStageRef.current;
                if (url && !stageState.blobTried) {
                  stageState.blobTried = true;
                  const normalizedMime = (attachment.mime_type || "audio/webm").split(";")[0].trim();
                  void fetch(url)
                    .then((response) => {
                      if (!response.ok) throw new Error(`HTTP ${response.status}`);
                      return response.arrayBuffer();
                    })
                    .then((buffer) => {
                      const detectedMime = resolveAudioMimeTypeFromData(
                        buffer,
                        attachment.file_name,
                        normalizedMime,
                      );
                      const typedBlob = new Blob([buffer], { type: detectedMime });
                      const blobUrl = URL.createObjectURL(typedBlob);
                      audioFallbackObjectUrlsRef.current.push(blobUrl);
                      setAudioPlaybackError(false);
                      setAudioFallback({ sourceKey: audioMetadataSourceKey, url: blobUrl, stage: "blob" });
                    })
                    .catch(() => {
                      setAudioPlaybackError(true);
                      setIsAudioPlaying(false);
                    });
                  return;
                }

                if (url && !stageState.wavTried) {
                  stageState.wavTried = true;
                  void fetch(url)
                    .then((response) => {
                      if (!response.ok) throw new Error(`HTTP ${response.status}`);
                      return response.arrayBuffer();
                    })
                    .then((buffer) => {
                      const AudioCtx =
                        window.AudioContext ||
                        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
                      if (!AudioCtx) throw new Error("No AudioContext");
                      const ctx = new AudioCtx();
                      return ctx.decodeAudioData(buffer).finally(() => void ctx.close().catch(() => {}));
                    })
                    .then((decoded) => {
                      const wavBlob = encodeAudioBufferToWavBlob(decoded);
                      const wavUrl = URL.createObjectURL(wavBlob);
                      audioFallbackObjectUrlsRef.current.push(wavUrl);
                      if (Number.isFinite(decoded.duration) && decoded.duration > 0) {
                        setAudioMetadata({
                          sourceKey: audioMetadataSourceKey,
                          duration: decoded.duration,
                          isReady: true,
                        });
                      }
                      setAudioPlaybackError(false);
                      setAudioFallback({ sourceKey: audioMetadataSourceKey, url: wavUrl, stage: "wav" });
                    })
                    .catch(() => {
                      setAudioPlaybackError(true);
                      setIsAudioPlaying(false);
                    });
                  return;
                }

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
                const audio = audioRef.current ?? event.currentTarget;
                if (isResolvingInfinitySeekRef.current && audio) {
                  const resolved = audio.duration;
                  isResolvingInfinitySeekRef.current = false;
                  try {
                    audio.currentTime = 0;
                  } catch {
                    // Ignore reset seek error
                  }
                  if (Number.isFinite(resolved) && resolved > 0) {
                    setAudioMetadata({ sourceKey: audioMetadataSourceKey, duration: resolved, isReady: true });
                  } else if (url) {
                    void fetch(url)
                      .then((response) => response.arrayBuffer())
                      .then((buffer) => {
                        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
                        if (!AudioCtx) return null;
                        const ctx = new AudioCtx();
                        return ctx.decodeAudioData(buffer).finally(() => void ctx.close().catch(() => {}));
                      })
                      .then((decoded) => {
                        if (decoded && Number.isFinite(decoded.duration) && decoded.duration > 0) {
                          setAudioMetadata({ sourceKey: audioMetadataSourceKey, duration: decoded.duration, isReady: true });
                        }
                      })
                      .catch(() => {});
                  }
                  setAudioCurrentTime(0);
                  return;
                }
                if (scrubPointerIdRef.current !== null) return;
                const currentTime = event.currentTarget?.currentTime ?? audio?.currentTime ?? 0;
                setAudioCurrentTime(currentTime);
                const duration = audio?.duration ?? 0;
                if (Number.isFinite(duration) && duration > 0) {
                  setAudioMetadata({ sourceKey: audioMetadataSourceKey, duration, isReady: true });
                }
              }}
              preload="metadata"
              ref={audioRef}
              src={resolvedAudioSrc}
            />
            <button
              aria-label={translateCurrentUiText(
                effectiveAudioPlaybackError
                  ? "Thử phát lại tin nhắn thoại"
                  : effectiveAudioPlaying
                    ? "Tạm dừng tin nhắn thoại"
                    : "Phát tin nhắn thoại",
              )}
              className="grid size-8 shrink-0 place-items-center rounded-full bg-transparent text-[var(--bubble-sent-text)] transition-colors hover:bg-black/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--bubble-sent-text)]"
              data-static-button="true"
              onClick={() => {
                if (!resolvedAudioSrc) return;
                if (isAudioPlayingGlobalMatch) {
                  globalMedia.toggleVoicePlayPause();
                  return;
                }
                const startOffset =
                  resolvedTotalDuration > 0 && audioCurrentTime < resolvedTotalDuration - 0.2
                    ? audioCurrentTime
                    : 0;
                globalMedia.playVoice(
                  {
                    attachmentId: attachment.id,
                    messageId: attachment.message_id ?? null,
                    conversationId: attachment.conversation_id,
                    senderName: senderName?.trim() || translateCurrentUiText("Tin nhắn thoại"),
                    fileName: attachment.file_name,
                    mimeType: attachment.mime_type,
                    src: resolvedAudioSrc,
                    duration: resolvedTotalDuration,
                  },
                  startOffset,
                );
              }}
              type="button"
            >
              <Icon className="size-5" name={effectiveAudioPlaying ? "pause" : "play"} />
            </button>
            <div
              ref={voiceTrackRef}
              aria-label={translateCurrentUiText("Thanh tiến trình phát âm thanh")}
              aria-valuemax={Math.round(effectiveAudioDuration || 1)}
              aria-valuemin={0}
              aria-valuenow={Math.round(effectiveAudioCurrentTime)}
              aria-valuetext={
                hasAudioMetadata || effectiveAudioDuration > 0
                  ? `${formatMediaDuration(effectiveAudioCurrentTime)} / ${formatMediaDuration(effectiveAudioDuration)}`
                  : translateCurrentUiText("Đang tải thời lượng")
              }
              className="group/wave touch-none flex h-7 min-w-0 flex-1 cursor-pointer items-center justify-between gap-[1.5px] overflow-hidden rounded-full px-1 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/85"
              onKeyDown={(event) => {
                const audio = audioRef.current;
                const total = effectiveAudioDuration > 0 ? effectiveAudioDuration : (Number.isFinite(audio?.duration) ? (audio?.duration ?? 0) : 0);
                if (total <= 0) return;
                if (event.key === "ArrowLeft") {
                  event.preventDefault();
                  applyAudioSeek(Math.max(0, effectiveAudioCurrentTime - 3));
                } else if (event.key === "ArrowRight") {
                  event.preventDefault();
                  applyAudioSeek(Math.min(total, effectiveAudioCurrentTime + 3));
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
                    className={`min-w-[1.5px] max-w-[3px] flex-1 rounded-full transition-[background-color,transform] duration-100 ${
                      isActiveHead
                        ? isScrubbingAudio
                          ? "bg-[var(--bubble-sent-text)] scale-y-125"
                          : "bg-[var(--bubble-sent-text)] scale-y-110"
                        : isPlayed
                          ? "bg-[var(--bubble-sent-text)]"
                          : "bg-[var(--bubble-sent-text)]/35 group-hover/wave:bg-[var(--bubble-sent-text)]/50"
                    }`}
                    key={index}
                    style={{ height: `${height}px` }}
                  />
                );
              })}
            </div>
            <span
              aria-label={hasAudioMetadata || effectiveAudioDuration > 0 ? undefined : "Đang tải thời lượng"}
              aria-live={effectiveAudioPlaybackError || (!hasAudioMetadata && effectiveAudioDuration <= 0) ? "polite" : "off"}
              className={`shrink-0 whitespace-nowrap pl-0.5 text-right font-sans text-xs font-semibold tabular-nums tracking-tight text-[var(--bubble-sent-text)] sm:text-[13px] ${effectiveAudioPlaybackError ? "text-red-200" : ""}`}
              role={
                effectiveAudioPlaybackError
                  ? "alert"
                  : hasAudioMetadata || effectiveAudioDuration > 0
                    ? undefined
                    : "status"
              }
            >
              {effectiveAudioPlaybackError
                ? translateCurrentUiText("Lỗi phát")
                : hasAudioMetadata || effectiveAudioDuration > 0
                  ? formatMediaDuration(
                      effectiveAudioCurrentTime > 0 || effectiveAudioPlaying || isScrubbingAudio
                        ? effectiveAudioCurrentTime
                        : effectiveAudioDuration,
                    )
                  : attachment.duration_seconds
                    ? formatMediaDuration(attachment.duration_seconds)
                    : "0:00"}
            </span>
            {effectiveAudioPlaybackError && attachment.storage_path && !isPending ? (
              <button
                aria-label={`${translateCurrentUiText("Tải xuống")} ${attachment.file_name}`}
                className="grid size-7 shrink-0 place-items-center rounded-full bg-black/15 text-[var(--bubble-sent-text)] hover:bg-black/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--bubble-sent-text)]"
                disabled={isDownloading}
                onClick={() => void downloadAttachment()}
                title={`${translateCurrentUiText("Tải xuống")} ${attachment.file_name}`}
                type="button"
              >
                {isDownloading ? "…" : <Icon className="size-3.5" name="download" />}
              </button>
            ) : null}
            {deliveryStatus ? (
              <span className="ml-0.5 flex shrink-0 items-center text-[var(--bubble-sent-text)]/95">
                {deliveryStatus}
              </span>
            ) : null}
          </>
        ) : (
          <>
            <span className="flex min-w-0 flex-1 items-center gap-2 text-xs text-[var(--bubble-sent-text)]/85" role={loadError || audioPlaybackError ? "alert" : "status"}>
              <Icon className="size-4 shrink-0" name="mic" />
              <span className="truncate">
                {attachment.local_send_state === "failed"
                  ? translateCurrentUiText("Tải tin nhắn thoại lên thất bại")
                  : loadError || audioPlaybackError
                    ? translateCurrentUiText("Không phát được tin nhắn thoại")
                    : isPending
                      ? uploadStatus
                      : isLoading
                        ? translateCurrentUiText("Đang tải tin nhắn thoại…")
                        : translateCurrentUiText("Tin nhắn thoại sẽ tải khi hiển thị")}
              </span>
            </span>
            {audioPlaybackError && attachment.storage_path && !isPending ? (
              <button
                aria-label={`${translateCurrentUiText("Tải xuống")} ${attachment.file_name}`}
                className="grid size-7 shrink-0 place-items-center rounded-full bg-black/15 text-[var(--bubble-sent-text)] hover:bg-black/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--bubble-sent-text)]"
                disabled={isDownloading}
                onClick={() => void downloadAttachment()}
                title={`${translateCurrentUiText("Tải xuống")} ${attachment.file_name}`}
                type="button"
              >
                {isDownloading ? "…" : <Icon className="size-3.5" name="download" />}
              </button>
            ) : null}
            {deliveryStatus ? (
              <span className="shrink-0 flex items-center -ml-0.5 text-[var(--bubble-sent-text)]">
                {deliveryStatus}
              </span>
            ) : null}
          </>
        )}
        </div>
        {resolvedAudioSrc && !isPending && !isRecalled && !effectiveAudioPlaybackError ? (
          <div className={`flex w-full max-w-[min(18rem,100%)] flex-col gap-1.5 ${isOwnMessage ? "items-end" : "items-start"}`}>
            <div className={`flex w-full items-center gap-1.5 ${isOwnMessage ? "justify-end" : "justify-start"}`}>
              <button
                aria-expanded={isTranscriptOpen}
                className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={() => {
                  if (isTranscriptOpen) {
                    if (isTranscribing) {
                      stopVoiceTranscription();
                    }
                    setIsTranscriptOpen(false);
                    return;
                  }
                  if (effectiveTranscriptText) {
                    setIsTranscriptOpen(true);
                    return;
                  }
                  void startVoiceTranscription(false);
                }}
                type="button"
              >
                <Icon className="size-3 shrink-0" name="transcript" />
                <span>
                  <LocalizedText
                    text={
                      isTranscribing
                        ? "Đang chuyển văn bản..."
                        : isTranscriptOpen
                          ? "Ẩn văn bản"
                          : "Xem văn bản"
                    }
                  />
                </span>
              </button>
            </div>
            {isTranscriptOpen ? (
              <div
                aria-live="polite"
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3 py-2 text-left text-xs text-[var(--foreground)] shadow-sm"
              >
                <div className="mb-1 flex items-center justify-between gap-2 text-[10px] font-medium text-[var(--text-secondary)]">
                  <span>
                    <LocalizedText text={"Chuyển thành văn bản"} />
                  </span>
                  <button
                    className="rounded px-1.5 py-0.5 text-[var(--accent)] hover:bg-[var(--surface-hover)]"
                    onClick={() => void startVoiceTranscription(true)}
                    type="button"
                  >
                    <LocalizedText text={"Thử lại"} />
                  </button>
                </div>
                {effectiveTranscriptText ? (
                  <p className="select-text whitespace-pre-wrap break-words leading-relaxed">
                    {effectiveTranscriptText}
                  </p>
                ) : isTranscribing ? (
                  <p className="text-[var(--text-secondary)]">
                    <LocalizedText text={"Đang lắng nghe âm thanh để chép văn bản…"} />
                  </p>
                ) : (
                  <p className="text-[var(--text-secondary)]">
                    {transcriptNotice ??
                      translateCurrentUiText(
                        "Không nhận diện được giọng nói rõ ràng (hãy bật loa ngoài và cho phép micro).",
                      )}
                  </p>
                )}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex w-[min(18rem,100%)] min-w-0 max-w-full overflow-hidden items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3 py-2.5 text-[var(--foreground)] shadow-sm">
      <AttachmentFileBadge
        className="size-10 rounded-lg text-[10px]"
        fileName={attachment.file_name}
        mimeType={attachment.mime_type}
      />
      <span className="min-w-0 flex-1 overflow-hidden">
        <span className="block truncate text-sm font-medium text-[var(--foreground)]" title={attachment.file_name}>{attachment.file_name}</span>
        <span
          className={`mt-0.5 block text-xs ${attachment.local_send_state === "failed" ? "text-[var(--status-error)]" : "text-[var(--text-secondary)]"}`}
          title={attachment.local_error}
        >
          {isPending ? uploadStatus : formatFileSize(attachment.file_size)}
        </span>
        {showUploadProgressBar ? (
          <span aria-hidden="true" className="mt-1.5 block h-1 overflow-hidden rounded-full bg-[var(--surface-input)]">
            <span className="block h-full rounded-full bg-[var(--accent)] transition-[width]" style={{ width: `${uploadProgress}%` }} />
          </span>
        ) : null}
        {downloadError ? (
          <span className="mt-0.5 block text-[10px] text-[var(--status-error)]" role="alert"><LocalizedText text={"Không tải được tệp."} /></span>
        ) : null}
      </span>
      <span className="flex shrink-0 items-center gap-1">
        {canRetryFailedAttachment ? (
          <button
            aria-label={`${translateCurrentUiText("Thử lại")} ${attachment.file_name}`}
            className="rounded-lg bg-[var(--surface-elevated)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            onClick={() => onRetryAttachment?.(attachment)}
            type="button"
          >
            {translateCurrentUiText("Thử lại")}
          </button>
        ) : (
          <button
            aria-label={`${translateCurrentUiText("Tải xuống")} ${attachment.file_name}`}
            className="grid size-9 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
            disabled={isDownloading || isPending || !attachment.storage_path}
            onClick={() => void downloadAttachment()}
            type="button"
          >
            {isDownloading ? "…" : <Icon className="size-4" name="download" />}
          </button>
        )}
        {mobileActionTrigger}
      </span>
    </div>
  );
}

export function ImageGrid({
  attachments,
  isPending,
  onOpenImage,
  onDoubleClickImage,
  onRetryAttachment,
}: {
  attachments: ChatAttachment[];
  isPending: boolean;
  onOpenImage: (attachment: ChatAttachment) => void;
  onDoubleClickImage?: () => void;
  onRetryAttachment?: (attachment: ChatAttachment) => void;
}) {
  const shown = attachments.slice(0, 4);
  const columns = shown.length === 1 ? "grid-cols-1" : "grid-cols-2";
  const albumLayout = shown.length === 1
    ? "w-fit max-w-[min(20rem,100%)]"
    : shown.length === 2
      ? "aspect-[2/1]"
      : "aspect-[4/3] grid-rows-2";
  const overflowTarget = attachments.slice(3).find((item) => !item.recalled_at) ?? null;
  const remainingActiveCount = attachments.slice(4).filter((item) => !item.recalled_at).length;
  return (
    <div aria-label={`${attachments.length} ảnh`} className={`grid ${columns} ${albumLayout} ${shown.length > 1 ? "w-full" : ""} max-w-full gap-1.5 overflow-hidden rounded-xl`}>
      {shown.map((attachment, index) => (
        <div className={`relative min-h-0 min-w-0 overflow-hidden rounded-lg bg-[var(--surface-elevated)] ${shown.length === 3 && index === 0 ? "row-span-2" : ""}`} key={attachment.id}>
          <ChatAttachmentView attachment={attachment} hideImageFileName imageFit="contain" imageFrame={shown.length > 1} isPending={isPending} onOpenImage={onOpenImage} onDoubleClickImage={onDoubleClickImage} onRetryAttachment={onRetryAttachment} />
          {index === 3 && remainingActiveCount > 0 && overflowTarget ? (
            <button aria-label={`Mở ảnh, còn ${remainingActiveCount} ảnh khác`} className="absolute inset-0 grid place-items-center bg-black/60 text-xl font-semibold text-white" onClick={() => onOpenImage(overflowTarget)} type="button">+{remainingActiveCount}</button>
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
  onRetryAttachment,
}: {
  attachments: ChatAttachment[];
  sendState?: "sending" | "failed";
  onOpenImage: (attachment: ChatAttachment) => void;
  onDoubleClickImage?: () => void;
  onDoubleClickFolder?: () => void;
  onRetryAttachment?: (attachment: ChatAttachment) => void;
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  useAppSettings();
  const [isDownloadingZip, setIsDownloadingZip] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const folderClickTimerRef = useRef<number | null>(null);
  const folderName = attachments[0]?.folder_name ?? "Thư mục";
  const isPending = Boolean(sendState);
  const uploadedCount = attachments.filter(
    (attachment) => attachment.local_send_state === "uploaded",
  ).length;
  const failedCount = attachments.filter(
    (attachment) => attachment.local_send_state === "failed",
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
    <section className="w-[min(24rem,100%)] min-w-0 max-w-full overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--foreground)] shadow-sm" aria-label={`Thư mục ${folderName}`}>
      <button
        aria-expanded={isExpanded}
        onDoubleClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (folderClickTimerRef.current !== null) window.clearTimeout(folderClickTimerRef.current);
          folderClickTimerRef.current = null;
          onDoubleClickFolder?.();
        }}
        className="flex w-full items-center gap-3 p-3 text-left transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        onClick={() => {
          if (folderClickTimerRef.current !== null) window.clearTimeout(folderClickTimerRef.current);
          folderClickTimerRef.current = window.setTimeout(() => {
            setIsExpanded((expanded) => !expanded);
            folderClickTimerRef.current = null;
          }, 220);
        }}
        type="button"
      >
        <span aria-hidden="true" className="attachment-folder-badge grid size-11 shrink-0 place-items-center rounded-xl ring-1 ring-[var(--border-subtle)]">
          <Icon className="size-5" name="folder" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-[var(--foreground)]">{folderName}</span>
          <span className="block text-xs text-[var(--text-secondary)]">
            {attachments.length} tệp · {formatFileSize(totalSize)}
          </span>
        </span>
        <span className="rounded-md bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)]">{translateCurrentUiText(isExpanded ? "Thu gọn" : "Xem tệp")}</span>
      </button>
      {!isExpanded ? (
        <div className="space-y-1 border-t border-[var(--border-subtle)] px-3 py-2" aria-label={translateCurrentUiText("Một số tệp trong thư mục")}>
          {attachments.slice(0, 3).map((attachment) => (
            <div className="flex min-w-0 items-center gap-2 rounded-md px-1 py-1" key={attachment.id}>
              <AttachmentFileBadge
                className="size-7 rounded-md text-[8px]"
                fileName={attachment.file_name}
                mimeType={attachment.mime_type}
              />
              <span className="min-w-0 flex-1 truncate text-xs text-[var(--foreground)]" title={attachment.relative_path ?? attachment.file_name}>
                {attachment.relative_path ?? attachment.file_name}
              </span>
              <span className="shrink-0 text-[10px] tabular-nums text-[var(--text-secondary)]">{formatFileSize(attachment.file_size)}</span>
            </div>
          ))}
          {attachments.length > 3 ? <p className="px-1 pt-0.5 text-[10px] text-[var(--text-secondary)]"><LocalizedText text={"Và "} />{attachments.length - 3} <LocalizedText text={"tệp khác"} /></p> : null}
        </div>
      ) : null}
      {sendState === "sending" ? (
        <div className="px-3 pb-2" aria-live="polite" role="status">
          <div className="mb-1 flex justify-between text-[10px] text-[var(--text-secondary)]">
            <span><LocalizedText text={"Đã tải "} />{uploadedCount}/{attachments.length} tệp</span>
            <span>{Math.floor((uploadedCount / Math.max(attachments.length, 1)) * 100)}%</span>
          </div>
          <div className="h-1 overflow-hidden rounded-full bg-[var(--surface-input)]">
            <div
              className="h-full rounded-full bg-[var(--accent)] transition-[width]"
              style={{ width: `${(uploadedCount / Math.max(attachments.length, 1)) * 100}%` }}
            />
          </div>
        </div>
      ) : null}
      <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] px-3 py-2">
        <span className="min-w-0 truncate text-[10px] text-[var(--text-secondary)]">
          {sendState === "sending"
            ? `${translateCurrentUiText("Đang gửi")} ${uploadedCount}/${attachments.length} ${translateCurrentUiText("tệp")}`
            : sendState === "failed"
              ? failedCount > 0
                ? `${translateCurrentUiText("Gửi thất bại")} · ${failedCount} ${translateCurrentUiText("tệp lỗi")}`
                : `${translateCurrentUiText("Gửi thất bại")} · ${uploadedCount}/${attachments.length} ${translateCurrentUiText("tệp")}`
              : translateCurrentUiText("Thư mục đã gửi")}
        </span>
        <button
          className="shrink-0 rounded-md px-2 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-elevated)] disabled:opacity-50"
          disabled={isPending || isDownloadingZip}
          onClick={() => void downloadZip()}
          type="button"
        >
          {isDownloadingZip ? translateCurrentUiText("Đang nén…") : translateCurrentUiText("Tải ZIP")}
        </button>
      </div>
      {downloadError ? <p className="px-3 pb-2 text-xs text-[var(--status-error)]" role="alert"><LocalizedText text={downloadError ?? ""} /></p> : null}
      {isExpanded ? (
        <div className="max-h-72 space-y-2 overflow-y-auto border-t border-[var(--border-subtle)] p-2" role="list" aria-label={`Tệp trong ${folderName}`}>
          {attachments.map((attachment) => (
            <div className="rounded-lg bg-[var(--surface-elevated)]/65 p-1" key={attachment.id} role="listitem">
              <p className="truncate px-2 py-1 text-[10px] text-[var(--text-secondary)]" title={attachment.relative_path ?? attachment.file_name}>
                {attachment.relative_path ?? attachment.file_name}
              </p>
              <ChatAttachmentView
                attachment={attachment}
                compact
                isPending={isPending}
                onOpenImage={onOpenImage}
                onDoubleClickImage={onDoubleClickImage}
                onRetryAttachment={onRetryAttachment}
              />
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

const LIGHTBOX_EDITOR_COLORS = [
  "#ff3b30",
  "#ff9f0a",
  "#ffd60a",
  "#30d158",
  "#0a84ff",
  "#bf5af2",
  "#ffffff",
  "#111111",
];
const MAX_EDITOR_HISTORY_STEPS = 25;

export function SelectedVideoAttachment({
  attachment,
  statusLabel,
  onOpenPreview,
  onRemove,
  onRetry,
}: {
  attachment: ChatAttachment;
  statusLabel: string;
  onOpenPreview?: (attachment: ChatAttachment) => void;
  onRemove: () => void;
  onRetry?: () => void;
}) {
  const { url, isLoading, loadError } = useAttachmentUrl(
    attachment,
    Boolean(attachment.local_file) && !attachment.recalled_at,
  );
  const progress =
    typeof attachment.local_upload_progress === "number"
      ? Math.max(0, Math.min(100, attachment.local_upload_progress))
      : 0;

  return (
    <div
      className="group relative flex w-[min(16rem,72vw)] shrink-0 flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]"
      role="listitem"
    >
      <div className="relative overflow-hidden bg-black">
        {url ? (
          <VideoAttachmentPlayer
            compact
            fileName={attachment.file_name}
            key={url}
            onOpenModal={onOpenPreview ? () => onOpenPreview(attachment) : undefined}
            url={url}
          />
        ) : (
          <div className="grid h-28 place-items-center text-xs text-[var(--text-secondary)]" role="status">
            {loadError ? translateCurrentUiText("Không đọc được video") : isLoading ? translateCurrentUiText("Đang tải video…") : translateCurrentUiText("Video đã chọn")}
          </div>
        )}
        <div className="absolute right-1.5 top-1.5 z-10 flex items-center gap-1">
          {onOpenPreview && url ? (
            <button
              aria-label={`${translateCurrentUiText("Mở rộng")} ${attachment.file_name}`}
              className="grid size-7 place-items-center rounded-full bg-black/75 text-white transition-colors hover:bg-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              data-static-button="true"
              onClick={() => onOpenPreview(attachment)}
              title={translateCurrentUiText("Xem chi tiết video")}
              type="button"
            >
              <Icon className="size-3.5" name="maximize" />
            </button>
          ) : null}
          <button
            aria-label={`${translateCurrentUiText("Bỏ")} ${attachment.file_name}`}
            className="grid size-7 place-items-center rounded-full bg-black/75 text-sm text-white transition-colors hover:bg-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            data-static-button="true"
            onClick={onRemove}
            title={translateCurrentUiText("Bỏ video")}
            type="button"
          >
            <LocalizedText text={"×"} /></button>
        </div>
        {attachment.local_send_state === "uploading" && progress > 0 ? (
          <div aria-hidden="true" className="h-1 bg-black/45">
            <div className="h-full bg-white/90 transition-[width]" style={{ width: `${progress}%` }} />
          </div>
        ) : null}
      </div>
      <div className="px-2.5 py-1.5">
        <p className="truncate text-xs font-medium text-[var(--foreground)]" title={attachment.file_name}>
          {attachment.file_name}
        </p>
        <div className="mt-0.5 flex items-center justify-between gap-2">
          <p
            className={`min-w-0 truncate text-[10px] ${attachment.local_send_state === "failed" ? "text-[var(--status-error)]" : "text-[var(--text-secondary)]"}`}
            title={attachment.local_error}
          >
            {statusLabel}
          </p>
          {attachment.local_send_state === "failed" && onRetry ? (
            <button
              aria-label={`Thử lại tải ${attachment.file_name}`}
              className="shrink-0 rounded-md bg-[var(--surface-elevated)] px-2 py-0.5 text-[10px] font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={onRetry}
              type="button"
            >
              Thử lại
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function AttachmentLightbox({
  attachment,
  attachments = [attachment],
  onClose,
  onForward,
  onSendEditedImage,
  canRecall,
  onRecall,
  onHideForMe,
}: {
  attachment: ChatAttachment;
  attachments?: ChatAttachment[];
  onClose: () => void;
  onForward?: (attachment: ChatAttachment) => void;
  onSendEditedImage?: (file: File) => string | null;
  canRecall?: (attachment: ChatAttachment) => boolean;
  onRecall?: (attachment: ChatAttachment) => Promise<void>;
  onHideForMe?: (attachment: ChatAttachment) => Promise<void>;
}) {
  const { isClosing, closeWithAnimation } = useAnimatedClose(onClose);
  useAppSettings();
  const gallery = useMemo(
    () =>
      attachments.filter(
        (item) => (item.file_kind === "image" || isVideoAttachment(item)) && !item.recalled_at,
      ),
    [attachments],
  );
  const [index, setIndex] = useState(
    Math.max(0, gallery.findIndex((item) => item.id === attachment.id)),
  );
  const resolvedIndex = gallery.length === 0 ? 0 : Math.min(index, gallery.length - 1);
  const current = gallery[resolvedIndex] ?? attachment;
  const isCurrentVideo = isVideoAttachment(current);
  const { url, loadError, isLoading } = useAttachmentUrl(current, true);
  const imageRef = useRef<HTMLImageElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textInputRef = useRef<HTMLInputElement>(null);
  const setCanvasElement = useCallback((canvas: HTMLCanvasElement | null) => {
    canvasRef.current = canvas;
    const image = imageRef.current;
    if (!canvas || !image?.naturalWidth) return;
    if (canvas.width !== image.naturalWidth || canvas.height !== image.naturalHeight) {
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
    }
  }, []);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [isFlippedH, setIsFlippedH] = useState(false);
  const [color, setColor] = useState("#ff3b30");
  const [brushSize, setBrushSize] = useState(6);
  const [tool, setTool] = useState<"draw" | "rect" | "text" | "erase" | "pan">("draw");
  const [isEditing, setIsEditing] = useState(false);
  const [isDrawing, setIsDrawing] = useState(false);
  const [isSendingEditedImage, setIsSendingEditedImage] = useState(false);
  const [isDownloadingEditedImage, setIsDownloadingEditedImage] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [undoStack, setUndoStack] = useState<ImageData[]>([]);
  const [redoStack, setRedoStack] = useState<ImageData[]>([]);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [textDraft, setTextDraft] = useState<{ x: number; y: number; value: string } | null>(null);
  const [pendingConfirmAction, setPendingConfirmAction] = useState<"recall" | "hide" | null>(null);
  const [isBusyAttachmentAction, setIsBusyAttachmentAction] = useState(false);
  const pointerRef = useRef<{ x: number; y: number } | null>(null);
  const lastDrawPointRef = useRef<{ x: number; y: number } | null>(null);
  const rectStartRef = useRef<{ x: number; y: number } | null>(null);
  const rectSnapshotRef = useRef<ImageData | null>(null);
  const textSnapshotRef = useRef<ImageData | null>(null);

  const resetTransformsAndHistory = useCallback(() => {
    setZoom(1);
    setRotation(0);
    setIsFlippedH(false);
    setPan({ x: 0, y: 0 });
    setUndoStack([]);
    setRedoStack([]);
    setTextDraft(null);
    rectStartRef.current = null;
    rectSnapshotRef.current = null;
    textSnapshotRef.current = null;
    lastDrawPointRef.current = null;
  }, []);

  const moveGallery = useCallback((delta: number) => {
    if (gallery.length < 2) return;
    setIndex((currentIndex) => (currentIndex + delta + gallery.length) % gallery.length);
    setIsEditing(false);
    setPendingConfirmAction(null);
    setEditError(null);
    resetTransformsAndHistory();
  }, [gallery.length, resetTransformsAndHistory]);

  const pushUndoSnapshot = useCallback((snapshot: ImageData) => {
    setUndoStack((currentStack) => [
      ...currentStack.slice(-(MAX_EDITOR_HISTORY_STEPS - 1)),
      snapshot,
    ]);
    setRedoStack([]);
  }, []);

  const saveCanvasState = useCallback(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    pushUndoSnapshot(context.getImageData(0, 0, canvas.width, canvas.height));
  }, [pushUndoSnapshot]);

  const undo = useCallback(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context || undoStack.length === 0) return;
    setRedoStack((stack) => [
      ...stack.slice(-(MAX_EDITOR_HISTORY_STEPS - 1)),
      context.getImageData(0, 0, canvas.width, canvas.height),
    ]);
    const previous = undoStack.at(-1)!;
    context.putImageData(previous, 0, 0);
    setUndoStack((stack) => stack.slice(0, -1));
  }, [undoStack]);

  const redo = useCallback(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context || redoStack.length === 0) return;
    setUndoStack((stack) => [
      ...stack.slice(-(MAX_EDITOR_HISTORY_STEPS - 1)),
      context.getImageData(0, 0, canvas.width, canvas.height),
    ]);
    context.putImageData(redoStack.at(-1)!, 0, 0);
    setRedoStack((stack) => stack.slice(0, -1));
  }, [redoStack]);

  const drawTextOnContext = useCallback((
    context: CanvasRenderingContext2D,
    canvas: HTMLCanvasElement,
    x: number,
    y: number,
    rawText: string,
    strokeColor: string,
    sizePx: number,
  ) => {
    const displayW = Math.max(1, canvas.offsetWidth);
    const scale = canvas.width / displayW;
    const fontSize = Math.max(20, Math.round((sizePx * 2.4 + 16) * scale));
    const lineHeight = Math.round(fontSize * 1.24);
    const lines = rawText.split("\n");
    const totalHeight = lines.length * lineHeight;
    const startY = y - totalHeight / 2 + lineHeight / 2;

    context.save();
    context.globalCompositeOperation = "source-over";
    context.font = `700 ${fontSize}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.lineJoin = "round";
    context.lineWidth = Math.max(3, Math.round(fontSize * 0.14));
    const isVeryDark = strokeColor.toLowerCase() === "#111111" || strokeColor.toLowerCase() === "#000000";
    context.strokeStyle = isVeryDark ? "rgba(255, 255, 255, 0.9)" : "rgba(0, 0, 0, 0.72)";
    context.fillStyle = strokeColor;

    lines.forEach((line, lineIndex) => {
      const lineY = startY + lineIndex * lineHeight;
      context.strokeText(line, x, lineY);
      context.fillText(line, x, lineY);
    });
    context.restore();
  }, []);

  const previewLiveText = useCallback((
    draft: { x: number; y: number; value: string } | null,
    strokeColor: string,
    sizePx: number,
  ) => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    const snapshot = textSnapshotRef.current;
    if (!canvas || !context || !snapshot || !draft) return;
    context.putImageData(snapshot, 0, 0);
    if (draft.value.trim()) {
      drawTextOnContext(context, canvas, draft.x, draft.y, draft.value, strokeColor, sizePx);
    } else {
      const markerRadius = Math.max(8, Math.round((canvas.width / Math.max(1, canvas.offsetWidth)) * 8));
      context.save();
      context.strokeStyle = strokeColor;
      context.lineWidth = Math.max(2, markerRadius * 0.3);
      context.beginPath();
      context.arc(draft.x, draft.y, markerRadius, 0, Math.PI * 2);
      context.stroke();
      context.restore();
    }
  }, [drawTextOnContext]);

  const cancelTextDraft = useCallback(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (canvas && context && textSnapshotRef.current) {
      context.putImageData(textSnapshotRef.current, 0, 0);
    }
    textSnapshotRef.current = null;
    setTextDraft(null);
  }, []);

  const commitTextDraft = useCallback(() => {
    if (!textDraft) return;
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    const snapshot = textSnapshotRef.current;
    if (canvas && context && snapshot) {
      context.putImageData(snapshot, 0, 0);
      if (textDraft.value.trim()) {
        drawTextOnContext(context, canvas, textDraft.x, textDraft.y, textDraft.value, color, brushSize);
        pushUndoSnapshot(snapshot);
      }
    }
    textSnapshotRef.current = null;
    setTextDraft(null);
  }, [brushSize, color, drawTextOnContext, pushUndoSnapshot, textDraft]);

  const textDraftKey = textDraft ? `${textDraft.x}:${textDraft.y}` : null;
  useEffect(() => {
    if (textDraftKey) {
      window.requestAnimationFrame(() => textInputRef.current?.focus());
    }
  }, [textDraftKey]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement
      ) {
        if (event.key === "Escape" && textDraft) {
          event.preventDefault();
          cancelTextDraft();
        }
        return;
      }

      if (event.key === "Escape") {
        if (pendingConfirmAction) {
          setPendingConfirmAction(null);
          return;
        }
        if (textDraft) {
          cancelTextDraft();
          return;
        }
        if (isEditing) {
          setIsEditing(false);
          return;
        }
        closeWithAnimation();
        return;
      }

      if (isEditing && (event.metaKey || event.ctrlKey)) {
        const lowerKey = event.key.toLowerCase();
        if (lowerKey === "z" && !event.shiftKey) {
          event.preventDefault();
          undo();
          return;
        }
        if ((lowerKey === "z" && event.shiftKey) || lowerKey === "y") {
          event.preventDefault();
          redo();
          return;
        }
      }

      if (!isEditing) {
        if (event.key === "ArrowLeft" && gallery.length > 1) moveGallery(-1);
        if (event.key === "ArrowRight" && gallery.length > 1) moveGallery(1);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    cancelTextDraft,
    closeWithAnimation,
    gallery.length,
    isEditing,
    moveGallery,
    pendingConfirmAction,
    redo,
    textDraft,
    undo,
  ]);

  function getCanvasPoint(canvas: HTMLCanvasElement, clientX: number, clientY: number) {
    const rect = canvas.getBoundingClientRect();
    const displayWidth = canvas.offsetWidth;
    const displayHeight = canvas.offsetHeight;
    if (!rect.width || !rect.height || !displayWidth || !displayHeight) return null;

    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    const dx = (clientX - centerX) / zoom;
    const dy = (clientY - centerY) / zoom;

    const radians = (-rotation * Math.PI) / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    const rotatedX = dx * cos - dy * sin;
    const rotatedY = dx * sin + dy * cos;
    const localX = isFlippedH ? -rotatedX : rotatedX;
    const localY = rotatedY;

    return {
      x: (localX + displayWidth / 2) * (canvas.width / displayWidth),
      y: (localY + displayHeight / 2) * (canvas.height / displayHeight),
    };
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

    if (tool === "text") {
      if (textDraft) {
        if (textDraft.value.trim()) {
          commitTextDraft();
        } else {
          cancelTextDraft();
        }
      }
      const snapshot = context.getImageData(0, 0, canvas.width, canvas.height);
      textSnapshotRef.current = snapshot;
      const nextDraft = { x: point.x, y: point.y, value: "" };
      setTextDraft(nextDraft);
      previewLiveText(nextDraft, color, brushSize);
      return;
    }

    if (tool === "rect") {
      rectSnapshotRef.current = context.getImageData(0, 0, canvas.width, canvas.height);
      rectStartRef.current = point;
      canvas.setPointerCapture(event.pointerId);
      setIsDrawing(true);
      return;
    }

    saveCanvasState();
    const scaledWidth = brushSize * (canvas.width / Math.max(1, canvas.offsetWidth));
    context.globalCompositeOperation = tool === "erase" ? "destination-out" : "source-over";
    context.strokeStyle = color;
    context.fillStyle = color;
    context.lineWidth = scaledWidth;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.arc(point.x, point.y, scaledWidth / 2, 0, Math.PI * 2);
    context.fill();
    context.beginPath();
    context.moveTo(point.x, point.y);
    lastDrawPointRef.current = point;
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

    if (tool === "rect" && rectStartRef.current && rectSnapshotRef.current) {
      context.putImageData(rectSnapshotRef.current, 0, 0);
      const start = rectStartRef.current;
      context.save();
      context.globalCompositeOperation = "source-over";
      context.strokeStyle = color;
      context.lineWidth = brushSize * (canvas.width / Math.max(1, canvas.offsetWidth));
      context.lineJoin = "round";
      context.strokeRect(start.x, start.y, point.x - start.x, point.y - start.y);
      context.restore();
      return;
    }

    const last = lastDrawPointRef.current;
    if (last) {
      const midX = (last.x + point.x) / 2;
      const midY = (last.y + point.y) / 2;
      context.quadraticCurveTo(last.x, last.y, midX, midY);
      context.stroke();
    } else {
      context.lineTo(point.x, point.y);
      context.stroke();
    }
    lastDrawPointRef.current = point;
  }

  function finishCanvasPointer(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (tool === "rect" && isDrawing && rectStartRef.current && rectSnapshotRef.current) {
      const canvas = event.currentTarget;
      const context = canvas.getContext("2d");
      const point = getCanvasPoint(canvas, event.clientX, event.clientY);
      const start = rectStartRef.current;
      if (
        context &&
        point &&
        Math.hypot(point.x - start.x, point.y - start.y) >= 4
      ) {
        pushUndoSnapshot(rectSnapshotRef.current);
      } else if (context) {
        context.putImageData(rectSnapshotRef.current, 0, 0);
      }
      rectStartRef.current = null;
      rectSnapshotRef.current = null;
    } else if (isDrawing && (tool === "draw" || tool === "erase")) {
      const canvas = event.currentTarget;
      const context = canvas.getContext("2d");
      const last = lastDrawPointRef.current;
      if (context && last) {
        context.lineTo(last.x, last.y);
        context.stroke();
      }
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    lastDrawPointRef.current = null;
    setIsDrawing(false);
    pointerRef.current = null;
  }

  function rotateBy(degrees: number) {
    setRotation((currentRotation) => {
      const nextRotation = (currentRotation + degrees) % 360;
      return nextRotation > 180 ? nextRotation - 360 : nextRotation < -180 ? nextRotation + 360 : nextRotation;
    });
  }

  async function createEditedImage() {
    if (textDraft) {
      commitTextDraft();
    }
    const image = imageRef.current;
    if (!image?.naturalWidth) throw new Error("Ảnh chưa tải xong. Hãy thử lại.");
    const overlay = canvasRef.current;
    const radians = (rotation * Math.PI) / 180;
    const outputWidth = Math.abs(image.naturalWidth * Math.cos(radians)) +
      Math.abs(image.naturalHeight * Math.sin(radians));
    const outputHeight = Math.abs(image.naturalWidth * Math.sin(radians)) +
      Math.abs(image.naturalHeight * Math.cos(radians));
    const output = document.createElement("canvas");
    output.width = Math.max(1, Math.ceil(outputWidth));
    output.height = Math.max(1, Math.ceil(outputHeight));
    const context = output.getContext("2d");
    if (!context) throw new Error("Trình duyệt không hỗ trợ chỉnh sửa ảnh.");
    context.translate(output.width / 2, output.height / 2);
    context.rotate(radians);
    if (isFlippedH) context.scale(-1, 1);
    context.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
    if (overlay && overlay.width > 0 && overlay.height > 0) {
      context.drawImage(overlay, -image.naturalWidth / 2, -image.naturalHeight / 2);
    }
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

  async function handleDownloadEditedImage() {
    if (isDownloadingEditedImage || !url) return;
    setIsDownloadingEditedImage(true);
    setEditError(null);
    try {
      const editedFile = await createEditedImage();
      const objectUrl = URL.createObjectURL(editedFile);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = editedFile.name;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (error) {
      setEditError(error instanceof Error ? error.message : "Không thể tải bản ảnh đã sửa.");
    } finally {
      setIsDownloadingEditedImage(false);
    }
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
    cancelTextDraft();
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (canvas && context) context.clearRect(0, 0, canvas.width, canvas.height);
    setRotation(0);
    setIsFlippedH(false);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setUndoStack([]);
    setRedoStack([]);
  }

  async function handleDownloadCurrent() {
    if (!url) return;
    try {
      let downloadUrl = url;
      if (isCloudinaryVideoUrl(current.storage_path)) {
        downloadUrl = getCloudinaryVideoUrls(current.storage_path).downloadUrl;
      } else if (!current.local_file) {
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
      if (current.local_file && !isCloudinaryVideoUrl(current.storage_path)) {
        anchor.download = current.file_name;
      }
      anchor.rel = "noopener";
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      if (current.local_file && !isCloudinaryVideoUrl(current.storage_path)) {
        window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
      }
      setEditError(null);
    } catch (error) {
      setEditError(error instanceof Error ? error.message : "Không tải được ảnh. Hãy thử lại.");
    }
  }

  async function executePendingAttachmentAction() {
    if (!pendingConfirmAction || isBusyAttachmentAction) return;
    setIsBusyAttachmentAction(true);
    setEditError(null);
    try {
      if (pendingConfirmAction === "recall") {
        await onRecall?.(current);
      } else {
        await onHideForMe?.(current);
      }
      setPendingConfirmAction(null);
      resetTransformsAndHistory();
      if (gallery.length <= 1) {
        closeWithAnimation();
      }
    } catch (error) {
      setEditError(error instanceof Error ? error.message : "Không thực hiện được thao tác với ảnh.");
    } finally {
      setIsBusyAttachmentAction(false);
    }
  }

  const canRecallCurrent = Boolean(!isEditing && onRecall && canRecall?.(current));
  const canHideCurrent = Boolean(!isEditing && onHideForMe);
  const canvasCursorClass =
    tool === "pan"
      ? "cursor-grab active:cursor-grabbing"
      : tool === "text"
        ? "cursor-text"
        : "cursor-crosshair";

  const lightboxMarkup = (
    <div
      aria-label={translateCurrentUiText(`Trình xem ${isCurrentVideo ? "video" : "ảnh"}: ${current.file_name}`)}
      aria-modal="true"
      className="motion-overlay fixed inset-0 z-[120] flex flex-col bg-black/95 p-3 sm:p-5"
      data-motion-closing={isClosing || undefined}
      onClick={(event) => {
        if (!isEditing && event.target === event.currentTarget) closeWithAnimation();
      }}
      role="dialog"
    >
      <header className="z-10 flex shrink-0 flex-wrap items-center justify-between gap-2.5 pb-3 text-sm text-white">
        <div className="min-w-0 flex-1 truncate text-sm">
          <span className="font-medium">
            {isEditing ? `${translateCurrentUiText("Chỉnh sửa")} · ${current.file_name}` : current.file_name}
          </span>
          {!isEditing && gallery.length > 1 ? (
            <span className="ml-2 text-white/70">· {resolvedIndex + 1}/{gallery.length}</span>
          ) : null}
        </div>

        {isEditing ? (
          <div className="flex max-w-full flex-wrap items-center justify-end gap-1 rounded-2xl border border-white/15 bg-[#202020] p-1">
            <EditorIconButton disabled={!undoStack.length} icon="undo" label={translateCurrentUiText("Hoàn tác (Ctrl+Z)")} onClick={undo} />
            <EditorIconButton disabled={!redoStack.length} icon="redo" label={translateCurrentUiText("Làm lại (Ctrl+Shift+Z)")} onClick={redo} />
            <EditorIconButton icon="replay" label={translateCurrentUiText("Khôi phục ảnh gốc")} onClick={restoreImage} />
            <button
              aria-label={translateCurrentUiText("Tải bản ảnh đã sửa")}
              className="grid size-8 shrink-0 place-items-center rounded-lg text-white/80 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 disabled:opacity-40"
              disabled={!url || isDownloadingEditedImage}
              onClick={() => void handleDownloadEditedImage()}
              title={translateCurrentUiText("Tải bản đã sửa")}
              type="button"
            >
              <Icon className="size-4" name="download" />
            </button>
            <button
              aria-label={translateCurrentUiText("Hủy chỉnh sửa")}
              className="h-8 rounded-full px-3 text-xs font-medium text-white/85 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
              onClick={() => {
                cancelTextDraft();
                setIsEditing(false);
                setEditError(null);
              }}
              type="button"
            >
              <LocalizedText text={"Hủy"} />
            </button>
            <button
              aria-label={translateCurrentUiText(isSendingEditedImage ? "Đang gửi ảnh đã chỉnh sửa" : "Gửi ảnh đã chỉnh sửa")}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:cursor-wait disabled:opacity-50"
              disabled={!onSendEditedImage || isSendingEditedImage || !url}
              onClick={() => void resendEditedImage()}
              title={translateCurrentUiText("Gửi ảnh đã chỉnh sửa")}
              type="button"
            >
              <Icon className="size-3.5" name="send" />
              <span>{translateCurrentUiText(isSendingEditedImage ? "Đang gửi…" : "Gửi")}</span>
            </button>
          </div>
        ) : (
          <div className="flex shrink-0 items-center gap-1 rounded-full border border-white/15 bg-[#202020] p-1">
            {!isCurrentVideo ? (
              <button
                aria-label={translateCurrentUiText("Chỉnh sửa ảnh")}
                className="grid size-9 place-items-center rounded-full text-white/80 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 disabled:cursor-not-allowed disabled:opacity-50"
                data-tooltip={translateCurrentUiText("Chỉnh sửa")}
                disabled={!url}
                onClick={() => {
                  setIsEditing(true);
                  setPendingConfirmAction(null);
                  setEditError(null);
                }}
                title={translateCurrentUiText("Chỉnh sửa")}
                type="button"
              >
                <Icon className="size-4" name="compose" />
              </button>
            ) : null}
            <button
              aria-label={translateCurrentUiText(isCurrentVideo ? "Tải xuống video" : "Tải xuống ảnh")}
              className="grid size-9 place-items-center rounded-full text-white/80 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 disabled:cursor-not-allowed disabled:opacity-50"
              data-tooltip={translateCurrentUiText("Tải xuống")}
              disabled={!url}
              onClick={handleDownloadCurrent}
              title={translateCurrentUiText("Tải xuống")}
              type="button"
            >
              <Icon className="size-4" name="download" />
            </button>
            {onForward ? (
              <button
                aria-label={translateCurrentUiText(isCurrentVideo ? "Chuyển tiếp video" : "Chuyển tiếp ảnh")}
                className="grid size-9 place-items-center rounded-full text-white/80 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 disabled:opacity-50"
                data-tooltip={translateCurrentUiText("Chuyển tiếp")}
                onClick={() => {
                  onForward(current);
                  closeWithAnimation();
                }}
                title={translateCurrentUiText("Chuyển tiếp")}
                type="button"
              >
                <Icon className="size-4" name="forward" />
              </button>
            ) : null}
            {canRecallCurrent ? (
              <button
                aria-label={translateCurrentUiText("Thu hồi ảnh")}
                className="flex h-9 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-white/85 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 disabled:opacity-50"
                data-tooltip={translateCurrentUiText("Thu hồi")}
                disabled={isBusyAttachmentAction}
                onClick={() => setPendingConfirmAction("recall")}
                title={translateCurrentUiText("Thu hồi với mọi người")}
                type="button"
              >
                <Icon className="size-4" name="replay" />
                <span className="hidden sm:inline"><LocalizedText text={"Thu hồi"} /></span>
              </button>
            ) : null}
            {canHideCurrent ? (
              <button
                aria-label={translateCurrentUiText("Thu hồi ở phía bạn")}
                className="flex h-9 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-white/85 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 disabled:opacity-50"
                data-tooltip={translateCurrentUiText("Thu hồi ở phía bạn")}
                disabled={isBusyAttachmentAction}
                onClick={() => setPendingConfirmAction("hide")}
                title={translateCurrentUiText("Thu hồi ở phía bạn")}
                type="button"
              >
                <Icon className="size-4" name="trash" />
                <span className="hidden md:inline"><LocalizedText text={"Thu hồi ở phía bạn"} /></span>
              </button>
            ) : null}
            <button
              aria-label={translateCurrentUiText("Đóng ảnh")}
              className="grid size-9 place-items-center rounded-full text-white/80 transition-colors hover:bg-[#ff5a5a]/15 hover:text-[#ff8b8b] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
              onClick={closeWithAnimation}
              title={translateCurrentUiText("Đóng")}
              type="button"
            >
              <Icon className="size-4" name="close" />
            </button>
          </div>
        )}
      </header>

      {pendingConfirmAction && !isEditing ? (
        <div
          aria-live="polite"
          className="z-20 mx-auto mb-3 flex flex-wrap items-center justify-center gap-3 rounded-2xl border border-white/15 bg-[#202020] px-4 py-2.5 text-xs text-white"
          role="alertdialog"
        >
          <span>
            {translateCurrentUiText(
              pendingConfirmAction === "recall"
                ? isCurrentVideo
                  ? "Thu hồi video này với tất cả thành viên?"
                  : "Thu hồi ảnh này với tất cả thành viên?"
                : isCurrentVideo
                  ? "Thu hồi video này ở phía bạn?"
                  : "Thu hồi ảnh này ở phía bạn?",
            )}
          </span>
          <div className="flex items-center gap-2">
            <button
              className="rounded-lg border border-white/15 px-3 py-1.5 text-white/80 transition-colors hover:bg-white/10 hover:text-white"
              disabled={isBusyAttachmentAction}
              onClick={() => setPendingConfirmAction(null)}
              type="button"
            >
              <LocalizedText text={"Hủy"} />
            </button>
            <button
              className="rounded-lg bg-[#e5484d] px-3 py-1.5 font-semibold text-white transition-colors hover:bg-[#cc3b40] disabled:opacity-60"
              disabled={isBusyAttachmentAction}
              onClick={() => void executePendingAttachmentAction()}
              type="button"
            >
              {isBusyAttachmentAction
                ? translateCurrentUiText("Đang xử lý…")
                : pendingConfirmAction === "recall"
                  ? translateCurrentUiText("Thu hồi")
                  : translateCurrentUiText("Thu hồi ở phía bạn")}
            </button>
          </div>
        </div>
      ) : null}

      <div
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden"
        onClick={(event) => event.stopPropagation()}
      >
        {!isEditing && gallery.length > 1 ? (
          <>
            <button
              aria-label={translateCurrentUiText("Ảnh trước")}
              className="absolute left-2 top-1/2 z-10 grid size-10 -translate-y-1/2 place-items-center rounded-full border border-white/15 bg-[#202020] text-white/90 hover:bg-[#2a2a2a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
              data-static-button="true"
              onClick={() => moveGallery(-1)}
              type="button"
            >
              <Icon className="size-5" name="back" />
            </button>
            <button
              aria-label={translateCurrentUiText("Ảnh tiếp")}
              className="absolute right-2 top-1/2 z-10 grid size-10 -translate-y-1/2 place-items-center rounded-full border border-white/15 bg-[#202020] text-white/90 hover:bg-[#2a2a2a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
              data-static-button="true"
              onClick={() => moveGallery(1)}
              type="button"
            >
              <Icon className="size-5 -scale-x-100" name="back" />
            </button>
          </>
        ) : null}

        {url ? (
          isCurrentVideo ? (
            <div className="w-[min(56rem,92vw)] overflow-hidden rounded-2xl border border-white/10 bg-black">
              <VideoAttachmentPlayer
                fileName={current.file_name}
                isModal
                key={url}
                onDownload={handleDownloadCurrent}
                url={url}
              />
            </div>
          ) : (
            <div
              className="relative flex max-h-full max-w-full items-center justify-center"
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rotation}deg) scaleX(${isFlippedH ? -1 : 1})`,
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                alt={current.file_name}
                className={`max-w-[92vw] select-none object-contain ${
                  isEditing ? "max-h-[min(64dvh,calc(100dvh-13rem))]" : "max-h-[76dvh]"
                }`}
                crossOrigin="anonymous"
                draggable={false}
                onLoad={(event) => {
                  const canvas = canvasRef.current;
                  if (!canvas) return;
                  if (
                    canvas.width !== event.currentTarget.naturalWidth ||
                    canvas.height !== event.currentTarget.naturalHeight
                  ) {
                    canvas.width = event.currentTarget.naturalWidth;
                    canvas.height = event.currentTarget.naturalHeight;
                  }
                }}
                ref={imageRef}
                src={url}
              />
              {isEditing ? (
                <canvas
                  aria-label={translateCurrentUiText("Chỉnh sửa trực tiếp lên ảnh")}
                  className={`absolute inset-0 h-full w-full touch-none ${canvasCursorClass}`}
                  onPointerCancel={finishCanvasPointer}
                  onPointerDown={onCanvasPointerDown}
                  onPointerMove={onCanvasPointerMove}
                  onPointerUp={finishCanvasPointer}
                  ref={setCanvasElement}
                />
              ) : null}
            </div>
          )
        ) : (
          <p className="text-sm text-white" role={loadError ? "alert" : "status"}>
            {loadError
              ? isCurrentVideo
                ? translateCurrentUiText("Không tải được video.")
                : translateCurrentUiText("Không tải được ảnh.")
              : isLoading
                ? isCurrentVideo
                  ? translateCurrentUiText("Đang tải video…")
                  : translateCurrentUiText("Đang tải ảnh…")
                : isCurrentVideo
                  ? translateCurrentUiText("Video chưa sẵn sàng.")
                  : translateCurrentUiText("Ảnh chưa sẵn sàng.")}
          </p>
        )}

        {isEditing && textDraft ? (
          <div className="absolute inset-x-3 bottom-3 z-20 mx-auto flex max-w-md items-center gap-2 rounded-2xl border border-white/15 bg-[#202020] p-2">
            <input
              aria-label={translateCurrentUiText("Nội dung chữ chèn lên ảnh")}
              className="min-w-0 flex-1 rounded-xl border border-white/10 bg-[#323232] px-3 py-2 text-sm text-white placeholder:text-white/50 focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)]"
              maxLength={120}
              onChange={(event) => {
                const nextDraft = { ...textDraft, value: event.target.value };
                setTextDraft(nextDraft);
                previewLiveText(nextDraft, color, brushSize);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  commitTextDraft();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  cancelTextDraft();
                }
              }}
              placeholder={translateCurrentUiText("Nhập chữ chèn lên ảnh…")}
              ref={textInputRef}
              type="text"
              value={textDraft.value}
            />
            <button
              className="h-9 shrink-0 rounded-xl bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-foreground)] hover:bg-[var(--accent-strong)]"
              onClick={commitTextDraft}
              type="button"
            >
              <LocalizedText text={"Chèn"} /></button>
            <button
              className="grid size-9 shrink-0 place-items-center rounded-xl text-white/75 hover:bg-white/10 hover:text-white"
              aria-label={translateCurrentUiText("Hủy chèn chữ")}
              onClick={cancelTextDraft}
              type="button"
            >
              <Icon className="size-4" name="close" />
            </button>
          </div>
        ) : null}
      </div>

      {editError ? (
        <p className="mx-auto mt-2 max-w-md rounded-lg border border-red-300/20 bg-[#241b1b] px-3 py-1.5 text-center text-xs text-red-200" role="alert">
          <LocalizedText text={editError ?? ""} />
        </p>
      ) : null}

      {isEditing ? (
        <footer className="z-20 mt-3 flex shrink-0 flex-col items-center gap-2">
          <div
            aria-label={translateCurrentUiText("Công cụ chỉnh sửa ảnh")}
            className="flex max-w-full flex-wrap items-center justify-center gap-2 rounded-2xl border border-white/12 bg-[#202020] px-2.5 py-2"
            role="toolbar"
          >
            <div aria-label={translateCurrentUiText("Công cụ vẽ và chú thích")} className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#292929] p-1" role="group">
              <EditorIconButton
                active={tool === "draw"}
                icon="draw"
                label={translateCurrentUiText("Vẽ tự do")}
                onClick={() => {
                  if (textDraft) commitTextDraft();
                  setTool("draw");
                }}
              />
              <EditorIconButton
                active={tool === "rect"}
                icon="rect"
                label={translateCurrentUiText("Khoanh vùng khung chữ nhật")}
                onClick={() => {
                  if (textDraft) commitTextDraft();
                  setTool("rect");
                }}
              />
              <EditorIconButton
                active={tool === "text"}
                icon="text"
                label={translateCurrentUiText("Chèn chữ (nhấp lên ảnh)")}
                onClick={() => setTool("text")}
              />
              <EditorIconButton
                active={tool === "erase"}
                icon="eraser"
                label={translateCurrentUiText("Tẩy nét vẽ")}
                onClick={() => {
                  if (textDraft) commitTextDraft();
                  setTool("erase");
                }}
              />
              <EditorIconButton
                active={tool === "pan"}
                icon="move"
                label={translateCurrentUiText("Kéo di chuyển ảnh")}
                onClick={() => {
                  if (textDraft) commitTextDraft();
                  setTool("pan");
                }}
              />
            </div>

            <div aria-label={translateCurrentUiText("Màu và kích thước")} className="flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-[#292929] px-2.5 py-1.5" role="group">
              <div className="flex items-center gap-1.5">
                {LIGHTBOX_EDITOR_COLORS.map((swatch) => (
                  <button
                    aria-label={`Chọn màu ${swatch}`}
                    aria-pressed={color.toLowerCase() === swatch}
                    className={`size-5 shrink-0 rounded-full border transition-transform ${
                      color.toLowerCase() === swatch
                        ? "scale-110 border-white ring-2 ring-[var(--focus-ring)]"
                        : "border-white/25 hover:scale-105"
                    }`}
                    key={swatch}
                    onClick={() => {
                      setColor(swatch);
                      if (textDraft) previewLiveText(textDraft, swatch, brushSize);
                    }}
                    style={{ backgroundColor: swatch }}
                    type="button"
                  />
                ))}
                <label className="relative grid size-5 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-full border border-white/35" title={translateCurrentUiText("Chọn màu khác")}>
                  <input
                    aria-label={translateCurrentUiText("Màu tùy chọn")}
                    className="absolute inset-0 size-full cursor-pointer opacity-0"
                    onChange={(event) => {
                      const nextColor = event.target.value;
                      setColor(nextColor);
                      if (textDraft) previewLiveText(textDraft, nextColor, brushSize);
                    }}
                    type="color"
                    value={color}
                  />
                  <span className="size-full rounded-full" style={{ backgroundColor: color }} />
                </label>
              </div>
              <label className="flex items-center gap-2 text-xs text-white/80" title={translateCurrentUiText("Kích thước nét vẽ hoặc chữ")}>
                <span
                  aria-hidden="true"
                  className="grid size-5 place-items-center rounded-full bg-white/10"
                >
                  <span
                    className="rounded-full"
                    style={{
                      backgroundColor: color,
                      width: `${Math.max(4, Math.min(16, Math.round(brushSize / 2 + 2)))}px`,
                      height: `${Math.max(4, Math.min(16, Math.round(brushSize / 2 + 2)))}px`,
                    }}
                  />
                </span>
                <input
                  aria-label={translateCurrentUiText("Kích thước nét")}
                  className="h-1.5 w-20 cursor-pointer rounded-full accent-[var(--accent)]"
                  max="32"
                  min="2"
                  onChange={(event) => {
                    const nextSize = Number(event.target.value);
                    setBrushSize(nextSize);
                    if (textDraft) previewLiveText(textDraft, color, nextSize);
                  }}
                  type="range"
                  value={brushSize}
                />
                <span className="w-9 rounded-md bg-white/10 py-0.5 text-center font-mono text-[11px] tabular-nums text-white">
                  {brushSize}px
                </span>
              </label>
            </div>

            <div aria-label={translateCurrentUiText("Xoay, lật và thu phóng")} className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#292929] p-1" role="group">
              <EditorIconButton icon="rotate-left" label={translateCurrentUiText("Xoay trái 90°")} onClick={() => rotateBy(-90)} />
              <EditorIconButton icon="rotate-right" label={translateCurrentUiText("Xoay phải 90°")} onClick={() => rotateBy(90)} />
              <EditorIconButton active={isFlippedH} icon="flip-h" label={translateCurrentUiText("Lật ngang")} onClick={() => setIsFlippedH((flipped) => !flipped)} />
              <EditorIconButton
                disabled={zoom <= 0.5}
                icon="zoom-out"
                label={translateCurrentUiText("Thu nhỏ")}
                onClick={() => setZoom((value) => Math.max(0.5, Math.round((value - 0.25) * 100) / 100))}
              />
              <button
                aria-label={translateCurrentUiText("Đặt lại thu phóng 100%")}
                className="inline-flex h-8 items-center justify-center rounded-lg px-2 text-xs font-medium leading-none tabular-nums text-white/80 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
                title={translateCurrentUiText("Đặt lại 100%")}
                type="button"
              >
                {Math.round(zoom * 100)}%
              </button>
              <EditorIconButton
                disabled={zoom >= 3}
                icon="zoom-in"
                label={translateCurrentUiText("Phóng to")}
                onClick={() => setZoom((value) => Math.min(3, Math.round((value + 0.25) * 100) / 100))}
              />
            </div>
          </div>
        </footer>
      ) : null}
    </div>
  );
  return typeof document !== "undefined"
    ? createPortal(lightboxMarkup, document.body)
    : lightboxMarkup;
}
