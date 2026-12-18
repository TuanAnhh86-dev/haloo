"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { useAnimatedClose } from "@/hooks/use-animated-close";
import { createClient } from "@/lib/supabase/client";
import { describeSupabaseError } from "@/lib/chat/chat-utils";
import type { Conversation, UserProfile } from "@/types/chat";
import { LocalizedText } from "@/components/common/localized-text";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";

const AVATAR_BUCKET = "haloo-profile-avatars";
const IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export function CreateGroupDialog({
  isOpen,
  onClose,
  currentUserId,
  conversations,
  onGroupCreated,
}: {
  isOpen: boolean;
  onClose: () => void;
  currentUserId: string | null;
  conversations: Conversation[];
  onGroupCreated: (conversationId: string) => void;
}) {
  const [groupName, setGroupName] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState<string | null>(null);
  const [allProfiles, setAllProfiles] = useState<UserProfile[]>([]);
  const [isLoadingProfiles, setIsLoadingProfiles] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const { isClosing, closeWithAnimation } = useAnimatedClose(onClose, isOpen);

  // Extract recent contacts from direct conversations
  const recentContacts = useMemo(() => {
    const list: UserProfile[] = [];
    const seen = new Set<string>();
    for (const conv of conversations) {
      if (conv.kind === "direct" && conv.participant && !seen.has(conv.participant.id)) {
        seen.add(conv.participant.id);
        list.push(conv.participant);
      }
    }
    return list;
  }, [conversations]);

  // Load directory profiles when dialog opens
  useEffect(() => {
    if (!isOpen || !currentUserId) return;

    let isActive = true;
    const client = createClient();
    if (!client) return;

    void (async () => {
      setIsLoadingProfiles(true);
      const { data, error: queryError } = await client
        .from("profiles")
        .select("id, username, display_name, avatar_url")
        .neq("id", currentUserId)
        .order("display_name", { ascending: true })
        .limit(100);

      if (!isActive) return;
      setIsLoadingProfiles(false);
      if (queryError) {
        if (process.env.NODE_ENV === "development") {
          console.warn("[group-dialog] failed to load directory profiles", queryError);
        }
        return;
      }
      if (data) {
        setAllProfiles(data as UserProfile[]);
      }
    })();

    return () => {
      isActive = false;
    };
  }, [isOpen, currentUserId]);

  const handleClose = useCallback(() => {
    if (isSubmitting) return;
    setGroupName("");
    setSearchQuery("");
    setSelectedUserIds([]);
    if (avatarPreviewUrl) URL.revokeObjectURL(avatarPreviewUrl);
    setAvatarFile(null);
    setAvatarPreviewUrl(null);
    setError(null);
    setIsSubmitting(false);
    closeWithAnimation();
  }, [isSubmitting, avatarPreviewUrl, closeWithAnimation]);

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !isSubmitting) handleClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, isSubmitting, handleClose]);

  // Clean up object URL when component unmounts
  useEffect(() => {
    return () => {
      if (avatarPreviewUrl) URL.revokeObjectURL(avatarPreviewUrl);
    };
  }, [avatarPreviewUrl]);

  // Filter contacts by search query
  const normalizedQuery = searchQuery.trim().toLowerCase();

  // Filtered recent contacts
  const filteredRecentContacts = useMemo(() => {
    if (!normalizedQuery) return recentContacts;
    return recentContacts.filter(
      (contact) =>
        contact.display_name.toLowerCase().includes(normalizedQuery) ||
        contact.username?.toLowerCase().includes(normalizedQuery),
    );
  }, [recentContacts, normalizedQuery]);

  // Other contacts (excluding those already in recent contacts)
  const otherContacts = useMemo(() => {
    const recentIds = new Set(recentContacts.map((c) => c.id));
    const list = allProfiles.filter((p) => !recentIds.has(p.id));
    if (!normalizedQuery) return list;
    return list.filter(
      (contact) =>
        contact.display_name.toLowerCase().includes(normalizedQuery) ||
        contact.username?.toLowerCase().includes(normalizedQuery),
    );
  }, [allProfiles, recentContacts, normalizedQuery]);

  // Group other contacts alphabetically
  const groupedOtherContacts = useMemo(() => {
    const map = new Map<string, UserProfile[]>();
    for (const contact of otherContacts) {
      const firstLetter =
        contact.display_name.trim().charAt(0).toLocaleUpperCase("vi") || "#";
      const existing = map.get(firstLetter) ?? [];
      map.set(firstLetter, [...existing, contact]);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b, "vi"));
  }, [otherContacts]);

  function toggleUserSelection(userId: string) {
    setSelectedUserIds((current) =>
      current.includes(userId)
        ? current.filter((id) => id !== userId)
        : [...current, userId],
    );
  }

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;

    const extension = IMAGE_TYPES[file.type];
    if (!extension || file.size > 5 * 1024 * 1024) {
      setError("Chọn ảnh JPG, PNG hoặc WebP nhỏ hơn 5 MB.");
      return;
    }
    setError(null);
    if (avatarPreviewUrl) URL.revokeObjectURL(avatarPreviewUrl);
    setAvatarFile(file);
    setAvatarPreviewUrl(URL.createObjectURL(file));
  }

  async function handleCreateGroup(event?: React.FormEvent) {
    if (event) event.preventDefault();
    if (selectedUserIds.length < 2) {
      setError("Hãy chọn ít nhất 2 thành viên để tạo nhóm.");
      return;
    }

    const client = createClient();
    if (!client || !currentUserId) {
      setError("Chưa kết nối được Supabase. Vui lòng tải lại trang.");
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      let uploadedAvatarUrl: string | null = null;

      // 1. Upload avatar if selected
      if (avatarFile) {
        const extension = IMAGE_TYPES[avatarFile.type] || "jpg";
        const path = `${currentUserId}/groups/${crypto.randomUUID()}.${extension}`;
        const { error: uploadError } = await client.storage
          .from(AVATAR_BUCKET)
          .upload(path, avatarFile, {
            contentType: avatarFile.type,
            cacheControl: "3600",
            upsert: false,
          });

        if (uploadError) {
          if (process.env.NODE_ENV === "development") {
            console.warn("[group-dialog] avatar upload failed, creating without avatar", uploadError);
          }
        } else {
          const { data: publicData } = client.storage.from(AVATAR_BUCKET).getPublicUrl(path);
          uploadedAvatarUrl = publicData.publicUrl;
        }
      }

      // Default group name if left empty
      let finalGroupName = groupName.trim();
      if (!finalGroupName) {
        const profilesById = new Map(
          [...recentContacts, ...allProfiles].map((profile) => [profile.id, profile]),
        );
        const selectedNames = selectedUserIds
          .map((userId) => profilesById.get(userId)?.display_name)
          .filter((name): name is string => Boolean(name));
        const visibleNames = selectedNames.slice(0, 3);
        finalGroupName = ["Bạn", ...visibleNames].join(", ");
        if (selectedNames.length > visibleNames.length) {
          finalGroupName += ` và ${selectedNames.length - visibleNames.length} người khác`;
        }
      }
      

      // 2. Call RPC to create group conversation and add members
      const { data: newGroupId, error: rpcError } = await client.rpc(
        "create_group_conversation",
        {
          group_name: finalGroupName,
          member_ids: selectedUserIds,
          group_avatar_url: uploadedAvatarUrl,
        },
      );

      if (rpcError) {
        if (rpcError.code === "42883" || rpcError.code === "PGRST202" || rpcError.message?.includes("function")) {
          throw new Error(
            "Cơ sở dữ liệu chưa có hàm tạo nhóm. Vui lòng chạy file migration 20261031000400_group_conversations.sql trên Supabase.",
          );
        }
        throw rpcError;
      }

      if (!newGroupId) {
        throw new Error("Không thể tạo nhóm trò chuyện. Vui lòng thử lại.");
      }

      onGroupCreated(newGroupId as string);
      handleClose();
    } catch (caughtError) {
      setError(describeSupabaseError(caughtError));
    } finally {
      setIsSubmitting(false);
    }
  }

  if (!isOpen) return null;

  const canSubmit = selectedUserIds.length >= 2 && !isSubmitting;

  return (
    <div
      className="motion-overlay fixed inset-0 z-[100] flex items-center justify-center bg-[var(--overlay-backdrop)] backdrop-blur-sm p-3 sm:p-5"
      data-motion-closing={isClosing || undefined}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isSubmitting) handleClose();
      }}
      role="presentation"
    >
      <section
        aria-labelledby="create-group-title"
        aria-modal="true"
        className="flex max-h-[min(90dvh,680px)] w-full max-w-[460px] flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--foreground)] shadow-[var(--shadow-card)]"
        data-motion-closing={isClosing || undefined}
        role="dialog"
      >
        {/* Header */}
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-5 sm:h-16">
          <h2
            className="text-lg font-semibold tracking-tight text-[var(--foreground)]"
            id="create-group-title"
          >
            <LocalizedText text={"Tạo nhóm"} /></h2>
          <button
            aria-label={translateCurrentUiText("Đóng hộp thoại tạo nhóm")}
            className="grid size-9 place-items-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            disabled={isSubmitting}
            onClick={handleClose}
            type="button"
          >
            <span aria-hidden="true" className="text-2xl font-light leading-none">
              <LocalizedText text={"×"} /></span>
          </button>
        </header>

        {/* Group Info: Avatar + Group Name */}
        <div className="chat-group-name-field flex items-center gap-3.5 border-b border-[var(--border-subtle)] px-5 py-4">
          <input
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            onChange={handleFileChange}
            ref={fileInputRef}
            type="file"
          />
          <button
            aria-label={translateCurrentUiText("Chọn ảnh đại diện cho nhóm")}
            className="group relative grid size-12 shrink-0 place-items-center overflow-hidden rounded-full border border-[var(--border-strong)] bg-[var(--surface-input)] text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            onClick={() => fileInputRef.current?.click()}
            title={translateCurrentUiText("Đổi ảnh nhóm")}
            type="button"
          >
            {avatarPreviewUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                alt={translateCurrentUiText("Ảnh đại diện nhóm")}
                className="size-full object-cover"
                src={avatarPreviewUrl}
              />
            ) : (
              <Icon className="size-5 text-[var(--text-secondary)] group-hover:text-[var(--foreground)]" name="camera" />
            )}
            {avatarPreviewUrl ? (
              <span className="absolute inset-0 grid place-items-center bg-black/40 opacity-0 transition-opacity group-hover:opacity-100">
                <Icon className="size-4 text-white" name="camera" />
              </span>
            ) : null}
          </button>

          <input
            aria-label={translateCurrentUiText("Tên nhóm")}
            className="flex-1 bg-transparent text-[15px] text-[var(--foreground)] placeholder:text-[var(--text-muted)] outline-none"
            maxLength={60}
            onChange={(event) => setGroupName(event.target.value)}
            placeholder={translateCurrentUiText("Nhập tên nhóm...")}
            type="text"
            value={groupName}
          />
        </div>

        {/* Search Input */}
        <div className="px-5 py-3">
          <label className="flex h-10 items-center gap-2.5 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3.5 text-[var(--text-secondary)] transition-colors focus-within:ring-1 focus-within:ring-[var(--focus-ring)]">
            <Icon className="size-4 shrink-0 text-[var(--text-muted)]" name="search" />
            <input
              aria-label={translateCurrentUiText("Tìm kiếm người dùng")}
              className="min-w-0 flex-1 bg-transparent text-sm text-[var(--foreground)] placeholder:text-[var(--text-muted)] outline-none"
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder={translateCurrentUiText("Tìm theo tên hoặc username")}
              type="text"
              value={searchQuery}
            />
            {searchQuery ? (
              <button
                aria-label={translateCurrentUiText("Xóa tìm kiếm")}
                className="grid size-5 place-items-center rounded-full text-xs text-[var(--text-muted)] hover:text-[var(--foreground)]"
                onClick={() => setSearchQuery("")}
                type="button"
              >
                <LocalizedText text={"×"} /></button>
            ) : null}
          </label>
        </div>

        {/* Member List (Note: filter bar intentionally omitted as requested) */}
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-2">
          {/* Section: Trò chuyện gần đây */}
          {filteredRecentContacts.length > 0 ? (
            <div className="mb-2">
              <h3 className="px-3 pb-1 pt-2 text-sm font-semibold text-[var(--foreground)]">
                <LocalizedText text={"Trò chuyện gần đây"} /></h3>
              <div className="space-y-0.5">
                {filteredRecentContacts.map((contact) => {
                  const isSelected = selectedUserIds.includes(contact.id);
                  return (
                    <div
                      key={`recent:${contact.id}`}
                      className="flex items-center gap-3.5 rounded-xl px-3 py-2 transition-colors hover:bg-[var(--surface-hover)] cursor-pointer select-none"
                      onClick={() => toggleUserSelection(contact.id)}
                      role="checkbox"
                      aria-checked={isSelected}
                      tabIndex={0}
                      onKeyDown={(event) => {
                        if (event.key === " " || event.key === "Enter") {
                          event.preventDefault();
                          toggleUserSelection(contact.id);
                        }
                      }}
                    >
                      <span
                        aria-hidden="true"
                        className={`grid size-5 shrink-0 place-items-center rounded-full border transition-all ${
                          isSelected
                            ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-foreground)]"
                            : "border-[var(--border-strong)] bg-transparent"
                        }`}
                      >
                        {isSelected ? (
                          <svg
                            className="size-3 text-current"
                            fill="none"
                            stroke="currentColor"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth="3"
                            viewBox="0 0 24 24"
                          >
                            <path d="M20 6L9 17l-5-5" />
                          </svg>
                        ) : null}
                      </span>
                      <ProfileAvatar
                        className="size-10 text-xs"
                        profile={contact}
                      />
                      <span className="min-w-0 flex-1 truncate text-[15px] font-medium text-[var(--foreground)]">
                        {contact.display_name}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          {/* Section: Other contacts grouped alphabetically */}
          {groupedOtherContacts.map(([letter, contacts]) => (
            <div key={`letter:${letter}`} className="mb-2">
              <h3 className="px-3 pb-1 pt-2 text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                {letter}
              </h3>
              <div className="space-y-0.5">
                {contacts.map((contact) => {
                  const isSelected = selectedUserIds.includes(contact.id);
                  return (
                    <div
                      key={`other:${contact.id}`}
                      className="flex items-center gap-3.5 rounded-xl px-3 py-2 transition-colors hover:bg-[var(--surface-hover)] cursor-pointer select-none"
                      onClick={() => toggleUserSelection(contact.id)}
                      role="checkbox"
                      aria-checked={isSelected}
                      tabIndex={0}
                      onKeyDown={(event) => {
                        if (event.key === " " || event.key === "Enter") {
                          event.preventDefault();
                          toggleUserSelection(contact.id);
                        }
                      }}
                    >
                      <span
                        aria-hidden="true"
                        className={`grid size-5 shrink-0 place-items-center rounded-full border transition-all ${
                          isSelected
                            ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-foreground)]"
                            : "border-[var(--border-strong)] bg-transparent"
                        }`}
                      >
                        {isSelected ? (
                          <svg
                            className="size-3 text-current"
                            fill="none"
                            stroke="currentColor"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth="3"
                            viewBox="0 0 24 24"
                          >
                            <path d="M20 6L9 17l-5-5" />
                          </svg>
                        ) : null}
                      </span>
                      <ProfileAvatar
                        className="size-10 text-xs"
                        profile={contact}
                      />
                      <span className="min-w-0 flex-1 truncate text-[15px] font-medium text-[var(--foreground)]">
                        {contact.display_name}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}

          {filteredRecentContacts.length === 0 && groupedOtherContacts.length === 0 ? (
            <div className="py-8 text-center text-sm text-[var(--text-secondary)]">
              {isLoadingProfiles
                ? translateCurrentUiText("Đang tải danh sách người dùng…")
                : normalizedQuery
                  ? translateCurrentUiText("Không tìm thấy người dùng phù hợp.")
                  : translateCurrentUiText("Chưa có danh sách liên hệ.")}
            </div>
          ) : null}
        </div>

        {/* Error message */}
        {error ? (
          <div className="px-5 pb-2 text-xs text-[var(--status-error)]" role="alert">
            <LocalizedText text={error ?? ""} />
          </div>
        ) : null}

        {/* Footer */}
        <footer className="flex items-center justify-end gap-3 border-t border-[var(--border-subtle)] bg-[var(--surface-panel)] px-5 py-3.5">
          <button
            className="min-h-10 rounded-xl bg-[var(--surface-input)] px-5 text-sm font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            disabled={isSubmitting}
            onClick={handleClose}
            type="button"
          >
            <LocalizedText text={"Hủy"} />
          </button>
          <button
            className="inline-flex min-h-10 items-center justify-center rounded-xl bg-[var(--accent)] px-6 text-sm font-semibold text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!canSubmit}
            onClick={() => void handleCreateGroup()}
            type="button"
          >
            {isSubmitting
              ? translateCurrentUiText("Đang tạo…")
              : `${translateCurrentUiText("Tạo nhóm")}${selectedUserIds.length > 0 ? ` (${selectedUserIds.length})` : ""}`}
          </button>
        </footer>
      </section>
    </div>
  );
}
