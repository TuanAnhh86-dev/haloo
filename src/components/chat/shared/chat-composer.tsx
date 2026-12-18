"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode, RefObject } from "react";
import { Icon, type IconName } from "@/components/chat/shared/chat-icons";
import { ScheduleMessageDialog } from "@/components/chat/shared/schedule-message-dialog";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { LocalizedText } from "@/components/common/localized-text";
import { OpenMojiComposerInput } from "@/components/chat/messages/openmoji-text";
import { ReactionEmoji } from "@/components/chat/messages/reaction-emoji";
import { EMOJI_CATALOG } from "@/lib/chat/reaction-emoji-catalog";
import { formatMediaDuration } from "@/lib/chat/chat-utils";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import type { VoicePreviewDraft } from "@/hooks/chat/use-voice-recorder";
import type { UserProfile } from "@/types/chat";

type SlashCommandOption = {
  id: "spoiler" | "once" | "silent" | "schedule" | "poll" | "blur";
  command: string;
  label: string;
  description: string;
  icon: IconName;
};

function parseSilentDraft(rawDraft: string) {
  const match = /^\s*\/silent(?:\s+([\s\S]*))?$/i.exec(rawDraft);
  if (!match) {
    return { isSilentCommand: false, cleanBody: rawDraft };
  }
  return {
    isSilentCommand: true,
    cleanBody: (match[1] ?? "").trimStart(),
  };
}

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
  hasAttachments?: boolean;
  onDraftChange: (draft: string) => void;
  onSubmit: (
    event: FormEvent<HTMLFormElement>,
    options?: {
      isSpoiler?: boolean;
      isSilent?: boolean;
      isViewOnce?: boolean;
      overrideBody?: string;
    },
  ) => void;
  onScheduleMessage?: (params: {
    body: string;
    scheduledForIso: string;
    isSpoiler: boolean;
    isSilent: boolean;
    isViewOnce: boolean;
  }) => Promise<{ error: string | null }>;
  onSelectFiles: (
    files: FileList | File[],
    isFolder?: boolean,
    options?: { isSpoiler?: boolean; isSilent?: boolean; isViewOnce?: boolean },
  ) => void;
  clearFlagsOnSelectFiles?: boolean;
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
  onOpenPollCreator?: () => void;
  mentionMembers?: UserProfile[];
  currentUserId?: string | null;
  onTypingActivity?: (kind: "typing" | "recording" | "idle") => void;
  onTogglePrivacyBlur?: () => void;
  isPrivacyBlurActive?: boolean;
};

export function ChatComposer({
  conversationId,
  draft,
  disabled = false,
  sendOnEnter,
  hasSendableContent,
  hasAttachments,
  onDraftChange,
  onSubmit,
  onScheduleMessage,
  onSelectFiles,
  clearFlagsOnSelectFiles = false,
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
  onOpenPollCreator,
  mentionMembers = [],
  currentUserId = null,
  onTypingActivity,
  onTogglePrivacyBlur,
  isPrivacyBlurActive = false,
}: ChatComposerProps) {
  const [openPopover, setOpenPopover] = useState<{
    kind: "attachment" | "emoji" | "silent-send" | "schedule";
    conversationId: string;
  } | null>(null);
  const [slashFlagsByConv, setSlashFlagsByConv] = useState<
    Record<string, { spoiler: boolean; viewOnce: boolean }>
  >({});
  const [slashSelectedIndex, setSlashSelectedIndex] = useState(0);
  const [mentionSelectedIndex, setMentionSelectedIndex] = useState(0);
  const [scheduleInitialBody, setScheduleInitialBody] = useState("");
  const [scheduleInitialSilent, setScheduleInitialSilent] = useState(false);

  const formRef = useRef<HTMLFormElement | null>(null);
  const forcedSilentSendRef = useRef(false);
  const sendLongPressTimerRef = useRef<number | null>(null);
  const suppressNextSendClickRef = useRef(false);
  const localInputRef = useRef<HTMLDivElement | null>(null);
  const mediaFileInputRef = useRef<HTMLInputElement | null>(null);
  const documentFileInputRef = useRef<HTMLInputElement | null>(null);
  const folderFileInputRef = useRef<HTMLInputElement | null>(null);
  const attachmentMenuRef = useRef<HTMLDivElement | null>(null);
  const attachmentButtonRef = useRef<HTMLButtonElement | null>(null);
  const emojiPickerRef = useRef<HTMLDivElement | null>(null);
  const emojiPickerButtonRef = useRef<HTMLButtonElement | null>(null);
  const silentMenuRef = useRef<HTMLDivElement | null>(null);
  const sendButtonRef = useRef<HTMLButtonElement | null>(null);

  const activeInputRef = composerInputRef ?? localInputRef;
  const isDisabled = disabled || !conversationId;
  const parsedSilent = useMemo(() => parseSilentDraft(draft), [draft]);
  const isSilentActive = parsedSilent.isSilentCommand;
  const canSend =
    hasAttachments !== undefined
      ? Boolean(parsedSilent.cleanBody.trim() || hasAttachments)
      : (hasSendableContent ?? parsedSilent.cleanBody.trim().length > 0);
  const combinedError = errorText || voiceError;
  const activeFlags = conversationId
    ? (slashFlagsByConv[conversationId] ?? { spoiler: false, viewOnce: false })
    : { spoiler: false, viewOnce: false };
  const isSpoilerActive = activeFlags.spoiler;
  const isViewOnceActive = activeFlags.viewOnce;

  const isAttachmentMenuOpen =
    Boolean(conversationId) &&
    openPopover?.kind === "attachment" &&
    openPopover.conversationId === conversationId;
  const isEmojiPickerOpen =
    Boolean(conversationId) &&
    openPopover?.kind === "emoji" &&
    openPopover.conversationId === conversationId;
  const isSilentMenuOpen =
    Boolean(conversationId) &&
    openPopover?.kind === "silent-send" &&
    openPopover.conversationId === conversationId;
  const isScheduleOpen =
    Boolean(conversationId) &&
    openPopover?.kind === "schedule" &&
    openPopover.conversationId === conversationId;

  const slashQuery = useMemo(() => {
    const trimmed = draft.trimStart();
    if (!trimmed.startsWith("/") || trimmed.includes("\n")) return null;
    const match = /^\/([a-zA-Z0-9_-]*)$/.exec(trimmed);
    return match ? match[1].toLocaleLowerCase("vi") : null;
  }, [draft]);

  const slashCommands = useMemo(() => {
    if (slashQuery === null) return [];
    const items: SlashCommandOption[] = [
      {
        id: "spoiler",
        command: "/spoiler",
        label: "Tin nhắn ẩn",
        description: "Che nội dung, chỉ mở 1 lần",
        icon: "sparkles",
      },
      {
        id: "once",
        command: "/once",
        label: "Đọc 1 lần",
        description: "Biến mất sau khi người nhận xem",
        icon: "view-once",
      },
      {
        id: "silent",
        command: "/silent",
        label: "Gửi im lặng",
        description: "Gõ /silent + nội dung, không thông báo",
        icon: "bell-off",
      },
      ...(onScheduleMessage
        ? [
            {
              id: "schedule" as const,
              command: "/schedule",
              label: "Hẹn giờ gửi",
              description: "Chọn thời gian tự động gửi",
              icon: "clock" as const,
            },
          ]
        : []),
      ...(onOpenPollCreator
        ? [
            {
              id: "poll" as const,
              command: "/poll",
              label: "Bình chọn nhóm",
              description: "Tạo câu hỏi bình chọn nhanh",
              icon: "poll" as const,
            },
          ]
        : []),
      ...(onTogglePrivacyBlur
        ? [
            {
              id: "blur" as const,
              command: "/blur",
              label: isPrivacyBlurActive ? "Tắt chế độ riêng tư" : "Che màn hình",
              description: "Chế độ riêng tư nhanh (Ctrl+Shift+X)",
              icon: "blur" as const,
            },
          ]
        : []),
    ];
    return items.filter(
      (item) =>
        item.id.includes(slashQuery) ||
        item.command.slice(1).includes(slashQuery),
    );
  }, [isPrivacyBlurActive, onOpenPollCreator, onScheduleMessage, onTogglePrivacyBlur, slashQuery]);

  const isSlashMenuOpen = !isDisabled && slashQuery !== null && slashCommands.length > 0;
  const clampedSlashIndex = isSlashMenuOpen
    ? Math.min(slashSelectedIndex, slashCommands.length - 1)
    : 0;

  const mentionMatch = useMemo(() => {
    if (isDisabled || isSlashMenuOpen || mentionMembers.length === 0) return null;
    const match = /(?:^|[\s(\[{])@([^\s@\n]{0,24})$/.exec(draft);
    if (!match) return null;
    const query = match[1].toLocaleLowerCase("vi");
    const candidates = mentionMembers.filter((member) => {
      if (!member.id || member.id === currentUserId) return false;
      if (!query) return true;
      return (
        member.display_name.toLocaleLowerCase("vi").includes(query) ||
        Boolean(member.username?.toLocaleLowerCase("vi").includes(query))
      );
    });
    if (candidates.length === 0) return null;
    return {
      query,
      tokenLength: match[1].length + 1,
      candidates: candidates.slice(0, 8),
    };
  }, [currentUserId, draft, isDisabled, isSlashMenuOpen, mentionMembers]);

  const isMentionMenuOpen = Boolean(mentionMatch);
  const clampedMentionIndex = isMentionMenuOpen && mentionMatch
    ? Math.min(mentionSelectedIndex, mentionMatch.candidates.length - 1)
    : 0;

  const setConversationSlashFlag = useCallback(
    (key: "spoiler" | "viewOnce", value: boolean) => {
      if (!conversationId) return;
      setSlashFlagsByConv((prev) => {
        const current = prev[conversationId] ?? { spoiler: false, viewOnce: false };
        const next = {
          spoiler: key === "spoiler" ? value : value ? false : current.spoiler,
          viewOnce: key === "viewOnce" ? value : value ? false : current.viewOnce,
        };
        return {
          ...prev,
          [conversationId]: next,
        };
      });
    },
    [conversationId],
  );

  const openSchedulePicker = useCallback(
    (initialBody: string, initialSilent = false) => {
      if (!conversationId) return;
      setScheduleInitialBody(initialBody);
      setScheduleInitialSilent(initialSilent);
      setOpenPopover({ kind: "schedule", conversationId });
    },
    [conversationId],
  );

  const focusInputAtEnd = useCallback(() => {
    window.requestAnimationFrame(() => {
      const el = activeInputRef.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      const selection = window.getSelection();
      if (!selection) return;
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      selection.removeAllRanges();
      selection.addRange(range);
    });
  }, [activeInputRef]);

  const executeSlashCommand = useCallback(
    (commandId: "spoiler" | "once" | "silent" | "schedule" | "poll" | "blur") => {
      setSlashSelectedIndex(0);
      if (commandId === "spoiler") {
        onDraftChange("");
        setConversationSlashFlag("spoiler", true);
        activeInputRef.current?.focus({ preventScroll: true });
      } else if (commandId === "once") {
        onDraftChange("");
        setConversationSlashFlag("viewOnce", true);
        activeInputRef.current?.focus({ preventScroll: true });
      } else if (commandId === "silent") {
        onDraftChange("/silent ");
        focusInputAtEnd();
      } else if (commandId === "schedule") {
        const initial = slashQuery === null
          ? draft.replace(/^\/schedule\b\s*/i, "").trim()
          : "";
        openSchedulePicker(initial, false);
      } else if (commandId === "poll") {
        onDraftChange("");
        onOpenPollCreator?.();
      } else if (commandId === "blur") {
        onDraftChange("");
        onTogglePrivacyBlur?.();
        activeInputRef.current?.focus({ preventScroll: true });
      }
    },
    [activeInputRef, draft, focusInputAtEnd, onDraftChange, onOpenPollCreator, onTogglePrivacyBlur, openSchedulePicker, setConversationSlashFlag, slashQuery],
  );

  const insertMentionCandidate = useCallback(
    (member: UserProfile) => {
      if (!mentionMatch) return;
      const prefix = draft.slice(0, draft.length - mentionMatch.tokenLength);
      onDraftChange(`${prefix}@${member.display_name} `);
      setMentionSelectedIndex(0);
      focusInputAtEnd();
    },
    [draft, focusInputAtEnd, mentionMatch, onDraftChange],
  );

  useEffect(() => {
    if (!onTypingActivity || isDisabled) return;

    if (isRecordingVoice) {
      onTypingActivity("recording");
      const intervalId = window.setInterval(() => {
        onTypingActivity("recording");
      }, 2200);
      return () => {
        window.clearInterval(intervalId);
      };
    }

    const trimmed = draft.trim();
    if (!trimmed || draft.trimStart().startsWith("/")) {
      onTypingActivity("idle");
      return;
    }

    const debounceTimer = window.setTimeout(() => {
      onTypingActivity("typing");
    }, 350);
    const idleTimer = window.setTimeout(() => {
      onTypingActivity("idle");
    }, 2800);

    return () => {
      window.clearTimeout(debounceTimer);
      window.clearTimeout(idleTimer);
    };
  }, [draft, isDisabled, isRecordingVoice, onTypingActivity]);

  const clearActiveConversationFlags = useCallback(() => {
    if (!conversationId) return;
    setSlashFlagsByConv((prev) => {
      if (!prev[conversationId]) return prev;
      const next = { ...prev };
      delete next[conversationId];
      return next;
    });
  }, [conversationId]);

  const dispatchPickedFiles = useCallback(
    (files: FileList | File[], isFolder = false) => {
      onSelectFiles(files, isFolder, {
        isSpoiler: isViewOnceActive ? false : isSpoilerActive,
        isSilent: isSilentActive,
        isViewOnce: isViewOnceActive,
      });
      if (clearFlagsOnSelectFiles) {
        clearActiveConversationFlags();
        if (isSilentActive && !parsedSilent.cleanBody.trim()) {
          onDraftChange("");
        }
      }
    },
    [
      clearActiveConversationFlags,
      clearFlagsOnSelectFiles,
      isSilentActive,
      isSpoilerActive,
      isViewOnceActive,
      onDraftChange,
      onSelectFiles,
      parsedSilent.cleanBody,
    ],
  );

  useEffect(() => {
    return () => {
      if (sendLongPressTimerRef.current !== null) {
        window.clearTimeout(sendLongPressTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isAttachmentMenuOpen && !isEmojiPickerOpen && !isSilentMenuOpen && !isScheduleOpen) return;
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
      if (
        isSilentMenuOpen &&
        !silentMenuRef.current?.contains(target) &&
        !sendButtonRef.current?.contains(target)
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
  }, [isAttachmentMenuOpen, isEmojiPickerOpen, isScheduleOpen, isSilentMenuOpen]);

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
        {(isSpoilerActive || isViewOnceActive) && !isRecordingVoice && !activeVoicePreview ? (
          <div className="mb-1.5 flex flex-wrap items-center gap-1.5 px-1">
            {isSpoilerActive ? (
              <button
                aria-label={translateCurrentUiText("Tắt chế độ Spoiler")}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent)]/25 bg-[var(--accent)]/12 px-2.5 py-0.5 text-[11px] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={() => setConversationSlashFlag("spoiler", false)}
                type="button"
              >
                <Icon className="size-3 text-[var(--accent)]" name="sparkles" />
                <LocalizedText text="Tin nhắn ẩn" />
                <Icon className="size-3 text-[var(--text-secondary)]" name="close" />
              </button>
            ) : null}
            {isViewOnceActive ? (
              <button
                aria-label={translateCurrentUiText("Tắt chế độ đọc 1 lần")}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent)]/25 bg-[var(--accent)]/12 px-2.5 py-0.5 text-[11px] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={() => setConversationSlashFlag("viewOnce", false)}
                type="button"
              >
                <Icon className="size-3 text-[var(--accent)]" name="view-once" />
                <LocalizedText text="Đọc 1 lần" />
                <Icon className="size-3 text-[var(--text-secondary)]" name="close" />
              </button>
            ) : null}
          </div>
        ) : null}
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
            const scheduleCommand = /^\/schedule(?:\s+([\s\S]*))?$/i.exec(draft.trim());
            if (scheduleCommand && onScheduleMessage) {
              event.preventDefault();
              openSchedulePicker(scheduleCommand[1]?.trim() ?? "", false);
              return;
            }
            if (parsedSilent.isSilentCommand && !parsedSilent.cleanBody.trim() && !hasAttachments) {
              event.preventDefault();
              focusInputAtEnd();
              return;
            }
            const useSilent = forcedSilentSendRef.current || isSilentActive;
            forcedSilentSendRef.current = false;
            onSubmit(event, {
              isSpoiler: isViewOnceActive ? false : isSpoilerActive,
              isSilent: useSilent,
              isViewOnce: isViewOnceActive,
              overrideBody: parsedSilent.isSilentCommand ? parsedSilent.cleanBody : undefined,
            });
            onTypingActivity?.("idle");
            if (conversationId) {
              setSlashFlagsByConv((prev) => {
                if (!prev[conversationId]) return prev;
                const next = { ...prev };
                delete next[conversationId];
                return next;
              });
            }
            setOpenPopover(null);
          }}
          ref={formRef}
        >
          {isMentionMenuOpen && mentionMatch ? (
            <div
              aria-label={translateCurrentUiText("Nhắc tên thành viên")}
              className="chat-scrollbar absolute bottom-[calc(100%+0.5rem)] left-0 z-50 max-h-[min(15rem,calc(var(--chat-mobile-viewport-height,100dvh)-9rem))] w-[min(20rem,calc(100vw-1.5rem))] max-w-full overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)]/98 p-1 shadow-xl backdrop-blur-md"
              role="listbox"
            >
              {mentionMatch.candidates.map((member, idx) => {
                const isSelected = idx === clampedMentionIndex;
                return (
                  <button
                    aria-selected={isSelected}
                    className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors ${
                      isSelected
                        ? "bg-[var(--active-surface)] text-[var(--foreground)]"
                        : "text-[var(--foreground)] hover:bg-[var(--surface-hover)]"
                    }`}
                    key={member.id}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => setMentionSelectedIndex(idx)}
                    onClick={() => insertMentionCandidate(member)}
                    role="option"
                    type="button"
                  >
                    <ProfileAvatar className="size-7 shrink-0 text-[10px]" profile={member} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-semibold text-[var(--foreground)]">
                        {member.display_name}
                      </span>
                      {member.username ? (
                        <span className="block truncate text-[11px] text-[var(--text-secondary)]">
                          @{member.username}
                        </span>
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {isSlashMenuOpen ? (
            <div
              aria-label={translateCurrentUiText("Lệnh nhanh")}
              className="chat-scrollbar absolute bottom-[calc(100%+0.5rem)] left-0 z-50 max-h-[min(16.5rem,calc(var(--chat-mobile-viewport-height,100dvh)-9rem))] w-[min(21.5rem,calc(100vw-1.5rem))] max-w-full overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)]/98 p-1 shadow-xl backdrop-blur-md"
              role="listbox"
            >
              {slashCommands.map((cmd, idx) => {
                const isSelected = idx === clampedSlashIndex;
                return (
                  <button
                    aria-selected={isSelected}
                    className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors ${
                      isSelected
                        ? "bg-[var(--active-surface)] text-[var(--foreground)]"
                        : "text-[var(--foreground)] hover:bg-[var(--surface-hover)]"
                    }`}
                    key={cmd.id}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => setSlashSelectedIndex(idx)}
                    onClick={() => executeSlashCommand(cmd.id)}
                    role="option"
                    type="button"
                  >
                    <span
                      className={`grid size-7 shrink-0 place-items-center rounded-full transition-colors ${
                        isSelected
                          ? "bg-[var(--accent)] text-[var(--accent-foreground)]"
                          : "bg-[var(--surface-elevated)] text-[var(--text-secondary)]"
                      }`}
                    >
                      <Icon className="size-3.5" name={cmd.icon} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-[13px] font-semibold leading-tight">
                          <LocalizedText text={cmd.label} />
                        </span>
                        <span className="shrink-0 rounded bg-[var(--surface-input)] px-1.5 py-px font-mono text-[10.5px] font-medium text-[var(--text-secondary)]">
                          {cmd.command}
                        </span>
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] leading-tight text-[var(--text-secondary)]">
                        <LocalizedText text={cmd.description} />
                      </span>
                    </span>
                    {isSelected ? (
                      <kbd className="hidden shrink-0 rounded border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)] sm:inline-block">
                        Enter
                      </kbd>
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : null}

          {onScheduleMessage ? (
            <ScheduleMessageDialog
              initialBody={scheduleInitialBody}
              initialSilent={scheduleInitialSilent}
              initialSpoiler={isSpoilerActive}
              initialViewOnce={isViewOnceActive}
              mode="create"
              onClose={() => setOpenPopover(null)}
              onSubmit={async (payload) => {
                const res = await onScheduleMessage(payload);
                if (!res.error) {
                  clearActiveConversationFlags();
                  onDraftChange("");
                }
                return res;
              }}
              open={isScheduleOpen}
            />
          ) : null}
          <input
            accept="image/*,video/*,.mp4,.mov,.m4v,.webm,.3gp,.mkv,.ts,.mts"
            className="sr-only"
            multiple
            onChange={(event) => {
              const files = event.currentTarget.files;
              if (files && files.length > 0) dispatchPickedFiles(files, false);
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
              if (files && files.length > 0) dispatchPickedFiles(files, false);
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
              if (files && files.length > 0) dispatchPickedFiles(files, true);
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

                <div className="flex min-w-0 flex-1 items-center">
                  <OpenMojiComposerInput
                    ref={activeInputRef}
                    disabled={isDisabled}
                    draft={draft}
                    onBeforeKeyDown={(event: ReactKeyboardEvent<HTMLDivElement>) => {
                      if (isMentionMenuOpen && mentionMatch && !event.nativeEvent.isComposing) {
                        if (event.key === "ArrowDown") {
                          event.preventDefault();
                          setMentionSelectedIndex((prev) => (prev + 1) % mentionMatch.candidates.length);
                          return true;
                        }
                        if (event.key === "ArrowUp") {
                          event.preventDefault();
                          setMentionSelectedIndex(
                            (prev) => (prev - 1 + mentionMatch.candidates.length) % mentionMatch.candidates.length,
                          );
                          return true;
                        }
                        if (event.key === "Enter" || event.key === "Tab") {
                          event.preventDefault();
                          const chosen = mentionMatch.candidates[clampedMentionIndex];
                          if (chosen) insertMentionCandidate(chosen);
                          return true;
                        }
                        if (event.key === "Escape") {
                          event.preventDefault();
                          onDraftChange(draft.slice(0, Math.max(0, draft.length - mentionMatch.tokenLength)));
                          setMentionSelectedIndex(0);
                          return true;
                        }
                      }
                      if (!isSlashMenuOpen || event.nativeEvent.isComposing) return false;
                      if (event.key === "ArrowDown") {
                        event.preventDefault();
                        setSlashSelectedIndex((prev) => (prev + 1) % slashCommands.length);
                        return true;
                      }
                      if (event.key === "ArrowUp") {
                        event.preventDefault();
                        setSlashSelectedIndex(
                          (prev) => (prev - 1 + slashCommands.length) % slashCommands.length,
                        );
                        return true;
                      }
                      if (event.key === "Enter" || event.key === "Tab") {
                        event.preventDefault();
                        const chosen = slashCommands[clampedSlashIndex];
                        if (chosen) executeSlashCommand(chosen.id);
                        return true;
                      }
                      if (event.key === "Escape") {
                        event.preventDefault();
                        onDraftChange("");
                        setSlashSelectedIndex(0);
                        return true;
                      }
                      return false;
                    }}
                    onDraftChange={onDraftChange}
                    onDropFiles={(files) => dispatchPickedFiles(files, false)}
                    onEscape={() => setOpenPopover(null)}
                    onPasteFiles={(files) => dispatchPickedFiles(files, false)}
                    sendOnEnter={sendOnEnter}
                  />
                </div>

                {canSend ? (
                  <div className="relative order-3 flex shrink-0 items-center gap-1">
                    {isSilentMenuOpen ? (
                      <div
                        className="absolute bottom-[calc(100%+0.5rem)] right-0 z-50 w-48 max-w-[calc(100vw-1.5rem)] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-1 shadow-xl backdrop-blur-md"
                        ref={silentMenuRef}
                        role="menu"
                      >
                        <button
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)]"
                          onClick={() => {
                            setOpenPopover(null);
                            forcedSilentSendRef.current = true;
                            formRef.current?.requestSubmit();
                          }}
                          role="menuitem"
                          type="button"
                        >
                          <Icon className="size-3.5 text-[var(--accent)]" name="bell-off" />
                          <LocalizedText text="Gửi im lặng" />
                        </button>
                        {onScheduleMessage ? (
                          <button
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)]"
                            onClick={() => {
                              const initial = parsedSilent.cleanBody.trim();
                              openSchedulePicker(initial, parsedSilent.isSilentCommand);
                            }}
                            role="menuitem"
                            type="button"
                          >
                            <Icon className="size-3.5 text-[var(--accent)]" name="clock" />
                            <LocalizedText text="Hẹn giờ gửi" />
                          </button>
                        ) : null}
                      </div>
                    ) : null}

                    <button
                      aria-expanded={isSilentMenuOpen}
                      aria-haspopup="menu"
                      aria-label={translateCurrentUiText("Tùy chọn gửi")}
                      className="grid size-7 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-40"
                      disabled={isDisabled}
                      onClick={() => {
                        if (!conversationId) return;
                        setOpenPopover((prev) =>
                          prev?.kind === "silent-send" ? null : { kind: "silent-send", conversationId },
                        );
                      }}
                      onMouseDown={(event) => event.preventDefault()}
                      title={translateCurrentUiText("Tùy chọn gửi")}
                      type="button"
                    >
                      <Icon className="size-3.5" name="more" />
                    </button>

                    <button
                      aria-label={translateCurrentUiText(
                        isSilentActive ? "Gửi tin nhắn im lặng" : "Gửi tin nhắn",
                      )}
                      className="chat-composer-send-btn relative grid shrink-0 touch-manipulation select-none place-items-center rounded-full bg-[var(--composer-accent)] text-[var(--bubble-sent-text)] transition-colors hover:bg-[var(--composer-accent-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:cursor-not-allowed disabled:bg-[var(--surface-elevated)] disabled:text-[var(--text-muted)]"
                      data-tooltip={translateCurrentUiText(
                        isSilentActive ? "Gửi im lặng (Chuột phải để tùy chọn)" : "Gửi tin nhắn (Giữ hoặc chuột phải để gửi im lặng)",
                      )}
                      disabled={isDisabled}
                      onClick={(event) => {
                        if (suppressNextSendClickRef.current) {
                          suppressNextSendClickRef.current = false;
                          event.preventDefault();
                        }
                      }}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        if (conversationId) {
                          setOpenPopover({ kind: "silent-send", conversationId });
                        }
                      }}
                      onMouseDown={(event) => event.preventDefault()}
                      onPointerCancel={() => {
                        if (sendLongPressTimerRef.current !== null) {
                          window.clearTimeout(sendLongPressTimerRef.current);
                          sendLongPressTimerRef.current = null;
                        }
                      }}
                      onPointerDown={() => {
                        suppressNextSendClickRef.current = false;
                        if (sendLongPressTimerRef.current !== null) {
                          window.clearTimeout(sendLongPressTimerRef.current);
                        }
                        sendLongPressTimerRef.current = window.setTimeout(() => {
                          sendLongPressTimerRef.current = null;
                          suppressNextSendClickRef.current = true;
                          if (conversationId) {
                            setOpenPopover({ kind: "silent-send", conversationId });
                          }
                        }, 450);
                      }}
                      onPointerUp={() => {
                        if (sendLongPressTimerRef.current !== null) {
                          window.clearTimeout(sendLongPressTimerRef.current);
                          sendLongPressTimerRef.current = null;
                        }
                      }}
                      ref={sendButtonRef}
                      type="submit"
                    >
                      <Icon className="chat-composer-send-icon" name={isSilentActive ? "bell-off" : "send"} />
                    </button>
                  </div>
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
