"use client";

import { useMemo, useState } from "react";
import { Icon } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { LocalizedText } from "@/components/common/localized-text";
import { formatMessageTime } from "@/lib/chat/chat-utils";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import type { FriendshipRecord, UserProfile } from "@/types/chat";

type FriendsTab = "requests" | "friends";

type FriendRequestsPanelProps = {
  currentUserId: string | null;
  friendships: FriendshipRecord[];
  profilesById: Record<string, UserProfile>;
  isLoading: boolean;
  openingUserId: string | null;
  onRespondFriendRequest: (friendshipId: string, action: "accept" | "decline") => Promise<{ error: string | null }>;
  onCancelFriendRequest: (targetUserId: string) => Promise<{ error: string | null }>;
  onUnfriendUser: (otherUserId: string) => Promise<{ error: string | null }>;
  onOpenChat: (profile: UserProfile) => void;
};

export function FriendRequestsPanel({
  currentUserId,
  friendships,
  profilesById,
  isLoading,
  openingUserId,
  onRespondFriendRequest,
  onCancelFriendRequest,
  onUnfriendUser,
  onOpenChat,
}: FriendRequestsPanelProps) {
  const [tab, setTab] = useState<FriendsTab>("requests");
  const [filterText, setFilterText] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmUnfriendUserId, setConfirmUnfriendUserId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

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
            <span className="rounded-full bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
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
                            className="min-h-8 flex-1 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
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
                          className="min-h-7 rounded-lg bg-[var(--status-error)] px-2 text-[11px] font-semibold text-white transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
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
