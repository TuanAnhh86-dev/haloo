"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AttachmentFileBadge, downloadChatAttachment, isVideoAttachment } from "@/components/chat/messages/attachment-view";
import { OpenMojiText } from "@/components/chat/messages/openmoji-text";
import { SharedMediaGallery } from "@/components/chat/shared-media-gallery";
import { ConversationKeywordEffectsSection } from "@/components/chat/conversation-keyword-effects-section";
import { ConversationWallpaperDialog } from "@/components/chat/conversation-wallpaper-dialog";
import { AddGroupMembersDialog } from "@/components/chat/add-group-members-dialog";
import {
  MAX_WALLPAPER_SOURCE_BYTES,
  getLocalConversationWallpaperPath,
  setLocalConversationWallpaperPath,
} from "@/lib/chat/conversation-wallpaper";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { ConversationAvatar } from "@/components/chat/shared/conversation-avatar";
import { Icon } from "@/components/chat/shared/chat-icons";
import { CHAT_ATTACHMENT_BUCKET, formatFileSize, formatMessageTime } from "@/lib/chat/chat-utils";
import {
  CONVERSATION_THEMES,
  getConversationTheme,
  normalizeConversationTheme,
  type ConversationThemeId,
} from "@/lib/chat/conversation-themes";
import {
  MUTE_DURATION_OPTIONS,
  computeMutedUntilIso,
  formatMutedUntilLabel,
  isConversationMuted,
  type MuteDurationOptionId,
} from "@/lib/chat/mute-and-notification";
import { getFriendRelationship } from "@/lib/chat/friendship-service";
import type { ConversationPin } from "@/lib/chat/message-action-service";
import { PresenceLabel } from "@/components/chat/shared/presence-label";
import { getPresenceForUser, isPresenceVisibleStatus, type UserPresence } from "@/lib/chat/presence";
import { createClient } from "@/lib/supabase/client";
import type {
  BlockStatus,
  ChatAttachment,
  ChatMessage,
  Conversation,
  ConversationKeywordEffectsConfig,
  ConversationPreferences,
  FriendRelationshipState,
  FriendshipRecord,
  GroupJoinRequest,
  MessageBookmarkRecord,
  UserProfile,
} from "@/types/chat";
import { LocalizedText } from "@/components/common/localized-text";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";

const DEFAULT_PREFERENCES: ConversationPreferences = {
  theme: "blue",
  emoji: "👍",
  nickname: null,
  muted: false,
  avatar_path: null,
  wallpaper_path: null,
  wallpaper_url: null,
};

type SharedTab = "media" | "files" | "links";
type RightPanelView = "main" | "search" | "pinned" | "bookmarks" | "customize" | "members" | "join-requests" | "media" | "privacy";

type MessageSearchResult = {
  message: Pick<ChatMessage, "id" | "conversation_id" | "sender_id" | "body" | "created_at" | "is_spoiler" | "is_view_once">;
  sender: UserProfile | null;
};

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function HighlightedMessageText({ text, query }: { text: string; query: string }) {
  if (!query) return <OpenMojiText text={text} />;
  const parts = text.split(new RegExp(`(${escapeRegExp(query)})`, "giu"));
  return (
    <>
      {parts.map((part, index) => index % 2 === 1 ? (
        <mark className="rounded bg-[var(--accent)]/25 text-[var(--foreground)]" key={`${index}:${part}`}>
          {part}
        </mark>
      ) : <OpenMojiText key={`${index}:${part}`} text={part} />)}
    </>
  );
}
function SharedFileRow({
  attachment,
  createdAt,
  sender,
  senderName,
  onNavigate,
}: {
  attachment: ChatAttachment;
  createdAt: string;
  sender: UserProfile | null;
  senderName: string;
  onNavigate: () => void;
}) {
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadFailed, setDownloadFailed] = useState(false);

  async function download() {
    if (isDownloading) return;
    setIsDownloading(true);
    setDownloadFailed(false);
    try {
      setDownloadFailed(!(await downloadChatAttachment(attachment)));
    } finally {
      setIsDownloading(false);
    }
  }

  return (
    <div className="min-w-0 rounded-xl px-2 py-2 transition-colors hover:bg-[var(--surface-elevated)]">
      <div className="flex min-w-0 items-center gap-2">
        <button
          className="flex min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          onClick={onNavigate}
          title={translateCurrentUiText("Đi tới tin nhắn gốc")}
          type="button"
        >
          <AttachmentFileBadge
            className="size-9 shrink-0 rounded-lg text-[9px]"
            fileName={attachment.file_name}
            mimeType={attachment.mime_type}
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-[var(--foreground)]">{attachment.file_name}</span>
            <span className="mt-0.5 block truncate text-[11px] text-[var(--text-secondary)]">
              {senderName} · {formatFileSize(attachment.file_size)} · {formatMessageTime(createdAt)}
            </span>
          </span>
        </button>
        {sender ? <ProfileAvatar className="size-7 shrink-0 text-[9px]" profile={sender} /> : null}
        <button
          aria-label={`Tải xuống ${attachment.file_name}`}
          className="grid size-9 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:cursor-wait disabled:opacity-50"
          disabled={isDownloading || Boolean(attachment.recalled_at)}
          onClick={() => void download()}
          type="button"
        >
          {isDownloading ? <span aria-hidden="true" className="size-3 animate-pulse rounded-full bg-current" /> : <Icon className="size-4" name="download" />}
        </button>
      </div>
      {downloadFailed ? <p className="mt-1 text-right text-[11px] text-[var(--status-error)]" role="alert"><LocalizedText text={"Không tải được tệp."} /></p> : null}
    </div>
  );
}

export function ConversationDetailsPanel({
  conversation,
  currentUserId,
  currentUserProfile,
  presenceByUserId,
  presenceSynced,
  messages,
  pinnedMessages = [],
  blockStatus = "none",
  onClose,
  onPreferencesChange,
  onConversationChange,
  onNavigateToMessage,
  onUnpinMessage,
  hasOlderMessages = false,
  isLoadingOlderMessages = false,
  olderMessagesError = null,
  onLoadOlderMessages,
  onOpenAttachment,
  onSetMute,
  onClearConversation,
  onBlockUser,
  onUnblockUser,
  onDeleteGroup,
  onLeaveGroup,
  friendRelationship = null,
  onSendFriendRequest,
  onRespondFriendRequest,
  onCancelFriendRequest,
  onUnfriendUser,
  onSetArchived,
  keywordEffectsConfig = null,
  onKeywordEffectsUpdated,
  onOpenPeerProfile,
  friendships = [],
  recentContacts = [],
  onMembersAdded,
  bookmarkedMessages = [],
  onRemoveBookmark,
  onSetDisappearingTimer,
  requestedPanelView = null,
  pendingJoinRequests = [],
  onToggleMemberApproval,
  onReviewJoinRequest,
  onJoinRequestsCreated,
}: {
  conversation: Conversation;
  currentUserId: string;
  currentUserProfile?: UserProfile | null;
  presenceByUserId: Record<string, UserPresence>;
  presenceSynced: boolean;
  messages: ChatMessage[];
  pinnedMessages?: ConversationPin[];
  blockStatus?: BlockStatus;
  onClose: () => void;
  onPreferencesChange: (preferences: ConversationPreferences) => void;
  onConversationChange: (updates: { title?: string; avatar_url?: string | null; avatar_path?: string | null }) => void;
  onNavigateToMessage: (messageId: string) => void;
  onUnpinMessage?: (messageId: string) => void;
  hasOlderMessages?: boolean;
  isLoadingOlderMessages?: boolean;
  olderMessagesError?: string | null;
  onLoadOlderMessages?: () => void | Promise<void>;
  onOpenAttachment?: (attachment: ChatAttachment) => void;
  onSetMute?: (conversationId: string, mutedUntil: string | null) => Promise<{ error: string | null }>;
  onClearConversation?: (conversationId: string) => Promise<{ error: string | null }>;
  onBlockUser?: (targetUserId: string) => Promise<{ error: string | null }>;
  onUnblockUser?: (targetUserId: string) => Promise<{ error: string | null }>;
  onDeleteGroup?: (conversationId: string) => Promise<{ error: string | null }>;
  onLeaveGroup?: (conversationId: string) => Promise<{ error: string | null }>;
  friendRelationship?: { state: FriendRelationshipState; record: FriendshipRecord | null } | null;
  onSendFriendRequest?: (targetUserId: string, note?: string) => Promise<{ outcome?: string | null; error: string | null }>;
  onRespondFriendRequest?: (friendshipId: string, action: "accept" | "decline") => Promise<{ error: string | null }>;
  onCancelFriendRequest?: (targetUserId: string) => Promise<{ error: string | null }>;
  onUnfriendUser?: (targetUserId: string) => Promise<{ error: string | null }>;
  onSetArchived?: (conversationId: string, archived: boolean) => Promise<{ error: string | null }>;
  keywordEffectsConfig?: ConversationKeywordEffectsConfig | null;
  onKeywordEffectsUpdated?: (config: ConversationKeywordEffectsConfig) => void;
  onOpenPeerProfile?: (peer: UserProfile) => void;
  friendships?: FriendshipRecord[];
  recentContacts?: UserProfile[];
  onMembersAdded?: (conversationId: string, addedMembers: UserProfile[], systemMessage?: ChatMessage | null) => void;
  bookmarkedMessages?: MessageBookmarkRecord[];
  onRemoveBookmark?: (messageId: string) => void | Promise<void>;
  onSetDisappearingTimer?: (conversationId: string, seconds: number | null) => Promise<{ error: string | null }>;
  requestedPanelView?: { view: RightPanelView; seq: number } | null;
  pendingJoinRequests?: GroupJoinRequest[];
  onToggleMemberApproval?: (conversationId: string, nextValue: boolean) => Promise<{ error: string | null }>;
  onReviewJoinRequest?: (requestId: string, decision: "approved" | "rejected") => Promise<{ error: string | null }>;
  onJoinRequestsCreated?: (conversationId: string, requestedCount: number) => void;
}) {
  const client = useMemo(() => createClient(), []);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const wallpaperInputRef = useRef<HTMLInputElement>(null);
  const [pendingWallpaperFile, setPendingWallpaperFile] = useState<File | null>(null);
  const [wallpaperStageMetrics, setWallpaperStageMetrics] = useState<{
    aspectRatio: number;
    dimensions: { width: number; height: number } | null;
  }>({ aspectRatio: 1.15, dimensions: null });
  const [isSavingWallpaper, setIsSavingWallpaper] = useState(false);
  const [preferences, setPreferences] = useState<ConversationPreferences>(
    conversation.preferences ?? DEFAULT_PREFERENCES,
  );
  const [memberState, setMemberState] = useState<{
    conversationId: string;
    profiles: UserProfile[];
    rolesById: Record<string, string>;
  }>({
    conversationId: "",
    profiles: [],
    rolesById: {},
  });
  const members = memberState.conversationId === conversation.id
    ? memberState.profiles
    : conversation.members ?? [];
  const memberRolesById = memberState.conversationId === conversation.id
    ? memberState.rolesById
    : {};
  const [groupAdminState, setGroupAdminState] = useState<{ conversationId: string; isAdmin: boolean }>({
    conversationId: "",
    isAdmin: false,
  });
  const [groupCreatorState, setGroupCreatorState] = useState<{
    conversationId: string;
    createdBy: string | null;
    loaded: boolean;
  }>({
    conversationId: conversation.id,
    createdBy: conversation.created_by ?? null,
    loaded: conversation.created_by !== undefined,
  });
  const isGroup = conversation.kind === "group";
  const isSavedConversation = conversation.kind === "saved";
  const isGroupAdmin = groupAdminState.conversationId === conversation.id && groupAdminState.isAdmin;
  const resolvedCreatedBy =
    groupCreatorState.conversationId === conversation.id && groupCreatorState.loaded
      ? groupCreatorState.createdBy
      : (conversation.created_by ?? null);
  const isGroupDissolved = isGroup && Boolean(conversation.dissolved_at);
  const isGroupCreator =
    isGroup &&
    !isGroupDissolved &&
    (resolvedCreatedBy === currentUserId || (resolvedCreatedBy === null && isGroupAdmin));
  const [pendingConfirmAction, setPendingConfirmAction] = useState<
    "delete-group" | "leave-group" | "clear-chat" | "block-user" | "unfriend" | null
  >(null);
  const [isSubmittingConfirmAction, setIsSubmittingConfirmAction] = useState(false);
  const [confirmActionError, setConfirmActionError] = useState<string | null>(null);
  const [isMuteModalOpen, setIsMuteModalOpen] = useState(false);
  const [selectedMuteOption, setSelectedMuteOption] = useState<MuteDurationOptionId>("1h");
  const [isSavingFriendAction, setIsSavingFriendAction] = useState(false);
  const [busyMemberFriendId, setBusyMemberFriendId] = useState<string | null>(null);
  const [isAddMembersOpen, setIsAddMembersOpen] = useState(false);
  const [isSavingMemberApproval, setIsSavingMemberApproval] = useState(false);
  const [busyReviewRequestId, setBusyReviewRequestId] = useState<string | null>(null);
  const [isSavingDisappearing, setIsSavingDisappearing] = useState(false);
  const [isSavingArchive, setIsSavingArchive] = useState(false);
  const [isSavingMute, setIsSavingMute] = useState(false);
  const [isUpdatingBlock, setIsUpdatingBlock] = useState(false);
  const [draftName, setDraftName] = useState(
    isGroup
      ? conversation.title ?? ""
      : conversation.preferences?.nickname ?? "",
  );
  const [isEditingName, setIsEditingName] = useState(false);
  const [isThemePickerOpen, setIsThemePickerOpen] = useState(false);
  const [rightPanelView, setRightPanelView] = useState<RightPanelView>(() => requestedPanelView?.view ?? "main");
  const requestedPanelSeq = requestedPanelView?.seq ?? 0;
  const requestedPanelTarget = requestedPanelView?.view ?? null;
  useEffect(() => {
    if (!requestedPanelSeq || !requestedPanelTarget) return;
    queueMicrotask(() => setRightPanelView(requestedPanelTarget));
  }, [requestedPanelSeq, requestedPanelTarget]);
  const [search, setSearch] = useState("");
  const [searchResults, setSearchResults] = useState<MessageSearchResult[]>([]);
  const [searchResultCount, setSearchResultCount] = useState(0);
  const [searchResultLimit, setSearchResultLimit] = useState(100);
  const [isSearchingMessages, setIsSearchingMessages] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchRetry, setSearchRetry] = useState(0);
  const [activeSharedTab, setActiveSharedTab] = useState<SharedTab>("media");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [isSavingName, setIsSavingName] = useState(false);
  const [isSavingTheme, setIsSavingTheme] = useState(false);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!pendingConfirmAction && !isMuteModalOpen) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (pendingConfirmAction && !isSubmittingConfirmAction) {
        setPendingConfirmAction(null);
        setConfirmActionError(null);
      } else if (isMuteModalOpen && !isSavingMute) {
        setIsMuteModalOpen(false);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isMuteModalOpen, isSavingMute, isSubmittingConfirmAction, pendingConfirmAction]);

  async function handleConfirmAction() {
    if (!pendingConfirmAction || isSubmittingConfirmAction) return;

    setIsSubmittingConfirmAction(true);
    setConfirmActionError(null);
    setError(null);

    let result: { error: string | null } = {
      error: "Chức năng này chưa sẵn sàng. Vui lòng thử lại sau.",
    };
    if (pendingConfirmAction === "delete-group" && onDeleteGroup) {
      result = await onDeleteGroup(conversation.id);
    } else if (pendingConfirmAction === "leave-group" && onLeaveGroup) {
      result = await onLeaveGroup(conversation.id);
    } else if (pendingConfirmAction === "clear-chat" && onClearConversation) {
      result = await onClearConversation(conversation.id);
    } else if (pendingConfirmAction === "block-user" && onBlockUser && !isGroup) {
      result = await onBlockUser(conversation.participant.id);
    } else if (pendingConfirmAction === "unfriend" && onUnfriendUser && !isGroup) {
      result = await onUnfriendUser(conversation.participant.id);
    }

    if (result.error) {
      setConfirmActionError(result.error);
      setIsSubmittingConfirmAction(false);
      return;
    }

    const finishedAction = pendingConfirmAction;
    setIsSubmittingConfirmAction(false);
    setPendingConfirmAction(null);
    if (finishedAction === "block-user") {
      setNotice(`Đã chặn ${conversation.participant.display_name}.`);
      return;
    }
    if (finishedAction === "unfriend") {
      setNotice(translateCurrentUiText("Đã hủy kết bạn."));
      return;
    }
    onClose();
  }

  const isArchived = Boolean(conversation.archivedAt);
  const isMuted = isArchived || isConversationMuted(conversation.mutedUntil, preferences.muted);
  const mutedSubtitle = isArchived
    ? translateCurrentUiText("Tắt tự động trong Lưu trữ")
    : formatMutedUntilLabel(conversation.mutedUntil, preferences.muted);

  async function handleMuteButtonClick() {
    if (isSavingMute) return;
    setError(null);
    setNotice(null);
    if (isArchived) {
      setNotice(translateCurrentUiText("Đoạn chat đang ở Lưu trữ nên thông báo tự động tắt."));
      return;
    }
    if (isMuted) {
      setIsSavingMute(true);
      try {
        if (onSetMute) {
          const result = await onSetMute(conversation.id, null);
          if (result.error) {
            setError(result.error);
            return;
          }
        }
        await savePreferences({ muted: false });
      } finally {
        setIsSavingMute(false);
      }
      return;
    }
    setSelectedMuteOption("1h");
    setIsMuteModalOpen(true);
  }

  async function handleConfirmMute() {
    if (isSavingMute) return;
    setIsSavingMute(true);
    setError(null);
    setNotice(null);
    try {
      const mutedUntil = computeMutedUntilIso(selectedMuteOption);
      if (onSetMute) {
        const result = await onSetMute(conversation.id, mutedUntil);
        if (result.error) {
          setError(result.error);
          return;
        }
      }
      await savePreferences({ muted: true });
      setIsMuteModalOpen(false);
    } finally {
      setIsSavingMute(false);
    }
  }

  async function handleUnblockFromPanel() {
    if (isGroup || isUpdatingBlock || !onUnblockUser) return;
    setIsUpdatingBlock(true);
    setError(null);
    setNotice(null);
    try {
      const result = await onUnblockUser(conversation.participant.id);
      if (result.error) {
        setError(result.error);
        return;
      }
      setNotice(`Đã bỏ chặn ${conversation.participant.display_name}.`);
    } finally {
      setIsUpdatingBlock(false);
    }
  }

  const conversationKindRef = useRef(conversation.kind);
  const conversationTitleRef = useRef(conversation.title);
  const onPreferencesChangeRef = useRef(onPreferencesChange);

  useEffect(() => {
    conversationKindRef.current = conversation.kind;
    conversationTitleRef.current = conversation.title;
    onPreferencesChangeRef.current = onPreferencesChange;
  }, [conversation.kind, conversation.title, onPreferencesChange]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) setPendingWallpaperFile(null);
    });
    if (!client) return () => {
      active = false;
    };
    const baseColumns = "theme, emoji, nickname, muted, avatar_path";
    void client
      .from("conversation_preferences")
      .select(`${baseColumns}, wallpaper_path`)
      .eq("conversation_id", conversation.id)
      .eq("user_id", currentUserId)
      .maybeSingle()
      .then(async (result) => {
        if (!active) return;
        let data = result.data as Record<string, unknown> | null;
        let queryError = result.error;
        let supportsWallpaperColumn = true;
        if (queryError && (queryError.code === "42703" || queryError.code === "PGRST204")) {
          supportsWallpaperColumn = false;
          const legacyResult = await client
            .from("conversation_preferences")
            .select(baseColumns)
            .eq("conversation_id", conversation.id)
            .eq("user_id", currentUserId)
            .maybeSingle();
          if (!active) return;
          data = legacyResult.data as Record<string, unknown> | null;
          queryError = legacyResult.error;
        }
        if (queryError && queryError.code !== "42P01" && queryError.code !== "PGRST205") {
          setError("Không tải được tùy chỉnh đoạn chat.");
          return;
        }
        const localWallpaperPath = getLocalConversationWallpaperPath(currentUserId, conversation.id);
        const dbWallpaperPath =
          supportsWallpaperColumn && typeof data?.wallpaper_path === "string" && data.wallpaper_path.trim().length > 0
            ? data.wallpaper_path
            : null;
        if (supportsWallpaperColumn && dbWallpaperPath && localWallpaperPath === dbWallpaperPath) {
          setLocalConversationWallpaperPath(currentUserId, conversation.id, null);
        }
        const resolvedWallpaperPath = dbWallpaperPath ?? localWallpaperPath ?? null;
        if (data || resolvedWallpaperPath) {
          const next: ConversationPreferences = {
            theme: normalizeConversationTheme(data?.theme),
            emoji: typeof data?.emoji === "string" && data.emoji.trim().length > 0 ? data.emoji : "👍",
            nickname: (data?.nickname as string | null | undefined) ?? null,
            muted: Boolean(data?.muted),
            avatar_path: (data?.avatar_path as string | null | undefined) ?? null,
            wallpaper_path: resolvedWallpaperPath,
            wallpaper_url: null,
          };
          const pathsToSign = [next.avatar_path, next.wallpaper_path].filter(
            (path): path is string => typeof path === "string" && path.length > 0,
          );
          if (pathsToSign.length > 0) {
            const { data: signedList } = await client.storage
              .from(CHAT_ATTACHMENT_BUCKET)
              .createSignedUrls(pathsToSign, 60 * 60);
            const signedByPath = new Map<string, string>();
            for (const entry of signedList ?? []) {
              if (entry.path && entry.signedUrl) {
                signedByPath.set(entry.path, entry.signedUrl);
              }
            }
            if (next.avatar_path) {
              next.avatar_url = signedByPath.get(next.avatar_path) ?? null;
            }
            if (next.wallpaper_path) {
              next.wallpaper_url = signedByPath.get(next.wallpaper_path) ?? null;
            }
          }
          if (!active) return;
          setPreferences(next);
          setDraftName(
            conversationKindRef.current === "group"
              ? conversationTitleRef.current ?? ""
              : next.nickname ?? "",
          );
          onPreferencesChangeRef.current(next);
        }
      });

    const createdByPromise =
      conversationKindRef.current === "group"
        ? client
            .from("conversations")
            .select("created_by")
            .eq("id", conversation.id)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null });

    void Promise.all([
      client
        .from("conversation_members")
        .select("user_id, role")
        .eq("conversation_id", conversation.id),
      createdByPromise,
    ]).then(async ([{ data }, createdByResult]) => {
      if (!active) return;
      if (conversationKindRef.current === "group") {
        setGroupCreatorState({
          conversationId: conversation.id,
          createdBy: createdByResult.data?.created_by ?? null,
          loaded: true,
        });
      }
      const rolesById: Record<string, string> = {};
      for (const member of data ?? []) {
        if (member.user_id && member.role) {
          rolesById[member.user_id as string] = member.role as string;
        }
      }
      setGroupAdminState({
        conversationId: conversation.id,
        isAdmin: rolesById[currentUserId] === "admin",
      });
      if (!data?.length) {
        setMemberState({ conversationId: conversation.id, profiles: [], rolesById });
        return;
      }
      const { data: profiles } = await client
        .from("profiles")
        .select("id, username, display_name, avatar_url")
        .in("id", data.map((member) => member.user_id));
      if (active && profiles) {
        const sortedProfiles = [...(profiles as UserProfile[])].sort((a, b) =>
          a.display_name.localeCompare(b.display_name, "vi"),
        );
        setMemberState({ conversationId: conversation.id, profiles: sortedProfiles, rolesById });
      }
    });

    return () => {
      active = false;
    };
  }, [client, conversation.id, currentUserId, conversation.members]);

  async function savePreferences(patch: Partial<ConversationPreferences>) {
    if (!client) {
      setError("Dịch vụ chat chưa được cấu hình.");
      return false;
    }
    const merged = { ...preferences, ...patch };
    const next: ConversationPreferences = {
      ...merged,
      theme: normalizeConversationTheme(merged.theme),
      emoji: typeof merged.emoji === "string" && merged.emoji.trim().length > 0
        ? merged.emoji.trim().slice(0, 8)
        : "👍",
      wallpaper_path: merged.wallpaper_path ?? null,
      wallpaper_url: merged.wallpaper_path ? (merged.wallpaper_url ?? null) : null,
    };
    const basePayload = {
      conversation_id: conversation.id,
      user_id: currentUserId,
      theme: next.theme,
      emoji: next.emoji,
      nickname: next.nickname,
      muted: next.muted,
      avatar_path: next.avatar_path ?? null,
    };
    let { error: saveError } = await client.from("conversation_preferences").upsert(
      {
        ...basePayload,
        wallpaper_path: next.wallpaper_path ?? null,
      },
      { onConflict: "conversation_id,user_id" },
    );
    const updatingWallpaper = "wallpaper_path" in patch;
    if (saveError && (saveError.code === "42703" || saveError.code === "PGRST204")) {
      const legacyResult = await client
        .from("conversation_preferences")
        .upsert(basePayload, { onConflict: "conversation_id,user_id" });
      saveError = legacyResult.error;
      if (!saveError && updatingWallpaper) {
        setLocalConversationWallpaperPath(currentUserId, conversation.id, next.wallpaper_path ?? null);
      }
    } else if (!saveError && updatingWallpaper) {
      setLocalConversationWallpaperPath(currentUserId, conversation.id, null);
    }
    if (saveError) {
      setError("Không lưu được tùy chỉnh. Hãy áp dụng migration Supabase mới nhất rồi thử lại.");
      return false;
    }
    setPreferences(next);
    onPreferencesChange(next);
    setError(null);
    return true;
  }

  function measureWallpaperCanvas() {
    if (typeof document === "undefined") {
      return { aspectRatio: 1.15, dimensions: null };
    }
    const targetCanvas =
      document.querySelector<HTMLElement>(`[data-chat-canvas="true"][data-conversation-id="${conversation.id}"]`) ??
      document.querySelector<HTMLElement>('[data-chat-canvas="true"]');
    if (targetCanvas) {
      const rect = targetCanvas.getBoundingClientRect();
      if (rect.width >= 120 && rect.height >= 120) {
        return {
          aspectRatio: rect.width / rect.height,
          dimensions: { width: Math.round(rect.width), height: Math.round(rect.height) },
        };
      }
    }
    return {
      aspectRatio: typeof window !== "undefined" && window.innerWidth < 768 ? 0.62 : 1.18,
      dimensions: null,
    };
  }

  function openWallpaperPicker() {
    if (isSavingWallpaper) return;
    setError(null);
    setNotice(null);
    wallpaperInputRef.current?.click();
  }

  function handleWallpaperFileSelected(file: File | undefined) {
    if (!file || isSavingWallpaper) return;
    if (!file.type.startsWith("image/") || file.size > MAX_WALLPAPER_SOURCE_BYTES) {
      setError("Ảnh nền cần đúng định dạng hình và không quá 20 MB.");
      return;
    }
    setError(null);
    setNotice(null);
    setWallpaperStageMetrics(measureWallpaperCanvas());
    setPendingWallpaperFile(file);
  }

  async function applyCroppedWallpaper(croppedFile: File) {
    if (!client) {
      setError("Dịch vụ chat chưa được cấu hình.");
      return;
    }
    const previousPath = preferences.wallpaper_path ?? null;
    const nextPath = `${conversation.id}/${currentUserId}/${crypto.randomUUID()}/${crypto.randomUUID()}`;
    setIsSavingWallpaper(true);
    setError(null);
    setNotice(null);
    try {
      const { error: uploadError } = await client.storage
        .from(CHAT_ATTACHMENT_BUCKET)
        .upload(nextPath, croppedFile, {
          contentType: croppedFile.type || "image/webp",
          upsert: false,
        });
      if (uploadError) throw uploadError;

      const { data: signed, error: signedError } = await client.storage
        .from(CHAT_ATTACHMENT_BUCKET)
        .createSignedUrl(nextPath, 60 * 60);
      if (signedError || !signed?.signedUrl) {
        throw signedError ?? new Error("Không tạo được liên kết ảnh.");
      }

      const saved = await savePreferences({
        wallpaper_path: nextPath,
        wallpaper_url: signed.signedUrl,
      });
      if (!saved) {
        await client.storage.from(CHAT_ATTACHMENT_BUCKET).remove([nextPath]);
        return;
      }

      setPendingWallpaperFile(null);
      setNotice("Đã cập nhật ảnh nền đoạn chat.");
      if (previousPath && previousPath !== nextPath) {
        void client.storage.from(CHAT_ATTACHMENT_BUCKET).remove([previousPath]);
      }
    } catch (uploadError) {
      await client.storage.from(CHAT_ATTACHMENT_BUCKET).remove([nextPath]);
      setError(uploadError instanceof Error ? uploadError.message : "Không lưu được ảnh nền.");
    } finally {
      setIsSavingWallpaper(false);
    }
  }

  async function removeWallpaper() {
    if (isSavingWallpaper || (!preferences.wallpaper_path && !preferences.wallpaper_url)) return;
    const previousPath = preferences.wallpaper_path ?? null;
    setIsSavingWallpaper(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await savePreferences({
        wallpaper_path: null,
        wallpaper_url: null,
      });
      if (!saved) return;
      setNotice("Đã gỡ ảnh nền đoạn chat.");
      if (client && previousPath) {
        void client.storage.from(CHAT_ATTACHMENT_BUCKET).remove([previousPath]);
      }
    } finally {
      setIsSavingWallpaper(false);
    }
  }

  async function selectTheme(themeId: ConversationThemeId) {
    if (isSavingTheme) return;
    setError(null);
    setNotice(null);
    if (normalizeConversationTheme(preferences.theme) === themeId) return;
    setIsSavingTheme(true);
    try {
      if (await savePreferences({ theme: themeId })) {
        const selected = getConversationTheme(themeId);
        setNotice(`Đã đổi chủ đề sang ${selected.label}.`);
      }
    } finally {
      setIsSavingTheme(false);
    }
  }

  async function saveName() {
    if (isGroup && !isGroupAdmin) {
      setError("Chỉ quản trị viên mới có thể đổi tên nhóm.");
      return;
    }
    const cleanName = draftName.trim();
    const maxLength = isGroup ? 80 : 40;
    if (!isGroup && cleanName.length === 0) {
      await clearDirectNickname();
      return;
    }
    if (cleanName.length < 2 || cleanName.length > maxLength) {
      setError(isGroup
        ? "Tên nhóm cần dài từ 2 đến 80 ký tự."
        : "Biệt danh cần dài từ 2 đến 40 ký tự.");
      return;
    }
    setIsSavingName(true);
    setError(null);
    setNotice(null);
    try {
      if (isGroup) {
        if (!client) throw new Error("Dịch vụ chat chưa được cấu hình.");
        const { error: saveError } = await client.rpc("update_conversation_profile", {
          p_conversation_id: conversation.id,
          p_title: cleanName,
          p_avatar_path: null,
          p_clear_avatar: false,
        });
        if (saveError) throw saveError;
        onConversationChange({ title: cleanName });
      } else {
        if (!(await savePreferences({ nickname: cleanName }))) return;
        setNotice("Đã cập nhật biệt danh.");
      }
      setIsEditingName(false);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Không lưu được tên đoạn chat.");
    } finally {
      setIsSavingName(false);
    }
  }

  async function clearDirectNickname() {
    if (isGroup) return;
    setIsSavingName(true);
    setError(null);
    setNotice(null);
    try {
      if (await savePreferences({ nickname: null })) {
        setDraftName("");
        setIsEditingName(false);
        setNotice("Đã gỡ biệt danh.");
      }
    } finally {
      setIsSavingName(false);
    }
  }

  async function changeGroupPhoto(file: File) {
    if (!isGroup) return;
    if (!isGroupAdmin) {
      setError("Chỉ quản trị viên mới có thể thay đổi ảnh nhóm.");
      return;
    }
    if (!client) {
      setError("Dịch vụ chat chưa được cấu hình.");
      return;
    }
    if (!file.type.startsWith("image/") || file.size > 5 * 1024 * 1024) {
      setError("Ảnh cần đúng định dạng hình và không quá 5 MB.");
      return;
    }
    const path = `${conversation.id}/${currentUserId}/${crypto.randomUUID()}/${crypto.randomUUID()}`;
    setIsUploadingPhoto(true);
    setError(null);
    setNotice(null);
    try {
      const { error: uploadError } = await client.storage
        .from(CHAT_ATTACHMENT_BUCKET)
        .upload(path, file, { contentType: file.type, upsert: false });
      if (uploadError) throw uploadError;

      const { data: signed, error: signedError } = await client.storage
        .from(CHAT_ATTACHMENT_BUCKET)
        .createSignedUrl(path, 60 * 60);
      if (signedError || !signed?.signedUrl) throw signedError ?? new Error("Không tạo được liên kết ảnh.");

      const { error: updateError } = await client.rpc("update_conversation_profile", {
        p_conversation_id: conversation.id,
        p_title: null,
        p_avatar_path: path,
        p_clear_avatar: false,
      });
      if (updateError) throw updateError;
      onConversationChange({ avatar_path: path, avatar_url: signed.signedUrl });
      setNotice("Đã cập nhật ảnh đoạn chat.");
    } catch (uploadError) {
      await client.storage.from(CHAT_ATTACHMENT_BUCKET).remove([path]);
      setError(uploadError instanceof Error ? uploadError.message : "Không cập nhật được ảnh.");
    } finally {
      setIsUploadingPhoto(false);
    }
  }

  const normalizedSearch = search.trim();
  const searchProfiles = useMemo(() => {
    const profiles = new Map<string, UserProfile>();
    if (currentUserProfile) profiles.set(currentUserProfile.id, currentUserProfile);
    if (conversation.participant?.id) profiles.set(conversation.participant.id, conversation.participant);
    for (const member of conversation.members ?? []) profiles.set(member.id, member);
    return profiles;
  }, [conversation.members, conversation.participant, currentUserProfile]);
  useEffect(() => {
    if (rightPanelView !== "search") return;
    if (!normalizedSearch) return;

    let active = true;
    const timeoutId = window.setTimeout(() => {
      async function searchConversationMessages() {
        setIsSearchingMessages(true);
        setSearchError(null);
        try {
          if (!client) throw new Error("Search unavailable");
          const escapedTerm = normalizedSearch.replace(/[\\%_]/g, "\\$&");
          const buildSearchQuery = (fields: string, filterViewOnce: boolean) => {
            const base = client
              .from("messages")
              .select(fields, { count: "exact" })
              .eq("conversation_id", conversation.id)
              .is("recalled_at", null)
              .ilike("body", `%${escapedTerm}%`);
            const q = filterViewOnce ? base.eq("is_view_once", false) : base;
            return (conversation.clearedAt ? q.gt("created_at", conversation.clearedAt) : q)
              .order("created_at", { ascending: false })
              .limit(searchResultLimit);
          };
          const [initialMessageResult, hiddenResult] = await Promise.all([
            buildSearchQuery("id, conversation_id, sender_id, body, created_at, is_spoiler, is_view_once", true),
            client
              .from("message_hidden_for_users")
              .select("message_id")
              .eq("conversation_id", conversation.id)
              .eq("user_id", currentUserId),
          ]);
          if (!active) return;
          let messageResult = initialMessageResult;
          if (
            messageResult.error &&
            (messageResult.error.code === "42703" || messageResult.error.code === "PGRST204")
          ) {
            messageResult = await buildSearchQuery("id, conversation_id, sender_id, body, created_at", false);
            if (!active) return;
          }
          if (messageResult.error) throw messageResult.error;
          if (hiddenResult.error) throw hiddenResult.error;

          const hiddenMessageIds = new Set((hiddenResult.data ?? []).map((row) => row.message_id as string));
          const foundMessages = ((messageResult.data ?? []) as unknown as MessageSearchResult["message"][])
            .filter((message) => !hiddenMessageIds.has(message.id));
          setSearchResultCount(messageResult.count ?? foundMessages.length);
          const missingSenderIds = [...new Set(
            foundMessages.flatMap((message) => message.sender_id ? [message.sender_id] : []),
          )].filter((senderId) => !searchProfiles.has(senderId));
          const senderProfiles = new Map(searchProfiles);
          if (missingSenderIds.length > 0) {
            const { data: profiles, error: profilesError } = await client
              .from("profiles")
              .select("id, username, display_name, avatar_url")
              .in("id", missingSenderIds);
            if (!active) return;
            if (profilesError) throw profilesError;
            for (const profile of profiles ?? []) senderProfiles.set(profile.id, profile as UserProfile);
          }

          setSearchResults(foundMessages.map((message) => ({
            message,
            sender: message.sender_id ? senderProfiles.get(message.sender_id) ?? null : null,
          })));
        } catch {
          if (active) {
            setSearchResults([]);
            setSearchResultCount(0);
            setSearchError("Không tải được kết quả tìm kiếm. Hãy thử lại.");
          }
        } finally {
          if (active) setIsSearchingMessages(false);
        }
      }

      void searchConversationMessages();
    }, 300);

    return () => {
      active = false;
      window.clearTimeout(timeoutId);
    };
  }, [client, conversation.clearedAt, conversation.id, currentUserId, normalizedSearch, rightPanelView, searchProfiles, searchResultLimit, searchRetry]);
  useEffect(() => {
    if (rightPanelView !== "search") return;
    const frameId = window.requestAnimationFrame(() => searchInputRef.current?.focus({ preventScroll: true }));
    return () => window.cancelAnimationFrame(frameId);
  }, [rightPanelView]);
  useEffect(() => {
    if (rightPanelView === "main") return;
    function handlePanelEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setRightPanelView("main");
        setSearch("");
        setSearchResults([]);
        setSearchResultCount(0);
        setSearchResultLimit(100);
        setIsSearchingMessages(false);
        setSearchError(null);
      }
    }
    window.addEventListener("keydown", handlePanelEscape);
    return () => window.removeEventListener("keydown", handlePanelEscape);
  }, [rightPanelView]);

  const messagesById = useMemo(
    () => new Map(messages.map((message) => [message.id, message])),
    [messages],
  );
  const sortedPinnedMessages = useMemo(
    () => [...pinnedMessages].sort((first, second) => Date.parse(second.created_at) - Date.parse(first.created_at)),
    [pinnedMessages],
  );
  const sharedAttachments = useMemo(
    () => messages.flatMap((message) =>
      message.recalled_at || message.is_view_once || (message.is_spoiler && !message.spoiler_revealed)
        ? []
        : (message.attachments ?? [])
            .filter((attachment) => !attachment.recalled_at)
            .map((attachment) => ({ attachment, messageId: message.id, createdAt: message.created_at })),
    ),
    [messages],
  );
  const mediaItems = useMemo(
    () => sharedAttachments.filter(({ attachment }) =>
      attachment.file_kind === "image" || isVideoAttachment(attachment),
    ),
    [sharedAttachments],
  );
  const fileItems = useMemo(
    () => sharedAttachments.filter(({ attachment }) =>
      attachment.file_kind !== "image" &&
      !isVideoAttachment(attachment),
    ),
    [sharedAttachments],
  );
  const sharedLinks = useMemo(() => {
    const linkPattern = /(https?:\/\/[^\s<>"{}|\\^`[\]]+|www\.[^\s<>"{}|\\^`[\]]+)/gi;
    return messages.flatMap((message) => {
      if (message.recalled_at || message.is_view_once || (message.is_spoiler && !message.spoiler_revealed)) return [];
      const links = message.body.match(linkPattern) ?? [];
      return links.map((url) => ({
        url,
        messageId: message.id,
        senderId: message.sender_id,
        createdAt: message.created_at,
      }));
    });
  }, [messages]);
  const displayName = isGroup
    ? conversation.title ?? "Nhóm trò chuyện"
    : preferences.nickname || conversation.participant.display_name;
  const displayAvatar = isGroup
    ? conversation.avatar_url ?? conversation.participant.avatar_url
    : preferences.avatar_url || conversation.avatar_url || conversation.participant.avatar_url;
  const directPeerPresence = !isGroup && conversation.participant?.id
    ? getPresenceForUser(presenceByUserId, presenceSynced, conversation.participant.id)
    : null;
  const resolvedMemberCount = conversation.memberCount ?? members.length;
  const activeTheme = getConversationTheme(preferences.theme);

  function renderThemePickerSection() {
    return (
      <>
        <button
          aria-expanded={isThemePickerOpen}
          className="flex min-h-11 w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          onClick={() => {
            setIsThemePickerOpen((open) => !open);
            setError(null);
          }}
          type="button"
        >
          <span
            aria-hidden="true"
            className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)]"
          >
            <span
              className="grid size-5 place-items-center rounded-full"
              style={{ backgroundColor: activeTheme.bubbleColor }}
            >
              <span
                className="size-2 rounded-full"
                style={{ backgroundColor: activeTheme.accentColor }}
              />
            </span>
          </span>
          <span className="min-w-0 flex-1">
            <span className="block"><LocalizedText text={"Đổi chủ đề"} /></span>
            <span className="block truncate text-xs font-normal text-[var(--text-secondary)]">
              {activeTheme.label}
            </span>
          </span>
          <Icon
            className={`size-4 shrink-0 text-[var(--text-secondary)] transition-transform ${isThemePickerOpen ? "rotate-90" : ""}`}
            name="chevron"
          />
        </button>
        {isThemePickerOpen ? (
          <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/55 p-3">
            <div
              aria-hidden="true"
              className="space-y-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--chat-canvas)] p-2.5"
              data-conversation-theme={activeTheme.id}
            >
              <div className="flex justify-start">
                <span className="max-w-[78%] rounded-2xl rounded-bl-sm bg-[var(--message-incoming)] px-2.5 py-1.5 text-xs text-[var(--foreground)]">
                  <LocalizedText text={"Xin chào!"} /></span>
              </div>
              <div className="flex justify-end">
                <span className="max-w-[78%] rounded-2xl rounded-br-sm bg-[var(--message-outgoing)] px-2.5 py-1.5 text-xs font-medium text-[var(--bubble-sent-text)]">
                  <LocalizedText text={"Chủ đề "} />{activeTheme.label}
                </span>
              </div>
            </div>
            <div aria-label={translateCurrentUiText("Chọn chủ đề đoạn chat")} className="space-y-1" role="group">
              {CONVERSATION_THEMES.map((theme) => {
                const isSelected = activeTheme.id === theme.id;
                return (
                  <button
                    aria-pressed={isSelected}
                    className={`flex min-h-11 w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60 ${
                      isSelected
                        ? "bg-[var(--active-surface)] text-[var(--foreground)]"
                        : "text-[var(--foreground)] hover:bg-[var(--surface-hover)]"
                    }`}
                    disabled={isSavingTheme}
                    key={theme.id}
                    onClick={() => void selectTheme(theme.id)}
                    type="button"
                  >
                    <span
                      aria-hidden="true"
                      className="grid size-7 shrink-0 place-items-center rounded-full"
                      style={{ backgroundColor: theme.bubbleColor }}
                    >
                      <span
                        className="size-2.5 rounded-full"
                        style={{ backgroundColor: theme.accentColor }}
                      />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{theme.label}</span>
                      <span className="block text-[11px] text-[var(--text-secondary)]">
                        {theme.description}
                      </span>
                    </span>
                    {isSelected ? (
                      <Icon className="size-4 shrink-0 text-[var(--accent)]" name="check" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
        <input
          ref={wallpaperInputRef}
          accept="image/*"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.currentTarget.value = "";
            handleWallpaperFileSelected(file);
          }}
          type="file"
        />
        <button
          className="flex min-h-11 w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
          disabled={isSavingWallpaper}
          onClick={openWallpaperPicker}
          type="button"
        >
          <span
            aria-hidden="true"
            className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-full bg-[var(--surface-elevated)] text-[var(--text-secondary)]"
          >
            {preferences.wallpaper_url ? (
              // eslint-disable-next-line @next/next/no-img-element -- Pre-signed Supabase Storage image URL
              <img
                alt={translateCurrentUiText("Xem trước ảnh nền")}
                className="size-full object-cover"
                src={preferences.wallpaper_url}
              />
            ) : (
              <Icon className="size-4" name="image" />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block"><LocalizedText text={"Ảnh nền đoạn chat"} /></span>
            <span className="block truncate text-xs font-normal text-[var(--text-secondary)]">
              {preferences.wallpaper_url
                ? <LocalizedText text={"Đã đặt ảnh nền"} />
                : <LocalizedText text={"Chưa đặt"} />}
            </span>
          </span>
          <Icon className="size-4 shrink-0 text-[var(--text-secondary)]" name="edit" />
        </button>
        {preferences.wallpaper_url ? (
          <div className="flex flex-wrap items-center gap-2 px-2.5 pb-1">
            <button
              className="min-h-8 rounded-lg bg-[var(--surface-elevated)] px-2.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-input)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
              disabled={isSavingWallpaper}
              onClick={openWallpaperPicker}
              type="button"
            >
              <LocalizedText text={"Đổi ảnh nền"} />
            </button>
            <button
              className="min-h-8 rounded-lg bg-[var(--status-error)]/12 px-2.5 text-xs font-medium text-[var(--status-error)] transition-colors hover:bg-[var(--status-error)]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
              disabled={isSavingWallpaper}
              onClick={() => void removeWallpaper()}
              type="button"
            >
              <LocalizedText text={"Gỡ ảnh nền"} />
            </button>
          </div>
        ) : null}
      </>
    );
  }

  const panelTitle: Record<RightPanelView, string> = {
    main: "Thông tin đoạn chat",
    search: "Tìm kiếm",
    pinned: "Tin nhắn đã ghim",
    bookmarks: "Tin nhắn đã đánh dấu",
    customize: "Tùy chỉnh đoạn chat",
    members: `Thành viên (${members.length})`,
    "join-requests": `Yêu cầu tham gia (${pendingJoinRequests.length})`,
    media: "File phương tiện, file và liên kết",
    privacy: "Quyền riêng tư & hỗ trợ",
  };

  return (
    <>
      <button
        aria-label={translateCurrentUiText("Đóng bảng thông tin đoạn chat")}
        className="absolute inset-0 z-40 bg-[var(--overlay-backdrop)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)] xl:hidden"
        onClick={onClose}
        type="button"
      />
      <aside
        aria-label={translateCurrentUiText("Thông tin và tùy chỉnh đoạn chat")}
        className="right-panel-shell absolute inset-y-0 right-0 z-50 flex h-full min-h-0 w-full max-w-[360px] flex-col overflow-hidden border-l border-[var(--border-subtle)] bg-[var(--surface-panel)] shadow-2xl max-xl:w-[min(420px,100%)] max-xl:max-w-full xl:relative xl:inset-auto xl:z-auto xl:w-[340px] xl:max-w-[34vw] xl:shrink-0 xl:rounded-none xl:border-y-0 xl:border-r-0 xl:shadow-none"
      >
      <header className="relative z-10 flex min-h-14 shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3 py-2">
        {rightPanelView !== "main" ? (
          <button
            aria-label={translateCurrentUiText("Quay lại thông tin đoạn chat")}
            className="grid size-10 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            onClick={() => {
              setRightPanelView("main");
              setSearch("");
              setSearchResults([]);
              setSearchResultCount(0);
              setSearchResultLimit(100);
              setIsSearchingMessages(false);
              setSearchError(null);
            }}
            type="button"
          >
            <Icon className="size-5" name="back" />
          </button>
        ) : null}
        <h2 className="min-w-0 flex-1 truncate text-base font-semibold text-[var(--foreground)]">{panelTitle[rightPanelView]}</h2>
        {rightPanelView === "members" && isGroup && !isGroupDissolved ? (
          <button
            aria-label={translateCurrentUiText("Thêm thành viên")}
            className="grid size-10 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            onClick={() => {
              setError(null);
              setIsAddMembersOpen(true);
            }}
            title={translateCurrentUiText("Thêm thành viên")}
            type="button"
          >
            <Icon className="size-5" name="user-plus" />
          </button>
        ) : null}
        <button
          aria-label={translateCurrentUiText("Đóng bảng thông tin đoạn chat")}
          className="grid size-10 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          onClick={onClose}
          type="button"
        >
          <Icon className="size-5" name="close" />
        </button>
      </header>

      <div className="chat-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-6">
        {rightPanelView === "main" ? (
          <div className="right-panel-view">
        <div className="flex flex-col items-center text-center">
          {isSavedConversation ? (
            <span className="grid size-24 place-items-center rounded-full bg-[var(--accent)]/15 text-[var(--accent)]">
              <Icon className="size-9" name="bookmark" />
            </span>
          ) : !isGroup && onOpenPeerProfile ? (
            <button
              aria-label={displayName}
              className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={() => onOpenPeerProfile(conversation.participant)}
              type="button"
            >
              <ConversationAvatar
                className="size-24 text-3xl"
                isGroup={false}
                memberCount={resolvedMemberCount}
                members={members}
                profile={{ ...conversation.participant, display_name: displayName, avatar_url: displayAvatar }}
              />
            </button>
          ) : (
            <ConversationAvatar
              className="size-24 text-3xl"
              isGroup={isGroup}
              memberCount={resolvedMemberCount}
              members={members}
              profile={{ ...conversation.participant, display_name: displayName, avatar_url: displayAvatar }}
            />
          )}
          <h3 className="mt-3 max-w-full truncate text-lg font-bold text-[var(--foreground)]">{displayName}</h3>
          {isGroup ? (
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              {isGroupDissolved ? `Nhóm đã giải tán · ${resolvedMemberCount} thành viên` : `${resolvedMemberCount} thành viên`}
            </p>
          ) : isPresenceVisibleStatus(directPeerPresence) ? (
            <PresenceLabel
              className="mt-0.5 text-xs text-[var(--text-secondary)]"
              presence={directPeerPresence}
            />
          ) : null}

          <div className="mt-5 mb-[10px] flex gap-5">
            <button
              className="flex w-20 flex-col items-center gap-2 text-xs text-[var(--text-secondary)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
              disabled={isSavingMute}
              onClick={() => void handleMuteButtonClick()}
              type="button"
            >
              <span className="grid size-12 place-items-center rounded-full bg-[var(--surface-elevated)]">
                <Icon className="size-5" name={isMuted ? "bell-off" : "bell"} />
              </span>
              <span>{isMuted ? translateCurrentUiText("Bật thông báo") : translateCurrentUiText("Tắt thông báo")}</span>
            </button>
            <button
              className="flex w-20 flex-col items-center gap-2 text-xs text-[var(--text-secondary)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={() => {
                setSearch("");
                setSearchResults([]);
                setSearchResultCount(0);
                setSearchResultLimit(100);
                setSearchError(null);
                setIsSearchingMessages(false);
                setRightPanelView("search");
              }}
              type="button"
            >
              <span className="grid size-12 place-items-center rounded-full bg-[var(--surface-elevated)]">
                <Icon className="size-5" name="search" />
              </span>
              <span><LocalizedText text={"Tìm kiếm"} /></span>
            </button>
            {isGroup && !isGroupDissolved ? (
              <button
                className="flex w-20 flex-col items-center gap-2 text-xs text-[var(--text-secondary)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={() => {
                  setError(null);
                  setIsAddMembersOpen(true);
                }}
                type="button"
              >
                <span className="grid size-12 place-items-center rounded-full bg-[var(--surface-elevated)]">
                  <Icon className="size-5" name="user-plus" />
                </span>
                <span><LocalizedText text={"Thêm thành viên"} /></span>
              </button>
            ) : null}
          </div>
        </div>
            <div className="space-y-1 border-t border-[var(--border-subtle)] pt-3">
              {!isGroup && !isSavedConversation && blockStatus === "none" ? (
                friendRelationship?.state === "friends" ? (
                  <div className="flex min-h-12 w-full items-center gap-3 rounded-xl px-2.5 py-1.5">
                    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--accent)]/15 text-[var(--accent)]">
                      <Icon className="size-4" name="user-check" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-[var(--foreground)]">
                        <LocalizedText text={"Bạn bè"} />
                      </span>
                      <span className="block text-xs text-[var(--text-secondary)]">
                        <LocalizedText text={"Đã kết bạn trên Haloo"} />
                      </span>
                    </div>
                    {onUnfriendUser ? (
                      <button
                        className="min-h-8 shrink-0 rounded-lg bg-[var(--surface-elevated)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--status-error)]/12 hover:text-[var(--status-error)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
                        disabled={isSavingFriendAction}
                        onClick={() => {
                          setConfirmActionError(null);
                          setPendingConfirmAction("unfriend");
                        }}
                        type="button"
                      >
                        <LocalizedText text={"Hủy kết bạn"} />
                      </button>
                    ) : null}
                  </div>
                ) : friendRelationship?.state === "incoming_pending" && friendRelationship.record ? (
                  <div className="rounded-xl bg-[var(--surface-elevated)] p-3">
                    <p className="text-xs font-medium text-[var(--foreground)]">
                      <LocalizedText text={"Đã gửi cho bạn lời mời kết bạn"} />
                    </p>
                    <div className="mt-2 flex items-center gap-2">
                      <button
                        className="min-h-8 flex-1 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
                        disabled={isSavingFriendAction || !onRespondFriendRequest}
                        onClick={() => {
                          if (!onRespondFriendRequest || !friendRelationship.record || isSavingFriendAction) return;
                          setIsSavingFriendAction(true);
                          setError(null);
                          setNotice(null);
                          void onRespondFriendRequest(friendRelationship.record.id, "accept")
                            .then((res) => {
                              if (res.error) setError(res.error);
                              else setNotice(translateCurrentUiText("Đã chấp nhận lời mời kết bạn."));
                            })
                            .finally(() => setIsSavingFriendAction(false));
                        }}
                        type="button"
                      >
                        <LocalizedText text={"Chấp nhận"} />
                      </button>
                      <button
                        className="min-h-8 flex-1 rounded-lg bg-[var(--surface-panel)] px-3 text-xs font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
                        disabled={isSavingFriendAction || !onRespondFriendRequest}
                        onClick={() => {
                          if (!onRespondFriendRequest || !friendRelationship.record || isSavingFriendAction) return;
                          setIsSavingFriendAction(true);
                          setError(null);
                          setNotice(null);
                          void onRespondFriendRequest(friendRelationship.record.id, "decline")
                            .then((res) => {
                              if (res.error) setError(res.error);
                              else setNotice(translateCurrentUiText("Đã từ chối lời mời kết bạn."));
                            })
                            .finally(() => setIsSavingFriendAction(false));
                        }}
                        type="button"
                      >
                        <LocalizedText text={"Từ chối"} />
                      </button>
                    </div>
                  </div>
                ) : friendRelationship?.state === "outgoing_pending" ? (
                  <div className="flex min-h-12 w-full items-center gap-3 rounded-xl px-2.5 py-1.5">
                    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)] text-[var(--text-secondary)]">
                      <Icon className="size-4" name="user-plus" />
                    </span>
                    <span className="min-w-0 flex-1 text-sm font-medium text-[var(--foreground)]">
                      <LocalizedText text={"Đã gửi lời mời kết bạn"} />
                    </span>
                    {onCancelFriendRequest ? (
                      <button
                        className="min-h-8 shrink-0 rounded-lg bg-[var(--surface-elevated)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
                        disabled={isSavingFriendAction}
                        onClick={() => {
                          if (isSavingFriendAction) return;
                          setIsSavingFriendAction(true);
                          setError(null);
                          setNotice(null);
                          void onCancelFriendRequest(conversation.participant.id)
                            .then((res) => {
                              if (res.error) setError(res.error);
                              else setNotice(translateCurrentUiText("Đã hủy lời mời kết bạn."));
                            })
                            .finally(() => setIsSavingFriendAction(false));
                        }}
                        type="button"
                      >
                        <LocalizedText text={"Hủy lời mời"} />
                      </button>
                    ) : null}
                  </div>
                ) : onSendFriendRequest ? (
                  <button
                    className="flex min-h-12 w-full items-center gap-3 rounded-xl px-2.5 text-left transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
                    disabled={isSavingFriendAction}
                    onClick={() => {
                      if (isSavingFriendAction) return;
                      setIsSavingFriendAction(true);
                      setError(null);
                      setNotice(null);
                      void onSendFriendRequest(conversation.participant.id)
                        .then((res) => {
                          if (res.error) setError(res.error);
                          else setNotice(translateCurrentUiText("Đã gửi lời mời kết bạn."));
                        })
                        .finally(() => setIsSavingFriendAction(false));
                    }}
                    type="button"
                  >
                    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--accent)]/15 text-[var(--accent)]">
                      <Icon className="size-4" name="user-plus" />
                    </span>
                    <span className="min-w-0 flex-1 text-sm font-medium text-[var(--foreground)]">
                      <LocalizedText text={"Kết bạn"} />
                    </span>
                  </button>
                ) : null
              ) : null}
              <button className="flex min-h-12 w-full items-center gap-3 rounded-xl px-2.5 text-left transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" onClick={() => setRightPanelView("pinned")} type="button">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)]"><Icon className="size-4" name="pin" /></span>
                <span className="min-w-0 flex-1 text-sm font-medium text-[var(--foreground)]"><LocalizedText text={"Tin nhắn đã ghim"} /></span>
                <span className="text-xs tabular-nums text-[var(--text-secondary)]">{pinnedMessages.length}</span>
                <Icon className="size-4 shrink-0 text-[var(--text-secondary)]" name="chevron" />
              </button>
              <button className="flex min-h-12 w-full items-center gap-3 rounded-xl px-2.5 text-left transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" onClick={() => setRightPanelView("bookmarks")} type="button">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)]"><Icon className="size-4" name="bookmark" /></span>
                <span className="min-w-0 flex-1 text-sm font-medium text-[var(--foreground)]"><LocalizedText text={"Tin nhắn đã đánh dấu"} /></span>
                <span className="text-xs tabular-nums text-[var(--text-secondary)]">{bookmarkedMessages.length}</span>
                <Icon className="size-4 shrink-0 text-[var(--text-secondary)]" name="chevron" />
              </button>
              <button className="flex min-h-12 w-full items-center gap-3 rounded-xl px-2.5 text-left transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" onClick={() => setRightPanelView("customize")} type="button">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)]"><Icon className="size-4" name="appearance" /></span>
                <span className="min-w-0 flex-1 text-sm font-medium text-[var(--foreground)]"><LocalizedText text={"Tùy chỉnh đoạn chat"} /></span>
                <Icon className="size-4 shrink-0 text-[var(--text-secondary)]" name="chevron" />
              </button>
              <button className="flex min-h-12 w-full items-center gap-3 rounded-xl px-2.5 text-left transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" onClick={() => { setActiveSharedTab("media"); setRightPanelView("media"); }} type="button">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)]"><Icon className="size-4" name="image-stack" /></span>
                <span className="min-w-0 flex-1 text-sm font-medium text-[var(--foreground)]"><LocalizedText text={"File phương tiện, file và liên kết"} /></span>
                <Icon className="size-4 shrink-0 text-[var(--text-secondary)]" name="chevron" />
              </button>
              {isGroup ? (
                <button className="flex min-h-12 w-full items-center gap-3 rounded-xl px-2.5 text-left transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" onClick={() => setRightPanelView("members")} type="button">
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)]"><Icon className="size-4" name="users" /></span>
                  <span className="min-w-0 flex-1 text-sm font-medium text-[var(--foreground)]"><LocalizedText text={"Thành viên trong đoạn chat"} /></span>
                  <span className="text-xs tabular-nums text-[var(--text-secondary)]">{members.length}</span>
                  <Icon className="size-4 shrink-0 text-[var(--text-secondary)]" name="chevron" />
                </button>
              ) : null}
              {isGroup && !isGroupDissolved ? (
                <div className="flex min-h-12 items-center gap-3 rounded-xl px-2.5 py-2">
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)] text-[var(--foreground)]">
                    <Icon className="size-4" name="user-check" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-[var(--foreground)]">
                      <LocalizedText text={"Duyệt thành viên"} />
                    </span>
                    <span className="block text-xs text-[var(--text-secondary)]">
                      <LocalizedText
                        text={
                          conversation.require_member_approval
                            ? "Cần quản trị viên phê duyệt thành viên mới"
                            : "Mọi thành viên có thể thêm người ngay"
                        }
                      />
                    </span>
                  </span>
                  {isGroupAdmin || isGroupCreator ? (
                    <button
                      aria-checked={Boolean(conversation.require_member_approval)}
                      aria-label={translateCurrentUiText("Duyệt thành viên")}
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50 ${
                        conversation.require_member_approval
                          ? "border-[var(--accent)] bg-[var(--accent)]"
                          : "border-[var(--border-subtle)] bg-[var(--surface-input)]"
                      }`}
                      disabled={isSavingMemberApproval || !onToggleMemberApproval}
                      onClick={() => {
                        if (isSavingMemberApproval || !onToggleMemberApproval) return;
                        setIsSavingMemberApproval(true);
                        setError(null);
                        setNotice(null);
                        void onToggleMemberApproval(
                          conversation.id,
                          !Boolean(conversation.require_member_approval),
                        )
                          .then((res) => {
                            if (res.error) setError(res.error);
                          })
                          .finally(() => setIsSavingMemberApproval(false));
                      }}
                      role="switch"
                      type="button"
                    >
                      <span
                        className={`pointer-events-none inline-block size-4 rounded-full bg-white shadow transition-transform ${
                          conversation.require_member_approval ? "translate-x-5" : "translate-x-1"
                        }`}
                      />
                    </button>
                  ) : (
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                        conversation.require_member_approval
                          ? "bg-[var(--accent)]/15 text-[var(--accent)]"
                          : "bg-[var(--surface-elevated)] text-[var(--text-secondary)]"
                      }`}
                    >
                      <LocalizedText text={conversation.require_member_approval ? "Đang bật" : "Đang tắt"} />
                    </span>
                  )}
                </div>
              ) : null}
              {isGroup &&
              !isGroupDissolved &&
              (isGroupAdmin || isGroupCreator) &&
              (pendingJoinRequests.length > 0 || conversation.require_member_approval) ? (
                <button
                  className="flex min-h-12 w-full items-center gap-3 rounded-xl px-2.5 text-left transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                  onClick={() => setRightPanelView("join-requests")}
                  type="button"
                >
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)]">
                    <Icon className="size-4" name="user-plus" />
                  </span>
                  <span className="min-w-0 flex-1 text-sm font-medium text-[var(--foreground)]">
                    <LocalizedText text={"Yêu cầu tham gia"} />
                  </span>
                  {pendingJoinRequests.length > 0 ? (
                    <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-[var(--accent)] px-1.5 text-[11px] font-semibold tabular-nums text-[var(--accent-foreground)]">
                      {pendingJoinRequests.length}
                    </span>
                  ) : (
                    <span className="text-xs tabular-nums text-[var(--text-secondary)]">0</span>
                  )}
                  <Icon className="size-4 shrink-0 text-[var(--text-secondary)]" name="chevron" />
                </button>
              ) : null}
              {onSetArchived ? (
                <button
                  className="flex min-h-12 w-full items-center gap-3 rounded-xl px-2.5 text-left transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
                  disabled={isSavingArchive}
                  onClick={() => {
                    if (isSavingArchive) return;
                    setIsSavingArchive(true);
                    setError(null);
                    setNotice(null);
                    const nextArchived = !isArchived;
                    void onSetArchived(conversation.id, nextArchived)
                      .then((res) => {
                        if (res.error) setError(res.error);
                        else {
                          setNotice(
                            nextArchived
                              ? translateCurrentUiText("Đã lưu trữ đoạn chat và tự động tắt thông báo.")
                              : translateCurrentUiText("Đã bỏ lưu trữ đoạn chat."),
                          );
                        }
                      })
                      .finally(() => setIsSavingArchive(false));
                  }}
                  type="button"
                >
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)]">
                    <Icon className="size-4" name="archive" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-[var(--foreground)]">
                      {isArchived ? translateCurrentUiText("Bỏ lưu trữ đoạn chat") : translateCurrentUiText("Lưu trữ đoạn chat")}
                    </span>
                    <span className="block text-xs text-[var(--text-secondary)]">
                      {isArchived ? translateCurrentUiText("Đưa trở lại danh sách Đoạn chat") : translateCurrentUiText("Ẩn khỏi danh sách chính và tắt thông báo")}
                    </span>
                  </span>
                </button>
              ) : null}
              <button className="flex min-h-12 w-full items-center gap-3 rounded-xl px-2.5 text-left transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" onClick={() => setRightPanelView("privacy")} type="button">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)]"><Icon className="size-4" name="shield" /></span>
                <span className="min-w-0 flex-1 text-sm font-medium text-[var(--foreground)]"><LocalizedText text={"Quyền riêng tư & hỗ trợ"} /></span>
                <Icon className="size-4 shrink-0 text-[var(--text-secondary)]" name="chevron" />
              </button>
            </div>
          </div>
        ) : null}

        {rightPanelView === "search" ? (
          <section aria-label={translateCurrentUiText("Tìm trong tin nhắn")} className="right-panel-view pb-4">
            <div className="flex items-center gap-2">
              <Icon className="size-5 shrink-0 text-[var(--text-secondary)]" name="search" />
              <label className="sr-only" htmlFor="conversation-search"><LocalizedText text={"Tìm kiếm trong cuộc trò chuyện"} /></label>
              <input
                ref={searchInputRef}
                className="min-w-0 flex-1 rounded-full bg-[var(--surface-input)] px-3 py-2.5 text-sm text-[var(--foreground)] placeholder:text-[var(--text-muted)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                id="conversation-search"
                onChange={(event) => {
                  setSearch(event.target.value);
                  setIsSearchingMessages(Boolean(event.target.value.trim()));
                  setSearchResults([]);
                  setSearchResultCount(0);
                  setSearchResultLimit(100);
                  setSearchError(null);
                }}
                placeholder={translateCurrentUiText("Tìm kiếm trong cuộc trò chuyện...")}
                value={search}
              />
              {search ? <button aria-label={translateCurrentUiText("Xóa từ khóa")} className="grid size-8 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" onClick={() => { setSearch(""); setSearchResults([]); setSearchResultCount(0); setSearchResultLimit(100); setSearchError(null); setIsSearchingMessages(false); searchInputRef.current?.focus({ preventScroll: true }); }} type="button"><Icon className="size-4" name="close" /></button> : null}
            </div>
            <div aria-live="polite" className="mt-4 flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span>{normalizedSearch ? `${searchResultCount} kết quả` : translateCurrentUiText("Nhập từ khóa để tìm tin nhắn")}</span>
              {isSearchingMessages ? <span className="animate-pulse"><LocalizedText text={"Đang tìm…"} /></span> : null}
            </div>
            {searchError ? (
              <div className="mt-3 rounded-xl bg-[var(--surface-elevated)] p-3 text-sm text-[var(--status-error)]" role="alert">
                <p><LocalizedText text={searchError ?? ""} /></p>
                <button className="mt-2 font-semibold underline underline-offset-2" onClick={() => setSearchRetry((value) => value + 1)} type="button"><LocalizedText text={"Thử lại"} /></button>
              </div>
            ) : normalizedSearch && !isSearchingMessages && searchResults.length === 0 ? (
              <p className="mt-6 text-center text-sm text-[var(--text-secondary)]"><LocalizedText text={"Không tìm thấy tin nhắn phù hợp."} /></p>
            ) : null}
            <div className="mt-2 space-y-1">
              {searchResults.map(({ message, sender }) => (
                <button
                  className="flex min-h-[68px] w-full min-w-0 items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                  key={message.id}
                  onClick={() => onNavigateToMessage(message.id)}
                  type="button"
                >
                  {sender ? <ProfileAvatar className="size-10 shrink-0 text-xs" profile={sender} /> : <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)]"><Icon className="size-4" name="account" /></span>}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-[var(--foreground)]">{message.sender_id === currentUserId ? translateCurrentUiText("Bạn") : sender?.display_name ?? translateCurrentUiText("Thành viên")}</span>
                    <span className="block truncate text-xs text-[var(--text-secondary)]">
                      {message.is_view_once ? translateCurrentUiText("Tin nhắn đọc 1 lần") : message.is_spoiler ? translateCurrentUiText("Tin nhắn che mờ") : <HighlightedMessageText query={normalizedSearch} text={message.body} />}
                    </span>
                  </span>
                  <time className="shrink-0 text-[11px] text-[var(--text-secondary)]" dateTime={message.created_at}>{formatMessageTime(message.created_at)}</time>
                </button>
              ))}
              {searchResults.length < searchResultCount ? (
                <button
                  className="min-h-10 w-full rounded-xl text-sm font-medium text-[var(--accent)] transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50"
                  disabled={isSearchingMessages}
                  onClick={() => {
                    setIsSearchingMessages(true);
                    setSearchResultLimit((limit) => limit + 100);
                  }}
                  type="button"
                >
                  <LocalizedText text={"Tải thêm kết quả"} /></button>
              ) : null}
            </div>
          </section>
        ) : null}

        {rightPanelView === "pinned" ? (
          <section aria-label={translateCurrentUiText("Tin nhắn đã ghim")} className="right-panel-view space-y-1 pb-4">
            {sortedPinnedMessages.length > 0 ? sortedPinnedMessages.map((pin) => {
              const message = messagesById.get(pin.message_id) ?? pin.message;
              const senderId = message?.sender_id ?? null;
              const sender = senderId ? searchProfiles.get(senderId) ?? null : null;
              const folderName = message?.attachments?.find((attachment) => attachment.folder_name)?.folder_name;
              const preview = message?.is_view_once
                ? translateCurrentUiText("Tin nhắn đọc 1 lần")
                : message?.is_spoiler && !message?.spoiler_revealed
                  ? translateCurrentUiText("Tin nhắn che mờ")
                  : folderName
                    ? `${translateCurrentUiText("Thư mục")}: ${folderName}`
                    : message?.body?.trim() || message?.attachments?.[0]?.file_name || translateCurrentUiText("Tệp đính kèm");
              return (
                <div className="flex min-w-0 items-center gap-2 rounded-xl px-2 py-2 transition-colors hover:bg-[var(--surface-elevated)]" key={pin.message_id}>
                  <button className="flex min-w-0 flex-1 items-center gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" onClick={() => onNavigateToMessage(pin.message_id)} type="button">
                    {sender ? <ProfileAvatar className="size-10 shrink-0 text-xs" profile={sender} /> : <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)]"><Icon className="size-4" name="account" /></span>}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-semibold text-[var(--foreground)]">{message?.sender_id === currentUserId ? translateCurrentUiText("Bạn") : sender?.display_name ?? translateCurrentUiText("Thành viên")}</span>
                      <span className="mt-0.5 block truncate text-sm text-[var(--foreground)]"><OpenMojiText text={preview} /></span>
                      <time className="mt-0.5 block text-[11px] text-[var(--text-secondary)]" dateTime={pin.created_at}>{formatMessageTime(pin.created_at)}</time>
                    </span>
                  </button>
                  {onUnpinMessage ? (
                    <button aria-label={translateCurrentUiText("Bỏ ghim tin nhắn")} className="grid size-9 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--status-error)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" onClick={() => onUnpinMessage(pin.message_id)} title={translateCurrentUiText("Bỏ ghim")} type="button">
                      <Icon className="size-4" name="pin" />
                    </button>
                  ) : null}
                </div>
              );
            }) : (
              <div className="py-12 text-center">
                <span className="mx-auto grid size-12 place-items-center rounded-full bg-[var(--surface-elevated)] text-[var(--text-secondary)]"><Icon className="size-5" name="pin" /></span>
                <p className="mt-3 text-sm text-[var(--text-secondary)]"><LocalizedText text={"Chưa có tin nhắn nào được ghim."} /></p>
              </div>
            )}
          </section>
        ) : null}

        {rightPanelView === "bookmarks" ? (
          <section aria-label={translateCurrentUiText("Tin nhắn đã đánh dấu")} className="right-panel-view space-y-1 pb-4">
            {bookmarkedMessages.length > 0 ? bookmarkedMessages.map((bookmark) => {
              const message = messagesById.get(bookmark.message_id) ?? bookmark.message;
              const senderId = message?.sender_id ?? null;
              const sender = senderId ? searchProfiles.get(senderId) ?? null : null;
              const folderName = message?.attachments?.find((attachment) => attachment.folder_name)?.folder_name;
              const preview = message?.recalled_at
                ? translateCurrentUiText("Tin nhắn đã được thu hồi")
                : message?.is_view_once
                  ? translateCurrentUiText("Tin nhắn đọc 1 lần")
                  : message?.is_spoiler && !message?.spoiler_revealed
                    ? translateCurrentUiText("Tin nhắn che mờ")
                    : folderName
                      ? `${translateCurrentUiText("Thư mục")}: ${folderName}`
                      : message?.body?.trim() || message?.attachments?.[0]?.file_name || translateCurrentUiText("Tệp đính kèm");
              return (
                <div className="flex min-w-0 items-center gap-2 rounded-xl px-2 py-2 transition-colors hover:bg-[var(--surface-elevated)]" key={bookmark.message_id}>
                  <button className="flex min-w-0 flex-1 items-center gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" onClick={() => onNavigateToMessage(bookmark.message_id)} type="button">
                    {sender ? <ProfileAvatar className="size-10 shrink-0 text-xs" profile={sender} /> : <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)]"><Icon className="size-4" name="account" /></span>}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-semibold text-[var(--foreground)]">{message?.sender_id === currentUserId ? translateCurrentUiText("Bạn") : sender?.display_name ?? translateCurrentUiText("Thành viên")}</span>
                      <span className="mt-0.5 block truncate text-sm text-[var(--foreground)]"><OpenMojiText text={preview} /></span>
                      <time className="mt-0.5 block text-[11px] text-[var(--text-secondary)]" dateTime={bookmark.created_at}>{formatMessageTime(bookmark.created_at)}</time>
                    </span>
                  </button>
                  {onRemoveBookmark ? (
                    <button aria-label={translateCurrentUiText("Bỏ đánh dấu tin nhắn")} className="grid size-9 shrink-0 place-items-center rounded-full text-[var(--accent)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--status-error)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" onClick={() => void onRemoveBookmark(bookmark.message_id)} title={translateCurrentUiText("Bỏ đánh dấu")} type="button">
                      <Icon className="size-4" name="bookmark-filled" />
                    </button>
                  ) : null}
                </div>
              );
            }) : (
              <div className="py-12 text-center">
                <span className="mx-auto grid size-12 place-items-center rounded-full bg-[var(--surface-elevated)] text-[var(--text-secondary)]"><Icon className="size-5" name="bookmark" /></span>
                <p className="mt-3 text-sm text-[var(--text-secondary)]"><LocalizedText text={"Chưa có tin nhắn nào được đánh dấu."} /></p>
              </div>
            )}
          </section>
        ) : null}

        <div className="flex flex-col gap-1">

          {rightPanelView === "customize" ? (
          <section className="right-panel-view pb-4">
            <div className="space-y-1 pb-2">
              {isGroup ? (
                <>
                  <button
                    aria-expanded={isEditingName}
                    className="flex min-h-11 w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50"
                    disabled={isGroupDissolved || !isGroupAdmin}
                    onClick={() => {
                      setDraftName(conversation.title ?? "");
                      setIsEditingName((open) => !open);
                      setError(null);
                    }}
                    type="button"
                  >
                    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)] text-[var(--foreground)]">
                      <Icon className="size-4" name="edit" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block"><LocalizedText text={"Đổi tên đoạn chat"} /></span>
                      {conversation.title ? (
                        <span className="block truncate text-xs font-normal text-[var(--text-secondary)]">
                          {conversation.title}
                        </span>
                      ) : null}
                    </span>
                  </button>
                  {isEditingName ? (
                    <div className="rounded-xl bg-[var(--surface-elevated)]/55 p-2.5">
                      <label className="sr-only" htmlFor="conversation-name-input"><LocalizedText text={"Tên đoạn chat"} /></label>
                      <input
                        autoFocus
                        className="w-full rounded-lg bg-[var(--surface-input)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--text-muted)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                        disabled={isGroupDissolved || isSavingName || !isGroupAdmin}
                        id="conversation-name-input"
                        maxLength={80}
                        onChange={(event) => setDraftName(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            void saveName();
                          } else if (event.key === "Escape") {
                            setIsEditingName(false);
                          }
                        }}
                        placeholder={translateCurrentUiText("Nhập tên nhóm…")}
                        value={draftName}
                      />
                      <div className="mt-2 flex items-center justify-end gap-2">
                        <button
                          className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                          disabled={isSavingName}
                          onClick={() => setIsEditingName(false)}
                          type="button"
                        >
                          <LocalizedText text={"Hủy"} />
                        </button>
                        <button
                          className="rounded-lg bg-[var(--accent-strong)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-foreground)] hover:brightness-110 disabled:opacity-50"
                          disabled={isGroupDissolved || isSavingName || !isGroupAdmin || draftName.trim() === (conversation.title ?? "")}
                          onClick={() => void saveName()}
                          type="button"
                        >
                          {isSavingName ? translateCurrentUiText("Đang lưu…") : translateCurrentUiText("Lưu")}
                        </button>
                      </div>
                    </div>
                  ) : null}

                  <button
                    className="flex min-h-11 w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50"
                    disabled={isGroupDissolved || isUploadingPhoto || !isGroupAdmin}
                    onClick={() => photoInputRef.current?.click()}
                    type="button"
                  >
                    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)] text-[var(--foreground)]">
                      <Icon className="size-4" name="image" />
                    </span>
                    <span className="min-w-0 flex-1">
                      {isUploadingPhoto ? translateCurrentUiText("Đang tải ảnh…") : translateCurrentUiText("Thay đổi ảnh")}
                    </span>
                  </button>
                  <input
                    accept="image/*"
                    className="hidden"
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0];
                      if (file) void changeGroupPhoto(file);
                      event.currentTarget.value = "";
                    }}
                    ref={photoInputRef}
                    type="file"
                  />
                  {isGroupDissolved ? (
                    <p className="px-2.5 py-1 text-xs leading-5 text-[var(--text-secondary)]">
                      <LocalizedText text={"Nhóm đã bị giải tán, không thể chỉnh sửa tên và ảnh."} /></p>
                  ) : !isGroupAdmin ? (
                    <p className="px-2.5 py-1 text-xs leading-5 text-[var(--text-secondary)]">
                      <LocalizedText text={"Chỉ quản trị viên mới có thể đổi tên và ảnh nhóm."} /></p>
                  ) : null}
                  {renderThemePickerSection()}
                </>
              ) : (
                <>
                  {renderThemePickerSection()}
                  <button
                    aria-expanded={isEditingName}
                    className="flex min-h-11 w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                    onClick={() => {
                      setDraftName(preferences.nickname ?? "");
                      setIsEditingName((open) => !open);
                      setError(null);
                    }}
                    type="button"
                  >
                    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)] text-xs font-bold text-[var(--foreground)]">
                      Aa
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block"><LocalizedText text={"Chỉnh sửa biệt danh"} /></span>
                      {preferences.nickname ? (
                        <span className="block truncate text-xs font-normal text-[var(--text-secondary)]">
                          {preferences.nickname}
                        </span>
                      ) : null}
                    </span>
                  </button>
                  {isEditingName ? (
                    <div className="rounded-xl bg-[var(--surface-elevated)]/55 p-2.5">
                      <label className="sr-only" htmlFor="direct-nickname-input"><LocalizedText text={"Biệt danh trong đoạn chat"} /></label>
                      <input
                        autoFocus
                        className="w-full rounded-lg bg-[var(--surface-input)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--text-muted)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                        disabled={isSavingName}
                        id="direct-nickname-input"
                        maxLength={40}
                        onChange={(event) => setDraftName(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            void saveName();
                          } else if (event.key === "Escape") {
                            setIsEditingName(false);
                          }
                        }}
                        placeholder={conversation.participant.display_name}
                        value={draftName}
                      />
                      <div className="mt-2 flex items-center justify-end gap-2">
                        {preferences.nickname ? (
                          <button
                            className="mr-auto rounded-lg px-2 py-1.5 text-xs font-medium text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
                            disabled={isSavingName}
                            onClick={() => void clearDirectNickname()}
                            type="button"
                          >
                            <LocalizedText text={"Gỡ biệt danh"} />
                          </button>
                        ) : null}
                        <button
                          className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                          disabled={isSavingName}
                          onClick={() => setIsEditingName(false)}
                          type="button"
                        >
                          <LocalizedText text={"Hủy"} />
                        </button>
                        <button
                          className="rounded-lg bg-[var(--accent-strong)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-foreground)] hover:brightness-110 disabled:opacity-50"
                          disabled={isSavingName || draftName.trim() === (preferences.nickname ?? "")}
                          onClick={() => void saveName()}
                          type="button"
                        >
                          {isSavingName ? translateCurrentUiText("Đang lưu…") : translateCurrentUiText("Lưu")}
                        </button>
                      </div>
                    </div>
                  ) : null}
                </>
              )}
              <ConversationKeywordEffectsSection
                config={keywordEffectsConfig}
                conversationId={conversation.id}
                currentUserId={currentUserId}
                onConfigUpdated={(next) => onKeywordEffectsUpdated?.(next)}
              />
            </div>
          </section>
          ) : null}

          {rightPanelView === "members" && isGroup ? (
            <section className="right-panel-view pb-4">
              {(isGroupAdmin || isGroupCreator) && pendingJoinRequests.length > 0 ? (
                <button
                  className="mb-2 flex w-full items-center justify-between gap-2 rounded-xl border border-[var(--accent)]/30 bg-[var(--accent)]/10 px-3 py-2 text-left transition-colors hover:bg-[var(--accent)]/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                  onClick={() => setRightPanelView("join-requests")}
                  type="button"
                >
                  <span className="min-w-0 flex-1 truncate text-xs font-semibold text-[var(--foreground)]">
                    {translateCurrentUiText(`Có ${pendingJoinRequests.length} yêu cầu tham gia nhóm đang chờ duyệt`)}
                  </span>
                  <span className="shrink-0 text-xs font-semibold text-[var(--accent)]">
                    <LocalizedText text={"Xem yêu cầu"} />
                  </span>
                </button>
              ) : null}
              <div className="mt-1 space-y-1 pb-2">
                {members.map((member) => {
                  const presence = getPresenceForUser(presenceByUserId, presenceSynced, member.id);
                  const isCreatorMember = resolvedCreatedBy === member.id;
                  const isAdminMember = memberRolesById[member.id] === "admin";
                  const isSelf = member.id === currentUserId;
                  const relationship = isSelf
                    ? null
                    : getFriendRelationship(friendships, currentUserId, member.id);
                  const isBusyFriend = busyMemberFriendId === member.id;

                  const memberIdentityContent = (
                    <>
                      <ProfileAvatar className="size-9 shrink-0 text-xs" profile={member} />
                      <span className="flex min-w-0 flex-1 flex-col justify-center">
                        <span className="block truncate text-sm font-medium text-[var(--foreground)]">{member.display_name}</span>
                        {isCreatorMember ? (
                          <span className="mt-0.5 block truncate text-xs text-[var(--text-secondary)]">
                            {translateCurrentUiText("Trưởng nhóm")}
                          </span>
                        ) : isAdminMember ? (
                          <span className="mt-0.5 block truncate text-xs text-[var(--text-secondary)]">
                            {translateCurrentUiText("Quản trị viên")}
                          </span>
                        ) : isPresenceVisibleStatus(presence) ? (
                          <span className="mt-0.5 block truncate text-xs text-[var(--text-secondary)]">
                            <PresenceLabel presence={presence} showTitle />
                          </span>
                        ) : null}
                      </span>
                    </>
                  );

                  return (
                    <div
                      className="flex min-w-0 items-center gap-2.5 rounded-xl px-2.5 py-1.5 transition-colors hover:bg-[var(--surface-elevated)]/65"
                      key={member.id}
                    >
                      {!isSelf && onOpenPeerProfile ? (
                        <button
                          aria-label={member.display_name}
                          className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                          onClick={() => onOpenPeerProfile(member)}
                          type="button"
                        >
                          {memberIdentityContent}
                        </button>
                      ) : (
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          {memberIdentityContent}
                        </div>
                      )}
                      {isSelf ? (
                        <span className="shrink-0 text-xs text-[var(--text-secondary)]">
                          <LocalizedText text={"Bạn"} />
                        </span>
                      ) : relationship?.state === "friends" ? (
                        <span className="shrink-0 text-xs text-[var(--text-muted)]">
                          <LocalizedText text={"Bạn bè"} />
                        </span>
                      ) : relationship?.state === "outgoing_pending" ? (
                        <button
                          className="min-h-7 shrink-0 rounded-full bg-[var(--surface-elevated)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] opacity-85"
                          disabled
                          onClick={(event) => event.stopPropagation()}
                          title={translateCurrentUiText("Đã gửi lời mời kết bạn")}
                          type="button"
                        >
                          <LocalizedText text={"Đã gửi"} />
                        </button>
                      ) : relationship?.state === "incoming_pending" && relationship.record ? (
                        <button
                          className="min-h-7 shrink-0 rounded-full bg-[var(--accent-strong)] px-2.5 py-1 text-xs font-semibold text-[var(--accent-foreground)] transition-opacity hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50"
                          disabled={isBusyFriend || !onRespondFriendRequest}
                          onClick={(event) => {
                            event.stopPropagation();
                            if (!onRespondFriendRequest || !relationship.record || isBusyFriend) return;
                            setBusyMemberFriendId(member.id);
                            setError(null);
                            void onRespondFriendRequest(relationship.record.id, "accept")
                              .then((res) => {
                                if (res.error) setError(res.error);
                              })
                              .finally(() => setBusyMemberFriendId((cur) => (cur === member.id ? null : cur)));
                          }}
                          type="button"
                        >
                          {isBusyFriend ? "…" : translateCurrentUiText("Chấp nhận")}
                        </button>
                      ) : onSendFriendRequest ? (
                        <button
                          className="inline-flex min-h-7 shrink-0 items-center gap-1 rounded-full bg-[var(--accent)]/15 px-2.5 py-1 text-xs font-semibold text-[var(--accent)] transition-colors hover:bg-[var(--accent)]/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50"
                          disabled={isBusyFriend}
                          onClick={(event) => {
                            event.stopPropagation();
                            if (isBusyFriend) return;
                            setBusyMemberFriendId(member.id);
                            setError(null);
                            void onSendFriendRequest(member.id)
                              .then((res) => {
                                if (res.error) setError(res.error);
                              })
                              .finally(() => setBusyMemberFriendId((cur) => (cur === member.id ? null : cur)));
                          }}
                          type="button"
                        >
                          <Icon className="size-3.5 shrink-0" name="user-plus" />
                          <span>{isBusyFriend ? "…" : translateCurrentUiText("Kết bạn")}</span>
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </section>
          ) : null}

          {rightPanelView === "join-requests" && isGroup && (isGroupAdmin || isGroupCreator) ? (
            <section className="right-panel-view pb-4">
              {pendingJoinRequests.length === 0 ? (
                <div className="py-10 text-center text-sm text-[var(--text-secondary)]">
                  <LocalizedText text={"Chưa có yêu cầu tham gia nào."} />
                </div>
              ) : (
                <div className="mt-1 space-y-2 pb-2">
                  {pendingJoinRequests.map((req) => {
                    const targetProfile: UserProfile = req.target_profile ?? {
                      id: req.target_user_id,
                      username: null,
                      display_name: translateCurrentUiText("Thành viên"),
                      avatar_url: null,
                    };
                    const inviterName = req.inviter_profile?.display_name ?? translateCurrentUiText("Thành viên");
                    const isBusyRequest = busyReviewRequestId === req.id;
                    return (
                      <div
                        className="flex flex-col gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/65 p-3"
                        key={req.id}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <ProfileAvatar className="size-9 shrink-0 text-xs" profile={targetProfile} />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-[var(--foreground)]">
                              {targetProfile.display_name}
                            </p>
                            <p className="truncate text-xs text-[var(--text-secondary)]">
                              {translateCurrentUiText(`Được mời bởi ${inviterName}`)}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center justify-end gap-2">
                          <button
                            className="min-h-8 rounded-lg bg-[var(--surface-elevated)] px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50"
                            disabled={isBusyRequest || !onReviewJoinRequest}
                            onClick={() => {
                              if (isBusyRequest || !onReviewJoinRequest) return;
                              setBusyReviewRequestId(req.id);
                              setError(null);
                              void onReviewJoinRequest(req.id, "rejected")
                                .then((res) => {
                                  if (res.error) setError(res.error);
                                })
                                .finally(() => setBusyReviewRequestId((cur) => (cur === req.id ? null : cur)));
                            }}
                            type="button"
                          >
                            <LocalizedText text={"Từ chối"} />
                          </button>
                          <button
                            className="min-h-8 rounded-lg bg-[var(--accent-strong)] px-3 text-xs font-semibold text-[var(--accent-foreground)] transition-opacity hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50"
                            disabled={isBusyRequest || !onReviewJoinRequest}
                            onClick={() => {
                              if (isBusyRequest || !onReviewJoinRequest) return;
                              setBusyReviewRequestId(req.id);
                              setError(null);
                              void onReviewJoinRequest(req.id, "approved")
                                .then((res) => {
                                  if (res.error) setError(res.error);
                                })
                                .finally(() => setBusyReviewRequestId((cur) => (cur === req.id ? null : cur)));
                            }}
                            type="button"
                          >
                            <LocalizedText text={"Phê duyệt"} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          ) : null}

          {rightPanelView === "media" ? (
            <section aria-label={translateCurrentUiText("File phương tiện, file và liên kết")} className="right-panel-view flex flex-col gap-3 pb-4">
              <div aria-label={translateCurrentUiText("Loại nội dung chia sẻ")} className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--surface-elevated)] p-1" role="tablist">
                {([
                  ["media", "File phương tiện", "image"],
                  ["files", "File", "file"],
                  ["links", "Liên kết", "link"],
                ] as const).map(([tab, label, icon]) => (
                  <button
                    aria-selected={activeSharedTab === tab}
                    className={`flex min-h-10 min-w-0 flex-col items-center justify-center gap-1 rounded-lg px-1 text-[10px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${activeSharedTab === tab ? "bg-[var(--active-surface)] text-[var(--foreground)]" : "text-[var(--text-secondary)] hover:text-[var(--foreground)]"}`}
                    key={tab}
                    onClick={() => setActiveSharedTab(tab)}
                    role="tab"
                    type="button"
                  >
                    <span className="flex items-center gap-1"><Icon className="size-3.5" name={icon} />{translateCurrentUiText(label)}</span>
                    <span className="text-[9px] tabular-nums opacity-75">{tab === "media" ? mediaItems.length : tab === "files" ? fileItems.length : sharedLinks.length}</span>
                  </button>
                ))}
              </div>

              {activeSharedTab === "media" ? (
                <SharedMediaGallery items={mediaItems} onNavigateToMessage={onNavigateToMessage} onOpenAttachment={onOpenAttachment} />
              ) : activeSharedTab === "files" ? (
                fileItems.length > 0 ? (
                  <div className="space-y-1">
                    {[...fileItems].sort((first, second) => Date.parse(second.createdAt) - Date.parse(first.createdAt)).map(({ attachment, messageId, createdAt }) => {
                      const sender = attachment.sender_id ? searchProfiles.get(attachment.sender_id) ?? null : null;
                      const senderName = attachment.sender_id === currentUserId ? translateCurrentUiText("Bạn") : sender?.display_name ?? translateCurrentUiText("Thành viên");
                      return (
                        <SharedFileRow
                          attachment={attachment}
                          createdAt={createdAt}
                          key={`${messageId}:${attachment.id}`}
                          onNavigate={() => onNavigateToMessage(messageId)}
                          sender={sender}
                          senderName={senderName}
                        />
                      );
                    })}
                  </div>
                ) : (
                  <div className="py-12 text-center text-sm text-[var(--text-secondary)]"><LocalizedText text={"Chưa có tệp được chia sẻ."} /></div>
                )
              ) : sharedLinks.length > 0 ? (
                <div className="space-y-1">
                  {[...sharedLinks].sort((first, second) => Date.parse(second.createdAt) - Date.parse(first.createdAt)).map((item, index) => {
                    const href = item.url.startsWith("www.") ? `https://${item.url}` : item.url;
                    let domain = item.url;
                    try { domain = new URL(href).hostname; } catch { /* Keep the original link label. */ }
                    const sender = item.senderId ? searchProfiles.get(item.senderId) ?? null : null;
                    const senderName = item.senderId === currentUserId ? translateCurrentUiText("Bạn") : sender?.display_name ?? translateCurrentUiText("Thành viên");
                    return (
                      <div className="flex min-w-0 items-center gap-2 rounded-xl px-2 py-2 hover:bg-[var(--surface-elevated)]" key={`${item.messageId}:${item.url}:${index}`}>
                        <a className="flex min-w-0 flex-1 items-center gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" href={href} rel="noopener noreferrer" target="_blank" title={item.url}>
                          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--surface-elevated)] text-[var(--accent)]"><Icon className="size-4" name="link" /></span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold text-[var(--foreground)]">{domain}</span>
                            <span className="block truncate text-xs text-[var(--text-secondary)]">{item.url}</span>
                            <span className="mt-0.5 block truncate text-[10px] text-[var(--text-muted)]">{senderName} · {formatMessageTime(item.createdAt)}</span>
                          </span>
                        </a>
                        <button aria-label={translateCurrentUiText("Đi tới tin nhắn chứa liên kết")} className="grid size-9 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" onClick={() => onNavigateToMessage(item.messageId)} type="button"><Icon className="size-4" name="chevron" /></button>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="py-12 text-center text-sm text-[var(--text-secondary)]"><LocalizedText text={"Chưa có liên kết được chia sẻ."} /></div>
              )}
              {hasOlderMessages ? (
                <button
                  className="min-h-10 w-full rounded-xl bg-[var(--surface-elevated)] px-3 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:cursor-wait disabled:opacity-60"
                  disabled={isLoadingOlderMessages || !onLoadOlderMessages}
                  onClick={() => void onLoadOlderMessages?.()}
                  type="button"
                >
                  {isLoadingOlderMessages ? translateCurrentUiText("Đang tải thêm…") : translateCurrentUiText("Tải thêm nội dung")}
                </button>
              ) : null}
              {olderMessagesError ? <p className="text-center text-xs text-[var(--status-error)]" role="alert"><LocalizedText text={olderMessagesError ?? ""} /></p> : null}
            </section>
          ) : null}

          {rightPanelView === "privacy" ? (
            <section className="right-panel-view space-y-1 pb-4">
              {onSetDisappearingTimer && !isGroupDissolved ? (
                <div className="rounded-xl bg-[var(--surface-elevated)]/45 p-3">
                  <div className="flex items-center gap-2.5">
                    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)] text-[var(--accent)]">
                      <Icon className="size-4" name="timer" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-[var(--foreground)]">
                        <LocalizedText text={"Tin nhắn tự hủy"} />
                      </p>
                      <p className="text-xs text-[var(--text-secondary)]">
                        <LocalizedText text={"Tin nhắn mới tự động xóa sau thời hạn"} />
                      </p>
                    </div>
                  </div>
                  <div className="mt-2.5 grid grid-cols-3 gap-1.5">
                    {([
                      { label: "Tắt", value: null },
                      { label: "24 giờ", value: 86400 },
                      { label: "7 ngày", value: 604800 },
                    ] as const).map((opt) => {
                      const activeTimer = (conversation.disappearing_seconds ?? null) === opt.value;
                      const cannotEditTimer = isGroup && !isGroupAdmin && !isGroupCreator;
                      return (
                        <button
                          aria-pressed={activeTimer}
                          className={`min-h-8 rounded-lg px-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50 ${
                            activeTimer
                              ? "bg-[var(--accent)] text-[var(--accent-foreground)]"
                              : "bg-[var(--surface-elevated)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                          }`}
                          disabled={isSavingDisappearing || cannotEditTimer || activeTimer}
                          key={String(opt.value)}
                          onClick={() => {
                            if (isSavingDisappearing || cannotEditTimer || activeTimer) return;
                            setIsSavingDisappearing(true);
                            setError(null);
                            setNotice(null);
                            void onSetDisappearingTimer(conversation.id, opt.value)
                              .then((res) => {
                                if (res.error) setError(res.error);
                              })
                              .finally(() => setIsSavingDisappearing(false));
                          }}
                          title={cannotEditTimer ? translateCurrentUiText("Chỉ quản trị viên mới có thể thay đổi") : undefined}
                          type="button"
                        >
                          <LocalizedText text={opt.label} />
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
              <button
                className="flex min-h-11 w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
                disabled={isSavingMute}
                onClick={() => void handleMuteButtonClick()}
                type="button"
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)] text-[var(--foreground)]">
                  <Icon className="size-4" name={isMuted ? "bell-off" : "bell"} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-[var(--foreground)]">
                    {isMuted ? translateCurrentUiText("Bật thông báo") : translateCurrentUiText("Tắt thông báo")}
                  </span>
                  <span className="block text-xs text-[var(--text-secondary)]">
                    {mutedSubtitle ?? translateCurrentUiText("Đang bật")}
                  </span>
                </span>
              </button>
              {!isGroup && !isSavedConversation ? (
                <button
                  className="flex min-h-11 w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50"
                  disabled={isUpdatingBlock}
                  onClick={() => {
                    if (blockStatus === "blocked_by_me") {
                      void handleUnblockFromPanel();
                      return;
                    }
                    setConfirmActionError(null);
                    setPendingConfirmAction("block-user");
                  }}
                  type="button"
                >
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)] text-[var(--status-error)]">
                    <Icon className="size-4" name="ban" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[var(--status-error)]">
                      {blockStatus === "blocked_by_me" ? translateCurrentUiText("Bỏ chặn tài khoản") : translateCurrentUiText("Chặn tài khoản")}
                    </span>
                    {blockStatus === "blocked_by_other" ? (
                      <span className="block text-xs font-normal text-[var(--text-secondary)]">
                        <LocalizedText text={"Bạn đang bị người này chặn"} /></span>
                    ) : null}
                  </span>
                </button>
              ) : null}
              <button
                className="flex min-h-11 w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm font-medium text-[var(--status-error)] transition-colors hover:bg-[var(--status-error)]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50"
                disabled={isSubmittingConfirmAction}
                onClick={() => {
                  setConfirmActionError(null);
                  setPendingConfirmAction("clear-chat");
                }}
                type="button"
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--status-error)]/12">
                  <Icon className="size-4" name="trash" />
                </span>
                <span><LocalizedText text={"Xóa đoạn chat"} /></span>
              </button>
            </section>
          ) : null}

          {rightPanelView === "privacy" && isGroup ? (
            <div className="pt-2">
              <button
                className="flex min-h-12 w-full items-center gap-3 rounded-xl px-2.5 text-left text-sm font-semibold text-[var(--status-error)] transition-colors hover:bg-[var(--status-error)]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50"
                disabled={isSubmittingConfirmAction}
                onClick={() => {
                  setConfirmActionError(null);
                  setPendingConfirmAction(isGroupCreator ? "delete-group" : "leave-group");
                }}
                type="button"
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--status-error)]/12">
                  <Icon className="size-4" name={isGroupCreator ? "trash" : "logout"} />
                </span>
                <span>{isGroupCreator ? translateCurrentUiText("Giải tán nhóm") : translateCurrentUiText("Rời nhóm")}</span>
              </button>
            </div>
          ) : null}
        </div>

        {error ? <p className="mt-3 px-2 text-xs text-[var(--status-error)]" role="alert"><LocalizedText text={error ?? ""} /></p> : null}
        {notice ? <p className="mt-3 px-2 text-xs text-[var(--status-success)]" role="status"><LocalizedText text={notice ?? ""} /></p> : null}

        {isMuteModalOpen ? (
          <div
            className="fixed inset-0 z-[110] flex items-center justify-center bg-[var(--overlay-backdrop)] backdrop-blur-sm p-4"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !isSavingMute) {
                setIsMuteModalOpen(false);
              }
            }}
            role="presentation"
          >
            <section
              aria-labelledby="mute-dialog-title"
              aria-modal="true"
              className="w-full max-w-[360px] rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-5 text-[var(--foreground)]"
              role="dialog"
            >
              <h3 className="text-base font-semibold leading-6 text-[var(--foreground)]" id="mute-dialog-title">
                <LocalizedText text={"Tắt thông báo đoạn chat"} /></h3>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                <LocalizedText text={"Chọn khoảng thời gian bạn muốn tạm dừng thông báo cho cuộc trò chuyện này."} /></p>
              <div className="mt-4 space-y-1.5" role="radiogroup" aria-label={translateCurrentUiText("Thời gian tắt thông báo")}>
                {MUTE_DURATION_OPTIONS.map((option) => {
                  const selected = selectedMuteOption === option.id;
                  return (
                    <label
                      className={`flex min-h-10 cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm transition-colors ${
                        selected
                          ? "bg-[var(--active-surface)] font-medium text-[var(--foreground)]"
                          : "text-[var(--foreground)] hover:bg-[var(--surface-hover)]"
                      }`}
                      key={option.id}
                    >
                      <input
                        checked={selected}
                        className="accent-[var(--accent)]"
                        name="mute-duration"
                        onChange={() => setSelectedMuteOption(option.id)}
                        type="radio"
                        value={option.id}
                      />
                      <span>{translateCurrentUiText(option.label)}</span>
                    </label>
                  );
                })}
              </div>
              <div className="mt-5 flex items-center justify-end gap-2">
                <button
                  className="min-h-10 rounded-xl bg-[var(--surface-elevated)] px-4 text-sm font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--surface-input)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50"
                  disabled={isSavingMute}
                  onClick={() => setIsMuteModalOpen(false)}
                  type="button"
                >
                  Hủy
                </button>
                <button
                  className="min-h-10 rounded-xl bg-[var(--accent-strong)] px-4 text-sm font-semibold text-[var(--accent-foreground)] transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-55"
                  disabled={isSavingMute}
                  onClick={() => void handleConfirmMute()}
                  type="button"
                >
                  {isSavingMute ? translateCurrentUiText("Đang lưu…") : translateCurrentUiText("Xác nhận")}
                </button>
              </div>
            </section>
          </div>
        ) : null}

        {pendingConfirmAction ? (
          <div
            className="fixed inset-0 z-[110] flex items-center justify-center bg-[var(--overlay-backdrop)] backdrop-blur-sm p-4"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !isSubmittingConfirmAction) {
                setPendingConfirmAction(null);
                setConfirmActionError(null);
              }
            }}
            role="presentation"
          >
            <section
              aria-describedby="group-action-confirm-desc"
              aria-labelledby="group-action-confirm-title"
              aria-modal="true"
              className="w-full max-w-[380px] rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-5 text-[var(--foreground)]"
              role="alertdialog"
            >
              <div className="flex items-start gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[var(--status-error)]/15 text-[var(--status-error)]">
                  <Icon
                    className="size-5"
                    name={
                      pendingConfirmAction === "leave-group"
                        ? "logout"
                        : pendingConfirmAction === "block-user"
                          ? "ban"
                          : pendingConfirmAction === "unfriend"
                            ? "user-x"
                            : "trash"
                    }
                  />
                </span>
                <div className="min-w-0 flex-1">
                  <h3 className="text-base font-semibold leading-6 text-[var(--foreground)]" id="group-action-confirm-title">
                    {pendingConfirmAction === "delete-group"
                      ? translateCurrentUiText("Bạn có chắc chắn muốn giải tán nhóm?")
                      : pendingConfirmAction === "leave-group"
                        ? translateCurrentUiText("Bạn có chắc chắn muốn rời nhóm?")
                        : pendingConfirmAction === "clear-chat"
                          ? translateCurrentUiText("Xóa đoạn chat này?")
                          : pendingConfirmAction === "unfriend"
                            ? `${translateCurrentUiText("Hủy kết bạn với")} ${displayName}?`
                            : `Chặn ${displayName}?`}
                  </h3>
                  <p className="mt-1.5 text-sm leading-5 text-[var(--text-secondary)]" id="group-action-confirm-desc">
                    {pendingConfirmAction === "delete-group"
                      ? `Nhóm "${displayName}" cùng toàn bộ tin nhắn và tệp đính kèm sẽ bị xóa vĩnh viễn cho tất cả thành viên.`
                      : pendingConfirmAction === "leave-group"
                        ? `Bạn sẽ rời khỏi nhóm "${displayName}" và không còn nhận tin nhắn mới trừ khi được thêm lại.`
                        : pendingConfirmAction === "clear-chat"
                          ? translateCurrentUiText("Đoạn chat này sẽ chỉ bị xóa ở phía bạn. Những người khác vẫn có thể xem nội dung bình thường.")
                          : pendingConfirmAction === "unfriend"
                            ? translateCurrentUiText("Hai bạn vẫn giữ lịch sử trò chuyện, nhưng quyền nhắn tin và gọi điện sẽ tuân theo cài đặt quyền riêng tư.")
                            : translateCurrentUiText("Bạn và người này sẽ không thể nhắn tin hoặc gọi điện cho nhau nữa.")}
                  </p>
                </div>
              </div>
              {confirmActionError ? (
                <p className="mt-3 rounded-lg bg-[var(--status-error)]/12 px-3 py-2 text-xs text-[var(--status-error)]" role="alert">
                  <LocalizedText text={confirmActionError ?? ""} />
                </p>
              ) : null}
              <div className="mt-5 flex items-center justify-end gap-2">
                <button
                  className="min-h-10 rounded-xl bg-[var(--surface-elevated)] px-4 text-sm font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--surface-input)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50"
                  disabled={isSubmittingConfirmAction}
                  onClick={() => {
                    setPendingConfirmAction(null);
                    setConfirmActionError(null);
                  }}
                  type="button"
                >
                  <LocalizedText text={"Hủy"} />
                </button>
                <button
                  className="min-h-10 rounded-xl bg-[var(--status-error-solid)] px-4 text-sm font-semibold text-[var(--status-error-solid-fg)] transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-55"
                  disabled={isSubmittingConfirmAction}
                  onClick={() => void handleConfirmAction()}
                  type="button"
                >
                  {isSubmittingConfirmAction
                    ? translateCurrentUiText("Đang xử lý…")
                    : pendingConfirmAction === "delete-group"
                      ? translateCurrentUiText("Xác nhận giải tán")
                      : pendingConfirmAction === "leave-group"
                        ? translateCurrentUiText("Xác nhận rời nhóm")
                        : pendingConfirmAction === "clear-chat"
                          ? translateCurrentUiText("Xác nhận xóa")
                          : pendingConfirmAction === "unfriend"
                            ? translateCurrentUiText("Xác nhận hủy kết bạn")
                            : translateCurrentUiText("Xác nhận chặn")}
                </button>
              </div>
            </section>
          </div>
        ) : null}
        {pendingWallpaperFile ? (
          <ConversationWallpaperDialog
            file={pendingWallpaperFile}
            isSaving={isSavingWallpaper}
            onCancel={() => {
              if (!isSavingWallpaper) setPendingWallpaperFile(null);
            }}
            onChangeFile={() => wallpaperInputRef.current?.click()}
            onConfirm={(croppedFile) => applyCroppedWallpaper(croppedFile)}
            targetAspectRatio={wallpaperStageMetrics.aspectRatio}
            targetDimensions={wallpaperStageMetrics.dimensions}
          />
        ) : null}
        {isGroup ? (
          <AddGroupMembersDialog
            conversationId={conversation.id}
            conversationTitle={displayName}
            currentUserId={currentUserId}
              friendUserIds={friendships
                .filter((friendship) => friendship.status === "accepted")
                .map((friendship) => friendship.requester_id === currentUserId
                  ? friendship.addressee_id
                  : friendship.requester_id)}
            existingMemberIds={members.map((member) => member.id)}
            isGroupAdmin={isGroupAdmin || isGroupCreator}
            isOpen={isAddMembersOpen}
            pendingRequestUserIds={pendingJoinRequests.map((req) => req.target_user_id)}
            requireMemberApproval={Boolean(conversation.require_member_approval)}
            onAdded={(addedProfiles, systemMessage) => {
              if (addedProfiles.length > 0) {
                setMemberState((prev) => {
                  const baseProfiles = prev.conversationId === conversation.id ? prev.profiles : members;
                  const seenIds = new Set(baseProfiles.map((m) => m.id));
                  const merged = [...baseProfiles, ...addedProfiles.filter((p) => !seenIds.has(p.id))]
                    .sort((a, b) => a.display_name.localeCompare(b.display_name, "vi"));
                  const nextRoles = { ...(prev.conversationId === conversation.id ? prev.rolesById : {}) };
                  for (const added of addedProfiles) {
                    if (!nextRoles[added.id]) nextRoles[added.id] = "member";
                  }
                  return { conversationId: conversation.id, profiles: merged, rolesById: nextRoles };
                });
              }
              onMembersAdded?.(conversation.id, addedProfiles, systemMessage);
            }}
            onRequested={(requestedCount) => {
              setNotice(translateCurrentUiText("Đã gửi yêu cầu duyệt thành viên tới quản trị viên"));
              onJoinRequestsCreated?.(conversation.id, requestedCount);
            }}
            onClose={() => setIsAddMembersOpen(false)}
            recentContacts={recentContacts}
          />
        ) : null}
      </div>
      </aside>
    </>
  );
}
