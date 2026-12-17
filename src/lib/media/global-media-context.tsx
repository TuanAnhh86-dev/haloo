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
import { encodeAudioBufferToWavBlob } from "@/lib/media/audio-wav-fallback";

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

type JumpToMessageHandler = (conversationId: string, messageId: string | null) => void;

type GlobalMediaContextValue = {
  activeAudio: GlobalAudioTrack | null;
  audioCurrentTime: number;
  audioDuration: number;
  isAudioPlaying: boolean;
  audioPlaybackRate: VoicePlaybackRate;
  audioError: boolean;
  isActiveVoiceVisible: boolean;
  activeMainConversationId: string | null;
  setActiveMainConversationId: (conversationId: string | null) => void;
  setVoiceTileVisible: (attachmentId: string, visible: boolean) => void;
  registerJumpHandler: (handler: JumpToMessageHandler | null) => void;
  jumpToActiveVoice: () => void;
  playVoice: (track: GlobalAudioTrack, startTime?: number) => void;
  toggleVoicePlayPause: () => void;
  seekVoice: (time: number) => void;
  cycleVoicePlaybackRate: () => void;
  stopVoice: () => void;
  videoPip: GlobalVideoPipTrack | null;
  openFallbackVideoPip: (track: GlobalVideoPipTrack) => void;
  closeFallbackVideoPip: () => void;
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
  const jumpHandlerRef = useRef<JumpToMessageHandler | null>(null);
  const visibleVoiceIdsRef = useRef<Set<string>>(new Set());

  const [activeAudio, setActiveAudio] = useState<GlobalAudioTrack | null>(null);
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(null);
  const [audioCurrentTime, setAudioCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);
  const [audioPlaybackRate, setAudioPlaybackRate] = useState<VoicePlaybackRate>(1);
  const [audioError, setAudioError] = useState(false);
  const [isActiveVoiceVisible, setIsActiveVoiceVisible] = useState(false);
  const [activeMainConversationId, setActiveMainConversationIdState] = useState<string | null>(null);
  const [videoPip, setVideoPip] = useState<GlobalVideoPipTrack | null>(null);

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

  const activeAudioIdRef = useRef<string | null>(null);
  useEffect(() => {
    activeAudioIdRef.current = activeAudio?.attachmentId ?? null;
    setIsActiveVoiceVisible(
      Boolean(activeAudio?.attachmentId && visibleVoiceIdsRef.current.has(activeAudio.attachmentId)),
    );
  }, [activeAudio?.attachmentId]);

  const setVoiceTileVisible = useCallback((attachmentId: string, visible: boolean) => {
    if (visible) visibleVoiceIdsRef.current.add(attachmentId);
    else visibleVoiceIdsRef.current.delete(attachmentId);
    setIsActiveVoiceVisible((current) => {
      const activeId = activeAudioIdRef.current;
      const next = activeId ? visibleVoiceIdsRef.current.has(activeId) : false;
      return current === next ? current : next;
    });
  }, []);

  const setActiveMainConversationId = useCallback((conversationId: string | null) => {
    setActiveMainConversationIdState((current) => (current === conversationId ? current : conversationId));
  }, []);

  const registerJumpHandler = useCallback((handler: JumpToMessageHandler | null) => {
    jumpHandlerRef.current = handler;
  }, []);

  const jumpToActiveVoice = useCallback(() => {
    if (!activeAudio || !jumpHandlerRef.current) return;
    jumpHandlerRef.current(activeAudio.conversationId, activeAudio.messageId);
  }, [activeAudio]);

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
      activeAudioIdRef.current = track.attachmentId;
      visibleVoiceIdsRef.current.add(track.attachmentId);
      setIsActiveVoiceVisible(true);
      setActiveAudio(track);
      setResolvedSrc(track.src);
      setAudioDuration(track.duration > 0 ? track.duration : 0);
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
      const maxDuration = audioDuration || (Number.isFinite(audio.duration) ? audio.duration : 0);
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
  }, [activeAudio, audioDuration, audioPlaybackRate, isAudioPlaying]);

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
      const normalizedMime = (activeAudio.mimeType || "audio/webm").split(";")[0].trim();
      void fetch(rawUrl)
        .then((res) => {
          if (!res.ok) throw new Error("fetch failed");
          return res.arrayBuffer();
        })
        .then((buffer) => {
          const blobUrl = URL.createObjectURL(
            new Blob([buffer], { type: normalizedMime || "audio/webm" }),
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

  const value = useMemo<GlobalMediaContextValue>(
    () => ({
      activeAudio,
      audioCurrentTime,
      audioDuration,
      isAudioPlaying,
      audioPlaybackRate,
      audioError,
      isActiveVoiceVisible,
      activeMainConversationId,
      setActiveMainConversationId,
      setVoiceTileVisible,
      registerJumpHandler,
      jumpToActiveVoice,
      playVoice,
      toggleVoicePlayPause,
      seekVoice,
      cycleVoicePlaybackRate,
      stopVoice,
      videoPip,
      openFallbackVideoPip,
      closeFallbackVideoPip,
    }),
    [
      activeAudio,
      activeMainConversationId,
      audioCurrentTime,
      audioDuration,
      audioError,
      audioPlaybackRate,
      closeFallbackVideoPip,
      cycleVoicePlaybackRate,
      isActiveVoiceVisible,
      isAudioPlaying,
      jumpToActiveVoice,
      openFallbackVideoPip,
      playVoice,
      registerJumpHandler,
      seekVoice,
      setActiveMainConversationId,
      setVoiceTileVisible,
      stopVoice,
      toggleVoicePlayPause,
      videoPip,
    ],
  );

  return (
    <GlobalMediaContext.Provider value={value}>
      {children}
      {/* Single persistent global voice player element mounted above route views */}
      <audio
        aria-hidden="true"
        className="hidden"
        onDurationChange={(event) => {
          const d = event.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) {
            setAudioDuration(d);
          }
        }}
        onEnded={() => {
          const played = audioRef.current?.currentTime ?? 0;
          if (audioDuration <= 0 && played > 0) {
            setAudioDuration(played);
          }
          setIsAudioPlaying(false);
          setAudioCurrentTime(0);
        }}
        onError={handleGlobalAudioError}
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
