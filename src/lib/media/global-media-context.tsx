"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { resolveSafeAudioDuration } from "@/lib/chat/chat-utils";
import {
  encodeAudioBufferToWavBlob,
  resolveAudioMimeTypeFromData,
} from "@/lib/media/audio-wav-fallback";

export type VoicePlaybackRate = 1 | 1.5 | 2;

export type GlobalAudioTrack = {
  attachmentId: string;
  messageId: string | null;
  conversationId: string;
  senderName: string;
  fileName: string;
  mimeType: string;
  src: string;
  duration: number;
  storedDuration?: number | null;
  fileSize?: number | null;
};

export type GlobalVideoPipTrack = {
  id: string;
  src: string;
  poster?: string;
  fileName: string;
  conversationId?: string;
  currentTime: number;
  isPlaying: boolean;
  muted: boolean;
  volume: number;
};

type GlobalMediaContextValue = {
  activeAudio: GlobalAudioTrack | null;
  audioCurrentTime: number;
  audioDuration: number;
  isAudioPlaying: boolean;
  audioPlaybackRate: VoicePlaybackRate;
  audioError: boolean;
  activeMainConversationId: string | null;
  setActiveMainConversationId: (conversationId: string | null) => void;
  playVoice: (track: GlobalAudioTrack, startTime?: number) => void;
  toggleVoicePlayPause: () => void;
  seekVoice: (time: number) => void;
  cycleVoicePlaybackRate: () => void;
  stopVoice: () => void;
  videoPip: GlobalVideoPipTrack | null;
  openFallbackVideoPip: (track: GlobalVideoPipTrack) => void;
  closeFallbackVideoPip: () => void;
  activeMiniVideoId: string | null;
  miniVideoPortalElement: HTMLDivElement | null;
  setMiniVideoPortalElement: (element: HTMLDivElement | null) => void;
  activateMiniVideo: (id: string) => void;
  deactivateMiniVideo: (id: string) => void;
};

const GlobalMediaContext = createContext<GlobalMediaContextValue | null>(null);

export function GlobalMediaProvider({ children }: { children: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlsRef = useRef<string[]>([]);
  const fallbackAttemptRef = useRef<{ key: string; blobTried: boolean; wavTried: boolean }>({
    key: "",
    blobTried: false,
    wavTried: false,
  });

  const [activeAudio, setActiveAudio] = useState<GlobalAudioTrack | null>(null);
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(null);
  const [audioCurrentTime, setAudioCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);
  const [audioPlaybackRate, setAudioPlaybackRate] = useState<VoicePlaybackRate>(1);
  const [audioError, setAudioError] = useState(false);
  const [activeMainConversationId, setActiveMainConversationIdState] = useState<string | null>(null);
  const prevMainConversationIdRef = useRef<string | null>(null);
  const [videoPip, setVideoPip] = useState<GlobalVideoPipTrack | null>(null);
  const [activeMiniVideoId, setActiveMiniVideoId] = useState<string | null>(null);
  const [miniVideoPortalElement, setMiniVideoPortalElement] = useState<HTMLDivElement | null>(null);

  const revokeObjectUrls = useCallback(() => {
    for (const url of objectUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    objectUrlsRef.current = [];
  }, []);

  useEffect(() => {
    return () => {
      revokeObjectUrls();
    };
  }, [revokeObjectUrls]);

  const setActiveMainConversationId = useCallback((conversationId: string | null) => {
    setActiveMainConversationIdState((current) => (current === conversationId ? current : conversationId));
  }, []);

  const stopVoice = useCallback(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    }
    setActiveAudio(null);
    setResolvedSrc(null);
    setIsAudioPlaying(false);
    setAudioCurrentTime(0);
    setAudioDuration(0);
    setAudioError(false);
    revokeObjectUrls();
  }, [revokeObjectUrls]);

  useEffect(() => {
    const previousId = prevMainConversationIdRef.current;
    prevMainConversationIdRef.current = activeMainConversationId;
    if (
      activeAudio &&
      previousId &&
      previousId === activeAudio.conversationId &&
      activeMainConversationId !== activeAudio.conversationId
    ) {
      const resetId = window.setTimeout(() => {
        stopVoice();
      }, 0);
      return () => window.clearTimeout(resetId);
    }
  }, [activeAudio, activeMainConversationId, stopVoice]);

  const playVoice = useCallback(
    (track: GlobalAudioTrack, startTime?: number) => {
      const audio = audioRef.current;
      const isSameTrack =
        activeAudio?.attachmentId === track.attachmentId && activeAudio?.src === track.src;

      if (isSameTrack && audio) {
        if (typeof startTime === "number" && Number.isFinite(startTime)) {
          try {
            audio.currentTime = Math.max(0, startTime);
          } catch {
            // Ignore seek failure
          }
        }
        setAudioError(false);
        audio.playbackRate = audioPlaybackRate;
        void audio.play().catch(() => {
          setAudioError(true);
          setIsAudioPlaying(false);
        });
        return;
      }

      revokeObjectUrls();
      fallbackAttemptRef.current = {
        key: `${track.attachmentId}:${track.src}`,
        blobTried: false,
        wavTried: false,
      };
      const initialSafeDuration = resolveSafeAudioDuration(
        track.duration,
        track.storedDuration ?? (track.duration > 0 ? track.duration : null),
        track.fileSize ?? null,
      );
      setActiveAudio(track);
      setResolvedSrc(track.src);
      setAudioDuration(initialSafeDuration);
      setAudioCurrentTime(typeof startTime === "number" ? Math.max(0, startTime) : 0);
      setAudioError(false);

      if (audio) {
        audio.src = track.src;
        audio.playbackRate = audioPlaybackRate;
        if (typeof startTime === "number" && startTime > 0) {
          audio.currentTime = startTime;
        }
        void audio.play().catch(() => {
          // Will trigger onError fallback chain if decode fails
        });
      }
    },
    [activeAudio?.attachmentId, activeAudio?.src, audioPlaybackRate, revokeObjectUrls],
  );

  const toggleVoicePlayPause = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !activeAudio) return;
    if (isAudioPlaying) {
      audio.pause();
    } else {
      if (audioError) {
        fallbackAttemptRef.current = {
          key: `${activeAudio.attachmentId}:${activeAudio.src}`,
          blobTried: false,
          wavTried: false,
        };
        revokeObjectUrls();
        setResolvedSrc(activeAudio.src);
        setAudioError(false);
        audio.src = activeAudio.src;
        audio.load();
      }
      const safeReported = resolveSafeAudioDuration(
        audio.duration,
        activeAudio.storedDuration ?? activeAudio.duration,
        activeAudio.fileSize,
      );
      const maxDuration = audioDuration || safeReported;
      if (audio.ended || (maxDuration > 0 && audio.currentTime >= maxDuration - 0.15)) {
        try {
          audio.currentTime = 0;
          setAudioCurrentTime(0);
        } catch {
          audio.load();
        }
      }
      audio.playbackRate = audioPlaybackRate;
      void audio.play().catch(() => {
        setAudioError(true);
        setIsAudioPlaying(false);
      });
    }
  }, [activeAudio, audioDuration, audioError, audioPlaybackRate, isAudioPlaying, revokeObjectUrls]);

  const seekVoice = useCallback(
    (targetTime: number) => {
      const clamped = Math.max(0, targetTime);
      setAudioCurrentTime(clamped);
      const audio = audioRef.current;
      if (!audio) return;
      try {
        audio.currentTime = clamped;
      } catch {
        // Ignore seek error while loading
      }
    },
    [],
  );

  const cycleVoicePlaybackRate = useCallback(() => {
    setAudioPlaybackRate((current) => {
      const next: VoicePlaybackRate = current === 1 ? 1.5 : current === 1.5 ? 2 : 1;
      if (audioRef.current) {
        audioRef.current.playbackRate = next;
      }
      return next;
    });
  }, []);

  const openFallbackVideoPip = useCallback((track: GlobalVideoPipTrack) => {
    setVideoPip(track);
  }, []);

  const closeFallbackVideoPip = useCallback(() => {
    setVideoPip(null);
  }, []);

  const activateMiniVideo = useCallback((id: string) => {
    setActiveMiniVideoId((current) => (current === id ? current : id));
  }, []);

  const deactivateMiniVideo = useCallback((id: string) => {
    setActiveMiniVideoId((current) => (current === id ? null : current));
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = audioPlaybackRate;
  }, [audioPlaybackRate]);

  const handleGlobalAudioError = useCallback(() => {
    if (!activeAudio?.src) {
      setAudioError(true);
      setIsAudioPlaying(false);
      return;
    }
    const key = `${activeAudio.attachmentId}:${activeAudio.src}`;
    if (fallbackAttemptRef.current.key !== key) {
      fallbackAttemptRef.current = { key, blobTried: false, wavTried: false };
    }
    const stage = fallbackAttemptRef.current;
    const rawUrl = activeAudio.src;

    if (!stage.blobTried) {
      stage.blobTried = true;
      const reportedMime = activeAudio.mimeType || "audio/webm";
      void fetch(rawUrl)
        .then((res) => {
          if (!res.ok) throw new Error("fetch failed");
          return res.arrayBuffer();
        })
        .then((buffer) => {
          const normalizedMime = resolveAudioMimeTypeFromData(
            buffer,
            activeAudio.fileName,
            reportedMime,
          );
          const blobUrl = URL.createObjectURL(
            new Blob([buffer], { type: normalizedMime }),
          );
          objectUrlsRef.current.push(blobUrl);
          setAudioError(false);
          setResolvedSrc(blobUrl);
          if (audioRef.current) {
            audioRef.current.src = blobUrl;
            void audioRef.current.play().catch(() => {});
          }
        })
        .catch(() => {
          setAudioError(true);
          setIsAudioPlaying(false);
        });
      return;
    }

    if (!stage.wavTried) {
      stage.wavTried = true;
      void fetch(rawUrl)
        .then((res) => {
          if (!res.ok) throw new Error("fetch failed");
          return res.arrayBuffer();
        })
        .then((buffer) => {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (!AudioCtx) throw new Error("no AudioContext");
          const ctx = new AudioCtx();
          return ctx.decodeAudioData(buffer).finally(() => void ctx.close().catch(() => {}));
        })
        .then((decoded) => {
          const wavUrl = URL.createObjectURL(encodeAudioBufferToWavBlob(decoded));
          objectUrlsRef.current.push(wavUrl);
          if (Number.isFinite(decoded.duration) && decoded.duration > 0) {
            setAudioDuration(decoded.duration);
          }
          setAudioError(false);
          setResolvedSrc(wavUrl);
          if (audioRef.current) {
            audioRef.current.src = wavUrl;
            void audioRef.current.play().catch(() => {});
          }
        })
        .catch(() => {
          setAudioError(true);
          setIsAudioPlaying(false);
        });
      return;
    }

    setAudioError(true);
    setIsAudioPlaying(false);
  }, [activeAudio]);

  const durationProbeKeyRef = useRef<string | null>(null);

  const value = useMemo<GlobalMediaContextValue>(
    () => ({
      activeAudio,
      audioCurrentTime,
      audioDuration,
      isAudioPlaying,
      audioPlaybackRate,
      audioError,
      activeMainConversationId,
      setActiveMainConversationId,
      playVoice,
      toggleVoicePlayPause,
      seekVoice,
      cycleVoicePlaybackRate,
      stopVoice,
      videoPip,
      openFallbackVideoPip,
      closeFallbackVideoPip,
      activeMiniVideoId,
      miniVideoPortalElement,
      setMiniVideoPortalElement,
      activateMiniVideo,
      deactivateMiniVideo,
    }),
    [
      activeAudio,
      activeMainConversationId,
      activeMiniVideoId,
      activateMiniVideo,
      audioCurrentTime,
      audioDuration,
      audioError,
      audioPlaybackRate,
      closeFallbackVideoPip,
      cycleVoicePlaybackRate,
      deactivateMiniVideo,
      isAudioPlaying,
      miniVideoPortalElement,
      openFallbackVideoPip,
      playVoice,
      seekVoice,
      setActiveMainConversationId,
      stopVoice,
      toggleVoicePlayPause,
      videoPip,
    ],
  );

  const syncSafeDurationFromAudio = (audioEl: HTMLAudioElement) => {
    if (!activeAudio) return;
    const stored = activeAudio.storedDuration ?? (activeAudio.duration > 0 ? activeAudio.duration : null);
    const resolved = resolveSafeAudioDuration(audioEl.duration, stored, activeAudio.fileSize ?? null);
    if (resolved > 0) {
      setAudioDuration(resolved);
      return;
    }
    const probeKey = `${activeAudio.attachmentId}:${resolvedSrc ?? activeAudio.src}`;
    const targetSrc = resolvedSrc || activeAudio.src;
    const isSmallAudio = !activeAudio.fileSize || activeAudio.fileSize <= 8 * 1024 * 1024;
    if (!targetSrc || !isSmallAudio || durationProbeKeyRef.current === probeKey) return;
    durationProbeKeyRef.current = probeKey;
    void fetch(targetSrc)
      .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error("fetch failed"))))
      .then((buffer) => {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return null;
        const ctx = new AudioCtx();
        return ctx.decodeAudioData(buffer).finally(() => void ctx.close().catch(() => {}));
      })
      .then((decoded) => {
        if (decoded && Number.isFinite(decoded.duration) && decoded.duration > 0) {
          setAudioDuration((prev) =>
            resolveSafeAudioDuration(decoded.duration, prev > 0 ? prev : stored, activeAudio.fileSize ?? null),
          );
        }
      })
      .catch(() => {});
  };

  return (
    <GlobalMediaContext.Provider value={value}>
      {children}
      {/* Single persistent global voice player element mounted above route views */}
      <audio
        aria-hidden="true"
        className="hidden"
        onDurationChange={(event) => {
          syncSafeDurationFromAudio(event.currentTarget);
        }}
        onEnded={() => {
          const played = audioRef.current?.currentTime ?? 0;
          if (audioDuration <= 0 && Number.isFinite(played) && played > 0) {
            setAudioDuration(played);
          }
          setIsAudioPlaying(false);
          setAudioCurrentTime(0);
        }}
        onError={handleGlobalAudioError}
        onLoadedMetadata={(event) => {
          syncSafeDurationFromAudio(event.currentTarget);
        }}
        onPause={() => setIsAudioPlaying(false)}
        onPlay={() => setAudioError(false)}
        onPlaying={() => setIsAudioPlaying(true)}
        onTimeUpdate={(event) => {
          const cur = event.currentTarget.currentTime;
          if (Number.isFinite(cur)) {
            setAudioCurrentTime(cur);
          }
        }}
        preload="auto"
        ref={audioRef}
        src={resolvedSrc ?? undefined}
      />
    </GlobalMediaContext.Provider>
  );
}

export function useGlobalMedia() {
  const ctx = useContext(GlobalMediaContext);
  if (!ctx) {
    throw new Error("useGlobalMedia must be used within GlobalMediaProvider");
  }
  return ctx;
}
