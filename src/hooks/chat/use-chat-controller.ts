"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  acceptMessageRequest,
  clearConversationForMe,
  countUnreadMessages,
  deleteGroupConversation,
  fetchGroupJoinRequests,
  getOrCreateSavedConversation,
  leaveGroupConversation,
  loadDirectConversations,
  maxIsoTimestamp,
  reviewGroupJoinRequest,
  setConversationArchived,
  setConversationPinned,
  setGroupMemberApproval,
  sortConversationsWithPins,
  updateConversationMute,
} from "@/lib/chat/conversation-service";
import {
  closePoll,
  createPollMessage,
  fetchConversationPolls,
  togglePollVote,
} from "@/lib/chat/poll-service";
import { resolveMentionedUserIds } from "@/lib/chat/mentions";
import { useTypingBroadcast } from "@/lib/chat/typing-indicator";
import {
  cancelFriendRequestAction,
  getFriendRelationship,
  loadFriendshipsWithProfiles,
  loadUserNotifications,
  markUserNotificationsRead,
  respondFriendRequestAction,
  sendFriendRequestAction,
  unfriendUserAction,
} from "@/lib/chat/friendship-service";
import {
  blockUserAccount,
  getDirectBlockStatus,
  loadBlockedUsers,
  unblockUserAccount,
  type BlockRecord,
} from "@/lib/chat/block-service";
import {
  fetchConversationKeywordEffects,
  matchKeywordEffectRule,
} from "@/lib/chat/keyword-effects";
import {
  cancelScheduledMessageRecord,
  createScheduledMessage,
  dispatchDueScheduledMessagesClient,
  fetchPendingScheduledMessages,
  updateScheduledMessageRecord,
} from "@/lib/chat/scheduled-message-service";
import { isConversationMuted } from "@/lib/chat/mute-and-notification";
import {
  ATTACHMENT_MIME_TYPES,
  CHAT_ATTACHMENT_BUCKET,
  GROUP_DISSOLVED_MESSAGE_BODY,
  MAX_ATTACHMENT_COUNT,
  MAX_ATTACHMENT_FILE_SIZE,
  MAX_ATTACHMENT_TOTAL_SIZE,
  MAX_VIDEO_SOURCE_FILE_SIZE,
  describeSupabaseError,
  formatFileSize,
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
  type DroppedAttachmentItem,
} from "@/lib/chat/chat-utils";
import { isCloudinaryVideoUrl, isVideoUploadFile, uploadVideoToCloudinaryWithProgress } from "@/lib/chat/cloudinary";
import { compressImageAttachmentFile } from "@/lib/chat/image-compression";
import { uploadChatAttachmentWithProgress } from "@/lib/chat/resumable-upload";
import { DEFAULT_UPLOAD_CONCURRENCY, UploadQueueManager } from "@/lib/chat/upload-queue";
import {
  attachMessageFiles,
  fetchConversationReadStates,
  fetchDeliveredMessageIds,
  fetchMessageAttachments,
  fetchMessagesAfter,
  fetchOlderMessages,
  fetchRecentMessages,
  markConversationLocalRead,
  markConversationRead,
  markMessagesDelivered,
  markSpoilerRevealedClient,
  openViewOnceMessageClient,
} from "@/lib/chat/message-service";
import { createClient, type SupabaseBrowserClient } from "@/lib/supabase/client";
import {
  addMessageReaction,
  editOwnMessage,
  hideAttachmentForUser,
  hideMessageForUser,
  loadMessageBookmarks,
  loadMessageInteractions,
  recallAttachment as persistRecallAttachment,
  removeMessageReactions,
  recallMessage as persistRecallMessage,
  setConversationDisappearingTimer,
  toggleConversationPin,
  toggleMessageBookmark,
  type ConversationPin,
} from "@/lib/chat/message-action-service";
import { getSupabaseConfig, SUPABASE_CONFIG_ERROR } from "@/lib/supabase/config";
import { QUICK_REACTION_DEFAULTS } from "@/lib/chat/reaction-emoji-catalog";
import { loadQuickReactions, saveQuickReactions as persistQuickReactions } from "@/lib/chat/chat-preferences-service";
import { PROFILE_UPDATED_EVENT, type ProfileUpdate } from "@/lib/auth/profile-events";
import { saveChatAttachments } from "@/lib/chat/save-chat-attachments";
import { getMessageReactions, replaceConversationReactions, updateMessageReactions } from "@/lib/chat/message-reaction-store";
import { useAppSettings } from "@/hooks/use-app-settings";
import { syncAppThemeFromRemote } from "@/components/theme/theme-provider";
import { updateAppSettings } from "@/lib/chat/app-settings";
import { loadUserPrivacySettings, normalizeUserPrivacySettings } from "@/lib/chat/privacy-settings";
import type {
  BlockStatus,
  ChatAttachment,
  ChatMessage,
  Conversation,
  ConversationKeywordEffectsConfig,
  FriendRelationshipState,
  FriendshipRecord,
  GroupJoinRequest,
  KeywordEffectType,
  MessageBookmarkRecord,
  PollSummary,
  ScheduledMessageRecord,
  UserNotificationRecord,
  UserProfile,
} from "@/types/chat";

export type IncomingMessageNotification = {
  conversationId: string;
  messageId: string;
  senderId: string | null;
  senderName: string;
  senderAvatar: string | null;
  preview: string;
  isDifferentConversation: boolean;
  isMessageRequest?: boolean;
};

const STAGED_ATTACHMENT_CLEANUP_NOTICE =
  "Không thể dọn tệp đã bỏ do lỗi kết nối. Ứng dụng sẽ thử lại khi mạng ổn định.";

function describeMessageSendError(error: unknown) {
  const candidate = error as { code?: unknown; message?: unknown } | null;
  if (typeof candidate?.message === "string" && candidate.message.includes("STRANGER_MESSAGE_LIMIT_REACHED")) {
    return "Đã đạt giới hạn 3 tin nhắn khi chưa kết bạn. Hãy chờ đối phương trả lời hoặc chấp nhận kết bạn.";
  }
  if (candidate?.code === "42501" && typeof candidate.message === "string" && candidate.message.includes("only accepts messages from friends")) {
    return "Người này chỉ nhận tin nhắn từ bạn bè.";
  }
  return describeSupabaseError(error);
}

function isIncomingRequestConversation(
  conversation: Conversation | undefined | null,
  currentUserId: string | null,
): boolean {
  if (!conversation || !currentUserId || conversation.kind === "group") return false;
  return (
    conversation.inbox_status === "request" &&
    conversation.request_initiator_id !== null &&
    conversation.request_initiator_id !== currentUserId
  );
}

function shouldHideReadReceipt(
  conversation: Conversation | undefined | null,
  currentUserId: string | null,
  showReadReceipts: boolean,
): boolean {
  return !showReadReceipts || isIncomingRequestConversation(conversation, currentUserId);
}

function isMessageAfterClearTime(message: ChatMessage, clearedAt: string | null): boolean {
  if (!clearedAt) return true;
  const clearedTimestamp = Date.parse(clearedAt);
  const messageTimestamp = Date.parse(message.created_at);
  return !Number.isFinite(clearedTimestamp) || !Number.isFinite(messageTimestamp) || messageTimestamp > clearedTimestamp;
}

function keepMessagesAfterClearTime(messages: ChatMessage[], clearedAt: string | null): ChatMessage[] {
  return clearedAt ? messages.filter((message) => isMessageAfterClearTime(message, clearedAt)) : messages;
}

export function useChatController(options?: {
  onIncomingMessageNotification?: (notification: IncomingMessageNotification) => void;
  onIncomingUserNotification?: (notification: UserNotificationRecord) => void;
}) {
  const appSettings = useAppSettings();
  const showReadReceiptsRef = useRef(appSettings.showReadReceipts);
  const friendRequestNotificationsEnabledRef = useRef(appSettings.friendRequestNotificationsEnabled);
  const messageRequestNotificationsEnabledRef = useRef(appSettings.messageRequestNotificationsEnabled);
  useEffect(() => {
    showReadReceiptsRef.current = appSettings.showReadReceipts;
    friendRequestNotificationsEnabledRef.current = appSettings.friendRequestNotificationsEnabled;
    messageRequestNotificationsEnabledRef.current = appSettings.messageRequestNotificationsEnabled;
  }, [
    appSettings.friendRequestNotificationsEnabled,
    appSettings.messageRequestNotificationsEnabled,
    appSettings.showReadReceipts,
  ]);
  const onIncomingMessageNotificationRef = useRef(options?.onIncomingMessageNotification);
  const onIncomingUserNotificationRef = useRef(options?.onIncomingUserNotification);
  useEffect(() => {
    onIncomingMessageNotificationRef.current = options?.onIncomingMessageNotification;
    onIncomingUserNotificationRef.current = options?.onIncomingUserNotification;
  }, [options?.onIncomingMessageNotification, options?.onIncomingUserNotification]);
  const supabaseConfigured = Boolean(getSupabaseConfig());
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [currentProfile, setCurrentProfile] = useState<UserProfile | null>(null);
  const [blockedUsers, setBlockedUsers] = useState<BlockRecord[]>([]);
  const [isLoadingProfile, setIsLoadingProfile] = useState(supabaseConfigured);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [friendships, setFriendships] = useState<FriendshipRecord[]>([]);
  const [friendProfilesById, setFriendProfilesById] = useState<Record<string, UserProfile>>({});
  const [isLoadingFriendships, setIsLoadingFriendships] = useState(supabaseConfigured);
  const [isLoadingConversations, setIsLoadingConversations] = useState(supabaseConfigured);
  const [conversationListError, setConversationListError] = useState<string | null>(
    supabaseConfigured ? null : SUPABASE_CONFIG_ERROR,
  );
  const [conversationReloadAttempt, setConversationReloadAttempt] = useState(0);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [isThreadOpen, setIsThreadOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [activeMessageActionsId, setActiveMessageActionsId] = useState<string | null>(null);
  const [quickReactionEmojis, setQuickReactionEmojis] = useState<string[]>([...QUICK_REACTION_DEFAULTS]);
  const [isSavingQuickReactions, setIsSavingQuickReactions] = useState(false);
  const [quickReactionPreferencesError, setQuickReactionPreferencesError] = useState<string | null>(null);
  const [conversationPins, setConversationPins] = useState<ConversationPin[]>([]);
  const [bookmarkedMessages, setBookmarkedMessages] = useState<MessageBookmarkRecord[]>([]);
  const [replyTarget, setReplyTargetState] = useState<ChatMessage | null>(null);
  const [replyTargetsByConversation, setReplyTargetsByConversation] = useState<
    Record<string, ChatMessage>
  >({});
  const [forwardTarget, setForwardTarget] = useState<ChatMessage[] | null>(null);
  const [selectedForwardMessages, setSelectedForwardMessages] = useState<ChatMessage[]>([]);
  const [actionError, setActionError] = useState<string | null>(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [messageError, setMessageError] = useState<string | null>(null);
  const [isMessageLoadError, setIsMessageLoadError] = useState(false);
  const [messageReloadAttempt, setMessageReloadAttempt] = useState(0);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [isLoadingOlderMessages, setIsLoadingOlderMessages] = useState(false);
  const [olderMessagesError, setOlderMessagesError] = useState<string | null>(null);
  const [deliveredMessageIds, setDeliveredMessageIds] = useState<Set<string>>(() => new Set());
  const [memberReadAtByUserId, setMemberReadAtByUserId] = useState<Record<string, string | null>>({});
  const requestedMissingMemberIdsRef = useRef(new Set<string>());
  const [draft, setDraftState] = useState("");
  const [draftsByConversation, setDraftsByConversation] = useState<Record<string, string>>({});
  const [selectedAttachmentsByConversation, setSelectedAttachmentsByConversation] = useState<
    Record<string, ChatAttachment[]>
  >({});
  const [attachmentNotice, setAttachmentNotice] = useState<string | null>(null);
  const [lightboxAttachment, setLightboxAttachment] = useState<ChatAttachment | null>(null);
  const [isEmojiPickerOpen, setIsEmojiPickerOpen] = useState(false);
  const [pendingSendCount, setPendingSendCount] = useState(0);
  const [search, setSearch] = useState("");
  const [searchResults, setSearchResults] = useState<UserProfile[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [openingUserId, setOpeningUserId] = useState<string | null>(null);
  const [conversationError, setConversationError] = useState<string | null>(null);
  const [keywordEffectsByConversation, setKeywordEffectsByConversation] = useState<
    Record<string, ConversationKeywordEffectsConfig>
  >({});
  const keywordEffectsRef = useRef(keywordEffectsByConversation);
  useEffect(() => {
    keywordEffectsRef.current = keywordEffectsByConversation;
  }, [keywordEffectsByConversation]);
  const [activeKeywordEffect, setActiveKeywordEffect] = useState<{
    conversationId: string;
    effect: KeywordEffectType;
    icon?: string;
    key: number;
  } | null>(null);
  const triggeredKeywordClientIdsRef = useRef(new Set<string>());
  const [scheduledMessages, setScheduledMessages] = useState<ScheduledMessageRecord[]>([]);
  const [userNotifications, setUserNotifications] = useState<UserNotificationRecord[]>([]);
  const [isLoadingUserNotifications, setIsLoadingUserNotifications] = useState(false);
  const [joinRequestsState, setJoinRequestsState] = useState<{
    conversationId: string;
    items: GroupJoinRequest[];
    isAdmin: boolean;
  }>({
    conversationId: "",
    items: [],
    isAdmin: false,
  });
  const refreshGroupJoinRequestsRef = useRef<(targetConversationId?: string | null) => Promise<void>>(
    async () => {},
  );
  const triggerKeywordEffectIfMatched = useCallback(
    (conversationId: string, body: string, dedupKey?: string | null) => {
      if (!conversationId || !body.trim()) return;
      if (dedupKey) {
        if (triggeredKeywordClientIdsRef.current.has(dedupKey)) return;
        triggeredKeywordClientIdsRef.current.add(dedupKey);
        if (triggeredKeywordClientIdsRef.current.size > 100) {
          const oldest = triggeredKeywordClientIdsRef.current.values().next().value;
          if (oldest) triggeredKeywordClientIdsRef.current.delete(oldest);
        }
      }
      const rule = matchKeywordEffectRule(body, keywordEffectsRef.current[conversationId] ?? null);
      if (rule) {
        setActiveKeywordEffect({ conversationId, effect: rule.effect, icon: rule.icon, key: Date.now() + Math.random() });
      }
    },
    [],
  );
  const searchInputRef = useRef<HTMLInputElement>(null);
  const messageInputRef = useRef<HTMLDivElement>(null);
  const mediaFileInputRef = useRef<HTMLInputElement>(null);
  const documentFileInputRef = useRef<HTMLInputElement>(null);
  const folderFileInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesScrollRef = useRef<HTMLDivElement>(null);
  const shouldScrollToLatestRef = useRef(true);
  const pendingPrependScrollRestoreRef = useRef<{ scrollTop: number; scrollHeight: number } | null>(null);
  const copyFeedbackTimeoutRef = useRef<number | null>(null);
  const highlightTimeoutRef = useRef<number | null>(null);
  const interactionLoadSequenceRef = useRef(new Map<string, number>());
  const olderLoadSequenceRef = useRef(0);
  const conversationChannelCleanupRef = useRef(new Map<string, Promise<unknown>>());
  const navigateSequenceRef = useRef(0);
  const conversationPinsRef = useRef<ConversationPin[]>([]);
  const unreadCountRevisionRef = useRef(new Map<string, number>());
  const reactionToggleQueuesRef = useRef(new Map<string, Promise<void>>());
  const pendingReactionWritesRef = useRef(new Map<string, { conversationId: string; count: number }>());
  const quickReactionSaveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const quickReactionSaveVersionRef = useRef(0);
  const committedQuickReactionsRef = useRef<string[]>([...QUICK_REACTION_DEFAULTS]);
  const activeIdRef = useRef<string | null>(null);
  const isThreadOpenRef = useRef(isThreadOpen);
  const conversationsRef = useRef(conversations);
  const removedConversationIdsRef = useRef(new Set<string>());
  const optimisticallyOpenedConversationIdsRef = useRef(new Set<string>());
  const needsPostLoadSyncRef = useRef(false);
  const loadedMessagesRef = useRef<ChatMessage[] | null>(null);
  const pendingMessagesRef = useRef(new Map<string, ChatMessage[]>());
  const sendQueuesRef = useRef(new Map<string, Promise<void>>());
  const draftAttachmentMessageIdsRef = useRef(new Map<string, string>());
  const stagedAttachmentUploadsRef = useRef(new Map<string, Promise<void>>());
  const stagedUploadControllersRef = useRef(new Map<string, AbortController>());
  const stagedUploadedPathsRef = useRef(new Set<string>());
  const pendingUploadControllersRef = useRef(new Map<string, AbortController>());
  const inFlightAttachmentUploadsRef = useRef(new Map<string, Promise<boolean>>());
  const finalizingMessageIdsRef = useRef(new Set<string>());
  const uploadQueueRef = useRef<UploadQueueManager | null>(null);
  const stagedAttachmentCleanupRef = useRef(new Map<string, Promise<void>>());
  const stagedAttachmentCleanupPendingRef = useRef(new Set<string>());
  const forwardOperationsRef = useRef(new Map<string, { clientMessageId: string; attachmentIds: string[] }>());
  const queuedSendIdsRef = useRef(new Set<string>());
  const localSentClientIdsRef = useRef(new Set<string>());
  const draftsByConversationRef = useRef<Record<string, string>>({});
  const optimisticTimestampRef = useRef(0);
  const loadingOlderRef = useRef(false);
  const syncRecentMessagesRef = useRef<(() => Promise<void>) | null>(null);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const cleanupStagedAttachment = useCallback(async (path: string) => {
    if (!path || isCloudinaryVideoUrl(path) || /^https?:\/\//i.test(path)) {
      stagedUploadedPathsRef.current.delete(path);
      return;
    }
    const activeCleanup = stagedAttachmentCleanupRef.current.get(path);
    if (activeCleanup) return activeCleanup;

    const cleanupTask = (async () => {
      let lastError: unknown = null;
      const client = createClient();
      if (!client) {
        lastError = new Error(SUPABASE_CONFIG_ERROR);
      } else {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            const { error } = await client.storage
              .from(CHAT_ATTACHMENT_BUCKET)
              .remove([path]);
            if (error) throw error;
            stagedUploadedPathsRef.current.delete(path);
            stagedAttachmentCleanupPendingRef.current.delete(path);
            if (stagedAttachmentCleanupPendingRef.current.size === 0) {
              setAttachmentNotice((current) =>
                current === STAGED_ATTACHMENT_CLEANUP_NOTICE ? null : current,
              );
            }
            return;
          } catch (error) {
            lastError = error;
            if (attempt < 2) {
              await new Promise((resolve) => window.setTimeout(resolve, 300 * (2 ** attempt)));
            }
          }
        }
      }

      stagedAttachmentCleanupPendingRef.current.add(path);
      setAttachmentNotice(STAGED_ATTACHMENT_CLEANUP_NOTICE);
      if (process.env.NODE_ENV === "development") {
        console.error(
          "[chat] failed to remove staged attachment after retries",
          describeSupabaseError(lastError),
        );
      }
    })();

    stagedAttachmentCleanupRef.current.set(path, cleanupTask);
    void cleanupTask.finally(() => {
      if (stagedAttachmentCleanupRef.current.get(path) === cleanupTask) {
        stagedAttachmentCleanupRef.current.delete(path);
      }
    });
    return cleanupTask;
  }, []);

  const getUploadQueue = useCallback(() => {
    if (!uploadQueueRef.current) {
      uploadQueueRef.current = new UploadQueueManager(DEFAULT_UPLOAD_CONCURRENCY);
    }
    return uploadQueueRef.current;
  }, []);

  function updateDraft(value: string) {
    setDraftState(value);
    if (activeId) {
      const previousHasText = Boolean(draftsByConversationRef.current[activeId]?.trim());
      const nextHasText = Boolean(value.trim());
      draftsByConversationRef.current[activeId] = value;
      if (previousHasText !== nextHasText) {
        setDraftsByConversation((current) => {
          if (!nextHasText) {
            if (!(activeId in current)) return current;
            const next = { ...current };
            delete next[activeId];
            return next;
          }
          return { ...current, [activeId]: "1" };
        });
      }
    }
  }

  function updateReplyTarget(target: ChatMessage | null) {
    setReplyTargetState(target);
    if (!activeId) return;
    setReplyTargetsByConversation((current) => {
      const next = { ...current };
      if (target) next[activeId] = target;
      else delete next[activeId];
      return next;
    });
  }
  const activeConversation =
    conversations.find((conversation) => conversation.id === activeId) ?? null;
  const selectedAttachments = activeId
    ? selectedAttachmentsByConversation[activeId] ?? []
    : [];
  const normalizedSearch = search.trim();

  const clearRemovedConversationState = useCallback((conversationId: string) => {
    removedConversationIdsRef.current.add(conversationId);
    optimisticallyOpenedConversationIdsRef.current.delete(conversationId);
    for (const pending of pendingMessagesRef.current.get(conversationId) ?? []) {
      if (pending.client_message_id) {
        pendingUploadControllersRef.current.get(pending.client_message_id)?.abort();
        pendingUploadControllersRef.current.delete(pending.client_message_id);
        finalizingMessageIdsRef.current.delete(pending.client_message_id);
      }
      for (const att of pending.attachments ?? []) {
        uploadQueueRef.current?.cancel(att.storage_path);
      }
    }
    const pathPrefix = `${conversationId}/`;
    for (const [path, controller] of stagedUploadControllersRef.current) {
      if (path.startsWith(pathPrefix)) {
        controller.abort();
        uploadQueueRef.current?.cancel(path);
      }
    }
    pendingMessagesRef.current.delete(conversationId);
    sendQueuesRef.current.delete(conversationId);
    draftAttachmentMessageIdsRef.current.delete(conversationId);
    delete draftsByConversationRef.current[conversationId];
    conversationsRef.current = conversationsRef.current.filter(
      (conversation) => conversation.id !== conversationId,
    );
    setConversations((current) =>
      current.filter((conversation) => conversation.id !== conversationId),
    );
    setDraftsByConversation((current) => {
      if (!(conversationId in current)) return current;
      const next = { ...current };
      delete next[conversationId];
      return next;
    });
    setReplyTargetsByConversation((current) => {
      if (!(conversationId in current)) return current;
      const next = { ...current };
      delete next[conversationId];
      return next;
    });
    setSelectedAttachmentsByConversation((current) => {
      if (!(conversationId in current)) return current;
      const next = { ...current };
      delete next[conversationId];
      return next;
    });

    if (activeIdRef.current === conversationId) {
      if (
        typeof window !== "undefined" &&
        window.matchMedia("(max-width: 767px)").matches &&
        window.history.state &&
        typeof window.history.state === "object" &&
        window.history.state.halooMobileThread
      ) {
        const nextHistoryState = { ...window.history.state };
        delete nextHistoryState.halooMobileThread;
        window.history.replaceState(nextHistoryState, "", window.location.href);
      }
      activeIdRef.current = null;
      loadedMessagesRef.current = null;
      loadingOlderRef.current = false;
      pendingPrependScrollRestoreRef.current = null;
      setActiveId(null);
      setIsThreadOpen(false);
      setMessages([]);
      setActiveMessageActionsId(null);
      setReplyTargetState(null);
      setSelectedForwardMessages([]);
      setConversationPins([]);
      setDeliveredMessageIds(new Set());
      setMemberReadAtByUserId({});
      setMessageError(null);
      setIsMessageLoadError(false);
      setHasOlderMessages(false);
      setIsLoadingOlderMessages(false);
      setOlderMessagesError(null);
      setShowJumpToLatest(false);
      setDraftState("");
      setIsEmojiPickerOpen(false);
      setAttachmentNotice(null);
    }
  }, []);

  const closeActiveConversation = useCallback(() => {
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(max-width: 767px)").matches &&
      window.history.state &&
      typeof window.history.state === "object" &&
      window.history.state.halooMobileThread
    ) {
      const nextHistoryState = { ...window.history.state };
      delete nextHistoryState.halooMobileThread;
      window.history.replaceState(nextHistoryState, "", window.location.href);
    }
    activeIdRef.current = null;
    loadedMessagesRef.current = null;
    loadingOlderRef.current = false;
    pendingPrependScrollRestoreRef.current = null;
    setActiveId(null);
    setIsThreadOpen(false);
    setMessages([]);
    setActiveMessageActionsId(null);
    setReplyTargetState(null);
    setSelectedForwardMessages([]);
    setConversationPins([]);
    setDeliveredMessageIds(new Set());
    setMemberReadAtByUserId({});
    setMessageError(null);
    setIsMessageLoadError(false);
    setHasOlderMessages(false);
    setIsLoadingOlderMessages(false);
    setOlderMessagesError(null);
    setShowJumpToLatest(false);
    setDraftState("");
    setIsEmojiPickerOpen(false);
    setAttachmentNotice(null);
  }, []);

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

  const reloadInteractions = useCallback(async (conversationId = activeId) => {
    if (!conversationId) return;
    const client = createClient();
    if (!client) return;
    const sequence = (interactionLoadSequenceRef.current.get(conversationId) ?? 0) + 1;
    interactionLoadSequenceRef.current.set(conversationId, sequence);
    const clearedAt =
      conversationsRef.current.find((conversation) => conversation.id === conversationId)?.clearedAt ?? null;
    const [interactionsRes, bookmarksRes] = await Promise.all([
      loadMessageInteractions(client, conversationId, clearedAt),
      currentUserId
        ? loadMessageBookmarks(client, conversationId, currentUserId).catch(() => [] as MessageBookmarkRecord[])
        : Promise.resolve([] as MessageBookmarkRecord[]),
    ]);
    const { reactions, pins, error } = interactionsRes;
    if (activeIdRef.current !== conversationId || interactionLoadSequenceRef.current.get(conversationId) !== sequence) return;
    if (error) {
      setActionError(describeSupabaseError(error));
      return;
    }
    const hasPendingReactionWrites = [...pendingReactionWritesRef.current.values()]
      .some((pending) => pending.conversationId === conversationId && pending.count > 0);
    if (!hasPendingReactionWrites) {
      replaceConversationReactions(conversationId, reactions);
    }
    setConversationPins((current) => {
      const same = current.length === pins.length && current.every((pin) => {
        const next = pins.find((candidate) => candidate.message_id === pin.message_id);
        return next?.pinned_by === pin.pinned_by && next.created_at === pin.created_at;
      });
      return same ? current : pins;
    });
    setBookmarkedMessages(bookmarksRes);
  }, [activeId, currentUserId]);

  function beginReactionWrite(messageId: string, conversationId: string) {
    const pending = pendingReactionWritesRef.current.get(messageId);
    pendingReactionWritesRef.current.set(messageId, {
      conversationId,
      count: (pending?.count ?? 0) + 1,
    });
  }

  async function finishReactionWrite(messageId: string, conversationId: string) {
    const pending = pendingReactionWritesRef.current.get(messageId);
    if (!pending || pending.count <= 1) {
      pendingReactionWritesRef.current.delete(messageId);
      await reloadInteractions(conversationId);
      return;
    }
    pendingReactionWritesRef.current.set(messageId, {
      ...pending,
      count: pending.count - 1,
    });
  }

  useEffect(() => {
    isThreadOpenRef.current = isThreadOpen;
  }, [isThreadOpen]);

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  useEffect(() => {
    conversationPinsRef.current = conversationPins;
  }, [conversationPins]);

  useEffect(() => {
    if (!isThreadOpen || !activeId || !currentUserId) return;
    let active = true;
    const targetConversationId = activeId;
    const syncReadState = () => {
      if (!active) return;
      const isFocusedVisible =
        typeof document === "undefined" ||
        (document.visibilityState === "visible" && document.hasFocus());
      const latestMessage = loadedMessagesRef.current?.at(-1);
      if (!isFocusedVisible && !latestMessage) return;

      if (isFocusedVisible) {
        setConversations((current) =>
          current.map((conversation) =>
            conversation.id === targetConversationId &&
            (conversation.hasUnreadMessage || conversation.hasUnreadMention || (conversation.unreadMessageCount ?? 0) > 0)
              ? { ...conversation, hasUnreadMessage: false, hasUnreadMention: false, unreadMessageCount: 0 }
              : conversation,
          ),
        );
      }

      if (!latestMessage) return;
      const client = createClient();
      if (!client) return;
      const currentActiveConv = conversationsRef.current.find(
        (conversation) => conversation.id === targetConversationId,
      );
      if (isFocusedVisible && !shouldHideReadReceipt(currentActiveConv, currentUserId, showReadReceiptsRef.current)) {
        void markConversationRead(client, targetConversationId, currentUserId, latestMessage.created_at);
      } else {
        void markConversationLocalRead(client, targetConversationId, currentUserId, latestMessage.created_at);
      }
    };

    queueMicrotask(syncReadState);
    window.addEventListener("focus", syncReadState);
    document.addEventListener("visibilitychange", syncReadState);
    return () => {
      active = false;
      window.removeEventListener("focus", syncReadState);
      document.removeEventListener("visibilitychange", syncReadState);
    };
  }, [activeId, appSettings.showReadReceipts, currentUserId, isThreadOpen]);

  useEffect(() => {
    function retryStagedAttachmentCleanup() {
      for (const path of stagedAttachmentCleanupPendingRef.current) {
        void cleanupStagedAttachment(path);
      }
    }
    window.addEventListener("online", retryStagedAttachmentCleanup);
    return () => window.removeEventListener("online", retryStagedAttachmentCleanup);
  }, [cleanupStagedAttachment]);

  useEffect(() => {
    const maybeClient = createClient();
    if (!maybeClient) return;
    const client: SupabaseBrowserClient = maybeClient;

    let isActive = true;
    let profileRequest = 0;

    async function loadCurrentProfile(
      user: Awaited<ReturnType<typeof client.auth.getUser>>["data"]["user"] | null,
    ) {
      const requestId = ++profileRequest;
      if (!isActive) return;
      if (!user) {
        setCurrentUserId(null);
        setCurrentProfile(null);
        setMemberReadAtByUserId({});
        const authError = "Không tải được tài khoản. Hãy đăng nhập lại.";
        setConversationListError(authError);
        setIsLoadingProfile(false);
        setIsLoadingConversations(false);
        return;
      }

      setCurrentUserId(user.id);
      const profileResult = await client
        .from("profiles")
        .select("id, username, display_name, avatar_url, created_at, show_activity_status")
        .eq("id", user.id)
        .maybeSingle();
      let data = profileResult.data as UserProfile | null;
      let error = profileResult.error;
      if (error && (error.code === "PGRST204" || error.code === "42703")) {
        const legacyProfileResult = await client
          .from("profiles")
          .select("id, username, display_name, avatar_url, created_at")
          .eq("id", user.id)
          .maybeSingle();
        data = legacyProfileResult.data as UserProfile | null;
        error = legacyProfileResult.error;
        if (data) data.show_activity_status = true;
      }

      if (!isActive || requestId !== profileRequest) return;
      if (error) {
        setIsLoadingProfile(false);
        return;
      }

      if (data) {
        setCurrentProfile(data as UserProfile);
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
      setIsLoadingProfile(false);
    }

    const { data: authListener } = client.auth.onAuthStateChange((_event, session) => {
      // Wait until Supabase completes its auth callback before querying profiles.
      queueMicrotask(() => void loadCurrentProfile(session?.user ?? null));
    });
    return () => {
      isActive = false;
      authListener.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!currentUserId) return;
    const client = createClient();
    if (!client) return;
    let active = true;

    const applyPrivacySnapshot = (
      row: ReturnType<typeof normalizeUserPrivacySettings>,
      hasExtendedPreferences: boolean,
    ) => {
      const canEnableBrowserNotifications =
        typeof window !== "undefined" &&
        "Notification" in window &&
        Notification.permission === "granted";

      if (hasExtendedPreferences) {
        updateAppSettings({
          showReadReceipts: row.show_read_receipts,
          language: row.language,
          messageSoundEnabled: row.message_sound_enabled,
          browserNotificationsEnabled:
            row.browser_notifications_enabled && canEnableBrowserNotifications,
          showMessagePreview: row.show_message_preview,
          friendRequestNotificationsEnabled: row.friend_request_notifications_enabled,
          messageRequestNotificationsEnabled: row.message_request_notifications_enabled,
        });
        syncAppThemeFromRemote(row.theme_preference);
      } else {
        updateAppSettings({ showReadReceipts: row.show_read_receipts });
      }
    };

    void loadUserPrivacySettings(client, currentUserId).then(
      ({ settings, hasExtendedPreferences, error }) => {
        if (!active || error) return;
        applyPrivacySnapshot(settings, hasExtendedPreferences);
      },
    );

    const privacyChannel = client
      .channel(`user-privacy-settings:${currentUserId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "user_privacy_settings",
          filter: `user_id=eq.${currentUserId}`,
        },
        (payload) => {
          if (!active || payload.eventType === "DELETE") return;
          const row = payload.new as Partial<Record<string, unknown>> | null;
          if (!row) return;
          const hasExtended =
            typeof row.language === "string" ||
            typeof row.theme_preference === "string" ||
            typeof row.message_sound_enabled === "boolean" ||
            typeof row.show_message_preview === "boolean";
          applyPrivacySnapshot(normalizeUserPrivacySettings(row), hasExtended);
        },
      )
      .subscribe();

    return () => {
      active = false;
      void client.removeChannel(privacyChannel);
    };
  }, [currentUserId]);

  useEffect(() => {
    if (!currentUserId) return;
    const client = createClient();
    if (!client) return;
    let active = true;

    const applyProfileUpdate = (update: ProfileUpdate) => {
      setCurrentProfile((current) => current ? { ...current, ...update } : current);
      setConversations((current) => current.map((conversation) => ({
        ...conversation,
        participant: conversation.participant.id === currentUserId
          ? { ...conversation.participant, ...update }
          : conversation.participant,
        members: conversation.members?.map((member) => member.id === currentUserId
          ? { ...member, ...update }
          : member),
      })));
    };
    const handleLocalProfileUpdate = (event: Event) => {
      const update = (event as CustomEvent<ProfileUpdate>).detail;
      if (update && typeof update === "object") applyProfileUpdate(update);
    };

    window.addEventListener(PROFILE_UPDATED_EVENT, handleLocalProfileUpdate);
    const profileChannel = client
      .channel(`profile-updates:${currentUserId}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "profiles", filter: `id=eq.${currentUserId}` },
        (payload) => {
          if (!active) return;
          const row = payload.new as Record<string, unknown>;
          const update: ProfileUpdate = {};
          if (typeof row.username === "string" || row.username === null) update.username = row.username as string | null;
          if (typeof row.display_name === "string") update.display_name = row.display_name;
          if (typeof row.avatar_url === "string" || row.avatar_url === null) update.avatar_url = row.avatar_url as string | null;
          if (typeof row.show_activity_status === "boolean") update.show_activity_status = row.show_activity_status;
          applyProfileUpdate(update);
        },
      )
      .subscribe();

    return () => {
      active = false;
      window.removeEventListener(PROFILE_UPDATED_EVENT, handleLocalProfileUpdate);
      void client.removeChannel(profileChannel);
    };
  }, [currentUserId]);

  useEffect(() => {
    if (!currentUserId) return;
    const client = createClient();
    if (!client) return;
    let isActive = true;

    void loadBlockedUsers(client, currentUserId).then(({ records }) => {
      if (isActive) setBlockedUsers(records);
    });

    const blockChannel = client
      .channel(`blocked-users:${currentUserId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "blocked_users" },
        (payload) => {
          if (!isActive) return;
          if (payload.eventType === "DELETE") {
            const deletedId = (payload.old as Record<string, unknown>)?.id;
            if (typeof deletedId === "string") {
              setBlockedUsers((current) => current.filter((item) => item.id !== deletedId));
            }
            return;
          }
          const row = payload.new as Partial<BlockRecord> | null;
          if (
            !row ||
            typeof row.id !== "string" ||
            typeof row.blocker_id !== "string" ||
            typeof row.blocked_id !== "string"
          ) {
            return;
          }
          if (row.blocker_id !== currentUserId && row.blocked_id !== currentUserId) {
            return;
          }
          const nextRecord: BlockRecord = {
            id: row.id,
            blocker_id: row.blocker_id,
            blocked_id: row.blocked_id,
            created_at: typeof row.created_at === "string" ? row.created_at : new Date().toISOString(),
          };
          setBlockedUsers((current) => {
            if (current.some((item) => item.id === nextRecord.id)) return current;
            return [...current, nextRecord];
          });
        },
      )
      .subscribe();

    return () => {
      isActive = false;
      void client.removeChannel(blockChannel);
    };
  }, [currentUserId]);

  useEffect(() => {
    if (!currentUserId) return;
    const client = createClient();
    if (!client) return;
    let isActive = true;

    const reloadFriendships = async () => {
      const friendRes = await loadFriendshipsWithProfiles(client, currentUserId);
      if (!isActive) return;
      if (!friendRes.error) {
        setFriendships(friendRes.friendships);
        setFriendProfilesById((current) => ({ ...current, ...friendRes.profilesById }));
      }
      setIsLoadingFriendships(false);
    };

    const reloadNotifications = async () => {
      setIsLoadingUserNotifications(true);
      const result = await loadUserNotifications(client, currentUserId);
      if (!isActive) return;
      if (!result.error) setUserNotifications(result.notifications);
      setIsLoadingUserNotifications(false);
    };

    void reloadFriendships();
    void reloadNotifications();

    const friendshipChannel = client
      .channel(`user-friendships-notifications:${currentUserId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "friendships" },
        (payload) => {
          if (!isActive) return;
          const nextRow = (payload.new ?? payload.old) as Partial<FriendshipRecord> | null;
          if (
            nextRow?.requester_id &&
            nextRow.requester_id !== currentUserId &&
            nextRow.addressee_id !== currentUserId
          ) {
            return;
          }
          void reloadFriendships();
          if (
            (payload.new as Partial<FriendshipRecord> | null)?.status === "accepted" ||
            (payload.old as Partial<FriendshipRecord> | null)?.status === "accepted"
          ) {
            setConversationReloadAttempt((attempt) => attempt + 1);
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "user_notifications",
          filter: `user_id=eq.${currentUserId}`,
        },
        (payload) => {
          if (!isActive) return;
          void loadUserNotifications(client, currentUserId).then(({ notifications, error }) => {
            if (!isActive || error) return;
            setUserNotifications(notifications);
            const insertedId = (payload.new as { id?: unknown } | null)?.id;
            const matched = notifications.find((item) => item.id === insertedId);
            if (matched) {
              const allowToast =
                matched.kind === "message_request"
                  ? messageRequestNotificationsEnabledRef.current
                  : friendRequestNotificationsEnabledRef.current;
              if (allowToast) {
                onIncomingUserNotificationRef.current?.(matched);
              }
            }
          });
        },
      )
      .subscribe();

    return () => {
      isActive = false;
      void client.removeChannel(friendshipChannel);
    };
  }, [currentUserId]);

  useEffect(() => {
    if (!currentUserId) return;
    const client = createClient();
    if (!client) return;
    let isActive = true;
    const versionAtLoad = quickReactionSaveVersionRef.current;

    const channel = client
      .channel(`chat-preferences:${currentUserId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "user_chat_preferences", filter: `user_id=eq.${currentUserId}` },
        (payload) => {
          if (!isActive || payload.eventType === "DELETE") return;
          const row = payload.new as Record<string, unknown>;
          const values = Array.isArray(row.quick_reaction_emojis) ? row.quick_reaction_emojis as string[] : null;
          if (!values) return;
          committedQuickReactionsRef.current = values;
          setQuickReactionEmojis(values);
          setQuickReactionPreferencesError(null);
        },
      )
      .subscribe();

    void loadQuickReactions(client, currentUserId).then((emojis) => {
      if (!isActive || quickReactionSaveVersionRef.current !== versionAtLoad) return;
      committedQuickReactionsRef.current = emojis;
      setQuickReactionEmojis(emojis);
      setQuickReactionPreferencesError(null);
    }).catch((error: unknown) => {
      if (!isActive) return;
      setQuickReactionPreferencesError(describeSupabaseError(error));
    });

    return () => {
      isActive = false;
      void client.removeChannel(channel);
    };
  }, [currentUserId]);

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
            body: Boolean(row.is_view_once) ? "" : row.body,
            created_at: row.created_at,
            edited_at: typeof row.edited_at === "string" ? row.edited_at : null,
            expires_at: typeof row.expires_at === "string" ? row.expires_at : null,
            mentions: Array.isArray(row.mentions) ? (row.mentions as string[]) : null,
            reply_to_message_id: typeof row.reply_to_message_id === "string" ? row.reply_to_message_id : null,
            forwarded_from_message_id: typeof row.forwarded_from_message_id === "string" ? row.forwarded_from_message_id : null,
            recalled_at: typeof row.recalled_at === "string" ? row.recalled_at : null,
            is_spoiler: Boolean(row.is_spoiler),
            is_silent: Boolean(row.is_silent),
            is_view_once: Boolean(row.is_view_once),
          };
          const existingConversation = conversationsRef.current.find(
            (conversation) => conversation.id === incomingMessage.conversation_id,
          );
          if (
            existingConversation?.clearedAt &&
            !isMessageAfterClearTime(incomingMessage, existingConversation.clearedAt)
          ) {
            return;
          }
          const isIncomingFromOtherUser =
            incomingMessage.sender_id !== null && incomingMessage.sender_id !== userId;
          if (isIncomingFromOtherUser) {
            unreadCountRevisionRef.current.set(
              incomingMessage.conversation_id,
              (unreadCountRevisionRef.current.get(incomingMessage.conversation_id) ?? 0) + 1,
            );

            void markMessagesDelivered(
              client,
              [incomingMessage],
              incomingMessage.conversation_id,
              userId,
            );
          }
          removedConversationIdsRef.current.delete(incomingMessage.conversation_id);
          if (!existingConversation) {
            setConversationReloadAttempt((attempt) => attempt + 1);
          }

          const isTabFocused =
            typeof document !== "undefined" &&
            document.visibilityState === "visible" &&
            document.hasFocus();
          const isViewingThisConversation =
            isThreadOpenRef.current &&
            activeIdRef.current === incomingMessage.conversation_id &&
            isTabFocused;
          const isMuted =
            Boolean(existingConversation?.archivedAt) ||
            isConversationMuted(
              existingConversation?.mutedUntil,
              existingConversation?.preferences?.muted,
            );
          const isMentionedInGroup = Boolean(
            existingConversation?.kind === "group" &&
              !existingConversation.archivedAt &&
              Array.isArray(incomingMessage.mentions) &&
              incomingMessage.mentions.includes(userId),
          );
          const isIncomingReq = isIncomingRequestConversation(existingConversation, userId);
          const allowsThisNotification =
            !incomingMessage.is_silent &&
            (!isMuted || isMentionedInGroup) &&
            !isViewingThisConversation &&
            (!isIncomingReq || messageRequestNotificationsEnabledRef.current);

          if (isIncomingFromOtherUser && allowsThisNotification) {
            if (existingConversation) {
              const matchedSender =
                existingConversation.kind === "group"
                  ? existingConversation.members?.find((member) => member.id === incomingMessage.sender_id)
                  : existingConversation.participant;
              const senderName =
                existingConversation.kind === "group"
                  ? `${matchedSender?.display_name ?? "Thành viên"} (${existingConversation.title ?? "Nhóm"})`
                  : matchedSender?.display_name ?? "Tin nhắn mới";
              onIncomingMessageNotificationRef.current?.({
                conversationId: incomingMessage.conversation_id,
                messageId: incomingMessage.id,
                senderId: incomingMessage.sender_id,
                senderName,
                senderAvatar: matchedSender?.avatar_url ?? existingConversation.avatar_url ?? null,
                preview: getMessagePreview(incomingMessage),
                isDifferentConversation:
                  activeIdRef.current !== incomingMessage.conversation_id || !isThreadOpenRef.current,
                isMessageRequest: isIncomingReq,
              });
            } else if (incomingMessage.sender_id) {
              const senderId = incomingMessage.sender_id;
              void Promise.resolve(
                client
                  .from("profiles")
                  .select("display_name, avatar_url")
                  .eq("id", senderId)
                  .maybeSingle(),
              )
                .then(({ data: senderProfile }) => {
                  if (!isActive) return;
                  const latestConv = conversationsRef.current.find(
                    (c) => c.id === incomingMessage.conversation_id,
                  );
                  if (
                    latestConv &&
                    (Boolean(latestConv.archivedAt) ||
                      isConversationMuted(latestConv.mutedUntil, latestConv.preferences?.muted) ||
                      (isIncomingRequestConversation(latestConv, userId) &&
                        !messageRequestNotificationsEnabledRef.current))
                  ) {
                    return;
                  }
                  onIncomingMessageNotificationRef.current?.({
                    conversationId: incomingMessage.conversation_id,
                    messageId: incomingMessage.id,
                    senderId,
                    senderName: senderProfile?.display_name ?? "Tin nhắn mới",
                    senderAvatar: senderProfile?.avatar_url ?? null,
                    preview: getMessagePreview(incomingMessage),
                    isDifferentConversation:
                      activeIdRef.current !== incomingMessage.conversation_id || !isThreadOpenRef.current,
                    isMessageRequest: isIncomingRequestConversation(latestConv, userId),
                  });
                })
                .catch(() => {});
            }
          }
          setConversations((current) => {
            const existing = current.find(
              (conversation) => conversation.id === incomingMessage.conversation_id,
            );
            if (!existing) return current;
            const isDissolvedNotice =
              !incomingMessage.recalled_at &&
              incomingMessage.body === GROUP_DISSOLVED_MESSAGE_BODY;
            if (shouldKeepConversationPreview(existing, incomingMessage)) {
              if (!isDissolvedNotice || existing.dissolved_at) return current;
              return current.map((conversation) =>
                conversation.id === incomingMessage.conversation_id
                  ? {
                      ...conversation,
                      dissolved_at: incomingMessage.created_at,
                      dissolved_by: incomingMessage.sender_id,
                    }
                  : conversation,
              );
            }

            const isOpen = isThreadOpenRef.current && activeIdRef.current === incomingMessage.conversation_id;
            const isIncomingFromOtherUser =
              incomingMessage.sender_id !== null && incomingMessage.sender_id !== userId;
            const unreadMessageCount = isOpen
              ? 0
              : isIncomingFromOtherUser
                ? (existing.unreadMessageCount ?? 0) + 1
                : existing.unreadMessageCount ?? 0;
            return sortConversationsWithPins([
              {
                ...existing,
                ...(isDissolvedNotice
                  ? {
                      dissolved_at: existing.dissolved_at ?? incomingMessage.created_at,
                      dissolved_by: existing.dissolved_by ?? incomingMessage.sender_id,
                    }
                  : {}),
                lastMessage: getMessagePreview(incomingMessage),
                lastMessageAt: incomingMessage.created_at,
                lastMessageSenderId: incomingMessage.sender_id,
                hasUnreadMessage: unreadMessageCount > 0,
                hasUnreadMention: isOpen
                  ? false
                  : Boolean(
                      existing.hasUnreadMention ||
                        (isIncomingFromOtherUser &&
                          Array.isArray(incomingMessage.mentions) &&
                          incomingMessage.mentions.includes(userId)),
                    ),
                unreadMessageCount,
              },
              ...current.filter(
                (conversation) => conversation.id !== incomingMessage.conversation_id,
              ),
            ]);
          });
        },
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "conversation_members",
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          if (!isActive) return;
          const insertedConvId = (payload.new as { conversation_id?: unknown } | null)?.conversation_id;
          if (typeof insertedConvId === "string") {
            removedConversationIdsRef.current.delete(insertedConvId);
          }
          setConversationReloadAttempt((attempt) => attempt + 1);
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "conversations",
        },
        (payload) => {
          if (!isActive) return;
          const row = payload.new as Record<string, unknown>;
          if (typeof row.id !== "string") return;
          const currentConversation = conversationsRef.current.find(
            (conversation) => conversation.id === row.id,
          );
          if (currentConversation?.kind === "group") {
            const titleChanged =
              typeof row.title === "string" &&
              row.title.trim() !== currentConversation.title;
            const avatarPathChanged =
              (typeof row.avatar_path === "string" || row.avatar_path === null) &&
              row.avatar_path !== (currentConversation.avatar_path ?? null);
            if (titleChanged || avatarPathChanged) {
              // Reloading also refreshes the signed avatar URL for a changed private storage path.
              setConversationReloadAttempt((attempt) => attempt + 1);
            }
          }
          const nextInboxStatus =
            row.inbox_status === "request"
              ? ("request" as const)
              : row.inbox_status === "normal"
                ? ("normal" as const)
                : undefined;
          const nextInitiatorId =
            typeof row.request_initiator_id === "string"
              ? row.request_initiator_id
              : row.request_initiator_id === null
                ? null
                : undefined;
          const nextRequestCount =
            typeof row.request_message_count === "number"
              ? row.request_message_count
              : undefined;
          const dissolvedAt = typeof row.dissolved_at === "string" ? row.dissolved_at : undefined;
          const dissolvedBy = typeof row.dissolved_by === "string" ? row.dissolved_by : null;
          const disappearingSeconds =
            "disappearing_seconds" in row
              ? typeof row.disappearing_seconds === "number"
                ? row.disappearing_seconds
                : row.disappearing_seconds === null
                  ? null
                  : undefined
              : undefined;
          const nextRequireApproval =
            "require_member_approval" in row && typeof row.require_member_approval === "boolean"
              ? row.require_member_approval
              : undefined;

          if (
            nextInboxStatus !== undefined ||
            nextInitiatorId !== undefined ||
            nextRequestCount !== undefined ||
            dissolvedAt !== undefined ||
            disappearingSeconds !== undefined ||
            nextRequireApproval !== undefined
          ) {
            setConversations((current) => current.map((conversation) =>
              conversation.id === row.id
                ? {
                    ...conversation,
                    ...(nextInboxStatus !== undefined ? { inbox_status: nextInboxStatus } : {}),
                    ...(nextInitiatorId !== undefined ? { request_initiator_id: nextInitiatorId } : {}),
                    ...(nextRequestCount !== undefined ? { request_message_count: nextRequestCount } : {}),
                    ...(dissolvedAt !== undefined
                      ? {
                          dissolved_at: dissolvedAt,
                          dissolved_by: dissolvedBy ?? conversation.dissolved_by ?? null,
                        }
                      : {}),
                    ...(disappearingSeconds !== undefined
                      ? { disappearing_seconds: disappearingSeconds }
                      : {}),
                    ...(nextRequireApproval !== undefined
                      ? { require_member_approval: nextRequireApproval }
                      : {}),
                  }
                : conversation,
            ));
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "conversation_preferences",
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          if (!isActive || payload.eventType === "DELETE") return;
          const row = payload.new as Record<string, unknown>;
          if (typeof row.conversation_id !== "string" || !("pinned_at" in row)) return;
          const nextPinnedAt = typeof row.pinned_at === "string" ? row.pinned_at : null;
          setConversations((current) =>
            sortConversationsWithPins(
              current.map((conversation) =>
                conversation.id === row.conversation_id
                  ? {
                      ...conversation,
                      pinnedAt: nextPinnedAt,
                      preferences: conversation.preferences
                        ? { ...conversation.preferences, pinned_at: nextPinnedAt }
                        : undefined,
                    }
                  : conversation,
              ),
            ),
          );
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "conversation_members",
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          if (!isActive) return;
          const row = payload.new as Record<string, unknown>;
          if (typeof row.conversation_id !== "string") return;
          const conversationId = row.conversation_id;
          if ("muted_until" in row || "cleared_at" in row || "archived_at" in row) {
            const nextMutedUntil = typeof row.muted_until === "string" ? row.muted_until : row.muted_until === null ? null : undefined;
            const nextClearedAt = typeof row.cleared_at === "string" ? row.cleared_at : row.cleared_at === null ? null : undefined;
            const nextArchivedAt = typeof row.archived_at === "string" ? row.archived_at : row.archived_at === null ? null : undefined;
            const currentConversation = conversationsRef.current.find(
              (conversation) => conversation.id === conversationId,
            );
            const clearedAtChanged =
              typeof nextClearedAt === "string" &&
              nextClearedAt !== currentConversation?.clearedAt;
            conversationsRef.current = conversationsRef.current.map((conversation) =>
              conversation.id === conversationId
                ? {
                    ...conversation,
                    ...(nextMutedUntil !== undefined ? { mutedUntil: nextMutedUntil } : {}),
                    ...(nextClearedAt !== undefined ? { clearedAt: nextClearedAt } : {}),
                    ...(nextArchivedAt !== undefined ? { archivedAt: nextArchivedAt } : {}),
                  }
                : conversation,
            );
            if (typeof nextClearedAt === "string" && activeIdRef.current === conversationId) {
              const visibleMessages = keepMessagesAfterClearTime(
                loadedMessagesRef.current ?? [],
                nextClearedAt,
              );
              loadedMessagesRef.current = visibleMessages;
              setMessages((current) => keepMessagesAfterClearTime(current, nextClearedAt));
              setDeliveredMessageIds((current) => {
                const visibleIds = new Set(visibleMessages.map((message) => message.id));
                return new Set([...current].filter((messageId) => visibleIds.has(messageId)));
              });
              setReplyTargetState((current) =>
                current && !isMessageAfterClearTime(current, nextClearedAt) ? null : current,
              );
              setReplyTargetsByConversation((current) => {
                const target = current[conversationId];
                if (!target || isMessageAfterClearTime(target, nextClearedAt)) return current;
                const next = { ...current };
                delete next[conversationId];
                return next;
              });
              const pendingMessages = keepMessagesAfterClearTime(
                pendingMessagesRef.current.get(conversationId) ?? [],
                nextClearedAt,
              );
              if (pendingMessages.length > 0) pendingMessagesRef.current.set(conversationId, pendingMessages);
              else pendingMessagesRef.current.delete(conversationId);
            }
            if (clearedAtChanged) {
              setConversationReloadAttempt((attempt) => attempt + 1);
            }
            setConversations((current) =>
              current.map((conversation) =>
                conversation.id === conversationId
                  ? {
                      ...conversation,
                      ...(nextMutedUntil !== undefined ? { mutedUntil: nextMutedUntil } : {}),
                      ...(nextClearedAt !== undefined ? { clearedAt: nextClearedAt } : {}),
                      ...(nextArchivedAt !== undefined ? { archivedAt: nextArchivedAt } : {}),
                    }
                  : conversation,
              ),
            );
          }
          const revision = (unreadCountRevisionRef.current.get(conversationId) ?? 0) + 1;
          unreadCountRevisionRef.current.set(conversationId, revision);
          const fallbackReadAt = maxIsoTimestamp(
            typeof row.last_read_at === "string" ? row.last_read_at : null,
            typeof row.cleared_at === "string" ? row.cleared_at : null,
          );
          void (async () => {
            let nextUnreadCount = 0;
            const rpcResult = await client.rpc("get_unread_message_counts", {
              p_conversation_ids: [conversationId],
            });
            if (!rpcResult.error && Array.isArray(rpcResult.data)) {
              const matched = (
                rpcResult.data as Array<{ conversation_id?: unknown; unread_count?: unknown }>
              ).find((entry) => entry.conversation_id === conversationId);
              const parsed = matched ? Number(matched.unread_count) : 0;
              nextUnreadCount = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
            } else {
              const fallbackResult = await countUnreadMessages(
                client,
                conversationId,
                userId,
                fallbackReadAt,
              );
              if (fallbackResult.error) {
                if (process.env.NODE_ENV === "development") {
                  console.error(`[chat] failed to refresh unread count: ${fallbackResult.error}`);
                }
                return;
              }
              nextUnreadCount = fallbackResult.count;
            }
            if (!isActive || unreadCountRevisionRef.current.get(conversationId) !== revision) return;
            const isCurrentlyOpen =
              isThreadOpenRef.current && activeIdRef.current === conversationId;
            const resolvedCount = isCurrentlyOpen ? 0 : nextUnreadCount;
            setConversations((current) => current.map((conversation) =>
              conversation.id === conversationId
                ? {
                    ...conversation,
                    unreadMessageCount: resolvedCount,
                    hasUnreadMessage: resolvedCount > 0,
                    ...(resolvedCount === 0 ? { hasUnreadMention: false } : {}),
                  }
                : conversation,
            ));
          })();
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "group_join_requests",
        },
        (payload) => {
          if (!isActive) return;
          const row = (payload.new ?? payload.old) as { conversation_id?: unknown } | null;
          const changedConvId = typeof row?.conversation_id === "string" ? row.conversation_id : null;
          if (changedConvId && changedConvId === activeIdRef.current) {
            void refreshGroupJoinRequestsRef.current(changedConvId);
          }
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
      if (!result.error) {
        for (const loaded of result.conversations) {
          optimisticallyOpenedConversationIdsRef.current.delete(loaded.id);
        }
        const loadedIds = new Set(result.conversations.map((conversation) => conversation.id));
        const activeIdBeforeUpdate = activeIdRef.current;
        const activeWasLoadedBefore =
          Boolean(activeIdBeforeUpdate) &&
          conversationsRef.current.some((conversation) => conversation.id === activeIdBeforeUpdate);
        if (
          activeIdBeforeUpdate &&
          activeWasLoadedBefore &&
          !loadedIds.has(activeIdBeforeUpdate) &&
          !optimisticallyOpenedConversationIdsRef.current.has(activeIdBeforeUpdate)
        ) {
          clearRemovedConversationState(activeIdBeforeUpdate);
        }
      }
      setConversations((current) => {
        if (result.error) {
          return current.filter(
            (conversation) => !removedConversationIdsRef.current.has(conversation.id),
          );
        }
        const merged = new Map(
          result.conversations
            .filter((conversation) => !removedConversationIdsRef.current.has(conversation.id))
            .map((conversation) => [conversation.id, conversation]),
        );
        for (const conversation of current) {
          if (
            !merged.has(conversation.id) &&
            !removedConversationIdsRef.current.has(conversation.id) &&
            optimisticallyOpenedConversationIdsRef.current.has(conversation.id)
          ) {
            merged.set(conversation.id, conversation);
          }
        }
        return sortConversationsWithPins([...merged.values()]);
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
  }, [clearRemovedConversationState, currentUserId, conversationReloadAttempt]);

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

      const { data, error } = await client.rpc("search_people", { search_term: searchTerm });

      if (!isActive) return;

      if (error) {
        setSearchError("Không tìm kiếm được người dùng. Hãy áp dụng migration quyền riêng tư mới nhất trên Supabase.");
        setSearchResults([]);
        setIsSearching(false);
        return;
      }

      setSearchResults(((data ?? []) as UserProfile[]).slice(0, 12));
      setIsSearching(false);
    }, 250);

    return () => {
      isActive = false;
      window.clearTimeout(timeoutId);
    };
  }, [currentUserId, search]);

  const clearTypingUserActivityRef = useRef<(senderId: string) => void>(() => {});

  useEffect(() => {
    if (!activeId || !currentUserId) return;
    const conversationId = activeId;
    const userId = currentUserId;
    const clearedAt = activeConversation?.clearedAt ?? null;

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
        userId,
        clearedAt,
      );

      if (!isActive) return;
      const latestClearedAt =
        conversationsRef.current.find((conversation) => conversation.id === conversationId)?.clearedAt ?? clearedAt;

      if (error) {
        if (process.env.NODE_ENV === "development") {
          console.error("[chat] failed to load message history", describeSupabaseError(error));
        }
        setMessageError("Không tải được lịch sử tin nhắn.");
        setIsMessageLoadError(true);
        const pendingMessages = keepMessagesAfterClearTime(
          pendingMessagesRef.current.get(conversationId) ?? [],
          latestClearedAt,
        );
        setMessages(pendingMessages);
        loadedMessagesRef.current = [];
        setHasOlderMessages(false);
        setIsLoadingMessages(false);
        void syncRecentMessagesRef.current?.();
        return;
      }

      const visibleRecentMessages = keepMessagesAfterClearTime(recentMessages, latestClearedAt);
      reconcilePendingMessages(conversationId, visibleRecentMessages);
      loadedMessagesRef.current = mergeConversationMessages(
        keepMessagesAfterClearTime(loadedMessagesRef.current ?? [], latestClearedAt),
        visibleRecentMessages,
        conversationId,
      );
      setHasOlderMessages(hasMore);
      setOlderMessagesError(null);
      setMessages((current) =>
        mergeConversationMessages(
          keepMessagesAfterClearTime(current, latestClearedAt),
          visibleRecentMessages,
          conversationId,
        ),
      );
      setMessageError(null);
      setIsMessageLoadError(false);
      setIsLoadingMessages(false);
      const dissolvedNotice = visibleRecentMessages.find(
        (msg) => !msg.recalled_at && msg.body === GROUP_DISSOLVED_MESSAGE_BODY,
      );
      if (dissolvedNotice) {
        setConversations((current) =>
          current.map((conversation) =>
            conversation.id === conversationId && !conversation.dissolved_at
              ? {
                  ...conversation,
                  dissolved_at: dissolvedNotice.created_at,
                  dissolved_by: dissolvedNotice.sender_id,
                }
              : conversation,
          ),
        );
      }
      void markMessagesDelivered(client, visibleRecentMessages, conversationId, userId);
      const latestMessage = visibleRecentMessages[visibleRecentMessages.length - 1];
      const isFocusedVisible =
        typeof document === "undefined" ||
        (document.visibilityState === "visible" && document.hasFocus());
      if (isThreadOpenRef.current && latestMessage) {
        const currentActiveConv = conversationsRef.current.find(
          (conversation) => conversation.id === conversationId,
        );
        if (isFocusedVisible && !shouldHideReadReceipt(currentActiveConv, userId, showReadReceiptsRef.current)) {
          void markConversationRead(
            client,
            conversationId,
            userId,
            latestMessage.created_at,
          );
        } else {
          void markConversationLocalRead(
            client,
            conversationId,
            userId,
            latestMessage.created_at,
          );
        }
      }

      const [receiptResult, readStatesResult, keywordEffectsConfig] = await Promise.all([
        fetchDeliveredMessageIds(
          client,
          conversationId,
          userId,
          visibleRecentMessages
            .filter((message) => message.sender_id === userId)
            .map((message) => message.id),
        ),
        fetchConversationReadStates(client, conversationId, userId),
        fetchConversationKeywordEffects(client, conversationId),
      ]);
      if (!isActive) return;
      setDeliveredMessageIds((current) => mergeIds(current, receiptResult.messageIds));
      setMemberReadAtByUserId(readStatesResult.readAtByUserId);
      if (keywordEffectsConfig) {
        setKeywordEffectsByConversation((prev) => ({
          ...prev,
          [conversationId]: keywordEffectsConfig,
        }));
      }
      if (needsPostLoadSyncRef.current) {
        needsPostLoadSyncRef.current = false;
        void syncRecentMessagesRef.current?.();
      }
    }

    void loadMessages();
    return () => {
      isActive = false;
    };
  }, [activeId, currentUserId, activeConversation?.clearedAt, messageReloadAttempt, reconcilePendingMessages]);

  useEffect(() => {
    if (!activeId || !currentUserId) return;
    const conversationId = activeId;
    const userId = currentUserId;
    const clearedAt = activeConversation?.clearedAt ?? null;

    let isActive = true;
    needsPostLoadSyncRef.current = false;
    const maybeClient = createClient();
    if (!maybeClient) return;
    const client: SupabaseBrowserClient = maybeClient;
    let syncInFlight = false;
    let activeChannel: ReturnType<SupabaseBrowserClient["channel"]> | null = null;
    async function syncRecentMessages() {
      if (syncInFlight) return;
      const latestLoadedMessage = loadedMessagesRef.current?.at(-1) ?? null;

      syncInFlight = true;
      try {
        const catchupResult = latestLoadedMessage
          ? await fetchMessagesAfter(client, conversationId, latestLoadedMessage, userId)
          : await fetchRecentMessages(client, conversationId, userId, clearedAt);
        const error = catchupResult.error;
        if (!isActive || error) return;
        const latestClearedAt =
          conversationsRef.current.find((conversation) => conversation.id === conversationId)?.clearedAt ?? clearedAt;
        const visibleRecentMessages = keepMessagesAfterClearTime(catchupResult.messages, latestClearedAt);

        if (!latestLoadedMessage && "hasMore" in catchupResult && typeof catchupResult.hasMore === "boolean") {
          setHasOlderMessages(catchupResult.hasMore);
        }
        setMessageError(null);
        setIsMessageLoadError(false);
        reconcilePendingMessages(conversationId, visibleRecentMessages);
        const knownMessageIds = new Set(
          (loadedMessagesRef.current ?? []).map((message) => message.id),
        );
        const newMessages = visibleRecentMessages.filter((message) => !knownMessageIds.has(message.id));
        loadedMessagesRef.current = mergeConversationMessages(
          keepMessagesAfterClearTime(loadedMessagesRef.current ?? [], latestClearedAt),
          visibleRecentMessages,
          conversationId,
        );
        setMessages((current) =>
          mergeConversationMessages(
            keepMessagesAfterClearTime(current, latestClearedAt),
            visibleRecentMessages,
            conversationId,
          ),
        );
        void markMessagesDelivered(client, newMessages, conversationId, userId);
        const latestMessage = visibleRecentMessages[visibleRecentMessages.length - 1];
        const isFocusedVisible =
          typeof document === "undefined" ||
          (document.visibilityState === "visible" && document.hasFocus());
        if (isThreadOpenRef.current && latestMessage) {
          const currentActiveConv = conversationsRef.current.find(
            (conversation) => conversation.id === conversationId,
          );
          if (isFocusedVisible && !shouldHideReadReceipt(currentActiveConv, userId, showReadReceiptsRef.current)) {
            void markConversationRead(
              client,
              conversationId,
              userId,
              latestMessage.created_at,
            );
          } else {
            void markConversationLocalRead(
              client,
              conversationId,
              userId,
              latestMessage.created_at,
            );
          }
        }

        const ownLoadedMessageIds = (loadedMessagesRef.current ?? [])
          .filter((message) => message.sender_id === userId)
          .map((message) => message.id);
        const [receiptResult, readStatesResult] = await Promise.all([
          fetchDeliveredMessageIds(client, conversationId, userId, ownLoadedMessageIds),
          fetchConversationReadStates(client, conversationId, userId),
        ]);
        if (!isActive) return;
        if (!receiptResult.error) {
          setDeliveredMessageIds((current) =>
            mergeIds(current, receiptResult.messageIds),
          );
        }
        if (!readStatesResult.error) {
          setMemberReadAtByUserId(readStatesResult.readAtByUserId);
        }
      } catch (error) {
        if (process.env.NODE_ENV === "development") {
          console.warn("[chat] realtime catch-up failed", error);
        }
      } finally {
        syncInFlight = false;
      }
    }

    syncRecentMessagesRef.current = syncRecentMessages;
    const channelCleanupMap = conversationChannelCleanupRef.current;

    void (async () => {
      const pendingCleanup = channelCleanupMap.get(conversationId);
      if (pendingCleanup) {
        await pendingCleanup;
      }
      if (!isActive) return;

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
            body: Boolean(row.is_view_once) ? "" : row.body,
            created_at: row.created_at,
            edited_at: typeof row.edited_at === "string" ? row.edited_at : null,
            expires_at: typeof row.expires_at === "string" ? row.expires_at : null,
            mentions: Array.isArray(row.mentions) ? (row.mentions as string[]) : null,
            reply_to_message_id: typeof row.reply_to_message_id === "string" ? row.reply_to_message_id : null,
            forwarded_from_message_id: typeof row.forwarded_from_message_id === "string" ? row.forwarded_from_message_id : null,
            recalled_at: typeof row.recalled_at === "string" ? row.recalled_at : null,
            is_spoiler: Boolean(row.is_spoiler),
            is_silent: Boolean(row.is_silent),
            is_view_once: Boolean(row.is_view_once),
            ...(Boolean(row.is_view_once) ? { view_once_media_kind: "text" as const } : {}),
          };
          if (incomingMessage.sender_id && incomingMessage.sender_id !== userId) {
            clearTypingUserActivityRef.current(incomingMessage.sender_id);
          }
          const latestClearedAt =
            conversationsRef.current.find((conversation) => conversation.id === conversationId)?.clearedAt ?? clearedAt;
          if (!isMessageAfterClearTime(incomingMessage, latestClearedAt)) return;
          if (
            incomingMessage.sender_id !== null &&
            !incomingMessage.recalled_at &&
            !incomingMessage.is_view_once &&
            !incomingMessage.is_spoiler &&
            incomingMessage.body.trim()
          ) {
            triggerKeywordEffectIfMatched(
              conversationId,
              incomingMessage.body,
              incomingMessage.client_message_id ?? incomingMessage.id,
            );
          }

          const isLocallySentInThisTab = Boolean(
            incomingMessage.client_message_id &&
              localSentClientIdsRef.current.has(incomingMessage.client_message_id),
          );
          if (incomingMessage.client_message_id) {
            removePendingMessage(conversationId, incomingMessage.client_message_id);
          }
          loadedMessagesRef.current = mergeConversationMessages(
            loadedMessagesRef.current ?? [],
            [incomingMessage],
            conversationId,
          );
          setMessages((current) =>
            mergeConversationMessages(current, [incomingMessage], conversationId),
          );
          if (incomingMessage.body.startsWith("📊 ") && !incomingMessage.recalled_at) {
            void fetchConversationPolls(client, conversationId, [incomingMessage.id])
              .then((pollMap) => {
                const poll = pollMap.get(incomingMessage.id);
                if (!isActive || !poll) return;
                loadedMessagesRef.current = (loadedMessagesRef.current ?? []).map((item) =>
                  item.id === incomingMessage.id ? { ...item, poll } : item,
                );
                setMessages((current) =>
                  current.map((item) => (item.id === incomingMessage.id ? { ...item, poll } : item)),
                );
              })
              .catch(() => {});
          }
          if (!isLocallySentInThisTab) {
            void attachMessageFiles(client, conversationId, [incomingMessage], userId)
              .then(([messageWithAttachments]) => {
                if (!isActive || !messageWithAttachments) return;
                loadedMessagesRef.current = mergeConversationMessages(
                  loadedMessagesRef.current ?? [],
                  [messageWithAttachments],
                  conversationId,
                );
                setMessages((current) =>
                  mergeConversationMessages(current, [messageWithAttachments], conversationId),
                );
              })
              .catch(() => {});
          }
          unreadCountRevisionRef.current.set(
            conversationId,
            (unreadCountRevisionRef.current.get(conversationId) ?? 0) + 1,
          );
          setConversations((current) => {
            const existing = current.find((conversation) => conversation.id === conversationId);
            if (!existing) return current;
            const isDissolvedNotice =
              !incomingMessage.recalled_at &&
              incomingMessage.body === GROUP_DISSOLVED_MESSAGE_BODY;
            if (shouldKeepConversationPreview(existing, incomingMessage)) {
              if (!isDissolvedNotice || existing.dissolved_at) return current;
              return current.map((conversation) =>
                conversation.id === conversationId
                  ? {
                      ...conversation,
                      dissolved_at: incomingMessage.created_at,
                      dissolved_by: incomingMessage.sender_id,
                    }
                  : conversation,
              );
            }

            const isOpen = isThreadOpenRef.current;
            const isIncomingFromOtherUser =
              incomingMessage.sender_id !== null && incomingMessage.sender_id !== userId;
            const unreadMessageCount = isOpen
              ? 0
              : isIncomingFromOtherUser
                ? (existing.unreadMessageCount ?? 0) + 1
                : existing.unreadMessageCount ?? 0;

            return sortConversationsWithPins([
              {
                ...existing,
                ...(isDissolvedNotice
                  ? {
                      dissolved_at: existing.dissolved_at ?? incomingMessage.created_at,
                      dissolved_by: existing.dissolved_by ?? incomingMessage.sender_id,
                    }
                  : {}),
                lastMessage: getMessagePreview(incomingMessage),
                lastMessageAt: incomingMessage.created_at,
                lastMessageSenderId: incomingMessage.sender_id,
                hasUnreadMessage: unreadMessageCount > 0,
                hasUnreadMention: isOpen
                  ? false
                  : Boolean(
                      existing.hasUnreadMention ||
                        (isIncomingFromOtherUser &&
                          Array.isArray(incomingMessage.mentions) &&
                          incomingMessage.mentions.includes(userId)),
                    ),
                unreadMessageCount,
              },
              ...current.filter((conversation) => conversation.id !== conversationId),
            ]);
          });
          if (incomingMessage.sender_id !== userId && isThreadOpenRef.current) {
            const isFocusedVisible =
              typeof document === "undefined" ||
              (document.visibilityState === "visible" && document.hasFocus());
            const currentActiveConv = conversationsRef.current.find(
              (conversation) => conversation.id === conversationId,
            );
            if (isFocusedVisible && !shouldHideReadReceipt(currentActiveConv, userId, showReadReceiptsRef.current)) {
              void markConversationRead(
                client,
                conversationId,
                userId,
                incomingMessage.created_at,
              );
            } else {
              void markConversationLocalRead(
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
        { event: "UPDATE", schema: "public", table: "messages", filter: `conversation_id=eq.${conversationId}` },
        (payload) => {
          if (!isActive) return;
          const row = payload.new as Record<string, unknown>;
          if (row.conversation_id !== conversationId || typeof row.id !== "string") return;
          const updated: Partial<ChatMessage> = {
            ...(typeof row.body === "string" && !row.is_view_once ? { body: row.body } : {}),
            ...(typeof row.edited_at === "string" ? { edited_at: row.edited_at } : {}),
            ...(row.expires_at === null || typeof row.expires_at === "string"
              ? { expires_at: (row.expires_at as string | null) }
              : {}),
            ...(Array.isArray(row.mentions) ? { mentions: row.mentions as string[] } : {}),
            recalled_at: typeof row.recalled_at === "string" ? row.recalled_at : null,
            reply_to_message_id: typeof row.reply_to_message_id === "string" ? row.reply_to_message_id : null,
            forwarded_from_message_id: typeof row.forwarded_from_message_id === "string" ? row.forwarded_from_message_id : null,
          };
          loadedMessagesRef.current = (loadedMessagesRef.current ?? []).map((message) =>
            message.id === row.id ? { ...message, ...updated } : message,
          );
          setMessages((current) => current.map((message) =>
            message.id === row.id ? { ...message, ...updated } : message,
          ));
          if (updated.recalled_at) {
            setConversationPins((current) => current.filter((pin) => pin.message_id !== row.id));
            setBookmarkedMessages((current) => current.filter((b) => b.message_id !== row.id));
          }
          const currentLoaded = loadedMessagesRef.current ?? [];
          const editedLatest = currentLoaded.at(-1);
          if (editedLatest && editedLatest.id === row.id) {
            setConversations((current) =>
              current.map((conversation) =>
                conversation.id === conversationId
                  ? { ...conversation, lastMessage: getMessagePreview(editedLatest) }
                  : conversation,
              ),
            );
          }
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "polls", filter: `conversation_id=eq.${conversationId}` },
        () => {
          if (!isActive) return;
          void fetchConversationPolls(client, conversationId)
            .then((pollMap) => {
              if (!isActive || pollMap.size === 0) return;
              loadedMessagesRef.current = (loadedMessagesRef.current ?? []).map((item) => {
                const updatedPoll = pollMap.get(item.id);
                return updatedPoll ? { ...item, poll: updatedPoll } : item;
              });
              setMessages((current) =>
                current.map((item) => {
                  const updatedPoll = pollMap.get(item.id);
                  return updatedPoll ? { ...item, poll: updatedPoll } : item;
                }),
              );
            })
            .catch(() => {});
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "message_bookmarks", filter: `conversation_id=eq.${conversationId}` },
        () => {
          if (!isActive) return;
          void loadMessageBookmarks(client, conversationId, userId)
            .then((rows) => {
              if (isActive) setBookmarkedMessages(rows);
            })
            .catch(() => {});
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "message_reactions", filter: `conversation_id=eq.${conversationId}` },
        (payload) => {
          if (!isActive) return;
          const row = (payload.eventType === "DELETE" ? payload.old : payload.new) as Record<string, unknown>;
          const messageId = typeof row.message_id === "string" ? row.message_id : null;
          if (messageId && pendingReactionWritesRef.current.has(messageId)) return;
          void reloadInteractions(conversationId);
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "conversation_pins", filter: `conversation_id=eq.${conversationId}` },
        () => {
          if (!isActive) return;
          void reloadInteractions(conversationId);
        },
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "message_hidden_for_users", filter: `conversation_id=eq.${conversationId}` },
        (payload) => {
          if (!isActive) return;
          const row = payload.new as Record<string, unknown>;
          if (row.user_id !== userId || typeof row.message_id !== "string") return;
          const hiddenMessageId = row.message_id;
          const currentLoaded = loadedMessagesRef.current ?? [];
          const removedMsg = currentLoaded.find((message) => message.id === hiddenMessageId);
          const wasLatest = Boolean(
            removedMsg &&
              currentLoaded.length > 0 &&
              currentLoaded[currentLoaded.length - 1]?.id === hiddenMessageId,
          );
          const remaining = currentLoaded.filter((message) => message.id !== hiddenMessageId);
          loadedMessagesRef.current = remaining;
          setMessages((current) => current.filter((message) => message.id !== hiddenMessageId));
          setConversationPins((current) => current.filter((pin) => pin.message_id !== hiddenMessageId));
          if (wasLatest) {
            const newLatest = remaining[remaining.length - 1];
            setConversations((current) =>
              current.map((conversation) =>
                conversation.id === conversationId
                  ? {
                      ...conversation,
                      lastMessage: newLatest ? getMessagePreview(newLatest) : "Nhấn để chat",
                      lastMessageAt: newLatest?.created_at ?? conversation.lastMessageAt,
                      lastMessageSenderId: newLatest?.sender_id ?? null,
                    }
                  : conversation,
              ),
            );
          }
        },
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "message_attachments", filter: `conversation_id=eq.${conversationId}` },
        (payload) => {
          if (!isActive) return;
          const row = payload.new as Record<string, unknown>;
          if (row.conversation_id !== conversationId || typeof row.message_id !== "string") return;
          const message = (loadedMessagesRef.current ?? []).find((item) => item.id === row.message_id);
          if (!message) return;
          if (typeof row.id === "string" && (message.attachments ?? []).some((att) => att.id === row.id)) {
            return;
          }
          const isValidFileKind =
            row.file_kind === "image" ||
            row.file_kind === "video" ||
            row.file_kind === "audio" ||
            row.file_kind === "document" ||
            row.file_kind === "file";
          if (
            typeof row.id === "string" &&
            typeof row.file_name === "string" &&
            typeof row.storage_path === "string" &&
            typeof row.mime_type === "string" &&
            isValidFileKind
          ) {
            const insertedAttachment: ChatAttachment = {
              id: row.id,
              conversation_id: conversationId,
              message_id: row.message_id,
              sender_id: typeof row.sender_id === "string" ? row.sender_id : null,
              sort_order: typeof row.sort_order === "number" ? row.sort_order : 0,
              file_name: row.file_name,
              file_size: typeof row.file_size === "number" ? row.file_size : 0,
              mime_type: row.mime_type,
              storage_path: row.storage_path,
              file_kind: row.file_kind as ChatAttachment["file_kind"],
              duration_seconds: typeof row.duration_seconds === "number" ? row.duration_seconds : null,
              folder_name: typeof row.folder_name === "string" ? row.folder_name : null,
              relative_path: typeof row.relative_path === "string" ? row.relative_path : null,
              created_at: typeof row.created_at === "string" ? row.created_at : undefined,
              recalled_at: typeof row.recalled_at === "string" ? row.recalled_at : null,
            };
            const applyAttachmentInsert = (items: ChatMessage[]) =>
              items.map((item) => {
                if (item.id !== row.message_id) return item;
                if (item.is_view_once) {
                  const nextKind: ChatMessage["view_once_media_kind"] =
                    insertedAttachment.file_kind === "video" || insertedAttachment.mime_type.startsWith("video/")
                      ? "video"
                      : insertedAttachment.file_kind === "image" || insertedAttachment.mime_type.startsWith("image/")
                        ? "image"
                        : insertedAttachment.mime_type.startsWith("audio/")
                          ? "audio"
                          : "file";
                  return {
                    ...item,
                    body: "",
                    attachments: [],
                    view_once_media_kind: item.view_once_media_kind && item.view_once_media_kind !== "text"
                      ? item.view_once_media_kind
                      : nextKind,
                  };
                }
                const currentAttachments = item.attachments ?? [];
                if (currentAttachments.some((att) => att.id === insertedAttachment.id)) {
                  return item;
                }
                return {
                  ...item,
                  attachments: [...currentAttachments, insertedAttachment].sort(
                    (first, second) => first.sort_order - second.sort_order,
                  ),
                };
              });
            loadedMessagesRef.current = applyAttachmentInsert(loadedMessagesRef.current ?? []);
            setMessages(applyAttachmentInsert);
            return;
          }
          void attachMessageFiles(client, conversationId, [message], userId)
            .then(([messageWithAttachments]) => {
              if (!isActive || !messageWithAttachments) return;
              loadedMessagesRef.current = mergeConversationMessages(loadedMessagesRef.current ?? [], [messageWithAttachments], conversationId);
              setMessages((current) => mergeConversationMessages(current, [messageWithAttachments], conversationId));
            })
            .catch(() => {});
        },
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "message_view_once_receipts", filter: `conversation_id=eq.${conversationId}` },
        (payload) => {
          if (!isActive) return;
          const row = payload.new as Record<string, unknown>;
          const msgId = typeof row.message_id === "string" ? row.message_id : null;
          const readerId = typeof row.user_id === "string" ? row.user_id : null;
          if (!msgId || !readerId) return;
          const applyReceipt = (items: ChatMessage[]) =>
            items.map((item) => {
              if (item.id !== msgId || !item.is_view_once) return item;
              const shouldConsume =
                item.sender_id === userId ? readerId !== userId : readerId === userId;
              if (!shouldConsume || item.view_once_consumed) return item;
              return { ...item, view_once_consumed: true, body: "", attachments: [] };
            });
          loadedMessagesRef.current = applyReceipt(loadedMessagesRef.current ?? []);
          setMessages(applyReceipt);
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "message_attachments", filter: `conversation_id=eq.${conversationId}` },
        (payload) => {
          if (!isActive) return;
          const row = payload.new as Record<string, unknown>;
          if (
            row.conversation_id !== conversationId ||
            typeof row.id !== "string" ||
            typeof row.message_id !== "string"
          ) {
            return;
          }
          const recalledAt = typeof row.recalled_at === "string" ? row.recalled_at : null;
          const applyAttachmentUpdate = (items: ChatMessage[]) =>
            items.map((item) =>
              item.id === row.message_id
                ? {
                    ...item,
                    attachments: (item.attachments ?? []).map((att) =>
                      att.id === row.id ? { ...att, recalled_at: recalledAt } : att,
                    ),
                  }
                : item,
            );
          loadedMessagesRef.current = applyAttachmentUpdate(loadedMessagesRef.current ?? []);
          setMessages(applyAttachmentUpdate);
        },
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "attachment_hidden_for_users", filter: `conversation_id=eq.${conversationId}` },
        (payload) => {
          if (!isActive) return;
          const row = payload.new as Record<string, unknown>;
          if (row.user_id !== userId || typeof row.attachment_id !== "string") return;
          const stripHiddenAttachment = (items: ChatMessage[]) =>
            items.flatMap((item) => {
              if (!(item.attachments ?? []).some((att) => att.id === row.attachment_id)) {
                return [item];
              }
              const nextAttachments = (item.attachments ?? []).filter(
                (att) => att.id !== row.attachment_id,
              );
              if (nextAttachments.length === 0 && !item.body.trim() && !item.recalled_at) {
                return [];
              }
              return [{ ...item, attachments: nextAttachments }];
            });
          loadedMessagesRef.current = stripHiddenAttachment(loadedMessagesRef.current ?? []);
          setMessages(stripHiddenAttachment);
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
          if (
            row.conversation_id !== conversationId ||
            row.user_id === userId ||
            typeof row.user_id !== "string"
          ) {
            return;
          }

          const readerUserId = row.user_id;
          const readAt = typeof row.last_read_at === "string" ? row.last_read_at : null;
          setMemberReadAtByUserId((current) => {
            const existing = current[readerUserId] ?? null;
            if (existing && readAt && Date.parse(readAt) < Date.parse(existing)) {
              return current;
            }
            if (existing === readAt) return current;
            return { ...current, [readerUserId]: readAt };
          });
          const isGroupConv =
            conversationsRef.current.find((conversation) => conversation.id === conversationId)?.kind === "group";
          if (readAt || isGroupConv) {
            void fetchConversationReadStates(client, conversationId, userId).then((res) => {
              if (!isActive || res.error) return;
              setMemberReadAtByUserId(res.readAtByUserId);
            });
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "conversation_members",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          if (!isActive) return;
          const insertedConvId = (payload.new as { conversation_id?: unknown } | null)?.conversation_id;
          if (typeof insertedConvId === "string") {
            removedConversationIdsRef.current.delete(insertedConvId);
          }
          setConversationReloadAttempt((attempt) => attempt + 1);
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "conversation_keyword_effects",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          if (!isActive) return;
          const row = payload.new as Record<string, unknown> | null;
          if (!row || row.conversation_id !== conversationId) return;
          void fetchConversationKeywordEffects(client, conversationId).then((cfg) => {
            if (!isActive || !cfg) return;
            setKeywordEffectsByConversation((prev) => ({
              ...prev,
              [conversationId]: cfg,
            }));
          });
        },
      )
      .on(
        "postgres_changes",
        {
          event: "DELETE",
          schema: "public",
          table: "conversation_members",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          if (!isActive) return;
          const insertedConvId = (payload.new as { conversation_id?: unknown } | null)?.conversation_id;
          if (typeof insertedConvId === "string") {
            removedConversationIdsRef.current.delete(insertedConvId);
          }
          setConversationReloadAttempt((attempt) => attempt + 1);
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "group_join_requests",
          filter: `conversation_id=eq.${conversationId}`,
        },
        () => {
          if (!isActive) return;
          void refreshGroupJoinRequestsRef.current(conversationId);
        },
      )
      .subscribe((status) => {
        if (!isActive) return;

        if (status === "SUBSCRIBED") {
          if (loadedMessagesRef.current !== null) {
            needsPostLoadSyncRef.current = false;
            void syncRecentMessages();
          } else {
            needsPostLoadSyncRef.current = true;
          }
        }
      });
      activeChannel = channel;
      if (!isActive) {
        const removal = client.removeChannel(channel).catch(() => {});
        channelCleanupMap.set(conversationId, removal);
      }
    })();

    return () => {
      isActive = false;
      needsPostLoadSyncRef.current = false;
      if (syncRecentMessagesRef.current === syncRecentMessages) {
        syncRecentMessagesRef.current = null;
      }
      if (activeChannel) {
        const removal = client.removeChannel(activeChannel).catch(() => {});
        channelCleanupMap.set(conversationId, removal);
      }
    };
  }, [activeId, currentUserId, activeConversation?.clearedAt, reconcilePendingMessages, removePendingMessage, reloadInteractions, triggerKeywordEffectIfMatched]);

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

    if (shouldScrollToLatestRef.current) {
      scrollElementToLatest(messagesEndRef.current);
      return;
    }

    if (!scrollContainer) return;
    const distanceFromBottom =
      scrollContainer.scrollHeight - scrollContainer.scrollTop - scrollContainer.clientHeight;
    const isNearBottom = distanceFromBottom < 120;
    setShowJumpToLatest((visible) =>
      isNearBottom ? false : visible || distanceFromBottom > 120,
    );
  }, [messages, isLoadingMessages]);

  useEffect(
    () => () => {
      if (copyFeedbackTimeoutRef.current !== null) {
        window.clearTimeout(copyFeedbackTimeoutRef.current);
      }
      if (highlightTimeoutRef.current !== null) {
        window.clearTimeout(highlightTimeoutRef.current);
      }
      for (const controller of stagedUploadControllersRef.current.values()) {
        controller.abort();
      }
      stagedUploadControllersRef.current.clear();
      for (const controller of pendingUploadControllersRef.current.values()) {
        controller.abort();
      }
      pendingUploadControllersRef.current.clear();
      uploadQueueRef.current?.cancelAll();
    },
    [],
  );

  useEffect(() => {
    if (
      activeId &&
      isThreadOpen &&
      window.matchMedia("(min-width: 768px)").matches
    ) {
      messageInputRef.current?.focus();
    }
  }, [activeId, isThreadOpen]);

  function openConversation(id: string) {
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(max-width: 767px)").matches &&
      !isThreadOpenRef.current
    ) {
      window.history.pushState(
        { ...((window.history.state && typeof window.history.state === "object") ? window.history.state : {}), halooMobileThread: true },
        "",
        window.location.href,
      );
    }
    setConversations((current) =>
      current.map((conversation) =>
        conversation.id === id &&
        (conversation.hasUnreadMessage || conversation.hasUnreadMention || (conversation.unreadMessageCount ?? 0) > 0)
          ? { ...conversation, hasUnreadMessage: false, hasUnreadMention: false, unreadMessageCount: 0 }
          : conversation,
      ),
    );
    if (activeId === id) {
      shouldScrollToLatestRef.current = true;
      pendingPrependScrollRestoreRef.current = null;
      setShowJumpToLatest(false);
      setIsThreadOpen(true);
      return;
    }
    shouldScrollToLatestRef.current = true;
    activeIdRef.current = id;
    setActiveMessageActionsId(null);
    setReplyTargetState(replyTargetsByConversation[id] ?? null);
    setSelectedForwardMessages([]);
    setBookmarkedMessages([]);
    setShowJumpToLatest(false);
    setActiveId(id);
    loadedMessagesRef.current = null;
    needsPostLoadSyncRef.current = false;
    setDeliveredMessageIds(new Set());
    setMemberReadAtByUserId({});
    setConversationError(null);
    setMessageError(null);
    setAttachmentNotice(null);
    setIsMessageLoadError(false);
    setHasOlderMessages(false);
    setOlderMessagesError(null);
    setIsLoadingOlderMessages(false);
    loadingOlderRef.current = false;
    pendingPrependScrollRestoreRef.current = null;
    setMessages(pendingMessagesRef.current.get(id) ?? []);
    setIsLoadingMessages(true);
    setDraftState(draftsByConversationRef.current[id] ?? "");
    setIsEmojiPickerOpen(false);
    setIsThreadOpen(true);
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

    const loadSeq = ++olderLoadSequenceRef.current;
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
        currentUserId,
        activeConversation?.clearedAt ?? null,
      );
      if (olderLoadSequenceRef.current !== loadSeq || activeIdRef.current !== conversationId) return;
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
        if (
          olderLoadSequenceRef.current === loadSeq &&
          activeIdRef.current === conversationId &&
          !receiptResult.error
        ) {
          setDeliveredMessageIds((current) =>
            mergeIds(current, receiptResult.messageIds),
          );
        }
      }
    } catch {
      if (olderLoadSequenceRef.current === loadSeq && activeIdRef.current === conversationId) {
        pendingPrependScrollRestoreRef.current = null;
        setOlderMessagesError("Không tải được tin nhắn cũ hơn. Hãy thử lại.");
      }
    } finally {
      if (olderLoadSequenceRef.current === loadSeq && activeIdRef.current === conversationId) {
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

  async function verifyChatClientSession(client: SupabaseBrowserClient): Promise<boolean> {
    if (!currentUserId) return false;
    const { data: sessionData, error: sessionError } = await client.auth.getSession();
    let verifiedUser = sessionData.session?.user ?? null;
    if (!verifiedUser && !sessionError) {
      const { data: authData } = await client.auth.getUser();
      verifiedUser = authData.user ?? null;
    }
    if (!verifiedUser || verifiedUser.id !== currentUserId) {
      if (process.env.NODE_ENV === "development") {
        console.warn("[chat] message send skipped because auth state and chat user do not match");
      }
      return false;
    }
    return true;
  }

  async function prepareAndUploadAttachment(
    attachment: ChatAttachment,
    client: SupabaseBrowserClient,
    onStateUpdate: (update: Partial<ChatAttachment>) => void,
    signal?: AbortSignal,
  ): Promise<string> {
    if (signal?.aborted) {
      throw typeof DOMException !== "undefined"
        ? new DOMException("Tải tệp đã bị hủy.", "AbortError")
        : new Error("Tải tệp đã bị hủy.");
    }
    if (isCloudinaryVideoUrl(attachment.storage_path)) {
      return attachment.storage_path;
    }
    if (!attachment.local_file) {
      throw new Error("Tệp tạm thời không còn trong phiên này. Hãy chọn tệp lại.");
    }

    let uploadFile = attachment.local_file;
    let uploadMimeType = attachment.mime_type;
    let lastPhase: "preparing" | "uploading" | null = null;
    let lastPercent = -1;
    let lastReportedAt = 0;

    const reportProgress = (phase: "preparing" | "uploading", percent: number) => {
      const clampedPercent = Math.max(0, Math.min(100, percent));
      const now = Date.now();
      if (
        phase !== lastPhase ||
        clampedPercent === 0 ||
        clampedPercent === 100 ||
        (clampedPercent !== lastPercent && now - lastReportedAt >= 150)
      ) {
        lastPhase = phase;
        lastPercent = clampedPercent;
        lastReportedAt = now;
        onStateUpdate({
          local_send_state: "uploading",
          local_upload_phase: phase,
          local_upload_progress: clampedPercent,
          local_error: undefined,
        });
      }
    };

    const isVoiceOrAudio =
      uploadMimeType.startsWith("audio/") ||
      uploadFile.name.toLowerCase().startsWith("tin-nhan-thoai-");
    const isVideoFile =
      !isVoiceOrAudio && (uploadMimeType.startsWith("video/") || isVideoUploadFile(uploadFile));
    if (isVideoFile) {
      if (uploadFile.size < 1 || uploadFile.size > MAX_VIDEO_SOURCE_FILE_SIZE) {
        throw new Error(
          `${uploadFile.name}: dung lượng video vượt quá ${formatFileSize(MAX_VIDEO_SOURCE_FILE_SIZE)}.`,
        );
      }

      reportProgress("uploading", 0);
      try {
        const secureUrl = await uploadVideoToCloudinaryWithProgress({
          file: uploadFile,
          conversationId: attachment.conversation_id,
          onProgress: (percent) => {
            reportProgress("uploading", percent);
          },
          signal,
        });

        onStateUpdate({
          storage_path: secureUrl,
          file_kind: "video",
          local_send_state: "uploading",
          local_upload_phase: "uploading",
          local_upload_progress: 100,
          local_error: undefined,
        });
        return secureUrl;
      } catch (error) {
        if (!signal?.aborted) {
          const reason = error instanceof Error ? error.message : describeSupabaseError(error);
          if (process.env.NODE_ENV === "development") {
            console.error(`[Haloo][Cloudinary] Upload video "${uploadFile.name}" thất bại:`, error);
          }
          setAttachmentNotice(`Không tải được video "${uploadFile.name}" lên Cloudinary: ${reason}`);
        }
        throw error;
      }
    }

    if (uploadMimeType.startsWith("image/")) {
      const mayCompress =
        uploadFile.size >= 200 * 1024 &&
        uploadMimeType !== "image/gif" &&
        uploadMimeType !== "image/svg+xml" &&
        uploadMimeType !== "image/heic" &&
        uploadMimeType !== "image/heif";
      if (mayCompress) {
        reportProgress("preparing", 0);
      }
      const compressed = await compressImageAttachmentFile(uploadFile, uploadMimeType, signal);
      if (compressed.compressed) {
        uploadFile = compressed.file;
        uploadMimeType = compressed.mimeType;
        lastPhase = "uploading";
        lastPercent = 0;
        lastReportedAt = Date.now();
        onStateUpdate({
          local_file: uploadFile,
          file_name: uploadFile.name,
          file_size: uploadFile.size,
          mime_type: uploadMimeType,
          file_kind: getAttachmentKind(uploadMimeType),
          local_send_state: "uploading",
          local_upload_phase: "uploading",
          local_upload_progress: 0,
          local_error: undefined,
        });
      }
    }

    if (uploadFile.size < 1 || uploadFile.size > MAX_ATTACHMENT_FILE_SIZE) {
      throw new Error(
        `${uploadFile.name}: dung lượng vượt quá ${formatFileSize(MAX_ATTACHMENT_FILE_SIZE)}.`,
      );
    }

    reportProgress("uploading", 0);

    await uploadChatAttachmentWithProgress({
      client,
      bucket: CHAT_ATTACHMENT_BUCKET,
      storagePath: attachment.storage_path,
      file: uploadFile,
      contentType: uploadMimeType,
      onProgress: (percent) => {
        reportProgress("uploading", percent);
      },
      signal,
    });
    return attachment.storage_path;
  }

  function getLatestPendingMessage(conversationId: string, clientMessageId?: string | null) {
    if (!clientMessageId) return null;
    return (
      (pendingMessagesRef.current.get(conversationId) ?? []).find(
        (candidate) => candidate.client_message_id === clientMessageId,
      ) ?? null
    );
  }

  function evaluatePendingMessageOutcome(conversationId: string, clientMessageId?: string | null) {
    const latestPending = getLatestPendingMessage(conversationId, clientMessageId);
    if (!latestPending) return "gone" as const;
    const attachments = latestPending.attachments ?? [];
    if (attachments.some((att) => att.local_send_state === "selected" || att.local_send_state === "uploading")) {
      return "in_progress" as const;
    }
    const failedAttachments = attachments.filter((att) => att.local_send_state === "failed");
    if (failedAttachments.length > 0) {
      const errorSummary =
        failedAttachments.length === 1
          ? failedAttachments[0].local_error || `${failedAttachments[0].file_name}: tải lên thất bại.`
          : `${failedAttachments.length} tệp tải lên thất bại. Hãy bấm Thử lại ở từng tệp.`;
      savePendingMessage({
        ...latestPending,
        local_send_state: "failed",
        local_error: errorSummary,
      });
      return "failed" as const;
    }
    return "ready_to_finalize" as const;
  }

  async function finalizePendingAttachmentMessage(
    message: ChatMessage,
    client: SupabaseBrowserClient,
    requestStartedAt: number,
  ) {
    const clientMessageId = message.client_message_id;
    if (!clientMessageId || finalizingMessageIdsRef.current.has(clientMessageId)) return;
    finalizingMessageIdsRef.current.add(clientMessageId);
    const requestCountBeforeSave =
      conversationsRef.current.find((conversation) => conversation.id === message.conversation_id)
        ?.request_message_count ?? 0;

    try {
      const currentMessage =
        getLatestPendingMessage(message.conversation_id, clientMessageId) ?? message;
      const attachments = currentMessage.attachments ?? [];
      if (attachments.some((attachment) => attachment.local_send_state !== "uploaded")) {
        return;
      }

      const attachmentPayload = attachments.map((attachment) => ({
        id: attachment.id,
        sort_order: attachment.sort_order,
        file_name: attachment.file_name,
        file_size: attachment.file_size,
        mime_type: attachment.mime_type,
        storage_path: attachment.storage_path,
        file_kind: attachment.file_kind,
        folder_name: attachment.folder_name ?? null,
        relative_path: attachment.relative_path ?? null,
        ...(attachment.transcript?.trim() ? { transcript: attachment.transcript.trim() } : {}),
      }));
      const voiceAttachment = attachments.find(
        (attachment) =>
          attachment.mime_type.startsWith("audio/") &&
          attachment.duration_seconds !== null &&
          attachment.duration_seconds !== undefined,
      );
      const voiceDurationSeconds = voiceAttachment?.duration_seconds;
      let rpcResponse =
        voiceAttachment && typeof voiceDurationSeconds === "number"
          ? await client.rpc("create_voice_message_with_duration", {
              p_conversation_id: message.conversation_id,
              p_client_message_id: clientMessageId,
              p_body: currentMessage.body,
              p_attachments: attachmentPayload,
              p_reply_to_message_id: currentMessage.reply_to_message_id ?? null,
              p_audio_duration_seconds: voiceDurationSeconds,
              p_is_spoiler: Boolean(currentMessage.is_spoiler && !currentMessage.is_view_once),
              p_is_silent: Boolean(currentMessage.is_silent),
              ...(currentMessage.is_view_once ? { p_is_view_once: true } : {}),
            })
          : await client.rpc("create_message_with_attachments", {
              p_conversation_id: message.conversation_id,
              p_client_message_id: clientMessageId,
              p_body: currentMessage.body,
              p_attachments: attachmentPayload,
              p_reply_to_message_id: currentMessage.reply_to_message_id ?? null,
              p_is_spoiler: Boolean(currentMessage.is_spoiler && !currentMessage.is_view_once),
              p_is_silent: Boolean(currentMessage.is_silent),
              ...(currentMessage.is_view_once ? { p_is_view_once: true } : {}),
              ...(currentMessage.mentions?.length ? { p_mentions: currentMessage.mentions } : {}),
            });
      if (
        rpcResponse.error &&
        (rpcResponse.error.code === "42883" || rpcResponse.error.code === "PGRST202")
      ) {
        rpcResponse =
          voiceAttachment && typeof voiceDurationSeconds === "number"
            ? await client.rpc("create_voice_message_with_duration", {
                p_conversation_id: message.conversation_id,
                p_client_message_id: clientMessageId,
                p_body: currentMessage.body,
                p_attachments: attachmentPayload,
                p_reply_to_message_id: currentMessage.reply_to_message_id ?? null,
                p_audio_duration_seconds: voiceDurationSeconds,
              })
            : await client.rpc("create_message_with_attachments", {
                p_conversation_id: message.conversation_id,
                p_client_message_id: clientMessageId,
                p_body: currentMessage.body,
                p_attachments: attachmentPayload,
                p_reply_to_message_id: currentMessage.reply_to_message_id ?? null,
              });
      }
      if (rpcResponse.error) throw rpcResponse.error;

      const result = rpcResponse.data as {
        message?: ChatMessage;
        attachments?: ChatAttachment[];
      } | null;
      if (!result?.message?.id) {
        throw new Error("Supabase không trả về tin nhắn đã lưu.");
      }

      if (currentMessage.reply_to_message_id && !result.message.reply_to_message_id) {
        const { error: replyError } = await client
          .from("messages")
          .update({ reply_to_message_id: currentMessage.reply_to_message_id })
          .eq("id", result.message.id);
        if (replyError) throw replyError;
      }

      const confirmedAttachments = Array.isArray(result.attachments)
        ? result.attachments
        : (
            await fetchMessageAttachments(
              client,
              message.conversation_id,
              [result.message.id],
            )
          ).get(result.message.id) ?? [];
      const isConfirmedViewOnce = Boolean(result.message.is_view_once ?? currentMessage.is_view_once);
      const confirmedViewOnceKind: ChatMessage["view_once_media_kind"] =
        confirmedAttachments.some((att) => att.file_kind === "video" || att.mime_type.startsWith("video/"))
          ? "video"
          : confirmedAttachments.some((att) => att.file_kind === "image" || att.mime_type.startsWith("image/"))
            ? "image"
            : confirmedAttachments.some((att) => att.mime_type.startsWith("audio/"))
              ? "audio"
              : confirmedAttachments.length > 0
                ? "file"
                : "text";
      const confirmedMessage: ChatMessage = {
        ...result.message,
        reply_to_message_id: currentMessage.reply_to_message_id ?? null,
        is_spoiler: isConfirmedViewOnce ? false : Boolean(result.message.is_spoiler ?? currentMessage.is_spoiler),
        is_silent: Boolean(result.message.is_silent ?? currentMessage.is_silent),
        is_view_once: isConfirmedViewOnce,
        ...(isConfirmedViewOnce
          ? { body: "", attachments: [], view_once_media_kind: confirmedViewOnceKind }
          : { attachments: confirmedAttachments }),
      };
      for (const attachment of attachments) {
        stagedUploadedPathsRef.current.delete(attachment.storage_path);
      }
      draftAttachmentMessageIdsRef.current.delete(message.conversation_id);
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
        const nextRequestFields =
          existing.kind !== "group" && existing.inbox_status === "request"
            ? confirmedMessage.sender_id === existing.request_initiator_id
              ? (existing.request_message_count ?? 0) <= requestCountBeforeSave
                ? { request_message_count: requestCountBeforeSave + 1 }
                : {}
              : { inbox_status: "normal" as const }
            : {};
        return sortConversationsWithPins([
          {
            ...existing,
            ...nextRequestFields,
            lastMessage: getMessagePreview(confirmedMessage),
            lastMessageAt: confirmedMessage.created_at,
            lastMessageSenderId: confirmedMessage.sender_id,
            hasUnreadMessage: false,
          },
          ...current.filter((conversation) => conversation.id !== message.conversation_id),
        ]);
      });
      if (!confirmedMessage.is_silent) {
        void fetch("/api/push/send", {
          method: "POST",
          credentials: "include",
          keepalive: true,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: "message",
            conversationId: confirmedMessage.conversation_id,
            messageId: confirmedMessage.id,
          }),
        }).catch(() => {});
      }

      if (process.env.NODE_ENV === "development") {
        console.info("[chat] attachment message confirmed", {
          clientMessageId,
          attachmentCount: attachmentPayload.length,
          databaseResponseMs: Math.round(readMonotonicTime() - requestStartedAt),
        });
      }
    } catch (error) {
      const latestPending = getLatestPendingMessage(message.conversation_id, clientMessageId);
      if (!latestPending) return;
      savePendingMessage({
        ...latestPending,
        local_send_state: "failed",
        local_error: describeMessageSendError(error),
      });
      if (process.env.NODE_ENV === "development") {
        console.error(
          `[chat] attachment message failed: ${describeSupabaseError(error)}`,
        );
      }
    } finally {
      finalizingMessageIdsRef.current.delete(clientMessageId);
    }
  }

  async function uploadPendingMessageAttachment(
    message: ChatMessage,
    originalAttachment: ChatAttachment,
    client: SupabaseBrowserClient,
    signal: AbortSignal,
  ): Promise<boolean> {
    if (signal.aborted) return false;

    const existingInFlight = inFlightAttachmentUploadsRef.current.get(originalAttachment.storage_path);
    if (existingInFlight) {
      return existingInFlight;
    }

    const runUpload = (async (): Promise<boolean> => {
      const latestBefore = getLatestPendingMessage(message.conversation_id, message.client_message_id);
      const currentAttachment =
        latestBefore?.attachments?.find((attachment) => attachment.id === originalAttachment.id) ??
        originalAttachment;
      if (
        stagedUploadedPathsRef.current.has(currentAttachment.storage_path) ||
        currentAttachment.local_send_state === "uploaded"
      ) {
        updatePendingAttachment(message, currentAttachment.id, {
          local_send_state: "uploaded",
          local_upload_phase: undefined,
          local_upload_progress: 100,
          local_error: undefined,
        });
        return true;
      }

      const stagedUpload = stagedAttachmentUploadsRef.current.get(currentAttachment.storage_path);
      if (stagedUpload) {
        const onAbortStaged = () => {
          stagedUploadControllersRef.current.get(currentAttachment.storage_path)?.abort();
        };
        signal.addEventListener("abort", onAbortStaged, { once: true });
        try {
          await stagedUpload;
        } finally {
          signal.removeEventListener("abort", onAbortStaged);
        }
      }
      if (signal.aborted) return false;

      const latestAfterStaging = getLatestPendingMessage(
        message.conversation_id,
        message.client_message_id,
      );
      const attachmentAfterStaging =
        latestAfterStaging?.attachments?.find((attachment) => attachment.id === currentAttachment.id) ??
        currentAttachment;
      if (
        stagedUploadedPathsRef.current.has(attachmentAfterStaging.storage_path) ||
        attachmentAfterStaging.local_send_state === "uploaded"
      ) {
        updatePendingAttachment(message, attachmentAfterStaging.id, {
          local_send_state: "uploaded",
          local_upload_phase: undefined,
          local_upload_progress: 100,
          local_error: undefined,
        });
        return true;
      }

      try {
        let uploadedStoragePath = attachmentAfterStaging.storage_path;
        await getUploadQueue().enqueue(
          attachmentAfterStaging.storage_path,
          attachmentAfterStaging.file_size,
          async (taskSignal) => {
            uploadedStoragePath = await prepareAndUploadAttachment(
              attachmentAfterStaging,
              client,
              (update) => updatePendingAttachment(message, attachmentAfterStaging.id, update),
              taskSignal,
            );
          },
          signal,
        );

        stagedUploadedPathsRef.current.add(attachmentAfterStaging.storage_path);
        stagedUploadedPathsRef.current.add(uploadedStoragePath);
        updatePendingAttachment(message, attachmentAfterStaging.id, {
          storage_path: uploadedStoragePath,
          local_send_state: "uploaded",
          local_upload_phase: undefined,
          local_upload_progress: 100,
          local_error: undefined,
        });
        return true;
      } catch (error) {
        if (signal.aborted) return false;
        const messageErrorText = describeSupabaseError(error);
        updatePendingAttachment(message, attachmentAfterStaging.id, {
          local_send_state: "failed",
          local_upload_phase: undefined,
          local_error: messageErrorText,
        });
        if (process.env.NODE_ENV === "development") {
          console.error(
            `[chat] attachment upload failed (${attachmentAfterStaging.file_name}): ${messageErrorText}`,
          );
        }
        return false;
      }
    })();

    inFlightAttachmentUploadsRef.current.set(originalAttachment.storage_path, runUpload);
    try {
      return await runUpload;
    } finally {
      if (inFlightAttachmentUploadsRef.current.get(originalAttachment.storage_path) === runUpload) {
        inFlightAttachmentUploadsRef.current.delete(originalAttachment.storage_path);
      }
    }
  }

  async function persistPendingAttachmentMessage(
    message: ChatMessage,
    client: SupabaseBrowserClient,
    requestStartedAt: number,
  ) {
    const messageAbortController = new AbortController();
    if (message.client_message_id) {
      pendingUploadControllersRef.current.set(message.client_message_id, messageAbortController);
    }
    try {
      const attachments = message.attachments ?? [];
      await Promise.all(
        attachments.map((attachment) =>
          uploadPendingMessageAttachment(
            message,
            attachment,
            client,
            messageAbortController.signal,
          ),
        ),
      );
      if (messageAbortController.signal.aborted) return;

      const outcome = evaluatePendingMessageOutcome(
        message.conversation_id,
        message.client_message_id,
      );
      if (outcome === "ready_to_finalize") {
        await finalizePendingAttachmentMessage(message, client, requestStartedAt);
      }
    } finally {
      if (
        message.client_message_id &&
        pendingUploadControllersRef.current.get(message.client_message_id) === messageAbortController
      ) {
        pendingUploadControllersRef.current.delete(message.client_message_id);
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

    const isSessionValid = await verifyChatClientSession(client);
    if (!isSessionValid) {
      savePendingMessage({
        ...message,
        local_send_state: "failed",
        local_error: "Phiên đăng nhập vừa thay đổi. Hãy tải lại cuộc trò chuyện rồi gửi lại tin nhắn.",
      });
      return;
    }

    const requestStartedAt = readMonotonicTime();
    if (message.attachments?.length) {
      await persistPendingAttachmentMessage(message, client, requestStartedAt);
      return;
    }
    const requestCountBeforeSave =
      conversationsRef.current.find((conversation) => conversation.id === message.conversation_id)
        ?.request_message_count ?? 0;

    let savedMessage: ChatMessage | null = null;
    let sendError: { code?: string; message?: string; details?: string | null; hint?: string | null } | null = null;

    try {
      const insertPayload: Record<string, unknown> = {
        conversation_id: message.conversation_id,
        sender_id: currentUserId,
        client_message_id: message.client_message_id,
        body: message.body,
        ...(message.reply_to_message_id ? { reply_to_message_id: message.reply_to_message_id } : {}),
        ...(message.is_spoiler && !message.is_view_once ? { is_spoiler: true } : {}),
        ...(message.is_silent ? { is_silent: true } : {}),
        ...(message.is_view_once ? { is_view_once: true } : {}),
        ...(message.mentions?.length ? { mentions: message.mentions } : {}),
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
        const legacyPayload = {
          conversation_id: message.conversation_id,
          sender_id: currentUserId,
          client_message_id: message.client_message_id,
          body: message.body,
          ...(message.reply_to_message_id ? { reply_to_message_id: message.reply_to_message_id } : {}),
        };
        const retry = await client
          .from("messages")
          .insert(legacyPayload)
          .select("id, conversation_id, sender_id, client_message_id, body, created_at, reply_to_message_id, forwarded_from_message_id, recalled_at")
          .single();
        data = retry.data as typeof data;
        error = retry.error;
      }

      if (error) {
        sendError = error;
      } else if (data) {
        const savedRow = data as unknown as ChatMessage;
        savedMessage = savedRow.is_view_once
          ? { ...savedRow, body: "", attachments: [], view_once_media_kind: "text" }
          : savedRow;
      }

      // A duplicate key means an earlier attempt reached Postgres but its
      // response was lost. Read the existing row and confirm that same send.
      if (!savedMessage && error?.code === "23505") {
        const { data: existingMessage, error: lookupError } = await client
          .from("messages")
          .select(message.reply_to_message_id
            ? "id, conversation_id, sender_id, client_message_id, body, created_at, reply_to_message_id, forwarded_from_message_id, recalled_at"
            : "id, conversation_id, sender_id, client_message_id, body, created_at")
          .eq("conversation_id", message.conversation_id)
          .eq("sender_id", currentUserId)
          .eq("client_message_id", message.client_message_id)
          .maybeSingle();
        if (!lookupError && existingMessage) {
          savedMessage = existingMessage as unknown as ChatMessage;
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
          ? describeMessageSendError(sendError)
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
      const nextRequestFields =
        existing.kind !== "group" && existing.inbox_status === "request"
          ? confirmedMessage.sender_id === existing.request_initiator_id
            ? (existing.request_message_count ?? 0) <= requestCountBeforeSave
              ? { request_message_count: requestCountBeforeSave + 1 }
              : {}
            : { inbox_status: "normal" as const }
          : {};
      return sortConversationsWithPins([
        {
          ...existing,
          ...nextRequestFields,
          lastMessage: getMessagePreview(confirmedMessage),
          lastMessageAt: confirmedMessage.created_at,
          lastMessageSenderId: confirmedMessage.sender_id,
          hasUnreadMessage: false,
        },
        ...current.filter((conversation) => conversation.id !== message.conversation_id),
      ]);
    });
    if (!confirmedMessage.is_silent) {
      void fetch("/api/push/send", {
        method: "POST",
        credentials: "include",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "message",
          conversationId: confirmedMessage.conversation_id,
          messageId: confirmedMessage.id,
        }),
      }).catch(() => {});
    }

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
    if (localSentClientIdsRef.current.size >= 200) {
      const oldestClientId = localSentClientIdsRef.current.keys().next().value;
      if (oldestClientId !== undefined) localSentClientIdsRef.current.delete(oldestClientId);
    }
    localSentClientIdsRef.current.add(clientMessageId);

    const normalizedAttachments = message.attachments?.map((attachment) => {
      if (
        attachment.local_send_state === "uploaded" ||
        stagedUploadedPathsRef.current.has(attachment.storage_path)
      ) {
        return {
          ...attachment,
          local_send_state: "uploaded" as const,
          local_upload_phase: undefined,
          local_upload_progress: 100,
          local_error: undefined,
        };
      }
      if (attachment.local_send_state === "uploading") {
        return attachment;
      }
      return {
        ...attachment,
        local_send_state: "selected" as const,
        local_upload_phase: undefined,
        local_upload_progress: 0,
        local_error: undefined,
      };
    });
    const normalizedMessage: ChatMessage = {
      ...message,
      ...(normalizedAttachments ? { attachments: normalizedAttachments } : {}),
      local_send_state: "sending",
      local_error: undefined,
    };

    savePendingMessage(normalizedMessage);
    setPendingSendCount((count) => count + 1);

    const handleQueueFailure = () => {
      const latestPending = (pendingMessagesRef.current.get(message.conversation_id) ?? []).find(
        (pendingMessage) => pendingMessage.client_message_id === clientMessageId,
      );
      if (latestPending) {
        savePendingMessage({
          ...latestPending,
          local_send_state: "failed",
          local_error: "Không gửi được tin nhắn.",
        });
      }
    };

    let nextTask: Promise<void>;
    if (normalizedMessage.attachments?.length) {
      // Attachment messages share the parallel upload queue and isolate per-file failures.
      nextTask = persistPendingMessage(normalizedMessage).catch(() => handleQueueFailure());
    } else {
      const queueKey = message.conversation_id;
      const previousTask = sendQueuesRef.current.get(queueKey) ?? Promise.resolve();
      nextTask = previousTask
        .catch(() => undefined)
        .then(() => persistPendingMessage(normalizedMessage))
        .catch(() => handleQueueFailure());
      sendQueuesRef.current.set(queueKey, nextTask);
    }

    void nextTask.then(() => {
      queuedSendIdsRef.current.delete(clientMessageId);
      setPendingSendCount((count) => Math.max(0, count - 1));
      if (
        !normalizedMessage.attachments?.length &&
        sendQueuesRef.current.get(message.conversation_id) === nextTask
      ) {
        sendQueuesRef.current.delete(message.conversation_id);
      }
    });
  }

  async function retryAttachmentUpload(message: ChatMessage, attachmentId: string) {
    const clientMessageId = message.client_message_id;
    if (!clientMessageId || !currentUserId) return;
    const latestPending = getLatestPendingMessage(message.conversation_id, clientMessageId);
    if (!latestPending) return;
    const targetAttachment = latestPending.attachments?.find(
      (candidate) => candidate.id === attachmentId,
    );
    if (!targetAttachment) return;
    if (inFlightAttachmentUploadsRef.current.has(targetAttachment.storage_path)) return;

    const client = createClient();
    if (!client) {
      updatePendingAttachment(latestPending, attachmentId, {
        local_send_state: "failed",
        local_error: SUPABASE_CONFIG_ERROR,
      });
      return;
    }

    const isSessionValid = await verifyChatClientSession(client);
    if (!isSessionValid) {
      savePendingMessage({
        ...latestPending,
        local_send_state: "failed",
        local_error: "Phiên đăng nhập vừa thay đổi. Hãy tải lại cuộc trò chuyện rồi gửi lại tin nhắn.",
      });
      return;
    }

    setPendingSendCount((count) => count + 1);
    const retryController =
      pendingUploadControllersRef.current.get(clientMessageId) ?? new AbortController();
    pendingUploadControllersRef.current.set(clientMessageId, retryController);

    try {
      const startedAt = readMonotonicTime();
      const refreshedPending: ChatMessage = {
        ...latestPending,
        attachments: (latestPending.attachments ?? []).map((attachment) =>
          attachment.id === attachmentId && attachment.local_send_state !== "uploaded"
            ? {
                ...attachment,
                local_send_state: "selected",
                local_upload_phase: undefined,
                local_upload_progress: 0,
                local_error: undefined,
              }
            : attachment,
        ),
        local_send_state: "sending",
        local_error: undefined,
      };
      savePendingMessage(refreshedPending);

      const attachmentToUpload =
        refreshedPending.attachments?.find((attachment) => attachment.id === attachmentId) ??
        targetAttachment;
      await uploadPendingMessageAttachment(
        refreshedPending,
        attachmentToUpload,
        client,
        retryController.signal,
      );
      if (retryController.signal.aborted) return;

      const outcome = evaluatePendingMessageOutcome(message.conversation_id, clientMessageId);
      if (outcome === "ready_to_finalize") {
        await finalizePendingAttachmentMessage(refreshedPending, client, startedAt);
      }
    } finally {
      setPendingSendCount((count) => Math.max(0, count - 1));
      if (pendingUploadControllersRef.current.get(clientMessageId) === retryController) {
        const remaining = getLatestPendingMessage(message.conversation_id, clientMessageId);
        const stillWorking = (remaining?.attachments ?? []).some((att) =>
          inFlightAttachmentUploadsRef.current.has(att.storage_path),
        );
        if (!stillWorking) {
          pendingUploadControllersRef.current.delete(clientMessageId);
        }
      }
    }
  }


  async function saveReactionToMessage(message: ChatMessage, emoji: string, toggleExisting: boolean) {
    if (!currentUserId || message.local_send_state || message.recalled_at) return;
    if (message.conversation_id === activeId && activeBlockStatus !== "none") {
      setActionError("Không thể thả cảm xúc khi cuộc trò chuyện đang bị chặn.");
      return;
    }
    const client = createClient();
    if (!client) return;
    const previousOwnReactions = getMessageReactions(message.id).filter((reaction) =>
      reaction.message_id === message.id && reaction.user_id === currentUserId,
    );
    const existing = previousOwnReactions.filter((reaction) => reaction.reaction_emoji === emoji);
    const shouldRemove = toggleExisting && existing.length > 0;
    const emojiCount = getMessageReactions(message.id).filter(
      (reaction) => reaction.reaction_emoji === emoji,
    ).length;
    if (!shouldRemove && existing.length === 0 && emojiCount >= 999) return;
    const pendingId = shouldRemove ? null : `pending:${crypto.randomUUID()}`;
    beginReactionWrite(message.id, message.conversation_id);
    updateMessageReactions(message.id, message.conversation_id, (current) => [
      ...current.filter((reaction) => reaction.user_id !== currentUserId),
      ...(pendingId ? [{
        id: pendingId,
        conversation_id: message.conversation_id,
        message_id: message.id,
        user_id: currentUserId,
        reaction_emoji: emoji,
      }] : []),
    ]);
    setActionError(null);
    const operationKey = `${message.id}:${currentUserId}`;
    const previousOperation = reactionToggleQueuesRef.current.get(operationKey) ?? Promise.resolve();
    const operation = previousOperation.catch(() => undefined).then(async () => {
      if (shouldRemove) {
        await removeMessageReactions(client, message.conversation_id, message.id, emoji);
      } else {
        await addMessageReaction(client, message.conversation_id, message.id, emoji);
      }
    });
    reactionToggleQueuesRef.current.set(operationKey, operation);
    try {
      await operation;
    } catch (error) {
      updateMessageReactions(message.id, message.conversation_id, (current) => {
        const withoutOptimistic = current.filter((reaction) =>
          reaction.user_id !== currentUserId || (pendingId !== null && reaction.id !== pendingId),
        );
        const existingIds = new Set(withoutOptimistic.map((reaction) => reaction.id));
        return [
          ...withoutOptimistic,
          ...previousOwnReactions.filter((reaction) => !existingIds.has(reaction.id)),
        ];
      });
      setActionError(describeSupabaseError(error));
    } finally {
      if (reactionToggleQueuesRef.current.get(operationKey) === operation) {
        reactionToggleQueuesRef.current.delete(operationKey);
      }
      await finishReactionWrite(message.id, message.conversation_id);
    }
  }

  async function reactToMessage(message: ChatMessage, emoji: string) {
    await saveReactionToMessage(message, emoji, true);
  }

  async function addReactionToMessage(message: ChatMessage, emoji: string) {
    await saveReactionToMessage(message, emoji, false);
  }

  async function updateQuickReactionEmojis(emojis: string[]) {
    if (!currentUserId) return;
    const client = createClient();
    if (!client) {
      setQuickReactionPreferencesError(SUPABASE_CONFIG_ERROR);
      return;
    }

    const version = quickReactionSaveVersionRef.current + 1;
    quickReactionSaveVersionRef.current = version;
    setQuickReactionEmojis(emojis);
    setQuickReactionPreferencesError(null);
    setIsSavingQuickReactions(true);

    const saveOperation = quickReactionSaveQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        const saved = await persistQuickReactions(client, currentUserId, emojis);
        committedQuickReactionsRef.current = saved;
        if (quickReactionSaveVersionRef.current === version) setQuickReactionEmojis(saved);
      });
    quickReactionSaveQueueRef.current = saveOperation.then(() => undefined, () => undefined);

    try {
      await saveOperation;
    } catch (error) {
      if (quickReactionSaveVersionRef.current === version) {
        setQuickReactionEmojis(committedQuickReactionsRef.current);
        setQuickReactionPreferencesError(describeSupabaseError(error));
      }
    } finally {
      if (quickReactionSaveVersionRef.current === version) setIsSavingQuickReactions(false);
    }
  }

  function resetQuickReactionEmojis() {
    void updateQuickReactionEmojis([...QUICK_REACTION_DEFAULTS]);
  }

  async function togglePin(
    message: Pick<ChatMessage, "id" | "conversation_id" | "local_send_state" | "recalled_at">,
  ) {
    if (!currentUserId || message.local_send_state || message.recalled_at) return;
    if (message.conversation_id === activeIdRef.current && activeBlockStatus !== "none") {
      setActionError("Không thể ghim tin nhắn khi hai tài khoản đang chặn nhau.");
      return;
    }
    const client = createClient();
    if (!client) return;
    const existingPin =
      conversationPinsRef.current.find((pin) => pin.message_id === message.id) ?? null;
    const isPinned = Boolean(existingPin);
    setConversationPins((current) =>
      isPinned
        ? current.filter((pin) => pin.message_id !== message.id)
        : [{
            conversation_id: message.conversation_id,
            message_id: message.id,
            pinned_by: currentUserId,
            created_at: new Date().toISOString(),
          }, ...current],
    );
    setActionError(null);
    try {
      await toggleConversationPin(client, message.conversation_id, message.id, currentUserId, isPinned);
      await reloadInteractions(message.conversation_id);
    } catch (error) {
      setConversationPins((current) => {
        if (isPinned) {
          if (!existingPin || current.some((pin) => pin.message_id === message.id)) return current;
          return [existingPin, ...current];
        }
        return current.filter((pin) => pin.message_id !== message.id);
      });
      setActionError(describeSupabaseError(error));
    }
  }

  async function recallOwnMessage(message: ChatMessage) {
    if (message.sender_id !== currentUserId || message.local_send_state) return;
    const client = createClient();
    if (!client) return;
    const recalledAt = new Date().toISOString();
    const currentLoaded = loadedMessagesRef.current ?? [];
    const wasLatest =
      currentLoaded.length > 0 && currentLoaded[currentLoaded.length - 1]?.id === message.id;
    setMessages((current) => current.map((item) => item.id === message.id ? { ...item, recalled_at: recalledAt } : item));
    loadedMessagesRef.current = currentLoaded.map((item) => item.id === message.id ? { ...item, recalled_at: recalledAt } : item);
    try {
      await persistRecallMessage(client, message.conversation_id, message.id);
      setConversationPins((current) => current.filter((pin) => pin.message_id !== message.id));
      if (wasLatest) {
        setConversations((current) =>
          current.map((conversation) =>
            conversation.id === message.conversation_id
              ? { ...conversation, lastMessage: "Tin nhắn đã thu hồi" }
              : conversation,
          ),
        );
      }
    } catch (error) {
      setMessages((current) => current.map((item) => item.id === message.id ? { ...item, recalled_at: null } : item));
      loadedMessagesRef.current = (loadedMessagesRef.current ?? []).map((item) => item.id === message.id ? { ...item, recalled_at: null } : item);
      setActionError(describeSupabaseError(error));
    }
  }

  async function deleteMessageForMe(message: ChatMessage) {
    if (!currentUserId || message.local_send_state) return;
    const client = createClient();
    if (!client) return;
    try {
      await hideMessageForUser(client, message.conversation_id, message.id, currentUserId);
      const currentLoaded = loadedMessagesRef.current ?? [];
      const wasLatest =
        currentLoaded.length > 0 && currentLoaded[currentLoaded.length - 1]?.id === message.id;
      const remaining = currentLoaded.filter((item) => item.id !== message.id);
      loadedMessagesRef.current = remaining;
      setMessages((current) => current.filter((item) => item.id !== message.id));
      setConversationPins((current) => current.filter((pin) => pin.message_id !== message.id));
      if (wasLatest) {
        const newLatest = remaining[remaining.length - 1];
        setConversations((current) =>
          current.map((conversation) =>
            conversation.id === message.conversation_id
              ? {
                  ...conversation,
                  lastMessage: newLatest ? getMessagePreview(newLatest) : "Nhấn để chat",
                  lastMessageAt: newLatest?.created_at ?? conversation.lastMessageAt,
                  lastMessageSenderId: newLatest?.sender_id ?? null,
                }
              : conversation,
          ),
        );
      }
    } catch (error) {
      setActionError(describeSupabaseError(error));
    }
  }

  async function recallAttachment(message: ChatMessage, attachment: ChatAttachment) {
    if (message.sender_id !== currentUserId || message.local_send_state || attachment.recalled_at) return;
    if ((message.attachments ?? []).length <= 1 && !message.body.trim()) {
      await recallOwnMessage(message);
      return;
    }
    const client = createClient();
    if (!client) return;
    const recalledAt = new Date().toISOString();
    const updateAttachments = (items: ChatMessage[]) =>
      items.map((item) =>
        item.id === message.id
          ? {
              ...item,
              attachments: (item.attachments ?? []).map((att) =>
                att.id === attachment.id ? { ...att, recalled_at: recalledAt } : att,
              ),
            }
          : item,
      );
    setMessages(updateAttachments);
    loadedMessagesRef.current = updateAttachments(loadedMessagesRef.current ?? []);
    try {
      await persistRecallAttachment(client, message.conversation_id, attachment.id);
    } catch (error) {
      const revertAttachments = (items: ChatMessage[]) =>
        items.map((item) =>
          item.id === message.id
            ? {
                ...item,
                attachments: (item.attachments ?? []).map((att) =>
                  att.id === attachment.id ? { ...att, recalled_at: attachment.recalled_at ?? null } : att,
                ),
              }
            : item,
        );
      setMessages(revertAttachments);
      loadedMessagesRef.current = revertAttachments(loadedMessagesRef.current ?? []);
      setActionError(describeSupabaseError(error));
    }
  }

  async function hideAttachmentForMe(message: ChatMessage, attachment: ChatAttachment) {
    if (!currentUserId || message.local_send_state) return;
    if ((message.attachments ?? []).length <= 1 && !message.body.trim()) {
      await deleteMessageForMe(message);
      return;
    }
    const client = createClient();
    if (!client) return;
    try {
      await hideAttachmentForUser(client, message.conversation_id, attachment.id, currentUserId);
      const stripAttachment = (items: ChatMessage[]) =>
        items.flatMap((item) => {
          if (item.id !== message.id) return [item];
          const nextAttachments = (item.attachments ?? []).filter((att) => att.id !== attachment.id);
          if (nextAttachments.length === 0 && !item.body.trim() && !item.recalled_at) return [];
          return [{ ...item, attachments: nextAttachments }];
        });
      setMessages(stripAttachment);
      loadedMessagesRef.current = stripAttachment(loadedMessagesRef.current ?? []);
    } catch (error) {
      setActionError(describeSupabaseError(error));
    }
  }

  const navigateToMessage = useCallback(async (messageId: string) => {
    shouldScrollToLatestRef.current = false;
    const scrollTargetBehavior = (): ScrollBehavior =>
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";

    const scrollMessageIntoView = () => {
      const element = document.getElementById(`message-${messageId}`);
      if (!element) return false;
      element.scrollIntoView({ behavior: scrollTargetBehavior(), block: "center" });
      return true;
    };

    const conversationId = activeIdRef.current ?? activeId;
    const navSeq = ++navigateSequenceRef.current;
    if (!scrollMessageIntoView() && conversationId) {
      const client = createClient();
      if (client) {
        try {
          const { data, error } = await client.from("messages")
            .select("id, conversation_id, sender_id, client_message_id, body, created_at, reply_to_message_id, forwarded_from_message_id, recalled_at")
            .eq("id", messageId).eq("conversation_id", conversationId).maybeSingle();
          if (error || !data) return;
          if (navigateSequenceRef.current !== navSeq || (activeIdRef.current ?? activeId) !== conversationId) return;
          const activeClearedAt =
            conversationsRef.current.find((conversation) => conversation.id === conversationId)?.clearedAt ?? null;
          if (!isMessageAfterClearTime(data as ChatMessage, activeClearedAt)) return;
          const [messageWithAttachments] = await attachMessageFiles(client, conversationId, [data as ChatMessage], currentUserId);
          if (navigateSequenceRef.current !== navSeq || (activeIdRef.current ?? activeId) !== conversationId) return;
          if (!messageWithAttachments) return;
          loadedMessagesRef.current = mergeConversationMessages(loadedMessagesRef.current ?? [], [messageWithAttachments], conversationId);
          setMessages((current) => mergeConversationMessages(current, [messageWithAttachments], conversationId));
          window.requestAnimationFrame(() => {
            if (!scrollMessageIntoView()) {
              window.setTimeout(scrollMessageIntoView, 80);
            }
          });
        } catch {
          return;
        }
      }
    }

    setHighlightedMessageId(messageId);
    if (highlightTimeoutRef.current !== null) {
      window.clearTimeout(highlightTimeoutRef.current);
    }
    highlightTimeoutRef.current = window.setTimeout(() => {
      setHighlightedMessageId((current) => (current === messageId ? null : current));
      highlightTimeoutRef.current = null;
    }, 2200);
  }, [activeId, currentUserId]);

  async function forwardSingleMessage(message: ChatMessage, conversationIds: string[]) {
    if (!currentUserId || !message.id || message.local_send_state || message.recalled_at) {
      throw new Error("Tin nhắn không thể chuyển tiếp.");
    }
    const client = createClient();
    if (!client) throw new Error(SUPABASE_CONFIG_ERROR);
    const { data: currentSource, error: sourceError } = await client
      .from("messages")
      .select("id, recalled_at")
      .eq("id", message.id)
      .maybeSingle();
    if (sourceError) throw sourceError;
    if (!currentSource || currentSource.recalled_at) throw new Error("Tin nhắn đã bị thu hồi và không thể chuyển tiếp.");

    const sourceAttachments = (message.attachments ?? []).filter((attachment) => !attachment.recalled_at);
    if (!message.body.trim() && sourceAttachments.length === 0) {
      throw new Error("Tệp đã bị thu hồi và không thể chuyển tiếp.");
    }
    const attachmentKey = sourceAttachments.map((attachment) => attachment.id).join(",");
    const operationKeys: string[] = [];
    for (const targetConversationId of conversationIds) {
      if (targetConversationId === message.conversation_id) continue;
      const operationKey = `${message.id}:${attachmentKey}:${targetConversationId}`;
      operationKeys.push(operationKey);
      let operation = forwardOperationsRef.current.get(operationKey);
      if (!operation) {
        operation = { clientMessageId: crypto.randomUUID(), attachmentIds: [] };
        forwardOperationsRef.current.set(operationKey, operation);
      }
      const copiedAttachments: ChatAttachment[] = [];
      for (let index = 0; index < sourceAttachments.length; index += 1) {
        const sourceAttachment = sourceAttachments[index];
        const id = operation.attachmentIds[index] ?? crypto.randomUUID();
        operation.attachmentIds[index] = id;
        if (isCloudinaryVideoUrl(sourceAttachment.storage_path)) {
          const baseCloudinaryUrl = sourceAttachment.storage_path.split("#")[0];
          copiedAttachments.push({
            ...sourceAttachment,
            id,
            conversation_id: targetConversationId,
            message_id: null,
            sender_id: currentUserId,
            sort_order: index,
            storage_path: `${baseCloudinaryUrl}#att=${id}`,
            local_file: undefined,
            local_send_state: undefined,
          });
          continue;
        }
        const storagePath = `${targetConversationId}/${currentUserId}/${operation.clientMessageId}/${id}`;
        const destination = client.storage.from(CHAT_ATTACHMENT_BUCKET);
        const alreadyUploaded = await destination.info(storagePath);
        if (alreadyUploaded.error || !alreadyUploaded.data) {
          let fileData: Blob | null = sourceAttachment.local_file ?? null;
          if (!fileData) {
            const source = await client.storage.from(CHAT_ATTACHMENT_BUCKET).download(sourceAttachment.storage_path);
            if (source.data) {
              fileData = source.data;
            } else if (source.error) {
              throw source.error;
            }
          }
          if (!fileData) throw new Error(`Không tải được ${sourceAttachment.file_name}`);
          const uploaded = await destination.upload(storagePath, fileData, {
            cacheControl: "3600", contentType: sourceAttachment.mime_type, upsert: true,
          });
          if (uploaded.error && !uploaded.error.message.includes("already exists")) {
            const confirmedUpload = await destination.info(storagePath);
            if (confirmedUpload.error || !confirmedUpload.data) throw uploaded.error;
          }
        }
        copiedAttachments.push({
          ...sourceAttachment, id, conversation_id: targetConversationId, message_id: null,
          sender_id: currentUserId, sort_order: index, storage_path: storagePath,
          local_file: undefined, local_send_state: undefined,
        });
      }

      let savedMessage: ChatMessage | null = null;
      const inserted = await client
        .from("messages")
        .insert({
          conversation_id: targetConversationId,
          sender_id: currentUserId,
          client_message_id: operation.clientMessageId,
          body: message.body,
          forwarded_from_message_id: message.id,
          reply_to_message_id: null,
        })
        .select("id, conversation_id, sender_id, client_message_id, body, created_at, reply_to_message_id, forwarded_from_message_id, recalled_at")
        .single();
      if (!inserted.error && inserted.data) savedMessage = inserted.data as ChatMessage;
      else if (inserted.error?.code === "23505") {
        const existing = await client
          .from("messages")
          .select("id, conversation_id, sender_id, client_message_id, body, created_at, reply_to_message_id, forwarded_from_message_id, recalled_at")
          .eq("conversation_id", targetConversationId)
          .eq("sender_id", currentUserId)
          .eq("client_message_id", operation.clientMessageId)
          .maybeSingle();
        if (existing.error) throw existing.error;
        savedMessage = existing.data as ChatMessage | null;
      } else if (inserted.error) throw inserted.error;
      if (!savedMessage) throw new Error("Supabase did not confirm the forwarded message.");

      if (copiedAttachments.length > 0) {
        const existing = await client.from("message_attachments").select("id")
          .eq("conversation_id", targetConversationId).eq("message_id", savedMessage.id);
        if (existing.error) throw existing.error;
        const existingIds = new Set((existing.data ?? []).map((row) => row.id as string));
        const missing = copiedAttachments.filter((attachment) => !existingIds.has(attachment.id));
        if (missing.length > 0) {
          const { error } = await client.from("message_attachments").insert(
            missing.map((attachment) => ({
              id: attachment.id, conversation_id: targetConversationId, message_id: savedMessage!.id,
              sender_id: currentUserId, sort_order: attachment.sort_order, file_name: attachment.file_name,
              file_size: attachment.file_size, mime_type: attachment.mime_type,
              storage_path: attachment.storage_path, file_kind: attachment.file_kind,
              duration_seconds: attachment.duration_seconds ?? null,
              folder_name: attachment.folder_name ?? null, relative_path: attachment.relative_path ?? null,
            })),
          );
          if (error) throw error;
        }
      }
    }
    for (const operationKey of operationKeys) forwardOperationsRef.current.delete(operationKey);
  }

  async function forwardMessageToConversations(messagesToForward: ChatMessage[], conversationIds: string[]) {
    for (const message of messagesToForward) {
      await forwardSingleMessage(message, conversationIds);
    }
    setForwardTarget(null);
  }

  function selectMessageForForward(message: ChatMessage) {
    setSelectedForwardMessages((current) => current.some((item) => item.id === message.id)
      ? current.filter((item) => item.id !== message.id)
      : [...current, message]);
    setActiveMessageActionsId(null);
  }

  function clearSelectedMessages() {
    setSelectedForwardMessages([]);
  }

  function startForwardSelectedMessages() {
    if (selectedForwardMessages.length === 0) return;
    setForwardTarget(selectedForwardMessages);
    setSelectedForwardMessages([]);
  }

  function announceCopyStatus(status: string) {
    if (copyFeedbackTimeoutRef.current !== null) {
      window.clearTimeout(copyFeedbackTimeoutRef.current);
    }
    setCopyStatus(status);
    copyFeedbackTimeoutRef.current = window.setTimeout(() => {
      setCopyStatus(null);
      copyFeedbackTimeoutRef.current = null;
    }, 2200);
  }

  async function copySelectedMessages() {
    const text = selectedForwardMessages
      .map((message) => message.body.trim())
      .filter(Boolean)
      .join("\n");
    try {
      await navigator.clipboard.writeText(text);
      announceCopyStatus("Đã sao chép tin nhắn");
    } catch {
      announceCopyStatus("Không sao chép được tin nhắn");
    }
  }

  async function saveMessageAttachments(message: ChatMessage) {
    setActionError(null);
    announceCopyStatus("Đang lưu tệp về máy…");
    try {
      await saveChatAttachments(message.attachments ?? []);
      announceCopyStatus("Đã lưu tệp về máy");
    } catch (error) {
      setActionError(describeSupabaseError(error));
      announceCopyStatus("Không lưu được tệp");
    }
    setActiveMessageActionsId(null);
  }

  async function saveSelectedFolders() {
    setActionError(null);
    announceCopyStatus("Đang lưu thư mục về máy…");
    try {
      for (const message of selectedForwardMessages) {
        await saveChatAttachments(
          (message.attachments ?? []).filter((attachment) => Boolean(attachment.folder_name)),
        );
      }
      announceCopyStatus("Đã lưu thư mục về máy");
      clearSelectedMessages();
    } catch (error) {
      setActionError(describeSupabaseError(error));
      announceCopyStatus("Không lưu được thư mục");
    }
  }

  async function recallSelectedMessages() {
    if (
      selectedForwardMessages.length === 0 ||
      selectedForwardMessages.some((message) => message.sender_id !== currentUserId)
    ) return;
    if (!window.confirm(`Thu hồi ${selectedForwardMessages.length} tin nhắn đã chọn?`)) return;
    await Promise.all(selectedForwardMessages.map((message) => recallOwnMessage(message)));
    clearSelectedMessages();
  }

  async function deleteSelectedMessages() {
    await Promise.all(selectedForwardMessages.map((message) => deleteMessageForMe(message)));
    clearSelectedMessages();
  }

  useEffect(() => {
    if (!activeId) return;
    const timeoutId = window.setTimeout(() => void reloadInteractions(activeId), 0);
    return () => window.clearTimeout(timeoutId);
  }, [activeId, reloadInteractions]);

  async function copyMessage(message: ChatMessage) {
    if (copyFeedbackTimeoutRef.current !== null) {
      window.clearTimeout(copyFeedbackTimeoutRef.current);
    }

    try {
      if (message.body) {
        await navigator.clipboard.writeText(message.body);
      } else {
        const image = message.attachments?.find((attachment) => attachment.file_kind === "image");
        const client = createClient();
        if (!image || !client || !navigator.clipboard.write || typeof ClipboardItem === "undefined") {
          throw new Error("Trình duyệt không hỗ trợ sao chép ảnh.");
        }
        const { data, error } = await client.storage.from(CHAT_ATTACHMENT_BUCKET).download(image.storage_path);
        if (error || !data) throw error ?? new Error("Không tải được ảnh.");
        await navigator.clipboard.write([new ClipboardItem({ [data.type]: data })]);
      }
      setCopyStatus("Đã sao chép tin nhắn");
    } catch {
      setCopyStatus("Không sao chép được tin nhắn");
    }

    setActiveMessageActionsId(null);
    copyFeedbackTimeoutRef.current = window.setTimeout(() => {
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
      const errMsg = error?.message ?? "";
      setConversationError(
        errMsg.includes("blocked")
          ? "Không thể nhắn tin khi hai tài khoản đang chặn nhau."
          : error?.code === "42501"
            ? "Người này chỉ nhận tin nhắn từ bạn bè."
            : "Chưa tạo được đoạn chat. Kiểm tra RPC get_or_create_direct_conversation và migration mới nhất trên Supabase.",
      );
      setOpeningUserId(null);
      return;
    }

    const existingConv = conversationsRef.current.find((item) => item.id === data);
    const [convStatusResult, memberStateResult] = await Promise.all([
      client
        .from("conversations")
        .select("inbox_status, request_initiator_id, request_message_count")
        .eq("id", data)
        .maybeSingle(),
      client
        .from("conversation_members")
        .select("cleared_at, muted_until, archived_at")
        .eq("conversation_id", data)
        .eq("user_id", currentUserId)
        .maybeSingle(),
    ]);

    const rel = getFriendRelationship(friendships, currentUserId, profile.id);
    const defaultInboxStatus = rel.state === "friends" ? ("normal" as const) : ("request" as const);
    const rowStatus = convStatusResult.data as
      | {
          inbox_status?: string | null;
          request_initiator_id?: string | null;
          request_message_count?: number | null;
        }
      | null;
    const memberRow = memberStateResult.data as
      | {
          cleared_at?: string | null;
          muted_until?: string | null;
          archived_at?: string | null;
        }
      | null;
    const resolvedClearedAt =
      memberRow && "cleared_at" in memberRow
        ? (memberRow.cleared_at ?? null)
        : (existingConv?.clearedAt ?? null);
    const resolvedMutedUntil =
      memberRow && "muted_until" in memberRow
        ? (memberRow.muted_until ?? null)
        : (existingConv?.mutedUntil ?? null);
    const resolvedArchivedAt =
      memberRow && "archived_at" in memberRow
        ? (memberRow.archived_at ?? null)
        : (existingConv?.archivedAt ?? null);

    const conversation: Conversation = existingConv
      ? {
          ...existingConv,
          clearedAt: resolvedClearedAt,
          mutedUntil: resolvedMutedUntil,
          archivedAt: resolvedArchivedAt,
          inbox_status:
            rowStatus?.inbox_status === "normal"
              ? "normal"
              : rowStatus?.inbox_status === "request"
                ? "request"
                : existingConv.inbox_status ?? defaultInboxStatus,
          request_initiator_id:
            rowStatus?.request_initiator_id !== undefined
              ? rowStatus.request_initiator_id
              : existingConv.request_initiator_id ?? null,
          request_message_count:
            typeof rowStatus?.request_message_count === "number"
              ? rowStatus.request_message_count
              : existingConv.request_message_count ?? 0,
        }
      : {
          id: data,
          kind: "direct",
          clearedAt: resolvedClearedAt,
          mutedUntil: resolvedMutedUntil,
          archivedAt: resolvedArchivedAt,
          inbox_status:
            rowStatus?.inbox_status === "normal"
              ? "normal"
              : rowStatus?.inbox_status === "request"
                ? "request"
                : defaultInboxStatus,
          request_initiator_id:
            rowStatus?.request_initiator_id !== undefined
              ? rowStatus.request_initiator_id
              : defaultInboxStatus === "request"
                ? currentUserId
                : null,
          request_message_count:
            typeof rowStatus?.request_message_count === "number"
              ? rowStatus.request_message_count
              : 0,
          participant: profile,
          lastMessage: "Nhấn để chat",
          lastMessageAt: null,
          lastMessageSenderId: null,
          hasUnreadMessage: false,
          unreadMessageCount: 0,
        };

    removedConversationIdsRef.current.delete(data);
    optimisticallyOpenedConversationIdsRef.current.add(data);

    setConversations((current) => sortConversationsWithPins([
      conversation,
      ...current.filter((item) => item.id !== data),
    ]));
    if (activeId !== data) {
      shouldScrollToLatestRef.current = true;
      setActiveMessageActionsId(null);
      setReplyTargetState(replyTargetsByConversation[data] ?? null);
      setSelectedForwardMessages([]);
      setShowJumpToLatest(false);
      activeIdRef.current = data;
      loadedMessagesRef.current = null;
      needsPostLoadSyncRef.current = false;
      setHasOlderMessages(false);
      setOlderMessagesError(null);
      setIsLoadingOlderMessages(false);
      loadingOlderRef.current = false;
      pendingPrependScrollRestoreRef.current = null;
      setMessages(pendingMessagesRef.current.get(data) ?? []);
      setDeliveredMessageIds(new Set());
      setMemberReadAtByUserId({});
      setMessageError(null);
      setIsMessageLoadError(false);
      setIsLoadingMessages(true);
      setDraftState(draftsByConversationRef.current[data] ?? "");
      setActiveId(data);
    }
    setSearch("");
    setSearchResults([]);
    setIsThreadOpen(true);
    setOpeningUserId(null);
  }

  function updateAttachmentUploadState(
    conversationId: string,
    attachment: ChatAttachment,
    update: Partial<ChatAttachment>,
  ) {
    setSelectedAttachmentsByConversation((current) => {
      const selected = current[conversationId] ?? [];
      if (!selected.some((item) => item.id === attachment.id)) return current;
      return {
        ...current,
        [conversationId]: selected.map((item) =>
          item.id === attachment.id ? { ...item, ...update } : item,
        ),
      };
    });

    const stagedMessageId = attachment.storage_path.split("/")[2];
    const pendingMessage = (pendingMessagesRef.current.get(conversationId) ?? []).find(
      (item) => item.client_message_id === stagedMessageId,
    );
    if (pendingMessage) {
      updatePendingAttachment(pendingMessage, attachment.id, update);
    }
  }

  function startStagedAttachmentUpload(conversationId: string, attachment: ChatAttachment) {
    const existingUpload = stagedAttachmentUploadsRef.current.get(attachment.storage_path);
    if (existingUpload) return existingUpload;
    if (stagedUploadedPathsRef.current.has(attachment.storage_path)) {
      updateAttachmentUploadState(conversationId, attachment, {
        local_send_state: "uploaded",
        local_upload_phase: undefined,
        local_upload_progress: 100,
        local_error: undefined,
      });
      return Promise.resolve();
    }

    const client = createClient();
    if (!client) {
      updateAttachmentUploadState(conversationId, attachment, {
        local_send_state: "failed",
        local_error: SUPABASE_CONFIG_ERROR,
      });
      return Promise.resolve();
    }

    const controller = new AbortController();
    stagedUploadControllersRef.current.set(attachment.storage_path, controller);
    updateAttachmentUploadState(conversationId, attachment, {
      local_send_state: "selected",
      local_upload_phase: undefined,
      local_upload_progress: 0,
      local_error: undefined,
    });
    const uploadTask = (async () => {
      try {
        let uploadedStoragePath = attachment.storage_path;
        await getUploadQueue().enqueue(
          attachment.storage_path,
          attachment.file_size,
          async (taskSignal) => {
            uploadedStoragePath = await prepareAndUploadAttachment(
              attachment,
              client,
              (update) => updateAttachmentUploadState(conversationId, attachment, update),
              taskSignal,
            );
          },
          controller.signal,
        );

        stagedUploadedPathsRef.current.add(attachment.storage_path);
        stagedUploadedPathsRef.current.add(uploadedStoragePath);
        updateAttachmentUploadState(conversationId, attachment, {
          storage_path: uploadedStoragePath,
          local_send_state: "uploaded",
          local_upload_phase: undefined,
          local_upload_progress: 100,
          local_error: undefined,
        });
      } catch (error) {
        if (controller.signal.aborted) return;
        updateAttachmentUploadState(conversationId, attachment, {
          local_send_state: "failed",
          local_upload_phase: undefined,
          local_error: describeSupabaseError(error),
        });
        if (process.env.NODE_ENV === "development") {
          console.error(`[chat] staged attachment upload failed: ${describeSupabaseError(error)}`);
        }
      }
    })();

    stagedAttachmentUploadsRef.current.set(attachment.storage_path, uploadTask);
    void uploadTask.finally(() => {
      if (stagedAttachmentUploadsRef.current.get(attachment.storage_path) === uploadTask) {
        stagedAttachmentUploadsRef.current.delete(attachment.storage_path);
      }
      if (stagedUploadControllersRef.current.get(attachment.storage_path) === controller) {
        stagedUploadControllersRef.current.delete(attachment.storage_path);
      }
    });
    return uploadTask;
  }

  function retryStagedAttachment(attachmentId: string) {
    if (!activeId) return;
    const attachment = selectedAttachments.find((candidate) => candidate.id === attachmentId);
    if (!attachment) return;
    if (
      stagedUploadedPathsRef.current.has(attachment.storage_path) ||
      attachment.local_send_state === "uploaded"
    ) {
      updateAttachmentUploadState(activeId, attachment, {
        local_send_state: "uploaded",
        local_upload_phase: undefined,
        local_upload_progress: 100,
        local_error: undefined,
      });
      return;
    }
    if (stagedAttachmentUploadsRef.current.has(attachment.storage_path)) return;
    void startStagedAttachmentUpload(activeId, attachment);
  }

  function removeStagedAttachment(attachment: ChatAttachment) {
    const path = attachment.storage_path;
    if (!path) return;
    uploadQueueRef.current?.cancel(path);
    stagedUploadControllersRef.current.get(path)?.abort();
    const upload = stagedAttachmentUploadsRef.current.get(path);
    void (async () => {
      await upload;
      if (isCloudinaryVideoUrl(path) || /^https?:\/\//i.test(path)) {
        stagedUploadedPathsRef.current.delete(path);
        return;
      }
      if (!stagedUploadedPathsRef.current.has(path)) return;
      await cleanupStagedAttachment(path);
    })().catch((error: unknown) => {
      if (process.env.NODE_ENV === "development") {
        console.error("[chat] failed to clean up staged attachment", describeSupabaseError(error));
      }
    });
  }

  const isStrangerSendBlocked = useCallback(
    (conversation: Conversation | undefined | null): string | null => {
      if (!conversation || conversation.kind === "group" || conversation.kind === "saved" || !currentUserId) return null;
      const isFriends =
        getFriendRelationship(friendships, currentUserId, conversation.participant.id).state ===
        "friends";
      if (isFriends) return null;
      if (
        conversation.inbox_status === "request" &&
        (!conversation.request_initiator_id || conversation.request_initiator_id === currentUserId) &&
        (conversation.request_message_count ?? 0) >= 3
      ) {
        return "Đã đạt giới hạn 3 tin nhắn khi chưa kết bạn. Hãy chờ đối phương trả lời hoặc chấp nhận kết bạn.";
      }
      return null;
    },
    [currentUserId, friendships],
  );

  function queueSelectedFiles(
    fileList: FileList | (File | DroppedAttachmentItem)[] | null,
    folderSelection = false,
    filterNonMedia = false,
  ) {
    if (!activeId || !currentUserId || !fileList || activeConversation?.dissolved_at) return;
    const strangerLimitMsg = isStrangerSendBlocked(activeConversation);
    if (strangerLimitMsg) {
      setAttachmentNotice(strangerLimitMsg);
      return;
    }
    const rawList = Array.from(fileList);
    if (rawList.length === 0) {
      if (folderSelection) setAttachmentNotice("Thư mục đã chọn không chứa tệp nào.");
      return;
    }
    const existing = selectedAttachmentsByConversation[activeId] ?? [];
    const next = [...existing];
    const newAttachments: ChatAttachment[] = [];
    const stagedMessageId = draftAttachmentMessageIdsRef.current.get(activeId) ?? crypto.randomUUID();
    const errors: string[] = [];

    for (const item of rawList) {
      const file = item instanceof File ? item : item.file;
      const relativeFilePath = item instanceof File
        ? (folderSelection ? item.webkitRelativePath : "")
        : (item.relativePath ? `${item.folderName}/${item.relativePath}` : "");
      const pathParts = relativeFilePath.split("/").filter(Boolean);
      const folderName = item instanceof File
        ? (pathParts.length > 1 ? pathParts[0] : null)
        : item.folderName;
      const relativePath = item instanceof File
        ? (pathParts.length > 1 ? pathParts.slice(1).join("/") : null)
        : item.relativePath;

      const mimeType = resolveAttachmentMimeType(file);
      if (!mimeType || !ATTACHMENT_MIME_TYPES.has(mimeType)) {
        errors.push(`${file.name}: định dạng chưa được hỗ trợ`);
        continue;
      }
      const isVoiceOrAudio =
        mimeType.startsWith("audio/") ||
        file.name.toLowerCase().startsWith("tin-nhan-thoai-");
      const isVideoMime =
        !isVoiceOrAudio && (mimeType.startsWith("video/") || isVideoUploadFile(file));
      const effectiveMimeType = isVideoMime && !mimeType.startsWith("video/") ? "video/mp4" : mimeType;
      if (filterNonMedia && (effectiveMimeType.startsWith("image/") || isVideoMime)) {
        errors.push(`${file.name}: đã bỏ qua (mục này chỉ nhận tệp tài liệu/dữ liệu, không nhận ảnh/video)`);
        continue;
      }
      const maxSingleSize = isVideoMime ? MAX_VIDEO_SOURCE_FILE_SIZE : MAX_ATTACHMENT_FILE_SIZE;
      if (file.size < 1) {
        errors.push(`${file.name}: tệp rỗng (0 B) không thể gửi`);
        continue;
      }
      if (file.size > maxSingleSize) {
        errors.push(`${file.name}: dung lượng tối đa là ${formatFileSize(maxSingleSize)}`);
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
      const totalSize = next.reduce((total, attachment) => (
        total + Math.min(attachment.file_size, MAX_ATTACHMENT_FILE_SIZE)
      ), 0);
      const projectedSize = isVideoMime ? Math.min(file.size, MAX_ATTACHMENT_FILE_SIZE) : file.size;
      if (totalSize + projectedSize > MAX_ATTACHMENT_TOTAL_SIZE) {
        errors.push(`Tổng dung lượng tệp trong một tin nhắn tối đa là ${formatFileSize(MAX_ATTACHMENT_TOTAL_SIZE)}`);
        continue;
      }

      if (folderSelection && !folderName) {
        errors.push(`${file.name}: chọn thư mục không khả dụng trên trình duyệt này`);
        continue;
      }
      if (
        folderName &&
        next.some(
          (attachment) =>
            attachment.folder_name === folderName && attachment.relative_path === relativePath,
        )
      ) {
        errors.push(`${folderName}/${relativePath}: đã được chọn`);
        continue;
      }

      const attachmentId = crypto.randomUUID();
      const attachment: ChatAttachment = {
        id: attachmentId,
        conversation_id: activeId,
        message_id: null,
        sender_id: currentUserId,
        sort_order: next.length,
        file_name: file.name,
        file_size: file.size,
        mime_type: effectiveMimeType,
        storage_path: `${activeId}/${currentUserId}/${stagedMessageId}/${attachmentId}`,
        file_kind: isVideoMime ? "video" : getAttachmentKind(effectiveMimeType),
        folder_name: folderName,
        relative_path: relativePath,
        local_file: file,
        local_send_state: "selected",
      };
      next.push(attachment);
      newAttachments.push(attachment);
    }

    if (newAttachments.length > 0) {
      draftAttachmentMessageIdsRef.current.set(activeId, stagedMessageId);
    }
    setSelectedAttachmentsByConversation((current) => ({
      ...current,
      [activeId]: next,
    }));
    const stagedConversationId = activeId;
    for (const attachment of newAttachments) {
      if (draftAttachmentMessageIdsRef.current.get(stagedConversationId) !== stagedMessageId) {
        break;
      }
      void startStagedAttachmentUpload(stagedConversationId, attachment);
    }
    setAttachmentNotice(errors.length > 0 ? errors.join(" · ") : null);
  }

  function sendFilesDirectly(
    inputItems: FileList | (File | DroppedAttachmentItem)[] | null,
  ): string | null {
    if (!activeId || !currentUserId || !inputItems) return "Không có cuộc trò chuyện để gửi tệp.";
    if (activeConversation?.dissolved_at) return "Nhóm đã bị giải tán, không thể gửi tệp.";
    const strangerLimitMsg = isStrangerSendBlocked(activeConversation);
    if (strangerLimitMsg) {
      setAttachmentNotice(strangerLimitMsg);
      return strangerLimitMsg;
    }
    if (!createClient()) return SUPABASE_CONFIG_ERROR;

    const rawList = Array.from(inputItems);
    if (rawList.length === 0) return null;

    const items: { file: File; folderName: string | null; relativePath: string | null }[] = rawList.map((item) => {
      if (item instanceof File) {
        return { file: item, folderName: null, relativePath: null };
      }
      return item;
    });

    if (items.length > MAX_ATTACHMENT_COUNT) {
      const errorMsg = `Chỉ gửi tối đa ${MAX_ATTACHMENT_COUNT} tệp mỗi lần.`;
      setAttachmentNotice(errorMsg);
      return errorMsg;
    }

    const clientMessageId = crypto.randomUUID();
    const attachments: ChatAttachment[] = [];
    const errors: string[] = [];
    const seenFolderPaths = new Set<string>();
    let totalSize = 0;

    for (let index = 0; index < items.length; index += 1) {
      const { file, folderName, relativePath } = items[index];
      if (folderName && relativePath) {
        const pathKey = `${folderName}/${relativePath}`;
        if (seenFolderPaths.has(pathKey)) continue;
        seenFolderPaths.add(pathKey);
      }
      const mimeType = resolveAttachmentMimeType(file);
      if (!mimeType || !ATTACHMENT_MIME_TYPES.has(mimeType)) {
        errors.push(`${file.name}: định dạng chưa được hỗ trợ`);
        continue;
      }
      const isVoiceOrAudio =
        mimeType.startsWith("audio/") ||
        file.name.toLowerCase().startsWith("tin-nhan-thoai-");
      const isVideoMime =
        !isVoiceOrAudio && (mimeType.startsWith("video/") || isVideoUploadFile(file));
      const effectiveMimeType = isVideoMime && !mimeType.startsWith("video/") ? "video/mp4" : mimeType;
      const maxSingleSize = isVideoMime ? MAX_VIDEO_SOURCE_FILE_SIZE : MAX_ATTACHMENT_FILE_SIZE;
      if (file.size < 1) {
        errors.push(`${file.name}: tệp rỗng (0 B) không thể gửi`);
        continue;
      }
      if (file.size > maxSingleSize) {
        errors.push(`${file.name}: dung lượng tối đa là ${formatFileSize(maxSingleSize)}`);
        continue;
      }
      if (file.name.length > 255 || (folderName?.length ?? 0) > 255 || (relativePath?.length ?? 0) > 1024) {
        errors.push(`${file.name}: tên tệp quá dài`);
        continue;
      }
      totalSize += isVideoMime ? Math.min(file.size, MAX_ATTACHMENT_FILE_SIZE) : file.size;
      if (totalSize > MAX_ATTACHMENT_TOTAL_SIZE) {
        errors.push(`Tổng dung lượng tệp vượt quá ${formatFileSize(MAX_ATTACHMENT_TOTAL_SIZE)}`);
        break;
      }

      const attachmentId = crypto.randomUUID();
      attachments.push({
        id: attachmentId,
        conversation_id: activeId,
        message_id: null,
        sender_id: currentUserId,
        sort_order: attachments.length,
        file_name: file.name,
        file_size: file.size,
        mime_type: effectiveMimeType,
        storage_path: `${activeId}/${currentUserId}/${clientMessageId}/${attachmentId}`,
        file_kind: isVideoMime ? "video" : getAttachmentKind(effectiveMimeType),
        folder_name: folderName,
        relative_path: relativePath,
        local_file: file,
        local_send_state: "selected",
      });
    }

    if (attachments.length === 0) {
      const msg = errors.length > 0 ? errors.join(" · ") : "Không có tệp hợp lệ để gửi.";
      setAttachmentNotice(msg);
      return msg;
    }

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
      body: "",
      created_at: new Date(optimisticTimestampRef.current).toISOString(),
      attachments,
      reply_to_message_id: replyTarget?.id ?? null,
      local_send_state: "sending",
    };

    updateReplyTarget(null);
    setMessageError(null);
    setIsMessageLoadError(false);
    shouldScrollToLatestRef.current = true;
    setShowJumpToLatest(false);
    enqueueMessage(optimisticMessage);
    if (errors.length > 0) {
      setAttachmentNotice(errors.join(" · "));
    }
    return null;
  }

  function sendEditedImage(file: File): string | null {
    if (!activeId || !currentUserId) return "Không có cuộc trò chuyện để gửi ảnh.";
    if (activeConversation?.dissolved_at) return "Nhóm đã bị giải tán, không thể gửi ảnh.";
    const strangerLimitMsg = isStrangerSendBlocked(activeConversation);
    if (strangerLimitMsg) {
      setAttachmentNotice(strangerLimitMsg);
      return strangerLimitMsg;
    }
    const mimeType = resolveAttachmentMimeType(file);
    if (!mimeType || !ATTACHMENT_MIME_TYPES.has(mimeType)) {
      return "Ảnh đã chỉnh sửa có định dạng chưa được hỗ trợ.";
    }
    if (file.size < 1 || file.size > MAX_ATTACHMENT_FILE_SIZE) {
      return `Ảnh đã chỉnh sửa vượt quá giới hạn ${formatFileSize(MAX_ATTACHMENT_FILE_SIZE)}.`;
    }
    if (!createClient()) {
      return SUPABASE_CONFIG_ERROR;
    }

    const clientMessageId = crypto.randomUUID();
    const attachmentId = crypto.randomUUID();
    const attachment: ChatAttachment = {
      id: attachmentId,
      conversation_id: activeId,
      message_id: null,
      sender_id: currentUserId,
      sort_order: 0,
      file_name: file.name,
      file_size: file.size,
      mime_type: mimeType,
      storage_path: `${activeId}/${currentUserId}/${clientMessageId}/${attachmentId}`,
      file_kind: getAttachmentKind(mimeType),
      local_file: file,
      local_send_state: "selected",
    };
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
      body: "",
      created_at: new Date(optimisticTimestampRef.current).toISOString(),
      attachments: [attachment],
      reply_to_message_id: replyTarget?.id ?? null,
      local_send_state: "sending",
    };

    updateReplyTarget(null);

    setMessageError(null);
    setIsMessageLoadError(false);
    shouldScrollToLatestRef.current = true;
    setShowJumpToLatest(false);
    enqueueMessage(optimisticMessage);
    return null;
  }

  function sendVoiceMessage(
    file: File,
    durationSeconds: number,
    transcript?: string | null,
  ): string | null {
    if (!activeId || !currentUserId) return "Không có cuộc trò chuyện để gửi tin nhắn thoại.";
    if (activeConversation?.dissolved_at) return "Nhóm đã bị giải tán, không thể gửi tin nhắn thoại.";
    if (activeBlockStatus !== "none") return "Cuộc trò chuyện đang bị chặn, không thể gửi tin nhắn thoại.";
    const strangerLimitMsg = isStrangerSendBlocked(activeConversation);
    if (strangerLimitMsg) {
      setMessageError(strangerLimitMsg);
      return strangerLimitMsg;
    }
    const mimeType = resolveAttachmentMimeType(file);
    if (!mimeType || !ATTACHMENT_MIME_TYPES.has(mimeType)) {
      return "Bản ghi âm có định dạng chưa được hỗ trợ.";
    }
    if (file.size < 1 || file.size > MAX_ATTACHMENT_FILE_SIZE) {
      return `Bản ghi âm vượt quá giới hạn ${formatFileSize(MAX_ATTACHMENT_FILE_SIZE)}.`;
    }
    if (!createClient()) {
      return SUPABASE_CONFIG_ERROR;
    }

    const clientMessageId = crypto.randomUUID();
    const attachmentId = crypto.randomUUID();
    const attachment: ChatAttachment = {
      id: attachmentId,
      conversation_id: activeId,
      message_id: null,
      sender_id: currentUserId,
      sort_order: 0,
      file_name: file.name,
      file_size: file.size,
      mime_type: mimeType,
      storage_path: `${activeId}/${currentUserId}/${clientMessageId}/${attachmentId}`,
      file_kind: getAttachmentKind(mimeType),
      duration_seconds: durationSeconds > 0 ? Math.max(1, Math.round(durationSeconds)) : 0,
      ...(transcript?.trim() ? { transcript: transcript.trim() } : {}),
      local_file: file,
      local_send_state: "selected",
    };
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
      body: "",
      created_at: new Date(optimisticTimestampRef.current).toISOString(),
      attachments: [attachment],
      reply_to_message_id: replyTarget?.id ?? null,
      local_send_state: "sending",
    };

    updateReplyTarget(null);

    setMessageError(null);
    setIsMessageLoadError(false);
    shouldScrollToLatestRef.current = true;
    setShowJumpToLatest(false);
    enqueueMessage(optimisticMessage);
    return null;
  }

  function removeSelectedFile(attachmentId: string) {
    if (!activeId) return;
    const remaining = selectedAttachments.filter((attachment) => attachment.id !== attachmentId);
    const removed = selectedAttachments.find((attachment) => attachment.id === attachmentId);
    if (removed) removeStagedAttachment(removed);
    setSelectedAttachmentsByConversation((current) => ({
      ...current,
      [activeId]: remaining,
    }));
    if (remaining.length === 0) draftAttachmentMessageIdsRef.current.delete(activeId);
  }

  function removeSelectedFolder(folderName: string) {
    if (!activeId) return;
    const remaining = selectedAttachments.filter(
      (attachment) => attachment.folder_name !== folderName,
    );
    for (const attachment of selectedAttachments) {
      if (attachment.folder_name === folderName) removeStagedAttachment(attachment);
    }
    setSelectedAttachmentsByConversation((current) => ({
      ...current,
      [activeId]: remaining,
    }));
    if (remaining.length === 0) draftAttachmentMessageIdsRef.current.delete(activeId);
  }

  function handleSend(
    event: FormEvent<HTMLFormElement>,
    options?: {
      isSpoiler?: boolean;
      isSilent?: boolean;
      isViewOnce?: boolean;
      overrideBody?: string;
    },
  ) {
    event.preventDefault();
    const rawBody = options?.overrideBody !== undefined ? options.overrideBody : draft;
    const body = rawBody.trim();
    if (!activeId || !currentUserId || activeConversation?.dissolved_at || activeBlockStatus !== "none" || (!body && selectedAttachments.length === 0)) return;
    const strangerLimitMsg = isStrangerSendBlocked(activeConversation);
    if (strangerLimitMsg) {
      setMessageError(strangerLimitMsg);
      return;
    }
    if (!createClient()) {
      setMessageError(SUPABASE_CONFIG_ERROR);
      return;
    }

    const isViewOnce = Boolean(options?.isViewOnce);
    const isSpoiler = !isViewOnce && Boolean(options?.isSpoiler);
    const mentions =
      activeConversation?.kind === "group" && activeConversation.members?.length && body
        ? resolveMentionedUserIds(body, activeConversation.members, currentUserId)
        : [];
    const clientMessageId = selectedAttachments.length > 0
      ? draftAttachmentMessageIdsRef.current.get(activeId) ?? crypto.randomUUID()
      : crypto.randomUUID();
    const attachments = selectedAttachments.map((attachment) => ({
      ...attachment,
      storage_path: attachment.storage_path ||
        `${activeId}/${currentUserId}/${clientMessageId}/${attachment.id}`,
      local_send_state: attachment.local_send_state ?? "selected",
    }));
    const optimisticViewOnceKind: ChatMessage["view_once_media_kind"] =
      attachments.some((att) => att.file_kind === "video" || att.mime_type.startsWith("video/"))
        ? "video"
        : attachments.some((att) => att.file_kind === "image" || att.mime_type.startsWith("image/"))
          ? "image"
          : attachments.some((att) => att.mime_type.startsWith("audio/"))
            ? "audio"
            : attachments.length > 0
              ? "file"
              : "text";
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
      ...(mentions.length > 0 ? { mentions } : {}),
      attachments: attachments.length > 0 ? attachments : undefined,
      reply_to_message_id: replyTarget?.id ?? null,
      is_spoiler: isSpoiler,
      is_silent: Boolean(options?.isSilent),
      is_view_once: isViewOnce,
      ...(isViewOnce ? { view_once_media_kind: optimisticViewOnceKind } : {}),
      local_send_state: "sending",
    };

    if (body && !isViewOnce && !isSpoiler) {
      triggerKeywordEffectIfMatched(activeId, body, clientMessageId);
    }

    setMessageError(null);
    setIsMessageLoadError(false);
    shouldScrollToLatestRef.current = true;
    setShowJumpToLatest(false);
    updateDraft("");
    draftAttachmentMessageIdsRef.current.delete(activeId);
    setSelectedAttachmentsByConversation((current) => {
      const next = { ...current };
      delete next[activeId];
      return next;
    });
    setAttachmentNotice(null);
    updateReplyTarget(null);
    setIsEmojiPickerOpen(false);
    enqueueMessage(optimisticMessage);
    messageInputRef.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (!activeConversation || activeConversation.kind !== "group" || isLoadingConversations) return;
    const knownMemberIds = new Set((activeConversation.members ?? []).map((member) => member.id));
    let hasMissingProfile = false;
    for (const readerId of Object.keys(memberReadAtByUserId)) {
      if (readerId && readerId !== currentUserId && !knownMemberIds.has(readerId)) {
        if (!requestedMissingMemberIdsRef.current.has(readerId)) {
          requestedMissingMemberIdsRef.current.add(readerId);
          hasMissingProfile = true;
        }
      }
    }
    if (hasMissingProfile) {
      queueMicrotask(() => setConversationReloadAttempt((attempt) => attempt + 1));
    }
  }, [activeConversation, currentUserId, isLoadingConversations, memberReadAtByUserId]);

  const seenUserIdsByMessageId = useMemo(() => {
    const byMessageId: Record<string, string[]> = {};
    if (!appSettings.showReadReceipts) return byMessageId;
    const readerTimestamps: Array<[string, number]> = [];
    for (const [readerId, readAt] of Object.entries(memberReadAtByUserId)) {
      if (!readAt || readerId === currentUserId) continue;
      const timestamp = Date.parse(readAt);
      if (!Number.isNaN(timestamp)) readerTimestamps.push([readerId, timestamp]);
    }
    if (readerTimestamps.length === 0 || messages.length === 0) return byMessageId;

    const maxOwnTimestampBySender = new Map<string, number>();
    const confirmedMessages: Array<{ message: ChatMessage; ts: number }> = [];
    for (const message of messages) {
      if (message.local_send_state) continue;
      const ts = Date.parse(message.created_at);
      if (Number.isNaN(ts)) continue;
      confirmedMessages.push({ message, ts });
      if (message.sender_id && message.sender_id !== currentUserId) {
        const previous = maxOwnTimestampBySender.get(message.sender_id) ?? 0;
        if (ts > previous) maxOwnTimestampBySender.set(message.sender_id, ts);
      }
    }

    for (const [readerId, readTs] of readerTimestamps) {
      const effectiveTs = Math.max(readTs, maxOwnTimestampBySender.get(readerId) ?? 0);
      for (let index = confirmedMessages.length - 1; index >= 0; index -= 1) {
        const { message, ts } = confirmedMessages[index];
        if (ts <= effectiveTs) {
          if (message.sender_id !== readerId) {
            const existing = byMessageId[message.id];
            if (existing) existing.push(readerId);
            else byMessageId[message.id] = [readerId];
          }
          break;
        }
      }
    }
    return byMessageId;
  }, [appSettings.showReadReceipts, currentUserId, memberReadAtByUserId, messages]);


  const activeBlockStatus: BlockStatus =
    !activeConversation || activeConversation.kind === "group" || activeConversation.kind === "saved" || !currentUserId
      ? "none"
      : getDirectBlockStatus(blockedUsers, currentUserId, activeConversation.participant.id);

  const {
    activeTypers,
    notifyActivity: notifyTypingActivity,
    clearUserActivity: clearTypingUserActivity,
  } = useTypingBroadcast({
    conversationId: activeId,
    currentUserId,
    enabled: Boolean(
      activeId &&
        currentUserId &&
        activeConversation &&
        activeConversation.kind !== "saved" &&
        !activeConversation.dissolved_at &&
        activeBlockStatus === "none",
    ),
  });

  useEffect(() => {
    clearTypingUserActivityRef.current = clearTypingUserActivity;
  }, [clearTypingUserActivity]);

  const hasExpiringMessages = useMemo(
    () => messages.some((message) => Boolean(message.expires_at)),
    [messages],
  );
  useEffect(() => {
    if (!hasExpiringMessages) return;
    const prune = () => {
      const now = Date.now();
      loadedMessagesRef.current = (loadedMessagesRef.current ?? []).filter(
        (m) => !m.expires_at || Date.parse(m.expires_at) > now,
      );
      setMessages((current) => {
        const next = current.filter((m) => !m.expires_at || Date.parse(m.expires_at) > now);
        return next.length === current.length ? current : next;
      });
    };
    const intervalId = window.setInterval(prune, 5000);
    return () => window.clearInterval(intervalId);
  }, [hasExpiringMessages]);

  const setConversationMute = useCallback(async (
    conversationId: string,
    mutedUntil: string | null,
  ): Promise<{ error: string | null }> => {
    if (!currentUserId) return { error: "Chưa đăng nhập." };
    const client = createClient();
    if (!client) return { error: SUPABASE_CONFIG_ERROR };

    const result = await updateConversationMute(client, conversationId, currentUserId, mutedUntil);
    if (result.error) return result;

    const isMutedNow = isConversationMuted(mutedUntil);
    setConversations((current) =>
      current.map((conversation) =>
        conversation.id === conversationId
          ? {
              ...conversation,
              mutedUntil,
              preferences: conversation.preferences
                ? { ...conversation.preferences, muted: isMutedNow }
                : undefined,
            }
          : conversation,
      ),
    );
    return { error: null };
  }, [currentUserId]);

  const clearConversation = useCallback(async (
    conversationId: string,
  ): Promise<{ error: string | null }> => {
    if (!currentUserId) return { error: "Chưa đăng nhập." };
    const client = createClient();
    if (!client) return { error: SUPABASE_CONFIG_ERROR };

    const result = await clearConversationForMe(client, conversationId, currentUserId);
    if (result.error) return { error: result.error };

    clearRemovedConversationState(conversationId);
    removedConversationIdsRef.current.delete(conversationId);
    setConversationError(null);
    return { error: null };
  }, [clearRemovedConversationState, currentUserId]);

  const blockUser = useCallback(async (
    targetUserId: string,
  ): Promise<{ error: string | null }> => {
    if (!currentUserId) return { error: "Chưa đăng nhập." };
    const client = createClient();
    if (!client) return { error: SUPABASE_CONFIG_ERROR };

    const result = await blockUserAccount(client, currentUserId, targetUserId);
    if (result.error) return { error: result.error };
    if (result.record) {
      setBlockedUsers((current) => {
        if (current.some((item) => item.id === result.record!.id)) return current;
        return [...current, result.record!];
      });
    }
    return { error: null };
  }, [currentUserId]);

  const unblockUser = useCallback(async (
    targetUserId: string,
  ): Promise<{ error: string | null }> => {
    if (!currentUserId) return { error: "Chưa đăng nhập." };
    const client = createClient();
    if (!client) return { error: SUPABASE_CONFIG_ERROR };

    const result = await unblockUserAccount(client, currentUserId, targetUserId);
    if (result.error) return result;
    setBlockedUsers((current) =>
      current.filter(
        (item) => !(item.blocker_id === currentUserId && item.blocked_id === targetUserId),
      ),
    );
    return { error: null };
  }, [currentUserId]);

  const deleteGroup = useCallback(async (conversationId: string): Promise<{ error: string | null }> => {
    const client = createClient();
    if (!client) {
      const errorMessage = SUPABASE_CONFIG_ERROR;
      setConversationError(errorMessage);
      return { error: errorMessage };
    }
    const result = await deleteGroupConversation(client, conversationId);
    if (result.error) {
      return result;
    }
    clearRemovedConversationState(conversationId);
    setConversationError(null);
    return { error: null };
  }, [clearRemovedConversationState]);

  const leaveGroup = useCallback(async (conversationId: string): Promise<{ error: string | null }> => {
    const client = createClient();
    if (!client) {
      const errorMessage = SUPABASE_CONFIG_ERROR;
      setConversationError(errorMessage);
      return { error: errorMessage };
    }
    const result = await leaveGroupConversation(client, conversationId);
    if (result.error) {
      return result;
    }
    clearRemovedConversationState(conversationId);
    setConversationError(null);
    return { error: null };
  }, [clearRemovedConversationState]);

  const activeFriendRelationship: { state: FriendRelationshipState; record: FriendshipRecord | null } =
    useMemo(() => {
      if (!activeConversation || activeConversation.kind === "group" || !currentUserId) {
        return { state: "none", record: null };
      }
      return getFriendRelationship(friendships, currentUserId, activeConversation.participant.id);
    }, [activeConversation, currentUserId, friendships]);

  const sendFriendRequest = useCallback(async (
    targetUserId: string,
    note?: string,
  ): Promise<{ outcome: string | null; error: string | null }> => {
    if (!currentUserId) return { outcome: null, error: "Chưa đăng nhập." };
    const client = createClient();
    if (!client) return { outcome: null, error: SUPABASE_CONFIG_ERROR };

    const result = await sendFriendRequestAction(client, targetUserId, note);
    if (result.error) return { outcome: null, error: result.error };

    if (result.friendship) {
      const updated = result.friendship;
      setFriendships((current) => {
        const filtered = current.filter((item) => item.id !== updated.id);
        return [updated, ...filtered];
      });
    }

    if (result.outcome === "cross_accepted") {
      setConversations((current) =>
        current.map((conversation) =>
          conversation.kind !== "group" && conversation.participant.id === targetUserId
            ? { ...conversation, inbox_status: "normal" }
            : conversation,
        ),
      );
      void fetch("/api/push/send", {
        method: "POST",
        credentials: "include",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "friend-accepted",
          targetUserId,
        }),
      }).catch(() => {});
    } else if (result.outcome === "sent") {
      void fetch("/api/push/send", {
        method: "POST",
        credentials: "include",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "friend-request",
          targetUserId,
          note: note?.trim() || undefined,
        }),
      }).catch(() => {});
    }

    return { outcome: result.outcome, error: null };
  }, [currentUserId]);

  const respondFriendRequest = useCallback(async (
    requestId: string,
    action: "accept" | "decline",
  ): Promise<{ error: string | null }> => {
    if (!currentUserId) return { error: "Chưa đăng nhập." };
    const client = createClient();
    if (!client) return { error: SUPABASE_CONFIG_ERROR };

    const result = await respondFriendRequestAction(client, requestId, action);
    if (result.error) return { error: result.error };

    if (result.friendship) {
      const updated = result.friendship;
      setFriendships((current) => {
        const filtered = current.filter((item) => item.id !== updated.id);
        return [updated, ...filtered];
      });
      if (action === "accept") {
        const peerId =
          updated.requester_id === currentUserId ? updated.addressee_id : updated.requester_id;
        setConversations((current) =>
          current.map((conversation) =>
            conversation.kind !== "group" && conversation.participant.id === peerId
              ? { ...conversation, inbox_status: "normal" }
              : conversation,
          ),
        );
        void fetch("/api/push/send", {
          method: "POST",
          credentials: "include",
          keepalive: true,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: "friend-accepted",
            targetUserId: peerId,
          }),
        }).catch(() => {});
      }
    }

    return { error: null };
  }, [currentUserId]);

  const cancelFriendRequest = useCallback(async (
    targetUserId: string,
  ): Promise<{ error: string | null }> => {
    if (!currentUserId) return { error: "Chưa đăng nhập." };
    const client = createClient();
    if (!client) return { error: SUPABASE_CONFIG_ERROR };

    const result = await cancelFriendRequestAction(client, targetUserId);
    if (result.error) return { error: result.error };
    if (result.friendship) {
      const updated = result.friendship;
      setFriendships((current) => {
        const filtered = current.filter((item) => item.id !== updated.id);
        return [updated, ...filtered];
      });
    }
    return { error: null };
  }, [currentUserId]);

  const unfriendUser = useCallback(async (
    targetUserId: string,
  ): Promise<{ error: string | null }> => {
    if (!currentUserId) return { error: "Chưa đăng nhập." };
    const client = createClient();
    if (!client) return { error: SUPABASE_CONFIG_ERROR };

    const result = await unfriendUserAction(client, targetUserId);
    if (result.error) return { error: result.error };
    if (result.friendship) {
      const updated = result.friendship;
      setFriendships((current) => {
        const filtered = current.filter((item) => item.id !== updated.id);
        return [updated, ...filtered];
      });
    }
    return { error: null };
  }, [currentUserId]);

  const acceptRequestConversation = useCallback(async (
    conversationId: string,
  ): Promise<{ error: string | null }> => {
    if (!currentUserId) return { error: "Chưa đăng nhập." };
    const client = createClient();
    if (!client) return { error: SUPABASE_CONFIG_ERROR };

    const result = await acceptMessageRequest(client, conversationId);
    if (result.error) return result;
    setConversations((current) =>
      current.map((conversation) =>
        conversation.id === conversationId
          ? { ...conversation, inbox_status: "normal" }
          : conversation,
      ),
    );
    return { error: null };
  }, [currentUserId]);

  const setConversationArchive = useCallback(async (
    conversationId: string,
    archived: boolean,
  ): Promise<{ error: string | null }> => {
    if (!currentUserId) return { error: "Chưa đăng nhập." };
    const client = createClient();
    if (!client) return { error: SUPABASE_CONFIG_ERROR };

    const result = await setConversationArchived(client, conversationId, archived);
    if (result.error) return { error: result.error };
    setConversations((current) =>
      current.map((conversation) => {
        if (conversation.id !== conversationId) return conversation;
        const effectiveMuted =
          Boolean(result.archivedAt) || isConversationMuted(conversation.mutedUntil, false);
        return {
          ...conversation,
          archivedAt: result.archivedAt,
          preferences: conversation.preferences
            ? { ...conversation.preferences, muted: effectiveMuted }
            : effectiveMuted
              ? { theme: "blue", emoji: "👍", nickname: null, muted: true, avatar_path: null }
              : undefined,
        };
      }),
    );
    return { error: null };
  }, [currentUserId]);

  const markNotificationsReadByKind = useCallback(async (
    kinds?: UserNotificationRecord["kind"][],
  ) => {
    if (!currentUserId) return;
    const client = createClient();
    if (!client) return;
    await markUserNotificationsRead(client, currentUserId, kinds);
    const readAt = new Date().toISOString();
    setUserNotifications((current) => current.map((item) =>
      !item.read_at && (!kinds || kinds.includes(item.kind)) ? { ...item, read_at: readAt } : item,
    ));
  }, [currentUserId]);

  const markNotificationRead = useCallback(async (notificationId: string) => {
    if (!currentUserId || !notificationId) return;
    const client = createClient();
    if (!client) return;
    const readAt = new Date().toISOString();
    const { error } = await client.from("user_notifications")
      .update({ read_at: readAt })
      .eq("id", notificationId)
      .eq("user_id", currentUserId)
      .is("read_at", null);
    if (!error) {
      setUserNotifications((current) => current.map((item) =>
        item.id === notificationId && !item.read_at ? { ...item, read_at: readAt } : item,
      ));
    }
  }, [currentUserId]);

  useEffect(() => {
    if (!currentUserId) return;
    const client = createClient();
    if (!client) return;
    let active = true;

    const reloadPendingSchedules = () => {
      void fetchPendingScheduledMessages(client, currentUserId).then((items) => {
        if (active) setScheduledMessages(items);
      });
    };

    reloadPendingSchedules();
    const channel = client
      .channel(`scheduled-messages:${currentUserId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "scheduled_messages",
          filter: `sender_id=eq.${currentUserId}`,
        },
        () => {
          if (active) reloadPendingSchedules();
        },
      )
      .subscribe();

    return () => {
      active = false;
      void client.removeChannel(channel);
    };
  }, [currentUserId]);

  useEffect(() => {
    if (!currentUserId) return;
    const client = createClient();
    if (!client) return;
    const pendingItems = scheduledMessages.filter((item) => item.status === "pending");
    if (pendingItems.length === 0) return;

    let active = true;
    let timeoutId: number | null = null;

    const runDispatch = async () => {
      const dispatched = await dispatchDueScheduledMessagesClient(null);
      if (!active) return;
      if (dispatched > 0) {
        const items = await fetchPendingScheduledMessages(client, currentUserId);
        if (active) setScheduledMessages(items);
        return;
      }
      scheduleNextTick();
    };

    const scheduleNextTick = () => {
      if (!active) return;
      const earliestMs = pendingItems
        .map((item) => Date.parse(item.scheduled_for) - Date.now())
        .filter((ms) => Number.isFinite(ms))
        .sort((a, b) => a - b)[0];
      if (typeof earliestMs !== "number") return;
      // Keep retrying a due item at a bounded cadence when the dispatch RPC is
      // temporarily unavailable; an immediate loop can otherwise hammer the API.
      const waitMs = earliestMs <= 0 ? 60_000 : Math.min(earliestMs + 250, 60_000);
      timeoutId = window.setTimeout(() => {
        if (!active) return;
        const remainingMs = pendingItems
          .map((item) => Date.parse(item.scheduled_for) - Date.now())
          .filter((ms) => Number.isFinite(ms))
          .sort((a, b) => a - b)[0];
        if (typeof remainingMs === "number" && remainingMs <= 0) {
          void runDispatch();
        } else {
          scheduleNextTick();
        }
      }, waitMs);
    };

    scheduleNextTick();

    return () => {
      active = false;
      if (timeoutId !== null) window.clearTimeout(timeoutId);
    };
  }, [currentUserId, scheduledMessages]);

  const revealSpoilerMessage = useCallback(
    (messageId: string) => {
      if (!messageId || messageId.startsWith("pending:")) return;
      const applyReveal = (items: ChatMessage[]) =>
        items.map((item) =>
          item.id === messageId ? { ...item, spoiler_revealed: true } : item,
        );
      loadedMessagesRef.current = applyReveal(loadedMessagesRef.current ?? []);
      setMessages(applyReveal);
      const client = createClient();
      if (client) {
        void markSpoilerRevealedClient(client, messageId);
      }
    },
    [],
  );

  const consumeViewOnceMessage = useCallback(async (message: ChatMessage) => {
    const client = createClient();
    if (!client) {
      return {
        alreadyConsumed: true,
        body: "",
        attachments: [] as ChatAttachment[],
        error: SUPABASE_CONFIG_ERROR,
      };
    }
    const result = await openViewOnceMessageClient(client, message.id);
    const applyConsumed = (items: ChatMessage[]) =>
      items.map((item) =>
        item.id === message.id
          ? { ...item, view_once_consumed: true, body: "", attachments: [] }
          : item,
      );
    loadedMessagesRef.current = applyConsumed(loadedMessagesRef.current ?? []);
    setMessages(applyConsumed);
    return result;
  }, []);

  const scheduleMessageForConversation = useCallback(
    async (
      conversationId: string,
      params: {
        body: string;
        scheduledForIso: string;
        isSpoiler: boolean;
        isSilent: boolean;
        isViewOnce?: boolean;
      },
    ) => {
      if (!currentUserId) return { error: "Cần đăng nhập lại." };
      const targetConversation = conversationsRef.current.find((item) => item.id === conversationId);
      if (targetConversation?.dissolved_at) {
        return { error: "Nhóm đã bị giải tán, không thể hẹn giờ gửi." };
      }
      if (
        targetConversation &&
        targetConversation.kind !== "group" &&
        getDirectBlockStatus(blockedUsers, currentUserId, targetConversation.participant.id) !== "none"
      ) {
        return { error: "Cuộc trò chuyện đang bị chặn, không thể hẹn giờ gửi." };
      }
      const strangerLimitMsg = isStrangerSendBlocked(targetConversation);
      if (strangerLimitMsg) {
        return { error: strangerLimitMsg };
      }
      const client = createClient();
      if (!client) return { error: SUPABASE_CONFIG_ERROR };
      const res = await createScheduledMessage(client, {
        conversationId,
        senderId: currentUserId,
        body: params.body,
        scheduledForIso: params.scheduledForIso,
        replyToMessageId: replyTarget?.id ?? null,
        isSpoiler: params.isSpoiler,
        isSilent: params.isSilent,
        isViewOnce: Boolean(params.isViewOnce),
      });
      if (res.record) {
        setScheduledMessages((prev) =>
          [...prev, res.record!].sort(
            (a, b) => Date.parse(a.scheduled_for) - Date.parse(b.scheduled_for),
          ),
        );
      }
      return { error: res.error };
    },
    [blockedUsers, currentUserId, isStrangerSendBlocked, replyTarget?.id],
  );

  const updateScheduledMessage = useCallback(
    async (
      id: string,
      updates: {
        body: string;
        scheduledForIso: string;
        isSpoiler?: boolean;
        isSilent?: boolean;
        isViewOnce?: boolean;
      },
    ) => {
      const client = createClient();
      if (!client) return { error: SUPABASE_CONFIG_ERROR };
      const res = await updateScheduledMessageRecord(client, id, updates);
      if (res.record) {
        setScheduledMessages((prev) =>
          prev
            .map((item) => (item.id === id ? res.record! : item))
            .sort((a, b) => Date.parse(a.scheduled_for) - Date.parse(b.scheduled_for)),
        );
      }
      return { error: res.error };
    },
    [],
  );

  const cancelScheduledMessage = useCallback(async (id: string) => {
    const client = createClient();
    if (!client) return;
    const res = await cancelScheduledMessageRecord(client, id);
    if (!res.error) {
      setScheduledMessages((prev) => prev.filter((item) => item.id !== id));
    }
  }, []);

  const sendScheduledMessageNow = useCallback(
    async (item: ScheduledMessageRecord) => {
      const client = createClient();
      if (!client || !currentUserId) return;
      const nowIso = new Date(Date.now() - 1000).toISOString();
      const { error } = await client
        .from("scheduled_messages")
        .update({ scheduled_for: nowIso })
        .eq("id", item.id)
        .eq("status", "pending");
      if (!error) {
        await dispatchDueScheduledMessagesClient(item.conversation_id);
        const refreshed = await fetchPendingScheduledMessages(client, currentUserId);
        setScheduledMessages(refreshed);
      }
    },
    [currentUserId],
  );

  const updateConversationKeywordEffects = useCallback(
    (config: ConversationKeywordEffectsConfig) => {
      setKeywordEffectsByConversation((prev) => ({
        ...prev,
        [config.conversation_id]: config,
      }));
    },
    [],
  );

  const editMessage = useCallback(
    async (message: ChatMessage, nextBody: string): Promise<{ error: string | null }> => {
      if (!currentUserId || message.sender_id !== currentUserId) {
        return { error: "Không có quyền chỉnh sửa tin nhắn này." };
      }
      const trimmed = nextBody.trim();
      if (!trimmed) {
        return { error: "Nội dung tin nhắn không được để trống." };
      }
      const client = createClient();
      if (!client) return { error: SUPABASE_CONFIG_ERROR };
      try {
        const targetConv = conversationsRef.current.find((c) => c.id === message.conversation_id);
        const nextMentions =
          targetConv?.kind === "group" && targetConv.members?.length
            ? resolveMentionedUserIds(trimmed, targetConv.members, currentUserId)
            : null;
        const saved = await editOwnMessage(client, message.id, trimmed, nextMentions);
        loadedMessagesRef.current = (loadedMessagesRef.current ?? []).map((item) =>
          item.id === message.id
            ? { ...item, body: saved.body, edited_at: saved.edited_at, mentions: saved.mentions ?? item.mentions }
            : item,
        );
        setMessages((current) =>
          current.map((item) =>
            item.id === message.id
              ? { ...item, body: saved.body, edited_at: saved.edited_at, mentions: saved.mentions ?? item.mentions }
              : item,
          ),
        );
        const latest = (loadedMessagesRef.current ?? []).at(-1);
        if (latest && latest.id === message.id) {
          setConversations((current) =>
            current.map((conv) =>
              conv.id === message.conversation_id
                ? { ...conv, lastMessage: getMessagePreview({ ...latest, body: saved.body }) }
                : conv,
            ),
          );
        }
        return { error: null };
      } catch (caught) {
        return { error: describeSupabaseError(caught) };
      }
    },
    [currentUserId],
  );

  const toggleBookmark = useCallback(
    async (message: ChatMessage) => {
      if (!currentUserId || message.local_send_state || message.recalled_at || message.is_view_once) return;
      const client = createClient();
      if (!client) return;
      const isCurrentlyBookmarked = bookmarkedMessages.some((b) => b.message_id === message.id);
      setActionError(null);
      try {
        await toggleMessageBookmark(
          client,
          message.conversation_id,
          message.id,
          currentUserId,
          isCurrentlyBookmarked,
        );
        const refreshed = await loadMessageBookmarks(client, message.conversation_id, currentUserId);
        setBookmarkedMessages(refreshed);
      } catch (caught) {
        setActionError(describeSupabaseError(caught));
      }
    },
    [bookmarkedMessages, currentUserId],
  );

  const removeBookmarkById = useCallback(
    async (messageId: string) => {
      if (!currentUserId || !activeId) return;
      const client = createClient();
      if (!client) return;
      try {
        await toggleMessageBookmark(client, activeId, messageId, currentUserId, true);
        setBookmarkedMessages((current) => current.filter((b) => b.message_id !== messageId));
      } catch (caught) {
        setActionError(describeSupabaseError(caught));
      }
    },
    [activeId, currentUserId],
  );

  const setConversationPin = useCallback(
    async (conversationId: string, pinned: boolean): Promise<{ error: string | null }> => {
      if (!currentUserId) return { error: "Chưa đăng nhập." };
      const client = createClient();
      if (!client) return { error: SUPABASE_CONFIG_ERROR };
      const res = await setConversationPinned(client, conversationId, currentUserId, pinned);
      if (res.error) return { error: res.error };
      setConversations((current) =>
        sortConversationsWithPins(
          current.map((conversation) =>
            conversation.id === conversationId
              ? {
                  ...conversation,
                  pinnedAt: res.pinnedAt,
                  preferences: conversation.preferences
                    ? { ...conversation.preferences, pinned_at: res.pinnedAt }
                    : undefined,
                }
              : conversation,
          ),
        ),
      );
      return { error: null };
    },
    [currentUserId],
  );

  const setConversationDisappearing = useCallback(
    async (conversationId: string, seconds: number | null): Promise<{ error: string | null }> => {
      if (!currentUserId) return { error: "Chưa đăng nhập." };
      const client = createClient();
      if (!client) return { error: SUPABASE_CONFIG_ERROR };
      try {
        const res = await setConversationDisappearingTimer(client, conversationId, seconds);
        setConversations((current) =>
          current.map((conv) =>
            conv.id === conversationId
              ? { ...conv, disappearing_seconds: res.disappearing_seconds }
              : conv,
          ),
        );
        if (res.message && activeIdRef.current === conversationId) {
          loadedMessagesRef.current = mergeConversationMessages(
            loadedMessagesRef.current ?? [],
            [res.message],
            conversationId,
          );
          setMessages((current) => mergeConversationMessages(current, [res.message!], conversationId));
        }
        return { error: null };
      } catch (caught) {
        return { error: describeSupabaseError(caught) };
      }
    },
    [currentUserId],
  );

  const openSavedConversation = useCallback(async () => {
    if (!currentUserId) return;
    const existing = conversationsRef.current.find((conv) => conv.kind === "saved");
    if (existing) {
      openConversation(existing.id);
      return;
    }
    const client = createClient();
    if (!client) return;
    setConversationError(null);
    const { conversationId, error } = await getOrCreateSavedConversation(client);
    if (error || !conversationId) {
      setConversationError(error ?? "Không thể mở Tin nhắn đã lưu.");
      return;
    }
    const isEnglish = appSettings.language === "en";
    const savedTitle = isEnglish ? "Saved Messages" : "Tin nhắn đã lưu";
    const nowIso = new Date().toISOString();
    const optimisticSaved: Conversation = {
      id: conversationId,
      kind: "saved",
      created_by: currentUserId,
      title: savedTitle,
      avatar_url: null,
      inbox_status: "normal",
      request_initiator_id: null,
      request_message_count: 0,
      participant: {
        id: conversationId,
        username: null,
        display_name: savedTitle,
        avatar_url: null,
      },
      lastMessage: "Ghi chú cá nhân & tệp đã lưu",
      lastMessageAt: nowIso,
      lastMessageSenderId: null,
      hasUnreadMessage: false,
      unreadMessageCount: 0,
    };
    removedConversationIdsRef.current.delete(conversationId);
    optimisticallyOpenedConversationIdsRef.current.add(conversationId);
    setConversations((current) =>
      sortConversationsWithPins([
        optimisticSaved,
        ...current.filter((item) => item.id !== conversationId),
      ]),
    );
    openConversation(conversationId);
    setConversationReloadAttempt((attempt) => attempt + 1);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- openConversation reads refs cleanly
  }, [appSettings.language, currentUserId]);

  const createGroupPoll = useCallback(
    async (payload: {
      question: string;
      options: string[];
      allowMultiple: boolean;
      isAnonymous: boolean;
      expiresAt: string | null;
    }) => {
      if (!activeId || !currentUserId) {
        throw new Error("Chưa chọn cuộc trò chuyện.");
      }
      const client = createClient();
      if (!client) throw new Error(SUPABASE_CONFIG_ERROR);
      const { message: createdMsg } = await createPollMessage(
        client,
        activeId,
        payload.question,
        payload.options,
        payload.allowMultiple,
        payload.isAnonymous,
        payload.expiresAt,
      );
      loadedMessagesRef.current = mergeConversationMessages(
        loadedMessagesRef.current ?? [],
        [createdMsg],
        activeId,
      );
      setMessages((current) => mergeConversationMessages(current, [createdMsg], activeId));
      setConversations((current) =>
        sortConversationsWithPins(
          current.map((conv) =>
            conv.id === activeId
              ? {
                  ...conv,
                  lastMessage: getMessagePreview(createdMsg),
                  lastMessageAt: createdMsg.created_at,
                  lastMessageSenderId: currentUserId,
                }
              : conv,
          ),
        ),
      );
      void fetch("/api/push/send", {
        method: "POST",
        credentials: "include",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "message",
          conversationId: activeId,
          messageId: createdMsg.id,
        }),
      }).catch(() => {});
    },
    [activeId, currentUserId],
  );

  const voteGroupPoll = useCallback(async (pollId: string, optionId: string) => {
    const client = createClient();
    if (!client) return;
    try {
      const updatedPoll: PollSummary = await togglePollVote(client, pollId, optionId);
      loadedMessagesRef.current = (loadedMessagesRef.current ?? []).map((msg) =>
        msg.id === updatedPoll.message_id ? { ...msg, poll: updatedPoll } : msg,
      );
      setMessages((current) =>
        current.map((msg) =>
          msg.id === updatedPoll.message_id ? { ...msg, poll: updatedPoll } : msg,
        ),
      );
    } catch (caught) {
      setActionError(describeSupabaseError(caught));
    }
  }, []);

  const closeGroupPoll = useCallback(async (pollId: string) => {
    const client = createClient();
    if (!client) return;
    try {
      const updatedPoll = await closePoll(client, pollId);
      loadedMessagesRef.current = (loadedMessagesRef.current ?? []).map((msg) =>
        msg.id === updatedPoll.message_id ? { ...msg, poll: updatedPoll } : msg,
      );
      setMessages((current) =>
        current.map((msg) =>
          msg.id === updatedPoll.message_id ? { ...msg, poll: updatedPoll } : msg,
        ),
      );
    } catch (caught) {
      setActionError(describeSupabaseError(caught));
    }
  }, []);

  const handleGroupMembersAdded = useCallback(
    (conversationId: string, addedMembers: UserProfile[], systemMessage?: ChatMessage | null) => {
      if (addedMembers.length > 0) {
        setConversations((current) =>
          current.map((conv) => {
            if (conv.id !== conversationId) return conv;
            const existing = conv.members ?? [];
            const seen = new Set(existing.map((m) => m.id));
            const mergedMembers = [...existing, ...addedMembers.filter((m) => !seen.has(m.id))]
              .sort((a, b) => a.display_name.localeCompare(b.display_name, "vi"));
            return {
              ...conv,
              members: mergedMembers,
              memberCount: Math.max(conv.memberCount ?? 0, mergedMembers.length),
            };
          }),
        );
      }
      if (systemMessage && activeIdRef.current === conversationId) {
        loadedMessagesRef.current = mergeConversationMessages(
          loadedMessagesRef.current ?? [],
          [systemMessage],
          conversationId,
        );
        setMessages((current) =>
          mergeConversationMessages(current, [systemMessage], conversationId),
        );
      }
      setConversationReloadAttempt((attempt) => attempt + 1);
    },
    [],
  );

  const refreshActiveGroupJoinRequests = useCallback(
    async (targetConversationId: string | null = activeIdRef.current) => {
      if (!targetConversationId || !currentUserId) return;
      const targetConv = conversationsRef.current.find((c) => c.id === targetConversationId);
      if (!targetConv || targetConv.kind !== "group" || targetConv.dissolved_at) {
        setJoinRequestsState({ conversationId: targetConversationId, items: [], isAdmin: false });
        return;
      }
      const client = createClient();
      if (!client) return;
      const [memberRes, requestsRes] = await Promise.all([
        client
          .from("conversation_members")
          .select("role")
          .eq("conversation_id", targetConversationId)
          .eq("user_id", currentUserId)
          .maybeSingle(),
        fetchGroupJoinRequests(client, targetConversationId),
      ]);
      if (activeIdRef.current !== targetConversationId) return;
      const isCreator = targetConv.created_by === currentUserId;
      const isAdmin = isCreator || memberRes.data?.role === "admin";
      setJoinRequestsState({
        conversationId: targetConversationId,
        items: requestsRes.requests,
        isAdmin,
      });
    },
    [currentUserId],
  );

  useEffect(() => {
    refreshGroupJoinRequestsRef.current = refreshActiveGroupJoinRequests;
  }, [refreshActiveGroupJoinRequests]);

  useEffect(() => {
    if (!activeId || !currentUserId || activeConversation?.kind !== "group" || activeConversation.dissolved_at) {
      return;
    }
    const targetId = activeId;
    let active = true;
    void Promise.resolve().then(async () => {
      if (!active) return;
      await refreshActiveGroupJoinRequests(targetId);
    });
    return () => {
      active = false;
    };
  }, [activeConversation?.dissolved_at, activeConversation?.kind, activeId, currentUserId, refreshActiveGroupJoinRequests]);

  const activeGroupJoinRequests = useMemo(
    () =>
      activeId && activeConversation?.kind === "group" && !activeConversation.dissolved_at && joinRequestsState.conversationId === activeId
        ? joinRequestsState.items
        : [],
    [activeConversation, activeId, joinRequestsState],
  );

  const isActiveGroupAdmin = Boolean(
    activeId &&
      currentUserId &&
      activeConversation?.kind === "group" &&
      !activeConversation.dissolved_at &&
      (activeConversation.created_by === currentUserId ||
        (joinRequestsState.conversationId === activeId && joinRequestsState.isAdmin)),
  );

  const toggleGroupMemberApproval = useCallback(
    async (conversationId: string, nextValue: boolean): Promise<{ error: string | null }> => {
      const client = createClient();
      if (!client) return { error: SUPABASE_CONFIG_ERROR };
      const res = await setGroupMemberApproval(client, conversationId, nextValue);
      if (res.error) return { error: res.error };
      const resolvedValue =
        typeof res.require_member_approval === "boolean" ? res.require_member_approval : nextValue;
      setConversations((current) =>
        current.map((conv) =>
          conv.id === conversationId
            ? { ...conv, require_member_approval: resolvedValue }
            : conv,
        ),
      );
      return { error: null };
    },
    [],
  );

  const reviewPendingGroupJoinRequest = useCallback(
    async (requestId: string, decision: "approved" | "rejected"): Promise<{ error: string | null }> => {
      const client = createClient();
      if (!client) return { error: SUPABASE_CONFIG_ERROR };
      const result = await reviewGroupJoinRequest(client, requestId, decision);
      if (result.error) return { error: result.error };

      setJoinRequestsState((current) => ({
        ...current,
        items: current.items.filter((req) => req.id !== requestId),
      }));

      if (result.status === "approved") {
        if (result.systemMessage && activeIdRef.current === result.systemMessage.conversation_id) {
          loadedMessagesRef.current = mergeConversationMessages(
            loadedMessagesRef.current ?? [],
            [result.systemMessage],
            result.systemMessage.conversation_id,
          );
          setMessages((current) =>
            mergeConversationMessages(current, [result.systemMessage!], result.systemMessage!.conversation_id),
          );
        }
        setConversationReloadAttempt((attempt) => attempt + 1);
      }
      return { error: null };
    },
    [],
  );

  return {
    currentUserId, currentProfile, isLoadingProfile,
    conversations, isLoadingConversations, conversationListError,
    activeId, isThreadOpen, messages, activeMessageActionsId,
    quickReactionEmojis, isSavingQuickReactions, quickReactionPreferencesError,
    conversationPins, bookmarkedMessages, replyTarget, forwardTarget, actionError,
    activeTypers, notifyTypingActivity,
    highlightedMessageId, selectedForwardMessages,
    copyStatus, isLoadingMessages, messageError, isMessageLoadError,
    hasOlderMessages, isLoadingOlderMessages, olderMessagesError,
    deliveredMessageIds, seenUserIdsByMessageId, draft, attachmentNotice,
    lightboxAttachment, isEmojiPickerOpen,
    pendingSendCount, search, searchResults, isSearching,
    searchError, openingUserId, conversationError,
    keywordEffectsByConversation, activeKeywordEffect, setActiveKeywordEffect,
    updateConversationKeywordEffects, triggerKeywordEffectIfMatched,
    scheduledMessages, scheduleMessageForConversation, updateScheduledMessage,
    cancelScheduledMessage, sendScheduledMessageNow,
    userNotifications, isLoadingUserNotifications, markNotificationRead,
    revealSpoilerMessage, consumeViewOnceMessage,
    editMessage, toggleBookmark, removeBookmarkById,
    setConversationPin, setConversationDisappearing, openSavedConversation,
    createGroupPoll, voteGroupPoll, closeGroupPoll, handleGroupMembersAdded,
    activeGroupJoinRequests, isActiveGroupAdmin,
    toggleGroupMemberApproval, reviewPendingGroupJoinRequest, refreshActiveGroupJoinRequests,
    searchInputRef, messageInputRef, mediaFileInputRef, documentFileInputRef, folderFileInputRef,
    messagesEndRef, messagesScrollRef, shouldScrollToLatestRef, activeIdRef,
    loadingOlderRef, showJumpToLatest,
    activeConversation, normalizedSearch, selectedAttachments,
    setIsThreadOpen, setActiveMessageActionsId, setShowJumpToLatest,
    setLightboxAttachment, setIsEmojiPickerOpen,
    setReplyTarget: updateReplyTarget, setForwardTarget,
    setSearch, setConversationError, setSearchResults, setSearchError,
    setIsSearching, setDraft: updateDraft, draftsByConversation,
    openConversation, closeActiveConversation, retryConversationLoad,
    retryMessageLoad, loadOlderMessages, copyMessage, enqueueMessage, retryAttachmentUpload, retryStagedAttachment,
    openDirectConversation, queueSelectedFiles, sendFilesDirectly, sendEditedImage, sendVoiceMessage, removeSelectedFile, removeSelectedFolder, handleSend,
    reactToMessage, addReactionToMessage, updateQuickReactionEmojis, resetQuickReactionEmojis,
    togglePin, recallOwnMessage, deleteMessageForMe, recallAttachment, hideAttachmentForMe,
    forwardMessageToConversations, navigateToMessage,
    selectMessageForForward, startForwardSelectedMessages, clearSelectedMessages,
    copySelectedMessages, saveMessageAttachments, saveSelectedFolders,
    recallSelectedMessages, deleteSelectedMessages,
    deleteGroup, leaveGroup,
    blockedUsers, activeBlockStatus,
    setConversationMute, clearConversation, blockUser, unblockUser,
    friendships, friendProfilesById, isLoadingFriendships,
    activeFriendRelationship,
    sendFriendRequest, respondFriendRequest, cancelFriendRequest, unfriendUser,
    acceptRequestConversation, setConversationArchive, markNotificationsReadByKind,
  };
}
