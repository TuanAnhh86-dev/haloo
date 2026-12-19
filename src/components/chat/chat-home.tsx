"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useCallback } from "react";
import type {
  CSSProperties,
  DragEvent as ReactDragEvent,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import { useChatController, type IncomingMessageNotification } from "@/hooks/chat/use-chat-controller";
import { useVoiceRecorder } from "@/hooks/chat/use-voice-recorder";
import { ChatComposer } from "@/components/chat/shared/chat-composer";
import { FriendRequestsPanel } from "@/components/chat/friend-requests-panel";
import { NotificationCenter } from "@/components/chat/notification-center";
import { SplitChatPane } from "@/components/chat/split-chat-pane";
import { isConversationMuted, playMessageNotificationChime } from "@/lib/chat/mute-and-notification";
import { createClient } from "@/lib/supabase/client";
import { subscribeToPasswordChange } from "@/lib/auth/session-invalidation";
import { startHalooCall, type CallMedia } from "@/lib/chat/call-launcher";
import { Icon } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { ConversationAvatar } from "@/components/chat/shared/conversation-avatar";
import { ConversationSearch } from "@/components/chat/conversation-search";
import { AttachmentFileBadge, ChatAttachmentView, AttachmentLightbox, FolderAttachmentView, ImageGrid, SelectedVideoAttachment, downloadChatAttachment, isAudioAttachment, isVideoAttachment } from "@/components/chat/messages/attachment-view";
import { MessageDeliveryIcon } from "@/components/chat/messages/message-status";
import { MessageActionMenu } from "@/components/chat/messages/message-action-menu";
import {
  MessageLongPressContextMenu,
  type LongPressAnchorRect,
  type MessageLongPressSubView,
} from "@/components/chat/messages/message-long-press-menu";
import { MessageReactionList } from "@/components/chat/messages/message-reaction-list";
import { ReactionCustomizer } from "@/components/chat/messages/reaction-customizer";
import { ReactionEmoji } from "@/components/chat/messages/reaction-emoji";
import { SelectedImageAttachment } from "@/components/chat/messages/selected-image-attachment";
import { MessageForwardDialog } from "@/components/chat/messages/message-forward-dialog";
import { isEmojiOnlyText, OpenMojiText } from "@/components/chat/messages/openmoji-text";
import { SpoilerShield } from "@/components/chat/messages/spoiler-shield";
import {
  ViewOnceMessageCard,
  ViewOnceViewerModal,
  type ActiveViewOnceContent,
} from "@/components/chat/messages/view-once-message";
import { KeywordEffectOverlay } from "@/components/chat/shared/keyword-effect-canvas";
import { ScheduledMessagesBar } from "@/components/chat/shared/scheduled-messages-bar";
import { PeerProfileDialog } from "@/components/chat/peer-profile-dialog";
import { CreateGroupDialog } from "@/components/chat/create-group-dialog";
import { PollCard } from "@/components/chat/messages/poll-card";
import { PollCreatorDialog } from "@/components/chat/shared/poll-creator-dialog";
import { buildGroupMentionCandidates } from "@/lib/chat/mentions";
import { useGlobalMedia } from "@/lib/media/global-media-context";
import { getFriendRelationship } from "@/lib/chat/friendship-service";
import { useOptionalHalooCall } from "@/lib/call/call-context";
import { formatCallTimer } from "@/lib/call/call-summary";
import { ConversationCall } from "@/components/chat/conversation-call";
import { ConversationDetailsPanel } from "@/components/chat/conversation-details-panel";
import { AccountMenu } from "@/components/account/account-menu";
import { useOnlinePresence } from "@/hooks/chat/use-online-presence";
import { useAppSettings } from "@/hooks/use-app-settings";
import { PresenceLabel } from "@/components/chat/shared/presence-label";
import { formatPresenceLabel, getPresenceForUser, isPresenceVisibleStatus } from "@/lib/chat/presence";
import { getEffectiveKeywordRules } from "@/lib/chat/keyword-effects";
import type { ChatAttachment, ChatMessage, Conversation, ConversationPreferences, UserNotificationRecord, UserProfile } from "@/types/chat";
import type { UserPresence } from "@/lib/chat/presence";
import {
  GROUP_DISSOLVED_MESSAGE_BODY,
  areMessagesInSameGroup,
  extractFilesFromDataTransfer,
  formatConversationTime,
  formatFileSize,
  formatMessageTime,
  getMessageTimelineMarker,
  groupFolderAttachments,
  getLocalDateKey,
  isGroupDissolvedMessage,
} from "@/lib/chat/chat-utils";
import { LocalizedText } from "@/components/common/localized-text";
import { translateCurrentUiText, translateUiText } from "@/lib/i18n/ui-translations";

function canSelectForBulkActions(message: ChatMessage) {
  if (
    message.local_send_state ||
    message.recalled_at ||
    message.is_view_once ||
    (message.is_spoiler && !message.spoiler_revealed) ||
    isGroupDissolvedMessage(message)
  ) {
    return false;
  }
  return Boolean(message.body?.trim()) || Boolean(message.attachments?.length);
}

function getReplyPreviewText(message: ChatMessage): string {
  if (message.recalled_at) return translateCurrentUiText("Tin nhắn đã được thu hồi");
  if (message.is_view_once) return translateCurrentUiText("Tin nhắn đọc 1 lần");
  if (message.is_spoiler && !message.spoiler_revealed) {
    return translateCurrentUiText("Tin nhắn che mờ");
  }
  if (message.body?.trim()) return message.body;
  const attachments = message.attachments ?? [];
  if (attachments.length === 0) return translateCurrentUiText("Tệp đính kèm");
  const first = attachments[0];
  if (isAudioAttachment(first)) {
    return translateCurrentUiText("Tin nhắn thoại");
  }
  return first.file_name || translateCurrentUiText("Tệp đính kèm");
}

function getSelectedAttachmentStatus(attachment: {
  file_kind?: string;
  file_size: number;
  local_send_state?: string;
  local_upload_phase?: "preparing" | "uploading";
  local_upload_progress?: number;
  local_error?: string;
}) {
  if (attachment.local_send_state === "uploading") {
    const progressText =
      typeof attachment.local_upload_progress === "number" && attachment.local_upload_progress > 0
        ? ` ${attachment.local_upload_progress}%`
        : "";
    return attachment.local_upload_phase === "preparing"
      ? attachment.file_kind === "image"
        ? `${translateCurrentUiText("Đang nén ảnh")}${progressText}…`
        : `${translateCurrentUiText("Đang tối ưu video")}${progressText}…`
      : `${translateCurrentUiText("Đang tải lên")}${progressText}…`;
  }
  if (attachment.local_send_state === "failed") return translateCurrentUiText("Lỗi tải lên");
  if (attachment.local_send_state === "uploaded") {
    return `${translateCurrentUiText("Đã tải lên")} · ${formatFileSize(attachment.file_size)}`;
  }
  if (attachment.local_send_state === "selected") {
    return `${translateCurrentUiText("Đang chờ tải lên")} · ${formatFileSize(attachment.file_size)}`;
  }
  return formatFileSize(attachment.file_size);
}

function localizeConversationPreviewText(text: string): string {
  const trimmed = text.trim();
  if (!trimmed || trimmed === "Nhấn để chat" || trimmed === "Start chatting") {
    return translateCurrentUiText("Nhấn để chat");
  }
  if (trimmed === "Tệp đính kèm" || trimmed === "Attachment") {
    return translateCurrentUiText("Tệp đính kèm");
  }
  if (trimmed === "Tin nhắn đã thu hồi" || trimmed === "Message recalled") {
    return translateCurrentUiText("Tin nhắn đã thu hồi");
  }
  if (trimmed.startsWith("📞 Cuộc gọi ")) {
    const isVideo = trimmed.startsWith("📞 Cuộc gọi video");
    const detail = trimmed.includes("·") ? trimmed.split("·")[1]?.trim() ?? "" : "";
    const detailSuffix =
      detail && detail !== "Người nhận đang bận" ? ` · ${detail}` : "";
    if (trimmed.includes("nhỡ")) {
      return `📞 ${translateCurrentUiText(isVideo ? "Đã nhỡ cuộc gọi video" : "Đã nhỡ cuộc gọi thoại")}`;
    }
    if (trimmed.includes("từ chối")) {
      return `📞 ${translateCurrentUiText(isVideo ? "Cuộc gọi video bị từ chối" : "Cuộc gọi thoại bị từ chối")}`;
    }
    if (trimmed.includes("bận")) {
      return `📞 ${translateCurrentUiText("Người nhận đang bận")}`;
    }
    return `📞 ${translateCurrentUiText(isVideo ? "Cuộc gọi video" : "Cuộc gọi thoại")}${detailSuffix}`;
  }
  return text;
}

const DEFAULT_CONVERSATION_PREFERENCES: ConversationPreferences = {
  theme: "blue",
  emoji: "👍",
  nickname: null,
  muted: false,
  avatar_path: null,
  wallpaper_path: null,
  wallpaper_url: null,
};

const CHAT_SIDEBAR_WIDTH_STORAGE_KEY = "haloo.chat.sidebar-width";

type SplitDragTarget =
  | { kind: "split-side"; side: "left" | "right" | "middle" }
  | { kind: "replace-slot"; slot: 0 | 1 | 2 };

type ConversationDragState = {
  conversationId: string;
  conversation: Conversation;
  displayName: string;
  avatarUrl: string | null;
  clientX: number;
  clientY: number;
  target: SplitDragTarget | null;
};

function BulkActionButton({
  icon,
  label,
  onClick,
  danger = false,
}: {
  icon: "copy" | "download" | "forward" | "trash" | "undo";
  label: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      className={`flex min-h-10 shrink-0 items-center gap-2 rounded-full px-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
        danger
          ? "bg-[var(--status-error-surface)] text-[var(--status-error)] hover:bg-[var(--status-error)] hover:text-white"
          : "bg-[var(--surface-elevated)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
      }`}
      onClick={onClick}
      type="button"
    >
      <Icon className="size-4" name={icon} />
      {label}
    </button>
  );
}

function MessageTimelineMarker({
  label,
  hasWallpaper = false,
}: {
  label: string;
  hasWallpaper?: boolean;
}) {
  return (
    <div aria-label={label} className="my-4 flex justify-center px-2" role="separator">
      <span
        className={`text-xs font-medium ${
          hasWallpaper
            ? "rounded-full border border-[var(--border-subtle)] bg-[var(--surface-panel)]/85 px-3 py-1 text-[var(--foreground)] backdrop-blur-sm"
            : "text-[var(--text-secondary)]"
        }`}
      >
        {label}
      </span>
    </div>
  );
}

  const ConversationListItem = memo(function ConversationListItem({
  conversation,
  active,
  displayName,
  avatarUrl,
  previewText,
  statusTag,
  isOwnLastMessage,
  hasUnreadMessage,
  unreadMessageCount,
  isMuted,
  hasUnreadMention,
  hasDraft,
  peerPresence,
  onOpen,
  onDragSplitArm,
  onTogglePin,
}: {
  conversation: Conversation;
  active: boolean;
  displayName: string;
  avatarUrl: string | null;
  previewText: string;
  statusTag?: string | null;
  isOwnLastMessage: boolean;
  hasUnreadMessage: boolean;
  unreadMessageCount: number;
  isMuted: boolean;
  hasUnreadMention?: boolean;
  hasDraft: boolean;
  peerPresence: UserPresence | null;
  onOpen: (id: string) => void;
  onDragSplitArm?: (
    conversation: Conversation,
    displayName: string,
    avatarUrl: string | null,
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => void;
  onTogglePin?: (conversation: Conversation) => void;
}) {
  useAppSettings();
  const isPinned = Boolean(conversation.pinnedAt);
  const isSaved = conversation.kind === "saved";
  return (
    <div
      className={`group/conv-row motion-card relative flex min-h-[72px] w-full min-w-0 items-center gap-1 rounded-lg py-0 pl-2 pr-0 sm:pr-1.5 transition-colors ${
        active ? "bg-[var(--active-surface)]" : "hover:bg-[var(--surface-elevated)]"
      }`}
    >
      <button
        aria-pressed={active}
        className="flex min-h-[72px] min-w-0 flex-1 items-center gap-3 rounded-lg py-2 pl-1 pr-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]"
        onClick={() => onOpen(conversation.id)}
        onPointerDown={(event) => onDragSplitArm?.(conversation, displayName, avatarUrl, event)}
        type="button"
      >
        <span className="relative shrink-0">
          {isSaved ? (
            <span className="grid size-12 place-items-center rounded-full bg-[var(--accent)]/15 text-[var(--accent)]">
              <Icon className="size-5" name="bookmark" />
            </span>
          ) : (
            <ConversationAvatar
              className="size-12 text-sm"
              isGroup={conversation.kind === "group"}
              memberCount={conversation.memberCount}
              members={conversation.members}
              profile={{ ...conversation.participant, display_name: displayName, avatar_url: avatarUrl }}
            />
          )}
          {!isSaved && isPresenceVisibleStatus(peerPresence) ? (
            <span
              aria-label={formatPresenceLabel(peerPresence)}
              className={`absolute bottom-0 right-0 size-[14.4px] rounded-full border-2 border-[var(--surface-panel)] ${
                peerPresence.status === "online"
                  ? "bg-[var(--presence-color)]"
                  : "bg-[var(--presence-away)]"
              }`}
              title={formatPresenceLabel(peerPresence)}
            />
          ) : null}
        </span>
        <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1">
          <span className="block min-w-0 truncate text-[15px] font-semibold leading-5 text-[var(--foreground)]">
            {displayName}
          </span>
          <time
            className="justify-self-end whitespace-nowrap text-xs leading-5 text-[var(--text-secondary)]"
            dateTime={conversation.lastMessageAt ?? undefined}
          >
            {formatConversationTime(conversation.lastMessageAt)}
          </time>
          <span className="flex min-w-0 items-center gap-2">
            <span
              className={`haloo-privacy-blur block min-w-0 flex-1 truncate text-sm leading-5 ${
                hasUnreadMessage && !(isOwnLastMessage && unreadMessageCount <= 3)
                  ? "text-[var(--foreground)]"
                  : "text-[var(--text-secondary)]"
              }`}
            >
              <OpenMojiText text={previewText} />
            </span>
            {hasDraft ? <span className="shrink-0 text-[11px] font-medium text-[var(--status-error)]"><LocalizedText text={"Chưa gửi"} /></span> : null}
            {!hasDraft && statusTag ? (
              <span className="shrink-0 rounded-full bg-[var(--surface-elevated)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                <LocalizedText text={statusTag} />
              </span>
            ) : null}
          </span>
          <span className="flex min-h-5 shrink-0 items-center justify-end gap-1.5">
            {isMuted ? (
              <span aria-label={translateCurrentUiText("Đã tắt thông báo")} className="grid size-4 shrink-0 place-items-center text-[var(--text-muted)]" role="img" title={translateCurrentUiText("Đã tắt thông báo")}>
                <Icon className="size-3.5" name="bell-off" />
              </span>
            ) : null}
            {hasUnreadMention && hasUnreadMessage ? (
              <span
                aria-label={translateCurrentUiText("Bạn được nhắc tên trong tin nhắn mới")}
                className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-bold leading-none text-[var(--accent-foreground)]"
                title={translateCurrentUiText("Bạn được nhắc tên trong tin nhắn mới")}
              >
                @
              </span>
            ) : null}
            {hasUnreadMessage ? (
              <span
                aria-label={`${unreadMessageCount} ${translateCurrentUiText("tin nhắn mới")}`}
                className="size-2 shrink-0 rounded-full bg-[var(--accent)]"
                title={`${unreadMessageCount} ${translateCurrentUiText("tin nhắn mới")}`}
              />
            ) : null}
          </span>
        </span>
      </button>
      {onTogglePin ? (
        <button
          aria-label={translateCurrentUiText(isPinned ? "Bỏ ghim hội thoại" : "Ghim hội thoại")}
          aria-pressed={isPinned}
          className={`conversation-pin-action absolute bottom-1 right-1 z-10 grid size-7 shrink-0 place-items-center rounded-full border border-transparent transition-opacity group-hover/conv-row:opacity-100 group-focus-within/conv-row:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
            isPinned
            ? "border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--accent)] opacity-0 hover:bg-[var(--surface-hover)]"
            : "text-[var(--text-secondary)] opacity-0 hover:border-[var(--border-subtle)] hover:bg-[var(--surface-panel)] hover:text-[var(--accent)]"
          }`}
          onClick={(event) => {
            event.stopPropagation();
            onTogglePin(conversation);
          }}
          onPointerDown={(event) => event.stopPropagation()}
          title={translateCurrentUiText(isPinned ? "Bỏ ghim hội thoại" : "Ghim hội thoại")}
          type="button"
        >
          <Icon className="size-3.5" name="pin" />
        </button>
      ) : null}
    </div>
  );
}, (previous, next) => (
  previous.conversation === next.conversation &&
  previous.conversation.pinnedAt === next.conversation.pinnedAt &&
  previous.active === next.active &&
  previous.displayName === next.displayName &&
  previous.avatarUrl === next.avatarUrl &&
  previous.previewText === next.previewText &&
  previous.statusTag === next.statusTag &&
  previous.isOwnLastMessage === next.isOwnLastMessage &&
  previous.hasUnreadMessage === next.hasUnreadMessage &&
  previous.hasUnreadMention === next.hasUnreadMention &&
  previous.unreadMessageCount === next.unreadMessageCount &&
  previous.isMuted === next.isMuted &&
  previous.hasDraft === next.hasDraft &&
  previous.peerPresence?.status === next.peerPresence?.status &&
  previous.peerPresence?.lastSeen === next.peerPresence?.lastSeen &&
  previous.onOpen === next.onOpen &&
  previous.onDragSplitArm === next.onDragSplitArm &&
  previous.onTogglePin === next.onTogglePin
));

function EmptySplitSlotPane({
  slotIndex,
  allConversations,
  isDropHighlight,
  onSelectConversation,
  onClosePane,
  onDragOver,
  onDragLeave,
  onDrop,
}: {
  slotIndex: 1 | 2;
  allConversations: Conversation[];
  isDropHighlight: boolean;
  onSelectConversation: (conversationId: string) => void;
  onClosePane: () => void;
  onDragOver: (event: ReactDragEvent<HTMLElement>) => void;
  onDragLeave: (event: ReactDragEvent<HTMLElement>) => void;
  onDrop: (event: ReactDragEvent<HTMLElement>) => void;
}) {
  useAppSettings();
  return (
    <section
      className={`relative flex h-full min-h-0 min-w-0 flex-1 flex-col items-center justify-center rounded-xl border bg-[var(--surface-panel)] p-6 text-center transition-colors ${
        isDropHighlight
          ? "border-[var(--accent)] ring-2 ring-[var(--accent)]/40"
          : "border-[var(--border-subtle)]"
      }`}
      onDragLeave={onDragLeave}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      <div className="mb-3 grid size-11 place-items-center rounded-2xl bg-[var(--surface-elevated)] text-[var(--text-secondary)]">
        <Icon className="size-5" name="chat" />
      </div>
      <p className="text-sm font-semibold text-[var(--foreground)]">
        {`${translateCurrentUiText("Màn hình")} ${slotIndex + 1}`}
      </p>
      <p className="mt-1.5 max-w-[18rem] text-xs leading-5 text-[var(--text-secondary)]">
        <LocalizedText text={"Chọn một đoạn chat hoặc kéo từ danh sách bên trái vào đây"} />
      </p>
      {allConversations.length > 0 ? (
        <select
          aria-label={translateCurrentUiText("Đổi cuộc trò chuyện")}
          className="mt-4 h-9 max-w-[16rem] rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3 text-xs text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          defaultValue=""
          onChange={(event) => {
            if (event.target.value) {
              onSelectConversation(event.target.value);
            }
          }}
        >
          <option value="">{translateCurrentUiText("Đổi cuộc trò chuyện")}</option>
          {allConversations.map((conv) => (
            <option key={conv.id} value={conv.id}>
              {conv.kind === "group"
                ? conv.title ?? conv.participant.display_name
                : conv.preferences?.nickname || conv.participant.display_name}
            </option>
          ))}
        </select>
      ) : null}
      <button
        className="mt-3 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        onClick={onClosePane}
        type="button"
      >
        <LocalizedText text={"Đóng màn hình"} />
      </button>
    </section>
  );
}

export function ChatHome() {
  const router = useRouter();
  const appSettings = useAppSettings();
  const callClient = useMemo(() => createClient(), []);
  const chatRootRef = useRef<HTMLElement>(null);
  const pullToRefreshGestureRef = useRef<{
    startX: number;
    startY: number;
    scrollElement: HTMLElement;
    distance: number;
  } | null>(null);
  const isPullRefreshActiveRef = useRef(false);
  const pullRefreshObservedLoadingRef = useRef(false);
  const [pullToRefreshDistance, setPullToRefreshDistance] = useState(0);
  const [isPullRefreshing, setIsPullRefreshing] = useState(false);
  const [isForwardingMessage, setIsForwardingMessage] = useState(false);
  const [forwardError, setForwardError] = useState<string | null>(null);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [activeNavView, setActiveNavView] = useState<"chats" | "requests" | "archived" | "friends" | "notifications">("chats");
  const [chatFilterTab, setChatFilterTab] = useState<"all" | "unread" | "groups">("all");
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState("");
  const [editingError, setEditingError] = useState<string | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [isPollCreatorOpen, setIsPollCreatorOpen] = useState(false);
  const [isBusyFriendHeaderAction, setIsBusyFriendHeaderAction] = useState(false);
  const [isBusyRequestBannerAction, setIsBusyRequestBannerAction] = useState(false);
  const [isBusyArchiveBannerAction, setIsBusyArchiveBannerAction] = useState(false);
  const [incomingUserToast, setIncomingUserToast] = useState<UserNotificationRecord | null>(null);
  const incomingUserToastTimerRef = useRef<number | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState<number | null>(null);
  const [hasRestoredSidebarWidth, setHasRestoredSidebarWidth] = useState(false);
  const [isResizingSidebar, setIsResizingSidebar] = useState(false);
  const [isCreateGroupOpen, setIsCreateGroupOpen] = useState(false);
  const [isConversationDetailsOpen, setIsConversationDetailsOpen] = useState(false);
  const [isLeaveDissolvedConfirmOpen, setIsLeaveDissolvedConfirmOpen] = useState(false);
  const [isLeavingDissolvedGroup, setIsLeavingDissolvedGroup] = useState(false);
  const [dissolvedLeaveError, setDissolvedLeaveError] = useState<string | null>(null);
  const [layoutCount, setLayoutCount] = useState<1 | 2 | 3>(1);
  const [splitSlots, setSplitSlots] = useState<[string | null, string | null]>([null, null]);
  const [focusedSlotIndex, setFocusedSlotIndex] = useState<0 | 1 | 2>(0);
  const [splitRatios, setSplitRatios] = useState<[number, number, number]>([1, 1, 1]);
  const [dropTargetSlot, setDropTargetSlot] = useState<0 | 1 | 2 | null>(null);
  const [isResizingSplitPane, setIsResizingSplitPane] = useState(false);
  const [conversationDrag, setConversationDrag] = useState<ConversationDragState | null>(null);
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const pane0Ref = useRef<HTMLDivElement>(null);
  const pane1Ref = useRef<HTMLDivElement>(null);
  const pane2Ref = useRef<HTMLDivElement>(null);
  const layoutCountRef = useRef(layoutCount);
  const activeIdRef = useRef<string | null>(null);
  const splitSlotsRef = useRef<[string | null, string | null]>(splitSlots);
  const splitResizeCleanupRef = useRef<(() => void) | null>(null);
  const conversationDragArmRef = useRef<{
    pointerId: number;
    pointerType: string;
    startX: number;
    startY: number;
    conversation: Conversation;
    displayName: string;
    avatarUrl: string | null;
    active: boolean;
    timerId: number | null;
  } | null>(null);
  const latestConversationDragRef = useRef<ConversationDragState | null>(null);
  const suppressRowClickUntilRef = useRef(0);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const pendingSearchTargetRef = useRef<{
    conversationId: string;
    messageId: string;
  } | null>(null);
  const [conversationOverrides, setConversationOverrides] = useState<Record<string, {
    title?: string;
    avatar_url?: string | null;
    avatar_path?: string | null;
    preferences?: ConversationPreferences;
  }>>({});
  const [expandedPinnedConversationId, setExpandedPinnedConversationId] = useState<string | null>(null);
  const hoveredMessageInteractionRef = useRef<HTMLElement | null>(null);
  const touchMessageGestureRef = useRef<{
    pointerId: number;
    messageId: string;
    bubbleEl: HTMLElement | null;
    startX: number;
    startY: number;
    timer: number | null;
  } | null>(null);
  const suppressLongPressClickUntilRef = useRef(0);
  const [longPressMenuState, setLongPressMenuState] = useState<{
    messageId: string;
    anchorRect: LongPressAnchorRect;
    subView: MessageLongPressSubView;
    isReactionCustomizerOpen: boolean;
  } | null>(null);
  const mobileThreadEdgeTouchRef = useRef<{
    startX: number;
    startY: number;
  } | null>(null);
  const conversationSidebarRef = useRef<HTMLElement>(null);
  const sidebarResizePointerRef = useRef<number | null>(null);
  const initialLoadedMessageIdsRef = useRef<Set<string>>(new Set());
  const conversationForInitialIdsRef = useRef<string | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [dragTargetZone, setDragTargetZone] = useState<"direct" | "composer" | null>(null);
  const dragCounterRef = useRef(0);
  const [incomingToast, setIncomingToast] = useState<IncomingMessageNotification | null>(null);
  const incomingToastTimerRef = useRef<number | null>(null);
  const openConversationFromNotifRef = useRef<(conversationId: string) => void>(() => {});
  const setIsThreadOpenFromNotifRef = useRef<(open: boolean) => void>(() => {});
  const [muteExpiryNow, setMuteExpiryNow] = useState(0);
  const [isUnblockingActivePeer, setIsUnblockingActivePeer] = useState(false);

  const handleIncomingMessageNotification = useCallback((notification: IncomingMessageNotification) => {
    if (appSettings.messageSoundEnabled) playMessageNotificationChime();
    if (!appSettings.browserNotificationsEnabled) return;

    const preview = appSettings.showMessagePreview
      ? (notification.preview?.trim() || translateCurrentUiText("Tin nhắn mới"))
      : translateCurrentUiText("Tin nhắn mới");

    if (
      typeof document !== "undefined" &&
      document.hidden &&
      "Notification" in window &&
      Notification.permission === "granted"
    ) {
      const options: NotificationOptions = {
        body: preview,
        icon: notification.senderAvatar ?? undefined,
        tag: `haloo-msg-${notification.conversationId}`,
        data: { url: "/", conversationId: notification.conversationId },
      };
      const openConversation = () => {
        window.focus();
        openConversationFromNotifRef.current(notification.conversationId);
      };
      void (async () => {
        if ("serviceWorker" in navigator) {
          try {
            const registration = await navigator.serviceWorker.getRegistration();
            if (!registration) throw new Error("No notification worker is registered");
            await registration.showNotification(notification.senderName, options);
            return;
          } catch {
            // Fall back to classic notifications where supported.
          }
        }
        try {
          const browserNotif = new Notification(notification.senderName, options);
          browserNotif.onclick = () => {
            openConversation();
            browserNotif.close();
          };
        } catch {
          // The browser may block notifications despite a granted permission.
        }
      })();
      return;
    }

    if (notification.isDifferentConversation) {
      setIncomingToast({ ...notification, preview });
      if (incomingToastTimerRef.current !== null) {
        window.clearTimeout(incomingToastTimerRef.current);
      }
      incomingToastTimerRef.current = window.setTimeout(() => {
        setIncomingToast(null);
      }, 4500);
    }
  }, [appSettings.browserNotificationsEnabled, appSettings.messageSoundEnabled, appSettings.showMessagePreview]);

function getUserNotificationFallbackText(kind: UserNotificationRecord["kind"]) {
  switch (kind) {
    case "friend_accepted":
      return "đã chấp nhận lời mời kết bạn";
    case "message_request":
      return "đã gửi tin nhắn chờ";
    case "group_join_request":
      return "có yêu cầu tham gia nhóm";
    case "mention":
      return "đã nhắc đến bạn trong đoạn chat";
    case "missed_call":
      return "cuộc gọi nhỡ";
    default:
      return "đã gửi lời mời kết bạn";
  }
}

  const handleIncomingUserNotification = useCallback((notification: UserNotificationRecord) => {
    const isFriendKind =
      notification.kind === "friend_request" || notification.kind === "friend_accepted";
    if (isFriendKind && !appSettings.friendRequestNotificationsEnabled) return;
    if (
      notification.kind === "message_request" &&
      !appSettings.messageRequestNotificationsEnabled
    ) {
      return;
    }
    if (appSettings.messageSoundEnabled) playMessageNotificationChime();

    setIncomingUserToast(notification);
    if (incomingUserToastTimerRef.current !== null) {
      window.clearTimeout(incomingUserToastTimerRef.current);
    }
    incomingUserToastTimerRef.current = window.setTimeout(() => {
      setIncomingUserToast(null);
    }, 5500);

    if (
      appSettings.browserNotificationsEnabled &&
      typeof document !== "undefined" &&
      document.hidden &&
      "Notification" in window &&
      Notification.permission === "granted"
    ) {
      const actorName = notification.actor?.display_name ?? translateCurrentUiText("Người dùng Haloo");
      const fallbackAction = translateCurrentUiText(
        getUserNotificationFallbackText(notification.kind),
      );
      const customBody = notification.body?.trim();
      const title = actorName;
      const body = customBody || fallbackAction;
      const targetUrl = notification.conversation_id
        ? `/?openConversation=${encodeURIComponent(notification.conversation_id)}`
        : "/?openFriendRequests=1";
      const openNotificationTarget = () => {
        window.focus();
        if (notification.conversation_id) {
          setActiveNavView(notification.kind === "message_request" ? "requests" : "chats");
          setIsThreadOpenFromNotifRef.current(true);
          openConversationFromNotifRef.current(notification.conversation_id);
        } else {
          setActiveNavView("friends");
          setIsSidebarCollapsed(false);
          setIsThreadOpenFromNotifRef.current(false);
        }
      };
      void (async () => {
        if ("serviceWorker" in navigator) {
          try {
            const registration = await navigator.serviceWorker.getRegistration();
            if (registration) {
              await registration.showNotification(title, {
                body,
                icon: notification.actor?.avatar_url ?? undefined,
                tag: `haloo-notif-${notification.id}`,
                data: {
                  url: targetUrl,
                  conversationId: notification.conversation_id ?? undefined,
                },
              });
              return;
            }
          } catch {
            // Fall back below.
          }
        }
        try {
          const browserNotif = new Notification(title, {
            body,
            icon: notification.actor?.avatar_url ?? undefined,
            tag: `haloo-notif-${notification.id}`,
          });
          browserNotif.onclick = () => {
            openNotificationTarget();
            browserNotif.close();
          };
        } catch {
          // Ignore blocked browser notifications.
        }
      })();
    }
  }, [
    appSettings.browserNotificationsEnabled,
    appSettings.friendRequestNotificationsEnabled,
    appSettings.messageRequestNotificationsEnabled,
    appSettings.messageSoundEnabled,
  ]);

  const {
    currentUserId, currentProfile, isLoadingProfile, conversations, isLoadingConversations,
    conversationListError, activeId, isThreadOpen, messages, activeMessageActionsId,
    copyStatus, isLoadingMessages, messageError, isMessageLoadError,
    hasOlderMessages, isLoadingOlderMessages, olderMessagesError, deliveredMessageIds,
    seenUserIdsByMessageId, draft, attachmentNotice, lightboxAttachment,
    pendingSendCount, search, searchResults,
    isSearching, searchError, openingUserId, conversationError, searchInputRef,
    messageInputRef, messagesEndRef,
    messagesScrollRef, shouldScrollToLatestRef, loadingOlderRef,
    showJumpToLatest, activeConversation, normalizedSearch,
    selectedAttachments, setIsThreadOpen, setActiveMessageActionsId,
    quickReactionEmojis, isSavingQuickReactions, quickReactionPreferencesError,
    conversationPins, replyTarget, forwardTarget, actionError, highlightedMessageId,
    activeTypers, notifyTypingActivity,
    selectedForwardMessages, selectMessageForForward, startForwardSelectedMessages,
    setShowJumpToLatest, setLightboxAttachment,
    setSearch, setConversationError, setSearchResults,
    setSearchError, setIsSearching, setDraft, draftsByConversation, openConversation, closeActiveConversation,
    retryConversationLoad, retryMessageLoad, refreshCurrentView, loadOlderMessages, copyMessage, enqueueMessage, retryAttachmentUpload, retryStagedAttachment,
    openDirectConversation, queueSelectedFiles, sendFilesDirectly, removeSelectedFile, removeSelectedFolder, handleSend,
    setReplyTarget, setForwardTarget, reactToMessage, addReactionToMessage, updateQuickReactionEmojis, resetQuickReactionEmojis,
    togglePin, recallOwnMessage,
    deleteMessageForMe, recallAttachment, hideAttachmentForMe,
    forwardMessageToConversations, navigateToMessage, sendEditedImage, sendVoiceMessage,
    clearSelectedMessages, copySelectedMessages, saveMessageAttachments,
    saveSelectedFolders, recallSelectedMessages, deleteSelectedMessages,
    deleteGroup, leaveGroup,
    blockedUsers, activeBlockStatus, setConversationMute, clearConversation, blockUser, unblockUser,
    friendships, friendProfilesById, isLoadingFriendships,
    activeFriendRelationship, sendFriendRequest, respondFriendRequest, cancelFriendRequest,
    unfriendUser, acceptRequestConversation, setConversationArchive, markNotificationsReadByKind,
    keywordEffectsByConversation, activeKeywordEffect, setActiveKeywordEffect,
    updateConversationKeywordEffects, triggerKeywordEffect,
    scheduledMessages, scheduleMessageForConversation, updateScheduledMessage,
    cancelScheduledMessage, sendScheduledMessageNow,
    userNotifications, isLoadingUserNotifications, markNotificationRead,
    revealSpoilerMessage, consumeViewOnceMessage,
    editMessage,
    setConversationPin, setConversationDisappearing, openSavedConversation,
    createGroupPoll, voteGroupPoll, closeGroupPoll, handleGroupMembersAdded,
    activeGroupJoinRequests, isActiveGroupAdmin,
    toggleGroupMemberApproval, reviewPendingGroupJoinRequest, refreshActiveGroupJoinRequests,
  } = useChatController({
    onIncomingMessageNotification: handleIncomingMessageNotification,
    onIncomingUserNotification: handleIncomingUserNotification,
  });

  useEffect(() => {
    const root = chatRootRef.current;
    if (!root) return;

    const findVerticalScrollElement = (target: EventTarget | null): HTMLElement | null => {
      let element = target instanceof HTMLElement ? target : null;
      while (element && element !== root) {
        const overflowY = window.getComputedStyle(element).overflowY;
        if (overflowY === "auto" || overflowY === "scroll") return element;
        element = element.parentElement;
      }
      return null;
    };

    const clearGesture = () => {
      pullToRefreshGestureRef.current = null;
      setPullToRefreshDistance(0);
    };

    const handleTouchStart = (event: TouchEvent) => {
      if (
        !window.matchMedia("(max-width: 767px)").matches ||
        isPullRefreshActiveRef.current ||
        event.touches.length !== 1
      ) {
        clearGesture();
        return;
      }
      const touch = event.touches[0];
      const scrollElement = findVerticalScrollElement(event.target);
      if (!touch || !scrollElement || scrollElement.scrollTop > 1) {
        clearGesture();
        return;
      }
      pullToRefreshGestureRef.current = {
        startX: touch.clientX,
        startY: touch.clientY,
        scrollElement,
        distance: 0,
      };
    };

    const handleTouchMove = (event: TouchEvent) => {
      const gesture = pullToRefreshGestureRef.current;
      const touch = event.touches[0];
      if (!gesture || !touch || event.touches.length !== 1) return;

      const deltaX = touch.clientX - gesture.startX;
      const deltaY = touch.clientY - gesture.startY;
      if (Math.abs(deltaX) > 18 && Math.abs(deltaX) > Math.abs(deltaY)) {
        clearGesture();
        return;
      }
      if (deltaY < 0 || gesture.scrollElement.scrollTop > 1) {
        clearGesture();
        return;
      }
      if (deltaY < 8) return;

      if (event.cancelable) event.preventDefault();
      gesture.distance = Math.min(92, deltaY * 0.65);
      setPullToRefreshDistance(gesture.distance);
    };

    const handleTouchEnd = () => {
      const gesture = pullToRefreshGestureRef.current;
      pullToRefreshGestureRef.current = null;
      if (!gesture || gesture.distance < 68 || isPullRefreshActiveRef.current) {
        setPullToRefreshDistance(0);
        return;
      }

      if (!refreshCurrentView()) {
        setPullToRefreshDistance(0);
        return;
      }
      isPullRefreshActiveRef.current = true;
      pullRefreshObservedLoadingRef.current = false;
      setIsPullRefreshing(true);
    };

    const handleTouchCancel = () => clearGesture();
    root.addEventListener("touchstart", handleTouchStart, { passive: true });
    root.addEventListener("touchmove", handleTouchMove, { passive: false });
    root.addEventListener("touchend", handleTouchEnd, { passive: true });
    root.addEventListener("touchcancel", handleTouchCancel, { passive: true });
    return () => {
      root.removeEventListener("touchstart", handleTouchStart);
      root.removeEventListener("touchmove", handleTouchMove);
      root.removeEventListener("touchend", handleTouchEnd);
      root.removeEventListener("touchcancel", handleTouchCancel);
      pullToRefreshGestureRef.current = null;
    };
  }, [refreshCurrentView]);

  useEffect(() => {
    if (!isPullRefreshing) return;
    const isRefreshPending =
      isLoadingConversations ||
      isLoadingFriendships ||
      isLoadingUserNotifications ||
      (Boolean(activeId && isThreadOpen) && isLoadingMessages);
    if (isRefreshPending) {
      pullRefreshObservedLoadingRef.current = true;
      return;
    }
    if (!pullRefreshObservedLoadingRef.current) return;

    isPullRefreshActiveRef.current = false;
    pullRefreshObservedLoadingRef.current = false;
    setIsPullRefreshing(false);
    setPullToRefreshDistance(0);
    playMessageNotificationChime();
  }, [
    activeId,
    isLoadingConversations,
    isLoadingFriendships,
    isLoadingMessages,
    isLoadingUserNotifications,
    isPullRefreshing,
    isThreadOpen,
  ]);

  useEffect(() => {
    if (!callClient || !currentUserId) return;
    let active = true;
    let lastCheckedAt = 0;

    const kickRevokedSession = async () => {
      if (!active) return;
      await callClient.auth.signOut({ scope: "local" });
      router.replace("/login?session=revoked");
    };

    const verifySessionIfDue = async () => {
      if (!active) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      const now = Date.now();
      if (now - lastCheckedAt < 25_000) return;
      lastCheckedAt = now;

      try {
        const { data, error } = await callClient.auth.getUser();
        if (!active) return;
        const code = (error as { code?: unknown } | null)?.code;
        const status = (error as { status?: unknown } | null)?.status;
        const isRevoked =
          code === "session_not_found" ||
          code === "user_not_found" ||
          code === "bad_jwt" ||
          status === 401 ||
          status === 403 ||
          (!error && !data.user);
        if (isRevoked) {
          await kickRevokedSession();
        }
      } catch {
        // Ignore transient network failures when verifying session health.
      }
    };

    const handleVisibilityOrFocus = () => {
      void verifySessionIfDue();
    };
    window.addEventListener("focus", handleVisibilityOrFocus);
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);

    const unsubscribeBroadcast = subscribeToPasswordChange(callClient, currentUserId, () => {
      void kickRevokedSession();
    });

    return () => {
      active = false;
      window.removeEventListener("focus", handleVisibilityOrFocus);
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      unsubscribeBroadcast();
    };
  }, [callClient, currentUserId, router]);

  const handleMobileThreadBack = useCallback(() => {
    if (typeof window === "undefined") {
      setIsThreadOpen(false);
      return;
    }
    if (!window.matchMedia("(max-width: 767px)").matches) {
      setIsThreadOpen(false);
      return;
    }
    if (
      window.history.state &&
      typeof window.history.state === "object" &&
      window.history.state.halooMobileThread
    ) {
      window.history.back();
      return;
    }
    setIsThreadOpen(false);
  }, [setIsThreadOpen]);

  useEffect(() => {
    const handlePopState = () => {
      if (!window.matchMedia("(max-width: 767px)").matches) return;
      setIsThreadOpen(false);
      setIsConversationDetailsOpen(false);
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [setIsThreadOpen]);

  const [peerProfileTarget, setPeerProfileTarget] = useState<UserProfile | null>(null);
  const [activeViewOnce, setActiveViewOnce] = useState<ActiveViewOnceContent | null>(null);
  const [prevViewOnceConvId, setPrevViewOnceConvId] = useState<string | null>(activeId);
  if (prevViewOnceConvId !== activeId) {
    setPrevViewOnceConvId(activeId);
    if (activeViewOnce) setActiveViewOnce(null);
  }
  const [openingViewOnceId, setOpeningViewOnceId] = useState<string | null>(null);
  const [detailsRequestedView, setDetailsRequestedView] = useState<{
    view: "main" | "join-requests";
    seq: number;
  } | null>(null);
  const [groupToast, setGroupToast] = useState<string | null>(null);
  useEffect(() => {
    if (!groupToast) return;
    const timer = window.setTimeout(() => setGroupToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [groupToast]);
  const { setActiveMainConversationId, setMiniVideoPortalElement } = useGlobalMedia();
  const handleMiniVideoPortalRef = useCallback(
    (element: HTMLDivElement | null) => {
      setMiniVideoPortalElement(element);
    },
    [setMiniVideoPortalElement],
  );

  useEffect(() => {
    setActiveMainConversationId(isThreadOpen ? activeId : null);
  }, [activeId, isThreadOpen, setActiveMainConversationId]);

  const voiceRecorder = useVoiceRecorder({
    conversationId: activeId,
    onSendVoice: (file, durationSeconds, _targetConversationId, transcript) =>
      sendVoiceMessage(file, durationSeconds, transcript),
  });

  useEffect(() => {
    layoutCountRef.current = layoutCount;
  }, [layoutCount]);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  useEffect(() => {
    splitSlotsRef.current = splitSlots;
  }, [splitSlots]);

  useEffect(() => {
    latestConversationDragRef.current = conversationDrag;
  }, [conversationDrag]);

  const [isPrivacyBlurActive, setIsPrivacyBlurActive] = useState(false);
  useEffect(() => {
    const handlePrivacyKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "x") {
        event.preventDefault();
        setIsPrivacyBlurActive((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handlePrivacyKeyDown);
    return () => window.removeEventListener("keydown", handlePrivacyKeyDown);
  }, []);

  const callContext = useOptionalHalooCall();
  const syncChatCallState = callContext?.syncChatCallState;
  const activeCallBanner = callContext?.activeCallBanner ?? null;
  const joinableGroupCall = callContext?.joinableGroupCall ?? null;
  const joinGroupCall = callContext?.joinGroupCall;
  const returnToCall = callContext?.returnToCall;
  const endOrDeclineCurrentCall = callContext?.endOrDeclineCurrentCall;
  useEffect(() => {
    syncChatCallState?.({
      currentUserId,
      currentProfile,
      conversations,
      activeConversationId: activeConversation?.id ?? null,
    });
  }, [activeConversation?.id, conversations, currentProfile, currentUserId, syncChatCallState]);

  const renderReturnToCallBanner = () => {
    if (
      !activeCallBanner ||
      !returnToCall ||
      !activeConversation ||
      activeConversation.id !== activeCallBanner.conversationId
    ) {
      return null;
    }
    const isIncoming = activeCallBanner.isIncomingPending;
    const statusLabel = isIncoming
      ? activeCallBanner.callType === "video"
        ? "Cuộc gọi video đến"
        : "Cuộc gọi thoại đến"
      : activeCallBanner.status === "connected"
        ? null
        : activeCallBanner.status === "reconnecting"
          ? "Đang kết nối lại..."
          : activeCallBanner.status === "connecting"
            ? "Đang kết nối..."
            : activeCallBanner.status === "ringing"
              ? "Đang đổ chuông..."
              : "Đang gọi...";
    const endLabel = isIncoming ? "Từ chối" : "Kết thúc";

    return (
      <div
        role="region"
        aria-label={translateCurrentUiText("Nhấn để quay lại cuộc gọi")}
        className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-[var(--status-success-solid)] px-3 py-2 text-[var(--status-success-solid-fg)] md:px-5"
      >
        <button
          type="button"
          onClick={() => returnToCall()}
          className="flex min-w-0 flex-1 items-center gap-2 text-left transition hover:opacity-95 focus-visible:outline-2 focus-visible:outline-white"
          title={translateCurrentUiText("Nhấn để quay lại cuộc gọi")}
        >
          <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[var(--status-success-solid-fg)]/90" aria-hidden="true" />
          <Icon
            name={activeCallBanner.callType === "video" ? "video" : "phone"}
            className="h-4 w-4 shrink-0 text-[var(--status-success-solid-fg)]"
          />
          <span className="min-w-0 flex-1 truncate text-[13px] font-semibold leading-tight">
            {activeCallBanner.title}
          </span>
          <span className="shrink-0 text-[12px] font-medium opacity-90 tabular-nums">
            {statusLabel ? <LocalizedText text={statusLabel} /> : formatCallTimer(activeCallBanner.elapsedSeconds)}
          </span>
          <span className="hidden shrink-0 rounded-full bg-white/15 px-2 py-0.5 text-[11px] font-medium sm:inline-block">
            <LocalizedText text={"Nhấn để quay lại"} />
          </span>
          <span className="shrink-0 rounded-full bg-white/15 px-2 py-0.5 text-[11px] font-medium sm:hidden">
            <LocalizedText text={"Quay lại"} />
          </span>
        </button>
        {endOrDeclineCurrentCall ? (
          <button
            type="button"
            onClick={() => endOrDeclineCurrentCall()}
            aria-label={translateCurrentUiText(isIncoming ? "Từ chối" : "Kết thúc cuộc gọi")}
            title={translateCurrentUiText(isIncoming ? "Từ chối" : "Kết thúc cuộc gọi")}
            className="shrink-0 rounded-full bg-[var(--status-error-solid)] px-2.5 py-1 text-[11px] font-semibold text-[var(--status-error-solid-fg)] transition hover:opacity-90 focus-visible:outline-2 focus-visible:outline-white"
          >
            <LocalizedText text={endLabel} />
          </button>
        ) : null}
      </div>
    );
  };

  useEffect(() => {
    openConversationFromNotifRef.current = openConversation;
    setIsThreadOpenFromNotifRef.current = setIsThreadOpen;
  }, [openConversation, setIsThreadOpen]);

  useEffect(() => {
    const openFromNotification = (conversationId: unknown) => {
      if (typeof conversationId === "string" && conversationId.length > 0) {
        openConversationFromNotifRef.current(conversationId);
      }
    };
    const handleServiceWorkerMessage = (event: MessageEvent<unknown>) => {
      if (!event.data || typeof event.data !== "object") return;
      const message = event.data as { type?: unknown; conversationId?: unknown; box?: unknown };
      if (message.type === "haloo:open-conversation") {
        if (message.box === "requests") setActiveNavView("requests");
        openFromNotification(message.conversationId);
      } else if (message.type === "haloo:open-friend-requests") {
        setActiveNavView("friends");
        setIsSidebarCollapsed(false);
        setIsThreadOpen(false);
        void markNotificationsReadByKind(["friend_request", "friend_accepted"]);
      }
    };
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("message", handleServiceWorkerMessage);
    }

    const url = new URL(window.location.href);
    const requestedConversationId = url.searchParams.get("openConversation");
    const requestedBox = url.searchParams.get("box");
    const openFriendRequests = url.searchParams.get("openFriendRequests");
    if (requestedConversationId) {
      if (requestedBox === "requests") {
        window.requestAnimationFrame(() => setActiveNavView("requests"));
      }
      openFromNotification(requestedConversationId);
      url.searchParams.delete("openConversation");
      url.searchParams.delete("box");
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    } else if (openFriendRequests === "1") {
      window.requestAnimationFrame(() => {
        setActiveNavView("friends");
        setIsSidebarCollapsed(false);
        setIsThreadOpen(false);
      });
      void markNotificationsReadByKind(["friend_request", "friend_accepted"]);
      url.searchParams.delete("openFriendRequests");
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    }
    return () => {
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("message", handleServiceWorkerMessage);
      }
    };
  }, [markNotificationsReadByKind, setIsThreadOpen]);

  useEffect(() => {
    return () => {
      if (incomingToastTimerRef.current !== null) {
        window.clearTimeout(incomingToastTimerRef.current);
      }
      if (incomingUserToastTimerRef.current !== null) {
        window.clearTimeout(incomingUserToastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const now = Date.now();
    let nearestExpiryMs = Number.POSITIVE_INFINITY;
    for (const conversation of conversations) {
      if (!conversation.mutedUntil) continue;
      const parsed = Date.parse(conversation.mutedUntil);
      if (Number.isFinite(parsed) && parsed > now && parsed < nearestExpiryMs) {
        nearestExpiryMs = parsed;
      }
    }
    if (!Number.isFinite(nearestExpiryMs)) return;
    const delay = Math.min(2_147_483_647, Math.max(250, nearestExpiryMs - now + 100));
    const timer = window.setTimeout(() => {
      setMuteExpiryNow(Date.now());
    }, delay);
    return () => window.clearTimeout(timer);
  }, [conversations, muteExpiryNow]);

  useEffect(() => {
    if (isLoadingMessages) {
      if (conversationForInitialIdsRef.current !== activeId) {
        initialLoadedMessageIdsRef.current.clear();
      }
      return;
    }

    if (conversationForInitialIdsRef.current !== activeId) {
      conversationForInitialIdsRef.current = activeId;
      initialLoadedMessageIdsRef.current = new Set(
        messages.flatMap((msg) => (msg.client_message_id ? [msg.client_message_id, msg.id] : [msg.id])),
      );
      return;
    }

    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const msg of messages) {
      const key = msg.client_message_id ?? msg.id;
      const isKnown = initialLoadedMessageIdsRef.current.has(key) || initialLoadedMessageIdsRef.current.has(msg.id);
      initialLoadedMessageIdsRef.current.add(key);
      initialLoadedMessageIdsRef.current.add(msg.id);
      if (isKnown || msg.local_send_state || reduceMotion) continue;

      const element = document.getElementById(`message-${msg.id}`);
      if (element && typeof element.animate === "function") {
        element.style.transformOrigin = msg.sender_id === currentUserId ? "right bottom" : "left bottom";
        element.animate(
          [
            { opacity: 0, transform: "scale(0.8) translateY(16px)" },
            { opacity: 1, transform: "scale(1.025) translateY(-2px)", offset: 0.65 },
            { transform: "scale(0.995) translateY(1px)", offset: 0.85 },
            { opacity: 1, transform: "scale(1) translateY(0)" },
          ],
          {
            duration: 280,
            easing: "cubic-bezier(0.2, 0.9, 0.3, 1.2)",
            fill: "both",
          },
        );
      }
    }
  }, [activeId, currentUserId, isLoadingMessages, messages]);

  const seenAvatarPositionsRef = useRef<{
    conversationId: string | null;
    rects: Map<string, { top: number; left: number }>;
  }>({ conversationId: null, rects: new Map() });

  useLayoutEffect(() => {
    const container = messagesScrollRef.current;
    if (!container || !activeId || isLoadingMessages) {
      seenAvatarPositionsRef.current = { conversationId: null, rects: new Map() };
      return;
    }

    const containerRect = container.getBoundingClientRect();
    const elements = Array.from(
      container.querySelectorAll<HTMLElement>("[data-seen-avatar-id]"),
    );
    const nextRects = new Map<string, { top: number; left: number }>();
    for (const element of elements) {
      const readerId = element.dataset.seenAvatarId;
      if (!readerId) continue;
      const rect = element.getBoundingClientRect();
      nextRects.set(readerId, {
        top: rect.top - containerRect.top + container.scrollTop,
        left: rect.left - containerRect.left + container.scrollLeft,
      });
    }

    const previous = seenAvatarPositionsRef.current;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (previous.conversationId === activeId && !reduceMotion) {
      for (const element of elements) {
        if (typeof element.animate !== "function") continue;
        const readerId = element.dataset.seenAvatarId;
        if (!readerId) continue;
        const nextRect = nextRects.get(readerId);
        const prevRect = previous.rects.get(readerId);
        if (!nextRect) continue;

        if (!prevRect) {
          element.animate(
            [
              { opacity: 0, transform: "scale(0.65) translateY(-4px)" },
              { opacity: 1, transform: "scale(1) translateY(0)" },
            ],
            { duration: 220, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
          );
          continue;
        }

        const dx = prevRect.left - nextRect.left;
        const dy = prevRect.top - nextRect.top;
        if (Math.abs(dy) > 2 && Math.abs(dy) < 900) {
          element.animate(
            [
              { transform: `translate3d(${dx}px, ${dy}px, 0)` },
              { transform: "translate3d(0, 0, 0)" },
            ],
            { duration: 300, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
          );
        }
      }
    }

    seenAvatarPositionsRef.current = { conversationId: activeId, rects: nextRects };
  }, [activeId, isLoadingMessages, messages, messagesScrollRef, seenUserIdsByMessageId]);
  useEffect(() => {
    const pendingSearchTarget = pendingSearchTargetRef.current;
    if (!pendingSearchTarget || activeId !== pendingSearchTarget.conversationId || isLoadingMessages) return;
    const { messageId } = pendingSearchTarget;
    pendingSearchTargetRef.current = null;
    void navigateToMessage(messageId);
  }, [activeId, isLoadingMessages, navigateToMessage]);
  const activePeerId = activeConversation?.kind === "direct" ? activeConversation.participant.id : null;
  const presenceUserIds = useMemo(() => {
    const ids = conversations.flatMap((conversation) => conversation.kind === "group"
      ? (conversation.members ?? []).map((member) => member.id)
      : conversation.participant?.id ? [conversation.participant.id] : []);
    if (activeConversation?.kind === "group") {
      ids.push(...(activeConversation.members ?? []).map((member) => member.id));
    } else if (activePeerId) {
      ids.push(activePeerId);
    }
    return [...new Set(ids)].slice(0, 60);
  }, [activeConversation, activePeerId, conversations]);
  const {
    presenceByUserId,
    presenceSynced,
  } = useOnlinePresence(
    currentUserId,
    presenceUserIds,
    currentProfile ? currentProfile.show_activity_status !== false : false,
  );
  const currentUserPresence = currentUserId ? presenceByUserId[currentUserId] ?? null : null;
  const activePeerPresence = activePeerId
    ? getPresenceForUser(presenceByUserId, presenceSynced, activePeerId)
    : null;
  const activeConversationOverride = activeId ? conversationOverrides[activeId] : undefined;
  const activePreferences =
    activeConversationOverride?.preferences ??
    activeConversation?.preferences ??
    DEFAULT_CONVERSATION_PREFERENCES;

  useEffect(() => {
    const root = chatRootRef.current;
    if (!root) return;

    const mobileViewport = window.matchMedia("(max-width: 767px)");
    const visualViewport = window.visualViewport;
    const syncViewport = () => {
      if (!mobileViewport.matches) {
        root.style.removeProperty("--chat-mobile-viewport-height");
        root.style.removeProperty("--chat-mobile-viewport-offset-top");
        root.removeAttribute("data-mobile-keyboard-open");
        return;
      }

      root.style.setProperty(
        "--chat-mobile-viewport-height",
        `${visualViewport?.height ?? window.innerHeight}px`,
      );
      root.style.setProperty(
        "--chat-mobile-viewport-offset-top",
        `${visualViewport?.offsetTop ?? 0}px`,
      );
      root.toggleAttribute(
        "data-mobile-keyboard-open",
        Boolean(visualViewport && window.innerHeight - visualViewport.height > 120),
      );
    };

    syncViewport();
    visualViewport?.addEventListener("resize", syncViewport);
    visualViewport?.addEventListener("scroll", syncViewport);
    window.addEventListener("resize", syncViewport);
    mobileViewport.addEventListener("change", syncViewport);
    return () => {
      visualViewport?.removeEventListener("resize", syncViewport);
      visualViewport?.removeEventListener("scroll", syncViewport);
      window.removeEventListener("resize", syncViewport);
      mobileViewport.removeEventListener("change", syncViewport);
      root.style.removeProperty("--chat-mobile-viewport-height");
      root.style.removeProperty("--chat-mobile-viewport-offset-top");
      root.removeAttribute("data-mobile-keyboard-open");
    };
  }, []);

  useEffect(() => () => {
    const gesture = touchMessageGestureRef.current;
    if (gesture?.timer !== null && gesture?.timer !== undefined) {
      window.clearTimeout(gesture.timer);
    }
  }, []);
  const activeKeywordConfig = activeConversation
    ? (keywordEffectsByConversation[activeConversation.id] ?? null)
    : null;
  const activeKeywordRules = useMemo(() => {
    if (activeKeywordConfig && !activeKeywordConfig.enabled) return [];
    return getEffectiveKeywordRules(activeKeywordConfig);
  }, [activeKeywordConfig]);
  const activeConversationView = useMemo(
    () =>
      activeConversation
        ? {
            ...activeConversation,
            title: activeConversationOverride?.title ?? activeConversation.title,
            avatar_url: activeConversationOverride?.avatar_url ?? activeConversation.avatar_url,
            avatar_path: activeConversationOverride?.avatar_path ?? activeConversation.avatar_path,
            preferences: activePreferences,
            participant: {
              ...activeConversation.participant,
              display_name: activeConversation.kind === "group"
                ? activeConversationOverride?.title ?? activeConversation.title ?? activeConversation.participant.display_name
                : activePreferences.nickname || activeConversation.participant.display_name,
              avatar_url: activeConversationOverride?.avatar_url ??
                activePreferences.avatar_url ??
                activeConversation.avatar_url ??
                activeConversation.participant.avatar_url,
            },
          }
        : null,
    [activeConversation, activeConversationOverride, activePreferences],
  );
  const membersById = useMemo(() => {
    const map = new Map<string, UserProfile>();
    if (activeConversationView?.members) {
      for (const member of activeConversationView.members) {
        map.set(member.id, member);
      }
    }
    if (activeConversationView?.kind !== "group" && activeConversationView?.participant) {
      map.set(activeConversationView.participant.id, activeConversationView.participant);
    }
    return map;
  }, [activeConversationView]);
  const acceptedFriendIds = useMemo(() => {
    const ids = new Set<string>();
    if (!currentUserId) return ids;
    for (const friendship of friendships) {
      if (friendship.status !== "accepted") continue;
      ids.add(friendship.requester_id === currentUserId ? friendship.addressee_id : friendship.requester_id);
    }
    return ids;
  }, [currentUserId, friendships]);

  const incomingFriendRequestCount = useMemo(() => {
    if (!currentUserId) return 0;
    return friendships.filter(
      (item) => item.status === "pending" && item.addressee_id === currentUserId,
    ).length;
  }, [currentUserId, friendships]);

  const {
    chatConversations,
    requestConversations,
    archivedConversations,
    unreadChatCount,
    unreadRequestCount,
  } = useMemo(() => {
    const chats: Conversation[] = [];
    const requests: Conversation[] = [];
    const archived: Conversation[] = [];
    let unreadChats = 0;
    let unreadRequests = 0;

    for (const conversation of conversations) {
      const isUnread = Boolean(
        conversation.hasUnreadMessage || (conversation.unreadMessageCount ?? 0) > 0,
      );
      if (conversation.archivedAt) {
        archived.push(conversation);
        continue;
      }
      const isIncomingReq =
        conversation.kind === "direct" &&
        conversation.inbox_status === "request" &&
        Boolean(conversation.request_initiator_id) &&
        conversation.request_initiator_id !== currentUserId &&
        !acceptedFriendIds.has(conversation.participant.id);
      if (isIncomingReq) {
        requests.push(conversation);
        if (isUnread) unreadRequests += 1;
      } else {
        chats.push(conversation);
        if (isUnread) unreadChats += 1;
      }
    }

    return {
      chatConversations: chats,
      requestConversations: requests,
      archivedConversations: archived,
      unreadChatCount: unreadChats,
      unreadRequestCount: unreadRequests,
    };
  }, [acceptedFriendIds, conversations, currentUserId]);

  const visibleSidebarConversations = useMemo(() => {
    if (activeNavView === "requests") return requestConversations;
    if (activeNavView === "archived") return archivedConversations;
    if (chatFilterTab === "unread") {
      return chatConversations.filter(
        (c) => Boolean(c.hasUnreadMessage || (c.unreadMessageCount ?? 0) > 0),
      );
    }
    if (chatFilterTab === "groups") {
      return chatConversations.filter((c) => c.kind === "group");
    }
    return chatConversations;
  }, [activeNavView, archivedConversations, chatConversations, chatFilterTab, requestConversations]);

  const conversationsById = useMemo(() => {
    const map = new Map<string, Conversation>();
    for (const conv of conversations) {
      map.set(conv.id, conv);
    }
    return map;
  }, [conversations]);

  const isActiveInRequestsBucket = useMemo(
    () => Boolean(activeId && requestConversations.some((c) => c.id === activeId)),
    [activeId, requestConversations],
  );
  const isActiveInArchivedBucket = useMemo(
    () => Boolean(activeId && archivedConversations.some((c) => c.id === activeId)),
    [activeId, archivedConversations],
  );

  const isDesktopFeatureIsolated = useMemo(() => {
    if (layoutCount !== 1) return false;
    if (activeNavView === "friends") return true;
    if (activeNavView === "requests") return !isActiveInRequestsBucket;
    if (activeNavView === "archived") return !isActiveInArchivedBucket;
    return false;
  }, [activeNavView, isActiveInArchivedBucket, isActiveInRequestsBucket, layoutCount]);

  const resolvedSplitSlot1Conv = useMemo(() => {
    const base = splitSlots[0] ? conversationsById.get(splitSlots[0]) ?? null : null;
    if (!base) return null;
    const override = conversationOverrides[base.id];
    return override ? { ...base, ...override } : base;
  }, [conversationOverrides, conversationsById, splitSlots]);
  const resolvedSplitSlot2Conv = useMemo(() => {
    const base = splitSlots[1] ? conversationsById.get(splitSlots[1]) ?? null : null;
    if (!base) return null;
    const override = conversationOverrides[base.id];
    return override ? { ...base, ...override } : base;
  }, [conversationOverrides, conversationsById, splitSlots]);

  useEffect(() => () => {
    splitResizeCleanupRef.current?.();
    dragCleanupRef.current?.();
  }, []);

  const latestDragActionsRef = useRef({
    activeNavView,
    openConversation,
    closeActiveConversation,
  });
  useEffect(() => {
    latestDragActionsRef.current = {
      activeNavView,
      openConversation,
      closeActiveConversation,
    };
  }, [activeNavView, closeActiveConversation, openConversation]);

  const armConversationDrag = useCallback(
    (
      conversation: Conversation,
      displayName: string,
      avatarUrl: string | null,
      event: ReactPointerEvent<HTMLButtonElement>,
    ) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      if (typeof window === "undefined" || !window.matchMedia("(min-width: 768px)").matches) {
        return;
      }
      if ((event.target as HTMLElement | null)?.closest("[data-no-row-drag='true']")) return;

      dragCleanupRef.current?.();

      const gesture = {
        pointerId: event.pointerId,
        pointerType: event.pointerType,
        startX: event.clientX,
        startY: event.clientY,
        conversation,
        displayName,
        avatarUrl,
        active: false,
        timerId: null as number | null,
      };
      conversationDragArmRef.current = gesture;

      const evaluateSplitTarget = (clientX: number, clientY: number): SplitDragTarget | null => {
        const container = splitContainerRef.current;
        if (!container) return null;
        const rect = container.getBoundingClientRect();
        if (
          rect.width <= 0 ||
          clientX < rect.left ||
          clientX > rect.right ||
          clientY < rect.top ||
          clientY > rect.bottom
        ) {
          return null;
        }

        const elements = document.elementsFromPoint(clientX, clientY);
        for (const element of elements) {
          const replaceEl = (element as HTMLElement).closest?.<HTMLElement>("[data-split-replace-slot]");
          if (replaceEl) {
            const rawSlot = replaceEl.dataset.splitReplaceSlot;
            if (rawSlot === "0" || rawSlot === "1" || rawSlot === "2") {
              return { kind: "replace-slot", slot: Number(rawSlot) as 0 | 1 | 2 };
            }
          }
        }

        const relX = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        const curLayout = layoutCountRef.current;
        if (curLayout === 1) {
          if (!activeIdRef.current) {
            return { kind: "replace-slot", slot: 0 };
          }
          return { kind: "split-side", side: relX < 0.5 ? "left" : "right" };
        }
        if (curLayout === 2) {
          if (relX < 0.34) return { kind: "split-side", side: "left" };
          if (relX <= 0.66) return { kind: "split-side", side: "middle" };
          return { kind: "split-side", side: "right" };
        }
        if (relX < 0.333) return { kind: "replace-slot", slot: 0 };
        if (relX <= 0.667) return { kind: "replace-slot", slot: 1 };
        return { kind: "replace-slot", slot: 2 };
      };

      const activateDrag = (curX: number, curY: number) => {
        if (gesture.active || conversationDragArmRef.current !== gesture) return;
        gesture.active = true;
        suppressRowClickUntilRef.current = Date.now() + 450;
        setConversationDrag({
          conversationId: conversation.id,
          conversation,
          displayName,
          avatarUrl,
          clientX: curX,
          clientY: curY,
          target: evaluateSplitTarget(curX, curY),
        });
      };

      if (event.pointerType === "touch") {
        gesture.timerId = window.setTimeout(() => {
          if (conversationDragArmRef.current !== gesture) return;
          try {
            navigator.vibrate?.(12);
          } catch {
            // Ignore vibration unavailable
          }
          activateDrag(gesture.startX, gesture.startY);
        }, 260);
      }

      const cleanup = () => {
        if (gesture.timerId !== null) {
          window.clearTimeout(gesture.timerId);
          gesture.timerId = null;
        }
        if (conversationDragArmRef.current === gesture) {
          conversationDragArmRef.current = null;
        }
        dragCleanupRef.current = null;
        setConversationDrag(null);
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onCancelOrBlur);
        window.removeEventListener("touchmove", onTouchMove);
        window.removeEventListener("blur", onCancelOrBlur);
      };

      const onTouchMove = (touchEvent: TouchEvent) => {
        if (conversationDragArmRef.current !== gesture) return;
        if (gesture.active && touchEvent.cancelable) {
          touchEvent.preventDefault();
        }
      };

      const onPointerMove = (moveEvent: PointerEvent) => {
        if (conversationDragArmRef.current !== gesture || moveEvent.pointerId !== gesture.pointerId) {
          return;
        }
        const dx = moveEvent.clientX - gesture.startX;
        const dy = moveEvent.clientY - gesture.startY;
        const distance = Math.hypot(dx, dy);

        if (!gesture.active) {
          if (gesture.pointerType === "touch") {
            if (distance > 8) cleanup();
          } else if (distance > 6) {
            activateDrag(moveEvent.clientX, moveEvent.clientY);
          }
          return;
        }

        setConversationDrag({
          conversationId: conversation.id,
          conversation,
          displayName,
          avatarUrl,
          clientX: moveEvent.clientX,
          clientY: moveEvent.clientY,
          target: evaluateSplitTarget(moveEvent.clientX, moveEvent.clientY),
        });
      };

      const onPointerUp = (upEvent: PointerEvent) => {
        if (conversationDragArmRef.current !== gesture || upEvent.pointerId !== gesture.pointerId) {
          return;
        }
        const wasActive = gesture.active;
        const finalTarget = wasActive
          ? evaluateSplitTarget(upEvent.clientX, upEvent.clientY)
          : latestConversationDragRef.current?.target ?? null;
        cleanup();
        if (!wasActive || !finalTarget) return;

        suppressRowClickUntilRef.current = Date.now() + 300;
        const actions = latestDragActionsRef.current;
        if (actions.activeNavView === "friends") setActiveNavView("chats");
        setIsConversationDetailsOpen(false);

        const curLayout = layoutCountRef.current;
        const existingMain = activeIdRef.current;
        const [slot1, slot2] = splitSlotsRef.current;

        if (finalTarget.kind === "replace-slot") {
          const slot = finalTarget.slot;
          if (slot === 0) {
            actions.openConversation(conversation.id);
          } else if (slot === 1) {
            setSplitSlots([conversation.id, slot2]);
          } else {
            setSplitSlots([slot1, conversation.id]);
          }
          setFocusedSlotIndex(slot);
          return;
        }

        const side = finalTarget.side;
        if (curLayout === 1) {
          if (!existingMain || existingMain === conversation.id) {
            actions.openConversation(conversation.id);
            setFocusedSlotIndex(0);
            return;
          }
          setSplitRatios([1, 1, 1]);
          if (side === "left") {
            actions.openConversation(conversation.id);
            setLayoutCount(2);
            setSplitSlots([existingMain, null]);
            setFocusedSlotIndex(0);
          } else {
            setLayoutCount(2);
            setSplitSlots([conversation.id, null]);
            setFocusedSlotIndex(1);
          }
          return;
        }

        if (curLayout === 2) {
          const first = existingMain;
          const second = slot1;
          if (conversation.id === first || conversation.id === second) {
            const other = conversation.id === first ? second : first;
            if (!other) return;
            if (side === "left") {
              actions.openConversation(conversation.id);
              setSplitSlots([other, slot2]);
              setFocusedSlotIndex(0);
            } else {
              actions.openConversation(other);
              setSplitSlots([conversation.id, slot2]);
              setFocusedSlotIndex(1);
            }
            return;
          }
          setSplitRatios([1, 1, 1]);
          if (side === "left") {
            actions.openConversation(conversation.id);
            setLayoutCount(3);
            setSplitSlots([first, second]);
            setFocusedSlotIndex(0);
          } else if (side === "middle") {
            setLayoutCount(3);
            setSplitSlots([conversation.id, second]);
            setFocusedSlotIndex(1);
          } else {
            setLayoutCount(3);
            setSplitSlots([second, conversation.id]);
            setFocusedSlotIndex(2);
          }
        }
      };

      const onCancelOrBlur = () => {
        if (conversationDragArmRef.current === gesture) {
          cleanup();
        }
      };

      dragCleanupRef.current = cleanup;
      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
      window.addEventListener("pointercancel", onCancelOrBlur);
      window.addEventListener("touchmove", onTouchMove, { passive: false });
      window.addEventListener("blur", onCancelOrBlur);
    },
    [],
  );

  const handleSidebarOpenConversation = useCallback(
    (conversationId: string) => {
      if (Date.now() < suppressRowClickUntilRef.current) return;
      const isMobile = typeof window !== "undefined" && window.innerWidth < 768;
      if (!isMobile && layoutCount > 1 && focusedSlotIndex > 0) {
        const targetIndex = (focusedSlotIndex - 1) as 0 | 1;
        setSplitSlots((current) => {
          const next: [string | null, string | null] = [current[0], current[1]];
          next[targetIndex] = conversationId;
          return next;
        });
        return;
      }
      openConversation(conversationId);
    },
    [focusedSlotIndex, layoutCount, openConversation],
  );

  const handlePaneDrop = useCallback(
    (targetSlot: 0 | 1 | 2, event: ReactDragEvent<HTMLElement>) => {
      const sourceSlotRaw = event.dataTransfer.getData("application/x-haloo-pane-slot");
      const draggedConvId = event.dataTransfer.getData("application/x-haloo-conversation");
      if (!sourceSlotRaw && !draggedConvId) return;
      event.preventDefault();
      setDropTargetSlot(null);

      if (sourceSlotRaw === "0" || sourceSlotRaw === "1" || sourceSlotRaw === "2") {
        const sourceSlot = Number(sourceSlotRaw) as 0 | 1 | 2;
        if (sourceSlot === targetSlot) return;
        const slot0 = activeId;
        const slot1 = splitSlots[0];
        const slot2 = splitSlots[1];
        const vals: [string | null, string | null, string | null] = [slot0, slot1, slot2];
        const temp = vals[sourceSlot];
        vals[sourceSlot] = vals[targetSlot];
        vals[targetSlot] = temp;
        if (vals[0]) {
          if (vals[0] !== activeId) openConversation(vals[0]);
        } else if (activeId) {
          closeActiveConversation();
        }
        setSplitSlots([vals[1], vals[2]]);
        setFocusedSlotIndex(targetSlot);
        return;
      }

      if (draggedConvId) {
        if (targetSlot === 0) {
          if (activeNavView === "friends") setActiveNavView("chats");
          openConversation(draggedConvId);
        } else {
          const idx = (targetSlot - 1) as 0 | 1;
          setSplitSlots((current) => {
            const next: [string | null, string | null] = [current[0], current[1]];
            next[idx] = draggedConvId;
            return next;
          });
        }
        setFocusedSlotIndex(targetSlot);
      }
    },
    [activeId, activeNavView, closeActiveConversation, openConversation, splitSlots],
  );

  const handleSplitDividerPointerDown = useCallback(
    (dividerIndex: 0 | 1, event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      const leftEl = dividerIndex === 0 ? pane0Ref.current : pane1Ref.current;
      const rightEl = dividerIndex === 0 ? pane1Ref.current : pane2Ref.current;
      if (!leftEl || !rightEl) return;

      event.preventDefault();
      splitResizeCleanupRef.current?.();

      const startClientX = event.clientX;
      const startLeftPx = leftEl.getBoundingClientRect().width;
      const startRightPx = rightEl.getBoundingClientRect().width;
      const totalPairPx = startLeftPx + startRightPx;
      if (totalPairPx <= 0) return;

      const leftWeightStart = splitRatios[dividerIndex];
      const rightWeightStart = splitRatios[dividerIndex + 1];
      const totalWeight = leftWeightStart + rightWeightStart;
      const minPanePx = 205;
      const pointerId = event.pointerId;
      let latestLeftWeight = leftWeightStart;
      let latestRightWeight = rightWeightStart;
      let rafId = 0;

      setIsResizingSplitPane(true);

      const onPointerMove = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== pointerId) return;
        const delta = moveEvent.clientX - startClientX;
        const clampedLeft = Math.max(minPanePx, Math.min(totalPairPx - minPanePx, startLeftPx + delta));
        const clampedRight = Math.max(minPanePx, totalPairPx - clampedLeft);
        latestLeftWeight = (clampedLeft / totalPairPx) * totalWeight;
        latestRightWeight = (clampedRight / totalPairPx) * totalWeight;
        if (rafId) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = 0;
          leftEl.style.flex = `${latestLeftWeight.toFixed(4)} 1 0%`;
          rightEl.style.flex = `${latestRightWeight.toFixed(4)} 1 0%`;
        });
      };

      const finish = (upEvent: PointerEvent) => {
        if (upEvent.pointerId !== pointerId) return;
        cleanup();
        setSplitRatios((current) => {
          const next: [number, number, number] = [current[0], current[1], current[2]];
          next[dividerIndex] = Number(latestLeftWeight.toFixed(4));
          next[dividerIndex + 1] = Number(latestRightWeight.toFixed(4));
          return next;
        });
      };

      const cleanup = () => {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", finish);
        setIsResizingSplitPane(false);
        splitResizeCleanupRef.current = null;
      };

      splitResizeCleanupRef.current = cleanup;
      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", finish);
    },
    [splitRatios],
  );

  const isDirectConversation = activeConversationView?.kind === "direct";
  const activePeerIsFriend = activeFriendRelationship.state === "friends";
  const isActiveConversationRequest = Boolean(
    isDirectConversation &&
      activeConversationView?.inbox_status === "request" &&
      !activePeerIsFriend,
  );
  const isIncomingRequest = Boolean(
    isActiveConversationRequest &&
      activeConversationView?.request_initiator_id &&
      activeConversationView.request_initiator_id !== currentUserId,
  );
  const isOutgoingRequest = Boolean(isActiveConversationRequest && !isIncomingRequest);
  const activeRequestMessageCount = activeConversationView?.request_message_count ?? 0;
  const isStrangerMessageLimitReached = isOutgoingRequest && activeRequestMessageCount >= 3;
  const canCallActiveConversation = Boolean(
    activeConversationView &&
      currentUserId &&
      activeConversationView.kind !== "saved" &&
      !activeConversationView.dissolved_at &&
      activeBlockStatus === "none" &&
      (!isDirectConversation || (activePeerIsFriend && !isActiveConversationRequest)),
  );

  const handleCallBack = useCallback(
    (media: CallMedia) => {
      if (!activeConversationView || !currentUserId) return;
      if (!canCallActiveConversation) {
        setConversationError(
          translateCurrentUiText("Hãy kết bạn trước khi thực hiện cuộc gọi thoại hoặc video."),
        );
        return;
      }
      void startHalooCall({
        client: callClient,
        router,
        conversationId: activeConversationView.id,
        isGroup: activeConversationView.kind === "group",
        currentUserId,
        currentUserProfile: currentProfile,
        participant: activeConversationView.participant,
        members: activeConversationView.members,
        media,
      });
    },
    [
      activeConversationView,
      callClient,
      canCallActiveConversation,
      currentProfile,
      currentUserId,
      router,
      setConversationError,
    ],
  );
  const handlePreferencesChange = useCallback((preferences: ConversationPreferences) => {
    if (!activeId) return;
    setConversationOverrides((current) => ({
      ...current,
      [activeId]: { ...current[activeId], preferences },
    }));
  }, [activeId]);
  const handleConversationChange = useCallback((updates: {
    title?: string;
    avatar_url?: string | null;
    avatar_path?: string | null;
  }) => {
    if (!activeId) return;
    setConversationOverrides((current) => ({
      ...current,
      [activeId]: { ...current[activeId], ...updates },
    }));
  }, [activeId]);
  const { folders: selectedFolders, files: selectedStandaloneFiles } =
    groupFolderAttachments(selectedAttachments);
  const draftUrls = useMemo(() => {
    const matches = draft.match(/(https?:\/\/[^\s<>"{}|\\^`[\]]+|www\.[^\s<>"{}|\\^`[\]]+)/gi);
    return matches ? Array.from(new Set(matches)) : [];
  }, [draft]);
  const mediaGallery = useMemo(
    () => messages.flatMap((message) =>
      message.recalled_at
        ? []
        : (message.attachments ?? []).filter(
            (attachment) =>
              (attachment.file_kind === "image" || isVideoAttachment(attachment)) &&
              !attachment.recalled_at,
          ),
    ),
    [messages],
  );
  const findAttachmentMessage = useCallback(
    (targetAttachment: ChatAttachment) =>
      messages.find((message) =>
        (targetAttachment.message_id && message.id === targetAttachment.message_id) ||
        (message.attachments ?? []).some((attachment) => attachment.id === targetAttachment.id),
      ),
    [messages],
  );
  const buildSingleAttachmentForwardTarget = useCallback(
    (targetAttachment: ChatAttachment, parentMessage?: ChatMessage): ChatMessage => {
      const currentMessage = parentMessage ?? findAttachmentMessage(targetAttachment);
      const activeSiblingCount = (currentMessage?.attachments ?? []).filter((attachment) => !attachment.recalled_at).length;
      return {
        id: currentMessage?.id || targetAttachment.message_id || crypto.randomUUID(),
        conversation_id: currentMessage?.conversation_id || targetAttachment.conversation_id || activeId || "",
        sender_id: currentMessage?.sender_id || targetAttachment.sender_id || currentUserId || "",
        client_message_id: currentMessage?.client_message_id || null,
        body: currentMessage && activeSiblingCount <= 1 ? currentMessage.body : "",
        created_at: currentMessage?.created_at || new Date().toISOString(),
        attachments: [targetAttachment],
      };
    },
    [activeId, currentUserId, findAttachmentMessage],
  );
  const messagesById = useMemo(
    () => new Map(messages.map((message) => [message.id, message])),
    [messages],
  );
  const groupMentionNames = useMemo(
    () =>
      activeConversationView?.kind === "group"
        ? buildGroupMentionCandidates([
            ...(activeConversationView.members ?? []),
            ...(currentProfile ? [currentProfile] : []),
          ])
        : [],
    [activeConversationView, currentProfile],
  );
  const recentContactCandidates = useMemo(() => {
    const byId = new Map<string, UserProfile>();
    for (const conv of conversations) {
      if (conv.kind === "direct" && conv.participant.id) {
        byId.set(conv.participant.id, conv.participant);
      } else if (conv.kind === "group" && conv.members) {
        for (const member of conv.members) {
          if (member.id && member.id !== currentUserId) {
            byId.set(member.id, member);
          }
        }
      }
    }
    for (const friend of Object.values(friendProfilesById)) {
      if (friend.id && friend.id !== currentUserId) {
        byId.set(friend.id, friend);
      }
    }
    return [...byId.values()];
  }, [conversations, currentUserId, friendProfilesById]);
  const pinsByMessageId = useMemo(
    () => new Map(conversationPins.map((pin) => [pin.message_id, pin])),
    [conversationPins],
  );
  const selectedForwardIdSet = useMemo(
    () => new Set(selectedForwardMessages.map((message) => message.id)),
    [selectedForwardMessages],
  );
  const selectedMessagesHaveText = selectedForwardMessages.some(
    (message) => Boolean(message.body?.trim()),
  );
  const selectedMessagesHaveAttachments = selectedForwardMessages.some(
    (message) => Boolean(message.attachments?.length),
  );
  const selectionIsTextOnly = selectedMessagesHaveText && !selectedMessagesHaveAttachments;
  const selectionIsFolderOnly = selectedForwardMessages.length > 0 &&
    !selectedMessagesHaveText &&
    selectedForwardMessages.every(
      (message) => (message.attachments ?? []).length > 0 &&
        (message.attachments ?? []).every((att) => Boolean(att.folder_name)),
    );
  const canRecallSelection = selectedForwardMessages.length > 0 &&
    selectedForwardMessages.every((message) => message.sender_id === currentUserId);
  const visiblePins = useMemo(
    () => conversationPins.filter((pin) => {
      const message = messagesById.get(pin.message_id) ?? pin.message;
      return !message?.recalled_at;
    }),
    [conversationPins, messagesById],
  );
  const isPinnedPanelOpen = expandedPinnedConversationId === activeId;
  const latestUiActionsRef = useRef({
    openConversation,
    enqueueMessage,
    retryAttachmentUpload,
    handleCallBack,
    navigateToMessage,
    setReplyTarget,
    setForwardTarget,
    setForwardError,
    selectMessageForForward,
    setActiveMessageActionsId,
    setLightboxAttachment,
    reactToMessage,
    addReactionToMessage,
    updateQuickReactionEmojis,
    resetQuickReactionEmojis,
    copyMessage,
    saveMessageAttachments,
    deleteMessageForMe,
    recallOwnMessage,
    togglePin,
    hideAttachmentForMe,
    recallAttachment,
    buildSingleAttachmentForwardTarget,
  });
  useEffect(() => {
    latestUiActionsRef.current = {
      openConversation,
      enqueueMessage,
      retryAttachmentUpload,
      handleCallBack,
      navigateToMessage,
      setReplyTarget,
      setForwardTarget,
      setForwardError,
      selectMessageForForward,
      setActiveMessageActionsId,
      setLightboxAttachment,
      reactToMessage,
      addReactionToMessage,
      updateQuickReactionEmojis,
      resetQuickReactionEmojis,
      copyMessage,
      saveMessageAttachments,
      deleteMessageForMe,
      recallOwnMessage,
      togglePin,
      hideAttachmentForMe,
      recallAttachment,
      buildSingleAttachmentForwardTarget,
    };
  }, [
    openConversation,
    enqueueMessage,
    retryAttachmentUpload,
    handleCallBack,
    navigateToMessage,
    setReplyTarget,
    setForwardTarget,
    selectMessageForForward,
    setActiveMessageActionsId,
    setLightboxAttachment,
    reactToMessage,
    addReactionToMessage,
    updateQuickReactionEmojis,
    resetQuickReactionEmojis,
    copyMessage,
    saveMessageAttachments,
    deleteMessageForMe,
    recallOwnMessage,
    togglePin,
    hideAttachmentForMe,
    recallAttachment,
    buildSingleAttachmentForwardTarget,
  ]);

  const stableUiActions = useMemo(
    () => ({
      openConversation: (id: string) => latestUiActionsRef.current.openConversation(id),
      enqueueMessage: (message: ChatMessage) => latestUiActionsRef.current.enqueueMessage(message),
      retryAttachmentUpload: (message: ChatMessage, attachmentId: string) =>
        latestUiActionsRef.current.retryAttachmentUpload(message, attachmentId),
      handleCallBack: (media: CallMedia) => latestUiActionsRef.current.handleCallBack(media),
      navigateToMessage: (messageId: string) => latestUiActionsRef.current.navigateToMessage(messageId),
      setReplyTarget: (message: ChatMessage | null) => latestUiActionsRef.current.setReplyTarget(message),
      setForwardTarget: (messagesToForward: ChatMessage[] | null) =>
        latestUiActionsRef.current.setForwardTarget(messagesToForward),
      setForwardError: (err: string | null) => latestUiActionsRef.current.setForwardError(err),
      selectMessageForForward: (message: ChatMessage) =>
        latestUiActionsRef.current.selectMessageForForward(message),
      setActiveMessageActionsId: (
        value: string | null | ((current: string | null) => string | null),
      ) => latestUiActionsRef.current.setActiveMessageActionsId(value),
      setLightboxAttachment: (attachment: ChatAttachment | null) =>
        latestUiActionsRef.current.setLightboxAttachment(attachment),
      reactToMessage: (message: ChatMessage, emoji: string) =>
        latestUiActionsRef.current.reactToMessage(message, emoji),
      addReactionToMessage: (message: ChatMessage, emoji: string) =>
        latestUiActionsRef.current.addReactionToMessage(message, emoji),
      updateQuickReactionEmojis: (emojis: string[]) =>
        latestUiActionsRef.current.updateQuickReactionEmojis(emojis),
      resetQuickReactionEmojis: () => latestUiActionsRef.current.resetQuickReactionEmojis(),
      copyMessage: (message: ChatMessage) => latestUiActionsRef.current.copyMessage(message),
      saveMessageAttachments: (message: ChatMessage) =>
        latestUiActionsRef.current.saveMessageAttachments(message),
      deleteMessageForMe: (message: ChatMessage) =>
        latestUiActionsRef.current.deleteMessageForMe(message),
      recallOwnMessage: (message: ChatMessage) =>
        latestUiActionsRef.current.recallOwnMessage(message),
      togglePin: (message: Pick<ChatMessage, "id" | "conversation_id" | "local_send_state" | "recalled_at">) =>
        latestUiActionsRef.current.togglePin(message),
      hideAttachmentForMe: (message: ChatMessage, attachment: ChatAttachment) =>
        latestUiActionsRef.current.hideAttachmentForMe(message, attachment),
      recallAttachment: (message: ChatMessage, attachment: ChatAttachment) =>
        latestUiActionsRef.current.recallAttachment(message, attachment),
      buildSingleAttachmentForwardTarget: (
        attachment: ChatAttachment,
        parentMessage?: ChatMessage,
      ) => latestUiActionsRef.current.buildSingleAttachmentForwardTarget(attachment, parentMessage),
    }),
    [],
  );

  const renderedSidebarConversations = useMemo(
    () =>
      visibleSidebarConversations.map((conversation) => {
        const override = conversationOverrides[conversation.id];
        const preferences = override?.preferences ?? conversation.preferences;
        const displayName =
          override?.title ??
          (conversation.kind === "group"
            ? conversation.title ?? conversation.participant.display_name
            : preferences?.nickname || conversation.participant.display_name);
        const avatarUrl =
          override?.avatar_url ??
          preferences?.avatar_url ??
          conversation.avatar_url ??
          conversation.participant.avatar_url;
        const peerPresence =
          conversation.kind === "direct"
            ? getPresenceForUser(presenceByUserId, presenceSynced, conversation.participant.id)
            : null;
        const isOwnLastMessage = conversation.lastMessageSenderId === currentUserId;
        const hasUnreadMessage = Boolean(
          conversation.hasUnreadMessage || (conversation.unreadMessageCount ?? 0) > 0,
        );
        const unreadMessageCount = conversation.unreadMessageCount ?? 0;
        const localizedLastMessage = localizeConversationPreviewText(conversation.lastMessage);
        const previewText =
          unreadMessageCount > 3
            ? `${unreadMessageCount} ${appSettings.language === "en" ? "new messages" : "tin nhắn mới"}`
            : conversation.lastMessage === GROUP_DISSOLVED_MESSAGE_BODY
              ? translateCurrentUiText("Nhóm đã bị giải tán")
              : isOwnLastMessage
                ? `${appSettings.language === "en" ? "You" : "Bạn"}: ${localizedLastMessage}`
                : localizedLastMessage;
        const isOutgoingWaitingRequest =
          conversation.kind === "direct" &&
          conversation.inbox_status === "request" &&
          (conversation.request_initiator_id === currentUserId || !conversation.request_initiator_id) &&
          !acceptedFriendIds.has(conversation.participant.id);
        return (
          <ConversationListItem
            active={activeId === conversation.id}
            avatarUrl={avatarUrl}
            conversation={conversation}
            displayName={displayName}
            hasDraft={conversation.id !== activeId && Boolean(draftsByConversation[conversation.id]?.trim())}
            hasUnreadMention={Boolean(conversation.hasUnreadMention)}
            hasUnreadMessage={hasUnreadMessage}
            isMuted={
              Boolean(conversation.archivedAt) ||
              isConversationMuted(conversation.mutedUntil, preferences?.muted, muteExpiryNow)
            }
            isOwnLastMessage={isOwnLastMessage}
            key={conversation.id}
            onDragSplitArm={armConversationDrag}
            onOpen={handleSidebarOpenConversation}
            onTogglePin={(target) => {
              void setConversationPin(target.id, !target.pinnedAt);
            }}
            peerPresence={peerPresence}
            previewText={previewText}
            statusTag={isOutgoingWaitingRequest ? "Đang chờ phản hồi" : null}
            unreadMessageCount={unreadMessageCount}
          />
        );
      }),
    [
      acceptedFriendIds,
      activeId,
      appSettings.language,
      armConversationDrag,
      conversationOverrides,
      currentUserId,
      draftsByConversation,
      handleSidebarOpenConversation,
      muteExpiryNow,
      presenceByUserId,
      presenceSynced,
      setConversationPin,
      visibleSidebarConversations,
    ],
  );

  const closeLongPressMenu = useCallback(() => {
    setLongPressMenuState(null);
  }, []);

  const handleTouchMessagePointerDown = useCallback(
    (
      event: ReactPointerEvent<HTMLDivElement>,
      currentActionsId: string | null,
    ) => {
      if (
        event.pointerType !== "touch" ||
        !window.matchMedia("(max-width: 767px)").matches ||
        selectedForwardMessages.length > 0
      ) {
        return;
      }
      const targetEl = event.target as HTMLElement;
      const bubbleEl = targetEl.closest<HTMLElement>("[data-message-bubble='true']");
      if (
        !bubbleEl ||
        targetEl.closest("input, textarea, select, [role='slider'], [data-video-player='true']")
      ) {
        return;
      }
      const messageId = targetEl.closest<HTMLElement>("[data-message-id]")?.dataset.messageId;
      const message = messageId ? messagesById.get(messageId) : undefined;
      if (!message || message.local_send_state || message.recalled_at) return;

      const previousGesture = touchMessageGestureRef.current;
      if (previousGesture?.timer !== null && previousGesture?.timer !== undefined) {
        window.clearTimeout(previousGesture.timer);
      }
      if (currentActionsId && currentActionsId !== message.id) {
        stableUiActions.setActiveMessageActionsId(null);
      }
      const gesture = {
        pointerId: event.pointerId,
        messageId: message.id,
        bubbleEl,
        startX: event.clientX,
        startY: event.clientY,
        timer: null as number | null,
      };
      gesture.timer = window.setTimeout(() => {
        if (touchMessageGestureRef.current !== gesture) return;
        const targetBubble = gesture.bubbleEl;
        if (!targetBubble || !targetBubble.isConnected) return;
        const rect = targetBubble.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;

        suppressLongPressClickUntilRef.current = Date.now() + 650;
        touchMessageGestureRef.current = null;
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        try {
          window.getSelection()?.removeAllRanges();
        } catch {
          // Ignore selection clearing errors on restricted mobile webviews
        }
        try {
          if (typeof navigator !== "undefined" && "vibrate" in navigator) {
            navigator.vibrate(12);
          }
        } catch {
          // Ignore unsupported vibration calls
        }
        stableUiActions.setActiveMessageActionsId(null);
        setLongPressMenuState({
          messageId: message.id,
          anchorRect: {
            left: rect.left,
            top: rect.top,
            right: rect.right,
            bottom: rect.bottom,
            width: rect.width,
            height: rect.height,
          },
          subView: "bar",
          isReactionCustomizerOpen: false,
        });
      }, 420);
      touchMessageGestureRef.current = gesture;
    },
    [messagesById, selectedForwardMessages.length, stableUiActions],
  );

  const handleTouchMessagePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const gesture = touchMessageGestureRef.current;
      if (!gesture || gesture.pointerId !== event.pointerId || event.pointerType !== "touch") return;
      const deltaX = event.clientX - gesture.startX;
      const deltaY = event.clientY - gesture.startY;
      if (Math.abs(deltaY) > 12 || Math.abs(deltaX) > 14) {
        if (gesture.timer !== null) window.clearTimeout(gesture.timer);
        gesture.timer = null;
      }
      if (deltaX < -72 && Math.abs(deltaY) < 56) {
        if (gesture.timer !== null) window.clearTimeout(gesture.timer);
        gesture.timer = null;
        const message = messagesById.get(gesture.messageId);
        if (message) {
          stableUiActions.setReplyTarget(message);
        }
        stableUiActions.setActiveMessageActionsId(null);
        setLongPressMenuState(null);
        touchMessageGestureRef.current = null;
      }
    },
    [messagesById, stableUiActions],
  );

  const handleTouchMessagePointerEnd = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = touchMessageGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (gesture.timer !== null) window.clearTimeout(gesture.timer);
    touchMessageGestureRef.current = null;
  }, []);

  const renderedMessages = useMemo(
    () => {
      const hasActiveWallpaper = Boolean(activePreferences.wallpaper_url);
      return messages.map((message, index) => {
        const isOwnMessage = message.sender_id === currentUserId;
        const previousMessage = messages[index - 1];
        const nextMessage = messages[index + 1];
        const timelineMarker = getMessageTimelineMarker(messages, index, appSettings.language);

        if (isGroupDissolvedMessage(message)) {
          return (
            <div className="flex w-full flex-col gap-1.5" key={message.client_message_id ?? message.id}>
              {timelineMarker ? <MessageTimelineMarker hasWallpaper={hasActiveWallpaper} label={timelineMarker} /> : null}
              <div
                className="my-2 flex w-full justify-center px-2"
                data-message-index={index}
                id={`message-${message.id}`}
              >
                <div className="inline-flex max-w-[min(24rem,88vw)] flex-col items-center gap-1 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-4 py-2.5 text-center">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--foreground)]">
                    <Icon className="size-4 shrink-0 text-[var(--status-error)]" name="alert" />
                    <span><LocalizedText text={"Nhóm đã bị giải tán"} /></span>
                  </div>
                  <p className="text-[11px] leading-4 text-[var(--text-secondary)]">
                    <LocalizedText text={"Trưởng nhóm đã giải tán nhóm."} /></p>
                </div>
              </div>
            </div>
          );
        }

        if (message.sender_id === null && !message.body?.startsWith("📞 Cuộc gọi ")) {
          const noticeText = translateUiText(message.body, appSettings.language);
          return (
            <div className="flex w-full flex-col gap-1.5" key={message.client_message_id ?? message.id}>
              {timelineMarker ? <MessageTimelineMarker hasWallpaper={hasActiveWallpaper} label={timelineMarker} /> : null}
              <div
                aria-label={noticeText}
                className="my-2 flex w-full justify-center px-2"
                id={`message-${message.id}`}
                role="status"
              >
                <span
                  className={`max-w-[min(26rem,88vw)] text-center text-xs font-medium ${
                    hasActiveWallpaper
                      ? "rounded-full border border-[var(--border-subtle)] bg-[var(--surface-panel)]/85 px-3 py-1 text-[var(--foreground)] backdrop-blur-sm"
                      : "text-[var(--text-muted)]"
                  }`}
                >
                  {noticeText}
                </span>
              </div>
            </div>
          );
        }

        const startsNewGroup =
          !previousMessage || !areMessagesInSameGroup(previousMessage, message);
        const endsGroup =
          !nextMessage || !areMessagesInSameGroup(message, nextMessage);
        const showIncomingAvatar =
          !isOwnMessage &&
          (startsNewGroup || previousMessage?.sender_id === currentUserId);
        const wasDelivered = deliveredMessageIds.has(message.id);
        const seenReaders =
          !message.local_send_state && activeConversation
            ? (seenUserIdsByMessageId[message.id] ?? [])
                .map((readerId) =>
                  membersById.get(readerId) ??
                  (activeConversation.kind !== "group"
                    ? activeConversation.participant
                    : undefined),
                )
                .filter((profile): profile is UserProfile => Boolean(profile))
            : [];
        const incomingSenderProfile =
          !isOwnMessage && activeConversation
            ? activeConversation.kind === "group" && message.sender_id
              ? membersById.get(message.sender_id) ?? activeConversation.participant
              : activeConversation.participant
            : null;
        const showIncomingSenderName = Boolean(
          !isOwnMessage &&
            activeConversation?.kind === "group" &&
            showIncomingAvatar &&
            message.sender_id &&
            membersById.has(message.sender_id),
        );
        const { folders, files } = groupFolderAttachments(message.attachments ?? []);
        const images = files.filter((attachment) => attachment.file_kind === "image");
        const otherFiles = files.filter((attachment) => attachment.file_kind !== "image");
        const hasAudioAttachment = files.some((attachment) => isAudioAttachment(attachment));
        const hasNonAudioAttachment =
          folders.length > 0 ||
          images.length > 0 ||
          otherFiles.some((attachment) => !isAudioAttachment(attachment));
        const nextHasNonAudioAttachment = Boolean(
          nextMessage &&
            nextMessage.sender_id === currentUserId &&
            !nextMessage.local_send_state &&
            !nextMessage.recalled_at &&
            (nextMessage.attachments ?? []).some(
              (attachment) => !isAudioAttachment(attachment),
            ) &&
            getLocalDateKey(message.created_at) === getLocalDateKey(nextMessage.created_at),
        );
        const showOwnNonAudioAttachmentDeliveryTick =
          isOwnMessage &&
          !message.local_send_state &&
          !message.recalled_at &&
          hasNonAudioAttachment &&
          !nextHasNonAudioAttachment;
        const isCallLog = Boolean(message.body?.startsWith("📞 Cuộc gọi ") && !message.recalled_at);
        const isVideoCall = Boolean(message.body?.startsWith("📞 Cuộc gọi video"));
        const isMissedCall =
          isCallLog &&
          (message.body.includes("nhỡ") ||
            message.body.includes("từ chối") ||
            message.body.includes("bận"));
        const callDetail =
          isCallLog && message.body?.includes("·")
            ? message.body.split("·")[1]?.trim()
            : null;
        const callTitle = isCallLog
          ? message.body.includes("nhỡ")
            ? isVideoCall
              ? "Đã nhỡ cuộc gọi video"
              : "Đã nhỡ cuộc gọi thoại"
            : message.body.includes("từ chối")
              ? isVideoCall
                ? "Cuộc gọi video bị từ chối"
                : "Cuộc gọi thoại bị từ chối"
              : message.body.includes("bận")
                ? "Người nhận đang bận"
                : isVideoCall
                  ? "Cuộc gọi video"
                  : "Cuộc gọi thoại"
          : "";
        const isViewOnceMessage = Boolean(message.is_view_once && !message.recalled_at);
        const isPollMessage = Boolean(message.poll && !message.recalled_at);
        const isEditingThisMessage = editingMessageId === message.id;
        const canEditThisMessage = Boolean(
          isOwnMessage &&
            !message.local_send_state &&
            !message.recalled_at &&
            !isViewOnceMessage &&
            !isPollMessage &&
            !isCallLog &&
            message.body?.trim() &&
            Date.now() - Date.parse(message.created_at) <= 15 * 60 * 1000,
        );
        const isAttachmentOnly =
          !isViewOnceMessage &&
          !isPollMessage &&
          !message.body &&
          Boolean(message.attachments?.length) &&
          !message.reply_to_message_id &&
          !message.forwarded_from_message_id &&
          !message.recalled_at;
        const isEmojiOnlyMessage = Boolean(
          !isViewOnceMessage &&
            !isPollMessage &&
            message.body &&
            isEmojiOnlyText(message.body) &&
            !message.attachments?.length &&
            !message.reply_to_message_id &&
            !message.forwarded_from_message_id &&
            !message.recalled_at,
        );
        const isGroupAdminForPoll =
          activeConversationView?.kind === "group" &&
          activeConversationView.created_by === currentUserId;
        const messageBody = isPollMessage && message.poll ? (
          <PollCard
            canClose={Boolean(
              message.poll.created_by === currentUserId || isGroupAdminForPoll,
            )}
            currentUserId={currentUserId}
            isDisabled={Boolean(activeConversationView?.dissolved_at)}
            onClosePoll={closeGroupPoll}
            onVote={voteGroupPoll}
            poll={message.poll}
          />
        ) : isEditingThisMessage ? (
          <form
            className="flex min-w-[210px] max-w-[min(24rem,76vw)] flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (isSavingEdit || !editingDraft.trim()) return;
              setIsSavingEdit(true);
              setEditingError(null);
              void editMessage(message, editingDraft)
                .then((res) => {
                  if (res.error) {
                    setEditingError(res.error);
                  } else {
                    setEditingMessageId(null);
                    setEditingDraft("");
                  }
                })
                .finally(() => setIsSavingEdit(false));
            }}
          >
            <textarea
              aria-label={translateCurrentUiText("Chỉnh sửa tin nhắn")}
              autoFocus
              className="w-full resize-none rounded-xl border border-white/25 bg-black/20 px-2.5 py-2 text-sm text-[var(--bubble-sent-text)] outline-none placeholder:text-white/60 focus-visible:ring-2 focus-visible:ring-white/60"
              disabled={isSavingEdit}
              onChange={(event) => setEditingDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  setEditingMessageId(null);
                  setEditingError(null);
                } else if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
              rows={Math.min(5, Math.max(2, editingDraft.split("\n").length))}
              value={editingDraft}
            />
            {editingError ? (
              <p className="text-[11px] text-amber-200">{editingError}</p>
            ) : null}
            <div className="flex items-center justify-end gap-1.5">
              <button
                className="rounded-lg bg-black/20 px-2.5 py-1 text-xs font-medium text-[var(--bubble-sent-text)] hover:bg-black/30 disabled:opacity-50"
                disabled={isSavingEdit}
                onClick={() => {
                  setEditingMessageId(null);
                  setEditingError(null);
                }}
                type="button"
              >
                <LocalizedText text={"Hủy"} />
              </button>
              <button
                className="rounded-lg bg-white/95 px-2.5 py-1 text-xs font-semibold text-slate-900 hover:bg-white disabled:opacity-50"
                disabled={isSavingEdit || !editingDraft.trim()}
                type="submit"
              >
                {isSavingEdit ? translateCurrentUiText("Đang lưu…") : translateCurrentUiText("Lưu")}
              </button>
            </div>
          </form>
        ) : isViewOnceMessage ? (
          <ViewOnceMessageCard
            deliveryStatus={
              isOwnMessage && !message.local_send_state ? (
                <MessageDeliveryIcon
                  className="text-[var(--bubble-sent-text)]"
                  delivered={wasDelivered}
                />
              ) : null
            }
            isOpening={openingViewOnceId === message.id}
            isOwnMessage={isOwnMessage}
            message={message}
            onOpen={() => {
              if (isOwnMessage || message.view_once_consumed || openingViewOnceId === message.id) return;
              setOpeningViewOnceId(message.id);
              void consumeViewOnceMessage(message)
                .then((res) => {
                  const senderProf = message.sender_id
                    ? activeConversation?.kind === "group"
                      ? activeConversation.members?.find((member) => member.id === message.sender_id)
                      : activeConversation?.participant
                    : null;
                  setActiveViewOnce({
                    messageId: message.id,
                    conversationId: message.conversation_id,
                    senderName: senderProf?.display_name ?? translateCurrentUiText("Thành viên"),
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
        ) : message.body ? (
          isCallLog ? (
            <div className="w-[min(14.5rem,68vw)] rounded-xl border border-[var(--border-subtle)] bg-[var(--call-card-bg)] p-2.5 text-[var(--foreground)] md:w-[min(17.5rem,72vw)] md:rounded-2xl md:p-3.5">
              <div className="flex items-center gap-2.5 md:gap-3">
                <div className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--call-card-icon-bg)] text-[var(--bubble-sent-text)] md:size-10">
                  <Icon
                    className={`size-4 md:size-5 ${!isMissedCall ? "fill-current" : ""}`}
                    name={
                      isVideoCall
                        ? isMissedCall
                          ? "video-missed"
                          : "video"
                        : isMissedCall
                          ? "phone-missed"
                          : "phone"
                    }
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[13.5px] font-semibold leading-snug text-[var(--foreground)] md:text-[15px]">
                    <LocalizedText text={callTitle} />
                  </p>
                  {callDetail && !isMissedCall ? (
                    <p className="mt-0.5 text-[11px] tabular-nums text-[var(--text-secondary)] md:text-xs">
                      <LocalizedText text={callDetail} />
                    </p>
                  ) : null}
                </div>
              </div>
              <button
                className="mt-2 flex h-8 w-full items-center justify-center rounded-lg bg-[var(--call-card-btn)] px-3 text-xs font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--call-card-btn-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50 md:mt-3 md:h-9 md:rounded-xl md:px-4 md:text-sm"
                disabled={!activeConversation || !currentUserId}
                onClick={() => stableUiActions.handleCallBack(isVideoCall ? "video" : "audio")}
                type="button"
              >
                <LocalizedText text={"Gọi lại"} />
              </button>
            </div>
          ) : (
            <SpoilerShield
              initialRevealed={Boolean(message.spoiler_revealed)}
              isSpoiler={message.is_spoiler}
              onReveal={() => revealSpoilerMessage(message.id)}
              variant="bubble"
            >
              <div className={isOwnMessage && !hasAudioAttachment && !hasNonAudioAttachment ? `flex items-end ${isEmojiOnlyMessage ? "gap-1" : "gap-2 md:gap-3"}` : ""}>
                <p className="min-w-0 max-w-full whitespace-pre-wrap [overflow-wrap:anywhere] leading-[1.4] md:leading-relaxed" style={{ fontSize: "var(--chat-message-font-size, 1rem)" }}>
                  <OpenMojiText
                    enlargeEmojiOnly
                    keywordRules={activeKeywordRules}
                    mentionNames={groupMentionNames}
                    onSentBubble={isOwnMessage}
                    onTriggerKeywordEffect={
                      activeConversation
                        ? (rule, origin) =>
                            triggerKeywordEffect(activeConversation.id, rule, origin, message.id)
                        : undefined
                    }
                    text={message.body}
                  />
                  {message.is_silent ? (
                    <span className="ml-1 inline-flex align-middle opacity-75" title={translateCurrentUiText("Tin nhắn im lặng")}>
                      <Icon className="size-3.5" name="bell-off" />
                    </span>
                  ) : null}
                  {isOwnMessage && hasAudioAttachment && !message.local_send_state ? (
                    <span className="ml-1 inline-flex align-middle">
                      <MessageDeliveryIcon delivered={wasDelivered} />
                    </span>
                  ) : null}
                </p>
                {isOwnMessage && !hasAudioAttachment && !hasNonAudioAttachment && !message.local_send_state ? (
                  <MessageDeliveryIcon
                    className={isEmojiOnlyMessage ? "text-[var(--text-secondary)]" : "text-[var(--bubble-sent-text)]"}
                    delivered={wasDelivered}
                  />
                ) : null}
              </div>
            </SpoilerShield>
          )
        ) : null;
        const replyMessage = message.reply_to_message_id
          ? messagesById.get(message.reply_to_message_id)
          : undefined;
        const pinEntry = pinsByMessageId.get(message.id);
        const isPinned = Boolean(pinEntry);
        const isBulkSelectable = canSelectForBulkActions(message);
        const isBulkSelected = selectedForwardIdSet.has(message.id);
        const isRecentPop = Boolean(message.local_send_state);

        const isRowActionsOpen =
          activeMessageActionsId === message.id ||
          (message.attachments ?? []).some(
            (attachment) => activeMessageActionsId === `att:${attachment.id}`,
          );
        const hasStandaloneAttachmentActionsOnly =
          !message.body.trim() &&
          !message.reply_to_message_id &&
          !message.forwarded_from_message_id &&
          folders.length === 0 &&
          images.length === 0 &&
          !hasAudioAttachment &&
          otherFiles.some((attachment) => !attachment.recalled_at);

        return (
          <div
            className={`flex w-full flex-col ${!endsGroup ? "gap-0.5" : "gap-1 md:gap-1.5"} ${
              isRowActionsOpen ? "relative z-30" : ""
            }`}
            key={message.client_message_id ?? message.id}
          >
            {timelineMarker ? <MessageTimelineMarker hasWallpaper={hasActiveWallpaper} label={timelineMarker} /> : null}
            <div
              id={`message-${message.id}`}
              data-message-id={message.id}
              data-message-index={index}
              className={`touch-pan-y flex w-full items-end gap-1.5 md:gap-2 ${isOwnMessage ? "justify-end" : "justify-start"} ${
                isRowActionsOpen ? "relative z-30" : ""
              } ${isRecentPop ? (isOwnMessage ? "animate-message-pop-own" : "animate-message-pop-incoming") : ""}`}
              onContextMenu={(event) => {
                if (
                  window.matchMedia("(max-width: 767px)").matches ||
                  Date.now() < suppressLongPressClickUntilRef.current
                ) {
                  event.preventDefault();
                  return;
                }
                if (message.local_send_state || message.recalled_at) return;
                if ((event.target as HTMLElement).closest("button, a, input, video, [role='button'], [role='slider'], [data-video-player='true']")) return;
                if (selectedForwardMessages.length > 0 && isBulkSelectable) {
                  event.preventDefault();
                  return;
                }
                event.preventDefault();
                stableUiActions.setActiveMessageActionsId(message.id);
              }}
            >
              {!isOwnMessage && activeConversation ? (
                showIncomingAvatar && incomingSenderProfile ? (
                  <button
                    aria-label={incomingSenderProfile.display_name}
                    className="mb-0.5 shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                    onClick={() => setPeerProfileTarget(incomingSenderProfile)}
                    type="button"
                  >
                    <ProfileAvatar
                      className="size-7 text-[10px] md:size-9 md:text-xs"
                      profile={incomingSenderProfile}
                    />
                  </button>
                ) : (
                  <span aria-hidden="true" className="size-7 shrink-0 md:size-9" />
                )
              ) : null}
              <div
                className={`group/message relative flex min-w-0 w-fit flex-col ${isOwnMessage ? "items-end" : "items-start"} ${
                  isRowActionsOpen ? "z-30" : ""
                } ${isOwnMessage ? "ml-auto" : "mr-auto"}`}
                data-message-interaction="true"
                data-message-side={isOwnMessage ? "own" : "incoming"}
                data-actions-open={activeMessageActionsId === message.id ? "true" : "false"}
                style={{
                  maxWidth: hasAudioAttachment
                    ? "min(85%, 27rem)"
                    : "min(85%, 26rem)",
                }}
              >
                {showIncomingSenderName && incomingSenderProfile ? (
                  <span className="mb-1 ml-1 max-w-full truncate text-[11px] font-medium text-[var(--text-secondary)]">
                    {incomingSenderProfile.display_name}
                  </span>
                ) : null}
                {message.edited_at && !message.recalled_at ? (
                  <span
                    className={`mb-0.5 block text-[11px] font-medium leading-tight text-[var(--text-muted)] ${
                      isOwnMessage ? "mr-1 text-right" : "ml-1 text-left"
                    }`}
                  >
                    <LocalizedText text={"Đã chỉnh sửa"} />
                  </span>
                ) : null}
                <div className="relative w-fit min-w-0 max-w-full">
                <div
                  data-message-bubble="true"
                  className={`${
                    longPressMenuState?.messageId === message.id &&
                    !editingMessageId &&
                    selectedForwardMessages.length === 0 &&
                    !message.local_send_state &&
                    !message.recalled_at
                      ? "pointer-events-none opacity-0 "
                      : ""
                  }${isAttachmentOnly || isCallLog ? "bg-transparent p-0" : isEmojiOnlyMessage ? `bg-transparent py-1.5 text-[var(--foreground)] md:py-2.5 ${isOwnMessage ? "pl-3 pr-0 md:pl-4" : "px-3 md:px-4"}` : "min-w-0 max-w-full overflow-hidden px-3.5 py-2 text-[var(--foreground)] md:px-4 md:py-2.5"} ${
                    isAttachmentOnly || isEmojiOnlyMessage || isCallLog ? "" :
                    isOwnMessage
                      ? `rounded-[18px] bg-[var(--message-outgoing)] text-[var(--bubble-sent-text)] ${
                          !startsNewGroup ? "rounded-tr-[5px]" : ""
                        } ${
                          endsGroup ? "rounded-br-[5px]" : "rounded-br-[18px]"
                        }`
                      : `rounded-[18px] border ${
                          !message.recalled_at &&
                          currentUserId &&
                          Array.isArray(message.mentions) &&
                          message.mentions.includes(currentUserId)
                            ? "border-[var(--accent)]/65 bg-[var(--accent)]/12 ring-1 ring-[var(--accent)]/35"
                            : "border-[var(--border-subtle)] bg-[var(--message-incoming)]"
                        } text-[var(--foreground)] shadow-[0_1px_2px_rgb(var(--pattern-color)/0.04)] ${
                          !startsNewGroup ? "rounded-tl-[5px]" : ""
                        } ${endsGroup ? "rounded-bl-[5px]" : "rounded-bl-[18px]"}`
                  } ${
                    highlightedMessageId === message.id || isBulkSelected
                      ? `ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--chat-canvas)] ${
                          isAttachmentOnly || isEmojiOnlyMessage || isCallLog ? "rounded-2xl" : "rounded-[18px]"
                        }`
                      : ""
                  }`}
                  onDoubleClick={(event) => {
                    if (message.local_send_state || message.recalled_at) return;
                    if ((event.target as HTMLElement).closest("button, a, input, video, [role='button'], [role='slider'], [data-video-player='true']")) return;
                    event.preventDefault();
                    stableUiActions.setReplyTarget(message);
                    stableUiActions.setActiveMessageActionsId(null);
                  }}
                >
                  {message.recalled_at ? (
                    <p className={`text-sm italic ${isOwnMessage ? "text-[var(--bubble-sent-text)]/80" : "text-[var(--text-secondary)]"}`}><LocalizedText text={"Tin nhắn đã được thu hồi"} /></p>
                  ) : (
                  <>
                  {message.forwarded_from_message_id ? <p className={`mb-1 text-[10px] italic ${isOwnMessage ? "text-[var(--bubble-sent-text)]/75" : "text-[var(--text-secondary)]"}`}><LocalizedText text={"Đã chuyển tiếp"} /></p> : null}
                  {replyMessage && !replyMessage.recalled_at ? (
                    <button
                      className={`mb-2 block max-w-full rounded-xl px-3 py-2 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 ${
                        isOwnMessage
                          ? "bg-black/15 text-[var(--bubble-sent-text)] hover:bg-black/25 focus-visible:ring-[var(--bubble-sent-text)]/60"
                          : "bg-[var(--surface-elevated)]/75 text-[var(--foreground)] hover:bg-[var(--surface-elevated)] focus-visible:ring-[var(--focus-ring)]"
                      }`}
                      onClick={() => stableUiActions.navigateToMessage(replyMessage.id)}
                      type="button"
                    >
                      <span className="block font-semibold"><LocalizedText text={"Trả lời tin nhắn"} /></span>
                      <span className={`block truncate ${isOwnMessage ? "text-[var(--bubble-sent-text)]/80" : "text-[var(--text-secondary)]"}`}>
                        <OpenMojiText text={getReplyPreviewText(replyMessage)} />
                      </span>
                    </button>
                  ) : message.reply_to_message_id ? <p className={`mb-2 text-xs italic ${isOwnMessage ? "text-[var(--bubble-sent-text)]/75" : "text-[var(--text-secondary)]"}`}><LocalizedText text={"Tin nhắn gốc không còn hiển thị"} /></p> : null}
                  {!hasAudioAttachment ? messageBody : null}
                  {folders.map(([folderName, folderFiles]) => (
                    <FolderAttachmentView
                      attachments={folderFiles}
                      sendState={message.local_send_state}
                      key={`folder:${folderName}`}
                      onOpenImage={stableUiActions.setLightboxAttachment}
                      onDoubleClickFolder={() => stableUiActions.setReplyTarget(message)}
                      onDoubleClickImage={() => stableUiActions.setReplyTarget(message)}
                      onRetryAttachment={(attachment) =>
                        void stableUiActions.retryAttachmentUpload(message, attachment.id)
                      }
                    />
                  ))}
                  {images.length && !isViewOnceMessage ? (
                    <SpoilerShield
                      initialRevealed={Boolean(message.spoiler_revealed)}
                      isSpoiler={message.is_spoiler}
                      onReveal={() => revealSpoilerMessage(message.id)}
                      variant="media"
                    >
                      <ImageGrid
                        attachments={images}
                        isPending={Boolean(message.local_send_state)}
                        onOpenImage={stableUiActions.setLightboxAttachment}
                        onDoubleClickImage={() => stableUiActions.setReplyTarget(message)}
                        onRetryAttachment={(attachment) =>
                          void stableUiActions.retryAttachmentUpload(message, attachment.id)
                        }
                      />
                    </SpoilerShield>
                  ) : null}
                  {otherFiles.length && !isViewOnceMessage ? (
                    <div className={`flex w-full min-w-0 flex-col gap-1.5 ${isOwnMessage ? "items-end" : "items-start"}`}>
                      {otherFiles.map((attachment) => {
                        const isAudioAttachmentItem = isAudioAttachment(attachment);
                        const isPerItemActionable =
                          !isAudioAttachmentItem &&
                          !attachment.recalled_at &&
                          !message.local_send_state &&
                          !message.recalled_at &&
                          selectedForwardMessages.length === 0;
                        const attachmentActionKey = `att:${attachment.id}`;
                        const isAttachmentMenuOpen = activeMessageActionsId === attachmentActionKey;
                        return (
                          <div
                            className={`group/att relative flex ${isAudioAttachmentItem ? "w-full" : "w-fit"} min-w-0 max-w-full items-center ${
                              isOwnMessage ? "justify-end" : "justify-start"
                            } ${isPerItemActionable ? "hover:z-40 focus-within:z-40" : ""} ${
                              isAttachmentMenuOpen ? "z-40" : ""
                            }`}
                            data-actions-open={isAttachmentMenuOpen ? "true" : "false"}
                            data-attachment-item={isPerItemActionable ? "true" : undefined}
                            key={attachment.id}
                          >
                            <SpoilerShield
                              initialRevealed={Boolean(message.spoiler_revealed)}
                              isSpoiler={Boolean(
                                message.is_spoiler &&
                                  (isVideoAttachment(attachment) || attachment.file_kind === "image"),
                              )}
                              onReveal={() => revealSpoilerMessage(message.id)}
                              variant="media"
                            >
                              <ChatAttachmentView
                                attachment={attachment}
                                deliveryStatus={
                                  isAudioAttachmentItem && isOwnMessage && !message.local_send_state && !message.body ? (
                                    <MessageDeliveryIcon delivered={wasDelivered} />
                                  ) : undefined
                                }
                                fillWidth={Boolean(message.body) && isAudioAttachmentItem}
                                isPending={Boolean(message.local_send_state)}
                                isOwnMessage={isOwnMessage}
                                senderName={
                                  isOwnMessage
                                    ? (currentProfile?.display_name ?? translateCurrentUiText("Bạn"))
                                    : (incomingSenderProfile?.display_name ?? activeConversation?.participant.display_name)
                                }
                                mobileActionTrigger={
                                  isPerItemActionable ? (
                                    <button
                                      aria-expanded={isAttachmentMenuOpen}
                                      aria-label={`Tùy chọn ${attachment.file_name}`}
                                      className="grid size-8 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] md:hidden"
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        stableUiActions.setActiveMessageActionsId((current) =>
                                          current === attachmentActionKey ? null : attachmentActionKey,
                                        );
                                      }}
                                      type="button"
                                    >
                                      <Icon className="size-4" name="more" />
                                    </button>
                                  ) : null
                                }
                                onOpenImage={stableUiActions.setLightboxAttachment}
                                onDoubleClickImage={() => stableUiActions.setReplyTarget(message)}
                                onRetryAttachment={(item) =>
                                  void stableUiActions.retryAttachmentUpload(message, item.id)
                                }
                              />
                            </SpoilerShield>
                            {isPerItemActionable ? (
                              <MessageActionMenu
                                canSelectForBulk={false}
                                canUnpin={pinEntry?.pinned_by === currentUserId}
                                currentUserId={currentUserId}
                                deleteLabel={translateCurrentUiText("Thu hồi ở phía bạn")}
                                isOpen={isAttachmentMenuOpen}
                                isOwn={isOwnMessage}
                                isPinned={isPinned}
                                isSavingQuickReactions={isSavingQuickReactions}
                                message={message}
                                onAddReaction={(emoji) => {
                                  void stableUiActions.addReactionToMessage(message, emoji);
                                }}
                                onChangeQuickReactions={stableUiActions.updateQuickReactionEmojis}
                                onClose={() =>
                                  stableUiActions.setActiveMessageActionsId((current) =>
                                    current === attachmentActionKey ? null : current,
                                  )
                                }
                                onCopy={() => {
                                  void stableUiActions.copyMessage(message);
                                  stableUiActions.setActiveMessageActionsId(null);
                                }}
                                onDelete={() => {
                                  void stableUiActions.hideAttachmentForMe(message, attachment);
                                  stableUiActions.setActiveMessageActionsId(null);
                                }}
                                onForward={() => {
                                  stableUiActions.setForwardError(null);
                                  stableUiActions.setForwardTarget([
                                    stableUiActions.buildSingleAttachmentForwardTarget(attachment, message),
                                  ]);
                                  stableUiActions.setActiveMessageActionsId(null);
                                }}
                                onPin={() => {
                                  void stableUiActions.togglePin(message);
                                  stableUiActions.setActiveMessageActionsId(null);
                                }}
                                onRecall={() => {
                                  if (window.confirm(`Thu hồi "${attachment.file_name}" với tất cả thành viên?`)) {
                                    void stableUiActions.recallAttachment(message, attachment);
                                  }
                                  stableUiActions.setActiveMessageActionsId(null);
                                }}
                                onReply={() => {
                                  stableUiActions.setReplyTarget(message);
                                  stableUiActions.setActiveMessageActionsId(null);
                                }}
                                onResetQuickReactions={stableUiActions.resetQuickReactionEmojis}
                                onSave={() => {
                                  void downloadChatAttachment(attachment);
                                  stableUiActions.setActiveMessageActionsId(null);
                                }}
                                onSelectForForward={() => {}}
                                onToggleMenu={() =>
                                  stableUiActions.setActiveMessageActionsId((current) =>
                                    current === attachmentActionKey ? null : attachmentActionKey,
                                  )
                                }
                                quickReactionPreferencesError={quickReactionPreferencesError}
                                quickReactions={[
                                  activePreferences.emoji,
                                  ...quickReactionEmojis.filter((emoji) => emoji !== activePreferences.emoji),
                                ]}
                                saveLabelOverride={translateCurrentUiText("Tải xuống tệp này")}
                                scope="attachment"
                                canReact={activeBlockStatus === "none"}
                                supportsCopyOverride={Boolean(message.body.trim())}
                                supportsSaveOverride={true}
                              />
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                  {hasAudioAttachment ? messageBody : null}
                  </>
                  )}
                  {showOwnNonAudioAttachmentDeliveryTick || (!isViewOnceMessage && !message.body.trim() && message.is_silent && !message.recalled_at) ? (
                    <div className="mt-1 flex w-full items-center justify-end gap-1.5">
                      {!isViewOnceMessage && !message.body.trim() && message.is_silent && !message.recalled_at ? (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] ${
                            isAttachmentOnly
                              ? "bg-[var(--surface-panel)]/90 text-[var(--text-secondary)]"
                              : "bg-black/15 text-[var(--bubble-sent-text)]/85"
                          }`}
                          title={translateCurrentUiText("Tin nhắn im lặng")}
                        >
                          <Icon className="size-2.5" name="bell-off" />
                          <LocalizedText text="Im lặng" />
                        </span>
                      ) : null}
                      {showOwnNonAudioAttachmentDeliveryTick ? (
                        <MessageDeliveryIcon
                          className={isAttachmentOnly ? "text-[var(--text-secondary)]" : "text-[var(--bubble-sent-text)]"}
                          delivered={wasDelivered}
                        />
                      ) : null}
                    </div>
                  ) : null}
                </div>
                {!message.recalled_at ? (
                  <MessageReactionList
                    currentUserId={currentUserId}
                    isGroupConversation={activeConversation?.kind === "group"}
                    messageId={message.id}
                    onSelect={(emoji) => {
                      if (activeBlockStatus !== "none") return;
                      void stableUiActions.reactToMessage(message, emoji);
                    }}
                  />
                ) : null}
                {!message.local_send_state && !message.recalled_at && !hasStandaloneAttachmentActionsOnly && selectedForwardMessages.length === 0 ? (
                  <MessageActionMenu
                    isOpen={activeMessageActionsId === message.id}
                    isOwn={isOwnMessage}
                    isPinned={isPinned}
                    canEdit={canEditThisMessage}
                    onEdit={() => {
                      setEditingMessageId(message.id);
                      setEditingDraft(message.body);
                      setEditingError(null);
                      stableUiActions.setActiveMessageActionsId(null);
                    }}
                    canReact={activeBlockStatus === "none"}
                    canUnpin={pinEntry?.pinned_by === currentUserId}
                    currentUserId={currentUserId}
                    quickReactions={[
                      activePreferences.emoji,
                      ...quickReactionEmojis.filter((emoji) => emoji !== activePreferences.emoji),
                    ]}
                    isSavingQuickReactions={isSavingQuickReactions}
                    quickReactionPreferencesError={quickReactionPreferencesError}
                    onChangeQuickReactions={stableUiActions.updateQuickReactionEmojis}
                    onResetQuickReactions={stableUiActions.resetQuickReactionEmojis}
                    message={message}
                    canSelectForBulk={isBulkSelectable}
                    onClose={() => stableUiActions.setActiveMessageActionsId(null)}
                    onToggleMenu={() =>
                      stableUiActions.setActiveMessageActionsId((current) =>
                        current === message.id ? null : message.id,
                      )
                    }
                    onCopy={() => {
                      void stableUiActions.copyMessage(message);
                      stableUiActions.setActiveMessageActionsId(null);
                    }}
                    onSave={() => {
                      void stableUiActions.saveMessageAttachments(message);
                      stableUiActions.setActiveMessageActionsId(null);
                    }}
                    onDelete={() => {
                      void stableUiActions.deleteMessageForMe(message);
                      stableUiActions.setActiveMessageActionsId(null);
                    }}
                    onForward={() => {
                      stableUiActions.setForwardTarget([message]);
                      stableUiActions.setActiveMessageActionsId(null);
                    }}
                    onSelectForForward={() => stableUiActions.selectMessageForForward(message)}
                    onPin={() => {
                      void stableUiActions.togglePin(message);
                      stableUiActions.setActiveMessageActionsId(null);
                    }}
                    onAddReaction={(emoji) => {
                      void stableUiActions.addReactionToMessage(message, emoji);
                    }}
                    onRecall={() => {
                      if (window.confirm(translateCurrentUiText("Thu hồi tin nhắn này với tất cả thành viên?"))) {
                        void stableUiActions.recallOwnMessage(message);
                      }
                      stableUiActions.setActiveMessageActionsId(null);
                    }}
                    onReply={() => {
                      stableUiActions.setReplyTarget(message);
                      stableUiActions.setActiveMessageActionsId(null);
                    }}
                  />
                ) : null}
                {selectedForwardMessages.length > 0 && isBulkSelectable ? (
                  <button
                    aria-label={translateCurrentUiText(isBulkSelected ? "Bỏ chọn tin nhắn" : "Chọn tin nhắn")}
                    aria-pressed={isBulkSelected}
                    className="absolute inset-0 z-[55] cursor-pointer rounded-2xl bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                    onClick={() => stableUiActions.selectMessageForForward(message)}
                    type="button"
                  />
                ) : null}
                </div>
                {message.local_send_state === "sending" ? (
                  <span className="mr-1 mt-1 text-xs text-[var(--text-secondary)]" role="status">
                    <LocalizedText text={"Đang gửi…"} /></span>
                ) : null}
                {message.local_send_state === "failed" ? (
                  <div className="mr-1 mt-1 flex flex-col items-end gap-0.5 text-xs text-[var(--status-error)]">
                    <div className="flex items-center gap-2">
                      <span role="status"><LocalizedText text={"Chưa gửi được"} /></span>
                      <button
                        aria-label={translateCurrentUiText("Gửi lại tin nhắn")}
                        className="min-h-8 rounded-md px-2 font-semibold underline underline-offset-2 hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                        onClick={() => stableUiActions.enqueueMessage(message)}
                        type="button"
                      >
                        {translateCurrentUiText("Thử lại")}
                      </button>
                    </div>
                  </div>
                ) : null}
                {isPinned ? (
                  <span className="mr-1 mt-1 flex items-center gap-1 text-[10px] text-[var(--text-secondary)]" title={translateCurrentUiText("Tin nhắn đã ghim")}>
                    <Icon className="size-3" name="pin" /> <LocalizedText text={"Đã ghim"} /></span>
                ) : null}
              </div>
            </div>
            {seenReaders.length > 0 ? (
              <div
                aria-label={`${translateCurrentUiText("Đã đọc bởi")} ${seenReaders.map((reader) => reader.display_name).join(", ")}`}
                className="mr-1 mt-1 flex items-center justify-end gap-0.5"
                role="img"
                title={`${translateCurrentUiText("Đã đọc bởi")} ${seenReaders.map((reader) => reader.display_name).join(", ")}`}
              >
                {seenReaders.slice(0, 5).map((reader) => (
                  <span
                    className="inline-flex shrink-0"
                    data-seen-avatar-id={reader.id}
                    key={reader.id}
                  >
                    <ProfileAvatar
                      className="size-[18px] text-[7px] ring-1 ring-[var(--chat-canvas)]"
                      profile={reader}
                    />
                  </span>
                ))}
                {seenReaders.length > 5 ? (
                  <span className="grid size-[18px] place-items-center rounded-full bg-[var(--surface-elevated)] text-[8px] font-semibold tabular-nums text-[var(--foreground)] ring-1 ring-[var(--chat-canvas)]">
                    +{seenReaders.length - 5}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
        );
      });
    },
    [
      activeBlockStatus,
      activeConversation,
      activeConversationView,
      activeKeywordRules,
      activeMessageActionsId,
      activePreferences.emoji,
      activePreferences.wallpaper_url,
      appSettings.language,
      closeGroupPoll,
      consumeViewOnceMessage,
      currentProfile?.display_name,
      currentUserId,
      deliveredMessageIds,
      editMessage,
      editingDraft,
      editingError,
      editingMessageId,
      groupMentionNames,
      highlightedMessageId,
      isSavingEdit,
      isSavingQuickReactions,
      longPressMenuState,
      membersById,
      messages,
      messagesById,
      openingViewOnceId,
      pinsByMessageId,
      quickReactionEmojis,
      quickReactionPreferencesError,
      revealSpoilerMessage,
      seenUserIdsByMessageId,
      selectedForwardIdSet,
      selectedForwardMessages.length,
      stableUiActions,
      triggerKeywordEffect,
      voteGroupPoll,
    ],
  );

  useEffect(() => {
    const scrollEl = messagesScrollRef.current;
    if (!scrollEl) return;
    const cancelTouchHoldOnScroll = () => {
      const gesture = touchMessageGestureRef.current;
      if (gesture?.timer !== null && gesture?.timer !== undefined) {
        window.clearTimeout(gesture.timer);
        gesture.timer = null;
      }
    };
    scrollEl.addEventListener("scroll", cancelTouchHoldOnScroll, { passive: true });
    return () => {
      scrollEl.removeEventListener("scroll", cancelTouchHoldOnScroll);
    };
  }, [activeConversation?.id, messagesScrollRef]);

  const activeLongPressMessage =
    longPressMenuState &&
    activeConversation &&
    !editingMessageId &&
    selectedForwardMessages.length === 0
      ? (() => {
          const candidate = messagesById.get(longPressMenuState.messageId) ?? null;
          if (
            !candidate ||
            candidate.conversation_id !== activeConversation.id ||
            candidate.local_send_state ||
            candidate.recalled_at
          ) {
            return null;
          }
          return candidate;
        })()
      : null;

  const getSidebarResizeBounds = useCallback(() => {
    const sidebar = conversationSidebarRef.current;
    const stage = sidebar?.parentElement;
    if (!sidebar || !stage || window.innerWidth < 768) return null;

    const sidebarBounds = sidebar.getBoundingClientRect();
    const scale = sidebar.offsetWidth > 0 ? sidebarBounds.width / sidebar.offsetWidth : 1;
    const resolvedScale = scale > 0 && Number.isFinite(scale) ? scale : 1;
    const viewportScaledMax = (window.innerWidth * 0.45) / resolvedScale;
    const minChatCanvasWidth = Math.min(360, Math.round(stage.clientWidth * 0.45));
    const stageRemainingMax = stage.clientWidth - minChatCanvasWidth;
    const maxSidebarWidth = 520;
    const maximum = Math.max(
      180,
      Math.round(Math.min(maxSidebarWidth, viewportScaledMax, stageRemainingMax)),
    );
    const minimum = Math.min(220, maximum);
    return {
      minimum,
      maximum,
      scale: resolvedScale,
      left: sidebarBounds.left,
    };
  }, []);

  const updateSidebarWidth = useCallback((clientX: number) => {
    const bounds = getSidebarResizeBounds();
    if (!bounds) return;
    const nextWidth = (clientX - bounds.left) / bounds.scale;
    setSidebarWidth(Math.round(Math.min(bounds.maximum, Math.max(bounds.minimum, nextWidth))));
  }, [getSidebarResizeBounds]);

  function handleSidebarResizePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    sidebarResizePointerRef.current = event.pointerId;
    if (typeof event.currentTarget.setPointerCapture === "function") {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Fallback window pointer listeners below handle capture failure.
      }
    }
    setIsResizingSidebar(true);
    updateSidebarWidth(event.clientX);
  }

  function handleSidebarResizePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (sidebarResizePointerRef.current !== event.pointerId) return;
    updateSidebarWidth(event.clientX);
  }

  function finishSidebarResize(event: ReactPointerEvent<HTMLDivElement>) {
    if (sidebarResizePointerRef.current !== event.pointerId) return;
    sidebarResizePointerRef.current = null;
    setIsResizingSidebar(false);
    if (
      typeof event.currentTarget.hasPointerCapture === "function" &&
      event.currentTarget.hasPointerCapture(event.pointerId)
    ) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  useEffect(() => {
    if (!isResizingSidebar) return;
    const onWindowPointerMove = (event: PointerEvent) => {
      if (sidebarResizePointerRef.current !== event.pointerId) return;
      updateSidebarWidth(event.clientX);
    };
    const onWindowPointerUp = (event: PointerEvent) => {
      if (sidebarResizePointerRef.current !== event.pointerId) return;
      sidebarResizePointerRef.current = null;
      setIsResizingSidebar(false);
    };
    window.addEventListener("pointermove", onWindowPointerMove);
    window.addEventListener("pointerup", onWindowPointerUp);
    window.addEventListener("pointercancel", onWindowPointerUp);
    return () => {
      window.removeEventListener("pointermove", onWindowPointerMove);
      window.removeEventListener("pointerup", onWindowPointerUp);
      window.removeEventListener("pointercancel", onWindowPointerUp);
    };
  }, [isResizingSidebar, updateSidebarWidth]);

  function handleSidebarResizeKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const bounds = getSidebarResizeBounds();
    if (!bounds) return;
    const currentWidth = sidebarWidth ?? bounds.minimum;
    let nextWidth: number | null = null;
    if (event.key === "ArrowLeft") nextWidth = currentWidth - 24;
    if (event.key === "ArrowRight") nextWidth = currentWidth + 24;
    if (event.key === "Home") nextWidth = bounds.minimum;
    if (event.key === "End") nextWidth = bounds.maximum;
    if (nextWidth === null) return;
    event.preventDefault();
    setSidebarWidth(Math.round(Math.min(bounds.maximum, Math.max(bounds.minimum, nextWidth))));
  }

  useEffect(() => {
    const frameId = window.requestAnimationFrame(() => {
      try {
        const savedWidth = window.localStorage.getItem(CHAT_SIDEBAR_WIDTH_STORAGE_KEY);
        const parsedWidth = savedWidth === null ? null : Number(savedWidth);
        const bounds = getSidebarResizeBounds();
        if (bounds && parsedWidth !== null && Number.isFinite(parsedWidth)) {
          setSidebarWidth(Math.round(Math.min(bounds.maximum, Math.max(bounds.minimum, parsedWidth))));
        }
      } catch {
        // Keep the default sidebar width when browser storage is unavailable.
      } finally {
        setHasRestoredSidebarWidth(true);
      }
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [getSidebarResizeBounds]);

  useEffect(() => {
    if (!hasRestoredSidebarWidth || sidebarWidth === null) return;
    try {
      window.localStorage.setItem(CHAT_SIDEBAR_WIDTH_STORAGE_KEY, String(sidebarWidth));
    } catch {
      // Resizing continues to work for this session when browser storage is unavailable.
    }
  }, [hasRestoredSidebarWidth, sidebarWidth]);

  useEffect(() => {
    if (sidebarWidth === null) return;
    function clampSidebarWidthToViewport() {
      const bounds = getSidebarResizeBounds();
      if (!bounds) return;
      setSidebarWidth((current) => current === null
        ? null
        : Math.round(Math.min(bounds.maximum, Math.max(bounds.minimum, current))));
    }
    const visualViewport = window.visualViewport;
    window.addEventListener("resize", clampSidebarWidthToViewport);
    visualViewport?.addEventListener("resize", clampSidebarWidthToViewport);
    return () => {
      window.removeEventListener("resize", clampSidebarWidthToViewport);
      visualViewport?.removeEventListener("resize", clampSidebarWidthToViewport);
    };
  }, [getSidebarResizeBounds, sidebarWidth]);

  useEffect(() => {
    if (!isLeaveDissolvedConfirmOpen) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape" && !isLeavingDissolvedGroup) {
        setIsLeaveDissolvedConfirmOpen(false);
        setDissolvedLeaveError(null);
      }
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [isLeaveDissolvedConfirmOpen, isLeavingDissolvedGroup]);

  useEffect(() => {
    if (!isDraggingOver) return;
    function handleDragEnd() {
      dragCounterRef.current = 0;
      setIsDraggingOver(false);
      setDragTargetZone(null);
    }
    window.addEventListener("dragend", handleDragEnd);
    window.addEventListener("drop", handleDragEnd);
    return () => {
      window.removeEventListener("dragend", handleDragEnd);
      window.removeEventListener("drop", handleDragEnd);
    };
  }, [isDraggingOver]);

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
      return;
    }

    const currentInteraction = hoveredMessageInteractionRef.current;
    if (!currentInteraction?.isConnected) {
      clearHoveredMessageInteraction();
      return;
    }
    currentInteraction.removeAttribute("data-reaction-hovered");

    const verticalBounds = Array.from(
      currentInteraction.querySelectorAll<HTMLElement>(
        "[data-message-bubble], [data-message-action-toolbar], [data-message-quick-reaction], [data-message-reaction-list], [data-message-action-menu], [data-message-emoji-picker]",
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
    <main
      className={`chat-ui-scale h-dvh overflow-hidden bg-[var(--background)] text-[var(--foreground)] ${isResizingSidebar ? "select-none" : ""}`}
      data-font-size={appSettings.messageFontSize}
      data-privacy-blur={isPrivacyBlurActive ? "true" : undefined}
      ref={chatRootRef}
    >
      {pullToRefreshDistance > 0 || isPullRefreshing ? (
        <div
          aria-live="polite"
          className="pointer-events-none absolute left-1/2 top-1 z-[100] flex items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-panel)]/95 px-3 py-2 text-xs font-medium text-[var(--foreground)] shadow-lg backdrop-blur md:hidden"
          role="status"
          style={{
            transform: `translate(-50%, ${isPullRefreshing ? 8 : pullToRefreshDistance}px)`,
          }}
        >
          <Icon className={`size-4 ${isPullRefreshing ? "motion-safe:animate-spin" : ""}`} name="sync" />
          <LocalizedText
            text={
              isPullRefreshing
                ? "Đang làm mới…"
                : pullToRefreshDistance >= 68
                  ? "Thả để làm mới"
                  : "Kéo xuống để làm mới"
            }
          />
        </div>
      ) : null}
      <div className="chat-mobile-stage relative flex h-full min-w-0 w-full">
        <aside className="hidden relative w-[68px] shrink-0 flex-col items-center justify-between border-r border-[var(--border-subtle)] bg-[var(--surface-panel)] py-4 md:flex">
          <nav aria-label={translateCurrentUiText("Điều hướng chính")} className="flex flex-col items-center gap-2.5">
            <button
              aria-label={translateCurrentUiText(isSidebarCollapsed ? "Mở thanh bên" : "Thu gọn thanh bên")}
              className="grid size-10 place-items-center rounded-xl text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={() => setIsSidebarCollapsed((collapsed) => !collapsed)}
              title={translateCurrentUiText(isSidebarCollapsed ? "Mở thanh bên" : "Thu gọn thanh bên")}
              type="button"
            >
              <Icon className="size-5" name="sidebar" />
            </button>
            <button
              aria-current={activeNavView === "chats" ? "page" : undefined}
              aria-label={translateCurrentUiText("Đoạn chat")}
              className={`relative grid size-10 place-items-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                activeNavView === "chats"
                  ? "bg-[var(--active-surface)] text-[var(--foreground)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"
              }`}
              onClick={() => {
                setActiveNavView("chats");
                setIsSidebarCollapsed(false);
              }}
              title={translateCurrentUiText("Đoạn chat")}
              type="button"
            >
              <Icon className="size-[21px]" name="chat" />
              {unreadChatCount > 0 ? (
                <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-[var(--accent)] px-1 text-center text-[10px] font-bold leading-4 text-[var(--accent-foreground)]">
                  {unreadChatCount > 99 ? "99+" : unreadChatCount}
                </span>
              ) : null}
            </button>
            <button
              aria-current={activeNavView === "requests" ? "page" : undefined}
              aria-label={translateCurrentUiText("Tin nhắn chờ")}
              className={`relative grid size-10 place-items-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                activeNavView === "requests"
                  ? "bg-[var(--active-surface)] text-[var(--foreground)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"
              }`}
              onClick={() => {
                setActiveNavView("requests");
                setIsSidebarCollapsed(false);
                void markNotificationsReadByKind(["message_request"]);
              }}
              title={translateCurrentUiText("Tin nhắn chờ")}
              type="button"
            >
              <Icon className="size-[20px]" name="inbox" />
              {requestConversations.length > 0 ? (
                <span
                  className={`absolute -right-1 -top-1 min-w-4 rounded-full px-1 text-center text-[10px] font-bold leading-4 ${
                    unreadRequestCount > 0
                      ? "bg-[var(--accent)] text-[var(--accent-foreground)]"
                      : "bg-[var(--surface-elevated)] text-[var(--foreground)]"
                  }`}
                >
                  {requestConversations.length > 99 ? "99+" : requestConversations.length}
                </span>
              ) : null}
            </button>
            <button
              aria-current={activeNavView === "archived" ? "page" : undefined}
              aria-label={translateCurrentUiText("Lưu trữ")}
              className={`relative grid size-10 place-items-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                activeNavView === "archived"
                  ? "bg-[var(--active-surface)] text-[var(--foreground)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"
              }`}
              onClick={() => {
                setActiveNavView("archived");
                setIsSidebarCollapsed(false);
              }}
              title={translateCurrentUiText("Lưu trữ")}
              type="button"
            >
              <Icon className="size-[20px]" name="archive" />
              {archivedConversations.length > 0 ? (
                <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-[var(--surface-elevated)] px-1 text-center text-[10px] font-semibold leading-4 text-[var(--text-secondary)]">
                  {archivedConversations.length > 99 ? "99+" : archivedConversations.length}
                </span>
              ) : null}
            </button>
            <button
              aria-current={activeNavView === "friends" ? "page" : undefined}
              aria-label={translateCurrentUiText("Bạn bè")}
              className={`relative grid size-10 place-items-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                activeNavView === "friends"
                  ? "bg-[var(--active-surface)] text-[var(--foreground)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"
              }`}
              onClick={() => {
                setActiveNavView("friends");
                setLayoutCount(1);
                setIsSidebarCollapsed(false);
                void markNotificationsReadByKind(["friend_request", "friend_accepted"]);
              }}
              title={translateCurrentUiText("Bạn bè")}
              type="button"
            >
              <Icon className="size-[20px]" name="users" />
              {incomingFriendRequestCount > 0 ? (
                <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-[var(--accent)] px-1 text-center text-[10px] font-bold leading-4 text-[var(--accent-foreground)]">
                  {incomingFriendRequestCount > 99 ? "99+" : incomingFriendRequestCount}
                </span>
              ) : null}
            </button>
            <button
              aria-current={activeNavView === "notifications" ? "page" : undefined}
              aria-label={translateCurrentUiText("Thông báo")}
              className={`relative grid size-10 place-items-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${activeNavView === "notifications" ? "bg-[var(--active-surface)] text-[var(--foreground)]" : "text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"}`}
              onClick={() => {
                setActiveNavView("notifications");
                setLayoutCount(1);
                setIsSidebarCollapsed(false);
              }}
              title={translateCurrentUiText("Thông báo")}
              type="button"
            >
              <Icon className="size-[20px]" name="bell" />
              {userNotifications.filter((item) => !item.read_at).length > 0 ? (
                <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-[var(--accent)] px-1 text-center text-[10px] font-bold leading-4 text-[var(--accent-foreground)]">
                  {userNotifications.filter((item) => !item.read_at).length > 99 ? "99+" : userNotifications.filter((item) => !item.read_at).length}
                </span>
              ) : null}
            </button>
            <button
              aria-current={activeConversationView?.kind === "saved" ? "page" : undefined}
              aria-label={translateCurrentUiText("Tin nhắn đã lưu")}
              className={`relative grid size-10 place-items-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                activeConversationView?.kind === "saved"
                  ? "bg-[var(--active-surface)] text-[var(--foreground)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"
              }`}
              onClick={() => {
                setActiveNavView("chats");
                void openSavedConversation();
              }}
              title={translateCurrentUiText("Tin nhắn đã lưu")}
              type="button"
            >
              <Icon className="size-[20px]" name="bookmark" />
            </button>
          </nav>

          <AccountMenu compact presence={currentUserPresence} profile={currentProfile} />
        </aside>

        <section
          ref={conversationSidebarRef}
          className={`chat-conversation-sidebar motion-mobile-panel ${isThreadOpen ? "motion-mobile-panel-hidden" : "motion-mobile-panel-visible"} ${isSidebarCollapsed ? "md:hidden" : ""} relative flex w-full min-w-0 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--surface-panel)] md:w-[260px]`}
          style={{ "--chat-sidebar-width": sidebarWidth ? `${sidebarWidth}px` : undefined } as CSSProperties}
        >
          <header className="flex h-[68px] shrink-0 items-center justify-between gap-3 px-4 sm:px-5">
            <h1 className="min-w-0 truncate text-xl font-bold tracking-tight text-[var(--foreground)]">
              <LocalizedText
                text={
                  activeNavView === "requests"
                    ? "Tin nhắn chờ"
                    : activeNavView === "archived"
                      ? "Lưu trữ"
                      : activeNavView === "friends"
                        ? "Bạn bè"
                        : activeNavView === "notifications"
                          ? "Thông báo"
                          : "Đoạn chat"
                }
              />
            </h1>
            <div className="flex shrink-0 items-center gap-1">
              <button
                aria-label={translateCurrentUiText("Thu gọn thanh bên")}
                className="relative hidden size-9 place-items-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] md:grid"
                data-tooltip={translateCurrentUiText("Thu gọn thanh bên")}
                data-tooltip-pos="bottom"
                onClick={() => setIsSidebarCollapsed(true)}
                type="button"
              >
                <Icon className="size-[18px]" name="sidebar" />
              </button>
              {activeNavView === "chats" ? (
                <>
                  <button
                    aria-label={translateCurrentUiText(isPrivacyBlurActive ? "Tắt chế độ riêng tư" : "Che màn hình")}
                    aria-pressed={isPrivacyBlurActive}
                    className={`relative grid size-9 place-items-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] md:hidden ${
                      isPrivacyBlurActive
                        ? "bg-[var(--active-surface)] text-[var(--accent)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"
                    }`}
                    onClick={() => setIsPrivacyBlurActive((prev) => !prev)}
                    title={translateCurrentUiText(isPrivacyBlurActive ? "Tắt chế độ riêng tư" : "Che màn hình")}
                    type="button"
                  >
                    <Icon className="size-[18px]" name={isPrivacyBlurActive ? "eye-off" : "blur"} />
                  </button>
                  <button
                    aria-label={translateCurrentUiText("Tin nhắn đã lưu")}
                    className="relative grid size-9 place-items-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] md:hidden"
                    onClick={() => void openSavedConversation()}
                    title={translateCurrentUiText("Tin nhắn đã lưu")}
                    type="button"
                  >
                    <Icon className="size-[18px]" name="bookmark" />
                  </button>
                  <button
                    aria-label={translateCurrentUiText("Tạo nhóm chat mới")}
                    className="relative grid size-9 place-items-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                    data-tooltip={translateCurrentUiText("Tạo nhóm mới")}
                    data-tooltip-pos="bottom"
                    onClick={() => setIsCreateGroupOpen(true)}
                    type="button"
                  >
                    <Icon className="size-[18px]" name="users" />
                  </button>
                </>
              ) : null}
            </div>
          </header>

          <div className="px-3 pb-3 sm:px-4">
            <div className="chat-search-field flex h-10 min-w-0 items-center gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3 text-[var(--text-secondary)]">
              <Icon className="size-[18px] shrink-0" name="search" />
              <input
                ref={searchInputRef}
                aria-label={translateCurrentUiText("Tìm liên hệ, nhóm, tin nhắn hoặc tệp")}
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
                placeholder={translateCurrentUiText("Tìm người, nhóm, tin nhắn, tệp")}
                value={search}
              />
              {search ? (
                <button
                  aria-label={translateCurrentUiText("Xóa tìm kiếm")}
                  className="grid size-7 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                  onClick={() => {
                    setSearch("");
                    setSearchResults([]);
                    setSearchError(null);
                    setIsSearching(false);
                    window.requestAnimationFrame(() => searchInputRef.current?.focus({ preventScroll: true }));
                  }}
                  type="button"
                >
                  <Icon className="size-4" name="close" />
                </button>
              ) : null}
            </div>
            <div className="mt-2 flex items-center gap-1 overflow-x-auto md:hidden">
              {([
                { id: "chats", label: "Đoạn chat", badge: unreadChatCount, highlight: unreadChatCount > 0 },
                { id: "requests", label: "Tin nhắn chờ", badge: requestConversations.length, highlight: unreadRequestCount > 0 },
                { id: "archived", label: "Lưu trữ", badge: archivedConversations.length, highlight: false },
                { id: "friends", label: "Bạn bè", badge: incomingFriendRequestCount, highlight: incomingFriendRequestCount > 0 },
                { id: "notifications", label: "Thông báo", badge: userNotifications.filter((item) => !item.read_at).length, highlight: userNotifications.some((item) => !item.read_at) },
              ] as const).map((tabItem) => (
                <button
                  className={`flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                    activeNavView === tabItem.id
                      ? "bg-[var(--active-surface)] text-[var(--foreground)]"
                      : "bg-[var(--surface-elevated)] text-[var(--text-secondary)]"
                  }`}
                  key={tabItem.id}
                  onClick={() => {
                    setActiveNavView(tabItem.id);
                    if (tabItem.id === "friends") {
                      setLayoutCount(1);
                      void markNotificationsReadByKind(["friend_request", "friend_accepted"]);
                    } else if (tabItem.id === "requests") {
                      void markNotificationsReadByKind(["message_request"]);
                    }
                  }}
                  type="button"
                >
                  <span><LocalizedText text={tabItem.label} /></span>
                  {tabItem.badge > 0 ? (
                    <span
                      className={`rounded-full px-1.5 text-[10px] font-bold leading-4 ${
                        tabItem.highlight ? "bg-[var(--accent)] text-[var(--accent-foreground)]" : "bg-[var(--surface-panel)] text-[var(--text-secondary)]"
                      }`}
                    >
                      {tabItem.badge > 99 ? "99+" : tabItem.badge}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
            {activeNavView === "chats" && !normalizedSearch ? (
              <div className="mt-2.5 flex items-center gap-1.5" role="tablist" aria-label={translateCurrentUiText("Lọc hội thoại")}>
                {([
                  { id: "all", label: "Tất cả" },
                  { id: "unread", label: "Chưa đọc", badge: unreadChatCount },
                  { id: "groups", label: "Nhóm" },
                ] as const).map((tab) => {
                  const active = chatFilterTab === tab.id;
                  return (
                    <button
                      aria-selected={active}
                      className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                        active
                          ? "bg-[var(--accent)] text-[var(--accent-foreground)]"
                          : "bg-[var(--surface-elevated)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                      }`}
                      key={tab.id}
                      onClick={() => setChatFilterTab(tab.id)}
                      role="tab"
                      type="button"
                    >
                      <LocalizedText text={tab.label} />
                      {"badge" in tab && tab.badge && tab.badge > 0 ? (
                        <span
                          className={`rounded-full px-1.5 text-[10px] font-bold leading-4 ${
                            active ? "bg-black/20 text-[var(--accent-foreground)]" : "bg-[var(--accent)]/20 text-[var(--accent)]"
                          }`}
                        >
                          {tab.badge > 99 ? "99+" : tab.badge}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>

          <div aria-busy={isLoadingConversations} className="chat-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-3 sm:px-2.5">
            {normalizedSearch ? (
              <ConversationSearch
                contacts={activeNavView === "chats" || activeNavView === "friends" ? searchResults : []}
                contactsError={searchError}
                contactsLoading={isSearching}
                conversations={
                  activeNavView === "friends"
                    ? []
                    : activeNavView === "requests"
                      ? requestConversations
                      : activeNavView === "archived"
                        ? archivedConversations
                        : conversations
                }
                currentProfile={currentProfile}
                currentUserId={currentUserId}
                friendships={friendships}
                isUserLoading={isLoadingProfile}
                onCancelFriendRequest={cancelFriendRequest}
                onOpenContact={(profile) => {
                  setActiveNavView("chats");
                  void openDirectConversation(profile);
                }}
                onOpenConversation={(conversationId) => {
                  const targetConv = conversations.find((item) => item.id === conversationId);
                  if (targetConv?.archivedAt) {
                    setActiveNavView("archived");
                  } else if (
                    targetConv?.kind === "direct" &&
                    targetConv.inbox_status === "request" &&
                    targetConv.request_initiator_id &&
                    targetConv.request_initiator_id !== currentUserId &&
                    !acceptedFriendIds.has(targetConv.participant.id)
                  ) {
                    setActiveNavView("requests");
                  } else {
                    setActiveNavView("chats");
                  }
                  openConversation(conversationId);
                }}
                onOpenMessage={(conversationId, messageId) => {
                  const targetConv = conversationsById.get(conversationId);
                  if (targetConv?.archivedAt) {
                    setActiveNavView("archived");
                  } else if (
                    targetConv?.kind === "direct" &&
                    targetConv.inbox_status === "request" &&
                    targetConv.request_initiator_id &&
                    targetConv.request_initiator_id !== currentUserId &&
                    !acceptedFriendIds.has(targetConv.participant.id)
                  ) {
                    setActiveNavView("requests");
                  } else {
                    setActiveNavView("chats");
                  }
                  if (activeId === conversationId && !isLoadingMessages) {
                    setIsThreadOpen(true);
                    void navigateToMessage(messageId);
                    return;
                  }
                  pendingSearchTargetRef.current = { conversationId, messageId };
                  openConversation(conversationId);
                  shouldScrollToLatestRef.current = false;
                }}
                onRespondFriendRequest={respondFriendRequest}
                onSendFriendRequest={sendFriendRequest}
                openingUserId={openingUserId}
                query={normalizedSearch}
              />
            ) : activeNavView === "notifications" ? (
              <NotificationCenter
                isLoading={isLoadingUserNotifications}
                items={userNotifications}
                onMarkAllRead={() => void markNotificationsReadByKind()}
                onOpen={(item) => {
                  void markNotificationRead(item.id);
                  if (item.kind === "message_request" && item.conversation_id) {
                    setActiveNavView("requests");
                    setIsThreadOpen(true);
                    openConversation(item.conversation_id);
                    return;
                  }
                  if (item.kind === "group_join_request" && item.conversation_id) {
                    setActiveNavView("chats");
                    setIsThreadOpen(true);
                    openConversation(item.conversation_id);
                    setDetailsRequestedView((current) => ({
                      view: "join-requests",
                      seq: (current?.seq ?? 0) + 1,
                    }));
                    setIsConversationDetailsOpen(true);
                    return;
                  }
                  if ((item.kind === "mention" || item.kind === "missed_call") && item.conversation_id) {
                    setActiveNavView("chats");
                    setIsThreadOpen(true);
                    if (item.kind === "mention" && item.reference_id) {
                      pendingSearchTargetRef.current = { conversationId: item.conversation_id, messageId: item.reference_id };
                    }
                    openConversation(item.conversation_id);
                    return;
                  }
                  if (item.actor) {
                    setActiveNavView("friends");
                    setPeerProfileTarget(item.actor);
                  }
                }}
              />
            ) : activeNavView === "friends" ? (
              <>
                <div className="md:hidden">
                  <FriendRequestsPanel
                    currentUserId={currentUserId}
                    friendships={friendships}
                    isLoading={isLoadingFriendships}
                    onCancelFriendRequest={cancelFriendRequest}
                    onOpenChat={(profile) => {
                      setActiveNavView("chats");
                      void openDirectConversation(profile);
                    }}
                    onRespondFriendRequest={respondFriendRequest}
                    onUnfriendUser={unfriendUser}
                    openingUserId={openingUserId}
                    profilesById={friendProfilesById}
                  />
                </div>
                <div className="hidden flex-1 flex-col md:flex">
                  <div className="mb-2 flex items-center justify-between px-3 pt-3">
                    <span className="text-xs font-medium text-[var(--text-muted)]">
                      <LocalizedText text={"Bạn bè"} />
                    </span>
                    <span className="text-xs text-[var(--text-secondary)]">
                      {acceptedFriendIds.size}
                    </span>
                  </div>
                  {acceptedFriendIds.size === 0 ? (
                    <p className="px-3 py-5 text-sm leading-5 text-[var(--text-secondary)]">
                      <LocalizedText text={"Chưa có bạn bè nào."} />
                    </p>
                  ) : (
                    <div className="space-y-0.5">
                      {friendships
                        .filter((record) => record.status === "accepted")
                        .map((record) => {
                          const otherId =
                            record.requester_id === currentUserId
                              ? record.addressee_id
                              : record.requester_id;
                          const friendProfile = friendProfilesById[otherId];
                          if (!friendProfile) return null;
                          return (
                            <button
                              className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                              disabled={openingUserId === friendProfile.id}
                              key={record.id}
                              onClick={() => {
                                setActiveNavView("chats");
                                void openDirectConversation(friendProfile);
                              }}
                              type="button"
                            >
                              <ProfileAvatar className="size-9 shrink-0 text-xs" profile={friendProfile} />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm font-medium text-[var(--foreground)]">
                                  {friendProfile.display_name}
                                </span>
                                {friendProfile.username ? (
                                  <span className="block truncate text-xs text-[var(--text-secondary)]">
                                    @{friendProfile.username}
                                  </span>
                                ) : null}
                              </span>
                            </button>
                          );
                        })}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <>
                <div className="mb-2 flex items-center justify-between px-3 pt-3">
                  <span className="text-xs font-medium text-[var(--text-muted)]">
                    <LocalizedText
                      text={
                        activeNavView === "requests"
                          ? "Tin nhắn chờ"
                          : activeNavView === "archived"
                            ? "Đoạn chat đã lưu trữ"
                            : "Cuộc trò chuyện"
                      }
                    />
                  </span>
                  <span className="text-xs text-[var(--text-secondary)]">
                    {visibleSidebarConversations.length}
                  </span>
                </div>
                <div className="space-y-0.5">
                  {renderedSidebarConversations}
                  {isLoadingConversations && conversations.length === 0 ? (
                    <div aria-label={translateCurrentUiText("Đang tải đoạn chat")} className="space-y-0.5" role="status">
                      {Array.from({ length: 6 }, (_, index) => (
                        <div aria-hidden="true" className="flex items-center gap-3 px-3 py-3" key={index}>
                          <span className="size-11 shrink-0 animate-pulse rounded-full bg-[var(--surface-elevated)] motion-reduce:animate-none" />
                          <span className="min-w-0 flex-1 space-y-2">
                            <span className="block h-3.5 w-2/5 animate-pulse rounded bg-[var(--surface-elevated)] motion-reduce:animate-none" />
                            <span className="block h-3 w-4/5 animate-pulse rounded bg-[var(--surface-elevated)]/70 motion-reduce:animate-none" />
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {conversationListError ? (
                    <div className="mx-2 my-3 border-l-2 border-[var(--status-error)] bg-[var(--surface-elevated)] px-3 py-3 text-sm leading-5 text-[var(--status-error)]" role="alert">
                      <p><LocalizedText text={conversationListError ?? ""} /></p>
                      {currentUserId ? (
                        <button
                          className="mt-2 min-h-10 rounded-md px-2 text-sm font-medium text-[var(--foreground)] underline underline-offset-4 hover:text-[var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                          onClick={retryConversationLoad}
                          type="button"
                        >
                          Thử tải lại
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                  {!isLoadingConversations && !conversationListError && visibleSidebarConversations.length === 0 ? (
                    <p className="px-3 py-5 text-sm leading-5 text-[var(--text-secondary)]">
                      <LocalizedText
                        text={
                          activeNavView === "requests"
                            ? "Chưa có tin nhắn chờ nào."
                            : activeNavView === "archived"
                              ? "Chưa có đoạn chat nào được lưu trữ."
                              : "Chưa có đoạn chat. Tìm bằng tên, username, email hoặc số điện thoại."
                        }
                      />
                    </p>
                  ) : null}
                </div>
              </>
            )}
            {conversationError ? (
              <p className="mx-2 my-3 border-l-2 border-[var(--status-error)] bg-[var(--surface-elevated)] px-3 py-2 text-sm leading-5 text-[var(--status-error)]" role="alert">
                <LocalizedText text={conversationError ?? ""} />
              </p>
            ) : null}
          </div>

          <footer className="shrink-0 border-t border-[var(--border-subtle)] p-3 md:hidden">
            <AccountMenu presence={currentUserPresence} profile={currentProfile} />
          </footer>
          <div
            aria-label={translateCurrentUiText("Điều chỉnh độ rộng danh sách hội thoại")}
            aria-orientation="vertical"
            className={`chat-sidebar-resize-handle ${isResizingSidebar ? "is-resizing" : ""}`}
            onKeyDown={handleSidebarResizeKeyDown}
            onLostPointerCapture={finishSidebarResize}
            onPointerCancel={finishSidebarResize}
            onPointerDown={handleSidebarResizePointerDown}
            onPointerMove={handleSidebarResizePointerMove}
            onPointerUp={finishSidebarResize}
            role="separator"
            tabIndex={0}
          />
        </section>

        <div
          className={`motion-mobile-panel ${isThreadOpen ? "motion-mobile-panel-visible" : "motion-mobile-panel-hidden"} relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--chat-canvas)] ${isResizingSplitPane ? "select-none" : ""}`}
          onTouchCancel={() => {
            mobileThreadEdgeTouchRef.current = null;
          }}
          onTouchEnd={(event) => {
            const start = mobileThreadEdgeTouchRef.current;
            mobileThreadEdgeTouchRef.current = null;
            if (!start) return;
            const touch = event.changedTouches[0];
            if (!touch) return;
            const deltaX = touch.clientX - start.startX;
            const deltaY = touch.clientY - start.startY;
            if (deltaX >= 72 && Math.abs(deltaY) <= 96) {
              handleMobileThreadBack();
            }
          }}
          onTouchStart={(event) => {
            if (!window.matchMedia("(max-width: 767px)").matches) return;
            const touch = event.touches[0];
            if (!touch) return;
            if (touch.clientX <= 32) {
              mobileThreadEdgeTouchRef.current = {
                startX: touch.clientX,
                startY: touch.clientY,
              };
            } else {
              mobileThreadEdgeTouchRef.current = null;
            }
          }}
        >
          <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
            <div
              ref={splitContainerRef}
              className={`relative flex min-h-0 min-w-0 flex-1 overflow-hidden transition-[padding,background-color] duration-200 ${layoutCount > 1 ? "md:bg-[var(--background)] md:p-2" : ""}`}
            >
              <div
                ref={pane0Ref}
                data-split-drop-slot="0"
                className={`relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden transition-[border-color,box-shadow] duration-200 ${
                  layoutCount > 1
                    ? `animate-split-pane-enter md:min-w-[205px] md:rounded-2xl md:border ${
                        dropTargetSlot === 0 ||
                        (conversationDrag?.target?.kind === "replace-slot" && conversationDrag.target.slot === 0)
                          ? "md:border-[var(--accent)] md:ring-2 md:ring-[var(--accent)]/40"
                          : focusedSlotIndex === 0
                            ? "md:border-[var(--accent)]/55"
                            : "md:border-[var(--border-subtle)]"
                      }`
                    : ""
                }`}
                onDragLeave={() => setDropTargetSlot((prev) => (prev === 0 ? null : prev))}
                onDragOver={(event) => {
                  if (
                    event.dataTransfer?.types?.includes("application/x-haloo-conversation") ||
                    event.dataTransfer?.types?.includes("application/x-haloo-pane-slot")
                  ) {
                    event.preventDefault();
                    setDropTargetSlot(0);
                  }
                }}
                onDrop={(event) => handlePaneDrop(0, event)}
                onPointerDown={() => {
                  if (layoutCount > 1) setFocusedSlotIndex(0);
                }}
                style={layoutCount > 1 ? { flex: `${splitRatios[0]} 1 0%` } : undefined}
              >
                {layoutCount === 1 && activeNavView === "friends" ? (
                  <div className="hidden min-h-0 flex-1 overflow-hidden md:flex">
                    <FriendRequestsPanel
                      currentUserId={currentUserId}
                      friendships={friendships}
                      isLoading={isLoadingFriendships}
                      isSearching={isSearching}
                      onCancelFriendRequest={cancelFriendRequest}
                      onOpenChat={(profile) => {
                        setActiveNavView("chats");
                        void openDirectConversation(profile);
                      }}
                      onRespondFriendRequest={respondFriendRequest}
                      onSearchQueryChange={(value) => {
                        setSearch(value);
                        setConversationError(null);
                        if (Array.from(value.trim()).length < 2) {
                          setSearchResults([]);
                          setSearchError(null);
                          setIsSearching(false);
                        }
                      }}
                      onSendFriendRequest={sendFriendRequest}
                      onUnfriendUser={unfriendUser}
                      openingUserId={openingUserId}
                      profilesById={friendProfilesById}
                      searchError={searchError}
                      searchQuery={search}
                      searchResults={searchResults}
                      variant="workspace"
                    />
                  </div>
                ) : null}
                {layoutCount === 1 &&
                ((activeNavView === "requests" && !isActiveInRequestsBucket) ||
                  (activeNavView === "archived" && !isActiveInArchivedBucket)) ? (
                  <div className="hidden min-h-0 flex-1 flex-col items-center justify-center bg-[var(--chat-canvas)] p-8 text-center md:flex">
                    <div className="mb-3 grid size-14 place-items-center rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-secondary)]">
                      <Icon className="size-7" name={activeNavView === "requests" ? "inbox" : "archive"} />
                    </div>
                    <h2 className="text-base font-semibold text-[var(--foreground)]">
                      <LocalizedText text={activeNavView === "requests" ? "Tin nhắn chờ" : "Lưu trữ"} />
                    </h2>
                    {activeConversationView ? (
                      <button
                        className="mt-4 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                        onClick={() => setActiveNavView("chats")}
                        type="button"
                      >
                        <LocalizedText text={"Quay lại cuộc trò chuyện đang mở"} />
                      </button>
                    ) : null}
                  </div>
                ) : null}
                <section
                  data-conversation-theme={activePreferences.theme}
                  className={`${isDesktopFeatureIsolated ? "flex md:hidden" : "flex"} relative min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--chat-canvas)]`}
          onDragEnter={(event) => {
            if (!activeConversation || activeConversation.dissolved_at || activeBlockStatus !== "none") return;
            if (event.dataTransfer?.types?.includes("Files")) {
              event.preventDefault();
              dragCounterRef.current += 1;
              setIsDraggingOver(true);
            }
          }}
          onDragOver={(event) => {
            if (!activeConversation || activeConversation.dissolved_at || activeBlockStatus !== "none") return;
            if (event.dataTransfer?.types?.includes("Files")) {
              event.preventDefault();
              event.dataTransfer.dropEffect = "copy";
            }
          }}
          onDragLeave={(event) => {
            if (!activeConversation || activeConversation.dissolved_at) return;
            if (event.dataTransfer?.types?.includes("Files")) {
              event.preventDefault();
              dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
              const rect = event.currentTarget.getBoundingClientRect();
              const isActuallyOutside =
                event.clientX <= rect.left ||
                event.clientX >= rect.right ||
                event.clientY <= rect.top ||
                event.clientY >= rect.bottom;
              if (dragCounterRef.current === 0 || isActuallyOutside) {
                dragCounterRef.current = 0;
                setIsDraggingOver(false);
                setDragTargetZone(null);
              }
            }
          }}
          onDrop={(event) => {
            if (!activeConversation) return;
            event.preventDefault();
            dragCounterRef.current = 0;
            setIsDraggingOver(false);
            setDragTargetZone(null);
          }}
        >
          <header
            className={`chat-header-shell relative z-40 flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] ${
              layoutCount > 1 ? "h-[68px] min-h-[68px] gap-1 px-2" : "chat-header-bar gap-2"
            }`}
          >
            <div className={`flex min-w-0 flex-1 items-center ${layoutCount > 1 ? "gap-1.5" : "gap-2 md:gap-3"}`}>
              <button
                aria-label={translateCurrentUiText("Quay lại danh sách")}
                className="grid size-9 shrink-0 place-items-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] md:hidden"
                onClick={handleMobileThreadBack}
                title={translateCurrentUiText("Quay lại danh sách hội thoại")}
                type="button"
              >
                <Icon className="size-5" name="back" />
              </button>
              {layoutCount > 1 && activeConversationView ? (
                <button
                  aria-label={translateCurrentUiText("Kéo để đổi vị trí màn hình")}
                  className="hidden size-6 shrink-0 cursor-grab place-items-center rounded text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] active:cursor-grabbing md:grid"
                  data-tooltip={translateCurrentUiText("Kéo để đổi vị trí màn hình")}
                  data-tooltip-pos="bottom"
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.setData("application/x-haloo-pane-slot", "0");
                    event.dataTransfer.setData("application/x-haloo-conversation", activeConversationView.id);
                    event.dataTransfer.effectAllowed = "move";
                  }}
                  type="button"
                >
                  <Icon className="size-3.5" name="grip" />
                </button>
              ) : null}
              {activeConversation ? (
                activeConversationView!.kind === "saved" ? (
                  <span className={`grid shrink-0 place-items-center rounded-full bg-[var(--accent)]/15 text-[var(--accent)] ${layoutCount > 1 ? "size-7" : "chat-header-avatar"}`}>
                    <Icon className="size-4" name="bookmark" />
                  </span>
                ) : activeConversationView!.kind === "direct" ? (
                  <button
                    aria-label={activeConversationView!.participant.display_name}
                    className="relative shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                    onClick={() => setPeerProfileTarget(activeConversationView!.participant)}
                    type="button"
                  >
                    <ConversationAvatar
                      className={layoutCount > 1 ? "size-7 text-[10px]" : "chat-header-avatar"}
                      isGroup={false}
                      memberCount={activeConversationView!.memberCount}
                      members={activeConversationView!.members}
                      profile={activeConversationView!.participant}
                    />
                    {isPresenceVisibleStatus(activePeerPresence) ? (
                      <span
                        aria-hidden="true"
                        className={`chat-header-presence-dot absolute bottom-0 right-0 rounded-full border-2 border-[var(--surface-panel)] ${
                          activePeerPresence.status === "online"
                            ? "bg-[var(--presence-color)]"
                            : "bg-[var(--presence-away)]"
                        }`}
                      />
                    ) : null}
                  </button>
                ) : (
                  <span className="relative shrink-0">
                    <ConversationAvatar
                      className={layoutCount > 1 ? "size-7 text-[10px]" : "chat-header-avatar"}
                      isGroup={true}
                      memberCount={activeConversationView!.memberCount}
                      members={activeConversationView!.members}
                      profile={activeConversationView!.participant}
                    />
                  </span>
                )
              ) : (
                <span className={`grid shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)] text-[var(--text-secondary)] ${layoutCount > 1 ? "size-7" : "chat-header-avatar"}`}>
                  <Icon className="size-4" name="chat" />
                </span>
              )}
              <span className="flex min-w-0 flex-1 flex-col justify-center">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className={`block min-w-0 truncate font-semibold text-[var(--foreground)] ${layoutCount > 1 ? "text-xs leading-tight" : "chat-header-title"}`}>
                    {activeConversationView?.participant.display_name ?? translateCurrentUiText("Cuộc trò chuyện")}
                  </span>
                  {activeConversationView?.disappearing_seconds ? (
                    <span
                      className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[var(--accent)]/15 px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent)]"
                      title={translateCurrentUiText(
                        activeConversationView.disappearing_seconds === 86400
                          ? "Tin nhắn tự hủy sau 24 giờ"
                          : "Tin nhắn tự hủy sau 7 ngày",
                      )}
                    >
                      <Icon className="size-2.5" name="timer" />
                      <span>{activeConversationView.disappearing_seconds === 86400 ? "24h" : "7d"}</span>
                    </span>
                  ) : null}
                </span>
                {activeTypers.length > 0 ? (
                  <span className="mt-0.5 block truncate animate-pulse text-[11px] font-medium leading-tight text-[var(--accent)]" role="status">
                    {(() => {
                      const isRecording = activeTypers.some((entry) => entry.kind === "recording");
                      const primaryName = membersById.get(activeTypers[0].userId)?.display_name;
                      if (activeConversationView?.kind === "group" && primaryName) {
                        return isRecording
                          ? `${primaryName} ${translateCurrentUiText("đang ghi âm…")}`
                          : `${primaryName} ${translateCurrentUiText("đang nhập…")}`;
                      }
                      return translateCurrentUiText(isRecording ? "Đang ghi âm…" : "Đang nhập…");
                    })()}
                  </span>
                ) : activeConversationView?.kind === "saved" ? (
                  <span className="mt-0.5 block truncate text-[10px] leading-tight text-[var(--text-secondary)]">
                    <LocalizedText text={"Ghi chú cá nhân đồng bộ"} />
                  </span>
                ) : activeConversationView?.kind !== "group" && isPresenceVisibleStatus(activePeerPresence) ? (
                  <PresenceLabel
                    className={`mt-0.5 block truncate text-[10px] leading-tight ${
                      activePeerPresence.status === "recent"
                        ? "text-[var(--presence-away-text)]"
                        : "text-[var(--text-secondary)]"
                    }`}
                    presence={activePeerPresence}
                    role="status"
                  />
                ) : null}
              </span>
            </div>
            <div className={`flex shrink-0 items-center ${layoutCount > 1 ? "gap-0.5" : "gap-0.5 sm:gap-1"}`}>
              {canCallActiveConversation && activeConversationView && currentUserId ? (
                <ConversationCall
                  conversationId={activeConversationView.id}
                  currentUserId={currentUserId}
                  currentUserProfile={currentProfile}
                  isGroup={activeConversationView.kind === "group"}
                  members={activeConversationView.members}
                  participant={activeConversationView.participant}
                />
              ) : activeConversationView?.kind === "direct" && activeBlockStatus === "none" ? (
                activeFriendRelationship.state === "incoming_pending" && activeFriendRelationship.record ? (
                  <button
                    aria-label={translateCurrentUiText("Chấp nhận kết bạn")}
                    className="relative mr-1 inline-flex min-h-8 items-center gap-1.5 rounded-full bg-[var(--accent)] px-2.5 text-xs font-semibold text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60 sm:px-3"
                    data-tooltip={translateCurrentUiText("Chấp nhận kết bạn")}
                    data-tooltip-pos="bottom"
                    disabled={isBusyFriendHeaderAction}
                    onClick={() => {
                      const requestId = activeFriendRelationship.record?.id;
                      if (!requestId || isBusyFriendHeaderAction) return;
                      setIsBusyFriendHeaderAction(true);
                      void respondFriendRequest(requestId, "accept")
                        .then((res) => { if (res.error) setConversationError(res.error); })
                        .finally(() => setIsBusyFriendHeaderAction(false));
                    }}
                    title={translateCurrentUiText("Chấp nhận kết bạn")}
                    type="button"
                  >
                    <Icon className="size-3.5 shrink-0" name="user-check" />
                    <span className="chat-header-action-label"><LocalizedText text={"Chấp nhận kết bạn"} /></span>
                  </button>
                ) : activeFriendRelationship.state === "outgoing_pending" ? (
                  <button
                    aria-label={translateCurrentUiText("Hủy lời mời kết bạn")}
                    className="relative mr-1 inline-flex min-h-8 items-center gap-1.5 rounded-full bg-[var(--surface-elevated)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60 sm:px-3"
                    data-tooltip={translateCurrentUiText("Đã gửi lời mời")}
                    data-tooltip-pos="bottom"
                    disabled={isBusyFriendHeaderAction}
                    onClick={() => {
                      if (isBusyFriendHeaderAction) return;
                      setIsBusyFriendHeaderAction(true);
                      void cancelFriendRequest(activeConversationView.participant.id)
                        .then((res) => { if (res.error) setConversationError(res.error); })
                        .finally(() => setIsBusyFriendHeaderAction(false));
                    }}
                    title={translateCurrentUiText("Hủy lời mời kết bạn")}
                    type="button"
                  >
                    <Icon className="size-3.5 shrink-0" name="user-check" />
                    <span className="chat-header-action-label"><LocalizedText text={"Đã gửi lời mời"} /></span>
                  </button>
                ) : (
                  <button
                    aria-label={translateCurrentUiText("Kết bạn")}
                    className="relative mr-1 inline-flex min-h-8 items-center gap-1.5 rounded-full bg-[var(--surface-elevated)] px-2.5 text-xs font-semibold text-[var(--accent)] transition-colors hover:bg-[var(--accent)]/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60 sm:px-3"
                    data-tooltip={translateCurrentUiText("Kết bạn")}
                    data-tooltip-pos="bottom"
                    disabled={isBusyFriendHeaderAction}
                    onClick={() => {
                      if (isBusyFriendHeaderAction) return;
                      setIsBusyFriendHeaderAction(true);
                      void sendFriendRequest(activeConversationView.participant.id)
                        .then((res) => { if (res.error) setConversationError(res.error); })
                        .finally(() => setIsBusyFriendHeaderAction(false));
                    }}
                    title={translateCurrentUiText("Kết bạn")}
                    type="button"
                  >
                    <Icon className="size-3.5 shrink-0" name="user-plus" />
                    <span className="chat-header-action-label"><LocalizedText text={"Kết bạn"} /></span>
                  </button>
                )
              ) : null}
              {activeConversationView ? (
                <>
                  <button
                    aria-label={translateCurrentUiText(isPrivacyBlurActive ? "Tắt chế độ riêng tư" : "Che màn hình")}
                    aria-pressed={isPrivacyBlurActive}
                    className={`chat-header-icon-btn relative grid shrink-0 place-items-center rounded-full transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                      isPrivacyBlurActive
                        ? "bg-[var(--active-surface)] text-[var(--accent)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--foreground)]"
                    }`}
                    data-tooltip={translateCurrentUiText(isPrivacyBlurActive ? "Tắt chế độ riêng tư" : "Che màn hình")}
                    data-tooltip-pos="bottom"
                    onClick={() => setIsPrivacyBlurActive((prev) => !prev)}
                    type="button"
                  >
                    <Icon className="chat-header-icon-svg" name={isPrivacyBlurActive ? "eye-off" : "blur"} />
                  </button>
                  <button
                    aria-expanded={isConversationDetailsOpen}
                    aria-label={translateCurrentUiText("Thông tin đoạn chat")}
                    className="chat-header-icon-btn relative grid shrink-0 place-items-center rounded-full text-[var(--call-info)] transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                    data-tooltip={translateCurrentUiText("Thông tin đoạn chat")}
                    data-tooltip-pos="bottom"
                    data-tooltip-align="right"
                    onClick={() => setIsConversationDetailsOpen((open) => !open)}
                    type="button"
                  >
                    <Icon className="chat-header-icon-svg [stroke-width:1.9]" name="info" />
                  </button>
                  <button
                    aria-label={translateCurrentUiText("Đóng đoạn chat")}
                    className="chat-header-icon-btn relative hidden shrink-0 place-items-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] md:grid"
                    data-tooltip={translateCurrentUiText("Đóng đoạn chat")}
                    data-tooltip-pos="bottom"
                    data-tooltip-align="right"
                    onClick={() => {
                      if (layoutCount > 1) {
                        const nextMain = splitSlots[0];
                        if (nextMain) openConversation(nextMain);
                        else closeActiveConversation();
                        setSplitSlots([splitSlots[1], null]);
                        setLayoutCount((prev) => (prev === 3 ? 2 : 1));
                        setFocusedSlotIndex(0);
                      } else {
                        closeActiveConversation();
                      }
                      setIsConversationDetailsOpen(false);
                      setIsThreadOpen(false);
                    }}
                    type="button"
                  >
                    <Icon className="chat-header-icon-svg" name="close" />
                  </button>
                </>
              ) : null}
            </div>
          </header>
          {activeConversationView?.archivedAt ? (
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)]/65 px-3 py-1.5 text-xs md:px-5">
              <span className="min-w-0 truncate text-[var(--text-secondary)]">
                <LocalizedText text={"Đoạn chat đang trong Lưu trữ (đã tắt thông báo)."} />
              </span>
              <button
                className="shrink-0 font-semibold text-[var(--accent)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
                disabled={isBusyArchiveBannerAction}
                onClick={() => {
                  if (isBusyArchiveBannerAction) return;
                  setIsBusyArchiveBannerAction(true);
                  void setConversationArchive(activeConversationView.id, false)
                    .then((res) => {
                      if (res.error) setConversationError(res.error);
                      else setActiveNavView("chats");
                    })
                    .finally(() => setIsBusyArchiveBannerAction(false));
                }}
                type="button"
              >
                <LocalizedText text={"Bỏ lưu trữ"} />
              </button>
            </div>
          ) : null}

          {renderReturnToCallBanner()}

          {activeConversation?.kind === "group" &&
          !activeConversation.dissolved_at &&
          !callContext?.isInCall &&
          joinableGroupCall?.conversationId === activeConversation.id &&
          joinableGroupCall.callId !== activeCallBanner?.callId &&
          joinGroupCall ? (
            <div
              className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--status-success-solid)]/12 px-3 py-2 text-xs md:px-5"
              role="region"
              aria-label={translateCurrentUiText("Cuộc gọi nhóm đang diễn ra")}
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[var(--status-success-solid)]/15 text-[var(--status-success-solid)]">
                  <Icon className="size-4" name={joinableGroupCall.callType === "video" ? "video" : "phone"} />
                </span>
                <span className="min-w-0 truncate font-medium text-[var(--foreground)]">
                  <LocalizedText text={"Cuộc gọi nhóm đang diễn ra"} />
                </span>
              </div>
              <button
                className="shrink-0 rounded-lg bg-[var(--status-success-solid)] px-3 py-1.5 text-[11px] font-semibold text-[var(--status-success-solid-fg)] transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={() => void joinGroupCall(joinableGroupCall.callId)}
                type="button"
              >
                <LocalizedText text={"Tham gia"} />
              </button>
            </div>
          ) : null}

          {activeConversationView?.kind === "group" &&
          !activeConversationView.dissolved_at &&
          isActiveGroupAdmin &&
          activeGroupJoinRequests.length > 0 ? (
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)]/75 px-3 py-2 text-xs md:px-5">
              <div className="flex min-w-0 items-center gap-2">
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-[var(--accent)]/15 text-[var(--accent)]">
                  <Icon className="size-3.5" name="user-plus" />
                </span>
                <span className="min-w-0 truncate font-medium text-[var(--foreground)]">
                  {translateCurrentUiText(`Có ${activeGroupJoinRequests.length} yêu cầu tham gia nhóm đang chờ duyệt`)}
                </span>
              </div>
              <button
                className="shrink-0 rounded-lg bg-[var(--accent-strong)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent-foreground)] transition-opacity hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={() => {
                  setIsConversationDetailsOpen(true);
                  setDetailsRequestedView((prev) => ({
                    view: "join-requests",
                    seq: (prev?.seq ?? 0) + 1,
                  }));
                }}
                type="button"
              >
                <LocalizedText text={"Xem yêu cầu"} />
              </button>
            </div>
          ) : null}

          {visiblePins.length > 0 ? (
            <section aria-label={translateCurrentUiText("Tin nhắn đã ghim")} className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)]">
              <button
                aria-expanded={isPinnedPanelOpen}
                className="flex min-h-14 w-full min-w-0 items-center gap-3 px-3 py-2 text-left hover:bg-[var(--surface-hover)]/65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)] sm:px-5"
                onClick={() => setExpandedPinnedConversationId(isPinnedPanelOpen ? null : activeId)}
                type="button"
              >
                <Icon className="size-4 shrink-0 text-[var(--accent)]" name="pin" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]"><LocalizedText text={"Tin nhắn đã ghim"} /></span>
                  <span className="block truncate text-xs text-[var(--foreground)]">
                    <OpenMojiText text={(() => {
                      const pin = visiblePins[0];
                      const message = messagesById.get(pin.message_id) ?? pin.message;
                      if (message?.is_view_once) return translateCurrentUiText("Tin nhắn đọc 1 lần");
                      if (message?.is_spoiler && !message?.spoiler_revealed) return translateCurrentUiText("Tin nhắn che mờ");
                      const folder = message?.attachments?.find((attachment) => attachment.folder_name)?.folder_name;
                      return folder ? `${translateCurrentUiText("Thư mục")}: ${folder}` : message?.body || message?.attachments?.[0]?.file_name || translateCurrentUiText("Tệp đính kèm");
                    })()} />
                  </span>
                </span>
                <span className="shrink-0 text-[10px] text-[var(--text-secondary)]">{visiblePins.length} {translateCurrentUiText("ghim")}</span>
                <Icon className={`size-4 shrink-0 text-[var(--text-secondary)] transition-transform duration-200 motion-reduce:transition-none ${isPinnedPanelOpen ? "rotate-180" : ""}`} name="down" />
              </button>
              <div className={`grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none ${isPinnedPanelOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
                <div className="min-h-0 overflow-hidden">
                  <div className="max-h-[min(16rem,30dvh)] space-y-1 overflow-y-auto border-t border-[var(--border-subtle)] px-2 py-2 sm:px-4" aria-label={translateCurrentUiText("Danh sách tin nhắn đã ghim")}>
                    {visiblePins.map((pin) => {
                      const loadedMessage = messagesById.get(pin.message_id);
                      const pinMessage = loadedMessage ?? pin.message;
                      const folder = pinMessage?.attachments?.find((attachment) => attachment.folder_name)?.folder_name;
                      const preview = pinMessage?.is_spoiler
                        ? translateCurrentUiText("Tin nhắn che mờ")
                        : folder
                          ? `${translateCurrentUiText("Thư mục")}: ${folder}`
                          : pinMessage?.body || pinMessage?.attachments?.[0]?.file_name || translateCurrentUiText("Tệp đính kèm");
                      const senderName = pinMessage?.sender_id === currentUserId
                        ? currentProfile?.display_name ?? translateCurrentUiText("Bạn")
                        : activeConversation?.participant.display_name ?? translateCurrentUiText("Thành viên");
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
                        <div className="flex min-w-0 items-center gap-2 rounded-lg px-2 hover:bg-[var(--surface-hover)]" key={pin.message_id}>
                          <button
                            className="min-w-0 flex-1 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                            onClick={() => { setExpandedPinnedConversationId(null); void navigateToMessage(pin.message_id); }}
                            title={preview}
                            type="button"
                          >
                            <span className="block truncate text-xs text-[var(--foreground)]"><OpenMojiText text={preview} /></span>
                            <span className="mt-0.5 block text-[10px] text-[var(--text-secondary)]">{senderName} · {formatMessageTime(pin.created_at)}</span>
                          </button>
                          {pin.pinned_by === currentUserId ? (
                            <button
                              aria-label={`${translateCurrentUiText("Bỏ ghim")}: ${preview}`}
                              className="shrink-0 rounded-md px-2 py-1.5 text-[10px] text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                              onClick={() => void togglePin(messageForUnpin)}
                              type="button"
                            ><LocalizedText text={"Bỏ ghim"} /></button>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>
          ) : null}          {actionError ? <p className="shrink-0 border-b border-[var(--status-error)]/20 bg-[var(--status-error-surface)] px-4 py-2 text-xs text-[var(--status-error)]" role="alert"><LocalizedText text={actionError ?? ""} /></p> : null}

          {activeConversation ? (
            <ScheduledMessagesBar
              items={scheduledMessages.filter((item) => item.conversation_id === activeConversation.id)}
              onCancelSchedule={cancelScheduledMessage}
              onSendNow={sendScheduledMessageNow}
              onUpdateSchedule={updateScheduledMessage}
            />
          ) : null}

          <div className="relative min-h-0 flex-1 isolate overflow-hidden bg-[var(--chat-canvas)]">
            <div
              className="pointer-events-none absolute inset-0 z-[68] overflow-hidden"
              ref={handleMiniVideoPortalRef}
            />
            {activeKeywordEffect && activeKeywordEffect.conversationId === activeConversation?.id ? (
              <KeywordEffectOverlay
                effect={activeKeywordEffect.effect}
                icon={activeKeywordEffect.icon}
                onComplete={() => setActiveKeywordEffect(null)}
                originClientPoint={activeKeywordEffect.originClientPoint}
                sourceMessageId={activeKeywordEffect.sourceMessageId}
                triggerKey={activeKeywordEffect.key}
              />
            ) : null}
            {activePreferences.wallpaper_url ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element -- Pre-signed Supabase Storage image URL */}
                <img
                  alt=""
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 -z-20 size-full select-none object-cover"
                  src={activePreferences.wallpaper_url}
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 -z-10 bg-[var(--chat-canvas)]/22"
                />
              </>
            ) : null}
            <div
              ref={messagesScrollRef}
              aria-busy={isLoadingMessages}
              aria-label={translateCurrentUiText("Lịch sử tin nhắn")}
              data-chat-canvas="true"
              data-conversation-id={activeConversation?.id}
              data-message-scroll="true"
              className={`chat-scrollbar flex h-full min-h-0 flex-col overflow-y-auto px-2.5 py-2.5 transition-[filter] duration-150 md:px-6 md:py-6 ${
                activePreferences.wallpaper_url ? "bg-transparent" : "chat-canvas-surface"
              }`}
              onClickCapture={(event) => {
                if (Date.now() < suppressLongPressClickUntilRef.current) {
                  event.preventDefault();
                  event.stopPropagation();
                }
              }}
              onPointerDown={(event) => handleTouchMessagePointerDown(event, activeMessageActionsId)}
              onPointerMove={(event) => {
                handleMessagePointerMove(event);
                handleTouchMessagePointerMove(event);
              }}
              onPointerUp={handleTouchMessagePointerEnd}
              onPointerCancel={handleTouchMessagePointerEnd}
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
                const distanceFromBottom =
                  element.scrollHeight - element.scrollTop - element.clientHeight;
                const isNearBottom = distanceFromBottom < 140;
                shouldScrollToLatestRef.current = isNearBottom;
                setShowJumpToLatest((visible) =>
                  isNearBottom ? false : visible || distanceFromBottom > 280,
                );
              }}
              role="region"
            >
            <div className="haloo-privacy-blur mx-0 flex w-full flex-1 flex-col justify-end gap-[3px] md:gap-1">
              {hasOlderMessages || isLoadingOlderMessages || olderMessagesError ? (
                <div className="flex min-h-10 items-center justify-center gap-3 py-2">
                  {hasOlderMessages || olderMessagesError ? (
                    <button
                      className={`min-h-10 rounded-full px-3 text-sm font-medium underline underline-offset-4 hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-60 ${
                        activePreferences.wallpaper_url
                          ? "border border-[var(--border-subtle)] bg-[var(--surface-panel)]/85 text-[var(--foreground)] backdrop-blur-sm"
                          : "text-[var(--text-secondary)]"
                      }`}
                      disabled={isLoadingOlderMessages}
                      onClick={() => void loadOlderMessages()}
                      type="button"
                    >
                      {isLoadingOlderMessages
                        ? translateCurrentUiText("Đang tải tin cũ…")
                        : olderMessagesError ?? translateCurrentUiText("Tải tin nhắn cũ hơn")}
                    </button>
                  ) : null}
                </div>
              ) : null}
              {messageError ? (
                <div className="mb-2 border-l-2 border-[var(--status-error)] bg-[var(--surface-elevated)] px-4 py-3 text-sm leading-5 text-[var(--status-error)]" role="alert">
                  <p><LocalizedText text={messageError ?? ""} /></p>
                  {isMessageLoadError ? (
                    <button
                      className="mt-2 min-h-10 rounded-md px-2 text-sm font-medium text-[var(--foreground)] underline underline-offset-4 hover:text-[var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                      onClick={retryMessageLoad}
                      type="button"
                    >
                      Thử tải lại
                    </button>
                  ) : null}
                </div>
              ) : null}
              {isLoadingMessages ? (
                <div aria-label={translateCurrentUiText("Đang tải lịch sử tin nhắn")} className="my-auto mx-auto w-full max-w-3xl space-y-4 px-1" role="status">
                  <span className="sr-only"><LocalizedText text={"Đang tải lịch sử tin nhắn…"} /></span>
                  <div aria-hidden="true" className="flex items-end gap-2">
                    <span className="size-8 shrink-0 animate-pulse rounded-full bg-[var(--surface-elevated)] motion-reduce:animate-none" />
                    <span className="h-12 w-[min(19rem,62%)] animate-pulse rounded-2xl bg-[var(--surface-elevated)] motion-reduce:animate-none" />
                  </div>
                  <div aria-hidden="true" className="ml-auto h-10 w-[min(15rem,54%)] animate-pulse rounded-2xl bg-[var(--accent)]/25 motion-reduce:animate-none" />
                  <div aria-hidden="true" className="flex items-end gap-2">
                    <span className="size-8 shrink-0 animate-pulse rounded-full bg-[var(--surface-elevated)] motion-reduce:animate-none" />
                    <span className="h-16 w-[min(23rem,72%)] animate-pulse rounded-2xl bg-[var(--surface-elevated)] motion-reduce:animate-none" />
                  </div>
                  <div aria-hidden="true" className="ml-auto h-12 w-[min(18rem,62%)] animate-pulse rounded-2xl bg-[var(--accent)]/25 motion-reduce:animate-none" />
                </div>
              ) : null}
              {!isLoadingMessages && !messageError && messages.length === 0 ? (
                <div
                  className={`my-auto grid place-items-center px-6 py-12 text-center ${
                    activePreferences.wallpaper_url
                      ? "mx-auto max-w-sm rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface-panel)]/85 backdrop-blur-md"
                      : ""
                  }`}
                >
                  <Image
                    alt=""
                    aria-hidden="true"
                    className="chat-empty-cat size-[72px] object-contain"
                    height={72}
                    src="/meomeo.webp"
                    width={72}
                  />
                  <p className="font-editorial mt-4 text-xl font-medium tracking-tight text-[var(--foreground)]">
                    {activeConversation ? translateCurrentUiText("Chưa có tin nhắn") : translateCurrentUiText("Chọn người để bắt đầu")}
                  </p>
                  <p className="mt-2 max-w-sm text-sm leading-5 text-[var(--text-secondary)]">
                    {activeConversation
                      ? translateCurrentUiText("Gửi lời chào đầu tiên nha !")
                      : translateCurrentUiText("Tìm bằng tên, username, email hoặc số điện thoại để bắt đầu trò chuyện.")}
                  </p>
                </div>
              ) : null}
              {renderedMessages}
              <div ref={messagesEndRef} />
            </div>
            </div>
            {showJumpToLatest ? (
              <button
                aria-label={translateCurrentUiText("Cuộn đến tin nhắn mới nhất")}
                className="absolute bottom-3 right-3 z-20 grid size-9 place-items-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/95 text-[var(--foreground)] shadow-lg backdrop-blur-sm transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] md:bottom-4 md:right-6 md:size-11"
                data-tooltip={translateCurrentUiText("Tin nhắn mới")}
                title={translateCurrentUiText("Tin nhắn mới")}
                onClick={() => {
                  shouldScrollToLatestRef.current = true;
                  messagesScrollRef.current?.scrollTo({
                    top: messagesScrollRef.current.scrollHeight,
                    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
                  });
                }}
                type="button"
              >
                <Icon className="size-[18px] md:size-6" name="down" />
              </button>
            ) : null}
          </div>

          {activeConversation ? (
            <div className="chat-composer-safe-area relative z-30 flex shrink-0 flex-col border-t border-[var(--border-subtle)] bg-[var(--surface-panel)] px-2 pt-1.5 md:px-5 md:pt-3">
            {isIncomingRequest && activeBlockStatus === "none" && !activeConversation.dissolved_at ? (
              <div className="mb-2 flex flex-col gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                <p className="min-w-0 text-xs leading-5 text-[var(--text-secondary)]">
                  <LocalizedText text={"Tin nhắn chờ · Nếu bạn trả lời hoặc chấp nhận, đoạn chat sẽ chuyển sang Đoạn chat và hiển thị trạng thái đã xem."} />
                </p>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <button
                    className="min-h-8 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
                    disabled={isBusyRequestBannerAction}
                    onClick={() => {
                      if (isBusyRequestBannerAction) return;
                      setIsBusyRequestBannerAction(true);
                      void acceptRequestConversation(activeConversation.id)
                        .then((res) => {
                          if (res.error) setConversationError(res.error);
                          else setActiveNavView("chats");
                        })
                        .finally(() => setIsBusyRequestBannerAction(false));
                    }}
                    type="button"
                  >
                    <LocalizedText text={"Chấp nhận"} />
                  </button>
                  {activeFriendRelationship.state === "incoming_pending" && activeFriendRelationship.record ? (
                    <button
                      className="min-h-8 rounded-lg bg-[var(--surface-panel)] px-3 text-xs font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
                      disabled={isBusyRequestBannerAction}
                      onClick={() => {
                        const requestId = activeFriendRelationship.record?.id;
                        if (!requestId || isBusyRequestBannerAction) return;
                        setIsBusyRequestBannerAction(true);
                        void respondFriendRequest(requestId, "accept")
                          .then((res) => {
                            if (res.error) setConversationError(res.error);
                            else setActiveNavView("chats");
                          })
                          .finally(() => setIsBusyRequestBannerAction(false));
                      }}
                      type="button"
                    >
                      <LocalizedText text={"Kết bạn"} />
                    </button>
                  ) : activeFriendRelationship.state === "none" ? (
                    <button
                      className="min-h-8 rounded-lg bg-[var(--surface-panel)] px-3 text-xs font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
                      disabled={isBusyRequestBannerAction}
                      onClick={() => {
                        if (isBusyRequestBannerAction) return;
                        setIsBusyRequestBannerAction(true);
                        void sendFriendRequest(activeConversation.participant.id)
                          .then((res) => { if (res.error) setConversationError(res.error); })
                          .finally(() => setIsBusyRequestBannerAction(false));
                      }}
                      type="button"
                    >
                      <LocalizedText text={"Kết bạn"} />
                    </button>
                  ) : null}
                  <button
                    className="min-h-8 rounded-lg bg-[var(--surface-panel)] px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
                    disabled={isBusyRequestBannerAction}
                    onClick={() => {
                      if (isBusyRequestBannerAction) return;
                      setIsBusyRequestBannerAction(true);
                      void clearConversation(activeConversation.id)
                        .then((res) => {
                          if (res.error) setConversationError(res.error);
                          else setIsThreadOpen(false);
                        })
                        .finally(() => setIsBusyRequestBannerAction(false));
                    }}
                    type="button"
                  >
                    <LocalizedText text={"Xóa"} />
                  </button>
                  <button
                    className="min-h-8 rounded-lg bg-[var(--status-error)]/15 px-3 text-xs font-semibold text-[var(--status-error)] transition-colors hover:bg-[var(--status-error)]/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
                    disabled={isBusyRequestBannerAction}
                    onClick={() => {
                      if (isBusyRequestBannerAction) return;
                      setIsBusyRequestBannerAction(true);
                      void blockUser(activeConversation.participant.id)
                        .then((res) => { if (res.error) setConversationError(res.error); })
                        .finally(() => setIsBusyRequestBannerAction(false));
                    }}
                    type="button"
                  >
                    <LocalizedText text={"Chặn"} />
                  </button>
                </div>
              </div>
            ) : null}
            {selectedForwardMessages.length > 0 ? (
              <div
                aria-label={translateCurrentUiText("Thao tác với tin nhắn đã chọn")}
                className="mb-2 flex min-h-11 shrink-0 items-center gap-3 overflow-x-auto border-b border-[var(--border-subtle)] pb-2"
                role="toolbar"
              >
                <span className="flex shrink-0 items-center gap-2.5 text-sm font-medium text-[var(--text-secondary)]">
                  <span className="grid size-7 place-items-center rounded-md bg-[var(--accent)]/20 text-[var(--accent-strong)] font-semibold">
                    {selectedForwardMessages.length}
                  </span>
                  <LocalizedText text={"Đã chọn"} /></span>
                <span aria-hidden="true" className="h-6 w-px shrink-0 bg-[var(--border-subtle)]" />
                <span className="ml-auto flex shrink-0 items-center gap-1.5">
                  {selectionIsTextOnly ? (
                    <BulkActionButton icon="copy" label={translateCurrentUiText("Sao chép")} onClick={() => void copySelectedMessages()} />
                  ) : null}
                  {selectionIsFolderOnly ? (
                    <BulkActionButton icon="download" label={translateCurrentUiText("Lưu về máy")} onClick={() => void saveSelectedFolders()} />
                  ) : null}
                  <BulkActionButton icon="forward" label={translateCurrentUiText("Chia sẻ")} onClick={startForwardSelectedMessages} />
                  {canRecallSelection ? (
                    <BulkActionButton icon="undo" label={translateCurrentUiText("Thu hồi")} onClick={() => void recallSelectedMessages()} />
                  ) : null}
                  <BulkActionButton danger icon="trash" label={translateCurrentUiText("Xóa")} onClick={() => void deleteSelectedMessages()} />
                  <button
                    className="min-h-9 shrink-0 rounded-lg px-3 text-sm font-medium text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                    onClick={clearSelectedMessages}
                    type="button"
                  >
                    <LocalizedText text={"Hủy"} />
                  </button>
                </span>
                {copyStatus ? <span className="sr-only" role="status">{copyStatus}</span> : null}
              </div>
            ) : null}
            {activeConversation.kind === "group" && activeConversation.dissolved_at ? (
              <div className="flex flex-col items-center justify-between gap-3 py-2 text-center sm:flex-row sm:text-left">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[var(--foreground)]">
                    <LocalizedText text={"Nhóm này đã bị giải tán"} /></p>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    <LocalizedText text={"Bạn không thể nhắn tin vào nhóm này nữa."} /></p>
                </div>
                <button
                  className="flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-[var(--status-error-solid)] px-4 text-sm font-semibold text-[var(--status-error-solid-fg)] transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-55"
                  disabled={isLeavingDissolvedGroup}
                  onClick={() => {
                    setDissolvedLeaveError(null);
                    setIsLeaveDissolvedConfirmOpen(true);
                  }}
                  type="button"
                >
                  <Icon className="size-4" name="logout" />
                  <span><LocalizedText text={"Rời nhóm"} /></span>
                </button>
              </div>
            ) : activeConversation.kind !== "group" && activeBlockStatus !== "none" ? (
              <div className="flex flex-col items-center justify-between gap-3 py-2.5 text-center sm:flex-row sm:text-left">
                <p className="min-w-0 text-sm text-[var(--text-secondary)]">
                  {activeBlockStatus === "blocked_by_me"
                    ? translateCurrentUiText(`Bạn đã chặn ${activeConversationView?.participant.display_name ?? activeConversation.participant.display_name}. Bạn không thể nhắn tin hoặc gọi điện cho người này.`)
                    : translateCurrentUiText("Bạn không thể nhắn tin cho cuộc trò chuyện này.")}
                </p>
                {activeBlockStatus === "blocked_by_me" ? (
                  <button
                    className="min-h-10 shrink-0 rounded-xl bg-[var(--accent-strong)] px-4 text-sm font-semibold text-[var(--accent-foreground)] transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-55"
                    disabled={isUnblockingActivePeer}
                    onClick={() => {
                      if (isUnblockingActivePeer) return;
                      setIsUnblockingActivePeer(true);
                      void unblockUser(activeConversation.participant.id).finally(() => {
                        setIsUnblockingActivePeer(false);
                      });
                    }}
                    type="button"
                  >
                    {isUnblockingActivePeer ? translateCurrentUiText("Đang xử lý…") : "Bỏ chặn"}
                  </button>
                ) : null}
              </div>
            ) : isStrangerMessageLimitReached ? (
              <div className="flex flex-col items-center justify-between gap-2.5 py-2.5 text-center sm:flex-row sm:text-left">
                <p className="min-w-0 text-xs leading-5 text-[var(--text-secondary)] sm:text-sm">
                  <LocalizedText text={"Đã đạt giới hạn 3 tin nhắn. Hãy chờ đối phương trả lời hoặc chấp nhận kết bạn."} />
                </p>
                {activeFriendRelationship.state === "incoming_pending" && activeFriendRelationship.record ? (
                  <button
                    className="min-h-9 shrink-0 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
                    disabled={isBusyFriendHeaderAction}
                    onClick={() => {
                      const requestId = activeFriendRelationship.record?.id;
                      if (!requestId || isBusyFriendHeaderAction) return;
                      setIsBusyFriendHeaderAction(true);
                      void respondFriendRequest(requestId, "accept")
                        .then((res) => { if (res.error) setConversationError(res.error); })
                        .finally(() => setIsBusyFriendHeaderAction(false));
                    }}
                    type="button"
                  >
                    <LocalizedText text={"Chấp nhận kết bạn"} />
                  </button>
                ) : activeFriendRelationship.state === "outgoing_pending" ? (
                  <span className="inline-flex min-h-9 shrink-0 items-center rounded-xl bg-[var(--surface-elevated)] px-3 text-xs font-medium text-[var(--text-secondary)]">
                    <LocalizedText text={"Đã gửi lời mời kết bạn"} />
                  </span>
                ) : (
                  <button
                    className="min-h-9 shrink-0 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
                    disabled={isBusyFriendHeaderAction}
                    onClick={() => {
                      if (isBusyFriendHeaderAction) return;
                      setIsBusyFriendHeaderAction(true);
                      void sendFriendRequest(activeConversation.participant.id)
                        .then((res) => { if (res.error) setConversationError(res.error); })
                        .finally(() => setIsBusyFriendHeaderAction(false));
                    }}
                    type="button"
                  >
                    <LocalizedText text={"Gửi lời mời kết bạn"} />
                  </button>
                )}
              </div>
            ) : (
              <>
            {activeTypers.length > 0 ? (
              <div
                aria-live="polite"
                className="mb-1.5 flex items-center gap-2 px-1 text-xs font-medium text-[var(--accent)]"
                role="status"
              >
                <span aria-hidden="true" className="inline-flex items-center gap-0.5">
                  <span className="size-1.5 animate-bounce rounded-full bg-[var(--accent)] [animation-delay:-0.25s]" />
                  <span className="size-1.5 animate-bounce rounded-full bg-[var(--accent)] [animation-delay:-0.12s]" />
                  <span className="size-1.5 animate-bounce rounded-full bg-[var(--accent)]" />
                </span>
                <span className="truncate">
                  {(() => {
                    const isRecording = activeTypers.some((entry) => entry.kind === "recording");
                    const primaryName =
                      membersById.get(activeTypers[0].userId)?.display_name ??
                      (activeConversationView?.kind === "direct"
                        ? activeConversationView.participant.display_name
                        : undefined);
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
            {isOutgoingRequest ? (
              <p className="mb-1.5 text-center text-[11px] font-medium text-[var(--text-secondary)]">
                {`${translateCurrentUiText("Bạn có thể gửi tối đa 3 tin nhắn khi chưa kết bạn")} (${activeRequestMessageCount}/3)`}
              </p>
            ) : null}
            {replyTarget ? (
              <div className="mb-2 flex shrink-0 items-center gap-3 rounded-lg bg-[var(--surface-elevated)] px-3 py-2">
                <button className="min-w-0 flex-1 text-left" onClick={() => navigateToMessage(replyTarget.id)} type="button">
                  <span className="block text-xs font-medium text-[var(--foreground)]"><LocalizedText text={"Đang trả lời"} /></span>
                  <span className="block truncate text-sm text-[var(--text-secondary)]">
                    <OpenMojiText text={replyTarget.is_view_once ? translateCurrentUiText("Tin nhắn đọc 1 lần") : replyTarget.is_spoiler && !replyTarget.spoiler_revealed ? translateCurrentUiText("Tin nhắn che mờ") : getReplyPreviewText(replyTarget)} />
                  </span>
                </button>
                <button aria-label={translateCurrentUiText("Bỏ trả lời")} className="grid size-8 shrink-0 place-items-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]" onClick={() => setReplyTarget(null)} type="button"><LocalizedText text={"×"} /></button>
              </div>
            ) : null}
            {draftUrls.length > 0 ? (
              <div aria-label={translateCurrentUiText("Đường dẫn tìm thấy trong nội dung tin nhắn")} className="mb-2 flex flex-wrap items-center gap-2">
                {draftUrls.map((url: string) => {
                  const href = url.startsWith("http://") || url.startsWith("https://") ? url : `https://${url}`;
                  return (
                    <a
                      className="group inline-flex max-w-[340px] items-center gap-1.5 rounded-full border border-[var(--accent)]/30 bg-[var(--accent)]/10 px-3 py-1 text-xs text-[var(--foreground)] transition-colors hover:border-[var(--accent)]/60 hover:bg-[var(--accent)]/20"
                      href={href}
                      key={url}
                      rel="noopener noreferrer"
                      target="_blank"
                      title={`Trỏ tới đường dẫn: ${url}`}
                    >
                      <Icon className="size-3.5 shrink-0 text-[var(--accent)] transition-transform group-hover:scale-110" name="link" />
                      <span className="truncate">{url}</span>
                      <span className="shrink-0 text-[10px] text-[var(--text-secondary)]">↗</span>
                    </a>
                  );
                })}
              </div>
            ) : null}
            <ChatComposer
              activeVoicePreview={voiceRecorder.activeVoicePreview}
              bottomSlot={
                <>
                  {selectedAttachments.length > 0 ? (
                    <div aria-label={translateCurrentUiText("Tệp chờ gửi")} className="mt-2 max-h-56 shrink-0 space-y-2 overflow-y-auto" role="list">
                      {selectedFolders.map(([folderName, folderFiles]) => (
                        <section
                          aria-label={`Thư mục ${folderName} đã chọn`}
                          className="overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)]"
                          key={`selected-folder:${folderName}`}
                        >
                          <header className="flex items-center gap-2 px-3 py-2">
                            <span className="attachment-folder-badge grid size-7 shrink-0 place-items-center rounded-md">
                              <Icon className="size-4" name="folder" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-semibold text-[var(--foreground)]">{folderName}</span>
                              <span className="block text-[10px] text-[var(--text-secondary)]">
                                {folderFiles.length} tệp · {formatFileSize(folderFiles.reduce((total, item) => total + item.file_size, 0))}
                              </span>
                            </span>
                            <button
                              aria-label={`Bỏ thư mục ${folderName}`}
                              className="min-h-8 rounded-md px-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                              onClick={() => removeSelectedFolder(folderName)}
                              type="button"
                            >
                              Hủy
                            </button>
                          </header>
                          <div className="max-h-36 space-y-1 overflow-y-auto border-t border-[var(--border-subtle)] px-3 py-2">
                            {folderFiles.map((attachment) => (
                              <div className="flex min-w-0 items-center gap-2 text-[10px]" key={attachment.id}>
                                <AttachmentFileBadge
                                  className="size-6 rounded text-[8px]"
                                  fileName={attachment.file_name}
                                  mimeType={attachment.mime_type}
                                />
                                <span className="min-w-0 flex-1 truncate text-[var(--foreground)]" title={attachment.relative_path ?? attachment.file_name}>
                                  {attachment.relative_path ?? attachment.file_name}
                                </span>
                                <span
                                  className={`shrink-0 ${attachment.local_send_state === "failed" ? "text-[var(--status-error)]" : "text-[var(--text-secondary)]"}`}
                                  title={attachment.local_error}
                                >
                                  {getSelectedAttachmentStatus(attachment)}
                                </span>
                                {attachment.local_send_state === "failed" ? (
                                  <button
                                    aria-label={`Thử lại tải ${attachment.relative_path ?? attachment.file_name}`}
                                    className="shrink-0 rounded bg-[var(--surface-hover)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--foreground)] hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                                    onClick={() => retryStagedAttachment(attachment.id)}
                                    type="button"
                                  >
                                    Thử lại
                                  </button>
                                ) : null}
                                <button
                                  aria-label={`Bỏ ${attachment.relative_path ?? attachment.file_name}`}
                                  className="grid size-7 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                                  onClick={() => removeSelectedFile(attachment.id)}
                                  type="button"
                                >
                                  <LocalizedText text={"×"} /></button>
                              </div>
                            ))}
                          </div>
                        </section>
                      ))}
                      {selectedStandaloneFiles.some((attachment) => attachment.file_kind === "image") ? (
                        <section
                          aria-label={translateCurrentUiText("Ảnh đã chọn")}
                          className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2.5"
                          role="listitem"
                        >
                          <header className="mb-2 flex items-center gap-2 px-0.5">
                            <Icon className="size-4 text-[var(--text-secondary)]" name="image" />
                            <span className="min-w-0 flex-1 text-xs font-medium text-[var(--foreground)]">
                              {selectedStandaloneFiles.filter((attachment) => attachment.file_kind === "image").length} <LocalizedText text={"ảnh đã chọn"} /></span>
                          </header>
                          <div className="grid max-h-56 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4">
                            {selectedStandaloneFiles.filter((attachment) => attachment.file_kind === "image").map((attachment) => (
                              <SelectedImageAttachment
                                attachment={attachment}
                                key={attachment.id}
                                onRemove={() => removeSelectedFile(attachment.id)}
                                onRetry={() => retryStagedAttachment(attachment.id)}
                              />
                            ))}
                          </div>
                        </section>
                      ) : null}
                      {selectedStandaloneFiles.some((attachment) => (
                        isVideoAttachment(attachment) && attachment.local_file !== voiceRecorder.activeVoicePreview?.file
                      )) ? (
                        <div className="flex flex-wrap gap-2">
                          {selectedStandaloneFiles
                            .filter((attachment) => isVideoAttachment(attachment) && attachment.local_file !== voiceRecorder.activeVoicePreview?.file)
                            .map((attachment) => (
                              <SelectedVideoAttachment
                                attachment={attachment}
                                key={attachment.id}
                                onOpenPreview={setLightboxAttachment}
                                onRemove={() => removeSelectedFile(attachment.id)}
                                onRetry={() => retryStagedAttachment(attachment.id)}
                                statusLabel={getSelectedAttachmentStatus(attachment)}
                              />
                            ))}
                        </div>
                      ) : null}
                      {selectedStandaloneFiles.filter((attachment) => (
                        attachment.file_kind !== "image" &&
                        !isVideoAttachment(attachment) &&
                        attachment.local_file !== voiceRecorder.activeVoicePreview?.file
                      )).map((attachment) => (
                        <div
                          className="flex min-w-0 max-w-full items-center gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-2"
                          key={attachment.id}
                          role="listitem"
                        >
                          <AttachmentFileBadge
                            className="size-9 rounded-md text-[10px]"
                            fileName={attachment.file_name}
                            mimeType={attachment.mime_type}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block max-w-48 truncate text-xs text-[var(--foreground)]">
                              {attachment.file_name}
                            </span>
                            <span
                              className={`block text-[10px] ${attachment.local_send_state === "failed" ? "text-[var(--status-error)]" : "text-[var(--text-secondary)]"}`}
                              title={attachment.local_error}
                            >
                              {getSelectedAttachmentStatus(attachment)}
                            </span>
                            {attachment.local_send_state === "uploading" &&
                            typeof attachment.local_upload_progress === "number" &&
                            attachment.local_upload_progress > 0 ? (
                              <span aria-hidden="true" className="mt-1 block h-1 w-32 overflow-hidden rounded-full bg-[var(--surface-input)]">
                                <span
                                  className="block h-full rounded-full bg-[var(--accent)] transition-[width]"
                                  style={{ width: `${attachment.local_upload_progress}%` }}
                                />
                              </span>
                            ) : null}
                          </span>
                          {attachment.local_send_state === "failed" ? (
                            <button
                              aria-label={`Thử lại tải ${attachment.file_name}`}
                              className="shrink-0 rounded-md bg-[var(--surface-hover)] px-2 py-1 text-[11px] font-medium text-[var(--foreground)] hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                              onClick={() => retryStagedAttachment(attachment.id)}
                              type="button"
                            >
                              Thử lại
                            </button>
                          ) : null}
                          <button
                            aria-label={`Bỏ ${attachment.file_name}`}
                            className="grid size-8 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                            onClick={() => removeSelectedFile(attachment.id)}
                            type="button"
                          >
                            <LocalizedText text={"×"} /></button>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  <p
                    aria-live="polite"
                    className={
                      pendingSendCount > 0 || copyStatus
                        ? "pt-1 text-center text-xs text-[var(--text-secondary)]"
                        : "sr-only"
                    }
                  >
                    {[
                      copyStatus,
                      pendingSendCount > 0 ? translateCurrentUiText(`Đang gửi ${pendingSendCount} tin nhắn…`) : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </>
              }
              className="bg-transparent"
              composerInputRef={messageInputRef}
              conversationId={activeId}
              currentUserId={currentUserId}
              disabled={!activeConversation}
              draft={draft}
              errorText={attachmentNotice}
              hasAttachments={selectedAttachments.length > 0}
              hasSendableContent={draft.trim().length > 0 || selectedAttachments.length > 0}
              innerClassName="!px-0 !pb-2 !pt-0"
              isRecordingVoice={voiceRecorder.isRecordingVoice}
              isStartingVoiceRecording={voiceRecorder.isStartingVoiceRecording}
              mentionMembers={
                activeConversationView?.kind === "group"
                  ? activeConversationView.members ?? []
                  : []
              }
              onDiscardCurrentRecording={voiceRecorder.discardCurrentRecording}
              onDiscardVoicePreview={voiceRecorder.discardVoicePreview}
              onDraftChange={setDraft}
              onOpenPollCreator={
                activeConversationView?.kind === "group" && !activeConversationView.dissolved_at
                  ? () => setIsPollCreatorOpen(true)
                  : undefined
              }
              isPrivacyBlurActive={isPrivacyBlurActive}
              onTogglePrivacyBlur={() => setIsPrivacyBlurActive((prev) => !prev)}
              onTypingActivity={notifyTypingActivity}
              onScheduleMessage={
                activeId
                  ? (params) => scheduleMessageForConversation(activeId, params)
                  : undefined
              }
              onSelectFiles={(files, isFolder) => queueSelectedFiles(files, Boolean(isFolder))}
              onSendCurrentRecording={voiceRecorder.sendCurrentRecording}
              onSendVoicePreview={() => void voiceRecorder.sendVoicePreview()}
              onSubmit={handleSend}
              onToggleVoiceRecording={() => void voiceRecorder.toggleVoiceRecording()}
              onUpdateVoicePreview={voiceRecorder.updateVoicePreview}
              sendOnEnter={appSettings.sendOnEnter}
              setVoiceError={voiceRecorder.setVoiceError}
              voiceError={voiceRecorder.voiceError}
              voicePreviewAudioRef={voiceRecorder.voicePreviewAudioRef}
              voiceRecordingSeconds={voiceRecorder.voiceRecordingSeconds}
              voiceStream={voiceRecorder.voiceStream}
            />
              </>
            )}
          </div>
          ) : null}
          {isDraggingOver && activeConversation && !activeConversation.dissolved_at ? (
            <div
              aria-label={translateCurrentUiText("Khu vực thả tệp")}
              className="absolute inset-0 z-50 flex flex-col gap-3 p-3 sm:gap-4 sm:p-5 bg-[var(--overlay-backdrop)] backdrop-blur-md select-none"
              onDragOver={(event) => {
                event.preventDefault();
                event.dataTransfer.dropEffect = "copy";
              }}
              onDrop={(event) => {
                event.preventDefault();
                dragCounterRef.current = 0;
                setIsDraggingOver(false);
                setDragTargetZone(null);
              }}
            >
              {/* NỬA TRÊN (70%): GỬI TỆP ĐÍNH KÈM */}
              <div
                aria-label={translateCurrentUiText("Gửi tệp đính kèm")}
                className={`relative flex flex-[7] cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed transition-all duration-200 ease-out select-none ${
                  dragTargetZone === "direct"
                    ? "-translate-y-1 border-[var(--accent)] bg-[var(--surface-panel)] text-[var(--foreground)] shadow-lg"
                    : "border-[var(--border-strong)] bg-[var(--surface-panel)]/90 text-[var(--foreground)]"
                }`}
                onDragEnter={(event) => {
                  event.preventDefault();
                  setDragTargetZone("direct");
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "copy";
                  if (dragTargetZone !== "direct") setDragTargetZone("direct");
                }}
                onDrop={async (event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  dragCounterRef.current = 0;
                  setIsDraggingOver(false);
                  setDragTargetZone(null);
                  const items = await extractFilesFromDataTransfer(event.dataTransfer);
                  if (items.length > 0) {
                    sendFilesDirectly(items);
                  }
                }}
              >
                <div className="pointer-events-none flex items-center gap-3.5">
                  <span
                    className={`grid size-12 place-items-center rounded-xl transition-all duration-200 sm:size-14 ${
                      dragTargetZone === "direct"
                        ? "bg-[var(--accent)] text-[var(--accent-foreground)] shadow-md"
                        : "bg-[var(--surface-elevated)] text-[var(--text-secondary)]"
                    }`}
                  >
                    <Icon className="size-6 sm:size-7" name="send" />
                  </span>
                  <span className="text-lg font-bold text-[var(--foreground)] sm:text-xl">
                    <LocalizedText text={"Gửi tệp đính kèm"} /></span>
                </div>
              </div>

              {/* NỬA DƯỚI (30%): GỬI KÈM TIN NHẮN */}
              <div
                aria-label={translateCurrentUiText("Gửi kèm tin nhắn")}
                className={`relative flex flex-[3] cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed transition-all duration-200 ease-out select-none ${
                  dragTargetZone === "composer"
                    ? "-translate-y-1 border-[var(--status-success-solid)] bg-[var(--surface-panel)] text-[var(--foreground)] shadow-lg"
                    : "border-[var(--border-strong)] bg-[var(--surface-panel)]/90 text-[var(--foreground)]"
                }`}
                onDragEnter={(event) => {
                  event.preventDefault();
                  setDragTargetZone("composer");
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "copy";
                  if (dragTargetZone !== "composer") setDragTargetZone("composer");
                }}
                onDrop={async (event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  dragCounterRef.current = 0;
                  setIsDraggingOver(false);
                  setDragTargetZone(null);
                  const items = await extractFilesFromDataTransfer(event.dataTransfer);
                  if (items.length > 0) {
                    queueSelectedFiles(items);
                    messageInputRef.current?.focus();
                  }
                }}
              >
                <div className="pointer-events-none flex items-center gap-3.5">
                  <span
                    className={`grid size-12 place-items-center rounded-xl transition-all duration-200 sm:size-14 ${
                      dragTargetZone === "composer"
                        ? "bg-[var(--status-success-solid)] text-[var(--status-success-solid-fg)] shadow-md"
                        : "bg-[var(--surface-elevated)] text-[var(--text-secondary)]"
                    }`}
                  >
                    <Icon className="size-6 sm:size-7" name="paperclip-bold" />
                  </span>
                  <span className="text-lg font-bold text-[var(--foreground)] sm:text-xl">
                    <LocalizedText text={"Gửi kèm tin nhắn"} /></span>
                </div>
              </div>
            </div>
          ) : null}
                </section>
              </div>
              {layoutCount >= 2 ? (
                <>
                  <div
                    aria-label={translateCurrentUiText("Điều chỉnh độ rộng khung chia")}
                    aria-orientation="vertical"
                    className="hidden w-2 shrink-0 cursor-col-resize items-center justify-center md:flex group"
                    onPointerDown={(event) => handleSplitDividerPointerDown(0, event)}
                    role="separator"
                    tabIndex={0}
                  >
                    <span className="h-12 w-1 rounded-full bg-[var(--border-subtle)] transition-colors group-hover:bg-[var(--accent)]" />
                  </div>
                  <div
                    ref={pane1Ref}
                    data-split-drop-slot="1"
                    className={`hidden min-h-0 min-w-[205px] flex-1 flex-col overflow-hidden transition-all duration-200 md:flex ${
                      conversationDrag?.target?.kind === "replace-slot" && conversationDrag.target.slot === 1
                        ? "rounded-2xl ring-2 ring-[var(--accent)]/60"
                        : ""
                    }`}
                    onPointerDown={() => setFocusedSlotIndex(1)}
                    style={{ flex: `${splitRatios[1]} 1 0%` }}
                  >
                    {resolvedSplitSlot1Conv && currentUserId ? (
                      <SplitChatPane
                        allConversations={conversations}
                        blockedUsers={blockedUsers}
                        conversation={resolvedSplitSlot1Conv}
                        currentProfile={currentProfile}
                        currentUserId={currentUserId}
                        friendships={friendships}
                        isDropHighlight={
                          dropTargetSlot === 1 ||
                          (conversationDrag?.target?.kind === "replace-slot" &&
                            conversationDrag.target.slot === 1)
                        }
                        isFocused={focusedSlotIndex === 1}
                        keywordEffectsConfig={keywordEffectsByConversation[resolvedSplitSlot1Conv.id] ?? null}
                        language={appSettings.language}
                        mode="split"
                        onAcceptRequest={acceptRequestConversation}
                        onBlockUser={blockUser}
                        onCancelSchedule={cancelScheduledMessage}
                        onChangeConversation={(convId) =>
                          setSplitSlots((current) => [convId, current[1]])
                        }
                        onClose={() => {
                          setSplitSlots((current) => [current[1], null]);
                          setLayoutCount((prev) => (prev === 3 ? 2 : 1));
                          setFocusedSlotIndex(0);
                        }}
                        onFocusInMain={() => {
                          openConversation(resolvedSplitSlot1Conv.id);
                          setFocusedSlotIndex(0);
                        }}
                        onFocusPane={() => setFocusedSlotIndex(1)}
                        onOpenAttachment={setLightboxAttachment}
                        onOpenPeerProfile={setPeerProfileTarget}
                        onPaneDragLeave={() => setDropTargetSlot((prev) => (prev === 1 ? null : prev))}
                        onPaneDragOver={(event) => {
                          if (
                            event.dataTransfer?.types?.includes("application/x-haloo-conversation") ||
                            event.dataTransfer?.types?.includes("application/x-haloo-pane-slot")
                          ) {
                            event.preventDefault();
                            setDropTargetSlot(1);
                          }
                        }}
                        onPaneDragStart={(event) => {
                          event.dataTransfer.setData("application/x-haloo-pane-slot", "1");
                          event.dataTransfer.setData("application/x-haloo-conversation", resolvedSplitSlot1Conv.id);
                          event.dataTransfer.effectAllowed = "move";
                        }}
                        onPaneDrop={(event) => handlePaneDrop(1, event)}
                        onRespondFriendRequest={respondFriendRequest}
                        onScheduleMessage={scheduleMessageForConversation}
                        onSendFriendRequest={sendFriendRequest}
                        onSendScheduleNow={sendScheduledMessageNow}
                        onUnblockUser={unblockUser}
                        onUpdateSchedule={updateScheduledMessage}
                        paneKey={`split-1-${resolvedSplitSlot1Conv.id}`}
                        presenceByUserId={presenceByUserId}
                        presenceSynced={presenceSynced}
                        scheduledMessages={scheduledMessages.filter((item) => item.conversation_id === resolvedSplitSlot1Conv.id)}
                        sendOnEnter={appSettings.sendOnEnter}
                        showReadReceipts={appSettings.showReadReceipts}
                      />
                    ) : (
                      <EmptySplitSlotPane
                        allConversations={conversations}
                        isDropHighlight={dropTargetSlot === 1}
                        onClosePane={() => {
                          setSplitSlots((current) => [current[1], null]);
                          setLayoutCount((prev) => (prev === 3 ? 2 : 1));
                          setFocusedSlotIndex(0);
                        }}
                        onDragLeave={() => setDropTargetSlot((prev) => (prev === 1 ? null : prev))}
                        onDragOver={(event) => {
                          if (
                            event.dataTransfer?.types?.includes("application/x-haloo-conversation") ||
                            event.dataTransfer?.types?.includes("application/x-haloo-pane-slot")
                          ) {
                            event.preventDefault();
                            setDropTargetSlot(1);
                          }
                        }}
                        onDrop={(event) => handlePaneDrop(1, event)}
                        onSelectConversation={(convId) =>
                          setSplitSlots((current) => [convId, current[1]])
                        }
                        slotIndex={1}
                      />
                    )}
                  </div>
                </>
              ) : null}
              {layoutCount === 3 ? (
                <>
                  <div
                    aria-label={translateCurrentUiText("Điều chỉnh độ rộng khung chia")}
                    aria-orientation="vertical"
                    className="hidden w-2 shrink-0 cursor-col-resize items-center justify-center md:flex group"
                    onPointerDown={(event) => handleSplitDividerPointerDown(1, event)}
                    role="separator"
                    tabIndex={0}
                  >
                    <span className="h-12 w-1 rounded-full bg-[var(--border-subtle)] transition-colors group-hover:bg-[var(--accent)]" />
                  </div>
                  <div
                    ref={pane2Ref}
                    data-split-drop-slot="2"
                    className={`hidden min-h-0 min-w-[205px] flex-1 flex-col overflow-hidden transition-all duration-200 md:flex ${
                      conversationDrag?.target?.kind === "replace-slot" && conversationDrag.target.slot === 2
                        ? "rounded-2xl ring-2 ring-[var(--accent)]/60"
                        : ""
                    }`}
                    onPointerDown={() => setFocusedSlotIndex(2)}
                    style={{ flex: `${splitRatios[2]} 1 0%` }}
                  >
                    {resolvedSplitSlot2Conv && currentUserId ? (
                      <SplitChatPane
                        allConversations={conversations}
                        blockedUsers={blockedUsers}
                        conversation={resolvedSplitSlot2Conv}
                        currentProfile={currentProfile}
                        currentUserId={currentUserId}
                        friendships={friendships}
                        isDropHighlight={
                          dropTargetSlot === 2 ||
                          (conversationDrag?.target?.kind === "replace-slot" &&
                            conversationDrag.target.slot === 2)
                        }
                        isFocused={focusedSlotIndex === 2}
                        keywordEffectsConfig={keywordEffectsByConversation[resolvedSplitSlot2Conv.id] ?? null}
                        language={appSettings.language}
                        mode="split"
                        onAcceptRequest={acceptRequestConversation}
                        onBlockUser={blockUser}
                        onCancelSchedule={cancelScheduledMessage}
                        onChangeConversation={(convId) =>
                          setSplitSlots((current) => [current[0], convId])
                        }
                        onClose={() => {
                          setSplitSlots((current) => [current[0], null]);
                          setLayoutCount(2);
                          setFocusedSlotIndex(1);
                        }}
                        onFocusInMain={() => {
                          openConversation(resolvedSplitSlot2Conv.id);
                          setFocusedSlotIndex(0);
                        }}
                        onFocusPane={() => setFocusedSlotIndex(2)}
                        onOpenAttachment={setLightboxAttachment}
                        onOpenPeerProfile={setPeerProfileTarget}
                        onPaneDragLeave={() => setDropTargetSlot((prev) => (prev === 2 ? null : prev))}
                        onPaneDragOver={(event) => {
                          if (
                            event.dataTransfer?.types?.includes("application/x-haloo-conversation") ||
                            event.dataTransfer?.types?.includes("application/x-haloo-pane-slot")
                          ) {
                            event.preventDefault();
                            setDropTargetSlot(2);
                          }
                        }}
                        onPaneDragStart={(event) => {
                          event.dataTransfer.setData("application/x-haloo-pane-slot", "2");
                          event.dataTransfer.setData("application/x-haloo-conversation", resolvedSplitSlot2Conv.id);
                          event.dataTransfer.effectAllowed = "move";
                        }}
                        onPaneDrop={(event) => handlePaneDrop(2, event)}
                        onRespondFriendRequest={respondFriendRequest}
                        onScheduleMessage={scheduleMessageForConversation}
                        onSendFriendRequest={sendFriendRequest}
                        onSendScheduleNow={sendScheduledMessageNow}
                        onUnblockUser={unblockUser}
                        onUpdateSchedule={updateScheduledMessage}
                        paneKey={`split-2-${resolvedSplitSlot2Conv.id}`}
                        presenceByUserId={presenceByUserId}
                        presenceSynced={presenceSynced}
                        scheduledMessages={scheduledMessages.filter((item) => item.conversation_id === resolvedSplitSlot2Conv.id)}
                        sendOnEnter={appSettings.sendOnEnter}
                        showReadReceipts={appSettings.showReadReceipts}
                      />
                    ) : (
                      <EmptySplitSlotPane
                        allConversations={conversations}
                        isDropHighlight={dropTargetSlot === 2}
                        onClosePane={() => {
                          setSplitSlots((current) => [current[0], null]);
                          setLayoutCount(2);
                          setFocusedSlotIndex(1);
                        }}
                        onDragLeave={() => setDropTargetSlot((prev) => (prev === 2 ? null : prev))}
                        onDragOver={(event) => {
                          if (
                            event.dataTransfer?.types?.includes("application/x-haloo-conversation") ||
                            event.dataTransfer?.types?.includes("application/x-haloo-pane-slot")
                          ) {
                            event.preventDefault();
                            setDropTargetSlot(2);
                          }
                        }}
                        onDrop={(event) => handlePaneDrop(2, event)}
                        onSelectConversation={(convId) =>
                          setSplitSlots((current) => [current[0], convId])
                        }
                        slotIndex={2}
                      />
                    )}
                  </div>
                </>
              ) : null}
              {conversationDrag ? (
                <div className="pointer-events-none absolute inset-2 z-[70] hidden md:flex flex-col gap-2">
                  {layoutCount === 1 && !activeId ? (
                    <div
                      className={`flex flex-1 flex-col items-center justify-center rounded-2xl border-2 border-dashed transition-all duration-200 backdrop-blur-[2px] ${
                        conversationDrag.target?.kind === "replace-slot"
                          ? "scale-[1.005] border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--foreground)] shadow-xl"
                          : "border-[var(--border-strong)] bg-[var(--surface-panel)]/55 text-[var(--text-secondary)]"
                      }`}
                    >
                      <Icon className="mb-2 size-7 text-[var(--accent)]" name="chat" />
                      <span className="text-sm font-semibold">
                        <LocalizedText text="Mở đoạn chat" />
                      </span>
                    </div>
                  ) : layoutCount === 1 ? (
                    <div className="relative grid flex-1 grid-cols-2 gap-3">
                      <div
                        className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed transition-all duration-200 ease-out backdrop-blur-[2px] ${
                          conversationDrag.target?.kind === "split-side" &&
                          conversationDrag.target.side === "left"
                            ? "scale-[1.01] border-[var(--accent)] bg-[var(--accent)]/14 text-[var(--foreground)] shadow-xl ring-2 ring-[var(--accent)]/30"
                            : "border-[var(--border-strong)]/80 bg-[var(--surface-panel)]/55 text-[var(--text-secondary)]"
                        }`}
                      >
                        <Icon className="mb-2 size-6 text-[var(--accent)]" name="columns-2" />
                        <span className="text-sm font-semibold">
                          <LocalizedText text="Chia bên trái" />
                        </span>
                      </div>
                      <div
                        className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed transition-all duration-200 ease-out backdrop-blur-[2px] ${
                          conversationDrag.target?.kind === "split-side" &&
                          conversationDrag.target.side === "right"
                            ? "scale-[1.01] border-[var(--accent)] bg-[var(--accent)]/14 text-[var(--foreground)] shadow-xl ring-2 ring-[var(--accent)]/30"
                            : "border-[var(--border-strong)]/80 bg-[var(--surface-panel)]/55 text-[var(--text-secondary)]"
                        }`}
                      >
                        <Icon className="mb-2 size-6 text-[var(--accent)]" name="columns-2" />
                        <span className="text-sm font-semibold">
                          <LocalizedText text="Chia bên phải" />
                        </span>
                      </div>
                      <div
                        className={`pointer-events-auto absolute left-1/2 top-3 -translate-x-1/2 rounded-full border px-3.5 py-1.5 text-xs font-semibold shadow-lg backdrop-blur-md transition-all duration-150 ${
                          conversationDrag.target?.kind === "replace-slot"
                            ? "scale-105 border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-foreground)]"
                            : "border-[var(--border-subtle)] bg-[var(--surface-panel)]/95 text-[var(--text-secondary)]"
                        }`}
                        data-split-replace-slot="0"
                      >
                        <LocalizedText text="Thay thế khung hiện tại" />
                      </div>
                    </div>
                  ) : layoutCount === 2 ? (
                    <div className="relative grid flex-1 grid-cols-3 gap-2.5">
                      {(
                        [
                          { side: "left" as const, label: "Thêm bên trái (3 ô)" },
                          { side: "middle" as const, label: "Chèn vào giữa (3 ô)" },
                          { side: "right" as const, label: "Thêm bên phải (3 ô)" },
                        ]
                      ).map((zone) => {
                        const isActive =
                          conversationDrag.target?.kind === "split-side" &&
                          conversationDrag.target.side === zone.side;
                        return (
                          <div
                            className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-2 text-center transition-all duration-200 ease-out backdrop-blur-[2px] ${
                              isActive
                                ? "scale-[1.015] border-[var(--accent)] bg-[var(--accent)]/16 text-[var(--foreground)] shadow-xl ring-2 ring-[var(--accent)]/35"
                                : "border-[var(--border-strong)]/75 bg-[var(--surface-panel)]/50 text-[var(--text-secondary)]"
                            }`}
                            key={zone.side}
                          >
                            <Icon className="mb-1.5 size-6 text-[var(--accent)]" name="columns-3" />
                            <span className="text-xs font-semibold sm:text-sm">
                              <LocalizedText text={zone.label} />
                            </span>
                          </div>
                        );
                      })}
                      <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center gap-3">
                        <div
                          className={`pointer-events-auto rounded-full border px-3 py-1 text-xs font-semibold shadow-md backdrop-blur-md transition-all duration-150 ${
                            conversationDrag.target?.kind === "replace-slot" &&
                            conversationDrag.target.slot === 0
                              ? "scale-105 border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-foreground)]"
                              : "border-[var(--border-subtle)] bg-[var(--surface-panel)]/95 text-[var(--text-secondary)]"
                          }`}
                          data-split-replace-slot="0"
                        >
                          <LocalizedText text="Thay thế Ô 1" />
                        </div>
                        <div
                          className={`pointer-events-auto rounded-full border px-3 py-1 text-xs font-semibold shadow-md backdrop-blur-md transition-all duration-150 ${
                            conversationDrag.target?.kind === "replace-slot" &&
                            conversationDrag.target.slot === 1
                              ? "scale-105 border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-foreground)]"
                              : "border-[var(--border-subtle)] bg-[var(--surface-panel)]/95 text-[var(--text-secondary)]"
                          }`}
                          data-split-replace-slot="1"
                        >
                          <LocalizedText text="Thay thế Ô 2" />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="grid flex-1 grid-cols-3 gap-2.5">
                      {(
                        [
                          { slot: 0 as const, label: "Thay thế Ô 1" },
                          { slot: 1 as const, label: "Thay thế Ô 2" },
                          { slot: 2 as const, label: "Thay thế Ô 3" },
                        ]
                      ).map((zone) => {
                        const isActive =
                          conversationDrag.target?.kind === "replace-slot" &&
                          conversationDrag.target.slot === zone.slot;
                        return (
                          <div
                            className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-2 text-center transition-all duration-200 ease-out backdrop-blur-[2px] ${
                              isActive
                                ? "scale-[1.015] border-[var(--accent)] bg-[var(--accent)]/16 text-[var(--foreground)] shadow-xl ring-2 ring-[var(--accent)]/35"
                                : "border-[var(--border-strong)]/75 bg-[var(--surface-panel)]/50 text-[var(--text-secondary)]"
                            }`}
                            key={zone.slot}
                          >
                            <Icon className="mb-1.5 size-6 text-[var(--accent)]" name="columns-3" />
                            <span className="text-xs font-semibold sm:text-sm">
                              <LocalizedText text={zone.label} />
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : null}
            </div>
            {!isDesktopFeatureIsolated && isConversationDetailsOpen && activeConversationView && currentUserId ? (
          <ConversationDetailsPanel
            key={activeConversationView.id}
            conversation={activeConversationView}
            currentUserId={currentUserId}
            currentUserProfile={currentProfile}
            presenceByUserId={presenceByUserId}
            presenceSynced={presenceSynced}
            messages={messages}
            pinnedMessages={visiblePins}
            hasOlderMessages={hasOlderMessages}
            isLoadingOlderMessages={isLoadingOlderMessages}
            olderMessagesError={olderMessagesError}
            onLoadOlderMessages={loadOlderMessages}
            blockStatus={activeBlockStatus}
            onClose={() => setIsConversationDetailsOpen(false)}
            onConversationChange={handleConversationChange}
            onSetMute={setConversationMute}
            onClearConversation={async (conversationId) => {
              const result = await clearConversation(conversationId);
              if (!result.error) setIsConversationDetailsOpen(false);
              return result;
            }}
            onBlockUser={blockUser}
            onUnblockUser={unblockUser}
            onDeleteGroup={async (conversationId) => {
              const result = await deleteGroup(conversationId);
              if (!result.error) setIsConversationDetailsOpen(false);
              return result;
            }}
            onLeaveGroup={async (conversationId) => {
              const result = await leaveGroup(conversationId);
              if (!result.error) setIsConversationDetailsOpen(false);
              return result;
            }}
            onNavigateToMessage={(messageId) => {
              void navigateToMessage(messageId);
            }}
            friendRelationship={activeConversationView.kind === "direct" ? activeFriendRelationship : null}
            friendships={friendships}
            recentContacts={recentContactCandidates}
            onMembersAdded={handleGroupMembersAdded}
            requestedPanelView={detailsRequestedView}
            pendingJoinRequests={activeGroupJoinRequests}
            onToggleMemberApproval={toggleGroupMemberApproval}
            onReviewJoinRequest={reviewPendingGroupJoinRequest}
            onJoinRequestsCreated={(convId) => {
              setGroupToast(translateCurrentUiText("Đã gửi yêu cầu duyệt thành viên tới quản trị viên"));
              void refreshActiveGroupJoinRequests(convId);
            }}
            onSetDisappearingTimer={setConversationDisappearing}
            onSendFriendRequest={sendFriendRequest}
            onRespondFriendRequest={respondFriendRequest}
            onCancelFriendRequest={cancelFriendRequest}
            onUnfriendUser={unfriendUser}
            onSetArchived={async (conversationId, archived) => {
              const result = await setConversationArchive(conversationId, archived);
              if (!result.error && archived) {
                setActiveNavView("archived");
              } else if (!result.error && !archived) {
                setActiveNavView("chats");
              }
              return result;
            }}
            onUnpinMessage={(messageId) => {
              void stableUiActions.togglePin({
                id: messageId,
                conversation_id: activeConversationView.id,
                local_send_state: undefined,
                recalled_at: null,
              });
            }}
            onOpenAttachment={setLightboxAttachment}
            onOpenPeerProfile={setPeerProfileTarget}
            keywordEffectsConfig={keywordEffectsByConversation[activeConversationView.id] ?? null}
            onKeywordEffectsUpdated={updateConversationKeywordEffects}
            onPreferencesChange={handlePreferencesChange}
          />
            ) : null}
          </div>
        </div>
      </div>
      {conversationDrag ? (
        <div
          className="pointer-events-none fixed left-0 top-0 z-[80] hidden max-w-[240px] items-center gap-2.5 rounded-2xl border border-[var(--accent)]/65 bg-[var(--surface-panel)]/95 px-3 py-2 shadow-2xl backdrop-blur-md transition-[border-color] duration-150 md:flex"
          style={{
            transform: `translate3d(${Math.round(conversationDrag.clientX + 14)}px, ${Math.round(conversationDrag.clientY + 14)}px, 0)`,
          }}
        >
          <ConversationAvatar
            className="size-8 shrink-0 text-[11px]"
            isGroup={conversationDrag.conversation.kind === "group"}
            memberCount={conversationDrag.conversation.memberCount}
            members={conversationDrag.conversation.members}
            profile={{
              ...conversationDrag.conversation.participant,
              display_name: conversationDrag.displayName,
              avatar_url: conversationDrag.avatarUrl,
            }}
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-semibold text-[var(--foreground)]">
              {conversationDrag.displayName}
            </span>
            <span className="block truncate text-[10px] font-medium text-[var(--accent)]">
              <LocalizedText
                text={
                  !conversationDrag.target
                    ? "Thả để mở phân trang"
                    : conversationDrag.target.kind === "replace-slot"
                      ? conversationDrag.target.slot === 0 && layoutCount === 1
                        ? activeId
                          ? "Thay thế khung hiện tại"
                          : "Mở đoạn chat"
                        : conversationDrag.target.slot === 0
                          ? "Thay thế Ô 1"
                          : conversationDrag.target.slot === 1
                            ? "Thay thế Ô 2"
                            : "Thay thế Ô 3"
                      : layoutCount === 1
                        ? conversationDrag.target.side === "left"
                          ? "Chia bên trái"
                          : "Chia bên phải"
                        : conversationDrag.target.side === "left"
                          ? "Thêm bên trái (3 ô)"
                          : conversationDrag.target.side === "middle"
                            ? "Chèn vào giữa (3 ô)"
                            : "Thêm bên phải (3 ô)"
                }
              />
            </span>
          </span>
        </div>
      ) : null}
      {lightboxAttachment ? (() => {
        const isStagedPreview = selectedAttachments.some((item) => item.id === lightboxAttachment.id);
        return (
          <AttachmentLightbox
            attachment={lightboxAttachment}
            attachments={isStagedPreview ? [lightboxAttachment] : mediaGallery}
            canRecall={
              isStagedPreview
                ? undefined
                : (targetAttachment) => {
                    if (targetAttachment.recalled_at) return false;
                    if (targetAttachment.sender_id === currentUserId) return true;
                    const ownerMessage = findAttachmentMessage(targetAttachment);
                    return Boolean(ownerMessage && ownerMessage.sender_id === currentUserId);
                  }
            }
            onClose={() => setLightboxAttachment(null)}
            onForward={
              isStagedPreview
                ? undefined
                : (forwardedAttachment) => {
                    setForwardError(null);
                    setForwardTarget([buildSingleAttachmentForwardTarget(forwardedAttachment)]);
                    setLightboxAttachment(null);
                  }
            }
            onHideForMe={
              isStagedPreview
                ? undefined
                : async (targetAttachment) => {
                    const ownerMessage = findAttachmentMessage(targetAttachment);
                    if (!ownerMessage) return;
                    await hideAttachmentForMe(ownerMessage, targetAttachment);
                  }
            }
            onRecall={
              isStagedPreview
                ? undefined
                : async (targetAttachment) => {
                    const ownerMessage = findAttachmentMessage(targetAttachment);
                    if (!ownerMessage) return;
                    await recallAttachment(ownerMessage, targetAttachment);
                  }
            }
            onSendEditedImage={isStagedPreview ? undefined : sendEditedImage}
          />
        );
      })() : null}
      {groupToast ? (
        <div
          aria-live="polite"
          className="fixed bottom-6 left-1/2 z-[120] flex max-w-[min(92vw,420px)] -translate-x-1/2 items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-4 py-2 text-xs font-medium text-[var(--foreground)] shadow-xl"
          role="status"
        >
          <Icon className="size-4 shrink-0 text-[var(--accent)]" name="check" />
          <span className="truncate">{groupToast}</span>
        </div>
      ) : null}
      {forwardTarget ? (
        <MessageForwardDialog
          busy={isForwardingMessage}
          conversations={conversations.filter(
            (conversation) =>
              conversation.id !== forwardTarget[0]?.conversation_id && !conversation.dissolved_at,
          )}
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
      {isCreateGroupOpen ? (
        <CreateGroupDialog
          conversations={conversations}
          currentUserId={currentUserId}
          friendUserIds={[...acceptedFriendIds]}
          isOpen={isCreateGroupOpen}
          onClose={() => setIsCreateGroupOpen(false)}
          onGroupCreated={(newConversationId) => {
            retryConversationLoad();
            openConversation(newConversationId);
          }}
        />
      ) : null}
      {isLeaveDissolvedConfirmOpen && activeConversation?.kind === "group" && activeConversation.dissolved_at ? (
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center bg-[var(--overlay-backdrop)] backdrop-blur-sm p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !isLeavingDissolvedGroup) {
              setIsLeaveDissolvedConfirmOpen(false);
              setDissolvedLeaveError(null);
            }
          }}
          role="presentation"
        >
          <section
            aria-describedby="leave-dissolved-group-desc"
            aria-labelledby="leave-dissolved-group-title"
            aria-modal="true"
            className="w-full max-w-[380px] rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-5 text-[var(--foreground)]"
            role="alertdialog"
          >
            <div className="flex items-start gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[var(--status-error)]/15 text-[var(--status-error)]">
                <Icon className="size-5" name="logout" />
              </span>
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-semibold leading-6 text-[var(--foreground)]" id="leave-dissolved-group-title">
                  <LocalizedText text={"Bạn có chắc chắn muốn rời nhóm?"} /></h3>
                <p className="mt-1.5 text-sm leading-5 text-[var(--text-secondary)]" id="leave-dissolved-group-desc">
                  <LocalizedText text={"Nhóm &ldquo;"} />{activeConversationView?.participant.display_name ?? activeConversation.title ?? translateCurrentUiText("Nhóm trò chuyện")}<LocalizedText text={"&rdquo; đã bị giải tán. Sau khi rời nhóm, bạn sẽ không còn xem lại được cuộc trò chuyện này."} /></p>
              </div>
            </div>
            {dissolvedLeaveError ? (
              <p className="mt-3 rounded-lg bg-[var(--status-error)]/12 px-3 py-2 text-xs text-[var(--status-error)]" role="alert">
                <LocalizedText text={dissolvedLeaveError ?? ""} />
              </p>
            ) : null}
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                className="min-h-10 rounded-xl bg-[var(--surface-elevated)] px-4 text-sm font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--surface-input)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50"
                disabled={isLeavingDissolvedGroup}
                onClick={() => {
                  setIsLeaveDissolvedConfirmOpen(false);
                  setDissolvedLeaveError(null);
                }}
                type="button"
              >
                <LocalizedText text={"Hủy"} />
              </button>
              <button
                className="min-h-10 rounded-xl bg-[var(--status-error-solid)] px-4 text-sm font-semibold text-[var(--status-error-solid-fg)] transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-55"
                disabled={isLeavingDissolvedGroup}
                onClick={() => {
                  if (isLeavingDissolvedGroup) return;
                  setIsLeavingDissolvedGroup(true);
                  setDissolvedLeaveError(null);
                  void leaveGroup(activeConversation.id).then((result) => {
                    if (result.error) {
                      setDissolvedLeaveError(result.error);
                      setIsLeavingDissolvedGroup(false);
                      return;
                    }
                    setIsLeavingDissolvedGroup(false);
                    setIsLeaveDissolvedConfirmOpen(false);
                    setIsConversationDetailsOpen(false);
                  });
                }}
                type="button"
              >
                {isLeavingDissolvedGroup ? translateCurrentUiText("Đang xử lý…") : translateCurrentUiText("Xác nhận rời nhóm")}
              </button>
            </div>
          </section>
        </div>
      ) : null}
      {incomingToast ? (
        <div
          aria-live="polite"
          className="fixed right-4 top-4 z-[95] flex w-[min(22rem,calc(100vw-2rem))] items-start gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3 shadow-2xl"
          role="status"
        >
          <button
            className="flex min-w-0 flex-1 items-start gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            onClick={() => {
              const targetConv = conversations.find((item) => item.id === incomingToast.conversationId);
              if (
                targetConv?.kind === "direct" &&
                targetConv.inbox_status === "request" &&
                targetConv.request_initiator_id &&
                targetConv.request_initiator_id !== currentUserId &&
                !acceptedFriendIds.has(targetConv.participant.id)
              ) {
                setActiveNavView("requests");
              } else {
                setActiveNavView("chats");
              }
              openConversation(incomingToast.conversationId);
              setIncomingToast(null);
            }}
            type="button"
          >
            <ProfileAvatar
              className="size-10 shrink-0 text-xs"
              profile={{
                id: incomingToast.senderId ?? incomingToast.conversationId,
                username: null,
                display_name: incomingToast.senderName,
                avatar_url: incomingToast.senderAvatar,
              }}
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-[var(--foreground)]">
                {incomingToast.senderName}
              </span>
              <span className="haloo-privacy-blur mt-0.5 block truncate text-xs text-[var(--text-secondary)]">
                <OpenMojiText text={incomingToast.preview} />
              </span>
            </span>
          </button>
          <button
            aria-label={translateCurrentUiText("Đóng thông báo tin nhắn mới")}
            className="grid size-7 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"
            onClick={() => setIncomingToast(null)}
            type="button"
          >
            <Icon className="size-4" name="close" />
          </button>
        </div>
      ) : null}
      {incomingUserToast ? (
        <div
          aria-live="polite"
          className={`fixed right-4 z-[95] flex w-[min(22rem,calc(100vw-2rem))] items-start gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3 shadow-2xl ${incomingToast ? "top-24" : "top-4"}`}
          role="status"
        >
          <button
            className="flex min-w-0 flex-1 items-start gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            onClick={() => {
              void markNotificationRead(incomingUserToast.id);
              if (incomingUserToast.kind === "message_request" && incomingUserToast.conversation_id) {
                setActiveNavView("requests");
                setIsThreadOpen(true);
                openConversation(incomingUserToast.conversation_id);
              } else if (incomingUserToast.kind === "group_join_request" && incomingUserToast.conversation_id) {
                setActiveNavView("chats");
                setIsThreadOpen(true);
                openConversation(incomingUserToast.conversation_id);
                setDetailsRequestedView((current) => ({
                  view: "join-requests",
                  seq: (current?.seq ?? 0) + 1,
                }));
                setIsConversationDetailsOpen(true);
              } else if (
                (incomingUserToast.kind === "mention" || incomingUserToast.kind === "missed_call") &&
                incomingUserToast.conversation_id
              ) {
                setActiveNavView("chats");
                setIsThreadOpen(true);
                if (incomingUserToast.kind === "mention" && incomingUserToast.reference_id) {
                  pendingSearchTargetRef.current = {
                    conversationId: incomingUserToast.conversation_id,
                    messageId: incomingUserToast.reference_id,
                  };
                }
                openConversation(incomingUserToast.conversation_id);
              } else if (incomingUserToast.kind === "friend_accepted" && incomingUserToast.conversation_id) {
                setActiveNavView("chats");
                setIsThreadOpen(true);
                openConversation(incomingUserToast.conversation_id);
              } else {
                setActiveNavView("friends");
                setIsSidebarCollapsed(false);
                setIsThreadOpen(false);
                void markNotificationsReadByKind(["friend_request", "friend_accepted"]);
              }
              setIncomingUserToast(null);
            }}
            type="button"
          >
            <ProfileAvatar
              className="size-10 shrink-0 text-xs"
              profile={
                incomingUserToast.actor ?? {
                  id: incomingUserToast.actor_id ?? incomingUserToast.id,
                  username: null,
                  display_name: translateCurrentUiText("Người dùng Haloo"),
                  avatar_url: null,
                }
              }
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-[var(--foreground)]">
                {incomingUserToast.actor?.display_name ?? translateCurrentUiText("Người dùng Haloo")}
              </span>
              <span className="mt-0.5 block truncate text-xs text-[var(--text-secondary)]">
                {incomingUserToast.body?.trim() || (
                  <LocalizedText text={getUserNotificationFallbackText(incomingUserToast.kind)} />
                )}
              </span>
            </span>
          </button>
          <button
            aria-label={translateCurrentUiText("Đóng thông báo")}
            className="grid size-7 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"
            onClick={() => setIncomingUserToast(null)}
            type="button"
          >
            <Icon className="size-4" name="close" />
          </button>
        </div>
      ) : null}
      {activeLongPressMessage && longPressMenuState ? (() => {
        const isOwnLongPress = activeLongPressMessage.sender_id === currentUserId;
        const pinEntry = pinsByMessageId.get(activeLongPressMessage.id);
        const isPinned = Boolean(pinEntry);
        const canUnpin = pinEntry?.pinned_by === currentUserId;
        const isViewOnce = Boolean(activeLongPressMessage.is_view_once);
        const isCallLog = Boolean(activeLongPressMessage.body?.startsWith("📞 Cuộc gọi "));
        const isVideoCall = Boolean(activeLongPressMessage.body?.startsWith("📞 Cuộc gọi video"));
        const isHiddenSpoiler = Boolean(
          activeLongPressMessage.is_spoiler && !activeLongPressMessage.spoiler_revealed,
        );
        const isPoll = Boolean(activeLongPressMessage.poll);
        const isBulkSelectable = canSelectForBulkActions(activeLongPressMessage);
        const canEditLongPress =
          isOwnLongPress &&
          !isViewOnce &&
          !isCallLog &&
          !isPoll &&
          !isHiddenSpoiler &&
          Boolean(activeLongPressMessage.body?.trim());
        const supportsForward = !isViewOnce && !isCallLog && !isPoll && !isHiddenSpoiler;
        const supportsCopy =
          !isViewOnce && !isCallLog && !isHiddenSpoiler && Boolean(activeLongPressMessage.body?.trim());
        const supportsSave =
          !isViewOnce &&
          !isHiddenSpoiler &&
          (activeLongPressMessage.attachments ?? []).some((att) => !att.recalled_at);
        const supportsPin = !isViewOnce && !isCallLog && (!isPinned || canUnpin);
        const canRecall = isOwnLongPress && !isCallLog;
        const canReact = activeBlockStatus === "none";

        const { folders, files } = groupFolderAttachments(activeLongPressMessage.attachments ?? []);
        const images = files.filter((attachment) => attachment.file_kind === "image");
        const otherFiles = files.filter((attachment) => attachment.file_kind !== "image");
        const hasAudioAttachment = files.some((attachment) => isAudioAttachment(attachment));
        const hasNonAudioAttachment =
          folders.length > 0 ||
          images.length > 0 ||
          otherFiles.some((attachment) => !isAudioAttachment(attachment));
        const isEmojiOnly =
          !activeLongPressMessage.forwarded_from_message_id &&
          !activeLongPressMessage.reply_to_message_id &&
          !isViewOnce &&
          !activeLongPressMessage.is_spoiler &&
          !isPoll &&
          !hasNonAudioAttachment &&
          !hasAudioAttachment &&
          !isCallLog &&
          isEmojiOnlyText(activeLongPressMessage.body);
        const isAttachmentOnly =
          !activeLongPressMessage.body?.trim() &&
          !activeLongPressMessage.reply_to_message_id &&
          !activeLongPressMessage.forwarded_from_message_id &&
          !isViewOnce &&
          !isPoll &&
          hasNonAudioAttachment;
        const replyTargetMessage = activeLongPressMessage.reply_to_message_id
          ? messagesById.get(activeLongPressMessage.reply_to_message_id)
          : undefined;
        const mergedQuickReactions = [
          activePreferences.emoji,
          ...quickReactionEmojis.filter((emoji) => emoji !== activePreferences.emoji),
        ];

        const focusedMessageNode = isPoll && activeLongPressMessage.poll ? (
          <PollCard
            canClose={false}
            currentUserId={currentUserId}
            isDisabled
            onClosePoll={async () => {}}
            onVote={async () => {}}
            poll={activeLongPressMessage.poll}
          />
        ) : (
          <div
            className={`${
              isAttachmentOnly || isCallLog
                ? "bg-transparent p-0"
                : isEmojiOnly
                  ? `bg-transparent py-1.5 text-[var(--foreground)] ${isOwnLongPress ? "pl-3 pr-0" : "px-3"}`
                  : isOwnLongPress
                    ? "min-w-0 max-w-full overflow-hidden rounded-[18px] bg-[var(--message-outgoing)] px-3.5 py-2 text-[var(--bubble-sent-text)]"
                    : "min-w-0 max-w-full overflow-hidden rounded-[18px] border border-[var(--border-subtle)] bg-[var(--message-incoming)] px-3.5 py-2 text-[var(--foreground)]"
            }`}
          >
            {isViewOnce ? (
              <ViewOnceMessageCard
                isOwnMessage={isOwnLongPress}
                message={activeLongPressMessage}
                onOpen={() => {}}
              />
            ) : isCallLog ? (
              <div className="flex items-center gap-2.5 rounded-[18px] border border-[var(--border-subtle)] bg-[var(--call-card-bg)] px-3.5 py-2.5 text-[var(--foreground)]">
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--call-card-icon-bg)] text-[var(--bubble-sent-text)]">
                  <Icon className="size-4" name={isVideoCall ? "video" : "phone"} />
                </span>
                <span className="min-w-0 flex-1 text-xs font-semibold">
                  {activeLongPressMessage.body}
                </span>
              </div>
            ) : (
              <>
                {activeLongPressMessage.forwarded_from_message_id ? (
                  <p
                    className={`mb-1 text-[10px] italic ${
                      isOwnLongPress ? "text-[var(--bubble-sent-text)]/75" : "text-[var(--text-secondary)]"
                    }`}
                  >
                    <LocalizedText text="Đã chuyển tiếp" />
                  </p>
                ) : null}
                {replyTargetMessage && !replyTargetMessage.recalled_at ? (
                  <div
                    className={`mb-2 max-w-full rounded-xl px-3 py-2 text-left text-xs ${
                      isOwnLongPress
                        ? "bg-black/15 text-[var(--bubble-sent-text)]"
                        : "bg-[var(--surface-elevated)]/75 text-[var(--foreground)]"
                    }`}
                  >
                    <span className="block font-semibold">
                      <LocalizedText text="Trả lời tin nhắn" />
                    </span>
                    <span
                      className={`block truncate ${
                        isOwnLongPress ? "text-[var(--bubble-sent-text)]/80" : "text-[var(--text-secondary)]"
                      }`}
                    >
                      <OpenMojiText text={getReplyPreviewText(replyTargetMessage)} />
                    </span>
                  </div>
                ) : activeLongPressMessage.reply_to_message_id ? (
                  <p
                    className={`mb-2 text-xs italic ${
                      isOwnLongPress ? "text-[var(--bubble-sent-text)]/75" : "text-[var(--text-secondary)]"
                    }`}
                  >
                    <LocalizedText text="Tin nhắn gốc không còn hiển thị" />
                  </p>
                ) : null}
                {!hasAudioAttachment && activeLongPressMessage.body ? (
                  <SpoilerShield
                    initialRevealed={Boolean(activeLongPressMessage.spoiler_revealed)}
                    isSpoiler={activeLongPressMessage.is_spoiler}
                    onReveal={() => {}}
                    variant="bubble"
                  >
                    <p
                      className="min-w-0 max-w-full whitespace-pre-wrap [overflow-wrap:anywhere] leading-[1.4]"
                      style={{ fontSize: "var(--chat-message-font-size, 1rem)" }}
                    >
                      <OpenMojiText
                        enlargeEmojiOnly
                        keywordRules={activeKeywordRules}
                        mentionNames={groupMentionNames}
                        onSentBubble={isOwnLongPress}
                        text={activeLongPressMessage.body}
                      />
                    </p>
                  </SpoilerShield>
                ) : null}
                {folders.map(([folderName, folderFiles]) => (
                  <FolderAttachmentView
                    attachments={folderFiles}
                    key={`lp-folder:${folderName}`}
                    onOpenImage={() => {}}
                  />
                ))}
                {images.length > 0 ? (
                  <SpoilerShield
                    initialRevealed={Boolean(activeLongPressMessage.spoiler_revealed)}
                    isSpoiler={activeLongPressMessage.is_spoiler}
                    onReveal={() => {}}
                    variant="media"
                  >
                    <ImageGrid attachments={images} isPending={false} onOpenImage={() => {}} />
                  </SpoilerShield>
                ) : null}
                {otherFiles.length > 0 ? (
                  <div className={`flex w-full min-w-0 flex-col gap-1.5 ${isOwnLongPress ? "items-end" : "items-start"}`}>
                    {otherFiles.map((attachment) => (
                      <ChatAttachmentView
                        attachment={attachment}
                        fillWidth={Boolean(activeLongPressMessage.body) && isAudioAttachment(attachment)}
                        isOwnMessage={isOwnLongPress}
                        isPending={false}
                        key={`lp-att:${attachment.id}`}
                        onOpenImage={() => {}}
                      />
                    ))}
                  </div>
                ) : null}
              </>
            )}
          </div>
        );

        const moreMenuNode = (
          <div
            aria-label={translateCurrentUiText("Thao tác tin nhắn")}
            className="min-w-[184px] max-w-[min(240px,calc(100vw-28px))] rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-overlay)]/95 p-1.5 text-[var(--foreground)] shadow-2xl backdrop-blur-md"
            role="menu"
          >
            <button
              className="flex w-full items-center rounded-xl px-3 py-2 text-left text-[13px] font-medium hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={() => {
                setReplyTarget(activeLongPressMessage);
                closeLongPressMenu();
              }}
              role="menuitem"
              type="button"
            >
              <LocalizedText text="Trả lời tin nhắn" />
            </button>
            {supportsForward ? (
              <button
                className="flex w-full items-center rounded-xl px-3 py-2 text-left text-[13px] font-medium hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={() => {
                  setForwardTarget([activeLongPressMessage]);
                  closeLongPressMenu();
                }}
                role="menuitem"
                type="button"
              >
                <LocalizedText text="Chuyển tiếp" />
              </button>
            ) : null}
            {canEditLongPress ? (
              <button
                className="flex w-full items-center rounded-xl px-3 py-2 text-left text-[13px] font-medium hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={() => {
                  setEditingMessageId(activeLongPressMessage.id);
                  setEditingDraft(activeLongPressMessage.body);
                  setEditingError(null);
                  closeLongPressMenu();
                }}
                role="menuitem"
                type="button"
              >
                <LocalizedText text="Chỉnh sửa" />
              </button>
            ) : null}
            {supportsCopy ? (
              <button
                className="flex w-full items-center rounded-xl px-3 py-2 text-left text-[13px] font-medium hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={() => {
                  void copyMessage(activeLongPressMessage);
                  closeLongPressMenu();
                }}
                role="menuitem"
                type="button"
              >
                <LocalizedText text="Sao chép" />
              </button>
            ) : null}
            {supportsSave ? (
              <button
                className="flex w-full items-center rounded-xl px-3 py-2 text-left text-[13px] font-medium hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={() => {
                  void saveMessageAttachments(activeLongPressMessage);
                  closeLongPressMenu();
                }}
                role="menuitem"
                type="button"
              >
                <LocalizedText text="Lưu về máy" />
              </button>
            ) : null}
            {isBulkSelectable ? (
              <button
                className="flex w-full items-center rounded-xl px-3 py-2 text-left text-[13px] font-medium hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={() => {
                  selectMessageForForward(activeLongPressMessage);
                  closeLongPressMenu();
                }}
                role="menuitem"
                type="button"
              >
                <LocalizedText text="Chọn nhiều tin nhắn" />
              </button>
            ) : null}
            {supportsPin ? (
              <button
                className="flex w-full items-center rounded-xl px-3 py-2 text-left text-[13px] font-medium hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={() => {
                  void togglePin(activeLongPressMessage);
                  closeLongPressMenu();
                }}
                role="menuitem"
                type="button"
              >
                <LocalizedText text={isPinned ? "Bỏ ghim tin nhắn" : "Ghim tin nhắn"} />
              </button>
            ) : null}
            {canRecall ? (
              <button
                className="flex w-full items-center rounded-xl px-3 py-2 text-left text-[13px] font-medium text-[var(--status-error)] hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={() => {
                  closeLongPressMenu();
                  if (window.confirm(translateCurrentUiText("Thu hồi tin nhắn này với tất cả thành viên?"))) {
                    void recallOwnMessage(activeLongPressMessage);
                  }
                }}
                role="menuitem"
                type="button"
              >
                <LocalizedText text="Thu hồi" />
              </button>
            ) : null}
            <button
              className="flex w-full items-center rounded-xl px-3 py-2 text-left text-[13px] font-medium hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={() => {
                void deleteMessageForMe(activeLongPressMessage);
                closeLongPressMenu();
              }}
              role="menuitem"
              type="button"
            >
              <LocalizedText text="Xóa ở phía bạn" />
            </button>
          </div>
        );

        const reactPickerNode = (
          <div className="flex flex-col items-end gap-2">
            <div className="flex max-w-[calc(100vw-28px)] items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--surface-overlay)]/95 px-2.5 py-1.5 shadow-2xl backdrop-blur-md">
              {mergedQuickReactions.map((emoji) => (
                <button
                  aria-label={`${translateCurrentUiText("Bày tỏ cảm xúc")} ${emoji}`}
                  className="grid size-9 shrink-0 place-items-center rounded-full transition-transform hover:scale-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                  key={emoji}
                  onClick={() => {
                    void addReactionToMessage(activeLongPressMessage, emoji);
                    closeLongPressMenu();
                  }}
                  type="button"
                >
                  <ReactionEmoji emoji={emoji} size={24} />
                </button>
              ))}
              <button
                aria-expanded={longPressMenuState.isReactionCustomizerOpen}
                aria-label={translateCurrentUiText("Tùy chỉnh cảm xúc")}
                className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)] text-base font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={() =>
                  setLongPressMenuState((current) =>
                    current
                      ? { ...current, isReactionCustomizerOpen: !current.isReactionCustomizerOpen }
                      : null,
                  )
                }
                type="button"
              >
                +
              </button>
            </div>
            {longPressMenuState.isReactionCustomizerOpen ? (
              <div className="max-w-[calc(100vw-28px)]">
                <ReactionCustomizer
                  error={quickReactionPreferencesError}
                  isSaving={isSavingQuickReactions}
                  layout="popover"
                  onChange={updateQuickReactionEmojis}
                  onReset={resetQuickReactionEmojis}
                  quickReactions={quickReactionEmojis}
                />
              </div>
            ) : null}
          </div>
        );

        return (
          <MessageLongPressContextMenu
            anchorRect={longPressMenuState.anchorRect}
            canReact={canReact}
            focusedMessage={focusedMessageNode}
            isOwn={isOwnLongPress}
            moreContent={moreMenuNode}
            onClose={closeLongPressMenu}
            onMore={() =>
              setLongPressMenuState((current) =>
                current ? { ...current, subView: "more" } : null,
              )
            }
            onReact={() =>
              setLongPressMenuState((current) =>
                current
                  ? { ...current, subView: "react", isReactionCustomizerOpen: false }
                  : null,
              )
            }
            onReply={() => {
              setReplyTarget(activeLongPressMessage);
              closeLongPressMenu();
            }}
            open
            reactContent={reactPickerNode}
            subView={longPressMenuState.subView}
          />
        );
      })() : null}
      <PollCreatorDialog
        isOpen={isPollCreatorOpen}
        onClose={() => setIsPollCreatorOpen(false)}
        onSubmit={createGroupPoll}
      />
      <ViewOnceViewerModal
        content={activeViewOnce}
        onClose={() => setActiveViewOnce(null)}
      />
      {peerProfileTarget && currentUserId ? (
        <PeerProfileDialog
          canCall={
            getFriendRelationship(friendships, currentUserId, peerProfileTarget.id).state === "friends"
          }
          currentUserId={currentUserId}
          onCancelFriendRequest={cancelFriendRequest}
          onClose={() => setPeerProfileTarget(null)}
          onRespondFriendRequest={respondFriendRequest}
          onSendFriendRequest={(userId) => sendFriendRequest(userId)}
          onStartCall={async (peer, callType) => {
            await openDirectConversation(peer);
            const matchedConv = conversations.find(
              (item) => item.kind !== "group" && item.participant.id === peer.id,
            );
            if (matchedConv && currentUserId) {
              void startHalooCall({
                client: createClient(),
                router,
                conversationId: matchedConv.id,
                isGroup: false,
                currentUserId,
                currentUserProfile: currentProfile,
                participant: peer,
                callType,
              });
            }
          }}
          onStartMessage={async (peer) => {
            setActiveNavView("chats");
            await openDirectConversation(peer);
          }}
          onUnfriend={unfriendUser}
          peer={peerProfileTarget}
          presence={getPresenceForUser(presenceByUserId, presenceSynced, peerProfileTarget.id)}
          relationship={getFriendRelationship(friendships, currentUserId, peerProfileTarget.id)}
        />
      ) : null}
      {isPrivacyBlurActive ? (
        <button
          className="fixed bottom-4 left-1/2 z-[110] flex -translate-x-1/2 items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-panel)]/95 px-3.5 py-2 text-xs font-semibold text-[var(--foreground)] shadow-xl backdrop-blur-md transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          onClick={() => setIsPrivacyBlurActive(false)}
          type="button"
        >
          <Icon className="size-4 text-[var(--accent)]" name="eye-off" />
          <LocalizedText text="Tắt chế độ riêng tư" />
        </button>
      ) : null}
    </main>
  );
}
