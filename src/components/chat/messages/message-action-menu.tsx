"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/chat/shared/chat-icons";
import { ReactionEmoji } from "@/components/chat/messages/reaction-emoji";
import { ReactionCustomizer } from "@/components/chat/messages/reaction-customizer";
import { useMessageReactions } from "@/lib/chat/message-reaction-store";
import { useAppSettings } from "@/hooks/use-app-settings";
import type { ChatMessage } from "@/types/chat";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";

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
  canReact = true,
  canEdit = false,
  onEdit,
  isBookmarked = false,
  onToggleBookmark,
  scope = "message",
  supportsSaveOverride,
  supportsCopyOverride,
  saveLabelOverride,
  deleteLabel,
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
  canReact?: boolean;
  canEdit?: boolean;
  onEdit?: () => void;
  isBookmarked?: boolean;
  onToggleBookmark?: () => void;
  scope?: "message" | "attachment";
  supportsSaveOverride?: boolean;
  supportsCopyOverride?: boolean;
  saveLabelOverride?: string;
  deleteLabel?: string;
}) {
  const reactions = useMessageReactions(message.id);
  const rootRef = useRef<HTMLDivElement>(null);
  useAppSettings();
  const menuAnchorRef = useRef<HTMLDivElement>(null);
  const menuPortalRef = useRef<HTMLDivElement>(null);
  const quickReactionButtonRef = useRef<HTMLButtonElement>(null);
  const reactionBarRef = useRef<HTMLDivElement>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const burstTimeoutRef = useRef<number | null>(null);
  const longPressTimeoutRef = useRef<number | null>(null);
  const didLongPressRef = useRef(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerPosition, setPickerPosition] = useState<{ left: number; top: number; maxHeight: number } | null>(null);
  const [isQuickReactionPickerOpen, setIsQuickReactionPickerOpen] = useState(false);
  const [reactionBarPosition, setReactionBarPosition] = useState<{ left: number; top: number } | null>(null);
  const [menuPosition, setMenuPosition] = useState<{
    left: number;
    top: number;
    maxHeight: number;
    placement: "below" | "above";
  } | null>(null);
  const [isBursting, setIsBursting] = useState(false);
  const [burstId, setBurstId] = useState(0);
  const [burstPosition, setBurstPosition] = useState<{ left: number; top: number } | null>(null);
  const [burstEmoji, setBurstEmoji] = useState<string | null>(null);
  const isFolderMessage = Boolean(message.attachments?.some((attachment) => attachment.folder_name));
  const imageCount = message.attachments?.filter((attachment) => attachment.file_kind === "image").length ?? 0;
  const isAttachmentScope = scope === "attachment";
  const isHiddenSecret = Boolean(message.is_view_once || (message.is_spoiler && !message.spoiler_revealed));
  const supportsSave = !isHiddenSecret && (supportsSaveOverride ?? (isFolderMessage || imageCount > 0));
  const supportsCopy = !isHiddenSecret && (supportsCopyOverride ?? (!supportsSave && Boolean(message.body)));
  const supportsPin = !message.is_view_once;
  const supportsForward = !message.is_view_once;
  const saveLabel =
    saveLabelOverride ??
    (isFolderMessage && imageCount > 0
      ? "Lưu tệp đính kèm"
      : imageCount > 1
        ? `${translateCurrentUiText("Lưu")} ${imageCount} ${translateCurrentUiText("ảnh")}`
        : imageCount === 1
          ? "Lưu ảnh"
          : "Lưu thư mục");
  const resolvedDeleteLabel = deleteLabel ?? (isAttachmentScope ? "Thu hồi ở phía bạn" : "Xóa ở phía bạn");

  useEffect(() => {
    if (!isOpen && !pickerOpen && !isQuickReactionPickerOpen) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target;
      const interactionRegion = rootRef.current?.closest<HTMLElement>(
        isAttachmentScope ? "[data-attachment-item]" : "[data-message-interaction]",
      );
      if (
        target instanceof Node &&
        (
          interactionRegion?.contains(target) ||
          menuPortalRef.current?.contains(target) ||
          reactionBarRef.current?.contains(target) ||
          pickerRef.current?.contains(target)
        )
      ) return;
      setPickerOpen(false);
      setIsQuickReactionPickerOpen(false);
      setReactionBarPosition(null);
      setMenuPosition(null);
      onClose();
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setPickerOpen(false);
        if (isQuickReactionPickerOpen) {
          setIsQuickReactionPickerOpen(false);
          setReactionBarPosition(null);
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
  }, [isAttachmentScope, isOpen, pickerOpen, isQuickReactionPickerOpen, onClose]);

  useEffect(() => () => {
    if (burstTimeoutRef.current !== null) window.clearTimeout(burstTimeoutRef.current);
    if (longPressTimeoutRef.current !== null) window.clearTimeout(longPressTimeoutRef.current);
  }, []);

  const toolbarPlacement = isOwn ? "right-full pr-2" : "left-full pl-2";
  const currentUserReaction = reactions.find((reaction) => reaction.user_id === currentUserId);
  const quickButtonEmoji = currentUserReaction?.reaction_emoji ?? "❤️";
  const reveal = isAttachmentScope
    ? "pointer-events-none opacity-0 group-hover/att:pointer-events-auto group-hover/att:opacity-100 group-focus-within/att:pointer-events-auto group-focus-within/att:opacity-100"
    : "pointer-events-none opacity-0 group-hover/message:pointer-events-auto group-hover/message:opacity-100 group-focus-within/message:pointer-events-auto group-focus-within/message:opacity-100";

  useLayoutEffect(() => {
    if (!isQuickReactionPickerOpen) return;
    const scroll = rootRef.current?.closest<HTMLElement>("[data-message-scroll]");
    const updatePosition = () => {
      const anchor = quickReactionButtonRef.current;
      const bar = reactionBarRef.current;
      if (!anchor || !bar || !scroll) return;

      const viewport = scroll.getBoundingClientRect();
      bar.style.maxWidth = `${Math.max(0, viewport.width - 16)}px`;
      const anchorRect = anchor.getBoundingClientRect();
      const barRect = bar.getBoundingClientRect();
      const maxLeft = viewport.right - barRect.width - 8;
      const left = Math.max(
        viewport.left + 8,
        Math.min(anchorRect.left + anchorRect.width / 2 - barRect.width / 2, maxLeft),
      );
      const above = anchorRect.top - barRect.height - 8;
      const top = above >= viewport.top + 8
        ? above
        : Math.min(anchorRect.bottom + 8, viewport.bottom - barRect.height - 8);
      setReactionBarPosition({ left, top: Math.max(viewport.top + 8, top) });
    };
    const frame = window.requestAnimationFrame(updatePosition);
    window.addEventListener("resize", updatePosition);
    scroll?.addEventListener("scroll", updatePosition, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", updatePosition);
      scroll?.removeEventListener("scroll", updatePosition, true);
    };
  }, [isQuickReactionPickerOpen, quickReactions.length]);

  useLayoutEffect(() => {
    if (!isOpen) return;
    const scroll = rootRef.current?.closest<HTMLElement>("[data-message-scroll]");
    const updateMenuPosition = () => {
      const anchor = menuAnchorRef.current?.querySelector("button") ?? menuAnchorRef.current;
      const menuEl = menuPortalRef.current;
      if (!anchor || !menuEl) return;

      const anchorRect = anchor.getBoundingClientRect();
      const menuRect = menuEl.getBoundingClientRect();
      const menuWidth = Math.max(168, menuRect.width || 184);
      const viewportHeight = window.innerHeight;
      const viewportWidth = window.innerWidth;
      const scrollRect = scroll?.getBoundingClientRect();
      const topLimit = Math.max(8, scrollRect?.top ?? 8);
      const bottomLimit = Math.min(viewportHeight - 8, scrollRect?.bottom ?? viewportHeight - 8);
      const spaceAbove = Math.max(0, anchorRect.top - topLimit - 6);
      const spaceBelow = Math.max(0, bottomLimit - anchorRect.bottom - 6);
      const measuredHeight = Math.min(352, Math.max(menuEl.scrollHeight || 0, menuRect.height || 0));
      const placement: "below" | "above" =
        spaceBelow >= measuredHeight || spaceBelow >= spaceAbove ? "below" : "above";
      const availableSpace = placement === "below" ? spaceBelow : spaceAbove;
      const maxHeight = Math.max(96, Math.min(352, availableSpace));
      const actualRenderedHeight = Math.min(measuredHeight || maxHeight, maxHeight);

      const rawTop =
        placement === "below"
          ? anchorRect.bottom + 6
          : anchorRect.top - actualRenderedHeight - 6;
      const top = Math.max(8, Math.min(rawTop, viewportHeight - actualRenderedHeight - 8));

      const preferredLeft = isOwn
        ? anchorRect.right - menuWidth
        : anchorRect.left;
      const left = Math.max(8, Math.min(preferredLeft, viewportWidth - menuWidth - 8));

      setMenuPosition({ left, top, maxHeight, placement });
    };

    const frame = window.requestAnimationFrame(updateMenuPosition);
    window.addEventListener("resize", updateMenuPosition);
    scroll?.addEventListener("scroll", updateMenuPosition, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", updateMenuPosition);
      scroll?.removeEventListener("scroll", updateMenuPosition, true);
    };
  }, [isOpen, isOwn]);

  if (message.local_send_state || message.recalled_at) return null;

  function toggleActionsMenu() {
    onToggleMenu();
  }

  function toggleEmojiPicker() {
    if (!pickerOpen) {
      setIsQuickReactionPickerOpen(false);
      setReactionBarPosition(null);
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
    setIsQuickReactionPickerOpen(false);
    setReactionBarPosition(null);
    const interaction = rootRef.current?.closest<HTMLElement>("[data-message-interaction]");
    if (interaction) {
      interaction.removeAttribute("data-reaction-hovered");
    }
    if (burstTimeoutRef.current !== null) window.clearTimeout(burstTimeoutRef.current);
    const bounds = quickReactionButtonRef.current?.getBoundingClientRect();
    if (bounds) setBurstPosition({ left: bounds.left + bounds.width / 2, top: bounds.top + bounds.height / 2 });
    setBurstEmoji(emoji);
    setBurstId((current) => current + 1);
    setIsBursting(true);
    burstTimeoutRef.current = window.setTimeout(() => {
      setIsBursting(false);
      setBurstPosition(null);
      setBurstEmoji(null);
      burstTimeoutRef.current = null;
    }, 640);
    if (currentUserReaction?.reaction_emoji !== emoji) onAddReaction(emoji);
  }

  function startQuickReactionLongPress() {
    if (longPressTimeoutRef.current !== null) window.clearTimeout(longPressTimeoutRef.current);
    longPressTimeoutRef.current = window.setTimeout(() => {
      didLongPressRef.current = true;
      setReactionBarPosition(null);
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
      <div
        data-message-action-toolbar={isAttachmentScope ? undefined : "true"}
        data-attachment-action-toolbar={isAttachmentScope ? "true" : undefined}
        data-message-hover-control={isAttachmentScope ? undefined : "true"}
        data-reaction-picker-open={isQuickReactionPickerOpen ? "true" : undefined}
        className={`absolute ${toolbarPlacement} top-1/2 z-[90] flex -translate-y-1/2 flex-row gap-1.5 transition-opacity duration-100 ${reveal} ${
          isOpen || isQuickReactionPickerOpen || pickerOpen ? "pointer-events-auto opacity-100" : ""
        }`}
      >
        <div className="relative" ref={menuAnchorRef}>
          <ActionButton ariaExpanded={isOpen} label={translateCurrentUiText("Thao tác khác")} onClick={() => { if (isOpen) setPickerOpen(false); toggleActionsMenu(); }}>
            <Icon className="size-[18px]" name="more" />
          </ActionButton>
          {isOpen && typeof document !== "undefined"
            ? createPortal(
                <div
                  aria-label={translateCurrentUiText(isAttachmentScope ? "Thao tác tệp đính kèm" : "Thao tác tin nhắn")}
                  data-message-action-menu="true"
                  className={`chat-action-menu-open fixed z-[9999] min-w-[168px] w-max max-w-[min(14rem,calc(100vw-1rem))] overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-1 shadow-2xl ${
                    menuPosition?.placement === "above"
                      ? isOwn ? "origin-bottom-right" : "origin-bottom-left"
                      : isOwn ? "origin-top-right" : "origin-top-left"
                  }`}
                  onPointerDown={(event) => event.stopPropagation()}
                  ref={menuPortalRef}
                  role="menu"
                  style={{
                    left: menuPosition?.left ?? -9999,
                    top: menuPosition?.top ?? -9999,
                    maxHeight: menuPosition?.maxHeight ?? 352,
                    visibility: menuPosition ? "visible" : "hidden",
                  }}
                >
                  <Action label="Trả lời tin nhắn" onClick={() => { setPickerOpen(false); onReply(); }} />
                  {canEdit && onEdit ? <Action label="Chỉnh sửa" onClick={() => { setPickerOpen(false); onEdit(); }} /> : null}
                  {supportsCopy ? <Action label={translateCurrentUiText("Sao chép")} onClick={() => { setPickerOpen(false); onCopy(); }} /> : null}
                  {supportsSave ? <Action label={saveLabel} onClick={() => { setPickerOpen(false); onSave(); }} /> : null}
                  {onToggleBookmark && !isAttachmentScope && !message.is_view_once ? (
                    <Action label={isBookmarked ? "Bỏ đánh dấu" : "Đánh dấu tin nhắn"} onClick={() => { setPickerOpen(false); onToggleBookmark(); }} />
                  ) : null}
                  {canSelectForBulk ? <Action label="Chọn nhiều tin nhắn" onClick={() => { setPickerOpen(false); onSelectForForward(); }} /> : null}
                  {supportsPin ? <Action disabled={isPinned && !canUnpin} label={isPinned ? canUnpin ? "Bỏ ghim" : "Đã ghim bởi thành viên khác" : "Ghim tin nhắn"} onClick={() => { setPickerOpen(false); onPin(); }} /> : null}
                  {isOwn ? <Action label="Thu hồi" onClick={() => { setPickerOpen(false); onRecall(); }} /> : null}
                  <Action label={resolvedDeleteLabel} onClick={() => { setPickerOpen(false); onDelete(); }} />
                </div>,
                document.body,
              )
            : null}
        </div>
        {supportsForward ? (
          <ActionButton label="Chuyển tiếp" onClick={onForward}>
            <Icon className="size-[18px]" name="forward" />
          </ActionButton>
        ) : null}
        {canReact ? (
          <button
            data-message-quick-reaction="true"
            data-message-hover-control="true"
            aria-label={currentUserReaction ? `${translateCurrentUiText("Cảm xúc của bạn")}: ${quickButtonEmoji}; ${translateCurrentUiText("nhấn giữ để đổi")}` : translateCurrentUiText("Thả cảm xúc; nhấn giữ để chọn")}
            aria-pressed={Boolean(currentUserReaction)}
            aria-expanded={isQuickReactionPickerOpen}
            aria-controls={`message-reactions-${message.id}`}
            data-tooltip={translateCurrentUiText("Bày tỏ cảm xúc")}
            className={`relative grid size-10 shrink-0 place-items-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-secondary)] shadow-md transition duration-150 hover:scale-105 hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] aria-pressed:text-[var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${reveal} ${isOpen ? "pointer-events-auto opacity-100" : ""}`}
            ref={quickReactionButtonRef}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              startQuickReactionLongPress();
            }}
            onPointerUp={cancelQuickReactionLongPress}
            onPointerCancel={cancelQuickReactionLongPress}
            onPointerLeave={cancelQuickReactionLongPress}
            onClick={(event) => {
              if (didLongPressRef.current) {
                didLongPressRef.current = false;
                return;
              }
              if (event.detail === 0) {
                setReactionBarPosition(null);
                setIsQuickReactionPickerOpen(true);
                return;
              }
              triggerQuickReaction();
            }}
            type="button"
          >
            {currentUserReaction
              ? <ReactionEmoji emoji={quickButtonEmoji} size={22} />
              : <Icon className="size-[18px] text-[var(--text-secondary)]" name="smile" />}
          </button>
        ) : null}
      </div>
      {isQuickReactionPickerOpen && typeof document !== "undefined"
        ? createPortal(
            <div
              className={`chat-reaction-picker-open fixed z-[1100] flex w-max max-w-[calc(100vw-1rem)] items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-1.5 shadow-lg ${reactionBarPosition ? "pointer-events-auto" : "pointer-events-none opacity-0"}`}
              id={`message-reactions-${message.id}`}
              ref={reactionBarRef}
              role="toolbar"
              aria-label={translateCurrentUiText("Cảm xúc nhanh")}
              style={{
                left: reactionBarPosition?.left ?? 0,
                top: reactionBarPosition?.top ?? 0,
                visibility: reactionBarPosition ? "visible" : "hidden",
              }}
            >
              {quickReactions.map((emoji, index) => (
                <button
                  aria-label={`Thả ${emoji}`}
                  className="chat-reaction-picker-choice grid size-9 shrink-0 place-items-center rounded-full transition-all duration-150 hover:-translate-y-0.5 hover:scale-125 hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                  key={emoji}
                  onClick={() => {
                    setIsQuickReactionPickerOpen(false);
                    triggerQuickReaction(emoji);
                  }}
                  style={{ animationDelay: `${index * 30}ms` }}
                  type="button"
                >
                  <ReactionEmoji emoji={emoji} size={24} />
                </button>
              ))}
              <button
                aria-expanded={pickerOpen}
                aria-label={translateCurrentUiText("Thêm biểu cảm")}
                className="grid size-9 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={toggleEmojiPicker}
                type="button"
              >
                <Icon className="size-4" name="plus" />
              </button>
            </div>,
            document.body,
          )
        : null}
      {isBursting && burstPosition && burstEmoji && typeof document !== "undefined"
        ? createPortal(
            <div
              aria-hidden="true"
              className="reaction-burst-rise pointer-events-none fixed z-[1300]"
              key={burstId}
              style={{ left: burstPosition.left, top: burstPosition.top }}
            >
              {Array.from({ length: 12 }, (_, index) => (
                <span className={`reaction-firework reaction-firework-${index + 1}`} key={`${burstId}-${index}`}>
                  <ReactionEmoji emoji={burstEmoji} size={20} />
                </span>
              ))}
            </div>,
            document.body,
          )
        : null}
      {pickerOpen && typeof document !== "undefined"
        ? createPortal(
            <div
              className="fixed z-[1200] max-h-[calc(100dvh-1.5rem)] overflow-y-auto"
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
  const translatedLabel = translateCurrentUiText(label);
  return (
    <button
      aria-label={translatedLabel}
      aria-expanded={ariaExpanded}
      className="relative grid size-10 shrink-0 place-items-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-secondary)] shadow-md transition duration-150 hover:scale-105 hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
      data-tooltip={translatedLabel}
      onClick={onClick}
      type="button"
    >
      {children}
    </button>
  );
}

function Action({ label, onClick, disabled = false }: { label: string; onClick: () => void; disabled?: boolean }) {
  return <button className="flex min-h-7 w-full items-center rounded-lg px-3 py-1.5 text-left text-[13px] leading-4 text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50" disabled={disabled} onClick={onClick} role="menuitem" type="button">{translateCurrentUiText(label)}</button>;
}
