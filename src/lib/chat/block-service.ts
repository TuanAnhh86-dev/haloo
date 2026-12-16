import { describeSupabaseError } from "@/lib/chat/chat-utils";
import type { SupabaseBrowserClient } from "@/lib/supabase/client";
import type { BlockStatus } from "@/types/chat";

export type BlockRecord = {
  id: string;
  blocker_id: string;
  blocked_id: string;
  created_at: string;
};

function isMissingBlockedUsersTable(error: { code?: string; message?: string } | null): boolean {
  return (
    error?.code === "42P01" ||
    error?.code === "PGRST205" ||
    /blocked_users/.test(error?.message ?? "")
  );
}

export async function loadBlockedUsers(
  supabase: SupabaseBrowserClient,
  currentUserId: string,
): Promise<{ records: BlockRecord[]; error: string | null }> {
  const { data, error } = await supabase
    .from("blocked_users")
    .select("id, blocker_id, blocked_id, created_at")
    .or(`blocker_id.eq.${currentUserId},blocked_id.eq.${currentUserId}`);

  if (error) {
    if (isMissingBlockedUsersTable(error)) {
      return { records: [], error: null };
    }
    return { records: [], error: describeSupabaseError(error) };
  }

  return {
    records: (data ?? []) as BlockRecord[],
    error: null,
  };
}

export async function blockUserAccount(
  supabase: SupabaseBrowserClient,
  blockerId: string,
  blockedId: string,
): Promise<{ record: BlockRecord | null; error: string | null }> {
  const { data, error } = await supabase
    .from("blocked_users")
    .insert({ blocker_id: blockerId, blocked_id: blockedId })
    .select("id, blocker_id, blocked_id, created_at")
    .single();

  if (error) {
    if (error.code === "23505") {
      const existing = await supabase
        .from("blocked_users")
        .select("id, blocker_id, blocked_id, created_at")
        .eq("blocker_id", blockerId)
        .eq("blocked_id", blockedId)
        .maybeSingle();
      return {
        record: (existing.data as BlockRecord | null) ?? null,
        error: null,
      };
    }
    return {
      record: null,
      error: isMissingBlockedUsersTable(error)
        ? "Chưa chạy migration bảng blocked_users trên Supabase."
        : describeSupabaseError(error) || "Không thể chặn tài khoản này.",
    };
  }

  return {
    record: data as BlockRecord,
    error: null,
  };
}

export async function unblockUserAccount(
  supabase: SupabaseBrowserClient,
  blockerId: string,
  blockedId: string,
): Promise<{ error: string | null }> {
  const { error } = await supabase
    .from("blocked_users")
    .delete()
    .eq("blocker_id", blockerId)
    .eq("blocked_id", blockedId);

  if (error) {
    return {
      error: isMissingBlockedUsersTable(error)
        ? "Chưa chạy migration bảng blocked_users trên Supabase."
        : describeSupabaseError(error) || "Không thể bỏ chặn tài khoản này.",
    };
  }

  return { error: null };
}

export async function isBlockedBetweenUsers(
  supabase: SupabaseBrowserClient,
  userA: string,
  userB: string,
): Promise<boolean> {
  if (!userA || !userB || userA === userB) return false;
  const { data, error } = await supabase
    .from("blocked_users")
    .select("id")
    .or(
      `and(blocker_id.eq.${userA},blocked_id.eq.${userB}),and(blocker_id.eq.${userB},blocked_id.eq.${userA})`,
    )
    .limit(1);

  if (error) {
    if (isMissingBlockedUsersTable(error)) return false;
    throw error;
  }
  return (data ?? []).length > 0;
}

export function getDirectBlockStatus(
  records: BlockRecord[],
  currentUserId: string | null | undefined,
  peerUserId: string | null | undefined,
): BlockStatus {
  if (!currentUserId || !peerUserId || currentUserId === peerUserId) {
    return "none";
  }
  const blockedByMe = records.some(
    (record) => record.blocker_id === currentUserId && record.blocked_id === peerUserId,
  );
  if (blockedByMe) return "blocked_by_me";

  const blockedByOther = records.some(
    (record) => record.blocker_id === peerUserId && record.blocked_id === currentUserId,
  );
  if (blockedByOther) return "blocked_by_other";

  return "none";
}
