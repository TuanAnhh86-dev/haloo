"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/chat/shared/chat-icons";
import { ReactionEmoji } from "@/components/chat/messages/reaction-emoji";
import { ReactionCustomizer } from "@/components/chat/messages/reaction-customizer";
import { useMessageReactions } from "@/lib/chat/message-reaction-store";
import type { ChatMessage } from "@/types/chat";

export function MessageActionMenu({
  message,
  isOpen,
  isOwn,
  isPinned,
  canUnpin,
  currentUserId,
  quickReactions,
  isSavingQuickReactions,
  quickReactionPreferencesError,
  onReply,
  onCopy,
  onSave,
  onForward,
  onSelectForForward,
  canSelectForBulk,
  onPin,
  onRecall,
  onDelete,
  onAddReaction,
  onChangeQuickReactions,
  onResetQuickReactions,
  onToggleMenu,
  onClose,
}: {
  message: ChatMessage;
  isOpen: boolean;
  isOwn: boolean;
  isPinned: boolean;
  canUnpin: boolean;
  currentUserId: string | null;
  quickReactions: string[];
  isSavingQuickReactions: boolean;
  quickReactionPreferencesError: string | null;
  onReply: () => void;
  onCopy: () => void;
  onSave: () => void;
  onForward: () => void;
  onSelectForForward: () => void;
  canSelectForBulk: boolean;
  onPin: () => void;
  onRecall: () => void;
  onDelete: () => void;
  onAddReaction: (emoji: string) => void;
  onChangeQuickReactions: (emojis: string[]) => void;
  onResetQuickReactions: () => void;
  onToggleMenu: () => void;
  onClose: () => void;
}) {
  const reactions = useMessageReactions(message.id);
  const selectedReactions = reactions
    .filter((reaction) => reaction.user_id === currentUserId)
    .map((reaction) => reaction.reaction_emoji);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuAnchorRef = useRef<HTMLDivElement>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const burstTimeoutRef = useRef<number | null>(null);
  const longPressTimeoutRef = useRef<number | null>(null);
  const didLongPressRef = useRef(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerPosition, setPickerPosition] = useState<{ left: number; top: number; maxHeight: number } | null>(null);
  const [isQuickReactionPickerOpen, setIsQuickReactionPickerOpen] = useState(false);
  const [isBursting, setIsBursting] = useState(false);
  const [burstId, setBurstId] = useState(0);
  const [selectedQuickReaction, setSelectedQuickReaction] = useState(quickReactions[0] ?? "👍");
  const isFolderMessage = Boolean(message.attachments?.some((attachment) => attachment.folder_name));
  const imageCount = message.attachments?.filter((attachment) => attachment.file_kind === "image").length ?? 0;
  const supportsSave = isFolderMessage || imageCount > 0;
  const supportsCopy = !supportsSave && Boolean(message.body);
  const saveLabel = isFolderMessage && imageCount > 0
    ? "Lưu tệp đính kèm"
    : imageCount > 1
      ? `Lưu ${imageCount} ảnh`
      : imageCount === 1
        ? "Lưu ảnh"
        : "Lưu thư mục";

  useEffect(() => {
    if (!isOpen && !pickerOpen && !isQuickReactionPickerOpen) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target;
      const interactionRegion = rootRef.current?.closest<HTMLElement>("[data-message-interaction]");
      if (
        target instanceof Node &&
        (interactionRegion?.contains(target) || pickerRef.current?.contains(target))
      ) return;
      setPickerOpen(false);
      setIsQuickReactionPickerOpen(false);
      onClose();
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setPickerOpen(false);
        if (isQuickReactionPickerOpen) {
          setIsQuickReactionPickerOpen(false);
          return;
        }
        onClose();
      }
    }
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen, pickerOpen, isQuickReactionPickerOpen, onClose]);

  useEffect(() => () => {
    if (burstTimeoutRef.current !== null) window.clearTimeout(burstTimeoutRef.current);
    if (longPressTimeoutRef.current !== null) window.clearTimeout(longPressTimeoutRef.current);
  }, []);

  if (message.local_send_state || message.recalled_at) return null;

  const toolbarPlacement = isOwn ? "right-full mr-1.5" : "left-full ml-1.5";
  const likePlacement = isOwn ? "left-[-12px]" : "right-[-12px]";
  const quickButtonEmoji = quickReactions.includes(selectedQuickReaction)
    ? selectedQuickReaction
    : quickReactions[0] ?? "👍";
  const reveal = "pointer-events-none opacity-0 group-hover/message:pointer-events-auto group-hover/message:opacity-100 group-focus-within/message:pointer-events-auto group-focus-within/message:opacity-100";

  function toggleActionsMenu() {
    const region = rootRef.current?.closest<HTMLElement>("[data-message-interaction]");
    const scroll = region?.closest<HTMLElement>("[data-message-scroll]");
    const anchor = menuAnchorRef.current?.querySelector("button");
    if (region && scroll && anchor) {
      const viewport = scroll.getBoundingClientRect();
      const rect = anchor.getBoundingClientRect();
      const spaceAbove = Math.max(0, rect.top - viewport.top - 8);
      const spaceBelow = Math.max(0, viewport.bottom - rect.bottom - 8);
      const placement = spaceBelow >= 280 || spaceBelow >= spaceAbove ? "below" : "above";
      const availableSpace = placement === "below" ? spaceBelow : spaceAbove;
      region.dataset.menuPlacement = placement;
      region.style.setProperty("--message-menu-max-height", `${Math.max(64, Math.min(352, availableSpace))}px`);
    }
    onToggleMenu();
  }

  function toggleEmojiPicker() {
    if (!pickerOpen) {
      const region = rootRef.current?.closest<HTMLElement>("[data-message-interaction]");
      const anchor = rootRef.current?.querySelector<HTMLButtonElement>("[data-message-quick-reaction]");
      if (region && anchor) {
        const rect = anchor.getBoundingClientRect();
        const viewportWidth = window.innerWidth;
        const width = Math.min(368, viewportWidth - 24);
        const availableAbove = Math.max(0, rect.top - 16);
        const maxHeight = Math.max(160, Math.min(560, availableAbove - 8));
        const left = Math.max(12, Math.min(rect.left + rect.width / 2 - width / 2, viewportWidth - width - 12));
        const top = Math.max(12, rect.top - maxHeight - 10);
        setPickerPosition({ left, top, maxHeight });
      }
    } else {
      setPickerPosition(null);
    }
    setPickerOpen((open) => !open);
  }

  function triggerQuickReaction(emoji = quickButtonEmoji) {
    setSelectedQuickReaction(emoji);
    const interaction = rootRef.current?.closest<HTMLElement>("[data-message-interaction]");
    if (interaction) {
      interaction.removeAttribute("data-reaction-flow");
      interaction.removeAttribute("data-reaction-hovered");
    }
    if (burstTimeoutRef.current !== null) window.clearTimeout(burstTimeoutRef.current);
    setBurstId((current) => current + 1);
    setIsBursting(true);
    burstTimeoutRef.current = window.setTimeout(() => {
      setIsBursting(false);
      burstTimeoutRef.current = null;
    }, 640);
    onAddReaction(emoji);
  }

  function startQuickReactionLongPress() {
    if (longPressTimeoutRef.current !== null) window.clearTimeout(longPressTimeoutRef.current);
    longPressTimeoutRef.current = window.setTimeout(() => {
      didLongPressRef.current = true;
      setIsQuickReactionPickerOpen(true);
      longPressTimeoutRef.current = null;
    }, 420);
  }

  function cancelQuickReactionLongPress() {
    if (longPressTimeoutRef.current !== null) {
      window.clearTimeout(longPressTimeoutRef.current);
      longPressTimeoutRef.current = null;
    }
  }

  return (
    <div
      className="contents"
      data-reaction-picker-open={isQuickReactionPickerOpen ? "true" : undefined}
      ref={rootRef}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div data-message-action-toolbar="true" data-message-hover-control="true" data-reaction-picker-open={isQuickReactionPickerOpen ? "true" : undefined} className={`absolute ${toolbarPlacement} top-1/2 z-[90] flex -translate-y-1/2 flex-row gap-1.5 transition-opacity duration-100 ${reveal} ${isOpen ? "pointer-events-auto opacity-100" : ""}`}>
        <ActionButton label="Trả lời tin nhắn" onClick={onReply}>
          <Icon className="size-[18px]" name="reply" />
        </ActionButton>
        <ActionButton label="Chuyển tiếp tin nhắn" onClick={onForward}>
          <Icon className="size-[18px]" name="forward" />
        </ActionButton>
        <div className="relative" ref={menuAnchorRef}>
          <ActionButton ariaExpanded={isOpen} label="Thêm thao tác tin nhắn" onClick={() => { if (isOpen) setPickerOpen(false); toggleActionsMenu(); }}>
            <Icon className="size-[18px]" name="more" />
          </ActionButton>
          {isOpen ? (
            <div aria-label="Thao tác tin nhắn" data-message-action-menu="true" className={`absolute ${isOwn ? "left-0" : "right-0"} top-full z-40 mt-1 w-[min(14rem,calc(100vw-1.5rem))] overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-1.5 shadow-xl`} role="menu" style={{ maxHeight: "var(--message-menu-max-height, 22rem)" }}>
              {supportsCopy ? <Action label="Sao chép" onClick={() => { setPickerOpen(false); onCopy(); }} /> : null}
              {supportsSave ? <Action label={saveLabel} onClick={() => { setPickerOpen(false); onSave(); }} /> : null}
              {canSelectForBulk ? <Action label="Chọn nhiều tin nhắn" onClick={() => { setPickerOpen(false); onSelectForForward(); }} /> : null}
              <Action disabled={isPinned && !canUnpin} label={isPinned ? canUnpin ? "Bỏ ghim" : "Đã ghim bởi thành viên khác" : "Ghim tin nhắn"} onClick={() => { setPickerOpen(false); onPin(); }} />
              {isOwn ? <Action label="Thu hồi" onClick={() => { setPickerOpen(false); onRecall(); }} /> : null}
              <Action label="Xóa ở phía bạn" onClick={() => { setPickerOpen(false); onDelete(); }} />
            </div>
          ) : null}
        </div>
      </div>

      <div data-message-reaction-trigger="true" className={`absolute ${likePlacement} bottom-[-14px] z-[70] group/reaction-trigger`}>
        <div
          data-message-reaction-bar="true"
          className={`chat-reaction-picker-bar absolute left-1/2 bottom-full z-[80] mb-2 flex w-max max-w-[calc(100vw-1.5rem)] items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-1.5 shadow-lg transition duration-100 ${pickerOpen || isQuickReactionPickerOpen ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0"} ${isQuickReactionPickerOpen ? "chat-reaction-picker-open" : ""}`}
          inert={!pickerOpen && !isQuickReactionPickerOpen}
          id={`message-reactions-${message.id}`}
          role="toolbar"
          aria-label="Cảm xúc nhanh"
        >
          {quickReactions.map((emoji) => (
            <button
              aria-label={`Chọn cảm xúc ${emoji}`}
              aria-pressed={selectedQuickReaction === emoji}
              className={`grid size-9 shrink-0 place-items-center rounded-full transition-transform duration-150 hover:scale-110 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${selectedQuickReaction === emoji ? "bg-white/10 ring-1 ring-[var(--accent)]" : ""} ${isQuickReactionPickerOpen ? "chat-reaction-picker-choice" : ""}`}
              key={emoji}
              onClick={() => {
                if (!isQuickReactionPickerOpen) {
                  setSelectedQuickReaction(emoji);
                  return;
                }
                setIsQuickReactionPickerOpen(false);
                triggerQuickReaction(emoji);
              }}
              title={`Chọn ${emoji}`}
              type="button"
              style={{ animationDelay: `${quickReactions.indexOf(emoji) * 30}ms` }}
            >
              <ReactionEmoji emoji={emoji} size={24} />
            </button>
          ))}
          <div className="relative">
            <button
              aria-expanded={pickerOpen}
              aria-label="Thêm biểu cảm"
              className="relative z-[90] grid size-10 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={toggleEmojiPicker}
              type="button"
            >
              <Icon className="size-5" name="plus" />
            </button>
          </div>
        </div>
        {pickerOpen && typeof document !== "undefined"
          ? createPortal(
              <div
                className="fixed z-[1000] max-h-[calc(100dvh-1.5rem)] overflow-y-auto"
                ref={pickerRef}
                style={{
                  left: pickerPosition?.left ?? 12,
                  top: pickerPosition?.top ?? 12,
                  maxHeight: pickerPosition?.maxHeight,
                }}
              >
                <ReactionCustomizer
                  error={quickReactionPreferencesError}
                  isSaving={isSavingQuickReactions}
                  onChange={onChangeQuickReactions}
                  onReset={onResetQuickReactions}
                  quickReactions={quickReactions}
                />
              </div>,
              document.body,
            )
          : null}

        <button
          data-message-quick-reaction="true"
          data-message-hover-control="true"
          aria-label={`Thả ${quickButtonEmoji}`}
          aria-pressed={selectedReactions.includes(quickButtonEmoji)}
          aria-expanded={isQuickReactionPickerOpen}
          aria-controls={`message-reactions-${message.id}`}
          className={`relative grid size-9 place-items-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] shadow-md transition duration-150 hover:scale-110 hover:bg-[var(--surface-panel)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${reveal} ${isOpen ? "pointer-events-auto opacity-100" : ""}`}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            startQuickReactionLongPress();
          }}
          onPointerUp={cancelQuickReactionLongPress}
          onPointerCancel={cancelQuickReactionLongPress}
          onPointerLeave={cancelQuickReactionLongPress}
          onPointerEnter={(event) => {
            if (event.pointerType === "touch") return;
            const interaction = rootRef.current?.closest<HTMLElement>("[data-message-interaction]");
            if (interaction) interaction.dataset.reactionFlow = "true";
          }}
          onClick={(event) => {
            if (didLongPressRef.current) {
              didLongPressRef.current = false;
              return;
            }
            if (event.detail === 0) {
              setIsQuickReactionPickerOpen(true);
              return;
            }
            triggerQuickReaction();
          }}
          title="Thả cảm xúc"
          type="button"
        >
          <ReactionEmoji emoji={quickButtonEmoji} size={21} />
          {isBursting ? (
            <span aria-hidden="true" className="pointer-events-none absolute inset-0" key={burstId}>
              {Array.from({ length: 12 }, (_, index) => (
                <span className={`reaction-firework reaction-firework-${index + 1}`} key={`${burstId}-${index}`}>
                  <ReactionEmoji emoji={quickButtonEmoji} size={14} />
                </span>
              ))}
            </span>
          ) : null}
        </button>
      </div>
    </div>
  );
}

function ActionButton({
  label,
  children,
  onClick,
  ariaExpanded,
}: {
  label: string;
  children: React.ReactNode;
  onClick: () => void;
  ariaExpanded?: boolean;
}) {
  return (
    <button
      aria-label={label}
      aria-expanded={ariaExpanded}
      className="grid size-10 shrink-0 place-items-center rounded-full border border-[var(--border-subtle)] bg-[#303030] text-[var(--text-secondary)] shadow-md transition duration-150 hover:scale-105 hover:border-white/20 hover:bg-[var(--surface-hover)] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
      onClick={onClick}
      title={label}
      type="button"
    >
      {children}
    </button>
  );
}

function Action({ label, onClick, disabled = false }: { label: string; onClick: () => void; disabled?: boolean }) {
  return <button className="flex min-h-10 w-full items-center rounded-lg px-3 text-left text-sm text-[var(--foreground)] hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50" disabled={disabled} onClick={onClick} role="menuitem" type="button">{label}</button>;
}
