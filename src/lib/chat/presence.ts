import { getAppSettingsSnapshot } from "@/lib/chat/app-settings";

export type PresenceStatus = "online" | "recent" | "offline" | "hidden" | "unknown";

export type UserPresence = {
  status: PresenceStatus;
  lastSeen: string | null;
};

export function isPresenceVisibleStatus(
  presence: UserPresence | null | undefined,
): presence is UserPresence {
  return Boolean(presence && (presence.status === "online" || presence.status === "recent"));
}

export function getPresenceForUser(
  presenceByUserId: Record<string, UserPresence>,
  _isSynced: boolean,
  userId: string,
): UserPresence {
  const presence = presenceByUserId[userId];
  if (!presence || presence.status === "hidden" || presence.status === "unknown") {
    return {
      status: "hidden",
      lastSeen: null,
    };
  }
  if (presence.status === "online") return presence;

  if (presence.lastSeen) {
    const lastSeenTime = Date.parse(presence.lastSeen);
    if (Number.isFinite(lastSeenTime)) {
      const elapsedMilliseconds = Date.now() - lastSeenTime;
      return {
        status: elapsedMilliseconds < 24 * 60 * 60 * 1000 ? "recent" : "offline",
        lastSeen: presence.lastSeen,
      };
    }
  }

  return {
    status: "hidden",
    lastSeen: null,
  };
}

export function formatPresenceLabel(presence: UserPresence): string {
  const isEnglish = getAppSettingsSnapshot().language === "en";
  if (presence.status === "online") return isEnglish ? "Active now" : "Đang hoạt động";
  if (presence.status === "hidden" || presence.status === "unknown") return "";
  if (presence.status === "offline") return isEnglish ? "Offline" : "Không hoạt động";

  const lastSeenTime = presence.lastSeen ? Date.parse(presence.lastSeen) : Number.NaN;
  if (!Number.isFinite(lastSeenTime)) return "";
  const elapsedSeconds = Math.max(0, Math.floor((Date.now() - lastSeenTime) / 1000));
  if (elapsedSeconds < 60) return isEnglish ? "Active less than a minute ago" : "Hoạt động dưới 1 phút trước";
  if (elapsedSeconds < 60 * 60) {
    const minutes = Math.max(1, Math.floor(elapsedSeconds / 60));
    return isEnglish ? `Active ${minutes} ${minutes === 1 ? "minute" : "minutes"} ago` : `Hoạt động ${minutes} phút trước`;
  }
  const hours = Math.floor(elapsedSeconds / (60 * 60));
  return isEnglish ? `Active ${hours} ${hours === 1 ? "hour" : "hours"} ago` : `Hoạt động ${hours} giờ trước`;
}
