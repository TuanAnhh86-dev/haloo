"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { ConversationCall } from "@/components/chat/conversation-call";
import {
  ChatAttachmentView,
  FolderAttachmentView,
  ImageGrid,
  isVideoAttachment,
} from "@/components/chat/messages/attachment-view";
import { MessageDeliveryIcon } from "@/components/chat/messages/message-status";
import { OpenMojiText } from "@/components/chat/messages/openmoji-text";
import { SpoilerShield } from "@/components/chat/messages/spoiler-shield";
import {
  ViewOnceMessageCard,
  ViewOnceViewerModal,
  type ActiveViewOnceContent,
} from "@/components/chat/messages/view-once-message";
import { PollCard } from "@/components/chat/messages/poll-card";
import { ChatComposer } from "@/components/chat/shared/chat-composer";
import { PollCreatorDialog } from "@/components/chat/shared/poll-creator-dialog";
import { closePoll, createPollMessage, fetchConversationPolls, togglePollVote } from "@/lib/chat/poll-service";
import { buildGroupMentionCandidates, resolveMentionedUserIds } from "@/lib/chat/mentions";
import { useTypingBroadcast } from "@/lib/chat/typing-indicator";
import { Icon } from "@/components/chat/shared/chat-icons";
import { KeywordEffectOverlay } from "@/components/chat/shared/keyword-effect-canvas";
import { ScheduledMessagesBar } from "@/components/chat/shared/scheduled-messages-bar";
import { ConversationAvatar } from "@/components/chat/shared/conversation-avatar";
import { PresenceLabel } from "@/components/chat/shared/presence-label";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { LocalizedText } from "@/components/common/localized-text";
import { useAppSettings } from "@/hooks/use-app-settings";
import { useVoiceRecorder } from "@/hooks/chat/use-voice-recorder";
import type { BlockRecord } from "@/lib/chat/block-service";
import { getDirectBlockStatus } from "@/lib/chat/block-service";
import {
  CHAT_ATTACHMENT_BUCKET,
  MAX_ATTACHMENT_FILE_SIZE,
  areMessagesInSameGroup,
  describeSupabaseError,
  formatFileSize,
  formatMessageTime,
  getAttachmentKind,
  getMessageTimelineMarker,
  groupFolderAttachments,
  isGroupDissolvedMessage,
  mergeConversationMessages,
  resolveAttachmentMimeType,
  scrollElementToLatest,
} from "@/lib/chat/chat-utils";
import { isVideoUploadFile, uploadVideoToCloudinaryWithProgress } from "@/lib/chat/cloudinary";
import { getFriendRelationship } from "@/lib/chat/friendship-service";
import { compressImageAttachmentFile } from "@/lib/chat/image-compression";
import {
  attachMessageFiles,
  fetchMessageAttachments,
  fetchRecentMessages,
  markConversationLocalRead,
  markConversationRead,
  markMessagesDelivered,
  markSpoilerRevealedClient,
  openViewOnceMessageClient,
} from "@/lib/chat/message-service";
import {
  fetchConversationKeywordEffects,
  getEffectiveKeywordRules,
  matchKeywordEffectRule,
} from "@/lib/chat/keyword-effects";
import { getPresenceForUser, isPresenceVisibleStatus, type UserPresence } from "@/lib/chat/presence";
import { uploadChatAttachmentWithProgress } from "@/lib/chat/resumable-upload";
import { translateCurrentUiText, translateUiText } from "@/lib/i18n/ui-translations";
import { createClient } from "@/lib/supabase/client";
import type {
  ChatAttachment,
  ChatMessage,
  Conversation,
  ConversationKeywordEffectsConfig,
  FriendshipRecord,
  KeywordEffectType,
  ScheduledMessageRecord,
  UserProfile,
} from "@/types/chat";

type SplitChatPaneProps = {
  paneKey: string;
  conversation: Conversation;
  allConversations: Conversation[];
  currentUserId: string;
  currentProfile: UserProfile | null;
  presenceByUserId: Record<string, UserPresence>;
  presenceSynced: boolean;
  friendships: FriendshipRecord[];
  blockedUsers: BlockRecord[];
  showReadReceipts: boolean;
  sendOnEnter: boolean;
  language: "vi" | "en";
  mode: "split" | "floating";
  isFocused?: boolean;
  isMinimized?: boolean;
  isDropHighlight?: boolean;
  onFocusPane?: () => void;
  onChangeConversation?: (conversationId: string) => void;
  onFocusInMain?: () => void;
  onClose?: () => void;
  onPaneDragStart?: (event: ReactDragEvent<HTMLElement>) => void;
  onPaneDragOver?: (event: ReactDragEvent<HTMLElement>) => void;
  onPaneDragLeave?: (event: ReactDragEvent<HTMLElement>) => void;
  onPaneDrop?: (event: ReactDragEvent<HTMLElement>) => void;
  onAcceptRequest: (conversationId: string) => Promise<{ error: string | null }>;
  onSendFriendRequest: (targetUserId: string) => Promise<{ outcome?: string | null; error: string | null }>;
  onRespondFriendRequest: (friendshipId: string, action: "accept" | "decline") => Promise<{ error: string | null }>;
  onBlockUser: (targetUserId: string) => Promise<{ error: string | null }>;
  onUnblockUser: (targetUserId: string) => Promise<{ error: string | null }>;
  onOpenAttachment: (attachment: ChatAttachment) => void;
  onMessageSent?: (conversationId: string, message: ChatMessage) => void;
  onIncomingUnread?: (conversationId: string) => void;
  onOpenPeerProfile?: (peer: UserProfile) => void;
  keywordEffectsConfig?: ConversationKeywordEffectsConfig | null;
  scheduledMessages?: ScheduledMessageRecord[];
  onScheduleMessage?: (
    conversationId: string,
    params: {
      body: string;
      scheduledForIso: string;
      isSpoiler: boolean;
      isSilent: boolean;
      isViewOnce?: boolean;
    },
  ) => Promise<{ error: string | null }>;
  onUpdateSchedule?: (
    id: string,
    updates: {
      body: string;
      scheduledForIso: string;
      isSpoiler?: boolean;
      isSilent?: boolean;
      isViewOnce?: boolean;
    },
  ) => Promise<{ error: string | null }>;
  onCancelSchedule?: (id: string) => Promise<void>;
  onSendScheduleNow?: (item: ScheduledMessageRecord) => Promise<void>;
};

function describePaneSendError(error: unknown): string {
  const candidate = error as { code?: unknown; message?: unknown } | null;
  if (typeof candidate?.message === "string" && candidate.message.includes("STRANGER_MESSAGE_LIMIT_REACHED")) {
    return "Đã đạt giới hạn 3 tin nhắn khi chưa kết bạn. Hãy chờ đối phương trả lời hoặc chấp nhận kết bạn.";
  }
  if (candidate?.code === "42501" && typeof candidate?.message === "string" && candidate.message.includes("only accepts messages from friends")) {
    return "Người này chỉ nhận tin nhắn từ bạn bè.";
  }
  return describeSupabaseError(error);
}

export function SplitChatPane({
  paneKey,
  conversation,
  allConversations,
  currentUserId,
  currentProfile,
  presenceByUserId,
  presenceSynced,
  friendships,
  blockedUsers,
  showReadReceipts,
  sendOnEnter,
  language,
  mode,
  isFocused = false,
  isMinimized = false,
  isDropHighlight = false,
  onFocusPane,
  onChangeConversation,
  onFocusInMain,
  onClose,
  onPaneDragStart,
  onPaneDragOver,
  onPaneDragLeave,
  onPaneDrop,
  onAcceptRequest,
  onSendFriendRequest,
  onRespondFriendRequest,
  onBlockUser,
  onUnblockUser,
  onOpenAttachment,
  onMessageSent,
  onIncomingUnread,
  onOpenPeerProfile,
  keywordEffectsConfig = null,
  scheduledMessages = [],
  onScheduleMessage,
  onUpdateSchedule,
  onCancelSchedule,
  onSendScheduleNow,
}: SplitChatPaneProps) {
  useAppSettings();
  const client = useMemo(() => createClient(), []);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sendError, setSendError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [isSwitcherOpen, setIsSwitcherOpen] = useState(false);
  const [isBusyAction, setIsBusyAction] = useState(false);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const [activeViewOnce, setActiveViewOnce] = useState<ActiveViewOnceContent | null>(null);
  const [openingViewOnceId, setOpeningViewOnceId] = useState<string | null>(null);
  const [isPollCreatorOpen, setIsPollCreatorOpen] = useState(false);
  const [localKeywordConfig, setLocalKeywordConfig] = useState<ConversationKeywordEffectsConfig | null>(
    keywordEffectsConfig,
  );
  const [activeKeywordEffect, setActiveKeywordEffect] = useState<{
    effect: KeywordEffectType;
    icon?: string;
    key: number;
    sourceMessageId?: string | null;
    originClientPoint?: { clientX: number; clientY: number } | null;
  } | null>(null);
  const triggeredKeywordIdsRef = useRef(new Set<string>());
  const resolvedKeywordConfig = keywordEffectsConfig ?? localKeywordConfig;
  const activeKeywordRules = useMemo(() => {
    if (resolvedKeywordConfig && !resolvedKeywordConfig.enabled) return [];
    return getEffectiveKeywordRules(resolvedKeywordConfig);
  }, [resolvedKeywordConfig]);
  const keywordConfigRef = useRef(resolvedKeywordConfig);
  useEffect(() => {
    keywordConfigRef.current = resolvedKeywordConfig;
  }, [resolvedKeywordConfig]);

  const [prevSplitViewOnceConvId, setPrevSplitViewOnceConvId] = useState(conversation.id);
  if (prevSplitViewOnceConvId !== conversation.id) {
    setPrevSplitViewOnceConvId(conversation.id);
    if (activeViewOnce) setActiveViewOnce(null);
  }

  const scrollRef = useRef<HTMLDivElement>(null);
  const shouldStickBottomRef = useRef(true);
  const switcherRef = useRef<HTMLDivElement>(null);
  const messagesRef = useRef<ChatMessage[]>([]);
  const isMinimizedRef = useRef(isMinimized);
  const onIncomingUnreadRef = useRef(onIncomingUnread);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    isMinimizedRef.current = isMinimized;
  }, [isMinimized]);

  useEffect(() => {
    onIncomingUnreadRef.current = onIncomingUnread;
  }, [onIncomingUnread]);

  const theme = conversation.preferences?.theme ?? "blue";
  const wallpaperUrl = conversation.preferences?.wallpaper_url ?? null;
  const displayName =
    conversation.kind === "group"
      ? (conversation.title ?? conversation.participant.display_name)
      : (conversation.preferences?.nickname || conversation.participant.display_name);
  const avatarUrl =
    conversation.preferences?.avatar_url ??
    conversation.avatar_url ??
    conversation.participant.avatar_url;
  const peerPresence =
    conversation.kind === "direct"
      ? getPresenceForUser(presenceByUserId, presenceSynced, conversation.participant.id)
      : null;

  const blockStatus = useMemo(
    () =>
      conversation.kind === "group" || conversation.kind === "saved"
        ? "none"
        : getDirectBlockStatus(blockedUsers, currentUserId, conversation.participant.id),
    [blockedUsers, conversation.kind, conversation.participant.id, currentUserId],
  );

  const friendRelationship = useMemo(() => {
    if (conversation.kind === "group" || conversation.kind === "saved") {
      return { state: "none" as const, record: null };
    }
    return getFriendRelationship(friendships, currentUserId, conversation.participant.id);
  }, [conversation.kind, conversation.participant.id, currentUserId, friendships]);

  const isDirect = conversation.kind === "direct";
  const isSaved = conversation.kind === "saved";
  const isFriend = friendRelationship.state === "friends";
  const isRequest = isDirect && conversation.inbox_status === "request" && !isFriend;
  const isIncomingRequest =
    isRequest &&
    Boolean(conversation.request_initiator_id) &&
    conversation.request_initiator_id !== currentUserId;
  const isOutgoingRequest = isRequest && !isIncomingRequest;
  const requestCount = conversation.request_message_count ?? 0;
  const isLimitReached = isOutgoingRequest && requestCount >= 3;
  const canCall =
    !isSaved &&
    !conversation.dissolved_at &&
    blockStatus === "none" &&
    (!isDirect || (isFriend && !isRequest));

  const groupMentionNames = useMemo(
    () =>
      conversation.kind === "group"
        ? buildGroupMentionCandidates(conversation.members ?? [])
        : [],
    [conversation.kind, conversation.members],
  );

  const { activeTypers, notifyActivity: notifyTypingActivity } = useTypingBroadcast({
    conversationId: conversation.id,
    currentUserId,
    enabled: !isSaved && !conversation.dissolved_at && blockStatus === "none",
  });

  const membersById = useMemo(() => {
    const map = new Map<string, UserProfile>();
    for (const member of conversation.members ?? []) {
      map.set(member.id, member);
    }
    if (isDirect && conversation.participant) {
      map.set(conversation.participant.id, conversation.participant);
    }
    return map;
  }, [conversation.members, conversation.participant, isDirect]);

  const syncReadState = useCallback(
    (latestCreatedAt: string) => {
      if (!client) return;
      if (!showReadReceipts || isIncomingRequest) {
        void markConversationLocalRead(client, conversation.id, currentUserId, latestCreatedAt);
      } else {
        void markConversationRead(client, conversation.id, currentUserId, latestCreatedAt);
      }
    },
    [client, conversation.id, currentUserId, isIncomingRequest, showReadReceipts],
  );

  useEffect(() => {
    if (!isSwitcherOpen) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (isSwitcherOpen && !switcherRef.current?.contains(target)) {
        setIsSwitcherOpen(false);
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [isSwitcherOpen]);

  useEffect(() => {
    if (!client) return;
    let active = true;
    shouldStickBottomRef.current = true;
    queueMicrotask(() => {
      if (!active) return;
      setIsLoading(true);
      setLoadError(null);
      setSendError(null);
      setMessages([]);
      setShowJumpToLatest(false);
    });

    void (async () => {
      const { messages: recent, error } = await fetchRecentMessages(
        client,
        conversation.id,
        currentUserId,
        conversation.clearedAt ?? null,
      );
      if (!active) return;
      if (error) {
        setLoadError("Không tải được lịch sử tin nhắn.");
        setIsLoading(false);
        return;
      }
      setMessages(recent);
      setIsLoading(false);
      void markMessagesDelivered(client, recent, conversation.id, currentUserId);
      const last = recent[recent.length - 1];
      if (last && !isMinimizedRef.current) {
        syncReadState(last.created_at);
      }
      void fetchConversationKeywordEffects(client, conversation.id).then((cfg) => {
        if (active && cfg) setLocalKeywordConfig(cfg);
      });
      window.requestAnimationFrame(() => scrollElementToLatest(scrollRef.current));
    })();

    const channel = client
      .channel(`split-pane:${paneKey}:${conversation.id}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: `conversation_id=eq.${conversation.id}`,
        },
        (payload) => {
          if (!active) return;
          const row = payload.new as Record<string, unknown>;
          if (
            typeof row.id !== "string" ||
            row.conversation_id !== conversation.id ||
            typeof row.body !== "string" ||
            typeof row.created_at !== "string"
          ) {
            return;
          }
          if (conversation.clearedAt && Date.parse(row.created_at) <= Date.parse(conversation.clearedAt)) {
            return;
          }
          const isViewOnce = Boolean(row.is_view_once);
          const incoming: ChatMessage = {
            id: row.id,
            conversation_id: conversation.id,
            sender_id: typeof row.sender_id === "string" ? row.sender_id : null,
            client_message_id: typeof row.client_message_id === "string" ? row.client_message_id : null,
            body: isViewOnce ? "" : row.body,
            created_at: row.created_at,
            edited_at: typeof row.edited_at === "string" ? row.edited_at : null,
            expires_at: typeof row.expires_at === "string" ? row.expires_at : null,
            mentions: Array.isArray(row.mentions) ? (row.mentions as string[]) : null,
            reply_to_message_id: typeof row.reply_to_message_id === "string" ? row.reply_to_message_id : null,
            forwarded_from_message_id: typeof row.forwarded_from_message_id === "string" ? row.forwarded_from_message_id : null,
            recalled_at: typeof row.recalled_at === "string" ? row.recalled_at : null,
            is_spoiler: Boolean(row.is_spoiler),
            is_silent: Boolean(row.is_silent),
            is_view_once: isViewOnce,
            ...(isViewOnce ? { view_once_media_kind: "text" as const } : {}),
          };
          if (!incoming.recalled_at && !isViewOnce && !incoming.is_spoiler && incoming.body.trim()) {
            const dedupKey = incoming.client_message_id ?? incoming.id;
            if (!triggeredKeywordIdsRef.current.has(dedupKey)) {
              triggeredKeywordIdsRef.current.add(dedupKey);
              const matchedRule = matchKeywordEffectRule(incoming.body, keywordConfigRef.current);
              if (matchedRule) {
                setActiveKeywordEffect({
                  effect: matchedRule.effect,
                  icon: matchedRule.icon,
                  key: Date.now() + Math.random(),
                  sourceMessageId: incoming.id,
                  originClientPoint: null,
                });
              }
            }
          }
          setMessages((current) => mergeConversationMessages(current, [incoming], conversation.id));
          if (incoming.body.startsWith("📊 ") && !incoming.recalled_at) {
            void fetchConversationPolls(client, conversation.id, [incoming.id])
              .then((pollMap) => {
                const poll = pollMap.get(incoming.id);
                if (!active || !poll) return;
                setMessages((current) =>
                  current.map((item) => (item.id === incoming.id ? { ...item, poll } : item)),
                );
              })
              .catch(() => {});
          }
          if (incoming.sender_id && incoming.sender_id !== currentUserId) {
            void attachMessageFiles(client, conversation.id, [incoming], currentUserId)
              .then(([resolved]) => {
                if (!active || !resolved) return;
                setMessages((current) =>
                  mergeConversationMessages(current, [resolved], conversation.id),
                );
              })
              .catch(() => {});
          }
          if (incoming.sender_id && incoming.sender_id !== currentUserId) {
            void markMessagesDelivered(client, [incoming], conversation.id, currentUserId);
            if (isMinimizedRef.current) {
              onIncomingUnreadRef.current?.(conversation.id);
            }
          }
          if (!isMinimizedRef.current) {
            syncReadState(incoming.created_at);
          }
          if (shouldStickBottomRef.current) {
            window.requestAnimationFrame(() => scrollElementToLatest(scrollRef.current));
          } else {
            setShowJumpToLatest(true);
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "messages",
          filter: `conversation_id=eq.${conversation.id}`,
        },
        (payload) => {
          if (!active) return;
          const row = payload.new as Record<string, unknown>;
          if (typeof row.id !== "string") return;
          setMessages((current) =>
            current.map((item) =>
              item.id === row.id
                ? {
                    ...item,
                    recalled_at: typeof row.recalled_at === "string" ? row.recalled_at : item.recalled_at,
                    body: typeof row.body === "string" && !row.is_view_once ? row.body : item.body,
                    edited_at: typeof row.edited_at === "string" ? row.edited_at : item.edited_at,
                  }
                : item,
            ),
          );
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "polls",
          filter: `conversation_id=eq.${conversation.id}`,
        },
        () => {
          if (!active) return;
          void fetchConversationPolls(client, conversation.id)
            .then((pollMap) => {
              if (!active || pollMap.size === 0) return;
              setMessages((current) =>
                current.map((item) => {
                  const poll = pollMap.get(item.id);
                  return poll ? { ...item, poll } : item;
                }),
              );
            })
            .catch(() => {});
        },
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "message_hidden_for_users",
          filter: `conversation_id=eq.${conversation.id}`,
        },
        (payload) => {
          if (!active) return;
          const row = payload.new as Record<string, unknown>;
          if (row.user_id !== currentUserId || typeof row.message_id !== "string") return;
          setMessages((current) => current.filter((item) => item.id !== row.message_id));
        },
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "message_attachments",
          filter: `conversation_id=eq.${conversation.id}`,
        },
        (payload) => {
          if (!active) return;
          const row = payload.new as Record<string, unknown>;
          if (typeof row.message_id !== "string" || typeof row.id !== "string") return;
          const targetId = row.message_id;
          void fetchMessageAttachments(client, conversation.id, [targetId]).then((attMap) => {
            if (!active) return;
            const list = attMap.get(targetId);
            if (!list?.length) return;
            setMessages((current) =>
              current.map((item) => {
                if (item.id !== targetId) return item;
                if (item.is_view_once) {
                  const nextKind: ChatMessage["view_once_media_kind"] =
                    list.some((att) => att.file_kind === "video" || att.mime_type.startsWith("video/"))
                      ? "video"
                      : list.some((att) => att.file_kind === "image" || att.mime_type.startsWith("image/"))
                        ? "image"
                        : list.some((att) => att.mime_type.startsWith("audio/"))
                          ? "audio"
                          : "file";
                  return { ...item, body: "", attachments: [], view_once_media_kind: nextKind };
                }
                return { ...item, attachments: list };
              }),
            );
          });
        },
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "message_view_once_receipts",
          filter: `conversation_id=eq.${conversation.id}`,
        },
        (payload) => {
          if (!active) return;
          const row = payload.new as Record<string, unknown>;
          const msgId = typeof row.message_id === "string" ? row.message_id : null;
          const readerId = typeof row.user_id === "string" ? row.user_id : null;
          if (!msgId || !readerId) return;
          setMessages((current) =>
            current.map((item) => {
              if (item.id !== msgId || !item.is_view_once) return item;
              const shouldConsume =
                item.sender_id === currentUserId ? readerId !== currentUserId : readerId === currentUserId;
              return shouldConsume ? { ...item, view_once_consumed: true, body: "", attachments: [] } : item;
            }),
          );
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "conversation_keyword_effects",
          filter: `conversation_id=eq.${conversation.id}`,
        },
        () => {
          if (!active) return;
          void fetchConversationKeywordEffects(client, conversation.id).then((cfg) => {
            if (active && cfg) setLocalKeywordConfig(cfg);
          });
        },
      )
      .subscribe();

    return () => {
      active = false;
      void client.removeChannel(channel);
    };
  }, [client, conversation.clearedAt, conversation.id, currentUserId, paneKey, syncReadState]);

  useEffect(() => {
    if (isMinimized) return;
    const latest = messagesRef.current[messagesRef.current.length - 1];
    if (latest) {
      syncReadState(latest.created_at);
    }
    window.requestAnimationFrame(() => scrollElementToLatest(scrollRef.current));
  }, [isMinimized, syncReadState]);

  async function sendTextMessage(
    event?: FormEvent,
    options?: {
      isSpoiler?: boolean;
      isSilent?: boolean;
      isViewOnce?: boolean;
      overrideBody?: string;
    },
  ) {
    event?.preventDefault();
    const body = (options?.overrideBody !== undefined ? options.overrideBody : draft).trim();
    if (!body || !client || isSending || isLimitReached || blockStatus !== "none" || conversation.dissolved_at) {
      return;
    }

    const isViewOnce = Boolean(options?.isViewOnce);
    const isSpoiler = !isViewOnce && Boolean(options?.isSpoiler);
    const clientMessageId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const optimistic: ChatMessage = {
      id: `local-${clientMessageId}`,
      conversation_id: conversation.id,
      sender_id: currentUserId,
      client_message_id: clientMessageId,
      body: isViewOnce ? "" : body,
      created_at: nowIso,
      is_spoiler: isSpoiler,
      is_silent: Boolean(options?.isSilent),
      is_view_once: isViewOnce,
      ...(isViewOnce ? { view_once_media_kind: "text" as const } : {}),
      local_send_state: "sending",
    };
    if (!isViewOnce && !isSpoiler && !triggeredKeywordIdsRef.current.has(clientMessageId)) {
      triggeredKeywordIdsRef.current.add(clientMessageId);
      const matchedRule = matchKeywordEffectRule(body, keywordConfigRef.current);
      if (matchedRule) {
        setActiveKeywordEffect({
          effect: matchedRule.effect,
          icon: matchedRule.icon,
          key: Date.now() + Math.random(),
          sourceMessageId: optimistic.id,
          originClientPoint: null,
        });
      }
    }
    setDraft("");
    setSendError(null);
    setIsSending(true);
    shouldStickBottomRef.current = true;
    setMessages((current) => mergeConversationMessages(current, [optimistic], conversation.id));
    window.requestAnimationFrame(() => scrollElementToLatest(scrollRef.current));

    try {
      const mentions =
        conversation.kind === "group" && conversation.members?.length
          ? resolveMentionedUserIds(body, conversation.members, currentUserId)
          : [];
      const insertPayload: Record<string, unknown> = {
        conversation_id: conversation.id,
        sender_id: currentUserId,
        client_message_id: clientMessageId,
        body,
        ...(isSpoiler ? { is_spoiler: true } : {}),
        ...(options?.isSilent ? { is_silent: true } : {}),
        ...(isViewOnce ? { is_view_once: true } : {}),
        ...(mentions.length > 0 ? { mentions } : {}),
      };
      let { data, error } = await client
        .from("messages")
        .insert(insertPayload)
        .select("id, conversation_id, sender_id, client_message_id, body, created_at, edited_at, expires_at, mentions, reply_to_message_id, forwarded_from_message_id, recalled_at, is_spoiler, is_silent, is_view_once")
        .single();

      if (
        error &&
        (error.code === "42703" || error.code === "PGRST204") &&
        /is_spoiler|is_silent|is_view_once|edited_at|expires_at|mentions/.test(error.message ?? "")
      ) {
        const retry = await client
          .from("messages")
          .insert({
            conversation_id: conversation.id,
            sender_id: currentUserId,
            client_message_id: clientMessageId,
            body,
          })
          .select("id, conversation_id, sender_id, client_message_id, body, created_at, reply_to_message_id, forwarded_from_message_id, recalled_at")
          .single();
        data = retry.data as typeof data;
        error = retry.error;
      }

      if (error || !data) throw error ?? new Error("Không gửi được tin nhắn.");
      const rawConfirmed = data as unknown as ChatMessage;
      const confirmed: ChatMessage = rawConfirmed.is_view_once
        ? { ...rawConfirmed, body: "", attachments: [], view_once_media_kind: "text" }
        : rawConfirmed;
      setMessages((current) =>
        mergeConversationMessages(
          current.filter((item) => item.client_message_id !== clientMessageId),
          [confirmed],
          conversation.id,
        ),
      );
      onMessageSent?.(conversation.id, confirmed);
      if (!confirmed.is_silent) {
        void fetch("/api/push/send", {
          method: "POST",
          credentials: "include",
          keepalive: true,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: "message",
            conversationId: conversation.id,
            messageId: confirmed.id,
          }),
        }).catch(() => {});
      }
    } catch (err) {
      setMessages((current) => current.filter((item) => item.client_message_id !== clientMessageId));
      setDraft(body);
      setSendError(describePaneSendError(err));
    } finally {
      setIsSending(false);
    }
  }

  async function sendQuickFiles(
    inputFiles: FileList | File[],
    isFolder = false,
    durationSeconds?: number,
    options?: { isSpoiler?: boolean; isSilent?: boolean; isViewOnce?: boolean },
    voiceTranscript?: string | null,
  ): Promise<string | null> {
    const rawFiles = Array.from(inputFiles ?? []);
    if (!rawFiles.length || !client || isSending || isLimitReached || blockStatus !== "none" || conversation.dissolved_at) {
      return null;
    }
    const targetFiles = isFolder ? rawFiles.slice(0, 20) : rawFiles.slice(0, 6);
    setSendError(null);
    setIsSending(true);

    try {
      const clientMessageId = crypto.randomUUID();
      const attachmentsPayload: Array<{
        id: string;
        sort_order: number;
        file_name: string;
        file_size: number;
        mime_type: string;
        storage_path: string;
        file_kind: string;
        folder_name: string | null;
        relative_path: string | null;
        transcript?: string | null;
      }> = [];

      for (let index = 0; index < targetFiles.length; index += 1) {
        let file = targetFiles[index];
        let mimeType = resolveAttachmentMimeType(file);
        const attachmentId = crypto.randomUUID();
        const isVoiceFile =
          typeof durationSeconds === "number" ||
          mimeType.startsWith("audio/") ||
          file.name.toLowerCase().startsWith("tin-nhan-thoai-");
        const isVideo = !isVoiceFile && isVideoUploadFile({ name: file.name, type: mimeType });

        const relativeFilePath = isFolder
          ? ((file as File & { webkitRelativePath?: string }).webkitRelativePath ?? "")
          : "";
        const pathParts = relativeFilePath.split("/").filter(Boolean);
        const folderName = pathParts.length > 1 ? pathParts[0] : null;
        const relativePath = pathParts.length > 1 ? pathParts.slice(1).join("/") : null;

        if (!isVideo && !isVoiceFile && mimeType.startsWith("image/")) {
          const compressed = await compressImageAttachmentFile(file, mimeType);
          if (compressed.compressed) {
            file = compressed.file;
            mimeType = compressed.mimeType;
          }
        }
        if (!isVideo && (file.size < 1 || file.size > MAX_ATTACHMENT_FILE_SIZE)) {
          throw new Error(`${file.name}: dung lượng vượt quá ${formatFileSize(MAX_ATTACHMENT_FILE_SIZE)}.`);
        }

        let storagePath: string;
        if (isVideo) {
          storagePath = await uploadVideoToCloudinaryWithProgress({
            file,
            conversationId: conversation.id,
            onProgress: () => {},
          });
        } else {
          storagePath = `${conversation.id}/${currentUserId}/${clientMessageId}/${attachmentId}`;
          await uploadChatAttachmentWithProgress({
            client,
            bucket: CHAT_ATTACHMENT_BUCKET,
            storagePath,
            file,
            contentType: mimeType,
          });
        }

        attachmentsPayload.push({
          id: attachmentId,
          sort_order: index,
          file_name: file.name,
          file_size: file.size,
          mime_type: mimeType,
          storage_path: storagePath,
          file_kind: getAttachmentKind(mimeType),
          folder_name: folderName,
          relative_path: relativePath,
          ...(isVoiceFile && voiceTranscript?.trim() ? { transcript: voiceTranscript.trim() } : {}),
        });
      }

      const isViewOnce = Boolean(options?.isViewOnce);
      const isSpoiler = !isViewOnce && Boolean(options?.isSpoiler);
      let rpcResult =
        typeof durationSeconds === "number"
          ? await client.rpc("create_voice_message_with_duration", {
              p_conversation_id: conversation.id,
              p_client_message_id: clientMessageId,
              p_body: "",
              p_attachments: attachmentsPayload,
              p_reply_to_message_id: null,
              p_audio_duration_seconds: durationSeconds,
              p_is_spoiler: isSpoiler,
              p_is_silent: Boolean(options?.isSilent),
              ...(isViewOnce ? { p_is_view_once: true } : {}),
            })
          : await client.rpc("create_message_with_attachments", {
              p_conversation_id: conversation.id,
              p_client_message_id: clientMessageId,
              p_body: "",
              p_attachments: attachmentsPayload,
              p_reply_to_message_id: null,
              p_is_spoiler: isSpoiler,
              p_is_silent: Boolean(options?.isSilent),
              ...(isViewOnce ? { p_is_view_once: true } : {}),
            });
      if (
        rpcResult.error &&
        (rpcResult.error.code === "42883" || rpcResult.error.code === "PGRST202")
      ) {
        rpcResult =
          typeof durationSeconds === "number"
            ? await client.rpc("create_voice_message_with_duration", {
                p_conversation_id: conversation.id,
                p_client_message_id: clientMessageId,
                p_body: "",
                p_attachments: attachmentsPayload,
                p_reply_to_message_id: null,
                p_audio_duration_seconds: durationSeconds,
              })
            : await client.rpc("create_message_with_attachments", {
                p_conversation_id: conversation.id,
                p_client_message_id: clientMessageId,
                p_body: "",
                p_attachments: attachmentsPayload,
                p_reply_to_message_id: null,
              });
      }
      if (rpcResult.error) throw rpcResult.error;
      const result = rpcResult.data as { message?: ChatMessage; attachments?: ChatAttachment[] } | null;
      if (result?.message) {
        const resultAtts = result.attachments ?? [];
        const confirmedIsViewOnce = Boolean(result.message.is_view_once ?? isViewOnce);
        const viewOnceMediaKind: ChatMessage["view_once_media_kind"] =
          resultAtts.some((att) => att.file_kind === "video" || att.mime_type.startsWith("video/"))
            ? "video"
            : resultAtts.some((att) => att.file_kind === "image" || att.mime_type.startsWith("image/"))
              ? "image"
              : resultAtts.some((att) => att.mime_type.startsWith("audio/"))
                ? "audio"
                : resultAtts.length > 0
                  ? "file"
                  : "text";
        const confirmed: ChatMessage = {
          ...result.message,
          is_spoiler: confirmedIsViewOnce ? false : Boolean(result.message.is_spoiler ?? isSpoiler),
          is_silent: Boolean(result.message.is_silent ?? options?.isSilent),
          is_view_once: confirmedIsViewOnce,
          ...(confirmedIsViewOnce
            ? { body: "", attachments: [], view_once_media_kind: viewOnceMediaKind }
            : { attachments: resultAtts }),
        };
        setMessages((current) => mergeConversationMessages(current, [confirmed], conversation.id));
        onMessageSent?.(conversation.id, confirmed);
        if (!confirmed.is_silent) {
          void fetch("/api/push/send", {
            method: "POST",
            credentials: "include",
            keepalive: true,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              type: "message",
              conversationId: conversation.id,
              messageId: confirmed.id,
            }),
          }).catch(() => {});
        }
        window.requestAnimationFrame(() => scrollElementToLatest(scrollRef.current));
      }
      return null;
    } catch (err) {
      const msg = describePaneSendError(err);
      setSendError(msg);
      return msg;
    } finally {
      setIsSending(false);
    }
  }

  const voiceRecorder = useVoiceRecorder({
    conversationId: conversation.id,
    onSendVoice: (file, durationSeconds, _targetConversationId, transcript) =>
      sendQuickFiles([file], false, durationSeconds, undefined, transcript),
  });

  return (
    <section
      className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--chat-canvas)] ${
        mode === "split"
          ? `animate-split-pane-enter rounded-2xl border transition-all duration-200 ${
              isDropHighlight
                ? "border-[var(--accent)] ring-2 ring-[var(--accent)]/40"
                : isFocused
                  ? "border-[var(--accent)]/55"
                  : "border-[var(--border-subtle)]"
            }`
          : "h-full w-full"
      }`}
      data-conversation-theme={theme}
      onDragLeave={onPaneDragLeave}
      onDragOver={onPaneDragOver}
      onDrop={onPaneDrop}
      onPointerDown={() => onFocusPane?.()}
    >
      <header
        className={`chat-header-shell relative z-20 flex h-[68px] min-h-[68px] shrink-0 items-center justify-between gap-1 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] px-2 ${
          mode === "floating" ? "cursor-grab select-none active:cursor-grabbing touch-none" : ""
        }`}
        data-floating-drag-handle={mode === "floating" ? "true" : undefined}
      >
        <div className="flex min-w-0 flex-1 items-center gap-1">
          {mode === "split" ? (
            <div
              aria-label={translateCurrentUiText("Kéo để đổi vị trí màn hình")}
              className="grid size-6 shrink-0 cursor-grab place-items-center rounded text-[var(--text-muted)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] active:cursor-grabbing"
              draggable
              onDragStart={onPaneDragStart}
              title={translateCurrentUiText("Kéo để đổi vị trí màn hình")}
            >
              <Icon className="size-3.5" name="grip" />
            </div>
          ) : (
            <span className="grid size-5 shrink-0 place-items-center text-[var(--text-muted)]">
              <Icon className="size-3.5" name="grip" />
            </span>
          )}

          <div className="relative min-w-0 flex-1" ref={switcherRef}>
            <button
              aria-expanded={isSwitcherOpen}
              aria-label={translateCurrentUiText("Đổi cuộc trò chuyện")}
              className="flex w-full min-w-0 items-center gap-1.5 rounded-lg px-1 py-1 text-left transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={(event) => {
                event.stopPropagation();
                if (onChangeConversation) setIsSwitcherOpen((open) => !open);
              }}
              type="button"
            >
              <span
                className="relative shrink-0"
                onClick={(event) => {
                  if (isDirect && onOpenPeerProfile) {
                    event.stopPropagation();
                    onOpenPeerProfile(conversation.participant);
                  }
                }}
              >
                {isSaved ? (
                  <span className="grid size-7 place-items-center rounded-full bg-[var(--accent)]/15 text-[var(--accent)]">
                    <Icon className="size-3.5" name="bookmark" />
                  </span>
                ) : (
                  <ConversationAvatar
                    className="size-7 text-[10px]"
                    isGroup={conversation.kind === "group"}
                    memberCount={conversation.memberCount}
                    members={conversation.members}
                    profile={{ ...conversation.participant, display_name: displayName, avatar_url: avatarUrl }}
                  />
                )}
                {isDirect && isPresenceVisibleStatus(peerPresence) ? (
                  <span
                    className={`absolute bottom-0 right-0 size-2 rounded-full border border-[var(--surface-panel)] ${
                      peerPresence.status === "online" ? "bg-[var(--presence-color)]" : "bg-[var(--presence-away)]"
                    }`}
                  />
                ) : null}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-semibold text-[var(--foreground)]">
                  {displayName}
                </span>
                {activeTypers.length > 0 ? (
                  <span className="block truncate animate-pulse text-[10px] font-medium text-[var(--accent)]">
                    {translateCurrentUiText(
                      activeTypers.some((entry) => entry.kind === "recording")
                        ? "Đang ghi âm…"
                        : "Đang nhập…",
                    )}
                  </span>
                ) : isDirect && isPresenceVisibleStatus(peerPresence) ? (
                  <PresenceLabel className="block truncate text-[10px] text-[var(--text-secondary)]" presence={peerPresence} />
                ) : null}
              </span>
              {onChangeConversation ? (
                <Icon className="size-3 shrink-0 rotate-90 text-[var(--text-muted)]" name="chevron" />
              ) : null}
            </button>

            {isSwitcherOpen && onChangeConversation ? (
              <div
                className="absolute left-0 top-full z-40 mt-1 max-h-64 w-60 overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-1 shadow-xl"
                onPointerDown={(event) => event.stopPropagation()}
              >
                {allConversations.map((item) => {
                  const itemName =
                    item.kind === "group"
                      ? (item.title ?? item.participant.display_name)
                      : (item.preferences?.nickname || item.participant.display_name);
                  return (
                    <button
                      className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                        item.id === conversation.id
                          ? "bg-[var(--active-surface)] font-semibold text-[var(--foreground)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                      }`}
                      key={item.id}
                      onClick={() => {
                        setIsSwitcherOpen(false);
                        onChangeConversation(item.id);
                      }}
                      type="button"
                    >
                      <ConversationAvatar
                        className="size-6 shrink-0 text-[9px]"
                        isGroup={item.kind === "group"}
                        memberCount={item.memberCount}
                        members={item.members}
                        profile={{ ...item.participant, display_name: itemName }}
                      />
                      <span className="min-w-0 flex-1 truncate">{itemName}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5" onPointerDown={(event) => event.stopPropagation()}>
          {isDirect && blockStatus === "none" && !isFriend ? (
            friendRelationship.state === "incoming_pending" && friendRelationship.record ? (
              <button
                aria-label={translateCurrentUiText("Chấp nhận kết bạn")}
                className="relative inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-[var(--accent)] px-2 text-[11px] font-semibold text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-strong)] disabled:opacity-50"
                data-tooltip={translateCurrentUiText("Chấp nhận kết bạn")}
                disabled={isBusyAction}
                onClick={() => {
                  const reqId = friendRelationship.record?.id;
                  if (!reqId || isBusyAction) return;
                  setIsBusyAction(true);
                  void onRespondFriendRequest(reqId, "accept")
                    .then((res) => { if (res.error) setSendError(res.error); })
                    .finally(() => setIsBusyAction(false));
                }}
                title={translateCurrentUiText("Chấp nhận kết bạn")}
                type="button"
              >
                <Icon className="size-3.5 shrink-0" name="user-check" />
                <span className="chat-header-action-label"><LocalizedText text="Chấp nhận kết bạn" /></span>
              </button>
            ) : friendRelationship.state === "outgoing_pending" ? (
              <span
                aria-label={translateCurrentUiText("Đã gửi lời mời")}
                className="relative inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-[var(--surface-elevated)] px-2 text-[11px] font-medium text-[var(--text-secondary)]"
                data-tooltip={translateCurrentUiText("Đã gửi lời mời")}
                title={translateCurrentUiText("Đã gửi lời mời")}
              >
                <Icon className="size-3.5 shrink-0" name="user-check" />
                <span className="chat-header-action-label"><LocalizedText text="Đã gửi lời mời" /></span>
              </span>
            ) : (
              <button
                aria-label={translateCurrentUiText("Kết bạn")}
                className="relative inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-[var(--surface-elevated)] px-2 text-[11px] font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-50"
                data-tooltip={translateCurrentUiText("Kết bạn")}
                disabled={isBusyAction}
                onClick={() => {
                  if (isBusyAction) return;
                  setIsBusyAction(true);
                  void onSendFriendRequest(conversation.participant.id)
                    .then((res) => { if (res.error) setSendError(res.error); })
                    .finally(() => setIsBusyAction(false));
                }}
                title={translateCurrentUiText("Kết bạn")}
                type="button"
              >
                <Icon className="size-3.5 shrink-0" name="user-plus" />
                <span className="chat-header-action-label"><LocalizedText text="Kết bạn" /></span>
              </button>
            )
          ) : null}
          {canCall ? (
            <ConversationCall
              conversationId={conversation.id}
              currentUserId={currentUserId}
              currentUserProfile={currentProfile}
              isGroup={conversation.kind === "group"}
              members={conversation.members}
              participant={conversation.participant}
            />
          ) : null}
          {onFocusInMain && mode === "floating" ? (
            <button
              aria-label={translateCurrentUiText("Mở ở khung chính")}
              className="chat-header-icon-btn grid place-items-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"
              onClick={onFocusInMain}
              title={translateCurrentUiText("Mở ở khung chính")}
              type="button"
            >
              <Icon className="size-3.5" name="maximize" />
            </button>
          ) : null}
          {onClose ? (
            <button
              aria-label={translateCurrentUiText("Đóng cửa sổ")}
              className="chat-header-icon-btn grid place-items-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--status-error)]/15 hover:text-[var(--status-error)]"
              onClick={onClose}
              title={translateCurrentUiText("Đóng")}
              type="button"
            >
              <Icon className="size-3.5" name="close" />
            </button>
          ) : null}
        </div>
      </header>

      {isMinimized ? null : (
        <>
          {onScheduleMessage && onUpdateSchedule && onCancelSchedule && onSendScheduleNow ? (
            <ScheduledMessagesBar
              items={scheduledMessages}
              onCancelSchedule={onCancelSchedule}
              onSendNow={onSendScheduleNow}
              onUpdateSchedule={onUpdateSchedule}
            />
          ) : null}
          <div className="relative min-h-0 flex-1 isolate overflow-hidden bg-[var(--chat-canvas)]">
            {activeKeywordEffect ? (
              <KeywordEffectOverlay
                effect={activeKeywordEffect.effect}
                icon={activeKeywordEffect.icon}
                onComplete={() => setActiveKeywordEffect(null)}
                originClientPoint={activeKeywordEffect.originClientPoint}
                sourceMessageId={activeKeywordEffect.sourceMessageId}
                triggerKey={activeKeywordEffect.key}
              />
            ) : null}
            {wallpaperUrl ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element -- Pre-signed Supabase Storage image URL */}
                <img
                  alt=""
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 -z-20 size-full select-none object-cover"
                  src={wallpaperUrl}
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 -z-10 bg-[var(--chat-canvas)]/22"
                />
              </>
            ) : null}
            <div
              className={`chat-scrollbar flex h-full flex-col gap-[3px] overflow-y-auto px-3 py-3 transition-[filter] duration-150 ${
                wallpaperUrl ? "bg-transparent" : "chat-canvas-surface"
              }`}
              data-chat-canvas="true"
              data-conversation-id={conversation.id}
              onScroll={(event) => {
                const el = event.currentTarget;
                const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
                const nearBottom = distance < 80;
                shouldStickBottomRef.current = nearBottom;
                setShowJumpToLatest(distance > 400);
              }}
              ref={scrollRef}
            >
              {isLoading ? (
                <div className="my-auto text-center text-xs text-[var(--text-secondary)]">
                  <LocalizedText text={"Đang tải lịch sử tin nhắn…"} />
                </div>
              ) : loadError ? (
                <div className="my-auto text-center text-xs text-[var(--status-error)]">
                  <LocalizedText text={loadError} />
                </div>
              ) : messages.length === 0 ? (
                <div className="my-auto flex justify-center px-3 text-center text-xs text-[var(--text-secondary)]">
                  <span
                    className={
                      wallpaperUrl
                        ? "rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)]/85 px-4 py-2 text-[var(--foreground)] backdrop-blur-sm"
                        : undefined
                    }
                  >
                    <LocalizedText text={"Chưa có tin nhắn"} />
                  </span>
                </div>
              ) : (
                messages.map((message, index) => {
                  const isOwn = message.sender_id === currentUserId;
                  const previous = messages[index - 1];
                  const next = messages[index + 1];
                  const timelineMarker = getMessageTimelineMarker(messages, index, language);
                  const showSenderAvatar = !isOwn && (!next || !areMessagesInSameGroup(message, next));
                  const isFirstInGroup = !previous || !areMessagesInSameGroup(previous, message);
                  const isLastInGroup = !next || !areMessagesInSameGroup(message, next);
                  const senderProfile =
                    (message.sender_id ? membersById.get(message.sender_id) : null) ??
                    conversation.participant;
                  const attachments = message.attachments ?? [];
                  const isRecalled = Boolean(message.recalled_at);
                  const { folders, files: standalone } = groupFolderAttachments(attachments);
                  const imageAttachments = standalone.filter((att) => att.file_kind === "image" && !att.recalled_at);
                  const videoAttachments = standalone.filter((att) => isVideoAttachment(att));
                  const otherFiles = standalone.filter(
                    (att) => !isVideoAttachment(att) && (att.file_kind !== "image" || Boolean(att.recalled_at)),
                  );

                  if (message.sender_id === null && !message.body?.startsWith("📞 Cuộc gọi ") && !isGroupDissolvedMessage(message)) {
                    const noticeText = translateUiText(message.body, language);
                    return (
                      <div className="flex w-full flex-col gap-1" key={message.client_message_id ?? message.id}>
                        {timelineMarker ? (
                          <div className="my-1.5 flex justify-center text-[10px] font-medium">
                            <span
                              className={
                                wallpaperUrl
                                  ? "rounded-full border border-[var(--border-subtle)] bg-[var(--surface-panel)]/85 px-2.5 py-0.5 text-[var(--foreground)] backdrop-blur-sm"
                                  : "text-[var(--text-muted)]"
                              }
                            >
                              {timelineMarker}
                            </span>
                          </div>
                        ) : null}
                        <div aria-label={noticeText} className="my-1 flex w-full justify-center px-2" role="status">
                          <span
                            className={`max-w-[90%] text-center text-[11px] font-medium ${
                              wallpaperUrl
                                ? "rounded-full border border-[var(--border-subtle)] bg-[var(--surface-panel)]/85 px-2.5 py-0.5 text-[var(--foreground)] backdrop-blur-sm"
                                : "text-[var(--text-muted)]"
                            }`}
                          >
                            {noticeText}
                          </span>
                        </div>
                      </div>
                    );
                  }

                  if (isGroupDissolvedMessage(message)) {
                    return (
                      <div className="my-1 text-center text-[11px] text-[var(--text-secondary)]" key={message.client_message_id ?? message.id}>
                        {timelineMarker ? (
                          <div className="mb-1 flex justify-center">
                            <span
                              className={
                                wallpaperUrl
                                  ? "rounded-full border border-[var(--border-subtle)] bg-[var(--surface-panel)]/85 px-2.5 py-0.5 text-[10px] text-[var(--foreground)] backdrop-blur-sm"
                                  : "text-[10px] text-[var(--text-muted)]"
                              }
                            >
                              {timelineMarker}
                            </span>
                          </div>
                        ) : null}
                        <LocalizedText text={"Nhóm đã bị giải tán"} />
                      </div>
                    );
                  }
                  return (
                    <div className="flex min-w-0 flex-col gap-0.5" data-message-id={message.id} key={message.client_message_id ?? message.id}>
                      {timelineMarker ? (
                        <div className="my-1.5 flex justify-center text-[10px] font-medium">
                          <span
                            className={
                              wallpaperUrl
                                ? "rounded-full border border-[var(--border-subtle)] bg-[var(--surface-panel)]/85 px-2.5 py-0.5 text-[var(--foreground)] backdrop-blur-sm"
                                : "text-[var(--text-muted)]"
                            }
                          >
                            {timelineMarker}
                          </span>
                        </div>
                      ) : null}
                      <div className={`flex min-w-0 items-end gap-1.5 ${isOwn ? "justify-end" : "justify-start"}`}>
                        {!isOwn ? (
                          showSenderAvatar ? (
                            onOpenPeerProfile ? (
                              <button
                                aria-label={senderProfile.display_name}
                                className="shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                                onClick={() => onOpenPeerProfile(senderProfile)}
                                type="button"
                              >
                                <ProfileAvatar className="size-6 text-[10px]" profile={senderProfile} />
                              </button>
                            ) : (
                              <ProfileAvatar className="size-6 shrink-0 text-[10px]" profile={senderProfile} />
                            )
                          ) : (
                            <span className="w-6 shrink-0" />
                          )
                        ) : null}

                        <div className={`flex min-w-0 max-w-[85%] flex-col gap-1 ${isOwn ? "items-end" : "items-start"}`}>
                          {message.edited_at && !isRecalled ? (
                            <span
                              className={`block text-[11px] font-medium leading-tight text-[var(--text-muted)] ${
                                isOwn ? "mr-1 text-right" : "ml-1 text-left"
                              }`}
                            >
                              <LocalizedText text={"Đã chỉnh sửa"} />
                            </span>
                          ) : null}
                          {!isRecalled && message.poll ? (
                            <PollCard
                              canClose={Boolean(
                                message.poll.created_by === currentUserId ||
                                  (conversation.kind === "group" && conversation.created_by === currentUserId),
                              )}
                              currentUserId={currentUserId}
                              isDisabled={Boolean(conversation.dissolved_at)}
                              onClosePoll={async (pollId) => {
                                if (!client) return;
                                const updated = await closePoll(client, pollId);
                                setMessages((cur) =>
                                  cur.map((item) =>
                                    item.id === updated.message_id ? { ...item, poll: updated } : item,
                                  ),
                                );
                              }}
                              onVote={async (pollId, optionId) => {
                                if (!client) return;
                                const updated = await togglePollVote(client, pollId, optionId);
                                setMessages((cur) =>
                                  cur.map((item) =>
                                    item.id === updated.message_id ? { ...item, poll: updated } : item,
                                  ),
                                );
                              }}
                              poll={message.poll}
                            />
                          ) : !isRecalled && message.is_view_once ? (
                            <div
                              className={`flex min-w-0 max-w-full items-end gap-1 overflow-hidden rounded-[18px] px-3 py-2 text-[13px] leading-[1.4] ${
                                isOwn
                                  ? `bg-[var(--message-outgoing)] text-[var(--bubble-sent-text)] ${isFirstInGroup ? "rounded-tr-[5px]" : ""} ${isLastInGroup ? "" : "rounded-br-[5px]"}`
                                  : `border border-[var(--border-subtle)] bg-[var(--message-incoming)] text-[var(--foreground)] shadow-[0_1px_2px_rgb(var(--pattern-color)/0.04)] ${isFirstInGroup ? "rounded-tl-[5px]" : ""} ${isLastInGroup ? "" : "rounded-bl-[5px]"}`
                              }`}
                              title={formatMessageTime(message.created_at, language)}
                            >
                              <ViewOnceMessageCard
                                deliveryStatus={
                                  isOwn && !message.local_send_state && isLastInGroup ? (
                                    <MessageDeliveryIcon delivered={!message.local_send_state} />
                                  ) : null
                                }
                                isOpening={openingViewOnceId === message.id}
                                isOwnMessage={isOwn}
                                message={message}
                                onOpen={() => {
                                  if (!client || isOwn || message.view_once_consumed || openingViewOnceId === message.id) return;
                                  setOpeningViewOnceId(message.id);
                                  void openViewOnceMessageClient(client, message.id)
                                    .then((res) => {
                                      setMessages((current) =>
                                        current.map((item) =>
                                          item.id === message.id
                                            ? { ...item, view_once_consumed: true, body: "", attachments: [] }
                                            : item,
                                        ),
                                      );
                                      setActiveViewOnce({
                                        messageId: message.id,
                                        conversationId: message.conversation_id,
                                        senderName: senderProfile.display_name,
                                        createdAt: message.created_at,
                                        body: res.body,
                                        attachments: res.attachments,
                                        error:
                                          res.error ??
                                          (res.alreadyConsumed
                                            ? translateCurrentUiText("Tin nhắn đọc 1 lần đã hết hạn")
                                            : null),
                                      });
                                    })
                                    .finally(() => setOpeningViewOnceId(null));
                                }}
                              />
                            </div>
                          ) : (
                          <>
                          {!isRecalled && folders.length > 0
                            ? folders.map(([folderName, folderFiles]) => (
                                <FolderAttachmentView
                                  attachments={folderFiles}
                                  key={`${message.id}:f:${folderName}`}
                                  onOpenImage={onOpenAttachment}
                                />
                              ))
                            : null}
                          {!isRecalled && imageAttachments.length > 1 ? (
                            <SpoilerShield
                              initialRevealed={Boolean(message.spoiler_revealed)}
                              isSpoiler={message.is_spoiler}
                              onReveal={() => {
                                setMessages((current) =>
                                  current.map((item) =>
                                    item.id === message.id ? { ...item, spoiler_revealed: true } : item,
                                  ),
                                );
                                if (client) void markSpoilerRevealedClient(client, message.id);
                              }}
                              variant="media"
                            >
                              <ImageGrid
                                attachments={imageAttachments}
                                isPending={Boolean(message.local_send_state)}
                                onOpenImage={onOpenAttachment}
                              />
                            </SpoilerShield>
                          ) : (
                            !isRecalled &&
                            imageAttachments.map((att) => (
                              <SpoilerShield
                                initialRevealed={Boolean(message.spoiler_revealed)}
                                isSpoiler={message.is_spoiler}
                                key={att.id}
                                onReveal={() => {
                                  setMessages((current) =>
                                    current.map((item) =>
                                      item.id === message.id ? { ...item, spoiler_revealed: true } : item,
                                    ),
                                  );
                                  if (client) void markSpoilerRevealedClient(client, message.id);
                                }}
                                variant="media"
                              >
                                <ChatAttachmentView
                                  attachment={att}
                                  hideImageFileName
                                  isPending={Boolean(message.local_send_state)}
                                  onOpenImage={onOpenAttachment}
                                  senderName={senderProfile.display_name}
                                />
                              </SpoilerShield>
                            ))
                          )}
                          {!isRecalled &&
                            videoAttachments.map((att) => (
                              <SpoilerShield
                                initialRevealed={Boolean(message.spoiler_revealed)}
                                isSpoiler={message.is_spoiler}
                                key={att.id}
                                onReveal={() => {
                                  setMessages((current) =>
                                    current.map((item) =>
                                      item.id === message.id ? { ...item, spoiler_revealed: true } : item,
                                    ),
                                  );
                                  if (client) void markSpoilerRevealedClient(client, message.id);
                                }}
                                variant="media"
                              >
                                <ChatAttachmentView
                                  attachment={att}
                                  compact
                                  isOwnMessage={isOwn}
                                  isPending={Boolean(message.local_send_state)}
                                  onOpenImage={onOpenAttachment}
                                  senderName={senderProfile.display_name}
                                />
                              </SpoilerShield>
                            ))}
                          {!isRecalled &&
                            otherFiles.map((att) => (
                              <ChatAttachmentView
                                attachment={att}
                                compact
                                isOwnMessage={isOwn}
                                isPending={Boolean(message.local_send_state)}
                                key={att.id}
                                onOpenImage={onOpenAttachment}
                                senderName={senderProfile.display_name}
                              />
                            ))}

                          {isRecalled || message.body.trim() ? (
                            <div
                              className={`flex min-w-0 max-w-full items-end gap-1 overflow-hidden rounded-[18px] px-3 py-1.5 text-[13px] leading-[1.4] break-words ${
                                isRecalled
                                  ? "border border-[var(--border-subtle)] bg-[var(--surface-panel)] italic text-[var(--text-secondary)]"
                                  : isOwn
                                    ? `bg-[var(--message-outgoing)] text-[var(--bubble-sent-text)] ${isFirstInGroup ? "rounded-tr-[5px]" : ""} ${isLastInGroup ? "" : "rounded-br-[5px]"}`
                                    : `border ${
                                        currentUserId &&
                                        Array.isArray(message.mentions) &&
                                        message.mentions.includes(currentUserId)
                                          ? "border-[var(--accent)]/65 bg-[var(--accent)]/12 ring-1 ring-[var(--accent)]/35"
                                          : "border-[var(--border-subtle)] bg-[var(--message-incoming)]"
                                      } text-[var(--foreground)] shadow-[0_1px_2px_rgb(var(--pattern-color)/0.04)] ${isFirstInGroup ? "rounded-tl-[5px]" : ""} ${isLastInGroup ? "" : "rounded-bl-[5px]"}`
                              }`}
                              title={formatMessageTime(message.created_at, language)}
                            >
                              {isRecalled ? (
                                <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
                                  <LocalizedText text={"Tin nhắn đã được thu hồi"} />
                                </span>
                              ) : (
                                <SpoilerShield
                                  initialRevealed={Boolean(message.spoiler_revealed)}
                                  isSpoiler={message.is_spoiler}
                                  onReveal={() => {
                                    setMessages((current) =>
                                      current.map((item) =>
                                        item.id === message.id ? { ...item, spoiler_revealed: true } : item,
                                      ),
                                    );
                                    if (client) void markSpoilerRevealedClient(client, message.id);
                                  }}
                                  variant="bubble"
                                >
                                  <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
                                    <OpenMojiText
                                      keywordRules={activeKeywordRules}
                                      mentionNames={groupMentionNames}
                                      onSentBubble={isOwn}
                                      onTriggerKeywordEffect={(rule, origin) =>
                                        setActiveKeywordEffect({
                                          effect: rule.effect,
                                          icon: rule.icon,
                                          key: Date.now() + Math.random(),
                                          sourceMessageId: message.id,
                                          originClientPoint: origin,
                                        })
                                      }
                                      text={message.body}
                                    />
                                  </span>
                                </SpoilerShield>
                              )}
                              {!isRecalled && message.is_silent ? (
                                <Icon
                                  className="mb-0.5 size-3 shrink-0 opacity-75"
                                  name="bell-off"
                                />
                              ) : null}
                              {isOwn && !isRecalled && isLastInGroup ? (
                                <MessageDeliveryIcon delivered={!message.local_send_state} />
                              ) : null}
                            </div>
                          ) : !isRecalled && message.is_silent ? (
                            <span
                              className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-panel)] px-2 py-0.5 text-[10px] text-[var(--text-secondary)]"
                              title={translateCurrentUiText("Tin nhắn im lặng")}
                            >
                              <Icon className="size-3" name="bell-off" />
                              <LocalizedText text="Im lặng" />
                            </span>
                          ) : null}
                          </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {showJumpToLatest ? (
              <button
                aria-label={translateCurrentUiText("Cuộn đến tin nhắn mới nhất")}
                className="absolute bottom-2 left-1/2 z-10 grid size-8 -translate-x-1/2 place-items-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--foreground)] shadow-md hover:bg-[var(--surface-hover)]"
                onClick={() => {
                  shouldStickBottomRef.current = true;
                  scrollElementToLatest(scrollRef.current);
                  setShowJumpToLatest(false);
                }}
                type="button"
              >
                <Icon className="size-4" name="down" />
              </button>
            ) : null}
          </div>

          {conversation.kind === "group" && conversation.dissolved_at ? (
            <div className="relative z-20 shrink-0 border-t border-[var(--border-subtle)] bg-[var(--surface-panel)] px-2.5 py-2">
              <p className="py-1 text-center text-xs text-[var(--text-secondary)]">
                <LocalizedText text={"Nhóm này đã bị giải tán"} />
              </p>
            </div>
          ) : blockStatus !== "none" ? (
            <div className="relative z-20 shrink-0 border-t border-[var(--border-subtle)] bg-[var(--surface-panel)] px-2.5 py-2">
              <div className="flex items-center justify-between gap-2 py-1 text-xs">
                <span className="truncate text-[var(--text-secondary)]">
                  <LocalizedText text={"Không thể nhắn tin cho cuộc trò chuyện này."} />
                </span>
                {blockStatus === "blocked_by_me" ? (
                  <button
                    className="shrink-0 rounded-lg bg-[var(--accent)] px-2.5 py-1 font-semibold text-[var(--accent-foreground)]"
                    disabled={isBusyAction}
                    onClick={() => {
                      if (isBusyAction) return;
                      setIsBusyAction(true);
                      void onUnblockUser(conversation.participant.id).finally(() => setIsBusyAction(false));
                    }}
                    type="button"
                  >
                    <LocalizedText text={"Bỏ chặn"} />
                  </button>
                ) : null}
              </div>
            </div>
          ) : isLimitReached ? (
            <div className="relative z-20 shrink-0 border-t border-[var(--border-subtle)] bg-[var(--surface-panel)] px-2.5 py-2">
              <div className="flex items-center justify-between gap-2 py-1 text-xs">
                <span className="min-w-0 text-[var(--text-secondary)]">
                  <LocalizedText text={"Đã đạt giới hạn 3 tin nhắn. Hãy chờ đối phương trả lời hoặc chấp nhận kết bạn."} />
                </span>
                {friendRelationship.state === "none" ? (
                  <button
                    className="shrink-0 rounded-lg bg-[var(--accent)] px-2.5 py-1 font-semibold text-[var(--accent-foreground)]"
                    disabled={isBusyAction}
                    onClick={() => {
                      if (isBusyAction) return;
                      setIsBusyAction(true);
                      void onSendFriendRequest(conversation.participant.id)
                        .then((res) => { if (res.error) setSendError(res.error); })
                        .finally(() => setIsBusyAction(false));
                    }}
                    type="button"
                  >
                    <LocalizedText text={"Kết bạn"} />
                  </button>
                ) : null}
              </div>
            </div>
          ) : (
            <ChatComposer
              activeVoicePreview={voiceRecorder.activeVoicePreview}
              className="relative z-20 border-t border-[var(--border-subtle)]"
              compactEmojiGrid
              conversationId={conversation.id}
              currentUserId={currentUserId}
              disabled={isSending}
              draft={draft}
              errorText={sendError}
              innerClassName=""
              isRecordingVoice={voiceRecorder.isRecordingVoice}
              isStartingVoiceRecording={voiceRecorder.isStartingVoiceRecording}
              mentionMembers={
                conversation.kind === "group" ? conversation.members ?? [] : []
              }
              onDiscardCurrentRecording={voiceRecorder.discardCurrentRecording}
              onDiscardVoicePreview={voiceRecorder.discardVoicePreview}
              onDraftChange={setDraft}
              onOpenPollCreator={
                conversation.kind === "group" && !conversation.dissolved_at
                  ? () => setIsPollCreatorOpen(true)
                  : undefined
              }
              onTypingActivity={notifyTypingActivity}
              clearFlagsOnSelectFiles
              onScheduleMessage={
                onScheduleMessage
                  ? (params) => onScheduleMessage(conversation.id, params)
                  : undefined
              }
              onSelectFiles={(files, isFolder, options) =>
                void sendQuickFiles(files, Boolean(isFolder), undefined, options)
              }
              onSendCurrentRecording={voiceRecorder.sendCurrentRecording}
              onSendVoicePreview={() => void voiceRecorder.sendVoicePreview()}
              onSubmit={(event, options) => void sendTextMessage(event, options)}
              onToggleVoiceRecording={() => void voiceRecorder.toggleVoiceRecording()}
              onUpdateVoicePreview={voiceRecorder.updateVoicePreview}
              sendOnEnter={sendOnEnter}
              setVoiceError={voiceRecorder.setVoiceError}
              topSlot={
                <>
                  {activeTypers.length > 0 ? (
                    <div
                      aria-live="polite"
                      className="mb-1 flex items-center gap-1.5 px-1 text-[11px] font-medium text-[var(--accent)]"
                      role="status"
                    >
                      <span aria-hidden="true" className="inline-flex items-center gap-0.5">
                        <span className="size-1 animate-bounce rounded-full bg-[var(--accent)] [animation-delay:-0.25s]" />
                        <span className="size-1 animate-bounce rounded-full bg-[var(--accent)] [animation-delay:-0.12s]" />
                        <span className="size-1 animate-bounce rounded-full bg-[var(--accent)]" />
                      </span>
                      <span className="truncate">
                        {(() => {
                          const isRecording = activeTypers.some((entry) => entry.kind === "recording");
                          const primaryName =
                            membersById.get(activeTypers[0].userId)?.display_name ??
                            (isDirect ? displayName : undefined);
                          if (primaryName) {
                            return isRecording
                              ? `${primaryName} ${translateCurrentUiText("đang ghi âm…")}`
                              : `${primaryName} ${translateCurrentUiText("đang nhập…")}`;
                          }
                          return translateCurrentUiText(isRecording ? "Đang ghi âm…" : "Đang nhập…");
                        })()}
                      </span>
                    </div>
                  ) : null}
                  {isIncomingRequest && blockStatus === "none" && !conversation.dissolved_at ? (
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5 rounded-xl bg-[var(--surface-elevated)] px-2.5 py-2 text-[11px]">
                      <span className="text-[var(--text-secondary)]">
                        <LocalizedText text={"Tin nhắn chờ"} />
                      </span>
                      <div className="flex flex-wrap gap-1">
                        <button
                          className="rounded-md bg-[var(--accent)] px-2 py-1 font-semibold text-[var(--accent-foreground)] hover:bg-[var(--accent-strong)] disabled:opacity-60"
                          disabled={isBusyAction}
                          onClick={() => {
                            if (isBusyAction) return;
                            setIsBusyAction(true);
                            void onAcceptRequest(conversation.id)
                              .then((res) => { if (res.error) setSendError(res.error); })
                              .finally(() => setIsBusyAction(false));
                          }}
                          type="button"
                        >
                          <LocalizedText text={"Chấp nhận"} />
                        </button>
                        {friendRelationship.state === "incoming_pending" && friendRelationship.record ? (
                          <button
                            className="rounded-md bg-[var(--surface-panel)] px-2 py-1 font-semibold text-[var(--foreground)] hover:bg-[var(--surface-hover)] disabled:opacity-60"
                            disabled={isBusyAction}
                            onClick={() => {
                              const reqId = friendRelationship.record?.id;
                              if (!reqId || isBusyAction) return;
                              setIsBusyAction(true);
                              void onRespondFriendRequest(reqId, "accept")
                                .then((res) => { if (res.error) setSendError(res.error); })
                                .finally(() => setIsBusyAction(false));
                            }}
                            type="button"
                          >
                            <LocalizedText text={"Kết bạn"} />
                          </button>
                        ) : null}
                        <button
                          className="rounded-md bg-[var(--status-error)]/15 px-2 py-1 font-semibold text-[var(--status-error)] hover:bg-[var(--status-error)]/25 disabled:opacity-60"
                          disabled={isBusyAction}
                          onClick={() => {
                            if (isBusyAction) return;
                            setIsBusyAction(true);
                            void onBlockUser(conversation.participant.id)
                              .then((res) => { if (res.error) setSendError(res.error); })
                              .finally(() => setIsBusyAction(false));
                          }}
                          type="button"
                        >
                          <LocalizedText text={"Chặn"} />
                        </button>
                      </div>
                    </div>
                  ) : null}
                  {isOutgoingRequest ? (
                    <p className="mb-1 text-center text-[10px] text-[var(--text-secondary)]">
                      {`${translateCurrentUiText("Bạn có thể gửi tối đa 3 tin nhắn khi chưa kết bạn")} (${requestCount}/3)`}
                    </p>
                  ) : null}
                </>
              }
              voiceError={voiceRecorder.voiceError}
              voicePreviewAudioRef={voiceRecorder.voicePreviewAudioRef}
              voiceRecordingSeconds={voiceRecorder.voiceRecordingSeconds}
              voiceStream={voiceRecorder.voiceStream}
            />
          )}
        </>
      )}
      <PollCreatorDialog
        isOpen={isPollCreatorOpen}
        onClose={() => setIsPollCreatorOpen(false)}
        onSubmit={async (payload) => {
          if (!client) throw new Error("Chưa kết nối Supabase.");
          const { message: createdMsg } = await createPollMessage(
            client,
            conversation.id,
            payload.question,
            payload.options,
            payload.allowMultiple,
            payload.isAnonymous,
            payload.expiresAt,
          );
          setMessages((cur) => mergeConversationMessages(cur, [createdMsg], conversation.id));
          onMessageSent?.(conversation.id, createdMsg);
        }}
      />
      <ViewOnceViewerModal
        content={activeViewOnce}
        onClose={() => setActiveViewOnce(null)}
      />
    </section>
  );
}
function getZoomScaleForElement(element: HTMLElement | null): number {
  if (!element) return 1;
  const scaledHost = element.closest<HTMLElement>(".chat-ui-scale");
  const rawZoom = scaledHost ? Number.parseFloat(window.getComputedStyle(scaledHost).zoom || "1") : 1;
  return Number.isFinite(rawZoom) && rawZoom > 0 ? rawZoom : 1;
}

export function FloatingChatWindowFrame({
  x,
  y,
  width,
  height,
  minimized,
  zIndex,
  flashKey = 0,
  onBringToFront,
  onMoveCommit,
  onResizeCommit,
  children,
}: {
  x: number;
  y: number;
  width: number;
  height: number;
  minimized: boolean;
  zIndex: number;
  flashKey?: number;
  onBringToFront: () => void;
  onMoveCommit: (x: number, y: number) => void;
  onResizeCommit: (width: number, height: number) => void;
  children: ReactNode;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const interactionRef = useRef<{
    mode: "drag" | "resize";
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startX: number;
    startY: number;
    startWidth: number;
    startHeight: number;
    curX: number;
    curY: number;
    curW: number;
    curH: number;
    scale: number;
    maxW: number;
    maxH: number;
    rafId: number | null;
  } | null>(null);
  const [isInteracting, setIsInteracting] = useState(false);
  const [viewportBounds, setViewportBounds] = useState<{ maxW: number; maxH: number } | null>(null);

  useEffect(() => {
    const updateBounds = () => {
      const scale = getZoomScaleForElement(frameRef.current);
      setViewportBounds({
        maxW: window.innerWidth / scale,
        maxH: window.innerHeight / scale,
      });
    };
    const rafId = window.requestAnimationFrame(updateBounds);
    window.addEventListener("resize", updateBounds);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", updateBounds);
    };
  }, []);

  const renderedWidth = viewportBounds
    ? Math.min(width, Math.max(272, Math.floor(viewportBounds.maxW - 16)))
    : width;
  const renderedHeight = viewportBounds
    ? Math.min(height, Math.max(280, Math.floor(viewportBounds.maxH - 16)))
    : height;
  const clampedX = viewportBounds
    ? Math.max(8, Math.min(x, Math.max(8, viewportBounds.maxW - renderedWidth - 8)))
    : Math.max(8, x);
  const clampedY = viewportBounds
    ? Math.max(8, Math.min(y, Math.max(8, viewportBounds.maxH - 56)))
    : Math.max(8, y);

  useEffect(() => {
    return () => {
      if (interactionRef.current?.rafId !== null && interactionRef.current?.rafId !== undefined) {
        window.cancelAnimationFrame(interactionRef.current.rafId);
      }
    };
  }, []);

  const handleFramePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      onBringToFront();
      if (event.pointerType === "mouse" && event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      if (!target?.closest("[data-floating-drag-handle='true']")) {
        return;
      }
      if (target.closest("button, input, select, textarea, a")) {
        return;
      }
      const el = frameRef.current;
      if (!el) return;
      event.preventDefault();

      const scale = getZoomScaleForElement(el);
      const maxW = window.innerWidth / scale;
      const maxH = window.innerHeight / scale;
      const curRenderedW = Math.min(width, Math.max(272, maxW - 16));
      const curClampedX = Math.max(8, Math.min(x, Math.max(8, maxW - curRenderedW - 8)));
      const curClampedY = Math.max(8, Math.min(y, Math.max(8, maxH - 56)));

      interactionRef.current = {
        mode: "drag",
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startX: curClampedX,
        startY: curClampedY,
        startWidth: curRenderedW,
        startHeight: height,
        curX: curClampedX,
        curY: curClampedY,
        curW: curRenderedW,
        curH: height,
        scale,
        maxW,
        maxH,
        rafId: null,
      };
      setIsInteracting(true);
    },
    [height, onBringToFront, width, x, y],
  );

  const handleResizePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if ((event.pointerType === "mouse" && event.button !== 0) || minimized) return;
      const el = frameRef.current;
      if (!el) return;
      event.preventDefault();
      event.stopPropagation();
      onBringToFront();

      const scale = getZoomScaleForElement(el);
      const maxW = window.innerWidth / scale;
      const maxH = window.innerHeight / scale;
      const curRenderedW = Math.min(width, Math.max(272, maxW - 16));
      const curRenderedH = Math.min(height, Math.max(280, maxH - 16));
      const curClampedX = Math.max(8, Math.min(x, Math.max(8, maxW - curRenderedW - 8)));
      const curClampedY = Math.max(8, Math.min(y, Math.max(8, maxH - 56)));

      interactionRef.current = {
        mode: "resize",
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startX: curClampedX,
        startY: curClampedY,
        startWidth: curRenderedW,
        startHeight: curRenderedH,
        curX: curClampedX,
        curY: curClampedY,
        curW: curRenderedW,
        curH: curRenderedH,
        scale,
        maxW,
        maxH,
        rafId: null,
      };
      setIsInteracting(true);
    },
    [height, minimized, onBringToFront, width, x, y],
  );

  useEffect(() => {
    if (!isInteracting) return;

    const commitAndCleanup = () => {
      const state = interactionRef.current;
      if (!state) return;
      if (state.rafId !== null) {
        window.cancelAnimationFrame(state.rafId);
      }
      interactionRef.current = null;
      setIsInteracting(false);

      if (state.mode === "drag") {
        let snapX = Math.round(state.curX);
        let snapY = Math.round(state.curY);
        const rightEdge = Math.max(8, Math.round(state.maxW - state.startWidth - 8));
        if (Math.abs(snapX - 8) <= 14) snapX = 8;
        else if (Math.abs(snapX - rightEdge) <= 14) snapX = rightEdge;
        if (Math.abs(snapY - 8) <= 14) snapY = 8;
        onMoveCommit(snapX, snapY);
      } else {
        onResizeCommit(Math.round(state.curW), Math.round(state.curH));
      }
    };

    const handleMove = (event: PointerEvent) => {
      const state = interactionRef.current;
      const el = frameRef.current;
      if (!state || !el || state.pointerId !== event.pointerId) return;

      const dx = (event.clientX - state.startClientX) / state.scale;
      const dy = (event.clientY - state.startClientY) / state.scale;

      if (state.mode === "drag") {
        const clampedX = Math.max(8, Math.min(Math.max(8, state.maxW - state.startWidth - 8), state.startX + dx));
        const clampedY = Math.max(8, Math.min(Math.max(8, state.maxH - 56), state.startY + dy));
        state.curX = clampedX;
        state.curY = clampedY;
      } else {
        const minW = Math.min(320, Math.max(272, state.maxW - 16));
        const minH = Math.min(420, Math.max(280, state.maxH - 16));
        const maxPossibleW = Math.min(680, Math.max(minW, state.maxW - state.startX - 8));
        const maxPossibleH = Math.min(760, Math.max(minH, state.maxH - state.startY - 8));
        state.curW = Math.max(minW, Math.min(maxPossibleW, state.startWidth + dx));
        state.curH = Math.max(minH, Math.min(maxPossibleH, state.startHeight + dy));
      }

      if (state.rafId === null) {
        state.rafId = window.requestAnimationFrame(() => {
          const activeState = interactionRef.current;
          const activeEl = frameRef.current;
          if (!activeState || !activeEl) return;
          activeState.rafId = null;
          if (activeState.mode === "drag") {
            activeEl.style.transform = `translate3d(${Math.round(activeState.curX)}px, ${Math.round(activeState.curY)}px, 0)`;
          } else {
            activeEl.style.width = `${Math.round(activeState.curW)}px`;
            activeEl.style.height = `${Math.round(activeState.curH)}px`;
          }
        });
      }
    };

    const handleUp = (event: PointerEvent) => {
      const state = interactionRef.current;
      if (!state || state.pointerId !== event.pointerId) return;
      commitAndCleanup();
    };

    const handleBlur = () => {
      commitAndCleanup();
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleUp);
    window.addEventListener("blur", handleBlur);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
      window.removeEventListener("blur", handleBlur);
    };
  }, [isInteracting, onMoveCommit, onResizeCommit]);

  return (
    <div
      className={`pointer-events-auto fixed left-0 top-0 flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] shadow-2xl ${
        minimized ? "hidden" : "flex"
      } ${isInteracting ? "select-none ring-2 ring-[var(--accent)]/60" : ""}`}
      onPointerDown={handleFramePointerDown}
      ref={frameRef}
      style={{
        width: renderedWidth,
        height: renderedHeight,
        zIndex,
        transform: `translate3d(${Math.round(clampedX)}px, ${Math.round(clampedY)}px, 0)`,
        willChange: isInteracting ? "transform, width, height" : "auto",
      }}
    >
      {flashKey > 0 ? (
        <div
          aria-hidden="true"
          className="animate-floating-flash pointer-events-none absolute inset-0 z-50 rounded-2xl"
          key={flashKey}
        />
      ) : null}
      {children}
      {!minimized ? (
        <div
          aria-label={translateCurrentUiText("Kéo để đổi kích thước cửa sổ")}
          className="absolute bottom-0 right-0 z-30 size-6 cursor-nwse-resize touch-none"
          onPointerDown={handleResizePointerDown}
          title={translateCurrentUiText("Kéo để đổi kích thước cửa sổ")}
        >
          <span className="pointer-events-none absolute bottom-1.5 right-1.5 block size-2.5 border-b-2 border-r-2 border-[var(--text-muted)]/60" />
        </div>
      ) : null}
    </div>
  );
}
