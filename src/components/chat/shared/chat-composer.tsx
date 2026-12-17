"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode, RefObject } from "react";
import { Icon } from "@/components/chat/shared/chat-icons";
import { LocalizedText } from "@/components/common/localized-text";
import { OpenMojiComposerInput } from "@/components/chat/messages/openmoji-text";
import { ReactionEmoji } from "@/components/chat/messages/reaction-emoji";
import { EMOJI_CATALOG } from "@/lib/chat/reaction-emoji-catalog";
import { formatMediaDuration } from "@/lib/chat/chat-utils";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import type { VoicePreviewDraft } from "@/hooks/chat/use-voice-recorder";

export function VoiceRecordingWaveform({ stream }: { stream: MediaStream | null }) {
  const [levels, setLevels] = useState<number[]>(() => Array.from({ length: 26 }, () => 0.1));

  useEffect(() => {
    if (!stream) return;
    let audioContext: AudioContext | null = null;
    let animationFrameId: number | null = null;

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      audioContext = new AudioCtx();
      if (audioContext.state === "suspended") {
        void audioContext.resume();
      }
      const source = audioContext.createMediaStreamSource(stream);
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.4;
      source.connect(analyser);

      const bufferLength = analyser.frequencyBinCount;
      const dataArray = new Uint8Array(bufferLength);
      const barCount = 26;
      const minimumUpdateInterval = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 240 : 80;
      let lastUpdateAt = 0;

      const renderFrame = (now: number) => {
        analyser.getByteFrequencyData(dataArray);
        if (now - lastUpdateAt >= minimumUpdateInterval) {
          lastUpdateAt = now;
          let total = 0;
          for (let i = 0; i < bufferLength; i++) total += dataArray[i];
          const avg = total / bufferLength / 255;
          const nextLevels = Array.from({ length: barCount }, (_, i) => {
            const distFromCenter = Math.abs(i - (barCount - 1) / 2) / ((barCount - 1) / 2);
            const centerWeight = Math.max(0, 1 - distFromCenter * 1.15);
            const binIndex = Math.floor((i / barCount) * bufferLength);
            const raw = (dataArray[binIndex] || 0) / 255;
            const level = Math.max(0.1, (raw * 0.75 + avg * 0.25) * centerWeight * 1.6);
            return Math.min(1, level);
          });
          setLevels(nextLevels);
        }
        animationFrameId = requestAnimationFrame(renderFrame);
      };

      animationFrameId = requestAnimationFrame(renderFrame);
    } catch {
      // AudioContext unavailable
    }

    return () => {
      if (animationFrameId !== null) cancelAnimationFrame(animationFrameId);
      if (audioContext && audioContext.state !== "closed") {
        void audioContext.close().catch(() => {});
      }
    };
  }, [stream]);

  return (
    <div className="flex h-8 min-w-0 flex-1 items-center justify-center gap-[3px] overflow-hidden px-1">
      {levels.map((level, index) => {
        const isDot = level <= 0.18;
        const height = isDot ? 3.5 : Math.max(4, Math.round(level * 22));
        return (
          <span
            className={`shrink-0 rounded-full transition-all duration-75 ${
              isDot ? "size-1 sm:size-1.5 bg-[var(--text-muted)]/45" : "w-1 bg-[var(--accent)]"
            }`}
            key={index}
            style={{
              height: isDot ? undefined : `${height}px`,
            }}
          />
        );
      })}
    </div>
  );
}

type ChatComposerProps = {
  conversationId: string | null;
  draft: string;
  disabled?: boolean;
  sendOnEnter: boolean;
  hasSendableContent?: boolean;
  onDraftChange: (draft: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onSelectFiles: (files: FileList | File[], isFolder?: boolean) => void;
  composerInputRef?: RefObject<HTMLDivElement | null>;
  isRecordingVoice: boolean;
  isStartingVoiceRecording: boolean;
  voiceRecordingSeconds: number;
  voiceStream: MediaStream | null;
  voiceError: string | null;
  setVoiceError: (error: string | null) => void;
  activeVoicePreview: VoicePreviewDraft | null;
  voicePreviewAudioRef: RefObject<HTMLAudioElement | null>;
  onUpdateVoicePreview: (
    targetConversationId: string,
    update: (preview: VoicePreviewDraft) => VoicePreviewDraft,
  ) => void;
  onToggleVoiceRecording: () => void;
  onSendCurrentRecording: () => void;
  onDiscardCurrentRecording: () => void;
  onSendVoicePreview: () => void;
  onDiscardVoicePreview: () => void;
  topSlot?: ReactNode;
  bottomSlot?: ReactNode;
  errorText?: string | null;
  className?: string;
  innerClassName?: string;
  compactEmojiGrid?: boolean;
};

export function ChatComposer({
  conversationId,
  draft,
  disabled = false,
  sendOnEnter,
  hasSendableContent,
  onDraftChange,
  onSubmit,
  onSelectFiles,
  composerInputRef,
  isRecordingVoice,
  isStartingVoiceRecording,
  voiceRecordingSeconds,
  voiceStream,
  voiceError,
  setVoiceError,
  activeVoicePreview,
  voicePreviewAudioRef,
  onUpdateVoicePreview,
  onToggleVoiceRecording,
  onSendCurrentRecording,
  onDiscardCurrentRecording,
  onSendVoicePreview,
  onDiscardVoicePreview,
  topSlot,
  bottomSlot,
  errorText,
  className = "",
  innerClassName = "",
  compactEmojiGrid = false,
}: ChatComposerProps) {
  const [openPopover, setOpenPopover] = useState<{
    kind: "attachment" | "emoji";
    conversationId: string;
  } | null>(null);

  const localInputRef = useRef<HTMLDivElement | null>(null);
  const mediaFileInputRef = useRef<HTMLInputElement | null>(null);
  const documentFileInputRef = useRef<HTMLInputElement | null>(null);
  const folderFileInputRef = useRef<HTMLInputElement | null>(null);
  const attachmentMenuRef = useRef<HTMLDivElement | null>(null);
  const attachmentButtonRef = useRef<HTMLButtonElement | null>(null);
  const emojiPickerRef = useRef<HTMLDivElement | null>(null);
  const emojiPickerButtonRef = useRef<HTMLButtonElement | null>(null);

  const activeInputRef = composerInputRef ?? localInputRef;
  const isDisabled = disabled || !conversationId;
  const canSend = hasSendableContent ?? draft.trim().length > 0;
  const combinedError = errorText || voiceError;
  const isAttachmentMenuOpen =
    Boolean(conversationId) &&
    openPopover?.kind === "attachment" &&
    openPopover.conversationId === conversationId;
  const isEmojiPickerOpen =
    Boolean(conversationId) &&
    openPopover?.kind === "emoji" &&
    openPopover.conversationId === conversationId;

  useEffect(() => {
    if (!isAttachmentMenuOpen && !isEmojiPickerOpen) return;
    function handlePointerDown(event: PointerEvent) {
      const target = event.target as Node | null;
      if (!target) return;
      if (
        isAttachmentMenuOpen &&
        !attachmentMenuRef.current?.contains(target) &&
        !attachmentButtonRef.current?.contains(target)
      ) {
        setOpenPopover(null);
      }
      if (
        isEmojiPickerOpen &&
        !emojiPickerRef.current?.contains(target) &&
        !emojiPickerButtonRef.current?.contains(target)
      ) {
        setOpenPopover(null);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpenPopover(null);
      }
    }
    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isAttachmentMenuOpen, isEmojiPickerOpen]);

  function handleInsertEmoji(emoji: string) {
    onDraftChange(`${draft}${emoji}`);
    activeInputRef.current?.focus({ preventScroll: true });
  }

  return (
    <footer
      className={`chat-composer-shell shrink-0 bg-[var(--surface-panel)] ${className}`}
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <div className={`chat-composer-inner ${innerClassName}`}>
        {topSlot}
        <form
          className="relative"
          onSubmit={(event) => {
            if (isRecordingVoice) {
              event.preventDefault();
              onSendCurrentRecording();
              return;
            }
            if (activeVoicePreview) {
              event.preventDefault();
              onSendVoicePreview();
              return;
            }
            onSubmit(event);
          }}
        >
          <input
            accept="image/*,video/*,.mp4,.mov,.m4v,.webm,.3gp,.mkv,.ts,.mts"
            className="sr-only"
            multiple
            onChange={(event) => {
              const files = event.currentTarget.files;
              if (files && files.length > 0) onSelectFiles(files, false);
              event.currentTarget.value = "";
            }}
            ref={mediaFileInputRef}
            tabIndex={-1}
            type="file"
          />
          <input
            accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.rtf,.zip,.rar,.7z,.tar,.gz,.json,.xml,.html,.css,.js,.ts,.php,.py,.c,.cpp,.h,.java,.sh,.bat,.md,.sql,.mp4,.mov,.webm,.mkv,.m4v,application/*,text/*,video/*"
            aria-label={translateCurrentUiText("Đính kèm tệp tài liệu và dữ liệu")}
            className="sr-only"
            multiple
            onChange={(event) => {
              const files = event.currentTarget.files;
              if (files && files.length > 0) onSelectFiles(files, false);
              event.currentTarget.value = "";
            }}
            ref={documentFileInputRef}
            tabIndex={-1}
            type="file"
          />
          <input
            aria-label={translateCurrentUiText("Chọn thư mục cần gửi")}
            className="sr-only"
            multiple
            onChange={(event) => {
              const files = event.currentTarget.files;
              if (files && files.length > 0) onSelectFiles(files, true);
              event.currentTarget.value = "";
            }}
            ref={(input) => {
              folderFileInputRef.current = input;
              input?.setAttribute("webkitdirectory", "");
              input?.setAttribute("directory", "");
            }}
            tabIndex={-1}
            type="file"
          />

          {isRecordingVoice ? (
            <div className="voice-composer flex h-[54px] w-full min-w-0 items-center justify-between gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-1.5 py-1.5 text-[var(--foreground)]">
              <button
                aria-label={translateCurrentUiText("Hủy ghi âm")}
                className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--status-error)]/15 text-[var(--status-error)] transition-colors hover:bg-[var(--status-error)]/25 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={onDiscardCurrentRecording}
                title={translateCurrentUiText("Hủy ghi âm")}
                type="button"
              >
                <Icon className="size-5" name="trash" />
              </button>

              <span className="hidden shrink-0 items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] sm:flex">
                <span aria-hidden="true" className="voice-recording-dot size-2 rounded-full bg-[var(--status-error)]" />
                <LocalizedText text="Đang ghi" />
              </span>

              <VoiceRecordingWaveform stream={voiceStream} />

              <span
                aria-label={translateCurrentUiText("Thời lượng ghi âm")}
                aria-live="off"
                className="shrink-0 rounded-lg bg-[var(--surface-elevated)] px-2 py-1 font-mono text-xs font-semibold tabular-nums text-[var(--foreground)] sm:text-sm"
              >
                {formatMediaDuration(voiceRecordingSeconds)}
              </span>

              <button
                aria-label={translateCurrentUiText("Dừng ghi âm để nghe lại")}
                className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--composer-accent)] text-[var(--bubble-sent-text)] transition-colors hover:bg-[var(--composer-accent-hover)] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                data-tooltip={translateCurrentUiText("Dừng và nghe lại")}
                onClick={onToggleVoiceRecording}
                title={translateCurrentUiText("Dừng và nghe lại")}
                type="button"
              >
                <span aria-hidden="true" className="size-3 rounded-[2px] bg-current" />
              </button>
            </div>
          ) : activeVoicePreview ? (
            <div className="voice-composer flex h-[54px] w-full min-w-0 items-center justify-between gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-1.5 py-1.5 text-[var(--foreground)]">
              <button
                aria-label={translateCurrentUiText("Hủy bản ghi âm")}
                className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--status-error)]/15 text-[var(--status-error)] transition-colors hover:bg-[var(--status-error)]/25 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={onDiscardVoicePreview}
                title={translateCurrentUiText("Hủy bản ghi âm")}
                type="button"
              >
                <Icon className="size-5" name="trash" />
              </button>

              <button
                aria-label={translateCurrentUiText(
                  activeVoicePreview.isPlaying ? "Tạm dừng nghe thử" : "Nghe lại tin nhắn thoại",
                )}
                className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)] text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={() => {
                  const audio = voicePreviewAudioRef.current;
                  if (!audio) return;
                  if (activeVoicePreview.isPlaying) {
                    audio.pause();
                    return;
                  }
                  const maxDuration = activeVoicePreview.duration || audio.duration || 0;
                  if (audio.ended || (maxDuration > 0 && audio.currentTime >= maxDuration - 0.2)) {
                    try {
                      audio.currentTime = 0;
                    } catch {
                      audio.load();
                    }
                  }
                  void audio
                    .play()
                    .catch(() =>
                      setVoiceError(translateCurrentUiText("Không phát được bản ghi. Hãy thử ghi âm lại.")),
                    );
                }}
                title={translateCurrentUiText(activeVoicePreview.isPlaying ? "Tạm dừng nghe thử" : "Nghe lại")}
                type="button"
              >
                <Icon className="size-[18px]" name={activeVoicePreview.isPlaying ? "pause" : "replay"} />
              </button>

              <audio
                aria-label={translateCurrentUiText("Nghe thử tin nhắn thoại")}
                className="sr-only"
                onDurationChange={(event) => {
                  const duration = event.currentTarget?.duration ?? voicePreviewAudioRef.current?.duration ?? 0;
                  if (Number.isFinite(duration) && duration > 0 && conversationId) {
                    onUpdateVoicePreview(conversationId, (preview) => ({ ...preview, duration }));
                  }
                }}
                onEnded={() => {
                  if (conversationId) {
                    onUpdateVoicePreview(conversationId, (preview) => ({
                      ...preview,
                      isPlaying: false,
                      currentTime: 0,
                    }));
                  }
                }}
                onLoadedMetadata={(event) => {
                  const audio = event.currentTarget;
                  if (!audio || !conversationId) return;
                  const duration = audio.duration;
                  if (Number.isFinite(duration) && duration > 0) {
                    onUpdateVoicePreview(conversationId, (preview) => ({
                      ...preview,
                      duration: preview.duration || duration,
                    }));
                  }
                }}
                onPause={() => {
                  if (conversationId) {
                    onUpdateVoicePreview(conversationId, (preview) => ({ ...preview, isPlaying: false }));
                  }
                }}
                onPlay={() => {
                  if (conversationId) {
                    onUpdateVoicePreview(conversationId, (preview) => ({ ...preview, isPlaying: true }));
                  }
                }}
                onTimeUpdate={(event) => {
                  const audio = voicePreviewAudioRef.current;
                  const currentTime = event.currentTarget?.currentTime ?? audio?.currentTime ?? 0;
                  if (conversationId) {
                    onUpdateVoicePreview(conversationId, (preview) => ({
                      ...preview,
                      currentTime,
                      duration:
                        preview.duration ||
                        (audio?.duration && Number.isFinite(audio.duration) ? audio.duration : preview.duration),
                    }));
                  }
                }}
                preload="auto"
                ref={voicePreviewAudioRef}
                src={activeVoicePreview.url}
              />

              <div
                aria-label={translateCurrentUiText("Tiến trình nghe thử")}
                aria-valuemax={Math.round(activeVoicePreview.duration || 1)}
                aria-valuemin={0}
                aria-valuenow={Math.round(activeVoicePreview.currentTime)}
                className="relative flex h-2 min-w-0 flex-1 cursor-pointer items-center overflow-hidden rounded-full bg-[var(--border-subtle)]"
                onClick={(event) => {
                  const audio = voicePreviewAudioRef.current;
                  if (!audio) return;
                  const rect = event.currentTarget.getBoundingClientRect();
                  const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
                  const total = activeVoicePreview.duration || audio.duration || 0;
                  if (total > 0) {
                    const target = ratio * total;
                    try {
                      audio.currentTime = target;
                    } catch {
                      // Ignore seek errors
                    }
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                  event.preventDefault();
                  const audio = voicePreviewAudioRef.current;
                  if (!audio) return;
                  const total = activeVoicePreview.duration || audio.duration || 0;
                  if (total <= 0) return;
                  const change = event.key === "ArrowLeft" ? -3 : 3;
                  const nextTime = Math.max(0, Math.min(total, activeVoicePreview.currentTime + change));
                  try {
                    audio.currentTime = nextTime;
                  } catch {
                    // Ignore seek errors
                  }
                  if (conversationId) {
                    onUpdateVoicePreview(conversationId, (preview) => ({ ...preview, currentTime: nextTime }));
                  }
                }}
                role="slider"
                tabIndex={0}
              >
                <span
                  aria-hidden="true"
                  className="h-full bg-[var(--accent)] transition-[width] duration-75"
                  style={{
                    width: `${Math.min(1, activeVoicePreview.currentTime / Math.max(activeVoicePreview.duration, 1)) * 100}%`,
                  }}
                />
              </div>

              <span
                aria-live="polite"
                className="shrink-0 px-1.5 font-mono text-xs font-semibold tabular-nums text-[var(--foreground)] sm:text-sm"
              >
                {formatMediaDuration(
                  activeVoicePreview.isPlaying
                    ? activeVoicePreview.currentTime
                    : activeVoicePreview.duration,
                )}
              </span>

              <button
                aria-label={translateCurrentUiText("Gửi tin nhắn thoại")}
                className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--composer-accent)] text-[var(--bubble-sent-text)] transition-colors hover:bg-[var(--composer-accent-hover)] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-45"
                disabled={isDisabled}
                onClick={onSendVoicePreview}
                title={translateCurrentUiText("Gửi tin nhắn thoại")}
                type="button"
              >
                <Icon className="size-4" name="send" />
              </button>
            </div>
          ) : (
            <div className="flex min-w-0 items-center gap-1 sm:gap-1.5">
              <div className="chat-composer-actions flex shrink-0 items-center">
                <button
                  aria-label={translateCurrentUiText("Chọn ảnh hoặc video")}
                  className="chat-composer-action-btn relative grid place-items-center rounded-full text-[var(--composer-accent)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--composer-accent-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-45"
                  data-tooltip={translateCurrentUiText("Đính kèm ảnh hoặc video")}
                  disabled={isDisabled}
                  onClick={() => {
                    setOpenPopover(null);
                    mediaFileInputRef.current?.click();
                  }}
                  type="button"
                >
                  <Icon className="chat-composer-action-icon" name="image-stack" />
                </button>

                <div className="relative">
                  <button
                    aria-expanded={isAttachmentMenuOpen}
                    aria-haspopup="menu"
                    aria-label={translateCurrentUiText("Đính kèm tệp hoặc thư mục")}
                    className="chat-composer-action-btn relative grid place-items-center rounded-full text-[var(--composer-accent)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--composer-accent-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-45"
                    data-tooltip={translateCurrentUiText("Đính kèm tệp")}
                    disabled={isDisabled}
                    onClick={() =>
                      setOpenPopover((current) =>
                        conversationId &&
                        current?.kind === "attachment" &&
                        current.conversationId === conversationId
                          ? null
                          : conversationId
                            ? { kind: "attachment", conversationId }
                            : null,
                      )
                    }
                    ref={attachmentButtonRef}
                    type="button"
                  >
                    <Icon className="chat-composer-action-icon" name="paperclip-bold" />
                  </button>
                  {isAttachmentMenuOpen ? (
                    <div
                      className="absolute bottom-[calc(100%+0.65rem)] left-0 z-40 flex w-[min(15rem,calc(100vw-2rem))] flex-col gap-1 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-1.5 shadow-2xl"
                      ref={attachmentMenuRef}
                      role="menu"
                    >
                      <button
                        className="flex items-center gap-3 rounded-xl px-3 py-2 text-left text-sm text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)]"
                        onClick={() => {
                          setOpenPopover(null);
                          documentFileInputRef.current?.click();
                        }}
                        role="menuitem"
                        type="button"
                      >
                        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[var(--accent)]/15 text-[var(--accent)]">
                          <Icon className="size-4" name="file" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium">
                            <LocalizedText text="Đính kèm tệp" />
                          </span>
                          <span className="block truncate text-[11px] text-[var(--text-secondary)]">
                            Doc, Excel, PDF, ZIP...
                          </span>
                        </span>
                      </button>
                      <button
                        className="flex items-center gap-3 rounded-xl px-3 py-2 text-left text-sm text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)]"
                        onClick={() => {
                          setOpenPopover(null);
                          folderFileInputRef.current?.click();
                        }}
                        role="menuitem"
                        type="button"
                      >
                        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[var(--accent)]/15 text-[var(--accent)]">
                          <Icon className="size-4" name="folder" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium">
                            <LocalizedText text="Gửi thư mục" />
                          </span>
                          <span className="block truncate text-[11px] text-[var(--text-secondary)]">
                            <LocalizedText text="Tải lên cả thư mục" />
                          </span>
                        </span>
                      </button>
                    </div>
                  ) : null}
                </div>

                <button
                  aria-label={translateCurrentUiText(
                    isStartingVoiceRecording ? "Đang bật micrô" : "Ghi âm tin nhắn thoại",
                  )}
                  className="chat-composer-action-btn relative grid place-items-center rounded-full text-[var(--composer-accent)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--composer-accent-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-45"
                  data-tooltip={translateCurrentUiText(
                    isStartingVoiceRecording ? "Đang bật micrô" : "Ghi âm tin nhắn thoại",
                  )}
                  disabled={isStartingVoiceRecording || isDisabled}
                  onClick={() => {
                    setOpenPopover(null);
                    onToggleVoiceRecording();
                  }}
                  type="button"
                >
                  <Icon className="chat-composer-action-icon" name="composer-mic" />
                </button>
              </div>

              <div className="chat-composer-pill relative flex min-w-0 flex-1 items-end rounded-full border border-[var(--border-subtle)] bg-[var(--surface-input)] transition-colors focus-within:border-[var(--border-strong)]">
                {isEmojiPickerOpen ? (
                  <div
                    aria-label={translateCurrentUiText("Chọn biểu tượng cảm xúc")}
                    className={`absolute bottom-[calc(100%+0.65rem)] right-0 z-40 grid max-h-[min(22rem,50dvh)] overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2 shadow-2xl ${
                      compactEmojiGrid
                        ? "w-[min(15.5rem,calc(100vw-2rem))] grid-cols-5 gap-1"
                        : "w-[min(19rem,calc(100vw-1.5rem))] grid-cols-5 gap-1 sm:grid-cols-6"
                    }`}
                    ref={emojiPickerRef}
                    role="dialog"
                  >
                    {EMOJI_CATALOG.map(({ emoji, name }) => (
                      <button
                        aria-label={`${translateCurrentUiText("Chèn")} ${name}`}
                        className="grid size-8 place-items-center rounded-lg transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] sm:size-9"
                        key={emoji}
                        onClick={() => handleInsertEmoji(emoji)}
                        type="button"
                      >
                        <ReactionEmoji emoji={emoji} size={compactEmojiGrid ? 22 : 27} />
                      </button>
                    ))}
                  </div>
                ) : null}

                <button
                  aria-expanded={isEmojiPickerOpen}
                  aria-label={translateCurrentUiText("Chọn biểu tượng cảm xúc")}
                  className="chat-composer-smile-btn relative order-2 grid shrink-0 place-items-center rounded-full text-[var(--composer-accent)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--composer-accent-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-45"
                  data-tooltip={translateCurrentUiText("Chọn biểu tượng cảm xúc")}
                  disabled={isDisabled}
                  onClick={() =>
                    setOpenPopover((current) =>
                      conversationId &&
                      current?.kind === "emoji" &&
                      current.conversationId === conversationId
                        ? null
                        : conversationId
                          ? { kind: "emoji", conversationId }
                          : null,
                    )
                  }
                  ref={emojiPickerButtonRef}
                  type="button"
                >
                  <Icon className="chat-composer-smile-icon" name="smile" />
                </button>

                <OpenMojiComposerInput
                  ref={activeInputRef}
                  disabled={isDisabled}
                  draft={draft}
                  onDraftChange={onDraftChange}
                  onDropFiles={(files) => onSelectFiles(files, false)}
                  onEscape={() => setOpenPopover(null)}
                  onPasteFiles={(files) => onSelectFiles(files, false)}
                  sendOnEnter={sendOnEnter}
                />

                {canSend ? (
                  <button
                    aria-label={translateCurrentUiText("Gửi tin nhắn")}
                    className="chat-composer-send-btn relative order-3 grid shrink-0 place-items-center rounded-full bg-[var(--composer-accent)] text-[var(--bubble-sent-text)] transition-colors hover:bg-[var(--composer-accent-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:cursor-not-allowed disabled:bg-[var(--surface-elevated)] disabled:text-[var(--text-muted)]"
                    data-tooltip={translateCurrentUiText("Gửi tin nhắn")}
                    disabled={isDisabled}
                    onMouseDown={(event) => event.preventDefault()}
                    type="submit"
                  >
                    <Icon className="chat-composer-send-icon" name="send" />
                  </button>
                ) : null}
              </div>
            </div>
          )}
        </form>
        {bottomSlot}
        {combinedError ? (
          <p className="mt-1.5 text-xs text-[var(--status-error)]" role="alert">
            <LocalizedText text={combinedError} />
          </p>
        ) : null}
      </div>
    </footer>
  );
}
