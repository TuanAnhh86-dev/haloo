import { describeSupabaseError } from "@/lib/chat/chat-utils";
import type { SupabaseBrowserClient } from "@/lib/supabase/client";
import type {
  FriendRelationshipState,
  FriendshipRecord,
  UserNotificationRecord,
  UserProfile,
} from "@/types/chat";

export type TargetPrivacyHints = {
  allows_friend_requests: boolean;
  allows_stranger_messages: boolean;
  are_friends: boolean;
  is_blocked: boolean;
};

function isMissingFriendshipsInfra(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    error.code === "42883" ||
    error.code === "PGRST202" ||
    /friendships|user_notifications|send_friend_request/i.test(error.message ?? "")
  );
}

export function getFriendRelationship(
  friendships: FriendshipRecord[],
  currentUserId: string | null,
  targetUserId: string | null,
): { state: FriendRelationshipState; record: FriendshipRecord | null } {
  if (!currentUserId || !targetUserId || currentUserId === targetUserId) {
    return { state: "none", record: null };
  }
  const low = currentUserId < targetUserId ? currentUserId : targetUserId;
  const high = currentUserId < targetUserId ? targetUserId : currentUserId;
  const record =
    friendships.find((item) => item.user_low === low && item.user_high === high) ?? null;

  if (!record || record.status === "declined" || record.status === "cancelled") {
    return { state: "none", record };
  }
  if (record.status === "accepted") {
    return { state: "friends", record };
  }
  if (record.requester_id === currentUserId) {
    return { state: "outgoing_pending", record };
  }
  return { state: "incoming_pending", record };
}

export async function loadFriendshipsWithProfiles(
  supabase: SupabaseBrowserClient,
  currentUserId: string,
): Promise<{
  friendships: FriendshipRecord[];
  profilesById: Record<string, UserProfile>;
  error: string | null;
}> {
  const { data, error } = await supabase
    .from("friendships")
    .select(
      "id, user_low, user_high, requester_id, addressee_id, status, note, created_at, updated_at, responded_at",
    )
    .or(`requester_id.eq.${currentUserId},addressee_id.eq.${currentUserId}`)
    .order("updated_at", { ascending: false });

  if (error) {
    if (isMissingFriendshipsInfra(error)) {
      return { friendships: [], profilesById: {}, error: null };
    }
    return { friendships: [], profilesById: {}, error: describeSupabaseError(error) };
  }

  const rows = (data ?? []) as FriendshipRecord[];
  const peerIds = [
    ...new Set(
      rows
        .filter((row) => row.status === "pending" || row.status === "accepted")
        .map((row) => (row.requester_id === currentUserId ? row.addressee_id : row.requester_id)),
    ),
  ];

  const profilesById: Record<string, UserProfile> = {};
  if (peerIds.length > 0) {
    const { data: profiles } = await supabase
      .from("profiles")
      .select("id, username, display_name, avatar_url")
      .in("id", peerIds);
    for (const profile of (profiles ?? []) as UserProfile[]) {
      profilesById[profile.id] = profile;
    }
  }

  return { friendships: rows, profilesById, error: null };
}

export async function sendFriendRequestAction(
  supabase: SupabaseBrowserClient,
  targetUserId: string,
  note?: string,
): Promise<{
  friendship: FriendshipRecord | null;
  outcome: "sent" | "cross_accepted" | "already_friends" | "already_pending" | null;
  error: string | null;
}> {
  const { data, error } = await supabase.rpc("send_friend_request", {
    p_target_user_id: targetUserId,
    p_note: note?.trim() || null,
  });

  if (error) {
    const msg = error.message ?? "";
    if (msg.includes("FRIEND_REQUESTS_DISABLED")) {
      return {
        friendship: null,
        outcome: null,
        error: "Người này hiện không nhận lời mời kết bạn.",
      };
    }
    if (msg.toLowerCase().includes("blocked")) {
      return {
        friendship: null,
        outcome: null,
        error: "Không thể gửi lời mời kết bạn khi hai tài khoản đang chặn nhau.",
      };
    }
    return {
      friendship: null,
      outcome: null,
      error: isMissingFriendshipsInfra(error)
        ? "Chưa chạy migration hệ thống kết bạn trên Supabase."
        : describeSupabaseError(error) || "Không thể gửi lời mời kết bạn.",
    };
  }

  const parsed = (data ?? {}) as {
    friendship?: FriendshipRecord | null;
    outcome?: "sent" | "cross_accepted" | "already_friends" | "already_pending";
  };

  return {
    friendship: parsed.friendship ?? null,
    outcome: parsed.outcome ?? "sent",
    error: null,
  };
}

export async function respondFriendRequestAction(
  supabase: SupabaseBrowserClient,
  requestId: string,
  action: "accept" | "decline",
): Promise<{ friendship: FriendshipRecord | null; error: string | null }> {
  const { data, error } = await supabase.rpc("respond_friend_request", {
    p_request_id: requestId,
    p_action: action,
  });

  if (error) {
    return {
      friendship: null,
      error: describeSupabaseError(error) || "Không thể phản hồi lời mời kết bạn.",
    };
  }

  const parsed = (data ?? {}) as { friendship?: FriendshipRecord | null };
  return { friendship: parsed.friendship ?? null, error: null };
}

export async function cancelFriendRequestAction(
  supabase: SupabaseBrowserClient,
  targetUserId: string,
): Promise<{ friendship: FriendshipRecord | null; error: string | null }> {
  const { data, error } = await supabase.rpc("cancel_friend_request", {
    p_target_user_id: targetUserId,
  });

  if (error) {
    return {
      friendship: null,
      error: describeSupabaseError(error) || "Không thể hủy lời mời kết bạn.",
    };
  }

  const parsed = (data ?? {}) as { friendship?: FriendshipRecord | null };
  return { friendship: parsed.friendship ?? null, error: null };
}

export async function unfriendUserAction(
  supabase: SupabaseBrowserClient,
  targetUserId: string,
): Promise<{ friendship: FriendshipRecord | null; error: string | null }> {
  const { data, error } = await supabase.rpc("unfriend_user", {
    p_target_user_id: targetUserId,
  });

  if (error) {
    return {
      friendship: null,
      error: describeSupabaseError(error) || "Không thể hủy kết bạn.",
    };
  }

  const parsed = (data ?? {}) as { friendship?: FriendshipRecord | null };
  return { friendship: parsed.friendship ?? null, error: null };
}

export async function fetchTargetPrivacyHints(
  supabase: SupabaseBrowserClient,
  targetUserId: string,
): Promise<TargetPrivacyHints | null> {
  const { data, error } = await supabase.rpc("get_target_privacy_hints", {
    p_target_user_id: targetUserId,
  });

  if (error || !Array.isArray(data) || data.length === 0) return null;
  const row = data[0] as Partial<TargetPrivacyHints>;
  return {
    allows_friend_requests: row.allows_friend_requests !== false,
    allows_stranger_messages: row.allows_stranger_messages !== false,
    are_friends: Boolean(row.are_friends),
    is_blocked: Boolean(row.is_blocked),
  };
}

export async function loadUserNotifications(
  supabase: SupabaseBrowserClient,
  currentUserId: string,
): Promise<{ notifications: UserNotificationRecord[]; error: string | null }> {
  const { data, error } = await supabase
    .from("user_notifications")
    .select("id, user_id, actor_id, kind, reference_id, conversation_id, body, read_at, created_at")
    .eq("user_id", currentUserId)
    .order("created_at", { ascending: false })
    .limit(40);

  if (error) {
    if (isMissingFriendshipsInfra(error)) {
      return { notifications: [], error: null };
    }
    return { notifications: [], error: describeSupabaseError(error) };
  }

  const rows = (data ?? []) as UserNotificationRecord[];
  const actorIds = [...new Set(rows.map((r) => r.actor_id).filter((id): id is string => Boolean(id)))];
  let actorById = new Map<string, UserProfile>();
  if (actorIds.length > 0) {
    const { data: profiles } = await supabase
      .from("profiles")
      .select("id, username, display_name, avatar_url")
      .in("id", actorIds);
    actorById = new Map(((profiles ?? []) as UserProfile[]).map((p) => [p.id, p]));
  }

  return {
    notifications: rows.map((row) => ({
      ...row,
      actor: row.actor_id ? actorById.get(row.actor_id) ?? null : null,
    })),
    error: null,
  };
}

export async function markUserNotificationsRead(
  supabase: SupabaseBrowserClient,
  userId: string,
  kinds?: UserNotificationRecord["kind"][],
): Promise<void> {
  let query = supabase
    .from("user_notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("user_id", userId)
    .is("read_at", null);

  if (kinds && kinds.length > 0) {
    query = query.in("kind", kinds);
  }
  await query;
}
