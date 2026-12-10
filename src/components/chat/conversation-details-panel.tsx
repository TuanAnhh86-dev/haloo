"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { ConversationAvatar } from "@/components/chat/shared/conversation-avatar";
import { Icon } from "@/components/chat/shared/chat-icons";
import { CHAT_ATTACHMENT_BUCKET } from "@/lib/chat/chat-utils";
import { PresenceLabel } from "@/components/chat/shared/presence-label";
import { getPresenceForUser, type UserPresence } from "@/lib/chat/presence";
import { createClient } from "@/lib/supabase/client";
import type { ChatAttachment, ChatMessage, Conversation, ConversationPreferences, UserProfile } from "@/types/chat";

const DEFAULT_PREFERENCES: ConversationPreferences = {
  theme: "blue",
  emoji: "👍",
  nickname: null,
  muted: false,
  avatar_path: null,
};

const THEMES: Array<{ id: ConversationPreferences["theme"]; label: string; color: string }> = [
  { id: "blue", label: "Xanh dương", color: "#285b90" },
  { id: "purple", label: "Tím", color: "#6946c7" },
  { id: "green", label: "Xanh lá", color: "#23835a" },
  { id: "orange", label: "Cam", color: "#b86b29" },
  { id: "pink", label: "Hồng", color: "#bd4f82" },
];

const CHAT_EMOJIS = ["👍", "❤️", "😂", "😮", "😢", "😡", "✨", "🔥"];
type SharedTab = "media" | "files" | "links";

export function ConversationDetailsPanel({
  conversation,
  currentUserId,
  presenceByUserId,
  presenceSynced,
  messages,
  onClose,
  onPreferencesChange,
  onConversationChange,
  onNavigateToMessage,
  onDeleteGroup,
  onLeaveGroup,
}: {
  conversation: Conversation;
  currentUserId: string;
  presenceByUserId: Record<string, UserPresence>;
  presenceSynced: boolean;
  messages: ChatMessage[];
  onClose: () => void;
  onPreferencesChange: (preferences: ConversationPreferences) => void;
  onConversationChange: (updates: { title?: string; avatar_url?: string | null; avatar_path?: string | null }) => void;
  onNavigateToMessage: (messageId: string) => void;
  onDeleteGroup?: (conversationId: string) => Promise<{ error: string | null }>;
  onLeaveGroup?: (conversationId: string) => Promise<{ error: string | null }>;
}) {
  const client = useMemo(() => createClient(), []);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const [preferences, setPreferences] = useState<ConversationPreferences>(
    conversation.preferences ?? DEFAULT_PREFERENCES,
  );
  const [memberProfiles, setMemberProfiles] = useState<{ conversationId: string; profiles: UserProfile[] }>({
    conversationId: "",
    profiles: [],
  });
  const members = memberProfiles.conversationId === conversation.id
    ? memberProfiles.profiles
    : conversation.members ?? [];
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
  const isGroupAdmin = groupAdminState.conversationId === conversation.id && groupAdminState.isAdmin;
  const resolvedCreatedBy =
    groupCreatorState.conversationId === conversation.id && groupCreatorState.loaded
      ? groupCreatorState.createdBy
      : (conversation.created_by ?? null);
  const isGroupDissolved = conversation.kind === "group" && Boolean(conversation.dissolved_at);
  const isGroupCreator =
    conversation.kind === "group" &&
    !isGroupDissolved &&
    (resolvedCreatedBy === currentUserId || (resolvedCreatedBy === null && isGroupAdmin));
  const [pendingGroupAction, setPendingGroupAction] = useState<"delete" | "leave" | null>(null);
  const [isSubmittingGroupAction, setIsSubmittingGroupAction] = useState(false);
  const [groupActionError, setGroupActionError] = useState<string | null>(null);
  const [draftName, setDraftName] = useState(
    conversation.kind === "group"
      ? conversation.title ?? ""
      : conversation.preferences?.nickname ?? "",
  );
  const [search, setSearch] = useState("");
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [sharedTab, setSharedTab] = useState<SharedTab>("media");
  const [isSavingName, setIsSavingName] = useState(false);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!pendingGroupAction) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !isSubmittingGroupAction) {
        setPendingGroupAction(null);
        setGroupActionError(null);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isSubmittingGroupAction, pendingGroupAction]);

  async function handleConfirmGroupAction() {
    if (!pendingGroupAction || isSubmittingGroupAction) return;
    const actionHandler = pendingGroupAction === "delete" ? onDeleteGroup : onLeaveGroup;
    if (!actionHandler) {
      setGroupActionError("Chức năng này chưa sẵn sàng. Vui lòng thử lại sau.");
      return;
    }

    setIsSubmittingGroupAction(true);
    setGroupActionError(null);
    setError(null);
    const result = await actionHandler(conversation.id);
    if (result.error) {
      setGroupActionError(result.error);
      setIsSubmittingGroupAction(false);
      return;
    }
    setIsSubmittingGroupAction(false);
    setPendingGroupAction(null);
    onClose();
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
            theme: data.theme as ConversationPreferences["theme"],
            emoji: data.emoji as string,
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
      setGroupAdminState({
        conversationId: conversation.id,
        isAdmin: Boolean(data?.some((member) => member.user_id === currentUserId && member.role === "admin")),
      });
        if (!data?.length) {
          setMemberProfiles({ conversationId: conversation.id, profiles: [] });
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
          setMemberProfiles({ conversationId: conversation.id, profiles: sortedProfiles });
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
    const next = { ...preferences, ...patch };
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

  async function saveName() {
    if (conversation.kind === "group" && !isGroupAdmin) {
      setError("Chỉ quản trị viên mới có thể đổi tên hoặc ảnh nhóm.");
      return;
    }
    const cleanName = draftName.trim();
    const maxLength = conversation.kind === "group" ? 80 : 40;
    if (cleanName.length < 2 || cleanName.length > maxLength) {
      setError(conversation.kind === "group"
        ? "Tên nhóm cần dài từ 2 đến 80 ký tự."
        : "Biệt danh cần dài từ 2 đến 40 ký tự.");
      return;
    }
    setIsSavingName(true);
    setError(null);
    try {
      if (conversation.kind === "group") {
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
      }
      setNotice("Đã lưu tên đoạn chat.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Không lưu được tên đoạn chat.");
    } finally {
      setIsSavingName(false);
    }
  }

  async function changePhoto(file: File) {
    if (conversation.kind === "group" && !isGroupAdmin) {
      setError("Chỉ quản trị viên mới có thể đổi tên hoặc ảnh nhóm.");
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
    try {
      const { error: uploadError } = await client.storage
        .from(CHAT_ATTACHMENT_BUCKET)
        .upload(path, file, { contentType: file.type, upsert: false });
      if (uploadError) throw uploadError;

      const { data: signed, error: signedError } = await client.storage
        .from(CHAT_ATTACHMENT_BUCKET)
        .createSignedUrl(path, 60 * 60);
      if (signedError || !signed?.signedUrl) throw signedError ?? new Error("Không tạo được liên kết ảnh.");

      if (conversation.kind === "group") {
        const { error: updateError } = await client.rpc("update_conversation_profile", {
          p_conversation_id: conversation.id,
          p_title: null,
          p_avatar_path: path,
          p_clear_avatar: false,
        });
        if (updateError) throw updateError;
        onConversationChange({ avatar_path: path, avatar_url: signed.signedUrl });
      } else {
        const saved = await savePreferences({ avatar_path: path, avatar_url: signed.signedUrl });
        if (!saved) throw new Error("Không lưu được ảnh đại diện riêng.");
        onConversationChange({ avatar_path: path, avatar_url: signed.signedUrl });
      }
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
  const sharedAttachments = useMemo(
    () => messages.flatMap((message) =>
      (message.attachments ?? []).map((attachment) => ({ attachment, messageId: message.id })),
    ),
    [messages],
  );
  const mediaItems = sharedAttachments.filter(({ attachment }) =>
    attachment.file_kind === "image" || attachment.file_kind === "video",
  );
  const fileItems = sharedAttachments.filter(({ attachment }) =>
    attachment.file_kind !== "image" && attachment.file_kind !== "video",
  );
  const sharedLinks = useMemo(() => {
    const linkPattern = /(https?:\/\/[^\s<>"{}|\\^`[\]]+|www\.[^\s<>"{}|\\^`[\]]+)/gi;
    return messages.flatMap((message) => {
      const links = message.body.match(linkPattern) ?? [];
      return links.map((url) => ({ url, messageId: message.id }));
    });
  }, [messages]);
  const activeItems: Array<{ messageId: string; label: string; attachment?: ChatAttachment; url?: string }> =
    sharedTab === "media"
      ? mediaItems.map(({ attachment, messageId }) => ({
          attachment,
          messageId,
          label: attachment.file_name,
        }))
      : sharedTab === "files"
        ? fileItems.map(({ attachment, messageId }) => ({
            attachment,
            messageId,
            label: attachment.file_name,
          }))
        : sharedLinks.map(({ url, messageId }) => ({ url, messageId, label: url }));
  const displayName = conversation.kind === "group"
    ? conversation.title ?? "Nhóm trò chuyện"
    : preferences.nickname || conversation.participant.display_name;
  const displayAvatar = preferences.avatar_url || conversation.avatar_url || conversation.participant.avatar_url;

  return (
    <aside
      aria-label="Thông tin và tùy chỉnh đoạn chat"
      className="absolute inset-y-0 right-0 z-30 flex w-full max-w-[360px] flex-col border-l border-[var(--border-subtle)] bg-[var(--surface-panel)] shadow-2xl sm:inset-y-3 sm:right-3 sm:rounded-2xl sm:border"
    >
      <header className="flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3">
        <h2 className="text-base font-semibold text-[var(--foreground)]">Thông tin đoạn chat</h2>
        <button
          aria-label="Đóng thông tin đoạn chat"
          className="grid size-10 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"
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
            isGroup={conversation.kind === "group"}
            memberCount={conversation.memberCount ?? members.length}
            members={members}
            profile={{ ...conversation.participant, display_name: displayName, avatar_url: displayAvatar }}
          />
          <h3 className="mt-3 max-w-full truncate text-lg font-bold text-[var(--foreground)]">{displayName}</h3>
          <div className="mt-5 flex gap-5">
            <button
              className="flex w-20 flex-col items-center gap-2 text-xs text-[var(--text-secondary)] hover:text-[var(--foreground)]"
              onClick={() => void savePreferences({ muted: !preferences.muted })}
              type="button"
            >
              <span className="grid size-12 place-items-center rounded-full bg-[var(--surface-elevated)]">
                <Icon className="size-5" name={preferences.muted ? "bell" : "volume"} />
              </span>
              <span>{preferences.muted ? "Bật thông báo" : "Tắt thông báo"}</span>
            </button>
            <button
              className="flex w-20 flex-col items-center gap-2 text-xs text-[var(--text-secondary)] hover:text-[var(--foreground)]"
              onClick={() => setIsSearchOpen(true)}
              type="button"
            >
              <span className="grid size-12 place-items-center rounded-full bg-[var(--surface-elevated)]">
                <Icon className="size-5" name="search" />
              </span>
              <span>Tìm tin nhắn</span>
            </button>
          </div>
        </div>

        <div className="space-y-1">
          <details className="group/details border-b border-[var(--border-subtle)] py-2" open>
            <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between font-semibold text-[var(--foreground)]">
              <span>Tùy chỉnh đoạn chat</span>
              <Icon className="size-4 rotate-90 transition-transform group-open/details:rotate-[270deg]" name="chevron" />
            </summary>
            <div className="space-y-2 pb-3">
              <div className="flex items-center gap-2">
                <Icon className="size-5 shrink-0 text-[var(--text-secondary)]" name="edit" />
                <input
                  aria-label={conversation.kind === "group" ? "Tên đoạn chat" : "Biệt danh trong đoạn chat"}
                  className="min-w-0 flex-1 rounded-lg bg-[var(--surface-input)] px-3 py-2 text-sm text-[var(--foreground)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                  disabled={isGroupDissolved || (conversation.kind === "group" && !isGroupAdmin)}
                  maxLength={conversation.kind === "group" ? 80 : 40}
                  onChange={(event) => setDraftName(event.target.value)}
                  value={draftName}
                />
                <button
                  aria-label={conversation.kind === "group" ? "Lưu tên nhóm" : "Lưu biệt danh"}
                  className="rounded-lg px-2 py-2 text-sm font-medium text-[var(--accent)] hover:bg-[var(--surface-elevated)] disabled:opacity-50"
                  disabled={isGroupDissolved || isSavingName || (conversation.kind === "group" && !isGroupAdmin) || draftName.trim() === (conversation.kind === "group" ? conversation.title : preferences.nickname)}
                  onClick={() => void saveName()}
                  type="button"
                >
                  {isSavingName ? "…" : "Lưu"}
                </button>
              </div>
              <button
                className="flex min-h-11 w-full items-center gap-3 rounded-lg px-2 text-left text-sm font-medium text-[var(--foreground)] hover:bg-[var(--surface-elevated)] disabled:opacity-50"
                disabled={isGroupDissolved || isUploadingPhoto || (conversation.kind === "group" && !isGroupAdmin)}
                onClick={() => photoInputRef.current?.click()}
                type="button"
              >
                <Icon className="size-5 text-[var(--text-secondary)]" name="image" />
                {isUploadingPhoto ? "Đang tải ảnh…" : "Thay đổi ảnh"}
              </button>
              {isGroupDissolved ? (
                <p className="px-2 text-xs leading-5 text-[var(--text-secondary)]">Nhóm đã bị giải tán, không thể chỉnh sửa thông tin.</p>
              ) : conversation.kind === "group" && !isGroupAdmin ? (
                <p className="px-2 text-xs leading-5 text-[var(--text-secondary)]">Chỉ quản trị viên được sửa tên và ảnh nhóm.</p>
              ) : null}
              <input
                accept="image/*"
                className="hidden"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  if (file) void changePhoto(file);
                  event.currentTarget.value = "";
                }}
                ref={photoInputRef}
                type="file"
              />
              <div className="flex items-center gap-3 px-2 py-2">
                <Icon className="size-5 shrink-0 text-[var(--accent)]" name="appearance" />
                <span className="text-sm font-medium text-[var(--foreground)]">Đổi chủ đề</span>
              </div>
              <div aria-label="Màu chủ đề" className="flex flex-wrap gap-3 px-2">
                {THEMES.map((theme) => (
                  <button
                    aria-label={theme.label}
                    aria-pressed={preferences.theme === theme.id}
                    className={`grid size-9 place-items-center rounded-full ring-offset-2 ring-offset-[var(--surface-panel)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${preferences.theme === theme.id ? "ring-2 ring-[var(--foreground)]" : ""}`}
                    key={theme.id}
                    onClick={() => void savePreferences({ theme: theme.id })}
                    style={{ backgroundColor: theme.color }}
                    title={theme.label}
                    type="button"
                  >
                    {preferences.theme === theme.id ? <Icon className="size-4 text-white" name="check" /> : null}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-3 px-2 py-2">
                <span aria-hidden="true" className="text-lg">{preferences.emoji}</span>
                <span className="text-sm font-medium text-[var(--foreground)]">Biểu tượng cảm xúc</span>
              </div>
              <div className="flex flex-wrap gap-2 px-2">
                {CHAT_EMOJIS.map((emoji) => (
                  <button
                    aria-label={`Chọn ${emoji} làm biểu tượng`}
                    aria-pressed={preferences.emoji === emoji}
                    className={`grid size-9 place-items-center rounded-lg text-lg hover:bg-[var(--surface-elevated)] ${preferences.emoji === emoji ? "bg-[var(--active-surface)] ring-1 ring-[var(--accent)]" : ""}`}
                    key={emoji}
                    onClick={() => void savePreferences({ emoji })}
                    type="button"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </div>
          </details>

          <details className="group/details border-b border-[var(--border-subtle)] py-2">
            <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between font-semibold text-[var(--foreground)]">
              <span>Thành viên trong đoạn chat</span>
              <Icon className="size-4 rotate-90 transition-transform group-open/details:rotate-[270deg]" name="chevron" />
            </summary>
            <div className="space-y-2 pb-3">
              {members.map((member) => {
                const presence = getPresenceForUser(presenceByUserId, presenceSynced, member.id);
                return (
                  <div className="flex min-w-0 items-center gap-3 px-2 py-1" key={member.id}>
                    <ProfileAvatar className="size-9 text-xs" profile={member} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-[var(--foreground)]">{member.display_name}</span>
                      {presence.status !== "unknown" ? (
                        <PresenceLabel
                          className="mt-0.5 block truncate text-xs text-[var(--text-secondary)]"
                          presence={presence}
                          showTitle
                        />
                      ) : null}
                    </span>
                    {member.id === currentUserId ? <span className="text-xs text-[var(--text-secondary)]">Bạn</span> : null}
                  </div>
                );
              })}
            </div>
          </details>

          <details className="group/details border-b border-[var(--border-subtle)] py-2" open>
            <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between font-semibold text-[var(--foreground)]">
              <span>File phương tiện, file và liên kết</span>
              <Icon className="size-4 rotate-90 transition-transform group-open/details:rotate-[270deg]" name="chevron" />
            </summary>
            <div className="flex gap-1 border-b border-[var(--border-subtle)] pb-2">
              {([
                ["media", "Ảnh"],
                ["files", "File"],
                ["links", "Liên kết"],
              ] as const).map(([tab, label]) => (
                <button
                  aria-pressed={sharedTab === tab}
                  className={`flex-1 rounded-lg px-2 py-2 text-xs font-medium ${sharedTab === tab ? "bg-[var(--active-surface)] text-[var(--foreground)]" : "text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)]"}`}
                  key={tab}
                  onClick={() => setSharedTab(tab)}
                  type="button"
                >
                  {label}
                </button>
              ))}
            </div>
            {activeItems.length ? (
              <div className="max-h-60 space-y-1 overflow-y-auto pt-2">
                {activeItems.map((item, index) => {
                  const content = (
                    <>
                      <Icon
                        className="size-4 shrink-0 text-[var(--text-secondary)]"
                        name={item.attachment
                          ? item.attachment.file_kind === "image" || item.attachment.file_kind === "video"
                            ? "image"
                            : "file"
                          : "link"}
                      />
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    </>
                  );
                  return item.url ? (
                    <a
                      className="flex min-h-10 min-w-0 items-center gap-2 rounded-lg px-2 text-xs text-[var(--foreground)] hover:bg-[var(--surface-elevated)]"
                      href={item.url.startsWith("www.") ? `https://${item.url}` : item.url}
                      key={`${item.messageId}:${index}`}
                      rel="noreferrer"
                      target="_blank"
                      title={item.label}
                    >
                      {content}
                    </a>
                  ) : (
                    <button
                      className="flex min-h-10 w-full min-w-0 items-center gap-2 rounded-lg px-2 text-left text-xs text-[var(--foreground)] hover:bg-[var(--surface-elevated)]"
                      key={`${item.messageId}:${index}`}
                      onClick={() => onNavigateToMessage(item.messageId)}
                      title={item.label}
                      type="button"
                    >
                      {content}
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="px-2 py-4 text-xs text-[var(--text-secondary)]">Chưa có nội dung được chia sẻ.</p>
            )}
          </details>

          <details className="group/details border-b border-[var(--border-subtle)] py-2">
            <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between font-semibold text-[var(--foreground)]">
              <span>Quyền riêng tư và hỗ trợ</span>
              <Icon className="size-4 rotate-90 transition-transform group-open/details:rotate-[270deg]" name="chevron" />
            </summary>
            <p className="px-2 pb-3 text-xs leading-5 text-[var(--text-secondary)]">
              Cuộc gọi và nội dung chat chỉ dành cho thành viên của đoạn chat. Cài đặt tắt thông báo được lưu riêng cho tài khoản này.
            </p>
          </details>
          {conversation.kind === "group" ? (
            <div className="pt-2">
              <button
                className="flex min-h-12 w-full items-center gap-3 rounded-xl px-2 text-left text-sm font-semibold text-[var(--status-error)] transition-colors hover:bg-[var(--status-error)]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50"
                disabled={isSubmittingGroupAction}
                onClick={() => {
                  setGroupActionError(null);
                  setPendingGroupAction(isGroupCreator ? "delete" : "leave");
                }}
                type="button"
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--status-error)]/12">
                  <Icon className="size-4" name={isGroupCreator ? "trash" : "logout"} />
                </span>
                <span>{isGroupCreator ? "Giải tán nhóm" : "Rời nhóm"}</span>
              </button>
            </div>
          ) : null}
        </div>
        {isSearchOpen ? (
          <div className="mt-4">
            <label className="sr-only" htmlFor="conversation-search">Tìm trong tin nhắn</label>
            <input
              autoFocus
              className="w-full rounded-lg bg-[var(--surface-input)] px-3 py-2 text-sm text-[var(--foreground)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              id="conversation-search"
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Tìm trong tin nhắn…"
              value={search}
            />
            <div className="mt-2 max-h-40 space-y-1 overflow-y-auto">
              {matchingMessages.map((message) => (
                <button
                  className="block w-full truncate rounded-lg px-2 py-2 text-left text-xs text-[var(--foreground)] hover:bg-[var(--surface-elevated)]"
                  key={message.id}
                  onClick={() => onNavigateToMessage(message.id)}
                  type="button"
                >
                  {message.body}
                </button>
              ))}
              {matchingMessages.length === 0 ? <p className="px-2 py-2 text-xs text-[var(--text-secondary)]">Không tìm thấy tin nhắn.</p> : null}
            </div>
          </div>
        ) : null}
        {error ? <p className="mt-3 text-xs text-[var(--status-error)]" role="alert">{error}</p> : null}
        {notice ? <p className="mt-3 text-xs text-[var(--status-success)]" role="status">{notice}</p> : null}
        {pendingGroupAction ? (
          <div
            className="fixed inset-0 z-[110] flex items-center justify-center bg-black/65 p-4"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !isSubmittingGroupAction) {
                setPendingGroupAction(null);
                setGroupActionError(null);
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
                  <Icon className="size-5" name={pendingGroupAction === "delete" ? "trash" : "logout"} />
                </span>
                <div className="min-w-0 flex-1">
                  <h3 className="text-base font-semibold leading-6 text-[var(--foreground)]" id="group-action-confirm-title">
                    {pendingGroupAction === "delete"
                      ? "Bạn có chắc chắn muốn giải tán nhóm?"
                      : "Bạn có chắc chắn muốn rời nhóm?"}
                  </h3>
                  <p className="mt-1.5 text-sm leading-5 text-[var(--text-secondary)]" id="group-action-confirm-desc">
                    {pendingGroupAction === "delete"
                      ? `Nhóm "${displayName}" cùng toàn bộ tin nhắn và tệp đính kèm sẽ bị xóa vĩnh viễn cho tất cả thành viên.`
                      : `Bạn sẽ rời khỏi nhóm "${displayName}" và không còn nhận tin nhắn mới trừ khi được thêm lại.`}
                  </p>
                </div>
              </div>
              {groupActionError ? (
                <p className="mt-3 rounded-lg bg-[var(--status-error)]/12 px-3 py-2 text-xs text-[var(--status-error)]" role="alert">
                  {groupActionError}
                </p>
              ) : null}
              <div className="mt-5 flex items-center justify-end gap-2">
                <button
                  className="min-h-10 rounded-xl bg-[var(--surface-elevated)] px-4 text-sm font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--surface-input)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50"
                  disabled={isSubmittingGroupAction}
                  onClick={() => {
                    setPendingGroupAction(null);
                    setGroupActionError(null);
                  }}
                  type="button"
                >
                  Hủy
                </button>
                <button
                  className="min-h-10 rounded-xl bg-[var(--status-error)] px-4 text-sm font-semibold text-white transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-55"
                  disabled={isSubmittingGroupAction}
                  onClick={() => void handleConfirmGroupAction()}
                  type="button"
                >
                  {isSubmittingGroupAction
                    ? "Đang xử lý…"
                    : pendingGroupAction === "delete"
                      ? "Xác nhận giải tán"
                      : "Xác nhận rời nhóm"}
                </button>
              </div>
            </section>
          </div>
        ) : null}
      </div>
    </aside>
  );
}
