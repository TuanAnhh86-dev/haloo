"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { PresenceLabel } from "@/components/chat/shared/presence-label";
import { LocalizedText } from "@/components/common/localized-text";
import { useAnimatedClose } from "@/hooks/use-animated-close";
import { useAppSettings } from "@/hooks/use-app-settings";
import { isPresenceVisibleStatus, type UserPresence } from "@/lib/chat/presence";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import { createClient } from "@/lib/supabase/client";
import type { FriendRelationshipState, FriendshipRecord, UserProfile } from "@/types/chat";

type PeerPrivateDetails = {
  is_private: boolean;
  bio: string;
  gender: string;
  birth_date: string | null;
  phone_number: string;
};

export function PeerProfileDialog({
  peer,
  currentUserId,
  presence,
  relationship,
  canCall = false,
  onStartMessage,
  onStartCall,
  onSendFriendRequest,
  onRespondFriendRequest,
  onCancelFriendRequest,
  onUnfriend,
  onClose,
}: {
  peer: UserProfile;
  currentUserId: string | null;
  presence?: UserPresence | null;
  relationship: {
    state: FriendRelationshipState;
    record: FriendshipRecord | null;
  };
  canCall?: boolean;
  onStartMessage?: (peer: UserProfile) => void | Promise<void>;
  onStartCall?: (peer: UserProfile, callType: "audio" | "video") => void | Promise<void>;
  onSendFriendRequest?: (userId: string) => Promise<{ error: string | null }>;
  onRespondFriendRequest?: (friendshipId: string, action: "accept" | "decline") => Promise<{ error: string | null }>;
  onCancelFriendRequest?: (userId: string) => Promise<{ error: string | null }>;
  onUnfriend?: (userId: string) => Promise<{ error: string | null }>;
  onClose: () => void;
}) {
  const appSettings = useAppSettings();
  const { isClosing, closeWithAnimation } = useAnimatedClose(onClose);
  const [fetchedPeer, setFetchedPeer] = useState<UserProfile | null>(null);
  const [privateDetails, setPrivateDetails] = useState<PeerPrivateDetails | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [prevPeerId, setPrevPeerId] = useState(peer.id);
  if (prevPeerId !== peer.id) {
    setPrevPeerId(peer.id);
    setFetchedPeer(null);
    setPrivateDetails(null);
    setFeedbackError(null);
  }

  const fullPeer =
    fetchedPeer && fetchedPeer.id === peer.id
      ? {
          ...peer,
          ...fetchedPeer,
          display_name: fetchedPeer.display_name || peer.display_name,
        }
      : peer;

  useEffect(() => {
    if (!peer.id) return;
    const client = createClient();
    if (!client) return;
    let active = true;
    void client
      .from("profiles")
      .select("id, username, display_name, avatar_url, created_at")
      .eq("id", peer.id)
      .maybeSingle()
      .then(({ data }) => {
        if (!active || !data) return;
        setFetchedPeer(data as UserProfile);
      });
    return () => {
      active = false;
    };
  }, [peer.id]);

  useEffect(() => {
    const client = createClient();
    if (!client || !peer.id) return;
    let active = true;
    void client.rpc("get_profile_details", { p_profile_id: peer.id }).then(({ data, error }) => {
      if (!active || error || !data || typeof data !== "object") return;
      const row = data as Record<string, unknown>;
      setPrivateDetails({
        is_private: row.is_private === true,
        bio: typeof row.bio === "string" ? row.bio : "",
        gender: typeof row.gender === "string" ? row.gender : "",
        birth_date: typeof row.birth_date === "string" ? row.birth_date : null,
        phone_number: typeof row.phone_number === "string" ? row.phone_number : "",
      });
    });
    return () => { active = false; };
  }, [peer.id]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        closeWithAnimation();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeWithAnimation]);

  const isSelf = currentUserId !== null && peer.id === currentUserId;
  const presenceVisible = Boolean(!isSelf && presence && isPresenceVisibleStatus(presence));
  const joinedLabel = fullPeer.created_at
    ? new Intl.DateTimeFormat(appSettings.language === "en" ? "en-US" : "vi-VN", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      }).format(new Date(fullPeer.created_at))
    : null;

  async function runFriendAction(fn: () => Promise<{ error: string | null }>) {
    if (actionBusy) return;
    setActionBusy(true);
    setFeedbackError(null);
    try {
      const result = await fn();
      if (result.error) {
        setFeedbackError(result.error);
      }
    } finally {
      setActionBusy(false);
    }
  }

  const modal = (
    <div
      className="motion-overlay fixed inset-0 z-[105] flex items-center justify-center bg-[var(--overlay-backdrop)] p-4 backdrop-blur-sm"
      data-motion-closing={isClosing || undefined}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          closeWithAnimation();
        }
      }}
      role="presentation"
    >
      <section
        aria-labelledby="peer-profile-dialog-title"
        aria-modal="true"
        className="motion-card flex max-h-[90dvh] w-full max-w-[380px] flex-col overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--foreground)] shadow-2xl"
        data-motion-closing={isClosing || undefined}
        role="dialog"
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3">
          <h2 className="text-sm font-semibold text-[var(--foreground)]" id="peer-profile-dialog-title">
            <LocalizedText text="Thông tin cá nhân" />
          </h2>
          <button
            aria-label={translateCurrentUiText("Đóng")}
            className="grid size-8 place-items-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            onClick={closeWithAnimation}
            type="button"
          >
            <Icon className="size-4" name="close" />
          </button>
        </div>

        <div className="flex flex-col items-center px-5 pb-5 pt-6 text-center">
          <div className="relative">
            <ProfileAvatar className="size-20 text-2xl shadow-sm" profile={fullPeer} />
            {presenceVisible && presence ? (
              <span
                className={`absolute bottom-0.5 right-0.5 size-4 rounded-full border-2 border-[var(--surface-panel)] ${
                  presence.status === "online"
                    ? "bg-[var(--presence-color)]"
                    : "bg-[var(--presence-away)]"
                }`}
              />
            ) : null}
          </div>

          <h3 className="mt-3 max-w-full truncate text-lg font-semibold text-[var(--foreground)]">
            {fullPeer.display_name}
          </h3>
          {fullPeer.username ? (
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">@{fullPeer.username}</p>
          ) : null}
          {presenceVisible && presence ? (
            <PresenceLabel
              className="mt-1 text-xs font-medium text-[var(--text-secondary)]"
              presence={presence}
            />
          ) : null}

          {!isSelf ? (
            <div className="mt-4 grid w-full grid-cols-3 gap-2">
              <button
                className="flex flex-col items-center gap-1 rounded-xl bg-[var(--surface-elevated)] px-2 py-2.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={() => {
                  closeWithAnimation();
                  if (onStartMessage) void onStartMessage(fullPeer);
                }}
                type="button"
              >
                <Icon className="size-4 text-[var(--accent)]" name="chat" />
                <span><LocalizedText text="Nhắn tin" /></span>
              </button>

              <button
                className="flex flex-col items-center gap-1 rounded-xl bg-[var(--surface-elevated)] px-2 py-2.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                disabled={!canCall || !onStartCall}
                onClick={() => {
                  if (!onStartCall || !canCall) return;
                  closeWithAnimation();
                  void onStartCall(fullPeer, "audio");
                }}
                title={!canCall ? translateCurrentUiText("Chỉ bạn bè mới có thể gọi") : translateCurrentUiText("Gọi thoại")}
                type="button"
              >
                <Icon className="size-4 text-[var(--foreground)]" name="phone" />
                <span><LocalizedText text="Gọi thoại" /></span>
              </button>

              <button
                className="flex flex-col items-center gap-1 rounded-xl bg-[var(--surface-elevated)] px-2 py-2.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                disabled={!canCall || !onStartCall}
                onClick={() => {
                  if (!onStartCall || !canCall) return;
                  closeWithAnimation();
                  void onStartCall(fullPeer, "video");
                }}
                title={!canCall ? translateCurrentUiText("Chỉ bạn bè mới có thể gọi") : translateCurrentUiText("Gọi video")}
                type="button"
              >
                <Icon className="size-4 text-[var(--foreground)]" name="video" />
                <span><LocalizedText text="Gọi video" /></span>
              </button>
            </div>
          ) : null}

          <div className="mt-4 w-full space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/65 p-3 text-left text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-secondary)]">
                <LocalizedText text="Tên người dùng" />
              </span>
              <span className="font-medium text-[var(--foreground)]">
                {fullPeer.username ? `@${fullPeer.username}` : translateCurrentUiText("Chưa đặt")}
              </span>
            </div>
            {joinedLabel ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-secondary)]">
                  <LocalizedText text="Tham gia từ" />
                </span>
                <span className="font-medium text-[var(--foreground)]">{joinedLabel}</span>
              </div>
            ) : null}
            {!isSelf ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-secondary)]">
                  <LocalizedText text="Quan hệ" />
                </span>
                <span className="font-medium text-[var(--foreground)]">
                  <LocalizedText
                    text={
                      relationship.state === "friends"
                        ? "Bạn bè"
                        : relationship.state === "outgoing_pending"
                          ? "Đã gửi lời mời"
                          : relationship.state === "incoming_pending"
                            ? "Chờ xác nhận"
                            : "Chưa kết bạn"
                    }
                  />
                </span>
              </div>
            ) : null}
          </div>

          {privateDetails?.is_private ? (
            <p className="mt-3 w-full rounded-xl bg-[var(--surface-elevated)] px-3 py-2.5 text-left text-xs text-[var(--text-secondary)]">
              <LocalizedText text="Hồ sơ cá nhân đang ở chế độ riêng tư." />
            </p>
          ) : privateDetails &&
            (privateDetails.bio ||
              privateDetails.birth_date ||
              privateDetails.phone_number ||
              privateDetails.gender) ? (
            <div className="mt-3 w-full space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/65 p-3 text-left text-xs">
              {privateDetails.bio ? <ProfileDetail label="Giới thiệu" value={privateDetails.bio} /> : null}
              {privateDetails.birth_date ? <ProfileDetail label="Ngày sinh" value={new Intl.DateTimeFormat(appSettings.language === "en" ? "en-US" : "vi-VN", { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${privateDetails.birth_date}T00:00:00Z`))} /> : null}
              {privateDetails.phone_number ? <ProfileDetail label="Điện thoại" value={privateDetails.phone_number} /> : null}
              {privateDetails.gender ? <ProfileDetail label="Giới tính" value={translateCurrentUiText(privateDetails.gender)} /> : null}
            </div>
          ) : null}

          {!isSelf ? (
            <div className="mt-3 flex w-full flex-wrap items-center justify-center gap-2">
              {relationship.state === "none" && onSendFriendRequest ? (
                <button
                  className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-strong)] disabled:opacity-50"
                  disabled={actionBusy}
                  onClick={() => void runFriendAction(() => onSendFriendRequest(fullPeer.id))}
                  type="button"
                >
                  <Icon className="size-4" name="user-plus" />
                  <LocalizedText text="Kết bạn" />
                </button>
              ) : null}

              {relationship.state === "outgoing_pending" && onCancelFriendRequest ? (
                <button
                  className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 text-xs font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-50"
                  disabled={actionBusy}
                  onClick={() => void runFriendAction(() => onCancelFriendRequest(fullPeer.id))}
                  type="button"
                >
                  <Icon className="size-4" name="user-x" />
                  <LocalizedText text="Hủy lời mời kết bạn" />
                </button>
              ) : null}

              {relationship.state === "incoming_pending" && relationship.record && onRespondFriendRequest ? (
                <>
                  <button
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-strong)] disabled:opacity-50"
                    disabled={actionBusy}
                    onClick={() => void runFriendAction(() => onRespondFriendRequest(relationship.record!.id, "accept"))}
                    type="button"
                  >
                    <Icon className="size-4" name="user-check" />
                    <LocalizedText text="Chấp nhận" />
                  </button>
                  <button
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 text-xs font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-50"
                    disabled={actionBusy}
                    onClick={() => void runFriendAction(() => onRespondFriendRequest(relationship.record!.id, "decline"))}
                    type="button"
                  >
                    <Icon className="size-4" name="user-x" />
                    <LocalizedText text="Từ chối" />
                  </button>
                </>
              ) : null}

              {relationship.state === "friends" && onUnfriend ? (
                <button
                  className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 text-xs font-medium text-[var(--status-error)] transition-colors hover:bg-[var(--status-error)]/10 disabled:opacity-50"
                  disabled={actionBusy}
                  onClick={() => void runFriendAction(() => onUnfriend(fullPeer.id))}
                  type="button"
                >
                  <Icon className="size-4" name="user-x" />
                  <LocalizedText text="Hủy kết bạn" />
                </button>
              ) : null}
            </div>
          ) : null}

          {feedbackError ? (
            <p className="mt-2.5 text-xs text-[var(--status-error)]" role="alert">
              {feedbackError}
            </p>
          ) : null}
        </div>
      </section>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(modal, document.body);
}

function ProfileDetail({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="shrink-0 text-[var(--text-secondary)]"><LocalizedText text={label} /></span>
      <span className="min-w-0 break-words text-right font-medium text-[var(--foreground)]">{value}</span>
    </div>
  );
}
