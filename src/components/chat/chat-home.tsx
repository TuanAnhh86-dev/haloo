"use client";

import Link from "next/link";
import { useChatController } from "@/hooks/chat/use-chat-controller";
import { Icon } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { ChatAttachmentView, AttachmentLightbox, FolderAttachmentView } from "@/components/chat/messages/attachment-view";
import { MessageDeliveryIcon } from "@/components/chat/messages/message-status";
import { BrandMark } from "@/components/brand/brand-mark";
import {
  areMessagesInSameGroup,
  COMPOSER_EMOJIS,
  formatConversationTime,
  formatFileSize,
  formatMessageDate,
  formatMessageTime,
  groupFolderAttachments,
  getLocalDateKey,
  scrollElementToLatest,
  shouldShowMessageTime,
} from "@/lib/chat/chat-utils";
export function ChatHome() {
  const {
    currentUserId, currentProfile, isLoadingProfile, profileError, conversations, isLoadingConversations,
    conversationListError, activeId, isThreadOpen, messages, activeMessageActionsId,
    copiedMessageId, copyStatus, isLoadingMessages, messageError, isMessageLoadError,
    hasOlderMessages, isLoadingOlderMessages, olderMessagesError, deliveredMessageIds,
    draft, attachmentNotice, lightboxAttachment, isEmojiPickerOpen,
    isAttachmentMenuOpen, pendingSendCount, realtimeStatus, search, searchResults,
    isSearching, searchError, openingUserId, conversationError, searchInputRef,
    messageInputRef, mediaFileInputRef, folderFileInputRef, messagesEndRef,
    messagesScrollRef, shouldScrollToLatestRef, activeIdRef, loadingOlderRef,
    conversationScrollPositionsRef, showJumpToLatest, activeConversation, normalizedSearch,
    selectedAttachments, seenMessageId, setIsThreadOpen, setActiveMessageActionsId,
    setShowJumpToLatest, setLightboxAttachment, setIsAttachmentMenuOpen,
    setIsEmojiPickerOpen, setSearch, setConversationError, setSearchResults,
    setSearchError, setIsSearching, setDraft, startNewConversation, openConversation,
    retryConversationLoad, retryMessageLoad, loadOlderMessages, copyMessage, enqueueMessage,
    openDirectConversation, queueSelectedFiles, removeSelectedFile, removeSelectedFolder, handleSend,
  } = useChatController();
  const { folders: selectedFolders, files: selectedStandaloneFiles } =
    groupFolderAttachments(selectedAttachments);

  return (
    <main className="h-dvh overflow-hidden bg-[var(--background)] p-0 text-[var(--foreground)] md:p-2 lg:p-5">
      <div className="mx-auto flex h-full max-w-[1920px] gap-0 md:gap-0 lg:gap-5">
        <aside className="hidden w-14 shrink-0 flex-col items-center justify-between rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] py-4 lg:flex lg:w-16">
          <nav aria-label="Điều hướng chính" className="flex flex-col items-center gap-4">
            <Link aria-label="Haloo trang chủ" className="mb-1 block rounded-lg p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]" href="/">
              <BrandMark className="size-9 object-contain" />
            </Link>
            <Link
              aria-current="page"
              aria-label="Tin nhắn"
              className="grid size-11 place-items-center rounded-lg bg-[var(--active-surface)] text-[var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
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
          className={`${isThreadOpen ? "hidden" : "flex"} w-full shrink-0 flex-col border-[var(--border-subtle)] bg-[var(--surface-panel)] md:flex md:w-[260px] md:rounded-xl md:border lg:w-[320px] xl:w-[440px] 2xl:w-[480px] 2xl:rounded-2xl`}
        >
          <header className="flex h-[84px] shrink-0 items-center justify-between px-4 sm:px-5">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--text-secondary)]">
                HALOO MESSENGER
              </p>
              <h1 className="mt-1 text-[24px] font-semibold tracking-[-0.03em] text-[var(--foreground)]">
                Đoạn chat
              </h1>
            </div>
            <button
              aria-label="Tạo chat mới"
              className="grid size-11 place-items-center rounded-full bg-[var(--accent)] text-white transition-colors hover:bg-[#1f75ff] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-panel)]"
              onClick={startNewConversation}
              title="Tạo chat mới"
              type="button"
            >
              <Icon className="size-5" name="compose" />
            </button>
          </header>

          <div className="px-3 pb-3 sm:px-4">
            <label className="flex h-11 items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3 text-[var(--text-secondary)] transition-colors focus-within:border-[var(--accent)]">
              <Icon className="size-[18px] shrink-0" name="search" />
              <input
                ref={searchInputRef}
                aria-label="Tìm người dùng"
                className="min-w-0 flex-1 bg-transparent text-sm text-[var(--foreground)] outline-none placeholder:text-[var(--text-secondary)]"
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
                  <p className="px-3 py-4 text-sm leading-5 text-[#ffb4ab]" role="alert">
                    {profileError ?? "Cần đăng nhập để tìm người dùng."}
                  </p>
                ) : null}
                {isSearching ? (
                  <p className="px-3 py-4 text-sm text-[var(--text-secondary)]" role="status">Đang tìm…</p>
                ) : null}
                {searchError ? (
                  <p className="mx-2 my-3 border-l-2 border-[#ffb4ab] bg-[var(--surface-elevated)] px-3 py-2 text-sm leading-5 text-[#ffb4ab]" role="alert">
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
                <div className="mb-2 flex items-center justify-between px-3 pt-2">
                  <span className="text-xs font-semibold uppercase tracking-[0.1em] text-[var(--text-secondary)]">
                    Gần đây
                  </span>
                  <span className="text-xs text-[var(--text-secondary)]">
                    {conversations.length}
                  </span>
                </div>
                <div className="space-y-0.5">
                  {conversations.map((conversation) => (
                    <button
                      aria-pressed={activeId === conversation.id}
                      className={`flex min-h-[76px] w-full items-center gap-3 rounded-xl border-l-2 px-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)] ${
                        activeId === conversation.id
                          ? "border-l-[var(--accent)] bg-[var(--active-surface)]"
                          : "border-l-transparent hover:bg-[var(--surface-elevated)]"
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
                    <div className="mx-2 my-3 border-l-2 border-[#ffb4ab] bg-[var(--surface-elevated)] px-3 py-3 text-sm leading-5 text-[#ffb4ab]" role="alert">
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
              <p className="mx-2 my-3 border-l-2 border-[#ffb4ab] bg-[var(--surface-elevated)] px-3 py-2 text-sm leading-5 text-[#ffb4ab]" role="alert">
                {conversationError}
              </p>
            ) : null}
          </div>

          <footer className="flex min-h-12 items-center border-t border-[var(--border-subtle)] px-4 py-3">
            <p className="truncate text-xs text-[var(--text-secondary)]">
              {profileError ?? (currentProfile ? `Đăng nhập: ${currentProfile.display_name}` : "Đang tải hồ sơ…")}
            </p>
          </footer>
        </section>

        <section
          className={`${isThreadOpen ? "flex" : "hidden"} min-w-0 flex-1 flex-col overflow-hidden border-[var(--border-subtle)] bg-[var(--chat-canvas)] md:flex md:rounded-xl md:border 2xl:rounded-2xl`}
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
                          ? "text-[#ffb4ab]"
                          : "text-[var(--text-secondary)]"
                    }`}
                    role="status"
                  >
                    <span
                      aria-hidden="true"
                      className={`size-1.5 rounded-full ${
                        realtimeStatus === "connected"
                          ? "bg-[#8ab4f8]"
                          : realtimeStatus === "error"
                            ? "bg-[#ffb4ab]"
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

          <div
            ref={messagesScrollRef}
            aria-busy={isLoadingMessages}
            aria-label="Lịch sử tin nhắn"
            className="chat-scrollbar relative flex min-h-0 flex-1 flex-col overflow-y-auto bg-[var(--chat-canvas)] px-3 py-4 sm:px-6 sm:py-6"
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
              const conversationId = activeIdRef.current;
              if (conversationId) {
                conversationScrollPositionsRef.current.set(conversationId, {
                  scrollTop: element.scrollTop,
                  isNearBottom,
                });
              }
              if (isNearBottom) setShowJumpToLatest(false);
            }}
            role="region"
          >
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
                <div className="mb-2 border-l-2 border-[#ffb4ab] bg-[var(--surface-elevated)] px-4 py-3 text-sm leading-5 text-[#ffb4ab]" role="alert">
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
                      className={`flex w-full items-end gap-2 ${isOwnMessage ? "justify-end" : "justify-start"}`}
                      onPointerDown={(event) => {
                        if (event.pointerType === "touch") {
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
                      <div className={`group relative flex min-w-0 max-w-[82%] flex-col sm:max-w-[72%] ${isOwnMessage ? "items-end" : "items-start"}`}>
                        <div
                          className={`px-4 py-2.5 text-[var(--foreground)] ${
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
                        >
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
                            />
                          ))}
                          {files.map((attachment) => (
                            <ChatAttachmentView
                              attachment={attachment}
                              isPending={Boolean(message.local_send_state)}
                              key={attachment.id}
                              onOpenImage={setLightboxAttachment}
                            />
                          ))}
                          {!message.body && isOwnMessage && !message.local_send_state ? (
                            <span className="mt-1 self-end">
                              <MessageDeliveryIcon delivered={wasDelivered} />
                            </span>
                          ) : null}
                          {showMessageTime ? (
                            <p className={`mt-1 text-xs leading-4 ${isOwnMessage ? "text-white" : "text-[#c5c5c5]"}`}>
                              {formattedMessageTime}
                            </p>
                          ) : null}
                        </div>
                        {message.local_send_state === "sending" ? (
                          <span className="mr-1 mt-1 text-xs text-[var(--text-secondary)]" role="status">
                            Đang gửi…
                          </span>
                        ) : null}
                        {message.local_send_state === "failed" ? (
                          <div
                            className="mr-1 mt-1 flex items-center gap-2 text-xs text-[#ffb4ab]"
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
                        <button
                          aria-label={
                            copiedMessageId === message.id
                              ? "Đã sao chép tin nhắn"
                              : "Sao chép tin nhắn"
                          }
                          className={`absolute top-2 z-10 grid size-9 place-items-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] ${
                            copiedMessageId === message.id
                              ? "text-[var(--accent)]"
                              : "text-[var(--text-secondary)] hover:text-[var(--foreground)]"
                          } transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                            isOwnMessage ? "left-[-44px]" : "right-[-44px]"
                          } ${
                            activeMessageActionsId === message.id
                              ? "pointer-events-auto opacity-100"
                              : "pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100"
                          }`}
                          onClick={(event) => {
                            event.stopPropagation();
                            void copyMessage(message);
                          }}
                          onPointerDown={(event) => event.stopPropagation()}
                          title={
                            copiedMessageId === message.id
                              ? "Đã sao chép"
                              : "Sao chép tin nhắn"
                          }
                          type="button"
                        >
                          <Icon className="size-4" name="copy" />
                        </button>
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
              {showJumpToLatest ? (
                <button
                  className="sticky bottom-3 z-10 mt-2 self-end rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 py-2 text-sm font-medium text-[var(--foreground)] shadow-sm hover:bg-[#383838] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  onClick={() => {
                    shouldScrollToLatestRef.current = true;
                    setShowJumpToLatest(false);
                    scrollElementToLatest(messagesEndRef.current);
                  }}
                  type="button"
                >
                  Tin nhắn mới ↓
                </button>
              ) : null}
            </div>
          </div>

          <div className="chat-composer-safe-area shrink-0 bg-[var(--surface-panel)] px-3 pt-2.5 sm:px-5 sm:pt-3">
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
                  className="grid size-10 place-items-center rounded-full bg-[var(--surface-elevated)] text-[var(--text-secondary)] transition-colors hover:bg-[#343434] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] sm:size-11"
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
              <div className="relative flex min-h-12 min-w-0 flex-1 items-end rounded-[26px] bg-[var(--surface-input)] px-1.5 py-1 sm:min-h-[50px] sm:px-2">
                {isEmojiPickerOpen ? (
                  <div
                    aria-label="Chọn biểu tượng cảm xúc"
                    className="absolute bottom-[calc(100%+0.65rem)] left-0 z-20 grid w-[min(19rem,calc(100vw-5rem))] grid-cols-5 gap-1 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2 shadow-md sm:grid-cols-6"
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        setIsEmojiPickerOpen(false);
                        messageInputRef.current?.focus({ preventScroll: true });
                      }
                    }}
                    role="dialog"
                  >
                    {COMPOSER_EMOJIS.map((emoji) => (
                      <button
                        aria-label={`Chèn ${emoji}`}
                        className="grid size-9 place-items-center rounded-lg text-xl transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] sm:size-10"
                        key={emoji}
                        onClick={() => {
                          setDraft((current) => `${current}${emoji}`);
                          setIsEmojiPickerOpen(false);
                          messageInputRef.current?.focus({ preventScroll: true });
                        }}
                        type="button"
                      >
                        {emoji}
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
                    className="mb-0.5 grid size-9 shrink-0 place-items-center rounded-full bg-[var(--accent)] text-white transition-colors hover:bg-[#1f75ff] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:cursor-not-allowed disabled:bg-[#3b3b3b] disabled:text-[#929292] sm:size-10"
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
                {selectedStandaloneFiles.map((attachment) => (
                  <div
                    className="flex min-w-0 max-w-full items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2.5 py-1.5"
                    key={attachment.id}
                    role="listitem"
                  >
                    <span aria-hidden="true" className="shrink-0 text-[10px] font-bold text-[var(--text-secondary)]">
                      {attachment.file_kind === "image"
                        ? "IMG"
                        : attachment.file_kind === "video"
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
              <p className="mt-2 text-xs text-[#ffb4ab]" role="alert">{attachmentNotice}</p>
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
          onClose={() => setLightboxAttachment(null)}
        />
      ) : null}
    </main>
  );
}
