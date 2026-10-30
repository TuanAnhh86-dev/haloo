"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { loadDirectConversations } from "@/lib/chat/conversation-service";
import {
  ATTACHMENT_MIME_TYPES,
  CHAT_ATTACHMENT_BUCKET,
  MAX_ATTACHMENT_COUNT,
  MAX_ATTACHMENT_FILE_SIZE,
  MAX_ATTACHMENT_TOTAL_SIZE,
  describeSupabaseError,
  getAttachmentKind,
  getMessagePreview,
  mergeConversationMessages,
  mergeIds,
  readMonotonicTime,
  readWallClockTime,
  resolveAttachmentMimeType,
  sortMessages,
  shouldKeepConversationPreview,
  scrollElementToLatest,
} from "@/lib/chat/chat-utils";
import {
  attachMessageFiles,
  fetchDeliveredMessageIds,
  fetchMessageAttachments,
  fetchMessagesAfter,
  fetchOlderMessages,
  fetchRecipientReadAt,
  fetchRecentMessages,
  markConversationRead,
  markMessagesDelivered,
} from "@/lib/chat/message-service";
import { createClient, type SupabaseBrowserClient } from "@/lib/supabase/client";
import { getSupabaseConfig, SUPABASE_CONFIG_ERROR } from "@/lib/supabase/config";
import type { ChatAttachment, ChatMessage, Conversation, RealtimeStatus, UserProfile } from "@/types/chat";

export function useChatController() {
  const supabaseConfigured = Boolean(getSupabaseConfig());
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [currentProfile, setCurrentProfile] = useState<UserProfile | null>(null);
  const [isLoadingProfile, setIsLoadingProfile] = useState(supabaseConfigured);
  const [profileError, setProfileError] = useState<string | null>(
    supabaseConfigured ? null : SUPABASE_CONFIG_ERROR,
  );
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [isLoadingConversations, setIsLoadingConversations] = useState(supabaseConfigured);
  const [conversationListError, setConversationListError] = useState<string | null>(
    supabaseConfigured ? null : SUPABASE_CONFIG_ERROR,
  );
  const [conversationReloadAttempt, setConversationReloadAttempt] = useState(0);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [isThreadOpen, setIsThreadOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [activeMessageActionsId, setActiveMessageActionsId] = useState<string | null>(null);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [messageError, setMessageError] = useState<string | null>(null);
  const [isMessageLoadError, setIsMessageLoadError] = useState(false);
  const [messageReloadAttempt, setMessageReloadAttempt] = useState(0);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [isLoadingOlderMessages, setIsLoadingOlderMessages] = useState(false);
  const [olderMessagesError, setOlderMessagesError] = useState<string | null>(null);
  const [deliveredMessageIds, setDeliveredMessageIds] = useState<Set<string>>(() => new Set());
  const [recipientLastReadAt, setRecipientLastReadAt] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [selectedAttachmentsByConversation, setSelectedAttachmentsByConversation] = useState<
    Record<string, ChatAttachment[]>
  >({});
  const [attachmentNotice, setAttachmentNotice] = useState<string | null>(null);
  const [lightboxAttachment, setLightboxAttachment] = useState<ChatAttachment | null>(null);
  const [isEmojiPickerOpen, setIsEmojiPickerOpen] = useState(false);
  const [isAttachmentMenuOpen, setIsAttachmentMenuOpen] = useState(false);
  const [pendingSendCount, setPendingSendCount] = useState(0);
  const [realtimeStatus, setRealtimeStatus] = useState<RealtimeStatus>("idle");
  const [search, setSearch] = useState("");
  const [searchResults, setSearchResults] = useState<UserProfile[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [openingUserId, setOpeningUserId] = useState<string | null>(null);
  const [conversationError, setConversationError] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const messageInputRef = useRef<HTMLTextAreaElement>(null);
  const mediaFileInputRef = useRef<HTMLInputElement>(null);
  const folderFileInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesScrollRef = useRef<HTMLDivElement>(null);
  const shouldScrollToLatestRef = useRef(true);
  const pendingScrollRestoreRef = useRef<number | null>(null);
  const pendingPrependScrollRestoreRef = useRef<{ scrollTop: number; scrollHeight: number } | null>(null);
  const conversationScrollPositionsRef = useRef(
    new Map<string, { scrollTop: number; isNearBottom: boolean }>(),
  );
  const copyFeedbackTimeoutRef = useRef<number | null>(null);
  const activeIdRef = useRef<string | null>(null);
  const loadedMessagesRef = useRef<ChatMessage[] | null>(null);
  const pendingMessagesRef = useRef(new Map<string, ChatMessage[]>());
  const sendQueuesRef = useRef(new Map<string, Promise<void>>());
  const queuedSendIdsRef = useRef(new Set<string>());
  const optimisticTimestampRef = useRef(0);
  const loadingOlderRef = useRef(false);
  const syncRecentMessagesRef = useRef<(() => Promise<void>) | null>(null);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const activeConversation =
    conversations.find((conversation) => conversation.id === activeId) ?? null;
  const activeRecipientId = activeConversation?.participant.id ?? null;
  const selectedAttachments = activeId
    ? selectedAttachmentsByConversation[activeId] ?? []
    : [];
  const normalizedSearch = search.trim();

  const savePendingMessage = useCallback((message: ChatMessage) => {
    const conversationMessages = pendingMessagesRef.current.get(message.conversation_id) ?? [];
    const nextMessages = conversationMessages.filter(
      (item) => item.client_message_id !== message.client_message_id,
    );
    nextMessages.push(message);
    pendingMessagesRef.current.set(
      message.conversation_id,
      sortMessages(nextMessages),
    );
    if (activeIdRef.current === message.conversation_id) {
      setMessages((current) =>
        mergeConversationMessages(current, [message], message.conversation_id),
      );
    }
  }, []);

  const removePendingMessage = useCallback((conversationId: string, clientMessageId: string) => {
    const conversationMessages = pendingMessagesRef.current.get(conversationId) ?? [];
    const nextMessages = conversationMessages.filter(
      (message) => message.client_message_id !== clientMessageId,
    );
    if (nextMessages.length === 0) pendingMessagesRef.current.delete(conversationId);
    else pendingMessagesRef.current.set(conversationId, nextMessages);
  }, []);

  const reconcilePendingMessages = useCallback((conversationId: string, confirmedMessages: ChatMessage[]) => {
    for (const message of confirmedMessages) {
      if (message.client_message_id) {
        removePendingMessage(conversationId, message.client_message_id);
      }
    }
  }, [removePendingMessage]);

  useEffect(() => {
    const maybeClient = createClient();
    if (!maybeClient) return;
    const client: SupabaseBrowserClient = maybeClient;

    let isActive = true;

    async function loadCurrentProfile() {
      const {
        data: { user },
        error: userError,
      } = await client.auth.getUser();

      if (!isActive) return;
      if (userError || !user) {
        const authError = "Không tải được tài khoản. Hãy đăng nhập lại.";
        setProfileError(authError);
        setConversationListError(authError);
        setIsLoadingProfile(false);
        setIsLoadingConversations(false);
        return;
      }

      setCurrentUserId(user.id);
      const { data, error } = await client
        .from("profiles")
        .select("id, username, display_name, avatar_url")
        .eq("id", user.id)
        .maybeSingle();

      if (!isActive) return;
      if (error) {
        setProfileError("Không tải được hồ sơ. Kiểm tra migration và quyền truy cập profiles.");
        setIsLoadingProfile(false);
        return;
      }

      if (data) {
        setCurrentProfile(data as UserProfile);
        setProfileError(null);
        setIsLoadingProfile(false);
        return;
      }

      const metadataName = user.user_metadata?.display_name;
      setCurrentProfile({
        id: user.id,
        username: null,
        display_name:
          typeof metadataName === "string" && metadataName.trim()
            ? metadataName.trim()
            : "Người dùng",
        avatar_url: null,
      });
      setProfileError("Chưa tìm thấy hồ sơ trong database. Hãy kiểm tra migration tạo profiles.");
      setIsLoadingProfile(false);
    }

    void loadCurrentProfile();
    return () => {
      isActive = false;
    };
  }, []);

  useEffect(() => {
    if (!currentUserId) return;

    let isActive = true;
    const userId = currentUserId;
    const client = createClient();
    if (!client) return;

    const channel = client
      .channel(`inbox-delivery:${userId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
        },
        (payload) => {
          if (!isActive) return;

          const row = payload.new as Record<string, unknown>;
          if (
            typeof row.id !== "string" ||
            typeof row.conversation_id !== "string" ||
            row.sender_id === userId ||
            (row.sender_id !== null && typeof row.sender_id !== "string") ||
            typeof row.body !== "string" ||
            typeof row.created_at !== "string" ||
            (row.client_message_id !== null && typeof row.client_message_id !== "string")
          ) {
            return;
          }

          const incomingMessage: ChatMessage = {
            id: row.id,
            conversation_id: row.conversation_id,
            sender_id: row.sender_id as string | null,
            client_message_id:
              typeof row.client_message_id === "string" ? row.client_message_id : null,
            body: row.body,
            created_at: row.created_at,
          };

          void markMessagesDelivered(
            client,
            [incomingMessage],
            incomingMessage.conversation_id,
            userId,
          );
          setConversations((current) => {
            const existing = current.find(
              (conversation) => conversation.id === incomingMessage.conversation_id,
            );
            if (!existing) return current;
            if (shouldKeepConversationPreview(existing, incomingMessage)) return current;

            return [
              {
                ...existing,
                lastMessage: getMessagePreview(incomingMessage),
                lastMessageAt: incomingMessage.created_at,
              },
              ...current.filter(
                (conversation) => conversation.id !== incomingMessage.conversation_id,
              ),
            ];
          });
        },
      )
      .subscribe();

    return () => {
      isActive = false;
      void client.removeChannel(channel);
    };
  }, [currentUserId]);

  useEffect(() => {
    if (!currentUserId) return;

    const client = createClient();
    if (!client) return;

    let isActive = true;

    void loadDirectConversations(client, currentUserId).then((result) => {
      if (!isActive) return;
      setConversations((current) => {
        const merged = new Map(result.conversations.map((conversation) => [conversation.id, conversation]));
        for (const conversation of current) {
          if (!merged.has(conversation.id)) merged.set(conversation.id, conversation);
        }
        return [...merged.values()];
      });
      setConversationListError(
        result.error
          ? "Không tải được danh sách chat. Kiểm tra quyền thành viên và RLS."
          : null,
      );
      setIsLoadingConversations(false);
    });

    return () => {
      isActive = false;
    };
  }, [currentUserId, conversationReloadAttempt]);

  useEffect(() => {
    const searchTerm = search.trim().replace(/[%_\\]/g, "\\$&");

    if (!currentUserId || Array.from(searchTerm).length < 2) return;

    let isActive = true;
    const timeoutId = window.setTimeout(async () => {
      const client = createClient();
      if (!client) {
        setSearchError(SUPABASE_CONFIG_ERROR);
        setIsSearching(false);
        return;
      }

      setIsSearching(true);
      setSearchError(null);
      setSearchResults([]);

      const pattern = `${searchTerm}%`;
      const [nameResult, usernameResult] = await Promise.all([
        client
          .from("profiles")
          .select("id, username, display_name, avatar_url")
          .neq("id", currentUserId)
          .ilike("display_name", pattern)
          .order("display_name")
          .limit(8),
        client
          .from("profiles")
          .select("id, username, display_name, avatar_url")
          .neq("id", currentUserId)
          .ilike("username", pattern)
          .order("username")
          .limit(8),
      ]);

      if (!isActive) return;

      if (nameResult.error || usernameResult.error) {
        setSearchError("Không tìm kiếm được người dùng. Hãy kiểm tra bảng profiles và quyền RLS.");
        setSearchResults([]);
        setIsSearching(false);
        return;
      }

      const uniqueProfiles = new Map<string, UserProfile>();
      for (const profile of [...(nameResult.data ?? []), ...(usernameResult.data ?? [])]) {
        uniqueProfiles.set(profile.id, profile as UserProfile);
      }

      setSearchResults([...uniqueProfiles.values()].slice(0, 12));
      setIsSearching(false);
    }, 250);

    return () => {
      isActive = false;
      window.clearTimeout(timeoutId);
    };
  }, [currentUserId, search]);

  useEffect(() => {
    if (!activeId || !currentUserId || !activeRecipientId) return;
    const conversationId = activeId;
    const userId = currentUserId;
    const recipientId = activeRecipientId;

    let isActive = true;
    async function loadMessages() {
      const client = createClient();
      if (!client) {
        if (isActive) {
          setMessageError(SUPABASE_CONFIG_ERROR);
          setIsLoadingMessages(false);
        }
        return;
      }

      const { messages: recentMessages, hasMore, error } = await fetchRecentMessages(
        client,
        conversationId,
      );

      if (!isActive) return;

      if (error) {
        setMessageError("Không tải được lịch sử tin nhắn.");
        setIsMessageLoadError(true);
        setMessages(pendingMessagesRef.current.get(conversationId) ?? []);
        loadedMessagesRef.current = [];
        setHasOlderMessages(false);
        setIsLoadingMessages(false);
        void syncRecentMessagesRef.current?.();
        return;
      }

      reconcilePendingMessages(conversationId, recentMessages);
      loadedMessagesRef.current = mergeConversationMessages(
        loadedMessagesRef.current ?? [],
        recentMessages,
        conversationId,
      );
      setHasOlderMessages(hasMore);
      setOlderMessagesError(null);
      setMessages((current) =>
        mergeConversationMessages(current, recentMessages, conversationId),
      );
      setMessageError(null);
      setIsMessageLoadError(false);
      setIsLoadingMessages(false);
      void markMessagesDelivered(client, recentMessages, conversationId, userId);
      const latestMessage = recentMessages[recentMessages.length - 1];
      if (isThreadOpen && latestMessage) {
        void markConversationRead(
          client,
          conversationId,
          userId,
          latestMessage.created_at,
        );
      }

      const [receiptResult, readResult] = await Promise.all([
        fetchDeliveredMessageIds(
          client,
          conversationId,
          userId,
          recentMessages
            .filter((message) => message.sender_id === userId)
            .map((message) => message.id),
        ),
        fetchRecipientReadAt(client, conversationId, recipientId),
      ]);
      if (!isActive) return;
      setDeliveredMessageIds((current) => mergeIds(current, receiptResult.messageIds));
      setRecipientLastReadAt(readResult.lastReadAt);
      void syncRecentMessagesRef.current?.();
    }

    void loadMessages();
    return () => {
      isActive = false;
    };
  }, [activeId, currentUserId, activeRecipientId, isThreadOpen, messageReloadAttempt, reconcilePendingMessages]);

  useEffect(() => {
    if (!activeId || !currentUserId || !activeRecipientId) return;
    const conversationId = activeId;
    const userId = currentUserId;
    const recipientId = activeRecipientId;

    let isActive = true;
    const maybeClient = createClient();
    if (!maybeClient) return;
    const client: SupabaseBrowserClient = maybeClient;
    let syncInFlight = false;

    async function syncRecentMessages() {
      if (syncInFlight) return;
      const latestLoadedMessage = loadedMessagesRef.current?.at(-1) ?? null;

      syncInFlight = true;
      try {
        const catchupResult = latestLoadedMessage
          ? await fetchMessagesAfter(client, conversationId, latestLoadedMessage)
          : await fetchRecentMessages(client, conversationId);
        const recentMessages = catchupResult.messages;
        const error = catchupResult.error;
        if (!isActive || error) return;

        if (!latestLoadedMessage && "hasMore" in catchupResult) {
          setHasOlderMessages(catchupResult.hasMore);
        }
        setMessageError(null);
        setIsMessageLoadError(false);
        reconcilePendingMessages(conversationId, recentMessages);
        const knownMessageIds = new Set(
          (loadedMessagesRef.current ?? []).map((message) => message.id),
        );
        const newMessages = recentMessages.filter((message) => !knownMessageIds.has(message.id));
        loadedMessagesRef.current = mergeConversationMessages(
          loadedMessagesRef.current ?? [],
          recentMessages,
          conversationId,
        );
        if (newMessages.length > 0 && !shouldScrollToLatestRef.current) {
          setShowJumpToLatest(true);
        }
        setMessages((current) =>
          mergeConversationMessages(current, recentMessages, conversationId),
        );
        void markMessagesDelivered(client, newMessages, conversationId, userId);
        const latestMessage = recentMessages[recentMessages.length - 1];
        if (isThreadOpen && latestMessage) {
          void markConversationRead(
            client,
            conversationId,
            userId,
            latestMessage.created_at,
          );
        }

        const ownLoadedMessageIds = (loadedMessagesRef.current ?? [])
          .filter((message) => message.sender_id === userId)
          .map((message) => message.id);
        const [receiptResult, readResult] = await Promise.all([
          fetchDeliveredMessageIds(client, conversationId, userId, ownLoadedMessageIds),
          fetchRecipientReadAt(client, conversationId, recipientId),
        ]);
        if (!isActive) return;
        if (!receiptResult.error) {
          setDeliveredMessageIds((current) =>
            mergeIds(current, receiptResult.messageIds),
          );
        }
        if (!readResult.error) setRecipientLastReadAt(readResult.lastReadAt);
      } catch (error) {
        if (process.env.NODE_ENV === "development") {
          console.warn("[chat] realtime catch-up failed", error);
        }
      } finally {
        syncInFlight = false;
      }
    }

    syncRecentMessagesRef.current = syncRecentMessages;

    const channel = client
      .channel(`conversation:${conversationId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          if (!isActive) return;

          const row = payload.new as Record<string, unknown>;
          if (
            typeof row.id !== "string" ||
            row.conversation_id !== conversationId ||
            typeof row.body !== "string" ||
            typeof row.created_at !== "string" ||
            (row.sender_id !== null && typeof row.sender_id !== "string") ||
            (row.client_message_id !== null && typeof row.client_message_id !== "string")
          ) {
            return;
          }

          const incomingMessage: ChatMessage = {
            id: row.id,
            conversation_id: conversationId,
            sender_id: row.sender_id as string | null,
            client_message_id:
              typeof row.client_message_id === "string" ? row.client_message_id : null,
            body: row.body,
            created_at: row.created_at,
          };

          const isNewMessage = !loadedMessagesRef.current?.some(
            (message) =>
              message.id === incomingMessage.id ||
              (incomingMessage.client_message_id !== null &&
                message.client_message_id === incomingMessage.client_message_id),
          );
          if (incomingMessage.client_message_id) {
            removePendingMessage(conversationId, incomingMessage.client_message_id);
          }
          loadedMessagesRef.current = mergeConversationMessages(
            loadedMessagesRef.current ?? [],
            [incomingMessage],
            conversationId,
          );
          if (isNewMessage && !shouldScrollToLatestRef.current) {
            setShowJumpToLatest(true);
          }
          setMessages((current) =>
            mergeConversationMessages(current, [incomingMessage], conversationId),
          );
          void attachMessageFiles(client, conversationId, [incomingMessage]).then(
            ([messageWithAttachments]) => {
              if (!isActive || !messageWithAttachments) return;
              loadedMessagesRef.current = mergeConversationMessages(
                loadedMessagesRef.current ?? [],
                [messageWithAttachments],
                conversationId,
              );
              setMessages((current) =>
                mergeConversationMessages(current, [messageWithAttachments], conversationId),
              );
            },
          );
          setConversations((current) => {
            const existing = current.find((conversation) => conversation.id === conversationId);
            if (!existing) return current;
            if (shouldKeepConversationPreview(existing, incomingMessage)) return current;

            return [
              {
                ...existing,
                lastMessage: getMessagePreview(incomingMessage),
                lastMessageAt: incomingMessage.created_at,
              },
              ...current.filter((conversation) => conversation.id !== conversationId),
            ];
          });
          if (incomingMessage.sender_id !== userId) {
            if (isThreadOpen) {
              void markConversationRead(
                client,
                conversationId,
                userId,
                incomingMessage.created_at,
              );
            }
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "message_receipts",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          if (!isActive) return;

          const row = payload.new as Record<string, unknown>;
          if (
            row.conversation_id !== conversationId ||
            row.user_id === userId ||
            typeof row.message_id !== "string"
          ) {
            return;
          }

          setDeliveredMessageIds((current) => {
            return mergeIds(current, [row.message_id as string]);
          });
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "conversation_members",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          if (!isActive) return;

          const row = payload.new as Record<string, unknown>;
          if (row.conversation_id !== conversationId || row.user_id !== recipientId) return;

          setRecipientLastReadAt(
            typeof row.last_read_at === "string" ? row.last_read_at : null,
          );
        },
      )
      .subscribe((status) => {
        if (!isActive) return;

        if (status === "SUBSCRIBED") {
          if (loadedMessagesRef.current !== null) {
            void syncRecentMessages();
          }
          setRealtimeStatus("connected");
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setRealtimeStatus("error");
        } else if (status === "CLOSED") {
          setRealtimeStatus("idle");
        } else {
          setRealtimeStatus("connecting");
        }
      });

    return () => {
      isActive = false;
      if (syncRecentMessagesRef.current === syncRecentMessages) {
        syncRecentMessagesRef.current = null;
      }
      void client.removeChannel(channel);
    };
  }, [activeId, currentUserId, activeRecipientId, isThreadOpen, reconcilePendingMessages, removePendingMessage]);

  useEffect(() => {
    if (isLoadingMessages) return;

    const scrollContainer = messagesScrollRef.current;
    const prependRestore = pendingPrependScrollRestoreRef.current;
    if (scrollContainer && prependRestore) {
      scrollContainer.scrollTop =
        prependRestore.scrollTop + (scrollContainer.scrollHeight - prependRestore.scrollHeight);
      pendingPrependScrollRestoreRef.current = null;
      return;
    }

    const savedScrollTop = pendingScrollRestoreRef.current;
    if (scrollContainer && savedScrollTop !== null) {
      scrollContainer.scrollTop = savedScrollTop;
      pendingScrollRestoreRef.current = null;
      return;
    }

    if (shouldScrollToLatestRef.current) {
      scrollElementToLatest(messagesEndRef.current);
    }
  }, [messages, isLoadingMessages]);

  useEffect(() => {
    const input = messageInputRef.current;
    if (!input) return;

    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 128)}px`;
  }, [draft]);

  useEffect(
    () => () => {
      if (copyFeedbackTimeoutRef.current !== null) {
        window.clearTimeout(copyFeedbackTimeoutRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    if (activeId && isThreadOpen) messageInputRef.current?.focus();
  }, [activeId, isThreadOpen]);

  function openConversation(id: string) {
    if (activeId === id) {
      setIsThreadOpen(true);
      return;
    }
    rememberActiveConversationScroll();
    restoreConversationScroll(id);
    activeIdRef.current = id;
    setActiveMessageActionsId(null);
    setShowJumpToLatest(false);
    setActiveId(id);
    loadedMessagesRef.current = null;
    setDeliveredMessageIds(new Set());
    setRecipientLastReadAt(null);
    setRealtimeStatus("connecting");
    setConversationError(null);
    setMessageError(null);
    setIsMessageLoadError(false);
    setHasOlderMessages(false);
    setOlderMessagesError(null);
    setIsLoadingOlderMessages(false);
    loadingOlderRef.current = false;
    pendingPrependScrollRestoreRef.current = null;
    setMessages(pendingMessagesRef.current.get(id) ?? []);
    setIsLoadingMessages(true);
    setDraft("");
    setIsEmojiPickerOpen(false);
    setIsAttachmentMenuOpen(false);
    setIsThreadOpen(true);
  }

  function startNewConversation() {
    setSearch("");
    setConversationError(null);
    setIsThreadOpen(false);
    window.requestAnimationFrame(() => searchInputRef.current?.focus());
  }

  function rememberActiveConversationScroll() {
    const conversationId = activeIdRef.current;
    const element = messagesScrollRef.current;
    if (!conversationId || !element) return;

    conversationScrollPositionsRef.current.set(conversationId, {
      scrollTop: element.scrollTop,
      isNearBottom:
        element.scrollHeight - element.scrollTop - element.clientHeight < 120,
    });
  }

  function restoreConversationScroll(conversationId: string) {
    const savedPosition = conversationScrollPositionsRef.current.get(conversationId);
    pendingScrollRestoreRef.current = savedPosition?.scrollTop ?? null;
    shouldScrollToLatestRef.current = savedPosition?.isNearBottom ?? true;
  }

  function retryConversationLoad() {
    setIsLoadingConversations(true);
    setConversationListError(null);
    setConversationReloadAttempt((attempt) => attempt + 1);
  }

  function retryMessageLoad() {
    if (!activeId) return;
    setIsLoadingMessages(true);
    setIsMessageLoadError(false);
    setMessageError(null);
    setMessageReloadAttempt((attempt) => attempt + 1);
  }

  async function loadOlderMessages() {
    const conversationId = activeIdRef.current;
    const serverMessages = loadedMessagesRef.current ?? [];
    const oldestMessage = serverMessages[0];
    if (
      !conversationId ||
      !oldestMessage ||
      !hasOlderMessages ||
      loadingOlderRef.current
    ) {
      return;
    }

    const client = createClient();
    if (!client) {
      setOlderMessagesError(SUPABASE_CONFIG_ERROR);
      return;
    }

    loadingOlderRef.current = true;
    setIsLoadingOlderMessages(true);
    setOlderMessagesError(null);
    const scrollContainer = messagesScrollRef.current;
    if (scrollContainer) {
      pendingPrependScrollRestoreRef.current = {
        scrollTop: scrollContainer.scrollTop,
        scrollHeight: scrollContainer.scrollHeight,
      };
    }

    try {
      const { messages: olderMessages, hasMore, error } = await fetchOlderMessages(
        client,
        conversationId,
        oldestMessage,
      );
      if (activeIdRef.current !== conversationId) return;
      if (error) {
        pendingPrependScrollRestoreRef.current = null;
        setOlderMessagesError("Không tải được tin nhắn cũ hơn. Hãy thử lại.");
        return;
      }

      loadedMessagesRef.current = mergeConversationMessages(
        loadedMessagesRef.current ?? [],
        olderMessages,
        conversationId,
      );
      reconcilePendingMessages(conversationId, olderMessages);
      setMessages((current) =>
        mergeConversationMessages(current, olderMessages, conversationId),
      );
      setHasOlderMessages(hasMore);
      if (currentUserId) {
        void markMessagesDelivered(client, olderMessages, conversationId, currentUserId);
        const ownMessageIds = olderMessages
          .filter((message) => message.sender_id === currentUserId)
          .map((message) => message.id);
        const receiptResult = await fetchDeliveredMessageIds(
          client,
          conversationId,
          currentUserId,
          ownMessageIds,
        );
        if (activeIdRef.current === conversationId && !receiptResult.error) {
          setDeliveredMessageIds((current) =>
            mergeIds(current, receiptResult.messageIds),
          );
        }
      }
    } catch {
      if (activeIdRef.current === conversationId) {
        pendingPrependScrollRestoreRef.current = null;
        setOlderMessagesError("Không tải được tin nhắn cũ hơn. Hãy thử lại.");
      }
    } finally {
      if (activeIdRef.current === conversationId) {
        loadingOlderRef.current = false;
        setIsLoadingOlderMessages(false);
      }
    }
  }

  function updatePendingAttachment(
    message: ChatMessage,
    attachmentId: string,
    update: Partial<ChatAttachment>,
  ) {
    const current = (pendingMessagesRef.current.get(message.conversation_id) ?? []).find(
      (candidate) => candidate.client_message_id === message.client_message_id,
    ) ?? message;
    const nextMessage: ChatMessage = {
      ...current,
      attachments: (current.attachments ?? []).map((attachment) =>
        attachment.id === attachmentId ? { ...attachment, ...update } : attachment,
      ),
    };
    savePendingMessage(nextMessage);
    return nextMessage;
  }

  async function persistPendingAttachmentMessage(
    message: ChatMessage,
    client: SupabaseBrowserClient,
    requestStartedAt: number,
  ) {
    let currentMessage = message;
    try {
      for (const originalAttachment of message.attachments ?? []) {
        const currentAttachment =
          currentMessage.attachments?.find((attachment) => attachment.id === originalAttachment.id) ??
          originalAttachment;
        if (currentAttachment.local_send_state === "uploaded") continue;
        if (!currentAttachment.local_file) {
          throw new Error("Tệp tạm thời không còn trong phiên này. Hãy chọn tệp lại.");
        }

        currentMessage = updatePendingAttachment(message, currentAttachment.id, {
          local_send_state: "uploading",
          local_error: undefined,
        });
        let uploadError: unknown = null;
        try {
          const result = await client.storage
            .from(CHAT_ATTACHMENT_BUCKET)
            .upload(currentAttachment.storage_path, currentAttachment.local_file, {
              cacheControl: "3600",
              contentType: currentAttachment.mime_type,
              upsert: false,
            });
          uploadError = result.error;
        } catch (error) {
          uploadError = error;
        }
        if (uploadError) {
          let existingUpload: Blob | null = null;
          try {
            const result = await client.storage
              .from(CHAT_ATTACHMENT_BUCKET)
              .download(currentAttachment.storage_path);
            existingUpload = result.data;
          } catch {
            // A failed confirmation leaves the same path available for retry.
          }
          if (existingUpload) {
            currentMessage = updatePendingAttachment(message, currentAttachment.id, {
              local_send_state: "uploaded",
              local_error: undefined,
            });
            continue;
          }
          currentMessage = updatePendingAttachment(message, currentAttachment.id, {
            local_send_state: "failed",
            local_error: describeSupabaseError(uploadError),
          });
          throw uploadError;
        }

        currentMessage = updatePendingAttachment(message, currentAttachment.id, {
          local_send_state: "uploaded",
          local_error: undefined,
        });
      }

      const attachmentPayload = (currentMessage.attachments ?? []).map((attachment) => ({
        id: attachment.id,
        file_name: attachment.file_name,
        file_size: attachment.file_size,
        mime_type: attachment.mime_type,
        storage_path: attachment.storage_path,
        file_kind: attachment.file_kind,
        folder_name: attachment.folder_name ?? null,
        relative_path: attachment.relative_path ?? null,
      }));
      const { data, error } = await client.rpc("create_message_with_attachments", {
        p_conversation_id: message.conversation_id,
        p_client_message_id: message.client_message_id,
        p_body: message.body,
        p_attachments: attachmentPayload,
      });
      if (error) throw error;

      const result = data as {
        message?: ChatMessage;
        attachments?: ChatAttachment[];
      } | null;
      if (!result?.message?.id) {
        throw new Error("Supabase không trả về tin nhắn đã lưu.");
      }

      const attachmentMap = await fetchMessageAttachments(
        client,
        message.conversation_id,
        [result.message.id],
      );
      const confirmedMessage: ChatMessage = {
        ...result.message,
        attachments:
          attachmentMap.get(result.message.id) ?? result.attachments ?? [],
      };
      reconcilePendingMessages(message.conversation_id, [confirmedMessage]);
      if (activeIdRef.current === message.conversation_id) {
        loadedMessagesRef.current = mergeConversationMessages(
          loadedMessagesRef.current ?? [],
          [confirmedMessage],
          message.conversation_id,
        );
        setMessages((current) =>
          mergeConversationMessages(current, [confirmedMessage], message.conversation_id),
        );
      }
      setConversations((current) => {
        const existing = current.find((conversation) => conversation.id === message.conversation_id);
        if (!existing || shouldKeepConversationPreview(existing, confirmedMessage)) return current;
        return [
          {
            ...existing,
            lastMessage: getMessagePreview(confirmedMessage),
            lastMessageAt: confirmedMessage.created_at,
          },
          ...current.filter((conversation) => conversation.id !== message.conversation_id),
        ];
      });

      if (process.env.NODE_ENV === "development") {
        console.info("[chat] attachment message confirmed", {
          clientMessageId: message.client_message_id,
          attachmentCount: attachmentPayload.length,
          databaseResponseMs: Math.round(readMonotonicTime() - requestStartedAt),
        });
      }
    } catch (error) {
      const latestPending = (pendingMessagesRef.current.get(message.conversation_id) ?? []).find(
        (candidate) => candidate.client_message_id === message.client_message_id,
      );
      if (!latestPending) return;
      savePendingMessage({
        ...latestPending,
        local_send_state: "failed",
        local_error: describeSupabaseError(error),
      });
      if (process.env.NODE_ENV === "development") {
        console.error(
          `[chat] attachment message failed: ${describeSupabaseError(error)}`,
        );
      }
    }
  }

  async function persistPendingMessage(message: ChatMessage) {
    const client = createClient();
    if (!client || !currentUserId || !message.client_message_id) {
      savePendingMessage({
        ...message,
        local_send_state: "failed",
        local_error: "Không có kết nối Supabase hoặc phiên đăng nhập đã hết hạn.",
      });
      return;
    }

    const requestStartedAt = readMonotonicTime();
    if (message.attachments?.length) {
      await persistPendingAttachmentMessage(message, client, requestStartedAt);
      return;
    }

    let savedMessage: ChatMessage | null = null;
    let sendError: { code?: string; message?: string; details?: string | null; hint?: string | null } | null = null;

    try {
      const { data, error } = await client
        .from("messages")
        .insert({
          conversation_id: message.conversation_id,
          sender_id: currentUserId,
          client_message_id: message.client_message_id,
          body: message.body,
        })
        .select("id, conversation_id, sender_id, client_message_id, body, created_at")
        .single();

      if (error) {
        sendError = error;
      } else if (data) {
        savedMessage = data as ChatMessage;
      }

      // A duplicate key means an earlier attempt reached Postgres but its
      // response was lost. Read the existing row and confirm that same send.
      if (!savedMessage && error?.code === "23505") {
        const { data: existingMessage, error: lookupError } = await client
          .from("messages")
          .select("id, conversation_id, sender_id, client_message_id, body, created_at")
          .eq("conversation_id", message.conversation_id)
          .eq("sender_id", currentUserId)
          .eq("client_message_id", message.client_message_id)
          .maybeSingle();
        if (!lookupError && existingMessage) {
          savedMessage = existingMessage as ChatMessage;
          sendError = null;
        } else if (lookupError) {
          sendError = lookupError;
        }
      }
    } catch (caughtError) {
      sendError = {
        message: caughtError instanceof Error ? caughtError.message : String(caughtError),
      };
    }

    if (!savedMessage) {
      const stillPending = (pendingMessagesRef.current.get(message.conversation_id) ?? []).some(
        (pendingMessage) => pendingMessage.client_message_id === message.client_message_id,
      );
      if (!stillPending) return;

      if (process.env.NODE_ENV === "development") {
        const errorDescription = sendError
          ? describeSupabaseError(sendError)
          : "Supabase không trả về tin nhắn đã lưu.";
        console.error(
          `[chat] message insert failed: ${errorDescription} | clientMessageId=${message.client_message_id}`,
        );
      }
      savePendingMessage({
        ...message,
        local_send_state: "failed",
        local_error: sendError
          ? describeSupabaseError(sendError)
          : "Supabase không xác nhận đã lưu tin nhắn.",
      });
      return;
    }

    const confirmedMessage = savedMessage;
    reconcilePendingMessages(message.conversation_id, [confirmedMessage]);
    if (activeIdRef.current === message.conversation_id) {
      loadedMessagesRef.current = mergeConversationMessages(
        loadedMessagesRef.current ?? [],
        [confirmedMessage],
        message.conversation_id,
      );
      setMessages((current) =>
        mergeConversationMessages(current, [confirmedMessage], message.conversation_id),
      );
    }
    setConversations((current) => {
      const existing = current.find((conversation) => conversation.id === message.conversation_id);
      if (!existing) return current;
      if (shouldKeepConversationPreview(existing, confirmedMessage)) return current;
      return [
        {
          ...existing,
          lastMessage: getMessagePreview(confirmedMessage),
          lastMessageAt: confirmedMessage.created_at,
        },
        ...current.filter((conversation) => conversation.id !== message.conversation_id),
      ];
    });

    if (process.env.NODE_ENV === "development") {
      console.info("[chat] message confirmed", {
        clientMessageId: message.client_message_id,
        insertResponseMs: Math.round(readMonotonicTime() - requestStartedAt),
      });
    }
  }

  function enqueueMessage(message: ChatMessage) {
    const clientMessageId = message.client_message_id;
    if (!clientMessageId || queuedSendIdsRef.current.has(clientMessageId)) return;

    queuedSendIdsRef.current.add(clientMessageId);
    savePendingMessage({
      ...message,
      local_send_state: "sending",
      local_error: undefined,
    });
    setPendingSendCount((count) => count + 1);

    const previousTask = sendQueuesRef.current.get(message.conversation_id) ?? Promise.resolve();
    const nextTask = previousTask
      .catch(() => undefined)
      .then(() => persistPendingMessage(message))
      .catch((error) => {
        const latestPending = (pendingMessagesRef.current.get(message.conversation_id) ?? []).find(
          (pendingMessage) => pendingMessage.client_message_id === clientMessageId,
        );
        if (latestPending) {
          savePendingMessage({
            ...latestPending,
            local_send_state: "failed",
            local_error: describeSupabaseError(error),
          });
        }
        if (process.env.NODE_ENV === "development") {
          console.error("[chat] message send queue failed", error);
        }
      });
    sendQueuesRef.current.set(message.conversation_id, nextTask);

    void nextTask.then(() => {
      queuedSendIdsRef.current.delete(clientMessageId);
      setPendingSendCount((count) => Math.max(0, count - 1));
      if (sendQueuesRef.current.get(message.conversation_id) === nextTask) {
        sendQueuesRef.current.delete(message.conversation_id);
      }
    });
  }

  async function copyMessage(message: ChatMessage) {
    if (copyFeedbackTimeoutRef.current !== null) {
      window.clearTimeout(copyFeedbackTimeoutRef.current);
    }

    try {
      await navigator.clipboard.writeText(message.body);
      setCopiedMessageId(message.id);
      setCopyStatus("Đã sao chép tin nhắn");
    } catch {
      setCopiedMessageId(null);
      setCopyStatus("Không sao chép được tin nhắn");
    }

    setActiveMessageActionsId(null);
    copyFeedbackTimeoutRef.current = window.setTimeout(() => {
      setCopiedMessageId(null);
      setCopyStatus(null);
      copyFeedbackTimeoutRef.current = null;
    }, 1800);
  }

  async function openDirectConversation(profile: UserProfile) {
    setOpeningUserId(profile.id);
    setConversationError(null);
    const client = createClient();
    if (!client) {
      setConversationError(SUPABASE_CONFIG_ERROR);
      setOpeningUserId(null);
      return;
    }

    const { data, error } = await client.rpc("get_or_create_direct_conversation", {
      target_user_id: profile.id,
    });

    if (error || typeof data !== "string") {
      setConversationError(
        "Chưa tạo được đoạn chat. Kiểm tra RPC get_or_create_direct_conversation đã có trên Supabase.",
      );
      setOpeningUserId(null);
      return;
    }

    const conversation: Conversation = {
      id: data,
      participant: profile,
      lastMessage: "Chưa có tin nhắn",
      lastMessageAt: null,
    };

    setConversations((current) => [
      conversation,
      ...current.filter((item) => item.id !== data),
    ]);
    if (activeId !== data) {
      rememberActiveConversationScroll();
      restoreConversationScroll(data);
      setActiveMessageActionsId(null);
      setShowJumpToLatest(false);
      activeIdRef.current = data;
      loadedMessagesRef.current = null;
      setHasOlderMessages(false);
      setOlderMessagesError(null);
      setIsLoadingOlderMessages(false);
      loadingOlderRef.current = false;
      pendingPrependScrollRestoreRef.current = null;
      setMessages(pendingMessagesRef.current.get(data) ?? []);
      setDeliveredMessageIds(new Set());
      setRecipientLastReadAt(null);
      setMessageError(null);
      setIsMessageLoadError(false);
      setIsLoadingMessages(true);
      setDraft("");
      setRealtimeStatus("connecting");
      setActiveId(data);
    }
    setSearch("");
    setSearchResults([]);
    setIsThreadOpen(true);
    setOpeningUserId(null);
  }

  function queueSelectedFiles(fileList: FileList | null, folderSelection = false) {
    if (!activeId || !currentUserId || !fileList) return;
    if (fileList.length === 0) {
      if (folderSelection) setAttachmentNotice("The selected folder does not contain any files.");
      return;
    }
    const existing = selectedAttachmentsByConversation[activeId] ?? [];
    const next = [...existing];
    const errors: string[] = [];

    for (const file of Array.from(fileList)) {
      const relativeFilePath = folderSelection ? file.webkitRelativePath : "";
      const pathParts = relativeFilePath.split("/").filter(Boolean);
      const folderName = pathParts.length > 1 ? pathParts[0] : null;
      const relativePath = pathParts.length > 1 ? pathParts.slice(1).join("/") : null;
      const mimeType = resolveAttachmentMimeType(file);
      if (!mimeType || !ATTACHMENT_MIME_TYPES.has(mimeType)) {
        errors.push(`${file.name}: định dạng chưa được hỗ trợ`);
        continue;
      }
      if (file.size < 1 || file.size > MAX_ATTACHMENT_FILE_SIZE) {
        errors.push(`${file.name}: dung lượng tối đa là 25 MB`);
        continue;
      }
      if (file.name.length > 255 || (folderName?.length ?? 0) > 255 || (relativePath?.length ?? 0) > 1024) {
        errors.push(`${file.name}: tên tệp quá dài`);
        continue;
      }
      if (next.length >= MAX_ATTACHMENT_COUNT) {
        errors.push(`Chỉ gửi tối đa ${MAX_ATTACHMENT_COUNT} tệp mỗi tin nhắn`);
        break;
      }
      const totalSize = next.reduce((total, attachment) => total + attachment.file_size, 0);
      if (totalSize + file.size > MAX_ATTACHMENT_TOTAL_SIZE) {
        errors.push("Tổng dung lượng tệp trong một tin nhắn tối đa là 50 MB");
        continue;
      }

      if (folderSelection && !folderName) {
        errors.push(`${file.name}: directory selection is unavailable in this browser`);
        continue;
      }
      if (
        folderName &&
        next.some(
          (attachment) =>
            attachment.folder_name === folderName && attachment.relative_path === relativePath,
        )
      ) {
        errors.push(`${folderName}/${relativePath}: already selected`);
        continue;
      }

      next.push({
        id: crypto.randomUUID(),
        conversation_id: activeId,
        message_id: null,
        sender_id: currentUserId,
        sort_order: next.length,
        file_name: file.name,
        file_size: file.size,
        mime_type: mimeType,
        storage_path: "",
        file_kind: getAttachmentKind(mimeType),
        folder_name: folderName,
        relative_path: relativePath,
        local_file: file,
        local_send_state: "selected",
      });
    }

    setSelectedAttachmentsByConversation((current) => ({
      ...current,
      [activeId]: next,
    }));
    setAttachmentNotice(errors.length > 0 ? errors.join(" · ") : null);
    setIsAttachmentMenuOpen(false);
  }

  function removeSelectedFile(attachmentId: string) {
    if (!activeId) return;
    setSelectedAttachmentsByConversation((current) => ({
      ...current,
      [activeId]: (current[activeId] ?? []).filter((attachment) => attachment.id !== attachmentId),
    }));
  }

  function removeSelectedFolder(folderName: string) {
    if (!activeId) return;
    setSelectedAttachmentsByConversation((current) => ({
      ...current,
      [activeId]: (current[activeId] ?? []).filter(
        (attachment) => attachment.folder_name !== folderName,
      ),
    }));
  }

  function handleSend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = draft.trim();
    if (!activeId || !currentUserId || (!body && selectedAttachments.length === 0)) return;
    if (!createClient()) {
      setMessageError(SUPABASE_CONFIG_ERROR);
      return;
    }

    const clientMessageId = crypto.randomUUID();
    const attachments = selectedAttachments.map((attachment) => ({
      ...attachment,
      storage_path: `${activeId}/${currentUserId}/${clientMessageId}/${attachment.id}`,
      local_send_state: "selected" as const,
      local_error: undefined,
    }));
    const now = readWallClockTime();
    const latestLoadedTimestamp = Date.parse(loadedMessagesRef.current?.at(-1)?.created_at ?? "");
    optimisticTimestampRef.current = Math.max(
      now,
      optimisticTimestampRef.current + 1,
      Number.isNaN(latestLoadedTimestamp) ? 0 : latestLoadedTimestamp + 1,
    );
    const optimisticMessage: ChatMessage = {
      id: `pending:${clientMessageId}`,
      conversation_id: activeId,
      sender_id: currentUserId,
      client_message_id: clientMessageId,
      body,
      created_at: new Date(optimisticTimestampRef.current).toISOString(),
      attachments: attachments.length > 0 ? attachments : undefined,
      local_send_state: "sending",
    };

    setMessageError(null);
    setIsMessageLoadError(false);
    shouldScrollToLatestRef.current = true;
    setShowJumpToLatest(false);
    setDraft("");
    setSelectedAttachmentsByConversation((current) => {
      const next = { ...current };
      delete next[activeId];
      return next;
    });
    setAttachmentNotice(null);
    setIsEmojiPickerOpen(false);
    setIsAttachmentMenuOpen(false);
    enqueueMessage(optimisticMessage);
    messageInputRef.current?.focus({ preventScroll: true });
  }

  const recipientReadTimestamp = recipientLastReadAt
    ? Date.parse(recipientLastReadAt)
    : Number.NaN;
  const seenMessageId = Number.isNaN(recipientReadTimestamp)
    ? null
    : [...messages]
        .reverse()
        .find(
          (message) =>
            !message.local_send_state &&
            message.sender_id === currentUserId &&
            Date.parse(message.created_at) <= recipientReadTimestamp,
        )?.id ?? null;


  return {
    currentUserId, currentProfile, isLoadingProfile, profileError,
    conversations, isLoadingConversations, conversationListError,
    activeId, isThreadOpen, messages, activeMessageActionsId, copiedMessageId,
    copyStatus, isLoadingMessages, messageError, isMessageLoadError,
    hasOlderMessages, isLoadingOlderMessages, olderMessagesError,
    deliveredMessageIds, recipientLastReadAt, draft, attachmentNotice,
    lightboxAttachment, isEmojiPickerOpen, isAttachmentMenuOpen,
    pendingSendCount, realtimeStatus, search, searchResults, isSearching,
    searchError, openingUserId, conversationError,
    searchInputRef, messageInputRef, mediaFileInputRef, folderFileInputRef,
    messagesEndRef, messagesScrollRef, shouldScrollToLatestRef, activeIdRef,
    loadingOlderRef, conversationScrollPositionsRef, showJumpToLatest,
    activeConversation, normalizedSearch, selectedAttachments, seenMessageId,
    setIsThreadOpen, setActiveMessageActionsId, setShowJumpToLatest,
    setLightboxAttachment, setIsAttachmentMenuOpen, setIsEmojiPickerOpen,
    setSearch, setConversationError, setSearchResults, setSearchError,
    setIsSearching, setDraft,
    startNewConversation, openConversation, retryConversationLoad,
    retryMessageLoad, loadOlderMessages, copyMessage, enqueueMessage,
    openDirectConversation, queueSelectedFiles, removeSelectedFile, removeSelectedFolder, handleSend,
  };
}

