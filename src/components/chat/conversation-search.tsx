"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { AttachmentFileBadge } from "@/components/chat/messages/attachment-view";
import { ConversationAvatar } from "@/components/chat/shared/conversation-avatar";
import { Icon } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { createClient } from "@/lib/supabase/client";
import { formatConversationTime, formatFileSize } from "@/lib/chat/chat-utils";
import type { Conversation, FriendshipRecord, UserProfile } from "@/types/chat";
import { LocalizedText } from "@/components/common/localized-text";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";

type SearchTab = "all" | "contacts" | "groups" | "messages" | "files";

type MessageResult = {
  id: string;
  conversation_id: string;
  sender_id: string | null;
  body: string;
  created_at: string;
};

type FileResult = {
  id: string;
  conversation_id: string;
  message_id: string;
  sender_id: string;
  file_name: string;
  file_size: number;
  file_kind: string;
  mime_type: string;
  created_at: string;
};

const TABS: Array<{ id: SearchTab; label: string }> = [
  { id: "all", label: "Tất cả" },
  { id: "contacts", label: "Liên hệ" },
  { id: "groups", label: "Nhóm" },
  { id: "messages", label: "Tin nhắn" },
  { id: "files", label: "Tệp" },
];

function SearchSection({
  title,
  count,
  onViewAll,
  force = false,
  children,
}: {
  title: string;
  count: number;
  onViewAll?: () => void;
  force?: boolean;
  children: ReactNode;
}) {
  if (count === 0 && !force) return null;

  return (
    <section className="border-b border-[var(--border-subtle)] px-2 py-2 last:border-b-0">
      <div className="flex min-h-9 items-center justify-between gap-2 px-2">
        <h2 className="truncate text-xs font-semibold text-[var(--text-secondary)]">
          {title} <span className="tabular-nums">({count}{count >= 8 ? "+" : ""})</span>
        </h2>
        {onViewAll ? (
          <button
            className="shrink-0 rounded-md px-2 py-1 text-xs font-medium text-[var(--accent)] hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            onClick={onViewAll}
            type="button"
          >
            Xem tất cả
          </button>
        ) : null}
      </div>
      <div className="space-y-0.5">{children}</div>
    </section>
  );
}

function ResultButton({
  onClick,
  children,
  label,
}: {
  onClick: () => void;
  children: ReactNode;
  label: string;
}) {
  return (
    <button
      aria-label={label}
      className="flex min-h-[62px] w-full min-w-0 items-center gap-3 rounded-lg px-2 text-left transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]"
      onClick={onClick}
      type="button"
    >
      {children}
    </button>
  );
}

export function ConversationSearch({
  query,
  currentUserId,
  currentProfile,
  isUserLoading,
  conversations,
  contacts,
  contactsLoading,
  contactsError,
  openingUserId,
  onOpenContact,
  onOpenConversation,
  onOpenMessage,
  friendships = [],
  onSendFriendRequest,
  onRespondFriendRequest,
  onCancelFriendRequest,
}: {
  query: string;
  currentUserId: string | null;
  currentProfile: UserProfile | null;
  isUserLoading: boolean;
  conversations: Conversation[];
  contacts: UserProfile[];
  contactsLoading: boolean;
  contactsError: string | null;
  openingUserId: string | null;
  onOpenContact: (profile: UserProfile) => void;
  onOpenConversation: (conversationId: string) => void;
  onOpenMessage: (conversationId: string, messageId: string) => void;
  friendships?: FriendshipRecord[];
  onSendFriendRequest?: (targetUserId: string, note?: string) => Promise<{ outcome?: string | null; error: string | null }>;
  onRespondFriendRequest?: (friendshipId: string, action: "accept" | "decline") => Promise<{ error: string | null }>;
  onCancelFriendRequest?: (targetUserId: string) => Promise<{ error: string | null }>;
}) {
  const [tab, setTab] = useState<SearchTab>("all");
  const [friendActionBusyId, setFriendActionBusyId] = useState<string | null>(null);
  const [friendActionError, setFriendActionError] = useState<string | null>(null);
  const friendshipByOtherId = useMemo(() => {
    const map = new Map<string, FriendshipRecord>();
    if (!currentUserId) return map;
    for (const record of friendships) {
      const otherId = record.requester_id === currentUserId ? record.addressee_id : record.requester_id;
      map.set(otherId, record);
    }
    return map;
  }, [currentUserId, friendships]);
  const [contentResults, setContentResults] = useState<{
    key: string;
    messages: MessageResult[];
    files: FileResult[];
    senderProfiles: Record<string, UserProfile>;
    error: string | null;
  }>({ key: "", messages: [], files: [], senderProfiles: {}, error: null });
  const normalizedQuery = query.trim();
  const normalizedLower = normalizedQuery.toLocaleLowerCase("vi");
  const hasEnoughCharacters = Array.from(normalizedQuery).length >= 2;
  const requestKey = `${currentUserId ?? ""}:${normalizedQuery}`;
  const hasCurrentContentResults = hasEnoughCharacters && Boolean(currentUserId) && contentResults.key === requestKey;
  const messages = hasCurrentContentResults ? contentResults.messages : [];
  const files = hasCurrentContentResults ? contentResults.files : [];
  const senderProfiles = hasCurrentContentResults ? contentResults.senderProfiles : {};
  const isSearchingContent = hasEnoughCharacters && Boolean(currentUserId) && !hasCurrentContentResults;
  const contentError = hasCurrentContentResults ? contentResults.error : null;

  const matchingGroups = useMemo(
    () => conversations.filter((conversation) => {
      if (conversation.kind !== "group") return false;
      return (conversation.title ?? conversation.participant.display_name)
        .toLocaleLowerCase("vi")
        .includes(normalizedLower);
    }),
    [conversations, normalizedLower],
  );

  const conversationById = useMemo(
    () => new Map(conversations.map((conversation) => [conversation.id, conversation])),
    [conversations],
  );
  const knownProfilesByIdRef = useRef(new Map<string, UserProfile>());
  useEffect(() => {
    const nextProfiles = new Map<string, UserProfile>();
    for (const contact of contacts) {
      nextProfiles.set(contact.id, contact);
    }
    for (const conversation of conversations) {
      if (conversation.kind === "group") {
        for (const member of conversation.members ?? []) {
          nextProfiles.set(member.id, member);
        }
      } else if (conversation.participant?.id) {
        nextProfiles.set(conversation.participant.id, conversation.participant);
      }
    }
    knownProfilesByIdRef.current = nextProfiles;
  }, [contacts, conversations]);

  useEffect(() => {
    if (!hasEnoughCharacters || !currentUserId) return;

    let active = true;
    const timeoutId = window.setTimeout(() => {
      const client = createClient();
      if (!client) {
        setContentResults({
          key: requestKey,
          messages: [],
          files: [],
          senderProfiles: {},
          error: "Chưa kết nối được dịch vụ tìm kiếm.",
        });
        return;
      }

      const escapedTerm = normalizedQuery.replace(/[\\%_]/g, "\\$&");
      const pattern = `%${escapedTerm}%`;

      void Promise.all([
        client
          .from("messages")
          .select("id, conversation_id, sender_id, body, created_at")
          .is("recalled_at", null)
          .ilike("body", pattern)
          .order("created_at", { ascending: false })
          .limit(8),
        client
          .from("message_attachments")
          .select("id, conversation_id, message_id, sender_id, file_name, file_size, file_kind, mime_type, created_at")
          .ilike("file_name", pattern)
          .order("created_at", { ascending: false })
          .limit(8),
      ]).then(async ([messageResult, fileResult]) => {
        if (!active) return;
        if (messageResult.error || fileResult.error) {
          setContentResults({
            key: requestKey,
            messages: [],
            files: [],
            senderProfiles: {},
            error: "Không tìm được tin nhắn hoặc tệp trong các cuộc trò chuyện của bạn.",
          });
          return;
        }

        const nextMessages = (messageResult.data ?? []) as MessageResult[];
        const nextFiles = (fileResult.data ?? []) as FileResult[];

        const senderIds = [...new Set([
          ...nextMessages.flatMap((message) => message.sender_id ? [message.sender_id] : []),
          ...nextFiles.map((file) => file.sender_id),
        ])].filter((id) => id !== currentUserId);
        const nextSenderProfiles: Record<string, UserProfile> = {};
        const missingSenderIds: string[] = [];
        for (const senderId of senderIds) {
          const cached = knownProfilesByIdRef.current.get(senderId);
          if (cached) {
            nextSenderProfiles[senderId] = cached;
          } else {
            missingSenderIds.push(senderId);
          }
        }
        if (missingSenderIds.length > 0) {
          const { data: profiles } = await client
            .from("profiles")
            .select("id, username, display_name, avatar_url")
            .in("id", missingSenderIds);
          if (!active) return;
          for (const profile of profiles ?? []) {
            nextSenderProfiles[profile.id] = profile as UserProfile;
          }
        }
        setContentResults({
          key: requestKey,
          messages: nextMessages,
          files: nextFiles,
          senderProfiles: nextSenderProfiles,
          error: null,
        });
      }).catch(() => {
        if (!active) return;
        setContentResults({
          key: requestKey,
          messages: [],
          files: [],
          senderProfiles: {},
          error: "Không tìm được tin nhắn hoặc tệp. Hãy thử lại.",
        });
      });
    }, 250);

    return () => {
      active = false;
      window.clearTimeout(timeoutId);
    };
  }, [currentUserId, hasEnoughCharacters, normalizedQuery, requestKey]);

  const visibleContacts = tab === "all" ? contacts.slice(0, 3) : contacts;
  const visibleGroups = tab === "all" ? matchingGroups.slice(0, 3) : matchingGroups;
  const visibleMessages = tab === "all" ? messages.slice(0, 3) : messages;
  const visibleFiles = tab === "all" ? files.slice(0, 3) : files;
  const showContacts = tab === "all" || tab === "contacts";
  const showGroups = tab === "all" || tab === "groups";
  const showMessages = tab === "all" || tab === "messages";
  const showFiles = tab === "all" || tab === "files";
  const senderName = (senderId: string | null) => {
    if (!senderId) return translateCurrentUiText("Người dùng Haloo");
    if (senderId === currentUserId) return translateCurrentUiText("Bạn");
    return senderProfiles[senderId]?.display_name ?? translateCurrentUiText("Người dùng Haloo");
  };

  return (
    <div className="min-w-0">
      <div className="sticky top-0 z-10 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] px-2">
        <div aria-label={translateCurrentUiText("Loại kết quả tìm kiếm")} className="flex min-w-max gap-1" role="tablist">
          {TABS.map((item) => (
            <button
              aria-selected={tab === item.id}
              className={`relative min-h-11 shrink-0 px-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)] ${
                tab === item.id ? "text-[var(--accent)]" : "text-[var(--text-secondary)] hover:text-[var(--foreground)]"
              }`}
              id={`search-tab-${item.id}`}
              key={item.id}
              onClick={() => setTab(item.id)}
              role="tab"
              type="button"
            >
              {item.label}
              {tab === item.id ? <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-[var(--accent)]" /> : null}
            </button>
          ))}
        </div>
      </div>

      {!hasEnoughCharacters ? (
        <p className="px-4 py-5 text-sm leading-5 text-[var(--text-secondary)]">
          <LocalizedText text={"Nhập ít nhất 2 ký tự để tìm liên hệ, nhóm, tin nhắn và tệp."} /></p>
      ) : null}
      {!currentUserId && isUserLoading && hasEnoughCharacters ? (
        <p className="px-4 py-5 text-sm text-[var(--text-secondary)]" role="status"><LocalizedText text={"Đang tải tài khoản…"} /></p>
      ) : null}
      {!currentUserId && !isUserLoading && hasEnoughCharacters ? (
        <p className="px-4 py-5 text-sm text-[var(--status-error)]" role="alert"><LocalizedText text={"Cần đăng nhập để tìm kiếm."} /></p>
      ) : null}
      {isSearchingContent && hasEnoughCharacters ? (
        <p className="px-4 py-3 text-xs text-[var(--text-secondary)]" role="status"><LocalizedText text={"Đang tìm tin nhắn và tệp…"} /></p>
      ) : null}
      {contentError && hasEnoughCharacters ? (
        <p className="mx-3 my-3 rounded-lg border border-[var(--status-error)]/30 bg-[var(--status-error-surface)] px-3 py-2 text-xs leading-5 text-[var(--status-error)]" role="alert">
          <LocalizedText text={contentError ?? ""} />
        </p>
      ) : null}

      {showContacts ? (
        <SearchSection force={contactsLoading || Boolean(contactsError) || tab === "contacts"} title={translateCurrentUiText("Liên hệ")} count={contacts.length} onViewAll={tab === "all" && contacts.length > 3 ? () => setTab("contacts") : undefined}>
          {contactsLoading ? <p className="px-3 py-3 text-xs text-[var(--text-secondary)]" role="status"><LocalizedText text={"Đang tìm liên hệ…"} /></p> : null}
          {!contactsLoading && contactsError ? <p className="px-3 py-3 text-xs text-[var(--status-error)]" role="alert"><LocalizedText text={contactsError ?? ""} /></p> : null}
          {friendActionError ? (
            <p className="mx-2 mb-1 rounded-lg bg-[var(--status-error)]/10 px-2.5 py-1.5 text-xs text-[var(--status-error)]" role="alert">
              <LocalizedText text={friendActionError} />
            </p>
          ) : null}
          {visibleContacts.map((profile) => {
            const relation = friendshipByOtherId.get(profile.id);
            const isSelf = profile.id === currentUserId;
            const isFriend = relation?.status === "accepted";
            const isIncomingPending =
              relation?.status === "pending" && Boolean(currentUserId) && relation.addressee_id === currentUserId;
            const isOutgoingPending =
              relation?.status === "pending" && Boolean(currentUserId) && relation.requester_id === currentUserId;
            const isBusyFriendAction = friendActionBusyId === profile.id;

            return (
              <div
                className="flex min-h-14 w-full items-center gap-2 rounded-lg px-2 py-1 transition-colors hover:bg-[var(--surface-elevated)]"
                key={profile.id}
              >
                <button
                  aria-label={`Mở cuộc trò chuyện với ${profile.display_name}`}
                  className="flex min-w-0 flex-1 items-center gap-3 px-1 py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                  onClick={() => onOpenContact(profile)}
                  type="button"
                >
                  <ProfileAvatar className="size-10 shrink-0 text-sm" profile={profile} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-[var(--foreground)]">{profile.display_name}</span>
                    <span className="mt-0.5 block truncate text-xs text-[var(--text-secondary)]">
                      {profile.username ? `@${profile.username}` : translateCurrentUiText("Người dùng Haloo")}
                    </span>
                  </span>
                </button>

                <div className="flex shrink-0 items-center gap-1.5">
                  {openingUserId === profile.id ? (
                    <span className="px-2 text-[11px] text-[var(--text-secondary)]">
                      <LocalizedText text={"Đang mở…"} />
                    </span>
                  ) : isSelf ? null : isFriend ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)]/12 px-2 py-1 text-[11px] font-medium text-[var(--accent)]">
                      <Icon className="size-3" name="user-check" />
                      <span><LocalizedText text={"Bạn bè"} /></span>
                    </span>
                  ) : isIncomingPending && onRespondFriendRequest && relation ? (
                    <button
                      className="min-h-7 rounded-full bg-[var(--accent)] px-2.5 text-[11px] font-semibold text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
                      disabled={isBusyFriendAction}
                      onClick={() => {
                        if (isBusyFriendAction) return;
                        setFriendActionBusyId(profile.id);
                        setFriendActionError(null);
                        void onRespondFriendRequest(relation.id, "accept")
                          .then((res) => { if (res.error) setFriendActionError(res.error); })
                          .finally(() => setFriendActionBusyId(null));
                      }}
                      type="button"
                    >
                      <LocalizedText text={"Chấp nhận"} />
                    </button>
                  ) : isOutgoingPending && onCancelFriendRequest && relation ? (
                    <button
                      className="min-h-7 rounded-full bg-[var(--surface-panel)] px-2.5 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
                      disabled={isBusyFriendAction}
                      onClick={() => {
                        if (isBusyFriendAction) return;
                        setFriendActionBusyId(profile.id);
                        setFriendActionError(null);
                        void onCancelFriendRequest(profile.id)
                          .then((res) => { if (res.error) setFriendActionError(res.error); })
                          .finally(() => setFriendActionBusyId(null));
                      }}
                      type="button"
                    >
                      <LocalizedText text={"Đã gửi"} />
                    </button>
                  ) : onSendFriendRequest ? (
                    <button
                      className="min-h-7 rounded-full bg-[var(--surface-panel)] px-2.5 text-[11px] font-medium text-[var(--accent)] transition-colors hover:bg-[var(--accent)]/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
                      disabled={isBusyFriendAction}
                      onClick={() => {
                        if (isBusyFriendAction) return;
                        setFriendActionBusyId(profile.id);
                        setFriendActionError(null);
                        void onSendFriendRequest(profile.id)
                          .then((res) => { if (res.error) setFriendActionError(res.error); })
                          .finally(() => setFriendActionBusyId(null));
                      }}
                      type="button"
                    >
                      <LocalizedText text={"Kết bạn"} />
                    </button>
                  ) : null}
                </div>
              </div>
            );
          })}
          {!contactsLoading && !contactsError && contacts.length === 0 && (tab === "contacts" || !contentError && !matchingGroups.length && !messages.length && !files.length) ? (
            <p className="px-3 py-3 text-xs text-[var(--text-secondary)]"><LocalizedText text={"Không tìm thấy liên hệ phù hợp."} /></p>
          ) : null}
        </SearchSection>
      ) : null}

      {showGroups ? (
        <SearchSection force={tab === "groups"} title={translateCurrentUiText("Nhóm")} count={matchingGroups.length} onViewAll={tab === "all" && matchingGroups.length > 3 ? () => setTab("groups") : undefined}>
          {visibleGroups.map((conversation) => {
            const displayName = conversation.title ?? conversation.participant.display_name;
            return (
              <ResultButton key={conversation.id} label={`Mở nhóm ${displayName}`} onClick={() => onOpenConversation(conversation.id)}>
                <ConversationAvatar className="size-10 text-xs" isGroup memberCount={conversation.memberCount} members={conversation.members} profile={{ ...conversation.participant, display_name: displayName, avatar_url: conversation.avatar_url ?? null }} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-[var(--foreground)]">{displayName}</span>
                  <span className="mt-0.5 block truncate text-xs text-[var(--text-secondary)]">{conversation.memberCount ?? conversation.members?.length ?? 0} <LocalizedText text={"thành viên"} /></span>
                </span>
                <Icon className="size-4 shrink-0 text-[var(--text-muted)]" name="users" />
              </ResultButton>
            );
          })}
          {matchingGroups.length === 0 ? <p className="px-3 py-3 text-xs text-[var(--text-secondary)]"><LocalizedText text={"Không tìm thấy nhóm phù hợp."} /></p> : null}
        </SearchSection>
      ) : null}

      {showMessages ? (
        <SearchSection force={tab === "messages"} title={translateCurrentUiText("Tin nhắn")} count={messages.length} onViewAll={tab === "all" && messages.length > 3 ? () => setTab("messages") : undefined}>
          {visibleMessages.map((message) => {
            const conversation = conversationById.get(message.conversation_id);
            const conversationName = conversation?.kind === "group"
              ? conversation.title ?? conversation.participant.display_name
              : conversation?.participant.display_name ?? translateCurrentUiText("Cuộc trò chuyện");
            return (
              <ResultButton key={message.id} label={`Mở tin nhắn trong ${conversationName}`} onClick={() => onOpenMessage(message.conversation_id, message.id)}>
                {conversation?.kind === "group" ? (
                  <ConversationAvatar className="size-10 text-xs" isGroup memberCount={conversation.memberCount} members={conversation.members} profile={{ ...conversation.participant, avatar_url: conversation.avatar_url ?? null }} />
                ) : (
                  <ProfileAvatar className="size-10 text-sm" profile={senderProfiles[message.sender_id ?? ""] ?? conversation?.participant ?? currentProfile ?? { id: "unknown", username: null, display_name: "H", avatar_url: null }} />
                )}
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-[var(--text-secondary)]">{senderName(message.sender_id)} · {conversationName}</span>
                    <time className="shrink-0 text-[10px] text-[var(--text-muted)]" dateTime={message.created_at}>{formatConversationTime(message.created_at)}</time>
                  </span>
                  <span className="mt-1 line-clamp-2 break-words text-sm leading-5 text-[var(--foreground)]">{message.body}</span>
                </span>
              </ResultButton>
            );
          })}
          {!isSearchingContent && messages.length === 0 ? <p className="px-3 py-3 text-xs text-[var(--text-secondary)]"><LocalizedText text={"Không tìm thấy tin nhắn phù hợp."} /></p> : null}
        </SearchSection>
      ) : null}

      {showFiles ? (
        <SearchSection force={tab === "files"} title={translateCurrentUiText("Tệp")} count={files.length} onViewAll={tab === "all" && files.length > 3 ? () => setTab("files") : undefined}>
          {visibleFiles.map((file) => {
            const conversation = conversationById.get(file.conversation_id);
            const conversationName = conversation?.kind === "group"
              ? conversation.title ?? conversation.participant.display_name
              : conversation?.participant.display_name ?? translateCurrentUiText("Cuộc trò chuyện");
            return (
              <ResultButton key={file.id} label={`Mở tệp ${file.file_name} trong ${conversationName}`} onClick={() => onOpenMessage(file.conversation_id, file.message_id)}>
                <AttachmentFileBadge
                  className="size-10 rounded-lg text-[10px]"
                  fileName={file.file_name}
                  mimeType={file.mime_type}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-[var(--foreground)]">{file.file_name}</span>
                  <span className="mt-0.5 block truncate text-xs text-[var(--text-secondary)]">{formatFileSize(Number(file.file_size) || 0)} · {senderName(file.sender_id)} · {conversationName}</span>
                </span>
                <time className="shrink-0 text-[10px] text-[var(--text-muted)]" dateTime={file.created_at}>{formatConversationTime(file.created_at)}</time>
              </ResultButton>
            );
          })}
          {!isSearchingContent && files.length === 0 ? <p className="px-3 py-3 text-xs text-[var(--text-secondary)]"><LocalizedText text={"Không tìm thấy tệp phù hợp."} /></p> : null}
        </SearchSection>
      ) : null}

      {hasEnoughCharacters && !contactsLoading && !isSearchingContent && contacts.length === 0 && matchingGroups.length === 0 && messages.length === 0 && files.length === 0 && !contactsError && !contentError ? (
        <p className="px-4 py-5 text-sm text-[var(--text-secondary)]"><LocalizedText text={"Không tìm thấy kết quả phù hợp."} /></p>
      ) : null}
    </div>
  );
}
