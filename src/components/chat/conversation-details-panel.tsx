"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AttachmentFileBadge, isVideoAttachment } from "@/components/chat/messages/attachment-view";
import { OpenMojiText } from "@/components/chat/messages/openmoji-text";
import { SharedMediaGallery } from "@/components/chat/shared-media-gallery";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { ConversationAvatar } from "@/components/chat/shared/conversation-avatar";
import { Icon } from "@/components/chat/shared/chat-icons";
import { CHAT_ATTACHMENT_BUCKET, formatMessageTime } from "@/lib/chat/chat-utils";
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
import type { ConversationPin } from "@/lib/chat/message-action-service";
import { PresenceLabel } from "@/components/chat/shared/presence-label";
import { getPresenceForUser, type UserPresence } from "@/lib/chat/presence";
import { createClient } from "@/lib/supabase/client";
import type { BlockStatus, ChatAttachment, ChatMessage, Conversation, ConversationPreferences, UserProfile } from "@/types/chat";

const DEFAULT_PREFERENCES: ConversationPreferences = {
  theme: "blue",
  emoji: "👍",
  nickname: null,
  muted: false,
  avatar_path: null,
};

type SharedTab = "media" | "files" | "links";

export function ConversationDetailsPanel({
  conversation,
  currentUserId,
  presenceByUserId,
  presenceSynced,
  messages,
  pinnedMessages = [],
  blockStatus = "none",
  onClose,
  onPreferencesChange,
  onConversationChange,
  onNavigateToMessage,
  onOpenAttachment,
  onSetMute,
  onClearConversation,
  onBlockUser,
  onUnblockUser,
  onDeleteGroup,
  onLeaveGroup,
}: {
  conversation: Conversation;
  currentUserId: string;
  presenceByUserId: Record<string, UserPresence>;
  presenceSynced: boolean;
  messages: ChatMessage[];
  pinnedMessages?: ConversationPin[];
  blockStatus?: BlockStatus;
  onClose: () => void;
  onPreferencesChange: (preferences: ConversationPreferences) => void;
  onConversationChange: (updates: { title?: string; avatar_url?: string | null; avatar_path?: string | null }) => void;
  onNavigateToMessage: (messageId: string) => void;
  onOpenAttachment?: (attachment: ChatAttachment) => void;
  onSetMute?: (conversationId: string, mutedUntil: string | null) => Promise<{ error: string | null }>;
  onClearConversation?: (conversationId: string) => Promise<{ error: string | null }>;
  onBlockUser?: (targetUserId: string) => Promise<{ error: string | null }>;
  onUnblockUser?: (targetUserId: string) => Promise<{ error: string | null }>;
  onDeleteGroup?: (conversationId: string) => Promise<{ error: string | null }>;
  onLeaveGroup?: (conversationId: string) => Promise<{ error: string | null }>;
}) {
  const client = useMemo(() => createClient(), []);
  const photoInputRef = useRef<HTMLInputElement>(null);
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
    "delete-group" | "leave-group" | "clear-chat" | "block-user" | null
  >(null);
  const [isSubmittingConfirmAction, setIsSubmittingConfirmAction] = useState(false);
  const [confirmActionError, setConfirmActionError] = useState<string | null>(null);
  const [isMuteModalOpen, setIsMuteModalOpen] = useState(false);
  const [selectedMuteOption, setSelectedMuteOption] = useState<MuteDurationOptionId>("1h");
  const [isSavingMute, setIsSavingMute] = useState(false);
  const [isUpdatingBlock, setIsUpdatingBlock] = useState(false);
  const [draftName, setDraftName] = useState(
    isGroup
      ? conversation.title ?? ""
      : conversation.preferences?.nickname ?? "",
  );
  const [isEditingName, setIsEditingName] = useState(false);
  const [isThemePickerOpen, setIsThemePickerOpen] = useState(false);
  const [isPinsExpanded, setIsPinsExpanded] = useState(false);
  const [search, setSearch] = useState("");
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [activeSharedTab, setActiveSharedTab] = useState<SharedTab | null>(null);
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
    onClose();
  }

  const isMuted = isConversationMuted(conversation.mutedUntil, preferences.muted);
  const mutedSubtitle = formatMutedUntilLabel(conversation.mutedUntil, preferences.muted);

  async function handleMuteButtonClick() {
    if (isSavingMute) return;
    setError(null);
    setNotice(null);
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
    if (!client) return;
    let active = true;
    void client
      .from("conversation_preferences")
      .select("theme, emoji, nickname, muted, avatar_path")
      .eq("conversation_id", conversation.id)
      .eq("user_id", currentUserId)
      .maybeSingle()
      .then(async ({ data, error: queryError }) => {
        if (!active) return;
        if (queryError && queryError.code !== "42P01" && queryError.code !== "PGRST205") {
          setError("Không tải được tùy chỉnh đoạn chat.");
          return;
        }
        if (data) {
          const next: ConversationPreferences = {
            theme: normalizeConversationTheme(data.theme),
            emoji: typeof data.emoji === "string" && data.emoji.trim().length > 0 ? data.emoji : "👍",
            nickname: data.nickname as string | null,
            muted: data.muted as boolean,
            avatar_path: data.avatar_path as string | null,
          };
          if (next.avatar_path) {
            const { data: signed } = await client.storage
              .from(CHAT_ATTACHMENT_BUCKET)
              .createSignedUrl(next.avatar_path, 60 * 60);
            next.avatar_url = signed?.signedUrl ?? null;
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
  }, [client, conversation.id, currentUserId]);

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
    };
    const { error: saveError } = await client.from("conversation_preferences").upsert({
      conversation_id: conversation.id,
      user_id: currentUserId,
      theme: next.theme,
      emoji: next.emoji,
      nickname: next.nickname,
      muted: next.muted,
      avatar_path: next.avatar_path ?? null,
    }, { onConflict: "conversation_id,user_id" });
    if (saveError) {
      setError("Không lưu được tùy chỉnh. Hãy áp dụng migration Supabase mới nhất rồi thử lại.");
      return false;
    }
    setPreferences(next);
    onPreferencesChange(next);
    setError(null);
    return true;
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

  const normalizedSearch = search.trim().toLocaleLowerCase("vi");
  const matchingMessages = useMemo(
    () => normalizedSearch
      ? messages.filter((message) => message.body.toLocaleLowerCase("vi").includes(normalizedSearch))
      : [],
    [messages, normalizedSearch],
  );
  const messagesById = useMemo(
    () => new Map(messages.map((message) => [message.id, message])),
    [messages],
  );
  const sharedAttachments = useMemo(
    () => messages.flatMap((message) =>
      message.recalled_at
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
      !isVideoAttachment(attachment) &&
      !attachment.mime_type.startsWith("audio/"),
    ),
    [sharedAttachments],
  );
  const sharedLinks = useMemo(() => {
    const linkPattern = /(https?:\/\/[^\s<>"{}|\\^`[\]]+|www\.[^\s<>"{}|\\^`[\]]+)/gi;
    return messages.flatMap((message) => {
      if (message.recalled_at) return [];
      const links = message.body.match(linkPattern) ?? [];
      return links.map((url) => ({ url, messageId: message.id }));
    });
  }, [messages]);
  const activeItems: Array<{ messageId: string; label: string; attachment?: ChatAttachment; url?: string }> =
    activeSharedTab === "media"
      ? mediaItems.map(({ attachment, messageId }) => ({
          attachment,
          messageId,
          label: attachment.file_name,
        }))
      : activeSharedTab === "files"
        ? fileItems.map(({ attachment, messageId }) => ({
            attachment,
            messageId,
            label: attachment.file_name,
          }))
        : activeSharedTab === "links"
          ? sharedLinks.map(({ url, messageId }) => ({ url, messageId, label: url }))
          : [];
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
            <span className="block">Đổi chủ đề</span>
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
                  Xin chào!
                </span>
              </div>
              <div className="flex justify-end">
                <span className="max-w-[78%] rounded-2xl rounded-br-sm bg-[var(--message-outgoing)] px-2.5 py-1.5 text-xs font-medium text-white">
                  Chủ đề {activeTheme.label}
                </span>
              </div>
            </div>
            <div aria-label="Chọn chủ đề đoạn chat" className="space-y-1" role="group">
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
      </>
    );
  }

  return (
    <aside
      aria-label="Thông tin và tùy chỉnh đoạn chat"
      className="absolute inset-y-0 right-0 z-30 flex w-full max-w-[360px] flex-col border-l border-[var(--border-subtle)] bg-[var(--surface-panel)] shadow-2xl sm:inset-y-3 sm:right-3 sm:rounded-2xl sm:border"
    >
      <header className="flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3">
        <h2 className="text-base font-semibold text-[var(--foreground)]">Thông tin đoạn chat</h2>
        <button
          aria-label="Đóng thông tin đoạn chat"
          className="grid size-10 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          onClick={onClose}
          type="button"
        >
          <Icon className="size-5" name="close" />
        </button>
      </header>

      <div className="chat-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-6">
        <div className="flex flex-col items-center py-6 text-center">
          <ConversationAvatar
            className="size-24 text-3xl"
            isGroup={isGroup}
            memberCount={resolvedMemberCount}
            members={members}
            profile={{ ...conversation.participant, display_name: displayName, avatar_url: displayAvatar }}
          />
          <h3 className="mt-3 max-w-full truncate text-lg font-bold text-[var(--foreground)]">{displayName}</h3>
          {isGroup ? (
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              {isGroupDissolved ? `Nhóm đã giải tán · ${resolvedMemberCount} thành viên` : `${resolvedMemberCount} thành viên`}
            </p>
          ) : directPeerPresence && directPeerPresence.status !== "unknown" ? (
            <PresenceLabel
              className="mt-0.5 text-xs text-[var(--text-secondary)]"
              presence={directPeerPresence}
            />
          ) : conversation.participant.username ? (
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">@{conversation.participant.username}</p>
          ) : null}

          <div className="mt-5 flex gap-5">
            <button
              className="flex w-20 flex-col items-center gap-2 text-xs text-[var(--text-secondary)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
              disabled={isSavingMute}
              onClick={() => void handleMuteButtonClick()}
              type="button"
            >
              <span className="grid size-12 place-items-center rounded-full bg-[var(--surface-elevated)]">
                <Icon className="size-5" name={isMuted ? "bell-off" : "bell"} />
              </span>
              <span>{isMuted ? "Bật thông báo" : "Tắt thông báo"}</span>
            </button>
            <button
              aria-pressed={isSearchOpen}
              className="flex w-20 flex-col items-center gap-2 text-xs text-[var(--text-secondary)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={() => setIsSearchOpen((open) => !open)}
              type="button"
            >
              <span className="grid size-12 place-items-center rounded-full bg-[var(--surface-elevated)]">
                <Icon className="size-5" name="search" />
              </span>
              <span>Tìm kiếm</span>
            </button>
          </div>
        </div>

        {isSearchOpen ? (
          <section aria-label="Tìm trong tin nhắn" className="mb-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/60 p-3">
            <div className="flex items-center gap-2">
              <label className="sr-only" htmlFor="conversation-search">Tìm trong tin nhắn</label>
              <input
                autoFocus
                className="min-w-0 flex-1 rounded-lg bg-[var(--surface-input)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--text-muted)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                id="conversation-search"
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Tìm trong cuộc trò chuyện…"
                value={search}
              />
              <button
                aria-label="Đóng tìm kiếm tin nhắn"
                className="grid size-8 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-white/10 hover:text-[var(--foreground)]"
                onClick={() => {
                  setIsSearchOpen(false);
                  setSearch("");
                }}
                type="button"
              >
                <Icon className="size-4" name="close" />
              </button>
            </div>
            {normalizedSearch ? (
              <div className="mt-2 max-h-44 space-y-1 overflow-y-auto">
                {matchingMessages.map((message) => (
                  <button
                    className="block w-full truncate rounded-lg px-2.5 py-2 text-left text-xs text-[var(--foreground)] hover:bg-white/[0.06]"
                    key={message.id}
                    onClick={() => onNavigateToMessage(message.id)}
                    type="button"
                  >
                    <OpenMojiText text={message.body} />
                  </button>
                ))}
                {matchingMessages.length === 0 ? (
                  <p className="px-2 py-2 text-xs text-[var(--text-secondary)]">Không tìm thấy tin nhắn phù hợp.</p>
                ) : null}
              </div>
            ) : null}
          </section>
        ) : null}

        <div className="space-y-1">
          <details className="group/details py-1" open>
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between rounded-xl px-2 text-sm font-semibold text-[var(--foreground)] hover:bg-[var(--surface-elevated)]/60">
              <span>Thông tin về đoạn chat</span>
              <Icon className="size-4 rotate-90 text-[var(--text-secondary)] transition-transform group-open/details:rotate-[270deg]" name="chevron" />
            </summary>
            <div className="mt-1 space-y-1 pb-2">
              <button
                aria-expanded={isPinsExpanded}
                className="flex min-h-11 w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={() => setIsPinsExpanded((expanded) => !expanded)}
                type="button"
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)] text-[var(--foreground)]">
                  <Icon className="size-4" name="pin" />
                </span>
                <span className="min-w-0 flex-1">Xem tin nhắn đã ghim</span>
                {pinnedMessages.length > 0 ? (
                  <span className="rounded-full bg-[var(--surface-input)] px-2 py-0.5 text-xs tabular-nums text-[var(--text-secondary)]">
                    {pinnedMessages.length}
                  </span>
                ) : null}
              </button>
              {isPinsExpanded ? (
                <div className="max-h-52 space-y-1 overflow-y-auto rounded-xl bg-[var(--surface-elevated)]/45 p-2">
                  {pinnedMessages.length > 0 ? (
                    pinnedMessages.map((pin) => {
                      const message = messagesById.get(pin.message_id) ?? pin.message;
                      const folderName = message?.attachments?.find((att) => att.folder_name)?.folder_name;
                      const preview = folderName
                        ? `Thư mục: ${folderName}`
                        : message?.body?.trim() || message?.attachments?.[0]?.file_name || "Tệp đính kèm";
                      return (
                        <button
                          className="block w-full rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                          key={pin.message_id}
                          onClick={() => onNavigateToMessage(pin.message_id)}
                          type="button"
                        >
                          <span className="block truncate text-xs font-medium text-[var(--foreground)]">
                            <OpenMojiText text={preview} />
                          </span>
                          <span className="mt-0.5 block text-[11px] text-[var(--text-secondary)]">
                            {formatMessageTime(pin.created_at)}
                          </span>
                        </button>
                      );
                    })
                  ) : (
                    <p className="px-2 py-2 text-xs text-[var(--text-secondary)]">
                      Chưa có tin nhắn nào được ghim.
                    </p>
                  )}
                </div>
              ) : null}
            </div>
          </details>

          <details className="group/details py-1" open>
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between rounded-xl px-2 text-sm font-semibold text-[var(--foreground)] hover:bg-[var(--surface-elevated)]/60">
              <span>Tùy chỉnh đoạn chat</span>
              <Icon className="size-4 rotate-90 text-[var(--text-secondary)] transition-transform group-open/details:rotate-[270deg]" name="chevron" />
            </summary>
            <div className="mt-1 space-y-1 pb-2">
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
                      <span className="block">Đổi tên đoạn chat</span>
                      {conversation.title ? (
                        <span className="block truncate text-xs font-normal text-[var(--text-secondary)]">
                          {conversation.title}
                        </span>
                      ) : null}
                    </span>
                  </button>
                  {isEditingName ? (
                    <div className="rounded-xl bg-[var(--surface-elevated)]/55 p-2.5">
                      <label className="sr-only" htmlFor="conversation-name-input">Tên đoạn chat</label>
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
                        placeholder="Nhập tên nhóm…"
                        value={draftName}
                      />
                      <div className="mt-2 flex items-center justify-end gap-2">
                        <button
                          className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-white/10 hover:text-[var(--foreground)]"
                          disabled={isSavingName}
                          onClick={() => setIsEditingName(false)}
                          type="button"
                        >
                          Hủy
                        </button>
                        <button
                          className="rounded-lg bg-[var(--accent-strong)] px-3 py-1.5 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50"
                          disabled={isGroupDissolved || isSavingName || !isGroupAdmin || draftName.trim() === (conversation.title ?? "")}
                          onClick={() => void saveName()}
                          type="button"
                        >
                          {isSavingName ? "Đang lưu…" : "Lưu"}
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
                      {isUploadingPhoto ? "Đang tải ảnh…" : "Thay đổi ảnh"}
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
                      Nhóm đã bị giải tán, không thể chỉnh sửa tên và ảnh.
                    </p>
                  ) : !isGroupAdmin ? (
                    <p className="px-2.5 py-1 text-xs leading-5 text-[var(--text-secondary)]">
                      Chỉ quản trị viên mới có thể đổi tên và ảnh nhóm.
                    </p>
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
                      <span className="block">Chỉnh sửa biệt danh</span>
                      {preferences.nickname ? (
                        <span className="block truncate text-xs font-normal text-[var(--text-secondary)]">
                          {preferences.nickname}
                        </span>
                      ) : null}
                    </span>
                  </button>
                  {isEditingName ? (
                    <div className="rounded-xl bg-[var(--surface-elevated)]/55 p-2.5">
                      <label className="sr-only" htmlFor="direct-nickname-input">Biệt danh trong đoạn chat</label>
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
                            Gỡ biệt danh
                          </button>
                        ) : null}
                        <button
                          className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-white/10 hover:text-[var(--foreground)]"
                          disabled={isSavingName}
                          onClick={() => setIsEditingName(false)}
                          type="button"
                        >
                          Hủy
                        </button>
                        <button
                          className="rounded-lg bg-[var(--accent-strong)] px-3 py-1.5 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50"
                          disabled={isSavingName || draftName.trim() === (preferences.nickname ?? "")}
                          onClick={() => void saveName()}
                          type="button"
                        >
                          {isSavingName ? "Đang lưu…" : "Lưu"}
                        </button>
                      </div>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          </details>

          {isGroup ? (
            <details className="group/details py-1">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between rounded-xl px-2 text-sm font-semibold text-[var(--foreground)] hover:bg-[var(--surface-elevated)]/60">
                <span>Thành viên trong đoạn chat ({members.length})</span>
                <Icon className="size-4 rotate-90 text-[var(--text-secondary)] transition-transform group-open/details:rotate-[270deg]" name="chevron" />
              </summary>
              <div className="mt-1 space-y-1 pb-2">
                {members.map((member) => {
                  const presence = getPresenceForUser(presenceByUserId, presenceSynced, member.id);
                  const isCreatorMember = resolvedCreatedBy === member.id;
                  const isAdminMember = memberRolesById[member.id] === "admin";
                  return (
                    <div className="flex min-w-0 items-center gap-3 rounded-xl px-2.5 py-1.5" key={member.id}>
                      <ProfileAvatar className="size-9 text-xs" profile={member} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-[var(--foreground)]">{member.display_name}</span>
                        <span className="mt-0.5 block truncate text-xs text-[var(--text-secondary)]">
                          {isCreatorMember
                            ? "Trưởng nhóm"
                            : isAdminMember
                              ? "Quản trị viên"
                              : presence.status !== "unknown"
                                ? <PresenceLabel presence={presence} showTitle />
                                : "Thành viên"}
                        </span>
                      </span>
                      {member.id === currentUserId ? (
                        <span className="shrink-0 text-xs text-[var(--text-secondary)]">Bạn</span>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </details>
          ) : null}

          <details className="group/details py-1" open>
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between rounded-xl px-2 text-sm font-semibold text-[var(--foreground)] hover:bg-[var(--surface-elevated)]/60">
              <span>{isGroup ? "File phương tiện, file và liên kết" : "File phương tiện và file"}</span>
              <Icon className="size-4 rotate-90 text-[var(--text-secondary)] transition-transform group-open/details:rotate-[270deg]" name="chevron" />
            </summary>
            {activeSharedTab === null ? (
              <div className="mt-1 space-y-1 pb-2">
                <button
                  className="flex min-h-11 w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                  onClick={() => setActiveSharedTab("media")}
                  type="button"
                >
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)] text-[var(--foreground)]">
                    <Icon className="size-4" name="image" />
                  </span>
                  <span className="min-w-0 flex-1">File phương tiện</span>
                  {mediaItems.length > 0 ? (
                    <span className="text-xs tabular-nums text-[var(--text-secondary)]">{mediaItems.length}</span>
                  ) : null}
                </button>
                <button
                  className="flex min-h-11 w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                  onClick={() => setActiveSharedTab("files")}
                  type="button"
                >
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)] text-[var(--foreground)]">
                    <Icon className="size-4" name="file" />
                  </span>
                  <span className="min-w-0 flex-1">File</span>
                  {fileItems.length > 0 ? (
                    <span className="text-xs tabular-nums text-[var(--text-secondary)]">{fileItems.length}</span>
                  ) : null}
                </button>
                <button
                  className="flex min-h-11 w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                  onClick={() => setActiveSharedTab("links")}
                  type="button"
                >
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)] text-[var(--foreground)]">
                    <Icon className="size-4" name="link" />
                  </span>
                  <span className="min-w-0 flex-1">Liên kết</span>
                  {sharedLinks.length > 0 ? (
                    <span className="text-xs tabular-nums text-[var(--text-secondary)]">{sharedLinks.length}</span>
                  ) : null}
                </button>
              </div>
            ) : (
              <div className="mt-1 pb-2">
                <div className="mb-2 flex items-center gap-1 border-b border-[var(--border-subtle)] pb-2">
                  <button
                    aria-label="Quay lại danh mục file"
                    className="grid size-8 shrink-0 place-items-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"
                    onClick={() => setActiveSharedTab(null)}
                    type="button"
                  >
                    <Icon className="size-4" name="back" />
                  </button>
                  {([
                    ["media", "Phương tiện"],
                    ["files", "File"],
                    ["links", "Liên kết"],
                  ] as const).map(([tab, label]) => (
                    <button
                      aria-pressed={activeSharedTab === tab}
                      className={`flex-1 rounded-lg px-2 py-1.5 text-xs font-medium ${activeSharedTab === tab ? "bg-[var(--active-surface)] text-[var(--foreground)]" : "text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)]"}`}
                      key={tab}
                      onClick={() => setActiveSharedTab(tab)}
                      type="button"
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {activeSharedTab === "media" ? (
                  <SharedMediaGallery
                    items={mediaItems}
                    onNavigateToMessage={onNavigateToMessage}
                    onOpenAttachment={onOpenAttachment}
                  />
                ) : activeItems.length ? (
                  <div className="max-h-60 space-y-1 overflow-y-auto">
                    {activeItems.map((item, index) => (
                      item.url ? (
                        <a
                          className="flex min-h-10 min-w-0 items-center gap-2.5 rounded-lg px-2 py-1 text-xs text-[var(--foreground)] hover:bg-[var(--surface-elevated)]"
                          href={item.url.startsWith("www.") ? `https://${item.url}` : item.url}
                          key={`${item.messageId}:${index}`}
                          rel="noreferrer"
                          target="_blank"
                          title={item.label}
                        >
                          <Icon className="size-4 shrink-0 text-[var(--text-secondary)]" name="link" />
                          <span className="min-w-0 flex-1 truncate">{item.label}</span>
                        </a>
                      ) : (
                        <button
                          className="flex min-h-10 w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-1 text-left text-xs text-[var(--foreground)] hover:bg-[var(--surface-elevated)]"
                          key={`${item.messageId}:${index}`}
                          onClick={() => onNavigateToMessage(item.messageId)}
                          title={item.label}
                          type="button"
                        >
                          {item.attachment ? (
                            <AttachmentFileBadge
                              className="size-7 rounded-md text-[8px]"
                              fileName={item.attachment.file_name}
                              mimeType={item.attachment.mime_type}
                            />
                          ) : (
                            <Icon className="size-4 shrink-0 text-[var(--text-secondary)]" name="image" />
                          )}
                          <span className="min-w-0 flex-1 truncate">{item.label}</span>
                        </button>
                      )
                    ))}
                  </div>
                ) : (
                  <p className="px-2 py-4 text-xs text-[var(--text-secondary)]">Chưa có nội dung được chia sẻ.</p>
                )}
              </div>
            )}
          </details>

          <details className="group/details py-1" open>
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between rounded-xl px-2 text-sm font-semibold text-[var(--foreground)] hover:bg-[var(--surface-elevated)]/60">
              <span>Quyền riêng tư và hỗ trợ</span>
              <Icon className="size-4 rotate-90 text-[var(--text-secondary)] transition-transform group-open/details:rotate-[270deg]" name="chevron" />
            </summary>
            <div className="mt-1 space-y-1 pb-2">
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
                    {isMuted ? "Bật thông báo" : "Tắt thông báo"}
                  </span>
                  <span className="block text-xs text-[var(--text-secondary)]">
                    {mutedSubtitle ?? "Đang bật"}
                  </span>
                </span>
              </button>
              {!isGroup ? (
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
                      {blockStatus === "blocked_by_me" ? "Bỏ chặn tài khoản" : "Chặn tài khoản"}
                    </span>
                    {blockStatus === "blocked_by_other" ? (
                      <span className="block text-xs font-normal text-[var(--text-secondary)]">
                        Bạn đang bị người này chặn
                      </span>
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
                <span>Xóa đoạn chat</span>
              </button>
              <p className="px-2.5 pt-1 text-xs leading-5 text-[var(--text-secondary)]">
                Cuộc gọi và tin nhắn chỉ hiển thị với thành viên trong đoạn chat.
              </p>
            </div>
          </details>

          {isGroup ? (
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
                <span>{isGroupCreator ? "Giải tán nhóm" : "Rời nhóm"}</span>
              </button>
            </div>
          ) : null}
        </div>

        {error ? <p className="mt-3 px-2 text-xs text-[var(--status-error)]" role="alert">{error}</p> : null}
        {notice ? <p className="mt-3 px-2 text-xs text-[var(--status-success)]" role="status">{notice}</p> : null}

        {isMuteModalOpen ? (
          <div
            className="fixed inset-0 z-[110] flex items-center justify-center bg-black/65 p-4"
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
                Tắt thông báo đoạn chat
              </h3>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                Chọn khoảng thời gian bạn muốn tạm dừng thông báo cho cuộc trò chuyện này.
              </p>
              <div className="mt-4 space-y-1.5" role="radiogroup" aria-label="Thời gian tắt thông báo">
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
                      <span>{option.label}</span>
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
                  className="min-h-10 rounded-xl bg-[var(--accent-strong)] px-4 text-sm font-semibold text-white transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-55"
                  disabled={isSavingMute}
                  onClick={() => void handleConfirmMute()}
                  type="button"
                >
                  {isSavingMute ? "Đang lưu…" : "Xác nhận"}
                </button>
              </div>
            </section>
          </div>
        ) : null}

        {pendingConfirmAction ? (
          <div
            className="fixed inset-0 z-[110] flex items-center justify-center bg-black/65 p-4"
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
                          : "trash"
                    }
                  />
                </span>
                <div className="min-w-0 flex-1">
                  <h3 className="text-base font-semibold leading-6 text-[var(--foreground)]" id="group-action-confirm-title">
                    {pendingConfirmAction === "delete-group"
                      ? "Bạn có chắc chắn muốn giải tán nhóm?"
                      : pendingConfirmAction === "leave-group"
                        ? "Bạn có chắc chắn muốn rời nhóm?"
                        : pendingConfirmAction === "clear-chat"
                          ? "Xóa đoạn chat này?"
                          : `Chặn ${displayName}?`}
                  </h3>
                  <p className="mt-1.5 text-sm leading-5 text-[var(--text-secondary)]" id="group-action-confirm-desc">
                    {pendingConfirmAction === "delete-group"
                      ? `Nhóm "${displayName}" cùng toàn bộ tin nhắn và tệp đính kèm sẽ bị xóa vĩnh viễn cho tất cả thành viên.`
                      : pendingConfirmAction === "leave-group"
                        ? `Bạn sẽ rời khỏi nhóm "${displayName}" và không còn nhận tin nhắn mới trừ khi được thêm lại.`
                        : pendingConfirmAction === "clear-chat"
                          ? "Đoạn chat này sẽ chỉ bị xóa ở phía bạn. Những người khác vẫn có thể xem nội dung bình thường."
                          : "Bạn và người này sẽ không thể nhắn tin hoặc gọi điện cho nhau nữa."}
                  </p>
                </div>
              </div>
              {confirmActionError ? (
                <p className="mt-3 rounded-lg bg-[var(--status-error)]/12 px-3 py-2 text-xs text-[var(--status-error)]" role="alert">
                  {confirmActionError}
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
                  Hủy
                </button>
                <button
                  className="min-h-10 rounded-xl bg-[var(--status-error)] px-4 text-sm font-semibold text-white transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-55"
                  disabled={isSubmittingConfirmAction}
                  onClick={() => void handleConfirmAction()}
                  type="button"
                >
                  {isSubmittingConfirmAction
                    ? "Đang xử lý…"
                    : pendingConfirmAction === "delete-group"
                      ? "Xác nhận giải tán"
                      : pendingConfirmAction === "leave-group"
                        ? "Xác nhận rời nhóm"
                        : pendingConfirmAction === "clear-chat"
                          ? "Xác nhận xóa"
                          : "Xác nhận chặn"}
                </button>
              </div>
            </section>
          </div>
        ) : null}
      </div>
    </aside>
  );
}
