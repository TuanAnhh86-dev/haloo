"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { useChatController } from "@/hooks/chat/use-chat-controller";
import { Icon } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { ChatAttachmentView, AttachmentLightbox, FolderAttachmentView, ImageGrid } from "@/components/chat/messages/attachment-view";
import { MessageDeliveryIcon } from "@/components/chat/messages/message-status";
import { MessageActionMenu } from "@/components/chat/messages/message-action-menu";
import { MessageReactionList } from "@/components/chat/messages/message-reaction-list";
import { ReactionEmoji } from "@/components/chat/messages/reaction-emoji";
import { EMOJI_CATALOG } from "@/lib/chat/reaction-emoji-catalog";
import { SelectedImageAttachment } from "@/components/chat/messages/selected-image-attachment";
import { MessageForwardDialog } from "@/components/chat/messages/message-forward-dialog";
import { BrandMark } from "@/components/brand/brand-mark";
import type { ChatMessage } from "@/types/chat";
import {
  areMessagesInSameGroup,
  formatConversationTime,
  formatFileSize,
  formatMessageDate,
  formatMessageTime,
  groupFolderAttachments,
  getLocalDateKey,
  shouldShowMessageTime,
} from "@/lib/chat/chat-utils";
export function ChatHome() {
  const [isForwardingMessage, setIsForwardingMessage] = useState(false);
  const [forwardError, setForwardError] = useState<string | null>(null);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [expandedPinnedConversationId, setExpandedPinnedConversationId] = useState<string | null>(null);
  const hoveredMessageInteractionRef = useRef<HTMLElement | null>(null);
  const {
    currentUserId, currentProfile, isLoadingProfile, profileError, conversations, isLoadingConversations,
    conversationListError, activeId, isThreadOpen, messages, activeMessageActionsId,
    copyStatus, isLoadingMessages, messageError, isMessageLoadError,
    hasOlderMessages, isLoadingOlderMessages, olderMessagesError, deliveredMessageIds,
    draft, attachmentNotice, lightboxAttachment, isEmojiPickerOpen,
    isAttachmentMenuOpen, pendingSendCount, realtimeStatus, search, searchResults,
    isSearching, searchError, openingUserId, conversationError, searchInputRef,
    messageInputRef, mediaFileInputRef, folderFileInputRef, messagesEndRef,
    messagesScrollRef, shouldScrollToLatestRef, loadingOlderRef,
    showJumpToLatest, activeConversation, normalizedSearch,
    selectedAttachments, seenMessageId, setIsThreadOpen, setActiveMessageActionsId,
    quickReactionEmojis, isSavingQuickReactions, quickReactionPreferencesError,
    conversationPins, replyTarget, forwardTarget, actionError, highlightedMessageId,
    selectedForwardMessages, selectMessageForForward, startForwardSelectedMessages,
    setShowJumpToLatest, setLightboxAttachment, setIsAttachmentMenuOpen,
    setIsEmojiPickerOpen, setSearch, setConversationError, setSearchResults,
    setSearchError, setIsSearching, setDraft, startNewConversation, openConversation,
    retryConversationLoad, retryMessageLoad, loadOlderMessages, copyMessage, enqueueMessage,
    openDirectConversation, queueSelectedFiles, removeSelectedFile, removeSelectedFolder, handleSend,
    setReplyTarget, setForwardTarget, reactToMessage, updateQuickReactionEmojis, resetQuickReactionEmojis,
    togglePin, recallOwnMessage,
    deleteMessageForMe, forwardMessageToConversations, navigateToMessage,
  } = useChatController();
  const { folders: selectedFolders, files: selectedStandaloneFiles } =
    groupFolderAttachments(selectedAttachments);
  const imageGallery = messages.flatMap((message) =>
    (message.attachments ?? []).filter((attachment) => attachment.file_kind === "image"),
  );
  const visiblePins = conversationPins.filter((pin) => {
    const message = messages.find((item) => item.id === pin.message_id) ?? pin.message;
    return !message?.recalled_at;
  });
  const isPinnedPanelOpen = expandedPinnedConversationId === activeId;

  useEffect(() => {
    const scrollContainer = messagesScrollRef.current;
    const messageContent = scrollContainer?.firstElementChild;
    if (!scrollContainer || !messageContent || typeof ResizeObserver === "undefined") return;

    const keepLatestVisible = () => {
      if (shouldScrollToLatestRef.current) {
        scrollContainer.scrollTop = scrollContainer.scrollHeight;
      }
    };
    const observer = new ResizeObserver(keepLatestVisible);
    observer.observe(scrollContainer);
    observer.observe(messageContent);
    for (const messageRow of messageContent.children) observer.observe(messageRow);
    keepLatestVisible();
    return () => observer.disconnect();
  }, [activeId, messages.length, messagesScrollRef, shouldScrollToLatestRef]);

  function clearHoveredMessageInteraction() {
    hoveredMessageInteractionRef.current?.removeAttribute("data-hovered");
    hoveredMessageInteractionRef.current?.removeAttribute("data-reaction-hovered");
    hoveredMessageInteractionRef.current = null;
  }

  function handleMessagePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType === "touch") return;
    const target = event.target;
    const interaction = target instanceof Element
      ? target.closest<HTMLElement>("[data-message-interaction]")
      : null;

    if (interaction) {
      if (hoveredMessageInteractionRef.current !== interaction) {
        clearHoveredMessageInteraction();
        hoveredMessageInteractionRef.current = interaction;
      }
      interaction.dataset.hovered = "true";
      const isOverReactionTrigger = target instanceof Element &&
        Boolean(target.closest("[data-message-reaction-trigger]"));
      if (isOverReactionTrigger) interaction.dataset.reactionHovered = "true";
      else interaction.removeAttribute("data-reaction-hovered");
      return;
    }

    const activeInteraction = hoveredMessageInteractionRef.current;
    if (!activeInteraction?.isConnected) {
      clearHoveredMessageInteraction();
      return;
    }

    const verticalBounds = Array.from(
      activeInteraction.querySelectorAll<HTMLElement>(
        "[data-message-bubble], [data-message-action-toolbar], [data-message-reaction-bar], [data-message-quick-reaction], [data-message-reaction-list], [data-message-action-menu], [data-message-emoji-picker]",
      ),
    )
      .map((element) => element.getBoundingClientRect())
      .filter((rect) => rect.width > 0 && rect.height > 0);

    if (verticalBounds.length === 0) {
      clearHoveredMessageInteraction();
      return;
    }

    const top = Math.min(...verticalBounds.map((rect) => rect.top));
    const bottom = Math.max(...verticalBounds.map((rect) => rect.bottom));
    if (event.clientY < top || event.clientY > bottom) clearHoveredMessageInteraction();
  }

  return (
    <main className="h-dvh overflow-hidden bg-[var(--background)] text-[var(--foreground)]">
      <div className="flex h-full w-full">
        <aside className={`${isSidebarCollapsed ? "hidden lg:flex" : "hidden"} w-14 shrink-0 flex-col items-center justify-between border-r border-[var(--border-subtle)] bg-[var(--surface-panel)] py-4`}>
          <nav aria-label="Điều hướng chính" className="flex flex-col items-center gap-3">
            <Link aria-label="Haloo trang chủ" className="mb-1 block rounded-lg p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]" href="/">
              <BrandMark className="size-8 object-contain" />
            </Link>
            <button aria-label="Mở thanh bên" className="grid size-10 place-items-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" onClick={() => setIsSidebarCollapsed(false)} title="Mở thanh bên" type="button">
              <Icon className="size-5" name="sidebar" />
            </button>
            <Link
              aria-current="page"
              aria-label="Tin nhắn"
              className="grid size-10 place-items-center rounded-lg bg-[var(--active-surface)] text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              href="/"
              title="Tin nhắn"
            >
              <Icon className="size-[21px]" name="chat" />
            </Link>
          </nav>

          <Link
            aria-label="Tài khoản"
            className="grid size-10 place-items-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-xs font-semibold text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            href="/account"
            title="Tài khoản"
          >
            {currentProfile ? (
              <ProfileAvatar className="size-10 text-xs" profile={currentProfile} />
            ) : (
              "…"
            )}
          </Link>
        </aside>

        <section
          className={`${isThreadOpen ? "hidden" : "flex"} ${isSidebarCollapsed ? "lg:hidden" : ""} w-full min-w-0 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--surface-panel)] md:flex md:w-[260px] lg:w-[320px] xl:w-[360px] 2xl:w-[400px]`}
        >
          <header className="flex h-[76px] shrink-0 items-center justify-between gap-3 px-4 sm:px-5">
            <div className="flex min-w-0 items-center gap-3">
              <BrandMark className="size-8 shrink-0 object-contain" />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-[var(--text-secondary)]">Haloo</p>
                <h1 className="truncate text-lg font-semibold tracking-tight text-[var(--foreground)]">
                  Tin nhắn
                </h1>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button aria-label="Thu gọn thanh bên" className="hidden size-9 place-items-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] lg:grid" onClick={() => setIsSidebarCollapsed(true)} title="Thu gọn thanh bên" type="button">
                <Icon className="size-[18px]" name="sidebar" />
              </button>
              <button
                aria-label="Tạo chat mới"
                className="grid size-9 place-items-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={startNewConversation}
                title="Tạo chat mới"
                type="button"
              >
                <Icon className="size-[18px]" name="compose" />
              </button>
            </div>
          </header>

          <div className="px-3 pb-3 sm:px-4">
            <label className="flex h-10 min-w-0 items-center gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3 text-[var(--text-secondary)] transition-colors focus-within:border-[var(--focus-ring)]">
              <Icon className="size-[18px] shrink-0" name="search" />
              <input
                ref={searchInputRef}
                aria-label="Tìm người dùng"
                className="min-w-0 flex-1 bg-transparent text-sm text-[var(--foreground)] outline-none placeholder:text-[var(--text-muted)]"
                onChange={(event) => {
                  const value = event.target.value;
                  setSearch(value);
                  setConversationError(null);
                  if (Array.from(value.trim()).length < 2) {
                    setSearchResults([]);
                    setSearchError(null);
                    setIsSearching(false);
                  }
                }}
              placeholder="Tìm người dùng"
                value={search}
              />
            </label>
          </div>

          <div aria-busy={isLoadingConversations} className="min-h-0 flex-1 overflow-y-auto px-2 pb-3 sm:px-2.5">
            {normalizedSearch ? (
              <>
                <div className="mb-2 flex items-center justify-between px-3 pt-2">
                  <span className="text-xs font-semibold uppercase tracking-[0.1em] text-[var(--text-secondary)]">
                    Người dùng
                  </span>
                  <span className="text-xs text-[var(--text-secondary)]">
                    {searchResults.length}
                  </span>
                </div>
                {Array.from(normalizedSearch).length < 2 ? (
                  <p className="px-3 py-4 text-sm leading-5 text-[var(--text-secondary)]">
                    Nhập ít nhất 2 ký tự để tìm người dùng.
                  </p>
                ) : null}
                {Array.from(normalizedSearch).length >= 2 && isLoadingProfile ? (
                  <p className="px-3 py-4 text-sm text-[var(--text-secondary)]" role="status">Đang tải tài khoản…</p>
                ) : null}
                {Array.from(normalizedSearch).length >= 2 && !isLoadingProfile && !currentUserId ? (
                  <p className="px-3 py-4 text-sm leading-5 text-[var(--status-error)]" role="alert">
                    {profileError ?? "Cần đăng nhập để tìm người dùng."}
                  </p>
                ) : null}
                {isSearching ? (
                  <p className="px-3 py-4 text-sm text-[var(--text-secondary)]" role="status">Đang tìm…</p>
                ) : null}
                {searchError ? (
                  <p className="mx-2 my-3 border-l-2 border-[var(--status-error)] bg-[var(--surface-elevated)] px-3 py-2 text-sm leading-5 text-[var(--status-error)]" role="alert">
                    {searchError}
                  </p>
                ) : null}
                {currentUserId && !isSearching && !searchError && Array.from(normalizedSearch).length >= 2 && searchResults.length === 0 ? (
                  <p className="px-3 py-4 text-sm leading-5 text-[var(--text-secondary)]">
                    Không tìm thấy người dùng phù hợp.
                  </p>
                ) : null}
                <div className="space-y-1">
                  {searchResults.map((profile) => (
                    <button
                      className="flex min-h-[68px] w-full items-center gap-3 border-b border-[var(--border-subtle)] px-3 text-left transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)] disabled:cursor-wait disabled:opacity-60"
                      disabled={openingUserId !== null}
                      key={profile.id}
                      onClick={() => void openDirectConversation(profile)}
                      type="button"
                    >
                      <ProfileAvatar className="size-12 text-sm" profile={profile} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-[var(--foreground)]">
                          {profile.display_name}
                        </span>
                        <span className="mt-1 block truncate text-xs text-[var(--text-secondary)]">
                          {profile.username ? `@${profile.username}` : "Người dùng Haloo"}
                        </span>
                      </span>
                      <span className="text-xs text-[var(--text-secondary)]">
                        {openingUserId === profile.id ? "Đang mở…" : "Nhắn tin"}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <div className="mb-2 flex items-center justify-between px-3 pt-3">
                  <span className="text-xs font-medium text-[var(--text-muted)]">
                    Cuộc trò chuyện
                  </span>
                  <span className="text-xs text-[var(--text-secondary)]">
                    {conversations.length}
                  </span>
                </div>
                <div className="space-y-0.5">
                  {conversations.map((conversation) => (
                    <button
                      aria-pressed={activeId === conversation.id}
                      className={`flex min-h-[72px] w-full items-center gap-3 rounded-lg px-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)] ${
                        activeId === conversation.id
                          ? "bg-[var(--active-surface)]"
                          : "hover:bg-[var(--surface-elevated)]"
                      }`}
                      key={conversation.id}
                      onClick={() => openConversation(conversation.id)}
                      type="button"
                    >
                      <ProfileAvatar className="size-12 text-sm" profile={conversation.participant} />
                      <span className="min-w-0 flex-1">
                        <span className="flex min-w-0 items-baseline justify-between gap-2">
                          <span className="block truncate text-[15px] font-semibold text-[var(--foreground)]">
                            {conversation.participant.display_name}
                          </span>
                          <time className="shrink-0 text-xs text-[var(--text-secondary)]" dateTime={conversation.lastMessageAt ?? undefined}>
                            {formatConversationTime(conversation.lastMessageAt)}
                          </time>
                        </span>
                        <span className="mt-1 block truncate text-sm text-[var(--text-secondary)]">
                          {conversation.lastMessage}
                        </span>
                      </span>
                    </button>
                  ))}
                  {isLoadingConversations && conversations.length === 0 ? (
                    <p className="px-3 py-5 text-sm leading-5 text-[var(--text-secondary)]" role="status">
                      Đang tải đoạn chat…
                    </p>
                  ) : null}
                  {conversationListError ? (
                    <div className="mx-2 my-3 border-l-2 border-[var(--status-error)] bg-[var(--surface-elevated)] px-3 py-3 text-sm leading-5 text-[var(--status-error)]" role="alert">
                      <p>{conversationListError}</p>
                      {currentUserId ? (
                        <button
                          className="mt-2 min-h-10 rounded-md px-2 text-sm font-medium text-[var(--foreground)] underline underline-offset-4 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                          onClick={retryConversationLoad}
                          type="button"
                        >
                          Thử tải lại
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                  {!isLoadingConversations && !conversationListError && conversations.length === 0 ? (
                    <p className="px-3 py-5 text-sm leading-5 text-[var(--text-secondary)]">
                      Chưa có đoạn chat. Tìm tên hoặc username để bắt đầu.
                    </p>
                  ) : null}
                </div>
              </>
            )}
            {conversationError ? (
              <p className="mx-2 my-3 border-l-2 border-[var(--status-error)] bg-[var(--surface-elevated)] px-3 py-2 text-sm leading-5 text-[var(--status-error)]" role="alert">
                {conversationError}
              </p>
            ) : null}
          </div>

          <footer className="shrink-0 border-t border-[var(--border-subtle)] p-3">
            <Link aria-label="Mở tài khoản" className="flex min-w-0 items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" href="/account">
              {currentProfile ? <ProfileAvatar className="size-8 text-[10px]" profile={currentProfile} /> : <span aria-hidden="true" className="size-8 rounded-full bg-[var(--surface-elevated)]" />}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-[var(--foreground)]">{currentProfile?.display_name ?? "Tài khoản"}</span>
                <span className="block truncate text-xs text-[var(--text-muted)]">{profileError ?? "Hồ sơ Haloo"}</span>
              </span>
              <Icon className="size-4 shrink-0 text-[var(--text-muted)]" name="more" />
            </Link>
          </footer>
        </section>

        <section
          className={`${isThreadOpen ? "flex" : "hidden"} relative min-w-0 flex-1 flex-col overflow-hidden bg-[var(--chat-canvas)] md:flex`}
        >
          <header className="flex h-[72px] shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3 sm:h-[88px] sm:px-5">
            <div className="flex min-w-0 items-center gap-3">
              <button
                aria-label="Quay lại danh sách"
                className="grid size-11 shrink-0 place-items-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] md:hidden"
                onClick={() => setIsThreadOpen(false)}
                title="Quay lại danh sách hội thoại"
                type="button"
              >
                <Icon className="size-5" name="back" />
              </button>
              {activeConversation ? (
                <ProfileAvatar className="size-11 text-sm" profile={activeConversation.participant} />
              ) : (
                <span className="grid size-11 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)] text-[var(--text-secondary)]">
                  <Icon className="size-5" name="chat" />
                </span>
              )}
              <span className="min-w-0">
                <span className="block truncate text-base font-semibold text-[var(--foreground)] sm:text-lg">
                  {activeConversation?.participant.display_name ?? "Đoạn chat"}
                </span>
                {activeConversation?.participant.username ? (
                  <span className="mt-0.5 block truncate text-xs text-[var(--text-secondary)]">
                    @{activeConversation.participant.username}
                  </span>
                ) : null}
                {activeConversation ? (
                  <span
                    className={`mt-1 flex items-center gap-1.5 text-[10px] ${
                      realtimeStatus === "connected"
                        ? "text-[var(--text-secondary)]"
                        : realtimeStatus === "error"
                          ? "text-[var(--status-error)]"
                          : "text-[var(--text-secondary)]"
                    }`}
                    role="status"
                  >
                    <span
                      aria-hidden="true"
                      className={`size-1.5 rounded-full ${
                        realtimeStatus === "connected"
                          ? "bg-[var(--presence-color)]"
                          : realtimeStatus === "error"
                            ? "bg-[var(--status-error)]"
                            : "bg-[var(--text-secondary)]"
                      }`}
                    />
                    {realtimeStatus === "connected"
                      ? "Đã kết nối"
                      : realtimeStatus === "error"
                        ? "Mất kết nối"
                        : realtimeStatus === "connecting"
                          ? "Đang kết nối…"
                          : "Chưa kết nối"}
                  </span>
                ) : null}
              </span>
            </div>
          </header>

          {visiblePins.length > 0 ? (
            <section aria-label="Tin nhắn đã ghim" className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)]">
              <button
                aria-expanded={isPinnedPanelOpen}
                className="flex min-h-14 w-full min-w-0 items-center gap-3 px-3 py-2 text-left hover:bg-white/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)] sm:px-5"
                onClick={() => setExpandedPinnedConversationId(isPinnedPanelOpen ? null : activeId)}
                type="button"
              >
                <Icon className="size-4 shrink-0 text-[var(--accent)]" name="pin" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">Tin nhắn ghim mới nhất</span>
                  <span className="block truncate text-xs text-[var(--foreground)]">
                    {(() => {
                      const pin = visiblePins[0];
                      const message = messages.find((item) => item.id === pin.message_id) ?? pin.message;
                      const folder = message?.attachments?.find((attachment) => attachment.folder_name)?.folder_name;
                      return folder ? `Thư mục: ${folder}` : message?.body || message?.attachments?.[0]?.file_name || "Tệp đính kèm";
                    })()}
                  </span>
                </span>
                <span className="shrink-0 text-[10px] text-[var(--text-secondary)]">{visiblePins.length} ghim</span>
                <Icon className={`size-4 shrink-0 text-[var(--text-secondary)] transition-transform duration-200 motion-reduce:transition-none ${isPinnedPanelOpen ? "rotate-180" : ""}`} name="down" />
              </button>
              <div className={`grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none ${isPinnedPanelOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
                <div className="min-h-0 overflow-hidden">
                  <div className="max-h-[min(16rem,30dvh)] space-y-1 overflow-y-auto border-t border-[var(--border-subtle)] px-2 py-2 sm:px-4" aria-label="Danh sách tin nhắn đã ghim">
                    {visiblePins.map((pin) => {
                      const loadedMessage = messages.find((item) => item.id === pin.message_id);
                      const pinMessage = loadedMessage ?? pin.message;
                      const folder = pinMessage?.attachments?.find((attachment) => attachment.folder_name)?.folder_name;
                      const preview = folder ? `Thư mục: ${folder}` : pinMessage?.body || pinMessage?.attachments?.[0]?.file_name || "Tệp đính kèm";
                      const senderName = pinMessage?.sender_id === currentUserId
                        ? currentProfile?.display_name ?? "Bạn"
                        : activeConversation?.participant.display_name ?? "Thành viên";
                      const messageForUnpin: ChatMessage = loadedMessage ?? {
                        id: pin.message_id,
                        conversation_id: pin.conversation_id,
                        sender_id: pinMessage?.sender_id ?? null,
                        client_message_id: null,
                        body: pinMessage?.body ?? "",
                        created_at: pinMessage?.created_at ?? pin.created_at,
                        recalled_at: pinMessage?.recalled_at ?? null,
                      };
                      return (
                        <div className="flex min-w-0 items-center gap-2 rounded-lg px-2 hover:bg-white/[0.04]" key={pin.message_id}>
                          <button
                            className="min-w-0 flex-1 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                            onClick={() => { setExpandedPinnedConversationId(null); void navigateToMessage(pin.message_id); }}
                            title={preview}
                            type="button"
                          >
                            <span className="block truncate text-xs text-[var(--foreground)]">{preview}</span>
                            <span className="mt-0.5 block text-[10px] text-[var(--text-secondary)]">{senderName} · {formatMessageTime(pin.created_at)}</span>
                          </button>
                          {pin.pinned_by === currentUserId ? (
                            <button
                              aria-label={`Bỏ ghim: ${preview}`}
                              className="shrink-0 rounded-md px-2 py-1.5 text-[10px] text-[var(--text-secondary)] hover:bg-white/10 hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                              onClick={() => void togglePin(messageForUnpin)}
                              type="button"
                            >Bỏ ghim</button>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>
          ) : null}          {actionError ? <p className="shrink-0 border-b border-[var(--status-error)]/20 bg-[var(--status-error-surface)] px-4 py-2 text-xs text-[var(--status-error)]" role="alert">{actionError}</p> : null}

          <div
            ref={messagesScrollRef}
            aria-busy={isLoadingMessages}
            aria-label="Lịch sử tin nhắn"
            data-message-scroll="true"
            className="chat-scrollbar relative flex min-h-0 flex-1 flex-col overflow-y-auto bg-[var(--chat-canvas)] px-3 py-4 sm:px-6 sm:py-6"
            onPointerMove={handleMessagePointerMove}
            onPointerLeave={clearHoveredMessageInteraction}
            onScroll={(event) => {
              const element = event.currentTarget;
              if (
                element.scrollTop < 72 &&
                hasOlderMessages &&
                !loadingOlderRef.current
              ) {
                void loadOlderMessages();
              }
              const isNearBottom =
                element.scrollHeight - element.scrollTop - element.clientHeight < 120;
              shouldScrollToLatestRef.current = isNearBottom;
              const viewport = element.getBoundingClientRect();
              let lastVisibleMessageIndex = -1;
              for (const messageElement of element.querySelectorAll<HTMLElement>("[data-message-index]")) {
                const bounds = messageElement.getBoundingClientRect();
                if (bounds.bottom > viewport.top && bounds.top < viewport.bottom) {
                  lastVisibleMessageIndex = Number(messageElement.dataset.messageIndex);
                }
              }
              const newerMessageCount = lastVisibleMessageIndex < 0
                ? 0
                : Math.max(0, messages.length - lastVisibleMessageIndex - 1);
              setShowJumpToLatest(!isNearBottom && newerMessageCount > 10);
            }}
            role="region"
          >
            {selectedForwardMessages.length > 0 ? (
              <div className="sticky top-0 z-20 mb-3 flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)]/95 px-3 py-2 shadow-sm backdrop-blur-sm">
                <span className="text-xs text-[var(--text-secondary)]">Đã chọn {selectedForwardMessages.length} tin nhắn</span>
                <span className="flex gap-2">
                  <button className="rounded-md px-2 py-1 text-xs text-[var(--text-secondary)] hover:bg-white/5" onClick={() => selectedForwardMessages.forEach((message) => selectMessageForForward(message))} type="button">Hủy chọn</button>
                  <button className="rounded-md bg-[var(--accent)] px-3 py-1 text-xs font-semibold text-white" onClick={startForwardSelectedMessages} type="button">Chuyển tiếp</button>
                </span>
              </div>
            ) : null}
            <div className="mx-0 flex w-full flex-1 flex-col justify-end gap-1">
              {hasOlderMessages || isLoadingOlderMessages || olderMessagesError ? (
                <div className="flex min-h-10 items-center justify-center gap-3 py-2">
                  {hasOlderMessages || olderMessagesError ? (
                    <button
                      className="min-h-10 rounded-lg px-3 text-sm font-medium text-[var(--text-secondary)] underline underline-offset-4 hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-60"
                      disabled={isLoadingOlderMessages}
                      onClick={() => void loadOlderMessages()}
                      type="button"
                    >
                      {isLoadingOlderMessages
                        ? "Đang tải tin cũ…"
                        : olderMessagesError ?? "Tải tin nhắn cũ hơn"}
                    </button>
                  ) : null}
                </div>
              ) : null}
              {messageError ? (
                <div className="mb-2 border-l-2 border-[var(--status-error)] bg-[var(--surface-elevated)] px-4 py-3 text-sm leading-5 text-[var(--status-error)]" role="alert">
                  <p>{messageError}</p>
                  {isMessageLoadError ? (
                    <button
                      className="mt-2 min-h-10 rounded-md px-2 text-sm font-medium text-[var(--foreground)] underline underline-offset-4 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                      onClick={retryMessageLoad}
                      type="button"
                    >
                      Thử tải lại
                    </button>
                  ) : null}
                </div>
              ) : null}
              {isLoadingMessages ? (
              <p className="my-auto text-center text-sm text-[var(--text-secondary)]" role="status">
                  Đang tải lịch sử tin nhắn…
                </p>
              ) : null}
              {!isLoadingMessages && !messageError && messages.length === 0 ? (
                <div className="my-auto grid place-items-center px-6 py-12 text-center">
                  <Icon className="size-8 text-[var(--text-secondary)]" name="chat" />
                  <p className="mt-4 text-base font-semibold text-[var(--foreground)]">
                    {activeConversation ? "Chưa có tin nhắn" : "Chọn người để bắt đầu"}
                  </p>
                  <p className="mt-2 max-w-sm text-sm leading-5 text-[var(--text-secondary)]">
                    {activeConversation
                      ? "Gửi lời chào đầu tiên nhé. Tin nhắn sẽ được lưu vào cuộc trò chuyện này."
                      : "Tìm tên hoặc username ở cột bên trái."}
                  </p>
                </div>
              ) : null}
              {messages.map((message, index) => {
                const isOwnMessage = message.sender_id === currentUserId;
                const previousMessage = messages[index - 1];
                const nextMessage = messages[index + 1];
                const startsNewDay =
                  !previousMessage ||
                  getLocalDateKey(previousMessage.created_at) !== getLocalDateKey(message.created_at);
                const startsNewGroup =
                  !previousMessage || !areMessagesInSameGroup(previousMessage, message);
                const endsGroup =
                  !nextMessage || !areMessagesInSameGroup(message, nextMessage);
                const showIncomingAvatar =
                  !isOwnMessage &&
                  (startsNewGroup || previousMessage?.sender_id === currentUserId);
                const wasDelivered = deliveredMessageIds.has(message.id);
                const wasSeen = !message.local_send_state && seenMessageId === message.id;
                const showMessageTime = shouldShowMessageTime(messages, index);
                const formattedMessageTime = formatMessageTime(message.created_at);
                const { folders, files } = groupFolderAttachments(message.attachments ?? []);
                const images = files.filter((attachment) => attachment.file_kind === "image");
                const otherFiles = files.filter((attachment) => attachment.file_kind !== "image");
                const replyMessage = messages.find((item) => item.id === message.reply_to_message_id);
                const isPinned = conversationPins.some((pin) => pin.message_id === message.id);
                const isAttachmentOnly = !message.body && Boolean(message.attachments?.length) &&
                  !message.reply_to_message_id && !message.forwarded_from_message_id && !message.recalled_at;

                return (
                  <div className={`flex w-full flex-col ${!endsGroup ? "gap-0.5" : "gap-1.5"}`} key={message.client_message_id ?? message.id}>
                    {startsNewDay ? (
                      <div
                        aria-label={formatMessageDate(message.created_at)}
                        className="my-3 flex items-center justify-center gap-3"
                        role="separator"
                      >
                        <span aria-hidden="true" className="h-px max-w-28 flex-1 bg-white/10" />
                        <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3 py-1 text-xs text-[var(--text-secondary)]">
                          {formatMessageDate(message.created_at)}
                        </span>
                        <span aria-hidden="true" className="h-px max-w-28 flex-1 bg-white/10" />
                      </div>
                    ) : null}
                    <div
                      id={`message-${message.id}`}
                      data-message-index={index}
                      className={`flex w-full items-end gap-2 ${isOwnMessage ? "justify-end" : "justify-start"}`}
                      onContextMenu={(event) => {
                        if (message.local_send_state || message.recalled_at) return;
                        event.preventDefault();
                        setActiveMessageActionsId(message.id);
                      }}
                      onPointerDown={(event) => {
                        if (event.pointerType === "touch") {
                          if ((event.target as HTMLElement).closest("button, a, input, video, [role='button']")) return;
                          setActiveMessageActionsId((current) =>
                            current === message.id ? null : message.id,
                          );
                        }
                      }}
                    >
                      {!isOwnMessage && activeConversation ? (
                        showIncomingAvatar ? (
                          <ProfileAvatar
                            className="mb-0.5 size-9 text-xs"
                            profile={activeConversation.participant}
                          />
                        ) : (
                          <span aria-hidden="true" className="size-9 shrink-0" />
                        )
                      ) : null}
                      <div
                        className={`group/message relative flex min-w-0 w-fit flex-col ${isOwnMessage ? "items-end" : "items-start"} ${highlightedMessageId === message.id || selectedForwardMessages.some((item) => item.id === message.id) ? "rounded-2xl ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--chat-canvas)]" : ""}`}
                        data-message-interaction="true"
                        data-actions-open={activeMessageActionsId === message.id ? "true" : "false"}
                        data-reaction-placement="above"
                        onPointerEnter={(event) => {
                          if (event.pointerType === "touch") return;
                          const region = event.currentTarget;
                          const scroll = region.closest<HTMLElement>("[data-message-scroll]");
                          const bubble = region.querySelector<HTMLElement>("[data-message-bubble]");
                          const reactionBar = region.querySelector<HTMLElement>("[data-message-reaction-bar]");
                          if (!scroll || !bubble || !reactionBar) return;
                          const viewport = scroll.getBoundingClientRect();
                          const messageRect = bubble.getBoundingClientRect();
                          const reactionHeight = reactionBar.getBoundingClientRect().height || 40;
                          const aboveFits = messageRect.top - viewport.top >= reactionHeight + 12;
                          const belowFits = viewport.bottom - messageRect.bottom >= reactionHeight + 12;
                          region.dataset.reactionPlacement = aboveFits
                            ? "above"
                            : belowFits || viewport.bottom - messageRect.bottom > messageRect.top - viewport.top
                              ? "below"
                              : "above";
                        }}
                        style={{
                          maxWidth: `min(72%, calc(100% - ${isOwnMessage ? "9rem" : "11.5rem"}))`,
                        }}
                      >
                        <div className="relative w-fit min-w-0 max-w-full">
                        <div
                          data-message-bubble="true"
                          className={`${isAttachmentOnly ? "bg-transparent p-0" : "px-4 py-2.5 text-[var(--foreground)]"} ${
                            isAttachmentOnly ? "" :
                            isOwnMessage
                              ? `rounded-[18px] bg-[var(--message-outgoing)] text-white ${
                                  !startsNewGroup ? "rounded-tr-[5px]" : ""
                                } ${
                                  endsGroup
                                    ? "relative rounded-br-[5px] after:absolute after:-right-2 after:bottom-0 after:size-3 after:bg-[var(--message-outgoing)] after:content-[''] after:[clip-path:polygon(0_0,100%_100%,0_100%)]"
                                    : "rounded-br-[18px]"
                                }`
                              : `rounded-[18px] bg-[var(--message-incoming)] text-[var(--foreground)] ${
                                  !startsNewGroup ? "rounded-tl-[5px]" : ""
                                } ${endsGroup ? "rounded-bl-[5px]" : "rounded-bl-[18px]"}`
                          }`}
                          onDoubleClick={(event) => {
                            if (message.local_send_state || message.recalled_at) return;
                            if ((event.target as HTMLElement).closest("button, a, input, video, [role='button']")) return;
                            event.preventDefault();
                            setReplyTarget(message);
                            setActiveMessageActionsId(null);
                          }}
                        >
                          {message.recalled_at ? (
                            <p className="text-sm italic text-white/75">Tin nhắn đã được thu hồi</p>
                          ) : (
                          <>
                          {message.forwarded_from_message_id ? <p className="mb-1 text-[10px] italic text-white/70">Đã chuyển tiếp</p> : null}
                          {replyMessage && !replyMessage.recalled_at ? (
                            <button className="mb-2 block max-w-full rounded-md border-l-2 border-white/60 bg-black/15 px-2 py-1 text-left text-xs text-white/80" onClick={() => navigateToMessage(replyMessage.id)} type="button">
                              <span className="block font-semibold">Trả lời tin nhắn</span>
                              <span className="block max-w-56 truncate">{replyMessage.body || replyMessage.attachments?.[0]?.file_name || "Tệp đính kèm"}</span>
                            </button>
                          ) : message.reply_to_message_id ? <p className="mb-2 text-xs italic text-white/70">Tin nhắn gốc không còn hiển thị</p> : null}
                          {message.body ? (
                            <div className={isOwnMessage ? "flex items-end gap-3" : ""}>
                              <p className="min-w-0 whitespace-pre-wrap break-words text-[15px] leading-relaxed sm:text-base">
                                {message.body}
                              </p>
                              {isOwnMessage && !message.local_send_state ? (
                                <MessageDeliveryIcon delivered={wasDelivered} />
                              ) : null}
                            </div>
                          ) : null}
                          {folders.map(([folderName, folderFiles]) => (
                            <FolderAttachmentView
                              attachments={folderFiles}
                              sendState={message.local_send_state}
                              key={`folder:${folderName}`}
                              onOpenImage={setLightboxAttachment}
                              onDoubleClickFolder={() => setReplyTarget(message)}
                              onDoubleClickImage={() => setReplyTarget(message)}
                            />
                          ))}
                          {images.length ? <ImageGrid attachments={images} isPending={Boolean(message.local_send_state)} onOpenImage={setLightboxAttachment} onDoubleClickImage={() => setReplyTarget(message)} /> : null}
                          {otherFiles.map((attachment) => (
                            <ChatAttachmentView
                              attachment={attachment}
                              isPending={Boolean(message.local_send_state)}
                              key={attachment.id}
                              onOpenImage={setLightboxAttachment}
                              onDoubleClickImage={() => setReplyTarget(message)}
                            />
                          ))}
                          </>
                          )}
                          {!message.body && isOwnMessage && !message.local_send_state ? (
                            <span className="mt-1 self-end">
                              <MessageDeliveryIcon delivered={wasDelivered} />
                            </span>
                          ) : null}
                          {showMessageTime ? (
                            <p className={`mt-1 text-xs leading-4 ${isOwnMessage ? "text-white" : "text-[var(--text-secondary)]"}`}>
                              {formattedMessageTime}
                            </p>
                          ) : null}
                        </div>
                        {!message.local_send_state && !message.recalled_at ? (
                          <MessageActionMenu
                            isOpen={activeMessageActionsId === message.id}
                            isOwn={isOwnMessage}
                            isPinned={isPinned}
                            canUnpin={conversationPins.find((pin) => pin.message_id === message.id)?.pinned_by === currentUserId}
                            currentUserId={currentUserId}
                            quickReactions={quickReactionEmojis}
                            isSavingQuickReactions={isSavingQuickReactions}
                            quickReactionPreferencesError={quickReactionPreferencesError}
                            onChangeQuickReactions={updateQuickReactionEmojis}
                            onResetQuickReactions={resetQuickReactionEmojis}
                            message={message}
                            onClose={() => setActiveMessageActionsId(null)}
                            onToggleMenu={() => setActiveMessageActionsId((current) => current === message.id ? null : message.id)}
                            onCopy={() => { void copyMessage(message); setActiveMessageActionsId(null); }}
                            onDelete={() => { void deleteMessageForMe(message); setActiveMessageActionsId(null); }}
                            onForward={() => { setForwardTarget([message]); setActiveMessageActionsId(null); }}
                            onSelectForForward={() => selectMessageForForward(message)}
                            onPin={() => { void togglePin(message); setActiveMessageActionsId(null); }}
                            onReact={(emoji) => { void reactToMessage(message, emoji); }}
                            onRecall={() => {
                              if (window.confirm("Thu hồi tin nhắn này với tất cả thành viên?")) {
                                void recallOwnMessage(message);
                              }
                              setActiveMessageActionsId(null);
                            }}
                            onReply={() => { setReplyTarget(message); setActiveMessageActionsId(null); }}
                          />
                        ) : null}
                        </div>
                        {message.local_send_state === "sending" ? (
                          <span className="mr-1 mt-1 text-xs text-[var(--text-secondary)]" role="status">
                            Đang gửi…
                          </span>
                        ) : null}
                        {message.local_send_state === "failed" ? (
                          <div
                            className="mr-1 mt-1 flex items-center gap-2 text-xs text-[var(--status-error)]"
                            title={message.local_error ?? "Không gửi được tin nhắn."}
                          >
                            <span role="status">Chưa gửi được</span>
                            <button
                              aria-label="Gửi lại tin nhắn"
                              className="min-h-8 rounded-md px-2 font-semibold underline underline-offset-2 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                              onClick={() => enqueueMessage(message)}
                              type="button"
                            >
                              Thử lại
                            </button>
                          </div>
                        ) : null}
                        {isPinned ? <span className="mr-1 mt-1 flex items-center gap-1 text-[10px] text-[var(--text-secondary)]" title="Tin nhắn đã ghim"><Icon className="size-3" name="pin" /> Đã ghim</span> : null}
                        {!message.recalled_at ? <MessageReactionList currentUserId={currentUserId} messageId={message.id} onSelect={(emoji) => void reactToMessage(message, emoji)} /> : null}
                        {wasSeen && activeConversation ? (
                          <span
                            aria-label={`Đã đọc bởi ${activeConversation.participant.display_name}`}
                            className="mr-1 mt-1"
                            role="img"
                            title={`Đã đọc bởi ${activeConversation.participant.display_name}`}
                          >
                            <ProfileAvatar
                              className="size-[18px] text-[7px] ring-1 ring-white/20"
                              profile={activeConversation.participant}
                            />
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                );
              })}
              <div ref={messagesEndRef} />
            </div>
            {showJumpToLatest ? (
              <button
                aria-label="Cuộn đến tin nhắn mới nhất"
                className="absolute bottom-4 left-5 z-20 grid size-11 place-items-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--foreground)] shadow-lg transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={() => {
                  shouldScrollToLatestRef.current = true;
                  setShowJumpToLatest(false);
                  messagesScrollRef.current?.scrollTo({
                    top: messagesScrollRef.current.scrollHeight,
                    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
                  });
                }}
                title="Cuộn đến tin nhắn mới nhất"
                type="button"
              >
                <Icon className="size-5" name="down" />
              </button>
            ) : null}
          </div>

          <div className="chat-composer-safe-area shrink-0 border-t border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3 pt-3 sm:px-5 sm:pt-4">
            {replyTarget ? (
              <div className="mb-2 flex items-center gap-3 rounded-lg border-l-2 border-[var(--accent)] bg-[var(--surface-elevated)] px-3 py-2">
                <button className="min-w-0 flex-1 text-left" onClick={() => navigateToMessage(replyTarget.id)} type="button">
                  <span className="block text-xs font-semibold text-[var(--foreground)]">Trả lời tin nhắn</span>
                  <span className="block truncate text-xs text-[var(--text-secondary)]">{replyTarget.body || replyTarget.attachments?.[0]?.file_name || "Tệp đính kèm"}</span>
                </button>
                <button aria-label="Bỏ trả lời" className="grid size-8 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-white/10" onClick={() => setReplyTarget(null)} type="button">×</button>
              </div>
            ) : null}
            <form
              className="flex min-w-0 items-end gap-2"
              onSubmit={(event) => void handleSend(event)}
            >
              <input
                accept="image/jpeg,image/png,image/gif,image/webp,image/avif,image/heic,video/mp4,video/webm,video/quicktime"
                className="sr-only"
                multiple
                onChange={(event) => {
                  queueSelectedFiles(event.currentTarget.files);
                  event.currentTarget.value = "";
                }}
                ref={mediaFileInputRef}
                tabIndex={-1}
                type="file"
              />
              <input
                aria-label="Chọn thư mục cần gửi"
                className="sr-only"
                multiple
                onChange={(event) => {
                  queueSelectedFiles(event.currentTarget.files, true);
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
              <div className="relative shrink-0 pb-0.5">
                <button
                  aria-expanded={isAttachmentMenuOpen}
                  aria-label="Mở tùy chọn đính kèm"
                  className="grid size-10 place-items-center rounded-full bg-[var(--surface-elevated)] text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] sm:size-11"
                  disabled={!activeConversation}
                  onClick={() => {
                    setIsAttachmentMenuOpen((open) => !open);
                    setIsEmojiPickerOpen(false);
                  }}
                  type="button"
                >
                  <Icon className="size-5" name="plus" />
                </button>
                {isAttachmentMenuOpen ? (
                  <div
                    aria-label="Tùy chọn đính kèm"
                    className="absolute bottom-[calc(100%+0.6rem)] left-0 z-20 w-[min(18rem,calc(100vw-1.5rem))] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2 shadow-md"
                    role="menu"
                  >
                    <button
                      className="flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-sm text-[var(--foreground)] hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                      onClick={() => mediaFileInputRef.current?.click()}
                      role="menuitem"
                      type="button"
                    >
                      <Icon className="size-5 text-[var(--text-secondary)]" name="image" />
                      <span>Ảnh và video</span>
                    </button>
                    <button
                      className="flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-sm text-[var(--foreground)] hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                      onClick={() => folderFileInputRef.current?.click()}
                      role="menuitem"
                      type="button"
                    >
                      <Icon className="size-5 text-[var(--text-secondary)]" name="folder" />
                      <span>Thư mục</span>
                    </button>
                  </div>
                ) : null}
              </div>
              <div className="relative flex min-h-12 min-w-0 flex-1 items-end rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-1.5 py-1 sm:min-h-[50px] sm:px-2">
                {isEmojiPickerOpen ? (
                  <div
                    aria-label="Chọn biểu tượng cảm xúc"
                    className="absolute bottom-[calc(100%+0.65rem)] left-0 z-20 grid max-h-[min(20rem,50dvh)] w-[min(19rem,calc(100vw-5rem))] grid-cols-5 gap-1 overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2 shadow-md sm:grid-cols-6"
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        setIsEmojiPickerOpen(false);
                        messageInputRef.current?.focus({ preventScroll: true });
                      }
                    }}
                    role="dialog"
                  >
                    {EMOJI_CATALOG.map(({ emoji, name }) => (
                      <button
                        aria-label={`Chèn ${name}`}
                        className="grid size-9 place-items-center rounded-lg transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] sm:size-10"
                        key={emoji}
                        onClick={() => {
                          setDraft((current) => `${current}${emoji}`);
                          setIsEmojiPickerOpen(false);
                          messageInputRef.current?.focus({ preventScroll: true });
                        }}
                        type="button"
                      >
                        <ReactionEmoji emoji={emoji} size={27} />
                      </button>
                    ))}
                  </div>
                ) : null}
                <button
                  aria-expanded={isEmojiPickerOpen}
                  aria-label="Chọn biểu tượng cảm xúc"
                  className="mb-0.5 grid size-9 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-white/10 hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  disabled={!activeConversation}
                  onClick={() => {
                    setIsEmojiPickerOpen((open) => !open);
                    setIsAttachmentMenuOpen(false);
                  }}
                  type="button"
                >
                  <Icon className="size-[21px]" name="smile" />
                </button>
                <textarea
                  ref={messageInputRef}
                  aria-label="Soạn tin nhắn"
                  className="max-h-32 min-h-10 min-w-0 flex-1 resize-none overflow-y-auto bg-transparent px-2 py-2.5 text-base leading-5 text-[var(--foreground)] outline-none placeholder:text-[var(--text-secondary)] sm:px-2.5"
                  disabled={!activeConversation}
                  maxLength={10000}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      setIsEmojiPickerOpen(false);
                      setIsAttachmentMenuOpen(false);
                    }
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      event.currentTarget.form?.requestSubmit();
                    }
                  }}
                  placeholder="Tin nhắn..."
                  rows={1}
                  value={draft}
                />
                {draft.trim() || selectedAttachments.length > 0 ? (
                  <button
                    aria-label="Gửi tin nhắn"
                    className="mb-0.5 grid size-9 shrink-0 place-items-center rounded-full bg-[var(--accent-strong)] text-white transition-colors hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:cursor-not-allowed disabled:bg-[var(--surface-elevated)] disabled:text-[var(--text-muted)] sm:size-10"
                    disabled={!activeConversation}
                    onMouseDown={(event) => event.preventDefault()}
                    type="submit"
                  >
                    <Icon className="size-[17px]" name="send" />
                  </button>
                ) : null}
              </div>
            </form>
            {selectedAttachments.length > 0 ? (
              <div aria-label="Tệp chờ gửi" className="mt-2 space-y-2" role="list">
                {selectedFolders.map(([folderName, folderFiles]) => (
                  <section
                    aria-label={`Thư mục ${folderName} đã chọn`}
                    className="overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)]"
                    key={`selected-folder:${folderName}`}
                  >
                    <header className="flex items-center gap-2 px-3 py-2">
                      <Icon className="size-4 shrink-0 text-[var(--text-secondary)]" name="folder" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-semibold text-[var(--foreground)]">{folderName}</span>
                        <span className="block text-[10px] text-[var(--text-secondary)]">
                          {folderFiles.length} tệp · {formatFileSize(folderFiles.reduce((total, item) => total + item.file_size, 0))}
                        </span>
                      </span>
                      <button
                        aria-label={`Bỏ thư mục ${folderName}`}
                        className="min-h-8 rounded-md px-2 text-xs text-[var(--text-secondary)] hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                        onClick={() => removeSelectedFolder(folderName)}
                        type="button"
                      >
                        Hủy
                      </button>
                    </header>
                    <div className="max-h-36 space-y-1 overflow-y-auto border-t border-[var(--border-subtle)] px-3 py-2">
                      {folderFiles.map((attachment) => (
                        <div className="flex min-w-0 items-center gap-2 text-[10px]" key={attachment.id}>
                          <span className="min-w-0 flex-1 truncate text-[var(--foreground)]" title={attachment.relative_path ?? attachment.file_name}>
                            {attachment.relative_path ?? attachment.file_name}
                          </span>
                          <span className="shrink-0 text-[var(--text-secondary)]">{formatFileSize(attachment.file_size)}</span>
                          <button
                            aria-label={`Bỏ ${attachment.relative_path ?? attachment.file_name}`}
                            className="grid size-7 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                            onClick={() => removeSelectedFile(attachment.id)}
                            type="button"
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  </section>
                ))}
                {selectedStandaloneFiles.some((attachment) => attachment.file_kind === "image") ? (
                  <section
                    aria-label="Ảnh đã chọn"
                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2.5"
                    role="listitem"
                  >
                    <header className="mb-2 flex items-center gap-2 px-0.5">
                      <Icon className="size-4 text-[var(--text-secondary)]" name="image" />
                      <span className="min-w-0 flex-1 text-xs font-medium text-[var(--foreground)]">
                        {selectedStandaloneFiles.filter((attachment) => attachment.file_kind === "image").length} ảnh đã chọn
                      </span>
                    </header>
                    <div className="grid max-h-56 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4">
                      {selectedStandaloneFiles.filter((attachment) => attachment.file_kind === "image").map((attachment) => (
                        <SelectedImageAttachment
                          attachment={attachment}
                          key={attachment.id}
                          onRemove={() => removeSelectedFile(attachment.id)}
                        />
                      ))}
                    </div>
                  </section>
                ) : null}
                {selectedStandaloneFiles.filter((attachment) => attachment.file_kind !== "image").map((attachment) => (
                  <div
                    className="flex min-w-0 max-w-full items-center gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-2"
                    key={attachment.id}
                    role="listitem"
                  >
                    <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-md bg-[var(--surface-panel)] text-[10px] font-bold text-[var(--text-secondary)]">
                      {attachment.file_kind === "video"
                          ? "VID"
                          : attachment.file_name.split(".").pop()?.slice(0, 4).toUpperCase() ?? "FILE"}
                    </span>
                    <span className="min-w-0">
                      <span className="block max-w-48 truncate text-xs text-[var(--foreground)]">
                        {attachment.file_name}
                      </span>
                      <span className="block text-[10px] text-[var(--text-secondary)]">
                        {formatFileSize(attachment.file_size)}
                      </span>
                    </span>
                    <button
                      aria-label={`Bỏ ${attachment.file_name}`}
                      className="grid size-8 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                      onClick={() => removeSelectedFile(attachment.id)}
                      type="button"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
            {attachmentNotice ? (
              <p className="mt-2 text-xs text-[var(--status-error)]" role="alert">{attachmentNotice}</p>
            ) : null}
            <p
              aria-live="polite"
              className={
                pendingSendCount > 0 || copyStatus
                  ? "pt-1 text-center text-xs text-[var(--text-secondary)]"
                  : "sr-only"
              }
            >
              {pendingSendCount > 0
                ? `Đang gửi ${pendingSendCount} tin nhắn…`
                : copyStatus ?? ""}
            </p>
          </div>
        </section>
      </div>
      {lightboxAttachment ? (
        <AttachmentLightbox
          attachment={lightboxAttachment}
          attachments={imageGallery}
          onClose={() => setLightboxAttachment(null)}
        />
      ) : null}
      {forwardTarget ? (
        <MessageForwardDialog
          busy={isForwardingMessage}
          conversations={conversations.filter((conversation) => conversation.id !== forwardTarget[0]?.conversation_id)}
          error={forwardError}
          messages={forwardTarget}
          onClose={() => { if (!isForwardingMessage) { setForwardTarget(null); setForwardError(null); } }}
          onForward={(conversationIds) => {
            setIsForwardingMessage(true);
            setForwardError(null);
            void forwardMessageToConversations(forwardTarget, conversationIds).catch((error: unknown) => {
              setForwardError(error instanceof Error ? error.message : String(error));
            }).finally(() => setIsForwardingMessage(false));
          }}
        />
      ) : null}
    </main>
  );
}
