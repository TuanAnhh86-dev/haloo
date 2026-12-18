"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { LocalizedText } from "@/components/common/localized-text";
import { useAnimatedClose } from "@/hooks/use-animated-close";
import { describeSupabaseError } from "@/lib/chat/chat-utils";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import { createClient } from "@/lib/supabase/client";
import type { ChatMessage, UserProfile } from "@/types/chat";

export function AddGroupMembersDialog({
  isOpen,
  conversationId,
  conversationTitle,
  currentUserId,
  existingMemberIds,
  pendingRequestUserIds = [],
  requireMemberApproval = false,
  isGroupAdmin = false,
  recentContacts = [],
  onAdded,
  onRequested,
  onClose,
}: {
  isOpen: boolean;
  conversationId: string;
  conversationTitle: string;
  currentUserId: string;
  existingMemberIds: string[];
  pendingRequestUserIds?: string[];
  requireMemberApproval?: boolean;
  isGroupAdmin?: boolean;
  recentContacts?: UserProfile[];
  onAdded: (addedProfiles: UserProfile[], systemMessage?: ChatMessage | null) => void;
  onRequested?: (requestedCount: number, alreadyPendingCount: number) => void;
  onClose: () => void;
}) {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [allProfiles, setAllProfiles] = useState<UserProfile[]>([]);
  const [isLoadingProfiles, setIsLoadingProfiles] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const existingMemberSet = useMemo(() => new Set(existingMemberIds), [existingMemberIds]);
  const pendingRequestSet = useMemo(() => new Set(pendingRequestUserIds), [pendingRequestUserIds]);
  const requiresApprovalForActor = requireMemberApproval && !isGroupAdmin;

  const resetDialogState = useCallback(() => {
    setSearchQuery("");
    setSelectedUserIds([]);
    setError(null);
  }, []);

  const handleCloseAfterFinish = useCallback(() => {
    resetDialogState();
    onClose();
  }, [onClose, resetDialogState]);

  const { isClosing, closeWithAnimation: handleClose } = useAnimatedClose(handleCloseAfterFinish, isOpen);

  useEffect(() => {
    if (!isOpen || !currentUserId) return;
    const client = createClient();
    if (!client) return;

    let active = true;
    void Promise.resolve().then(async () => {
      if (!active) return;
      setIsLoadingProfiles(true);
      setError(null);

      const { data, error: fetchError } = await client
        .from("profiles")
        .select("id, username, display_name, avatar_url")
        .neq("id", currentUserId)
        .order("display_name", { ascending: true })
        .limit(200);

      if (!active) return;
      setIsLoadingProfiles(false);
      if (fetchError) {
        setError(describeSupabaseError(fetchError));
        return;
      }
      setAllProfiles((data ?? []) as UserProfile[]);
    });

    return () => {
      active = false;
    };
  }, [currentUserId, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !isSubmitting) {
        handleClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleClose, isOpen, isSubmitting]);

  const mergedContacts = useMemo(() => {
    const byId = new Map<string, UserProfile>();
    for (const contact of recentContacts) {
      if (contact.id && contact.id !== currentUserId) {
        byId.set(contact.id, contact);
      }
    }
    for (const profile of allProfiles) {
      if (profile.id && profile.id !== currentUserId) {
        byId.set(profile.id, profile);
      }
    }
    return [...byId.values()].sort((a, b) =>
      a.display_name.localeCompare(b.display_name, "vi"),
    );
  }, [allProfiles, currentUserId, recentContacts]);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredContacts = useMemo(() => {
    if (!normalizedQuery) return mergedContacts;
    return mergedContacts.filter(
      (contact) =>
        contact.display_name.toLowerCase().includes(normalizedQuery) ||
        contact.username?.toLowerCase().includes(normalizedQuery),
    );
  }, [mergedContacts, normalizedQuery]);

  const profilesById = useMemo(
    () => new Map(mergedContacts.map((profile) => [profile.id, profile])),
    [mergedContacts],
  );

  function toggleSelection(userId: string) {
    if (existingMemberSet.has(userId) || pendingRequestSet.has(userId) || isSubmitting) return;
    setSelectedUserIds((current) =>
      current.includes(userId)
        ? current.filter((id) => id !== userId)
        : [...current, userId],
    );
  }

  async function handleSubmit() {
    if (selectedUserIds.length === 0 || isSubmitting) return;
    const client = createClient();
    if (!client) {
      setError(translateCurrentUiText("Chưa kết nối được Supabase. Vui lòng tải lại trang."));
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      const { data, error: rpcError } = await client.rpc("add_group_members", {
        p_conversation_id: conversationId,
        p_user_ids: selectedUserIds,
      });

      if (rpcError) {
        if (rpcError.code === "42883" || rpcError.code === "PGRST202") {
          // Graceful fallback if PostgREST schema cache is stale or older DB only allows direct RLS insert
          const candidateIds = selectedUserIds.filter((id) => !existingMemberSet.has(id) && id !== currentUserId);
          if (requiresApprovalForActor) {
            const { error: requestInsertError } = await client
              .from("group_join_requests")
              .insert(
                candidateIds.map((targetId) => ({
                  conversation_id: conversationId,
                  target_user_id: targetId,
                  invited_by: currentUserId,
                  status: "pending",
                })),
              );
            if (!requestInsertError) {
              onRequested?.(candidateIds.length, 0);
              resetDialogState();
              onClose();
              return;
            }
          } else {
            const { error: memberInsertError } = await client
              .from("conversation_members")
              .insert(
                candidateIds.map((targetId) => ({
                  conversation_id: conversationId,
                  user_id: targetId,
                  role: "member",
                })),
              );
            if (!memberInsertError) {
              const addedProfiles = candidateIds
                .map((id) => profilesById.get(id))
                .filter((profile): profile is UserProfile => Boolean(profile));
              const { data: actorProfile } = await client
                .from("profiles")
                .select("display_name")
                .eq("id", currentUserId)
                .maybeSingle();
              const actorName = actorProfile?.display_name?.trim() || translateCurrentUiText("Thành viên");
              const addedNames = addedProfiles.map((p) => p.display_name);
              const summaryNames =
                addedNames.length <= 3
                  ? addedNames.join(", ")
                  : `${addedNames[0]}, ${addedNames[1]} và ${addedNames.length - 2} người khác`;
              let createdNotice: ChatMessage | null = null;
              if (summaryNames) {
                const { data: noticeRow } = await client
                  .from("messages")
                  .insert({
                    conversation_id: conversationId,
                    sender_id: null,
                    client_message_id: crypto.randomUUID(),
                    body: `${actorName} đã thêm ${summaryNames} vào nhóm`,
                  })
                  .select("*")
                  .maybeSingle();
                if (noticeRow) {
                  createdNotice = noticeRow as ChatMessage;
                }
              }
              onAdded(addedProfiles, createdNotice);
              resetDialogState();
              onClose();
              return;
            }
          }
          setError(translateCurrentUiText("Cơ sở dữ liệu chưa cập nhật hàm thêm thành viên. Hãy chạy migration mới."));
          return;
        }
        if (/blocked/i.test(rpcError.message ?? "")) {
          setError(translateCurrentUiText("Không thể thêm người dùng đang bị chặn vào nhóm."));
          return;
        }
        if (/admin/i.test(rpcError.message ?? "")) {
          setError(translateCurrentUiText("Chỉ quản trị viên mới có thể thêm thành viên vào nhóm."));
          return;
        }
        setError(describeSupabaseError(rpcError));
        return;
      }

      const payload = (data && typeof data === "object" ? data : {}) as {
        mode?: unknown;
        added_user_ids?: unknown;
        requested_user_ids?: unknown;
        already_pending_user_ids?: unknown;
        message?: unknown;
      };
      if (payload.mode === "pending_approval") {
        const requestedIds = Array.isArray(payload.requested_user_ids)
          ? payload.requested_user_ids.filter((id): id is string => typeof id === "string")
          : [];
        const alreadyPendingIds = Array.isArray(payload.already_pending_user_ids)
          ? payload.already_pending_user_ids.filter((id): id is string => typeof id === "string")
          : [];
        onRequested?.(requestedIds.length, alreadyPendingIds.length);
        resetDialogState();
        onClose();
        return;
      }

      const addedIds = Array.isArray(payload.added_user_ids)
        ? payload.added_user_ids.filter((id): id is string => typeof id === "string")
        : selectedUserIds;
      const addedProfiles = addedIds
        .map((id) => profilesById.get(id))
        .filter((profile): profile is UserProfile => Boolean(profile));
      const systemMessage =
        payload.message && typeof payload.message === "object"
          ? (payload.message as ChatMessage)
          : null;

      onAdded(addedProfiles, systemMessage);
      resetDialogState();
      onClose();
    } catch (caught) {
      setError(describeSupabaseError(caught));
    } finally {
      setIsSubmitting(false);
    }
  }

  if (!isOpen) return null;

  return (
    <div
      className="motion-overlay fixed inset-0 z-[105] flex items-center justify-center bg-[var(--overlay-backdrop)] p-3 backdrop-blur-sm sm:p-5"
      data-motion-closing={isClosing || undefined}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isSubmitting) {
          handleClose();
        }
      }}
      role="presentation"
    >
      <section
        aria-labelledby="add-group-members-title"
        aria-modal="true"
        className="flex max-h-[min(88dvh,640px)] w-full max-w-[440px] flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--foreground)] shadow-[var(--shadow-card)]"
        data-motion-closing={isClosing || undefined}
        role="dialog"
      >
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-base font-semibold text-[var(--foreground)]" id="add-group-members-title">
              <LocalizedText text={"Thêm thành viên"} />
            </h2>
            <p className="truncate text-xs text-[var(--text-secondary)]">{conversationTitle}</p>
          </div>
          <button
            aria-label={translateCurrentUiText("Đóng")}
            className="grid size-9 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            disabled={isSubmitting}
            onClick={handleClose}
            type="button"
          >
            <Icon className="size-4" name="close" />
          </button>
        </header>

        <div className="border-b border-[var(--border-subtle)] px-4 py-3">
          <div className="flex h-10 items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3.5 text-[var(--text-secondary)]">
            <Icon className="size-4 shrink-0" name="search" />
            <label className="sr-only" htmlFor="add-member-search-input">
              <LocalizedText text={"Tìm theo tên hoặc username"} />
            </label>
            <input
              autoFocus
              className="min-w-0 flex-1 bg-transparent text-sm text-[var(--foreground)] outline-none placeholder:text-[var(--text-muted)]"
              id="add-member-search-input"
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder={translateCurrentUiText("Tìm theo tên hoặc username")}
              value={searchQuery}
            />
            {searchQuery ? (
              <button
                aria-label={translateCurrentUiText("Xóa tìm kiếm")}
                className="grid size-6 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                onClick={() => setSearchQuery("")}
                type="button"
              >
                <Icon className="size-3.5" name="close" />
              </button>
            ) : null}
          </div>

          {selectedUserIds.length > 0 ? (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {selectedUserIds.map((userId) => {
                const profile = profilesById.get(userId);
                if (!profile) return null;
                return (
                  <button
                    className="inline-flex max-w-[180px] items-center gap-1.5 rounded-full bg-[var(--accent)]/15 px-2.5 py-1 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]/25"
                    key={userId}
                    onClick={() => toggleSelection(userId)}
                    type="button"
                  >
                    <span className="truncate">{profile.display_name}</span>
                    <Icon className="size-3 shrink-0 text-[var(--text-secondary)]" name="close" />
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        <div className="chat-scrollbar min-h-0 flex-1 overflow-y-auto px-3 py-2">
          {isLoadingProfiles ? (
            <div className="py-10 text-center text-sm text-[var(--text-secondary)]">
              <LocalizedText text={"Đang tải…"} />
            </div>
          ) : filteredContacts.length === 0 ? (
            <div className="py-10 text-center text-sm text-[var(--text-secondary)]">
              <LocalizedText text={"Không tìm thấy người dùng phù hợp."} />
            </div>
          ) : (
            <div className="space-y-1">
              {filteredContacts.map((contact) => {
                const alreadyJoined = existingMemberSet.has(contact.id);
                const alreadyPending = !alreadyJoined && pendingRequestSet.has(contact.id);
                const isDisabledRow = alreadyJoined || alreadyPending;
                const isSelected = selectedUserIds.includes(contact.id);
                return (
                  <button
                    aria-pressed={isDisabledRow ? undefined : isSelected}
                    className={`flex min-h-[54px] w-full min-w-0 items-center gap-3 rounded-xl px-2.5 py-1.5 text-left transition-colors ${
                      isDisabledRow
                        ? "cursor-default opacity-65"
                        : isSelected
                          ? "bg-[var(--active-surface)]"
                          : "hover:bg-[var(--surface-elevated)]"
                    } focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]`}
                    disabled={isDisabledRow || isSubmitting}
                    key={contact.id}
                    onClick={() => toggleSelection(contact.id)}
                    type="button"
                  >
                    <ProfileAvatar className="size-9 shrink-0 text-xs" profile={contact} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-[var(--foreground)]">
                        {contact.display_name}
                      </span>
                      {contact.username ? (
                        <span className="block truncate text-xs text-[var(--text-secondary)]">
                          @{contact.username}
                        </span>
                      ) : null}
                    </span>
                    {alreadyJoined ? (
                      <span className="shrink-0 rounded-full bg-[var(--surface-elevated)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                        <LocalizedText text={"Đã tham gia"} />
                      </span>
                    ) : alreadyPending ? (
                      <span className="shrink-0 rounded-full bg-[var(--accent)]/15 px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                        <LocalizedText text={"Chờ duyệt"} />
                      </span>
                    ) : (
                      <span
                        className={`grid size-5 shrink-0 place-items-center rounded-full border transition-colors ${
                          isSelected
                            ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-foreground)]"
                            : "border-[var(--border-strong)] bg-transparent"
                        }`}
                      >
                        {isSelected ? <Icon className="size-3" name="check" /> : null}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {requiresApprovalForActor ? (
          <p className="border-t border-[var(--border-subtle)] bg-[var(--surface-elevated)]/60 px-4 py-2 text-xs text-[var(--text-secondary)]">
            <LocalizedText text={"Nhóm đang bật duyệt thành viên: lời mời sẽ cần quản trị viên phê duyệt"} />
          </p>
        ) : null}

        {error ? (
          <p className="border-t border-[var(--border-subtle)] bg-[var(--status-error)]/10 px-4 py-2 text-xs text-[var(--status-error)]" role="alert">
            {error}
          </p>
        ) : null}

        <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border-subtle)] px-4 py-3">
          <button
            className="min-h-9 rounded-xl bg-[var(--surface-elevated)] px-4 text-sm font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50"
            disabled={isSubmitting}
            onClick={handleClose}
            type="button"
          >
            <LocalizedText text={"Hủy"} />
          </button>
          <button
            className="min-h-9 rounded-xl bg-[var(--accent-strong)] px-4 text-sm font-semibold text-[var(--accent-foreground)] transition-opacity hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:cursor-not-allowed disabled:opacity-50"
            disabled={selectedUserIds.length === 0 || isSubmitting}
            onClick={() => void handleSubmit()}
            type="button"
          >
            {isSubmitting
              ? translateCurrentUiText("Đang thêm…")
              : `${translateCurrentUiText(requiresApprovalForActor ? "Gửi yêu cầu duyệt" : "Thêm thành viên")}${selectedUserIds.length > 0 ? ` (${selectedUserIds.length})` : ""}`}
          </button>
        </footer>
      </section>
    </div>
  );
}
