"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";

export type VoicePreviewDraft = {
  file: File;
  url: string;
  duration: number;
  currentTime: number;
  isPlaying: boolean;
  transcript?: string | null;
};

interface RecorderSpeechRecognitionAlternative {
  transcript: string;
}

interface RecorderSpeechRecognitionResult {
  0: RecorderSpeechRecognitionAlternative;
}

interface RecorderSpeechRecognitionEvent extends Event {
  results: ArrayLike<RecorderSpeechRecognitionResult>;
}

interface RecorderSpeechRecognition extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: RecorderSpeechRecognitionEvent) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type RecorderSpeechRecognitionCtor = new () => RecorderSpeechRecognition;

function getRecorderSpeechRecognitionCtor(): RecorderSpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: RecorderSpeechRecognitionCtor;
    webkitSpeechRecognition?: RecorderSpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

const PREFERRED_VOICE_MIME_TYPES = [
  "audio/mp4;codecs=mp4a.40.2",
  "audio/mp4",
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/ogg",
  "audio/wav",
] as const;

const SUPPORTED_VOICE_MIME_TYPES = new Set([
  "audio/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/wav",
  "audio/mpeg",
]);

const EXTENSION_BY_MIME_TYPE: Record<string, string> = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
  "audio/wav": "wav",
  "audio/mpeg": "mp3",
};

type UseVoiceRecorderOptions = {
  conversationId: string | null;
  onSendVoice: (
    file: File,
    durationSeconds: number,
    targetConversationId: string,
    transcript?: string | null,
  ) => string | null | void | Promise<string | null | void>;
};

export function useVoiceRecorder({
  conversationId,
  onSendVoice,
}: UseVoiceRecorderOptions) {
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [isStartingVoiceRecording, setIsStartingVoiceRecording] = useState(false);
  const [voiceRecordingSeconds, setVoiceRecordingSeconds] = useState(0);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceStream, setVoiceStream] = useState<MediaStream | null>(null);
  const [voicePreviewsByConversation, setVoicePreviewsByConversation] = useState<
    Record<string, VoicePreviewDraft>
  >({});

  const isMountedRef = useRef(true);
  const conversationIdRef = useRef(conversationId);
  const onSendVoiceRef = useRef(onSendVoice);
  const voiceRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceStreamRef = useRef<MediaStream | null>(null);
  const voiceChunksRef = useRef<BlobPart[]>([]);
  const voiceStartedAtRef = useRef<number | null>(null);
  const shouldDiscardVoiceRef = useRef(false);
  const shouldSendOnRecordStopRef = useRef(false);
  const voicePreviewAudioRef = useRef<HTMLAudioElement | null>(null);
  const voicePreviewUrlsRef = useRef(new Map<string, string>());
  const liveSpeechRecognitionRef = useRef<RecorderSpeechRecognition | null>(null);
  const liveSpeechEndResolveRef = useRef<(() => void) | null>(null);
  const liveTranscriptRef = useRef("");

  const stopLiveSpeechRecognition = useCallback(async (abortImmediately = false) => {
    const recognition = liveSpeechRecognitionRef.current;
    if (!recognition) return;

    if (abortImmediately) {
      liveSpeechRecognitionRef.current = null;
      const resolver = liveSpeechEndResolveRef.current;
      liveSpeechEndResolveRef.current = null;
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      try {
        recognition.abort();
      } catch {
        // Ignore speech cleanup errors
      }
      resolver?.();
      return;
    }

    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timerId);
        if (liveSpeechEndResolveRef.current === finish) {
          liveSpeechEndResolveRef.current = null;
        }
        if (liveSpeechRecognitionRef.current === recognition) {
          liveSpeechRecognitionRef.current = null;
        }
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        resolve();
      };

      const timerId = window.setTimeout(finish, 650);
      liveSpeechEndResolveRef.current = finish;
      try {
        recognition.stop();
      } catch {
        finish();
      }
    });
  }, []);

  useEffect(() => {
    conversationIdRef.current = conversationId;
  }, [conversationId]);

  useEffect(() => {
    onSendVoiceRef.current = onSendVoice;
  }, [onSendVoice]);

  const stopActiveStream = useCallback(() => {
    voiceStreamRef.current?.getTracks().forEach((track) => track.stop());
    voiceStreamRef.current = null;
    if (isMountedRef.current) setVoiceStream(null);
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      shouldDiscardVoiceRef.current = true;
      stopLiveSpeechRecognition(true);
      if (voiceRecorderRef.current?.state === "recording") {
        try {
          voiceRecorderRef.current.stop();
        } catch {
          // Ignore recorder stop errors on unmount
        }
      }
      voiceRecorderRef.current = null;
      voiceStreamRef.current?.getTracks().forEach((track) => track.stop());
      voiceStreamRef.current = null;
      for (const url of voicePreviewUrlsRef.current.values()) {
        URL.revokeObjectURL(url);
      }
      voicePreviewUrlsRef.current.clear();
    };
  }, [stopLiveSpeechRecognition]);

  useEffect(() => {
    if (!isRecordingVoice) return;
    const updateDuration = () => {
      if (voiceStartedAtRef.current !== null) {
        setVoiceRecordingSeconds(Math.floor((Date.now() - voiceStartedAtRef.current) / 1000));
      }
    };
    const intervalId = window.setInterval(updateDuration, 250);
    return () => window.clearInterval(intervalId);
  }, [isRecordingVoice]);

  useEffect(() => {
    const nextUrls = new Map(
      Object.entries(voicePreviewsByConversation).map(([id, preview]) => [id, preview.url]),
    );
    for (const [id, url] of voicePreviewUrlsRef.current) {
      if (nextUrls.get(id) !== url) URL.revokeObjectURL(url);
    }
    voicePreviewUrlsRef.current = nextUrls;
  }, [voicePreviewsByConversation]);

  useEffect(() => {
    voicePreviewAudioRef.current?.pause();
  }, [conversationId]);

  const updateVoicePreview = useCallback(
    (targetConversationId: string, update: (preview: VoicePreviewDraft) => VoicePreviewDraft) => {
      setVoicePreviewsByConversation((current) => {
        const preview = current[targetConversationId];
        return preview ? { ...current, [targetConversationId]: update(preview) } : current;
      });
    },
    [],
  );

  const sendCurrentRecording = useCallback(() => {
    const recorder = voiceRecorderRef.current;
    if (recorder?.state !== "recording") return;
    shouldDiscardVoiceRef.current = false;
    shouldSendOnRecordStopRef.current = true;
    recorder.stop();
  }, []);

  const discardCurrentRecording = useCallback(() => {
    shouldDiscardVoiceRef.current = true;
    shouldSendOnRecordStopRef.current = false;
    stopLiveSpeechRecognition(true);
    liveTranscriptRef.current = "";
    const recorder = voiceRecorderRef.current;
    if (recorder?.state === "recording") {
      try {
        recorder.stop();
      } catch {
        // Ignore recorder stop errors
      }
    }
    stopActiveStream();
    voiceRecorderRef.current = null;
    voiceChunksRef.current = [];
    voiceStartedAtRef.current = null;
    setIsRecordingVoice(false);
    setVoiceRecordingSeconds(0);
    setVoiceError(null);
  }, [stopActiveStream, stopLiveSpeechRecognition]);

  useEffect(() => {
    if (!isRecordingVoice) return;
    function handleKeyDownWhileRecording(event: KeyboardEvent) {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        sendCurrentRecording();
      } else if (event.key === "Escape") {
        event.preventDefault();
        discardCurrentRecording();
      }
    }
    window.addEventListener("keydown", handleKeyDownWhileRecording, true);
    return () => window.removeEventListener("keydown", handleKeyDownWhileRecording, true);
  }, [discardCurrentRecording, isRecordingVoice, sendCurrentRecording]);

  const activeVoicePreview = conversationId
    ? voicePreviewsByConversation[conversationId] ?? null
    : null;

  const sendVoicePreview = useCallback(async () => {
    const targetConversationId = conversationIdRef.current;
    if (!targetConversationId) return;
    const preview = voicePreviewsByConversation[targetConversationId];
    if (!preview) return;
    const sendError = await Promise.resolve(
      onSendVoiceRef.current(preview.file, preview.duration, targetConversationId, preview.transcript ?? null),
    );
    if (sendError) {
      setVoiceError(sendError);
      return;
    }
    voicePreviewAudioRef.current?.pause();
    setVoicePreviewsByConversation((current) => {
      if (!current[targetConversationId]) return current;
      const next = { ...current };
      delete next[targetConversationId];
      return next;
    });
    setVoiceError(null);
  }, [voicePreviewsByConversation]);

  const discardVoicePreview = useCallback(() => {
    const targetConversationId = conversationIdRef.current;
    if (!targetConversationId) return;
    voicePreviewAudioRef.current?.pause();
    setVoicePreviewsByConversation((current) => {
      if (!current[targetConversationId]) return current;
      const next = { ...current };
      delete next[targetConversationId];
      return next;
    });
    setVoiceError(null);
  }, []);

  const toggleVoiceRecording = useCallback(async () => {
    const activeRecorder = voiceRecorderRef.current;
    if (activeRecorder?.state === "recording") {
      shouldSendOnRecordStopRef.current = false;
      activeRecorder.stop();
      return;
    }

    const targetConversationId = conversationIdRef.current;
    if (!targetConversationId) return;

    setVoiceError(null);
    shouldDiscardVoiceRef.current = false;
    setIsStartingVoiceRecording(true);

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setVoiceError(translateCurrentUiText("Trình duyệt này chưa hỗ trợ ghi âm."));
      setIsStartingVoiceRecording(false);
      return;
    }

    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const audioProbe = document.createElement("audio");
      const supportedTypes = PREFERRED_VOICE_MIME_TYPES.filter((candidate) =>
        MediaRecorder.isTypeSupported(candidate),
      );
      const preferredMimeType =
        supportedTypes.find((candidate) => audioProbe.canPlayType(candidate.split(";")[0]) !== "") ??
        supportedTypes[0];
      const recorder = new MediaRecorder(
        stream,
        preferredMimeType ? { mimeType: preferredMimeType } : undefined,
      );
      const rawMime = recorder.mimeType || preferredMimeType || "audio/webm";
      const mimeType = rawMime.split(";")[0].toLowerCase();
      if (!SUPPORTED_VOICE_MIME_TYPES.has(mimeType)) {
        throw new Error(translateCurrentUiText("Trình duyệt không cung cấp định dạng ghi âm được hỗ trợ."));
      }

      voiceStreamRef.current = stream;
      setVoiceStream(stream);
      voiceRecorderRef.current = recorder;
      voiceChunksRef.current = [];
      shouldSendOnRecordStopRef.current = false;
      voiceStartedAtRef.current = Date.now();
      setVoiceRecordingSeconds(0);

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) voiceChunksRef.current.push(event.data);
      };

      recorder.onerror = () => {
        stopLiveSpeechRecognition(true);
        liveTranscriptRef.current = "";
        stream?.getTracks().forEach((track) => track.stop());
        voiceStreamRef.current = null;
        voiceRecorderRef.current = null;
        voiceStartedAtRef.current = null;
        shouldSendOnRecordStopRef.current = false;
        if (isMountedRef.current) {
          setVoiceStream(null);
          setIsRecordingVoice(false);
          setVoiceError(translateCurrentUiText("Không thể ghi âm. Hãy thử lại."));
        }
      };

      recorder.onstop = () => {
        stream?.getTracks().forEach((track) => track.stop());
        voiceStreamRef.current = null;
        voiceRecorderRef.current = null;
        const duration =
          voiceStartedAtRef.current === null
            ? 0
            : Math.max(1, Math.round((Date.now() - voiceStartedAtRef.current) / 1000));
        voiceStartedAtRef.current = null;
        const recording = new Blob(voiceChunksRef.current, { type: mimeType });
        voiceChunksRef.current = [];
        const shouldSend = shouldSendOnRecordStopRef.current;
        shouldSendOnRecordStopRef.current = false;

        if (!isMountedRef.current) {
          void stopLiveSpeechRecognition(true);
          return;
        }
        setVoiceStream(null);
        setIsRecordingVoice(false);
        if (shouldDiscardVoiceRef.current) {
          shouldDiscardVoiceRef.current = false;
          liveTranscriptRef.current = "";
          void stopLiveSpeechRecognition(true);
          return;
        }
        if (recording.size === 0) {
          liveTranscriptRef.current = "";
          void stopLiveSpeechRecognition(true);
          if (shouldSend) setVoiceError(translateCurrentUiText("Chưa ghi được âm thanh. Hãy thử lại."));
          return;
        }

        const extension = EXTENSION_BY_MIME_TYPE[mimeType] ?? "webm";
        const file = new File([recording], `tin-nhan-thoai-${Date.now()}.${extension}`, {
          type: mimeType,
        });

        void stopLiveSpeechRecognition(false).then(() => {
          const capturedTranscript = liveTranscriptRef.current.trim() || null;
          liveTranscriptRef.current = "";
          if (!isMountedRef.current) return;

          if (shouldSend) {
            void Promise.resolve(
              onSendVoiceRef.current(file, duration, targetConversationId, capturedTranscript),
            ).then((sendError) => {
              if (sendError && isMountedRef.current) {
                setVoiceError(sendError);
              }
            });
            return;
          }

          setVoicePreviewsByConversation((current) => ({
            ...current,
            [targetConversationId]: {
              file,
              url: URL.createObjectURL(recording),
              duration,
              currentTime: 0,
              isPlaying: false,
              transcript: capturedTranscript,
            },
          }));
        });
      };

      liveTranscriptRef.current = "";
      void stopLiveSpeechRecognition(true);
      const SpeechCtor = getRecorderSpeechRecognitionCtor();
      if (SpeechCtor) {
        try {
          const speech = new SpeechCtor();
          speech.lang = typeof document !== "undefined" && document.documentElement.lang === "en" ? "en-US" : "vi-VN";
          speech.continuous = true;
          speech.interimResults = true;
          speech.onresult = (event) => {
            const parts: string[] = [];
            for (let i = 0; i < event.results.length; i += 1) {
              const seg = event.results[i]?.[0]?.transcript ?? "";
              if (seg.trim()) parts.push(seg.trim());
            }
            liveTranscriptRef.current = parts.join(" ").trim();
          };
          speech.onerror = () => {
            liveSpeechEndResolveRef.current?.();
          };
          speech.onend = () => {
            if (liveSpeechRecognitionRef.current === speech) {
              liveSpeechRecognitionRef.current = null;
            }
            liveSpeechEndResolveRef.current?.();
          };
          liveSpeechRecognitionRef.current = speech;
          speech.start();
        } catch {
          liveSpeechRecognitionRef.current = null;
        }
      }

      recorder.start(100);
      setIsRecordingVoice(true);
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      const denied =
        error instanceof DOMException &&
        (error.name === "NotAllowedError" || error.name === "PermissionDeniedError");
      setVoiceError(
        denied
          ? translateCurrentUiText("Cần cho phép truy cập micrô để ghi âm.")
          : error instanceof Error
            ? error.message
            : String(error),
      );
      if (voiceRecorderRef.current?.state !== "recording") {
        voiceRecorderRef.current = null;
        voiceStreamRef.current = null;
        setVoiceStream(null);
        voiceChunksRef.current = [];
      }
    } finally {
      if (isMountedRef.current) setIsStartingVoiceRecording(false);
    }
  }, [stopLiveSpeechRecognition]);

  return {
    isRecordingVoice,
    isStartingVoiceRecording,
    voiceRecordingSeconds,
    voiceError,
    setVoiceError,
    voiceStream,
    activeVoicePreview,
    voicePreviewAudioRef,
    updateVoicePreview,
    toggleVoiceRecording,
    sendCurrentRecording,
    discardCurrentRecording,
    sendVoicePreview,
    discardVoicePreview,
  };
}
