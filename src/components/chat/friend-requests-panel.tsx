"use client";

import { useMemo, useState } from "react";
import { Icon } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { LocalizedText } from "@/components/common/localized-text";
import { useAppSettings } from "@/hooks/use-app-settings";
import { formatMessageTime } from "@/lib/chat/chat-utils";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import type { FriendshipRecord, UserProfile } from "@/types/chat";

type FriendsTab = "requests" | "friends";

type FriendRequestsPanelProps = {
  variant?: "sidebar" | "workspace";
  currentUserId: string | null;
  friendships: FriendshipRecord[];
  profilesById: Record<string, UserProfile>;
  isLoading: boolean;
  openingUserId: string | null;
  searchQuery?: string;
  searchResults?: UserProfile[];
  isSearching?: boolean;
  searchError?: string | null;
  onSearchQueryChange?: (value: string) => void;
  onSendFriendRequest?: (targetUserId: string, note?: string) => Promise<{ outcome?: string | null; error: string | null }>;
  onRespondFriendRequest: (friendshipId: string, action: "accept" | "decline") => Promise<{ error: string | null }>;
  onCancelFriendRequest: (targetUserId: string) => Promise<{ error: string | null }>;
  onUnfriendUser: (otherUserId: string) => Promise<{ error: string | null }>;
  onOpenChat: (profile: UserProfile) => void;
};

export function FriendRequestsPanel({
  variant = "sidebar",
  currentUserId,
  friendships,
  profilesById,
  isLoading,
  openingUserId,
  searchQuery = "",
  searchResults = [],
  isSearching = false,
  searchError = null,
  onSearchQueryChange,
  onSendFriendRequest,
  onRespondFriendRequest,
  onCancelFriendRequest,
  onUnfriendUser,
  onOpenChat,
}: FriendRequestsPanelProps) {
  useAppSettings();
  const [tab, setTab] = useState<FriendsTab>("requests");
  const [filterText, setFilterText] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmUnfriendUserId, setConfirmUnfriendUserId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const isWorkspace = variant === "workspace";

  const { incoming, outgoing, accepted } = useMemo(() => {
    const incomingList: Array<{ record: FriendshipRecord; profile: UserProfile | null; otherUserId: string }> = [];
    const outgoingList: Array<{ record: FriendshipRecord; profile: UserProfile | null; otherUserId: string }> = [];
    const acceptedList: Array<{ record: FriendshipRecord; profile: UserProfile | null; otherUserId: string }> = [];

    if (!currentUserId) {
      return { incoming: incomingList, outgoing: outgoingList, accepted: acceptedList };
    }

    for (const record of friendships) {
      const otherUserId = record.requester_id === currentUserId ? record.addressee_id : record.requester_id;
      const profile = profilesById[otherUserId] ?? null;

      if (record.status === "pending") {
        if (record.addressee_id === currentUserId) {
          incomingList.push({ record, profile, otherUserId });
        } else if (record.requester_id === currentUserId) {
          outgoingList.push({ record, profile, otherUserId });
        }
      } else if (record.status === "accepted") {
        acceptedList.push({ record, profile, otherUserId });
      }
    }

    acceptedList.sort((a, b) => {
      const nameA = a.profile?.display_name ?? "";
      const nameB = b.profile?.display_name ?? "";
      return nameA.localeCompare(nameB, "vi");
    });

    return { incoming: incomingList, outgoing: outgoingList, accepted: acceptedList };
  }, [currentUserId, friendships, profilesById]);

  const normalizedFilter = filterText.trim().toLocaleLowerCase("vi");

  const filteredAccepted = useMemo(() => {
    if (!normalizedFilter) return accepted;
    return accepted.filter(({ profile }) => {
      const name = profile?.display_name.toLocaleLowerCase("vi") ?? "";
      const username = profile?.username?.toLocaleLowerCase("vi") ?? "";
      return name.includes(normalizedFilter) || username.includes(normalizedFilter);
    });
  }, [accepted, normalizedFilter]);

  async function handleRespond(friendshipId: string, action: "accept" | "decline") {
    if (busyId) return;
    setBusyId(friendshipId);
    setActionError(null);
    const { error } = await onRespondFriendRequest(friendshipId, action);
    setBusyId(null);
    if (error) setActionError(error);
  }

  async function handleCancel(targetUserId: string, recordId: string) {
    if (busyId) return;
    setBusyId(recordId);
    setActionError(null);
    const { error } = await onCancelFriendRequest(targetUserId);
    setBusyId(null);
    if (error) setActionError(error);
  }

  async function handleUnfriend(otherUserId: string) {
    if (busyId) return;
    setBusyId(otherUserId);
    setActionError(null);
    const { error } = await onUnfriendUser(otherUserId);
    setBusyId(null);
    setConfirmUnfriendUserId(null);
    if (error) setActionError(error);
  }

  async function handleSendRequest(targetUserId: string) {
    if (busyId || !onSendFriendRequest) return;
    setBusyId(targetUserId);
    setActionError(null);
    const { error } = await onSendFriendRequest(targetUserId);
    setBusyId(null);
    if (error) setActionError(error);
  }

  const friendshipByOtherId = useMemo(() => {
    const map = new Map<string, FriendshipRecord>();
    if (!currentUserId) return map;
    for (const record of friendships) {
      const otherId = record.requester_id === currentUserId ? record.addressee_id : record.requester_id;
      map.set(otherId, record);
    }
    return map;
  }, [currentUserId, friendships]);

  if (isWorkspace) {
    return (
      <section className="flex min-h-0 flex-1 flex-col bg-[var(--chat-canvas)]">
        <header className="flex h-[54px] shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] px-4 md:h-[68px] md:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--accent)]/15 text-[var(--accent)]">
              <Icon className="size-4" name="users" />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-base font-bold text-[var(--foreground)] md:text-lg">
                <LocalizedText text={"Bạn bè & Lời mời kết bạn"} />
              </h2>
              <p className="truncate text-xs text-[var(--text-secondary)]">
                {`${accepted.length} ${translateCurrentUiText("Bạn bè").toLowerCase()} · ${incoming.length} ${translateCurrentUiText("Lời mời").toLowerCase()}`}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1 rounded-full bg-[var(--surface-elevated)] p-1">
            <button
              className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                tab === "requests"
                  ? "bg-[var(--surface-panel)] text-[var(--foreground)] shadow-sm"
                  : "text-[var(--text-secondary)] hover:text-[var(--foreground)]"
              }`}
              onClick={() => setTab("requests")}
              type="button"
            >
              <span><LocalizedText text={"Lời mời"} /></span>
              {incoming.length > 0 ? (
                <span className="rounded-full bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-bold leading-none text-[var(--accent-foreground)]">
                  {incoming.length > 99 ? "99+" : incoming.length}
                </span>
              ) : null}
            </button>
            <button
              className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                tab === "friends"
                  ? "bg-[var(--surface-panel)] text-[var(--foreground)] shadow-sm"
                  : "text-[var(--text-secondary)] hover:text-[var(--foreground)]"
              }`}
              onClick={() => setTab("friends")}
              type="button"
            >
              <span><LocalizedText text={"Bạn bè"} /></span>
              <span className="text-[11px] font-normal text-[var(--text-secondary)]">({accepted.length})</span>
            </button>
          </div>
        </header>

        <div className="haloo-scrollbar min-h-0 flex-1 overflow-y-auto px-4 py-5 md:px-8">
          <div className="mx-auto max-w-4xl space-y-6">
            {onSearchQueryChange ? (
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4">
                <label className="mb-2 block text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]" htmlFor="friends-workspace-search">
                  <LocalizedText text={"Tìm thêm bạn bè"} />
                </label>
                <div className="flex h-10 items-center gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3">
                  <Icon className="size-4 shrink-0 text-[var(--text-muted)]" name="search" />
                  <input
                    className="min-w-0 flex-1 bg-transparent text-sm text-[var(--foreground)] placeholder:text-[var(--text-muted)] focus:outline-none"
                    id="friends-workspace-search"
                    onChange={(event) => onSearchQueryChange(event.target.value)}
                    placeholder={translateCurrentUiText("Tìm theo tên, username, email hoặc số điện thoại")}
                    type="search"
                    value={searchQuery}
                  />
                  {searchQuery ? (
                    <button
                      aria-label={translateCurrentUiText("Xóa tìm kiếm")}
                      className="grid size-6 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"
                      onClick={() => onSearchQueryChange("")}
                      type="button"
                    >
                      <Icon className="size-3.5" name="close" />
                    </button>
                  ) : null}
                </div>

                {searchQuery.trim().length >= 2 ? (
                  <div className="mt-3 space-y-1.5">
                    {isSearching ? (
                      <p className="text-xs text-[var(--text-secondary)]"><LocalizedText text={"Đang tìm liên hệ…"} /></p>
                    ) : searchError ? (
                      <p className="text-xs text-[var(--status-error)]"><LocalizedText text={searchError} /></p>
                    ) : searchResults.length === 0 ? (
                      <p className="text-xs text-[var(--text-secondary)]"><LocalizedText text={"Không tìm thấy liên hệ phù hợp."} /></p>
                    ) : (
                      <div className="grid gap-2 sm:grid-cols-2">
                        {searchResults.map((profile) => {
                          const relation = friendshipByOtherId.get(profile.id);
                          const isFriend = relation?.status === "accepted";
                          const isIncoming = relation?.status === "pending" && relation.addressee_id === currentUserId;
                          const isOutgoing = relation?.status === "pending" && relation.requester_id === currentUserId;
                          return (
                            <div
                              className="flex items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/60 p-3"
                              key={profile.id}
                            >
                              <ProfileAvatar className="size-10 shrink-0 text-sm" profile={profile} />
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-semibold text-[var(--foreground)]">{profile.display_name}</p>
                                <p className="truncate text-xs text-[var(--text-secondary)]">
                                  {profile.username ? `@${profile.username}` : translateCurrentUiText("Người dùng Haloo")}
                                </p>
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                {profile.id === currentUserId ? null : isFriend ? (
                                  <button
                                    className="min-h-8 rounded-lg bg-[var(--surface-panel)] px-2.5 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--surface-hover)]"
                                    disabled={openingUserId === profile.id}
                                    onClick={() => onOpenChat(profile)}
                                    type="button"
                                  >
                                    <LocalizedText text={"Nhắn tin"} />
                                  </button>
                                ) : isIncoming && relation ? (
                                  <button
                                    className="min-h-8 rounded-lg bg-[var(--accent)] px-2.5 text-xs font-semibold text-[var(--accent-foreground)] hover:bg-[var(--accent-strong)]"
                                    disabled={busyId === relation.id}
                                    onClick={() => void handleRespond(relation.id, "accept")}
                                    type="button"
                                  >
                                    <LocalizedText text={"Chấp nhận"} />
                                  </button>
                                ) : isOutgoing ? (
                                  <button
                                    className="min-h-8 rounded-lg bg-[var(--surface-panel)] px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
                                    disabled={busyId === relation?.id}
                                    onClick={() => { if (relation) void handleCancel(profile.id, relation.id); }}
                                    type="button"
                                  >
                                    <LocalizedText text={"Hủy lời mời"} />
                                  </button>
                                ) : (
                                  <button
                                    className="min-h-8 rounded-lg bg-[var(--accent)] px-2.5 text-xs font-semibold text-[var(--accent-foreground)] hover:bg-[var(--accent-strong)]"
                                    disabled={busyId === profile.id}
                                    onClick={() => void handleSendRequest(profile.id)}
                                    type="button"
                                  >
                                    <LocalizedText text={"Kết bạn"} />
                                  </button>
                                )}
                                <button
                                  aria-label={`${translateCurrentUiText("Nhắn tin")} ${profile.display_name}`}
                                  className="grid size-8 place-items-center rounded-lg bg-[var(--surface-panel)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                                  disabled={openingUserId === profile.id}
                                  onClick={() => onOpenChat(profile)}
                                  title={translateCurrentUiText("Nhắn tin")}
                                  type="button"
                                >
                                  <Icon className="size-4" name="chat" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            ) : null}

            {actionError ? (
              <div className="rounded-xl border border-[var(--status-error)]/30 bg-[var(--status-error)]/10 px-4 py-2.5 text-xs text-[var(--status-error)]" role="alert">
                <LocalizedText text={actionError} />
              </div>
            ) : null}

            {tab === "requests" ? (
              <div className="space-y-6">
                {incoming.length === 0 && outgoing.length === 0 ? (
                  <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-6 py-12 text-center">
                    <p className="text-base font-semibold text-[var(--foreground)]">
                      <LocalizedText text={"Chưa có lời mời kết bạn nào."} />
                    </p>
                    <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
                      <LocalizedText text={"Tìm bạn bè qua ô tìm kiếm phía trên để kết nối hoặc gửi tin nhắn mới."} />
                    </p>
                  </div>
                ) : null}

                {incoming.length > 0 ? (
                  <section className="space-y-3">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                      <LocalizedText text={"Lời mời đã nhận"} /> ({incoming.length})
                    </h3>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {incoming.map(({ record, profile, otherUserId }) => {
                        const displayName = profile?.display_name ?? translateCurrentUiText("Người dùng Haloo");
                        const resolvedProfile: UserProfile = profile ?? { id: otherUserId, username: null, display_name: displayName, avatar_url: null };
                        const isBusy = busyId === record.id;
                        return (
                          <div className="flex flex-col justify-between rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4" key={record.id}>
                            <div className="flex items-start gap-3">
                              <ProfileAvatar className="size-11 shrink-0 text-sm" profile={resolvedProfile} />
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-semibold text-[var(--foreground)]">{displayName}</p>
                                <p className="truncate text-xs text-[var(--text-secondary)]">
                                  {profile?.username ? `@${profile.username} · ` : ""}{formatMessageTime(record.created_at)}
                                </p>
                              </div>
                            </div>
                            {record.note ? (
                              <p className="mt-2.5 rounded-xl bg-[var(--surface-elevated)] px-3 py-2 text-xs text-[var(--text-secondary)]">&ldquo;{record.note}&rdquo;</p>
                            ) : null}
                            <div className="mt-3 flex items-center gap-2">
                              <button
                                className="min-h-8 flex-1 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-foreground)] hover:bg-[var(--accent-strong)] disabled:opacity-60"
                                disabled={isBusy}
                                onClick={() => void handleRespond(record.id, "accept")}
                                type="button"
                              >
                                <LocalizedText text={"Chấp nhận"} />
                              </button>
                              <button
                                className="min-h-8 flex-1 rounded-lg bg-[var(--surface-elevated)] px-3 text-xs font-semibold text-[var(--foreground)] hover:bg-[var(--surface-hover)] disabled:opacity-60"
                                disabled={isBusy}
                                onClick={() => void handleRespond(record.id, "decline")}
                                type="button"
                              >
                                <LocalizedText text={"Từ chối"} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ) : null}

                {outgoing.length > 0 ? (
                  <section className="space-y-3">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                      <LocalizedText text={"Lời mời đã gửi"} /> ({outgoing.length})
                    </h3>
                    <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                      {outgoing.map(({ record, profile, otherUserId }) => {
                        const displayName = profile?.display_name ?? translateCurrentUiText("Người dùng Haloo");
                        const resolvedProfile: UserProfile = profile ?? { id: otherUserId, username: null, display_name: displayName, avatar_url: null };
                        const isBusy = busyId === record.id;
                        return (
                          <div className="flex items-center gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3.5" key={record.id}>
                            <ProfileAvatar className="size-10 shrink-0 text-sm" profile={resolvedProfile} />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-semibold text-[var(--foreground)]">{displayName}</p>
                              <p className="truncate text-xs text-[var(--text-secondary)]">{formatMessageTime(record.created_at)}</p>
                            </div>
                            <button
                              className="min-h-8 shrink-0 rounded-lg bg-[var(--surface-elevated)] px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] disabled:opacity-60"
                              disabled={isBusy}
                              onClick={() => void handleCancel(otherUserId, record.id)}
                              type="button"
                            >
                              <LocalizedText text={"Hủy lời mời"} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ) : null}
              </div>
            ) : (
              <div className="space-y-4">
                {accepted.length > 0 ? (
                  <div className="flex h-10 max-w-sm items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3">
                    <Icon className="size-4 shrink-0 text-[var(--text-muted)]" name="search" />
                    <input
                      aria-label={translateCurrentUiText("Lọc danh sách bạn bè")}
                      className="min-w-0 flex-1 bg-transparent text-sm text-[var(--foreground)] placeholder:text-[var(--text-muted)] focus:outline-none"
                      onChange={(event) => setFilterText(event.target.value)}
                      placeholder={translateCurrentUiText("Tìm trong bạn bè")}
                      type="search"
                      value={filterText}
                    />
                  </div>
                ) : null}
                {filteredAccepted.length === 0 ? (
                  <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-6 py-12 text-center text-sm text-[var(--text-secondary)]">
                    <LocalizedText text={accepted.length === 0 ? "Chưa có bạn bè nào." : "Không tìm thấy bạn bè phù hợp."} />
                  </div>
                ) : (
                  <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {filteredAccepted.map(({ record, profile, otherUserId }) => {
                      const displayName = profile?.display_name ?? translateCurrentUiText("Người dùng Haloo");
                      const resolvedProfile: UserProfile = profile ?? { id: otherUserId, username: null, display_name: displayName, avatar_url: null };
                      const isConfirming = confirmUnfriendUserId === otherUserId;
                      const isBusy = busyId === otherUserId;
                      return (
                        <div className="flex items-center gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3.5" key={record.id}>
                          <ProfileAvatar className="size-10 shrink-0 text-sm" profile={resolvedProfile} />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold text-[var(--foreground)]">{displayName}</p>
                            <p className="truncate text-xs text-[var(--text-secondary)]">
                              {profile?.username ? `@${profile.username}` : translateCurrentUiText("Bạn bè")}
                            </p>
                          </div>
                          {isConfirming ? (
                            <div className="flex shrink-0 items-center gap-1">
                              <button className="min-h-7 rounded-lg bg-[var(--status-error-solid)] px-2 text-[11px] font-semibold text-[var(--status-error-solid-fg)]" disabled={isBusy} onClick={() => void handleUnfriend(otherUserId)} type="button">
                                <LocalizedText text={"Xác nhận"} />
                              </button>
                              <button className="min-h-7 rounded-lg bg-[var(--surface-elevated)] px-2 text-[11px]" disabled={isBusy} onClick={() => setConfirmUnfriendUserId(null)} type="button">
                                <LocalizedText text={"Hủy"} />
                              </button>
                            </div>
                          ) : (
                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                className="min-h-8 rounded-lg bg-[var(--accent)]/15 px-2.5 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)]/25"
                                disabled={!profile || openingUserId === otherUserId}
                                onClick={() => { if (profile) onOpenChat(profile); }}
                                type="button"
                              >
                                <LocalizedText text={"Nhắn tin"} />
                              </button>
                              <button
                                aria-label={`${translateCurrentUiText("Hủy kết bạn")} ${displayName}`}
                                className="grid size-8 place-items-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--status-error)]"
                                onClick={() => setConfirmUnfriendUserId(otherUserId)}
                                title={translateCurrentUiText("Hủy kết bạn")}
                                type="button"
                              >
                                <Icon className="size-4" name="user-x" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </section>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1.5 border-b border-[var(--border-subtle)] px-3 pb-2.5 pt-2">
        <button
          className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
            tab === "requests"
              ? "bg-[var(--active-surface)] text-[var(--foreground)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"
          }`}
          onClick={() => setTab("requests")}
          type="button"
        >
          <span><LocalizedText text={"Lời mời"} /></span>
          {incoming.length > 0 ? (
            <span className="rounded-full bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-bold leading-none text-[var(--accent-foreground)]">
              {incoming.length > 99 ? "99+" : incoming.length}
            </span>
          ) : null}
        </button>
        <button
          className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
            tab === "friends"
              ? "bg-[var(--active-surface)] text-[var(--foreground)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"
          }`}
          onClick={() => setTab("friends")}
          type="button"
        >
          <span><LocalizedText text={"Bạn bè"} /></span>
          <span className="text-[11px] font-normal text-[var(--text-secondary)]">
            ({accepted.length})
          </span>
        </button>
      </div>

      {actionError ? (
        <div className="mx-3 mt-2 rounded-xl border border-[var(--status-error)]/30 bg-[var(--status-error)]/10 px-3 py-2 text-xs text-[var(--status-error)]" role="alert">
          <LocalizedText text={actionError} />
        </div>
      ) : null}

      {isLoading && friendships.length === 0 ? (
        <div className="px-4 py-8 text-center text-sm text-[var(--text-secondary)]">
          <LocalizedText text={"Đang tải danh sách bạn bè..."} />
        </div>
      ) : tab === "requests" ? (
        <div className="haloo-scrollbar min-h-0 flex-1 space-y-4 overflow-y-auto px-2 py-3">
          {incoming.length === 0 && outgoing.length === 0 ? (
            <div className="px-4 py-8 text-center">
              <p className="text-sm font-medium text-[var(--foreground)]">
                <LocalizedText text={"Chưa có lời mời kết bạn nào."} />
              </p>
              <p className="mt-1.5 text-xs leading-5 text-[var(--text-secondary)]">
                <LocalizedText text={"Tìm bạn bè qua ô tìm kiếm phía trên để kết nối hoặc gửi tin nhắn mới."} />
              </p>
            </div>
          ) : null}

          {incoming.length > 0 ? (
            <section className="space-y-1">
              <div className="flex items-center justify-between px-2 pb-1">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                  <LocalizedText text={"Lời mời đã nhận"} />
                </h2>
                <span className="text-xs text-[var(--text-muted)]">{incoming.length}</span>
              </div>
              {incoming.map(({ record, profile, otherUserId }) => {
                const displayName = profile?.display_name ?? translateCurrentUiText("Người dùng Haloo");
                const resolvedProfile: UserProfile = profile ?? {
                  id: otherUserId,
                  username: null,
                  display_name: displayName,
                  avatar_url: null,
                };
                const isBusy = busyId === record.id;
                return (
                  <div
                    className="rounded-xl p-2.5 transition-colors hover:bg-[var(--surface-elevated)]"
                    key={record.id}
                  >
                    <div className="flex items-start gap-2.5">
                      <ProfileAvatar className="size-10 shrink-0 text-sm" profile={resolvedProfile} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <button
                            className="truncate text-left text-sm font-semibold text-[var(--foreground)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                            disabled={!profile || openingUserId === otherUserId}
                            onClick={() => { if (profile) onOpenChat(profile); }}
                            type="button"
                          >
                            {displayName}
                          </button>
                          <span className="shrink-0 text-[11px] text-[var(--text-muted)]">
                            {formatMessageTime(record.created_at)}
                          </span>
                        </div>
                        {profile?.username ? (
                          <p className="truncate text-xs text-[var(--text-secondary)]">@{profile.username}</p>
                        ) : null}
                        {record.note ? (
                          <p className="mt-1 rounded-lg bg-[var(--surface-panel)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)]">
                            &ldquo;{record.note}&rdquo;
                          </p>
                        ) : null}
                        <div className="mt-2.5 flex items-center gap-2">
                          <button
                            className="min-h-8 flex-1 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
                            disabled={isBusy}
                            onClick={() => void handleRespond(record.id, "accept")}
                            type="button"
                          >
                            <LocalizedText text={"Chấp nhận"} />
                          </button>
                          <button
                            className="min-h-8 flex-1 rounded-lg bg-[var(--surface-panel)] px-3 text-xs font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
                            disabled={isBusy}
                            onClick={() => void handleRespond(record.id, "decline")}
                            type="button"
                          >
                            <LocalizedText text={"Từ chối"} />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </section>
          ) : null}

          {outgoing.length > 0 ? (
            <section className="space-y-1">
              <div className="flex items-center justify-between px-2 pb-1">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                  <LocalizedText text={"Lời mời đã gửi"} />
                </h2>
                <span className="text-xs text-[var(--text-muted)]">{outgoing.length}</span>
              </div>
              {outgoing.map(({ record, profile, otherUserId }) => {
                const displayName = profile?.display_name ?? translateCurrentUiText("Người dùng Haloo");
                const resolvedProfile: UserProfile = profile ?? {
                  id: otherUserId,
                  username: null,
                  display_name: displayName,
                  avatar_url: null,
                };
                const isBusy = busyId === record.id;
                return (
                  <div
                    className="flex items-center gap-2.5 rounded-xl p-2.5 transition-colors hover:bg-[var(--surface-elevated)]"
                    key={record.id}
                  >
                    <ProfileAvatar className="size-10 shrink-0 text-sm" profile={resolvedProfile} />
                    <div className="min-w-0 flex-1">
                      <button
                        className="block max-w-full truncate text-left text-sm font-semibold text-[var(--foreground)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                        disabled={!profile || openingUserId === otherUserId}
                        onClick={() => { if (profile) onOpenChat(profile); }}
                        type="button"
                      >
                        {displayName}
                      </button>
                      <p className="truncate text-xs text-[var(--text-secondary)]">
                        {profile?.username ? `@${profile.username} · ` : ""}
                        {formatMessageTime(record.created_at)}
                      </p>
                    </div>
                    <button
                      className="min-h-8 shrink-0 rounded-lg bg-[var(--surface-panel)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
                      disabled={isBusy}
                      onClick={() => void handleCancel(otherUserId, record.id)}
                      type="button"
                    >
                      <LocalizedText text={"Hủy lời mời"} />
                    </button>
                  </div>
                );
              })}
            </section>
          ) : null}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          {accepted.length > 0 ? (
            <div className="px-3 pt-2.5">
              <div className="flex h-9 items-center gap-2 rounded-full bg-[var(--surface-input)] px-3">
                <Icon className="size-3.5 shrink-0 text-[var(--text-muted)]" name="search" />
                <input
                  aria-label={translateCurrentUiText("Lọc danh sách bạn bè")}
                  className="min-w-0 flex-1 bg-transparent text-xs text-[var(--foreground)] placeholder:text-[var(--text-muted)] focus:outline-none"
                  onChange={(event) => setFilterText(event.target.value)}
                  placeholder={translateCurrentUiText("Tìm trong bạn bè")}
                  type="search"
                  value={filterText}
                />
              </div>
            </div>
          ) : null}

          <div className="haloo-scrollbar min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 py-2.5">
            {filteredAccepted.length === 0 ? (
              <div className="px-4 py-8 text-center text-sm text-[var(--text-secondary)]">
                <LocalizedText
                  text={accepted.length === 0 ? "Chưa có bạn bè nào." : "Không tìm thấy bạn bè phù hợp."}
                />
              </div>
            ) : (
              filteredAccepted.map(({ record, profile, otherUserId }) => {
                const displayName = profile?.display_name ?? translateCurrentUiText("Người dùng Haloo");
                const resolvedProfile: UserProfile = profile ?? {
                  id: otherUserId,
                  username: null,
                  display_name: displayName,
                  avatar_url: null,
                };
                const isConfirming = confirmUnfriendUserId === otherUserId;
                const isBusy = busyId === otherUserId;

                return (
                  <div
                    className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 transition-colors hover:bg-[var(--surface-elevated)]"
                    key={record.id}
                  >
                    <button
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                      disabled={!profile || openingUserId === otherUserId}
                      onClick={() => { if (profile) onOpenChat(profile); }}
                      type="button"
                    >
                      <ProfileAvatar className="size-10 shrink-0 text-sm" profile={resolvedProfile} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-[var(--foreground)]">
                          {displayName}
                        </span>
                        <span className="block truncate text-xs text-[var(--text-secondary)]">
                          {profile?.username ? `@${profile.username}` : translateCurrentUiText("Bạn bè")}
                        </span>
                      </span>
                    </button>

                    {isConfirming ? (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          className="min-h-7 rounded-lg bg-[var(--status-error-solid)] px-2 text-[11px] font-semibold text-[var(--status-error-solid-fg)] transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
                          disabled={isBusy}
                          onClick={() => void handleUnfriend(otherUserId)}
                          type="button"
                        >
                          <LocalizedText text={"Xác nhận"} />
                        </button>
                        <button
                          className="min-h-7 rounded-lg bg-[var(--surface-panel)] px-2 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                          disabled={isBusy}
                          onClick={() => setConfirmUnfriendUserId(null)}
                          type="button"
                        >
                          <LocalizedText text={"Hủy"} />
                        </button>
                      </div>
                    ) : (
                      <button
                        aria-label={`${translateCurrentUiText("Hủy kết bạn")} ${displayName}`}
                        className="min-h-8 shrink-0 rounded-lg px-2 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-panel)] hover:text-[var(--status-error)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                        onClick={() => setConfirmUnfriendUserId(otherUserId)}
                        title={translateCurrentUiText("Hủy kết bạn")}
                        type="button"
                      >
                        <Icon className="size-4" name="user-x" />
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
