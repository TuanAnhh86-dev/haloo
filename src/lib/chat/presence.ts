export type PresenceStatus = "online" | "recent" | "offline" | "unknown";

export type UserPresence = {
  status: PresenceStatus;
  lastSeen: string | null;
};

export function getPresenceForUser(
  presenceByUserId: Record<string, UserPresence>,
  isSynced: boolean,
  userId: string,
): UserPresence {
  const presence = presenceByUserId[userId];
  if (!presence) {
    return {
      status: isSynced ? "offline" : "unknown",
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
    status: isSynced ? "offline" : presence.status,
    lastSeen: presence.lastSeen,
  };
}

export function formatPresenceLabel(presence: UserPresence): string {
  if (presence.status === "online") return "Đang hoạt động";
  if (presence.status === "unknown") return "Đang kiểm tra trạng thái";
  if (presence.status === "offline") return "Không hoạt động";

  const lastSeenTime = presence.lastSeen ? Date.parse(presence.lastSeen) : Number.NaN;
  if (!Number.isFinite(lastSeenTime)) return "Không hoạt động";
  const elapsedSeconds = Math.max(0, Math.floor((Date.now() - lastSeenTime) / 1000));
  if (elapsedSeconds < 60) return "Hoạt động dưới 1 phút trước";
  if (elapsedSeconds < 60 * 60) {
    return `Hoạt động ${Math.max(1, Math.floor(elapsedSeconds / 60))} phút trước`;
  }
  return `Hoạt động ${Math.floor(elapsedSeconds / (60 * 60))} giờ trước`;
}
