import type { SupabaseBrowserClient } from "@/lib/supabase/client";
import { describeSupabaseError } from "@/lib/chat/chat-utils";
import { normalizeConversationTheme } from "@/lib/chat/conversation-themes";
import { isConversationMuted } from "@/lib/chat/mute-and-notification";
import { getAppSettingsSnapshot } from "@/lib/chat/app-settings";
import {
  getLocalConversationWallpaperPath,
  setLocalConversationWallpaperPath,
} from "@/lib/chat/conversation-wallpaper";
import type {
  ChatMessage,
  Conversation,
  ConversationPreferences,
  GroupJoinRequest,
  UserProfile,
} from "@/types/chat";

function formatGroupActionError(error: unknown, fallback: string) {
  const detail = describeSupabaseError(error);
  const normalized = detail.toLowerCase();
  if (normalized.includes("only the group creator")) {
    return "Chỉ người lập nhóm mới có quyền giải tán nhóm.";
  }
  if (normalized.includes("group creator must dissolve")) {
    return "Người lập nhóm cần giải tán nhóm thay vì rời nhóm.";
  }
  if (normalized.includes("not a member")) {
    return "Bạn không còn là thành viên của nhóm này hoặc nhóm đã bị giải tán.";
  }
  if (normalized.includes("only group conversations")) {
    return "Thao tác này chỉ áp dụng cho cuộc trò chuyện nhóm.";
  }
  if (normalized.includes("has been dissolved")) {
    return "Nhóm này đã bị giải tán.";
  }
  return detail || fallback;
}

export async function deleteGroupConversation(
  supabase: SupabaseBrowserClient,
  conversationId: string,
): Promise<{ error: string | null }> {
  const { error } = await supabase.rpc("delete_group_conversation", {
    p_conversation_id: conversationId,
  });
  if (error) {
    return { error: formatGroupActionError(error, "Không thể giải tán nhóm.") };
  }
  return { error: null };
}

export async function leaveGroupConversation(
  supabase: SupabaseBrowserClient,
  conversationId: string,
): Promise<{ error: string | null }> {
  const { error } = await supabase.rpc("leave_group_conversation", {
    p_conversation_id: conversationId,
  });
  if (error) {
    return { error: formatGroupActionError(error, "Không thể rời khỏi nhóm.") };
  }
  return { error: null };
}

export async function countUnreadMessages(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  currentUserId: string,
  lastReadAt: string | null,
): Promise<{ count: number; error: string | null }> {
  let query = supabase
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", conversationId)
    .neq("sender_id", currentUserId);
  if (lastReadAt) query = query.gt("created_at", lastReadAt);

  const { count, error } = await query;
  return {
    count: count ?? 0,
    error: error ? describeSupabaseError(error) : null,
  };
}

export async function updateConversationMute(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  userId: string,
  mutedUntil: string | null,
): Promise<{ error: string | null }> {
  const { error } = await supabase
    .from("conversation_members")
    .update({ muted_until: mutedUntil })
    .eq("conversation_id", conversationId)
    .eq("user_id", userId);

  if (error) {
    return {
      error:
        error.code === "42703" || error.code === "PGRST204"
          ? "Chưa chạy migration cột muted_until trên Supabase."
          : describeSupabaseError(error) || "Không thể cập nhật cài đặt thông báo.",
    };
  }
  return { error: null };
}

export function maxIsoTimestamp(...values: Array<string | null | undefined>): string | null {
  let latest: string | null = null;
  let latestMs = Number.NEGATIVE_INFINITY;
  for (const value of values) {
    if (typeof value !== "string" || !value) continue;
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > latestMs) {
      latestMs = parsed;
      latest = value;
    }
  }
  return latest;
}

export async function clearConversationForMe(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  userId: string,
): Promise<{ clearedAt: string | null; error: string | null }> {
  const rpcResult = await supabase.rpc("clear_conversation_for_me", {
    p_conversation_id: conversationId,
  });

  if (!rpcResult.error && typeof rpcResult.data === "string" && rpcResult.data) {
    return { clearedAt: rpcResult.data, error: null };
  }

  const isMissingRpc =
    rpcResult.error?.code === "42883" ||
    rpcResult.error?.code === "PGRST202";
  if (rpcResult.error && !isMissingRpc) {
    return {
      clearedAt: null,
      error: describeSupabaseError(rpcResult.error) || "Không thể xóa đoạn chat.",
    };
  }

  const clearedAt = new Date().toISOString();
  const { data, error } = await supabase
    .from("conversation_members")
    .update({
      cleared_at: clearedAt,
    })
    .eq("conversation_id", conversationId)
    .eq("user_id", userId)
    .select("cleared_at")
    .maybeSingle();

  if (error) {
    return {
      clearedAt: null,
      error:
        error.code === "42703" || error.code === "PGRST204"
          ? "Chưa chạy migration cột cleared_at trên Supabase."
          : describeSupabaseError(error) || "Không thể xóa đoạn chat.",
    };
  }
  if (!data?.cleared_at) {
    return {
      clearedAt: null,
      error: "Không tìm thấy thành viên cuộc trò chuyện để xóa.",
    };
  }
  return { clearedAt: data.cleared_at, error: null };
}

export async function acceptMessageRequest(
  supabase: SupabaseBrowserClient,
  conversationId: string,
): Promise<{ error: string | null }> {
  const { error } = await supabase.rpc("accept_message_request", {
    p_conversation_id: conversationId,
  });
  if (error) {
    return {
      error: describeSupabaseError(error) || "Không thể chấp nhận tin nhắn chờ.",
    };
  }
  return { error: null };
}

export function sortConversationsWithPins(list: Conversation[]) {
  return [...list].sort((a, b) => {
    const aPinned = a.pinnedAt ?? "";
    const bPinned = b.pinnedAt ?? "";
    if (Boolean(aPinned) !== Boolean(bPinned)) {
      return aPinned ? -1 : 1;
    }
    if (aPinned && bPinned && aPinned !== bPinned) {
      const aPinMs = Date.parse(aPinned);
      const bPinMs = Date.parse(bPinned);
      if (Number.isFinite(aPinMs) && Number.isFinite(bPinMs) && aPinMs !== bPinMs) {
        return bPinMs - aPinMs;
      }
      const pinCmp = bPinned.localeCompare(aPinned);
      if (pinCmp !== 0) return pinCmp;
    }
    const aTime = a.lastMessageAt ?? "";
    const bTime = b.lastMessageAt ?? "";
    if (aTime !== bTime) {
      const aTimeMs = Date.parse(aTime);
      const bTimeMs = Date.parse(bTime);
      if (Number.isFinite(aTimeMs) && Number.isFinite(bTimeMs) && aTimeMs !== bTimeMs) {
        return bTimeMs - aTimeMs;
      }
      const timeCmp = bTime.localeCompare(aTime);
      if (timeCmp !== 0) return timeCmp;
    }
    return a.id.localeCompare(b.id);
  });
}

export async function setConversationPinned(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  userId: string,
  pinned: boolean,
): Promise<{ pinnedAt: string | null; error: string | null }> {
  const pinnedAt = pinned ? new Date().toISOString() : null;
  const { error } = await supabase
    .from("conversation_preferences")
    .upsert(
      {
        conversation_id: conversationId,
        user_id: userId,
        pinned_at: pinnedAt,
      },
      { onConflict: "conversation_id,user_id" },
    );
  if (error) {
    if (error.code === "42703" || error.code === "PGRST204") {
      return {
        pinnedAt: null,
        error: "Cơ sở dữ liệu chưa cập nhật tính năng ghim hội thoại. Hãy chạy migration mới.",
      };
    }
    return {
      pinnedAt: null,
      error: describeSupabaseError(error) || "Không thể cập nhật ghim đoạn chat.",
    };
  }
  return { pinnedAt, error: null };
}

export async function getOrCreateSavedConversation(
  supabase: SupabaseBrowserClient,
): Promise<{ conversationId: string | null; error: string | null }> {
  const { data, error } = await supabase.rpc("get_or_create_saved_conversation");
  if (error) {
    if (error.code === "42883" || error.code === "PGRST202") {
      return {
        conversationId: null,
        error: "Cơ sở dữ liệu chưa cập nhật tính năng Tin nhắn đã lưu. Hãy chạy migration mới.",
      };
    }
    return {
      conversationId: null,
      error: describeSupabaseError(error) || "Không thể mở Tin nhắn đã lưu.",
    };
  }
  return {
    conversationId: typeof data === "string" ? data : null,
    error: null,
  };
}

export async function setConversationArchived(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  archived: boolean,
): Promise<{ archivedAt: string | null; error: string | null }> {
  const { data, error } = await supabase.rpc("set_conversation_archived", {
    p_conversation_id: conversationId,
    p_archived: archived,
  });
  if (error) {
    return {
      archivedAt: null,
      error: describeSupabaseError(error) || "Không thể cập nhật trạng thái lưu trữ.",
    };
  }
  return {
    archivedAt: typeof data === "string" ? data : archived ? new Date().toISOString() : null,
    error: null,
  };
}

export async function loadDirectConversations(
  supabase: SupabaseBrowserClient,
  currentUserId: string,
): Promise<{ conversations: Conversation[]; error: boolean }> {
  const [membershipsResult, localCursorsResult] = await Promise.all([
    supabase
      .from("conversation_members")
      .select("conversation_id, last_read_at, muted_until, cleared_at, archived_at")
      .eq("user_id", currentUserId),
    supabase
      .from("user_conversation_read_cursors")
      .select("conversation_id, local_read_at")
      .eq("user_id", currentUserId),
  ]);

  let memberships = membershipsResult.data as Array<{
    conversation_id: string;
    last_read_at: string | null;
    muted_until?: string | null;
    cleared_at?: string | null;
    archived_at?: string | null;
  }> | null;
  let membershipError = membershipsResult.error;

  if (
    membershipError &&
    (membershipError.code === "42703" || membershipError.code === "PGRST204")
  ) {
    const legacyMemberships = await supabase
      .from("conversation_members")
      .select("conversation_id, last_read_at, muted_until, cleared_at")
      .eq("user_id", currentUserId);
    if (
      legacyMemberships.error &&
      (legacyMemberships.error.code === "42703" || legacyMemberships.error.code === "PGRST204")
    ) {
      const oldestMemberships = await supabase
        .from("conversation_members")
        .select("conversation_id, last_read_at")
        .eq("user_id", currentUserId);
      memberships = (oldestMemberships.data ?? []).map((row) => ({
        conversation_id: row.conversation_id as string,
        last_read_at: row.last_read_at as string | null,
        muted_until: null,
        cleared_at: null,
        archived_at: null,
      }));
      membershipError = oldestMemberships.error;
    } else {
      memberships = (legacyMemberships.data ?? []).map((row) => ({
        conversation_id: row.conversation_id as string,
        last_read_at: row.last_read_at as string | null,
        muted_until: (row.muted_until as string | null) ?? null,
        cleared_at: (row.cleared_at as string | null) ?? null,
        archived_at: null,
      }));
      membershipError = legacyMemberships.error;
    }
  }

  if (membershipError) return { conversations: [], error: true };

  const conversationIds = [...new Set((memberships ?? []).map((row) => row.conversation_id))];
  if (conversationIds.length === 0) return { conversations: [], error: false };
  const lastReadAtByConversation = new Map(
    (memberships ?? []).map((row) => [row.conversation_id, row.last_read_at as string | null]),
  );
  const localReadAtByConversation = new Map<string, string | null>(
    !localCursorsResult.error && Array.isArray(localCursorsResult.data)
      ? localCursorsResult.data.map((row) => [
          row.conversation_id as string,
          (row.local_read_at as string | null) ?? null,
        ])
      : [],
  );
  const mutedUntilByConversation = new Map(
    (memberships ?? []).map((row) => [row.conversation_id, (row.muted_until as string | null) ?? null]),
  );
  const clearedAtByConversation = new Map(
    (memberships ?? []).map((row) => [row.conversation_id, (row.cleared_at as string | null) ?? null]),
  );
  const archivedAtByConversation = new Map(
    (memberships ?? []).map((row) => [row.conversation_id, (row.archived_at as string | null) ?? null]),
  );
  const effectiveReadAtByConversation = new Map<string, string | null>();
  for (const conversationId of conversationIds) {
    effectiveReadAtByConversation.set(
      conversationId,
      maxIsoTimestamp(
        lastReadAtByConversation.get(conversationId) ?? null,
        localReadAtByConversation.get(conversationId) ?? null,
        clearedAtByConversation.get(conversationId) ?? null,
      ),
    );
  }

  const conversationResult = await supabase
    .from("conversations")
    .select("id, kind, created_by, inbox_status, request_initiator_id, request_message_count, title, avatar_url, avatar_path, created_at, last_message_at, dissolved_at, dissolved_by, disappearing_seconds, require_member_approval, messages(body, sender_id, created_at, recalled_at, mentions)")
    .in("id", conversationIds)
    .order("created_at", { ascending: false, referencedTable: "messages" })
    .limit(1, { referencedTable: "messages" });

  let conversationData: Array<{
    id: string;
    kind: string | null;
    created_by?: string | null;
    inbox_status?: string | null;
    request_initiator_id?: string | null;
    request_message_count?: number | null;
    title: string | null;
    avatar_url: string | null;
    avatar_path?: string | null;
    created_at?: string | null;
    last_message_at: string | null;
    dissolved_at?: string | null;
    dissolved_by?: string | null;
    disappearing_seconds?: number | null;
    require_member_approval?: boolean | null;
    messages?: Array<{
      body: string;
      sender_id: string | null;
      created_at: string;
      recalled_at?: string | null;
      mentions?: string[] | null;
    }>;
  }>;
  if (conversationResult.error) {
    const preMentionResult = await supabase
      .from("conversations")
      .select("id, kind, created_by, inbox_status, request_initiator_id, request_message_count, title, avatar_url, avatar_path, created_at, last_message_at, dissolved_at, dissolved_by, disappearing_seconds, require_member_approval, messages(body, sender_id, created_at, recalled_at)")
      .in("id", conversationIds)
      .order("created_at", { ascending: false, referencedTable: "messages" })
      .limit(1, { referencedTable: "messages" });
    if (!preMentionResult.error) {
      conversationData = preMentionResult.data ?? [];
    } else {
      const preApprovalResult = await supabase
        .from("conversations")
        .select("id, kind, created_by, inbox_status, request_initiator_id, request_message_count, title, avatar_url, avatar_path, created_at, last_message_at, dissolved_at, dissolved_by, disappearing_seconds, messages(body, sender_id, created_at, recalled_at)")
        .in("id", conversationIds)
        .order("created_at", { ascending: false, referencedTable: "messages" })
        .limit(1, { referencedTable: "messages" });
      if (!preApprovalResult.error) {
        conversationData = preApprovalResult.data ?? [];
      } else {
        const preSuiteResult = await supabase
          .from("conversations")
          .select("id, kind, created_by, inbox_status, request_initiator_id, request_message_count, title, avatar_url, avatar_path, created_at, last_message_at, dissolved_at, dissolved_by, messages(body, sender_id, created_at, recalled_at)")
          .in("id", conversationIds)
          .order("created_at", { ascending: false, referencedTable: "messages" })
          .limit(1, { referencedTable: "messages" });
        if (!preSuiteResult.error) {
          conversationData = preSuiteResult.data ?? [];
        } else {
          const legacyConversationResult = await supabase
            .from("conversations")
            .select("id, kind, created_by, title, avatar_url, avatar_path, created_at, last_message_at, dissolved_at, dissolved_by, messages(body, sender_id, created_at, recalled_at)")
            .in("id", conversationIds)
            .order("created_at", { ascending: false, referencedTable: "messages" })
            .limit(1, { referencedTable: "messages" });
          if (legacyConversationResult.error) {
            const oldestConversationResult = await supabase
              .from("conversations")
              .select("id, kind, created_by, title, avatar_url, created_at, last_message_at, messages(body, sender_id, created_at, recalled_at)")
              .in("id", conversationIds)
              .order("created_at", { ascending: false, referencedTable: "messages" })
              .limit(1, { referencedTable: "messages" });
            if (oldestConversationResult.error) return { conversations: [], error: true };
            conversationData = oldestConversationResult.data ?? [];
          } else {
            conversationData = legacyConversationResult.data ?? [];
          }
        }
      }
    }
  } else {
    conversationData = conversationResult.data ?? [];
  }
  const conversationRows = conversationData.map((row) => ({
    ...row,
    created_by: row.created_by ?? null,
    inbox_status: row.inbox_status === "request" ? ("request" as const) : ("normal" as const),
    request_initiator_id: row.request_initiator_id ?? null,
    request_message_count: typeof row.request_message_count === "number" ? row.request_message_count : 0,
    avatar_path: row.avatar_path ?? null,
    created_at: row.created_at ?? null,
    dissolved_at: row.dissolved_at ?? null,
    dissolved_by: row.dissolved_by ?? null,
  }));
  const unreadCountByConversation = new Map<string, number>();
  const unreadMentionConversations = new Set<string>();
  const conversationIdsNeedingCount = conversationRows
    .filter((row) => {
      const latestMessage = row.messages?.[0];
      if (!latestMessage) return false;
      const effectiveReadAt = effectiveReadAtByConversation.get(row.id) ?? null;
      return !(
        effectiveReadAt &&
        Date.parse(effectiveReadAt) >= Date.parse(latestMessage.created_at)
      );
    })
    .map((row) => row.id);

  const loadUnreadCounts = async () => {
    if (conversationIdsNeedingCount.length === 0) return;

    const [{ data: unreadRows, error: unreadError }, { data: mentionRows, error: mentionError }] =
      await Promise.all([
        supabase.rpc("get_unread_message_counts", { p_conversation_ids: conversationIdsNeedingCount }),
        supabase.rpc("get_unread_mention_conversation_ids", {
          p_conversation_ids: conversationIdsNeedingCount,
        }),
      ]);

    if (!unreadError && Array.isArray(unreadRows)) {
      for (const row of unreadRows as Array<{ conversation_id: string; unread_count: number | string }>) {
        if (typeof row.conversation_id === "string") {
          const parsedCount = Number(row.unread_count);
          unreadCountByConversation.set(
            row.conversation_id,
            Number.isFinite(parsedCount) && parsedCount > 0 ? parsedCount : 0,
          );
        }
      }
    } else {
      // Keep the list usable on projects where the new batch RPC has not been migrated yet.
      if (unreadError && process.env.NODE_ENV === "development") {
        console.error(
          `[chat] failed to count unread messages: ${describeSupabaseError(unreadError)}`,
        );
      }
    }

    if (!mentionError && Array.isArray(mentionRows)) {
      for (const row of mentionRows as Array<{ conversation_id?: unknown }>) {
        if (typeof row.conversation_id === "string") {
          unreadMentionConversations.add(row.conversation_id);
        }
      }
    } else {
      for (const row of conversationRows) {
        if (!conversationIdsNeedingCount.includes(row.id)) continue;
        const latestMessage = row.messages?.[0];
        if (
          latestMessage &&
          latestMessage.sender_id !== currentUserId &&
          !latestMessage.recalled_at &&
          Array.isArray(latestMessage.mentions) &&
          latestMessage.mentions.includes(currentUserId)
        ) {
          unreadMentionConversations.add(row.id);
        }
      }
    }
  };

  const loadPreferences = async () => {
    const primary = await supabase
      .from("conversation_preferences")
      .select("conversation_id, theme, emoji, nickname, muted, avatar_path, wallpaper_path, pinned_at")
      .eq("user_id", currentUserId)
      .in("conversation_id", conversationIds);
    if (
      primary.error &&
      (primary.error.code === "42703" || primary.error.code === "PGRST204")
    ) {
      const withoutPinned = await supabase
        .from("conversation_preferences")
        .select("conversation_id, theme, emoji, nickname, muted, avatar_path, wallpaper_path")
        .eq("user_id", currentUserId)
        .in("conversation_id", conversationIds);
      if (!withoutPinned.error) {
        return {
          data: (withoutPinned.data ?? []).map((row) => ({ ...row, pinned_at: null as string | null })),
          error: withoutPinned.error,
          hasWallpaperColumn: true,
        };
      }
      const legacy = await supabase
        .from("conversation_preferences")
        .select("conversation_id, theme, emoji, nickname, muted, avatar_path")
        .eq("user_id", currentUserId)
        .in("conversation_id", conversationIds);
      return {
        data: (legacy.data ?? []).map((row) => ({
          ...row,
          wallpaper_path: null as string | null,
          pinned_at: null as string | null,
        })),
        error: legacy.error,
        hasWallpaperColumn: false,
      };
    }
    return {
      data: (primary.data ?? []) as Array<{
        conversation_id: string;
        theme: unknown;
        emoji: unknown;
        nickname: unknown;
        muted: unknown;
        avatar_path: unknown;
        wallpaper_path?: unknown;
        pinned_at?: unknown;
      }>,
      error: primary.error,
      hasWallpaperColumn: true,
    };
  };
  const memberQuery = supabase
    .from("conversation_members")
    .select("conversation_id, user_id")
    .in("conversation_id", conversationIds);
  const [, preferencesResult, memberResult] = await Promise.all([
    loadUnreadCounts(),
    loadPreferences(),
    memberQuery,
  ]);

  const preferencesByConversation = new Map<string, ConversationPreferences>();
  if (!preferencesResult.error) {
    for (const preference of preferencesResult.data) {
      const convId = preference.conversation_id;
      const dbWallpaperPath =
        typeof preference.wallpaper_path === "string" && preference.wallpaper_path
          ? preference.wallpaper_path
          : null;
      const fallbackWallpaperPath =
        !preferencesResult.hasWallpaperColumn
          ? getLocalConversationWallpaperPath(currentUserId, convId)
          : undefined;
      if (preferencesResult.hasWallpaperColumn) {
        setLocalConversationWallpaperPath(currentUserId, convId, null);
      }
      preferencesByConversation.set(convId, {
        theme: normalizeConversationTheme(preference.theme),
        emoji: preference.emoji as string,
        nickname: preference.nickname as string | null,
        muted: preference.muted as boolean,
        avatar_path: preference.avatar_path as string | null,
        wallpaper_path:
          fallbackWallpaperPath !== undefined ? fallbackWallpaperPath : dbWallpaperPath,
        pinned_at: typeof preference.pinned_at === "string" ? preference.pinned_at : null,
      });
    }
    if (!preferencesResult.hasWallpaperColumn) {
      for (const convId of conversationIds) {
        if (preferencesByConversation.has(convId)) continue;
        const fallbackWallpaperPath = getLocalConversationWallpaperPath(currentUserId, convId);
        if (fallbackWallpaperPath) {
          preferencesByConversation.set(convId, {
            theme: "blue",
            emoji: "👍",
            nickname: null,
            muted: false,
            avatar_path: null,
            wallpaper_path: fallbackWallpaperPath,
          });
        }
      }
    }
  } else if (
    preferencesResult.error.code !== "42P01" &&
    preferencesResult.error.code !== "PGRST205"
  ) {
    return { conversations: [], error: true };
  }

  if (memberResult.error) {
    return { conversations: [], error: true };
  }

  const counterpartByConversation = new Map<string, string>();
  const memberIdsByConversation = new Map<string, string[]>();
  for (const member of memberResult.data ?? []) {
    const members = memberIdsByConversation.get(member.conversation_id) ?? [];
    members.push(member.user_id);
    memberIdsByConversation.set(member.conversation_id, members);
    if (member.user_id !== currentUserId) {
      counterpartByConversation.set(member.conversation_id, member.user_id);
    }
  }

  const counterpartIds = [...new Set((memberResult.data ?? []).map((member) => member.user_id))];
  const avatarPaths = [...new Set([
    ...conversationRows.flatMap((row) => row.avatar_path ? [row.avatar_path] : []),
    ...[...preferencesByConversation.values()].flatMap((preference) => [
      ...(preference.avatar_path ? [preference.avatar_path] : []),
      ...(preference.wallpaper_path ? [preference.wallpaper_path] : []),
    ]),
  ])];
  const loadProfiles = async () => {
    if (counterpartIds.length === 0) return { profiles: [] as UserProfile[], error: null };

    const { data, error } = await supabase
      .from("profiles")
      .select("id, username, display_name, avatar_url")
      .in("id", counterpartIds);

    return { profiles: data ?? [], error };
  };
  const loadSignedAvatars = async () => {
    if (avatarPaths.length === 0) return [];
    try {
      const { data } = await supabase.storage
        .from("haloo-chat-attachments")
        .createSignedUrls(avatarPaths, 60 * 60);
      return data ?? [];
    } catch {
      // Keep conversations usable if signed avatar fetching fails
      return [];
    }
  };
  const [profileResult, signedAvatars] = await Promise.all([
    loadProfiles(),
    loadSignedAvatars(),
  ]);
  if (profileResult.error) return { conversations: [], error: true };

  const profileById = new Map(
    profileResult.profiles.map((profile) => [profile.id, profile as UserProfile]),
  );
  const signedAvatarByPath = new Map<string, string>();
  for (const item of signedAvatars) {
    if (item.path && item.signedUrl) {
      signedAvatarByPath.set(item.path, item.signedUrl);
    }
  }
  for (const preference of preferencesByConversation.values()) {
    if (preference.avatar_path) {
      preference.avatar_url = signedAvatarByPath.get(preference.avatar_path) ?? null;
    }
    if (preference.wallpaper_path) {
      preference.wallpaper_url = signedAvatarByPath.get(preference.wallpaper_path) ?? null;
    }
  }

  const isEnglish = getAppSettingsSnapshot().language === "en";
  const conversations: Conversation[] = conversationRows.flatMap((row): Conversation[] => {
    const latestMessage = row.messages?.[0];
    const clearedAt = clearedAtByConversation.get(row.id) ?? null;
    if (clearedAt) {
      const latestMs = latestMessage ? Date.parse(latestMessage.created_at) : Number.NaN;
      const clearedMs = Date.parse(clearedAt);
      if (!latestMessage || (Number.isFinite(latestMs) && Number.isFinite(clearedMs) && latestMs <= clearedMs)) {
        return [];
      }
    }
    // Hide uninitiated 0-message request threads from recipient until initiator sends message #1
    if (
      row.kind === "direct" &&
      row.inbox_status === "request" &&
      row.request_initiator_id &&
      row.request_initiator_id !== currentUserId &&
      !latestMessage
    ) {
      return [];
    }
    const archivedAt = archivedAtByConversation.get(row.id) ?? null;
    const mutedUntil = mutedUntilByConversation.get(row.id) ?? null;
    const rawPreference = preferencesByConversation.get(row.id);
    const effectiveMuted = Boolean(archivedAt) || isConversationMuted(mutedUntil, rawPreference?.muted);
    const resolvedPreferences = rawPreference
      ? { ...rawPreference, muted: effectiveMuted }
      : effectiveMuted
        ? {
            theme: "blue" as const,
            emoji: "👍",
            nickname: null,
            muted: true,
            avatar_path: null,
          }
        : undefined;
    const lastMessage = latestMessage
      ? latestMessage.recalled_at
        ? "Tin nhắn đã thu hồi"
        : latestMessage.body.trim() || "Tệp đính kèm"
      : row.kind === "saved"
        ? "Ghi chú cá nhân & tệp đã lưu"
        : "Nhấn để chat";
    const lastMessageAt =
      latestMessage?.created_at ??
      row.last_message_at ??
      (row.kind === "group" || row.kind === "saved" ? row.created_at : null);
    const unreadMessageCount = row.kind === "saved" ? 0 : unreadCountByConversation.get(row.id) ?? 0;
    const hasUnreadMessage = unreadMessageCount > 0;
    const hasUnreadMention = hasUnreadMessage && unreadMentionConversations.has(row.id);
    const pinnedAt = rawPreference?.pinned_at ?? null;
    if (row.kind === "saved") {
      const savedTitle = isEnglish ? "Saved Messages" : "Tin nhắn đã lưu";
      return [{
        id: row.id,
        kind: "saved",
        created_by: row.created_by ?? null,
        disappearing_seconds: row.disappearing_seconds ?? null,
        inbox_status: "normal",
        request_initiator_id: null,
        request_message_count: 0,
        title: savedTitle,
        avatar_url: null,
        preferences: resolvedPreferences,
        mutedUntil: null,
        archivedAt,
        clearedAt,
        pinnedAt,
        participant: {
          id: row.id,
          username: null,
          display_name: savedTitle,
          avatar_url: null,
        },
        lastMessage,
        lastMessageAt,
        lastMessageSenderId: latestMessage?.sender_id ?? null,
        hasUnreadMessage: false,
        hasUnreadMention: false,
        unreadMessageCount: 0,
      }];
    }
    if (row.kind === "group") {
      const avatarUrl = row.avatar_path
        ? signedAvatarByPath.get(row.avatar_path) ?? row.avatar_url ?? null
        : row.avatar_url ?? null;
      const members = (memberIdsByConversation.get(row.id) ?? [])
        .flatMap((memberId) => {
          const profile = profileById.get(memberId);
          return profile ? [profile] : [];
        })
        .sort((a, b) => a.display_name.localeCompare(b.display_name, isEnglish ? "en" : "vi"));
      const memberNames = members
        .filter((member) => member.id !== currentUserId)
        .map((member) => member.display_name.trim())
        .filter(Boolean);
      const generatedGroupTitle = memberNames.length > 3
        ? `${memberNames.slice(0, 3).join(", ")} +${memberNames.length - 3}`
        : memberNames.join(", ");
      const groupTitle = row.title?.trim() || generatedGroupTitle || (isEnglish ? "Group chat" : "Nhóm trò chuyện");
      return [{
        id: row.id,
        kind: "group",
        created_by: row.created_by ?? null,
        dissolved_at: row.dissolved_at ?? null,
        dissolved_by: row.dissolved_by ?? null,
        disappearing_seconds: row.disappearing_seconds ?? null,
        require_member_approval: Boolean(row.require_member_approval),
        inbox_status: "normal",
        request_initiator_id: null,
        request_message_count: 0,
        title: groupTitle,
        avatar_url: avatarUrl,
        avatar_path: row.avatar_path ?? null,
        members,
        memberCount: memberIdsByConversation.get(row.id)?.length ?? members.length,
        preferences: resolvedPreferences,
        mutedUntil,
        archivedAt,
        clearedAt,
        pinnedAt,
        participant: {
          id: row.id,
          username: null,
          display_name: groupTitle,
          avatar_url: avatarUrl,
        },
        lastMessage,
        lastMessageAt,
        lastMessageSenderId: latestMessage?.sender_id ?? null,
        hasUnreadMessage,
        hasUnreadMention,
        unreadMessageCount,
      }];
    }

    const participantId = counterpartByConversation.get(row.id);
    const participant = participantId ? profileById.get(participantId) : undefined;
    if (!participant) return [];

    return [{
      id: row.id,
      kind: "direct",
      created_by: row.created_by ?? null,
      disappearing_seconds: row.disappearing_seconds ?? null,
      inbox_status: row.inbox_status,
      request_initiator_id: row.request_initiator_id,
      request_message_count: row.request_message_count,
      title: null,
      avatar_url: null,
      preferences: resolvedPreferences,
      mutedUntil,
      archivedAt,
      clearedAt,
      pinnedAt,
      participant: {
        ...participant,
        display_name: rawPreference?.nickname?.trim() || participant.display_name,
      },
      lastMessage,
      lastMessageAt,
      lastMessageSenderId: latestMessage?.sender_id ?? null,
      hasUnreadMessage,
      hasUnreadMention: false,
      unreadMessageCount,
    }];
  });

  const sortedConversations = sortConversationsWithPins(conversations);

  return { conversations: sortedConversations, error: false };
}

export async function setGroupMemberApproval(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  requireApproval: boolean,
): Promise<{ require_member_approval?: boolean; error: string | null }> {
  const { data, error } = await supabase.rpc("set_group_member_approval", {
    p_conversation_id: conversationId,
    p_require_approval: requireApproval,
  });
  if (error) {
    if (error.code === "42883" || error.code === "PGRST202") {
      return { error: "Cơ sở dữ liệu chưa cập nhật tính năng duyệt thành viên. Hãy chạy migration mới." };
    }
    return { error: describeSupabaseError(error) || "Không thể cập nhật cài đặt duyệt thành viên." };
  }
  const payload = (data && typeof data === "object" ? data : {}) as {
    require_member_approval?: unknown;
  };
  return {
    require_member_approval:
      typeof payload.require_member_approval === "boolean"
        ? payload.require_member_approval
        : requireApproval,
    error: null,
  };
}

export async function fetchGroupJoinRequests(
  supabase: SupabaseBrowserClient,
  conversationId: string,
): Promise<{ requests: GroupJoinRequest[]; error: string | null }> {
  const { data, error } = await supabase
    .from("group_join_requests")
    .select("id, conversation_id, target_user_id, invited_by, status, reviewed_by, reviewed_at, created_at")
    .eq("conversation_id", conversationId)
    .eq("status", "pending")
    .order("created_at", { ascending: false });

  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") {
      return { requests: [], error: null };
    }
    return { requests: [], error: describeSupabaseError(error) };
  }

  const rows = (data ?? []) as GroupJoinRequest[];
  if (rows.length === 0) return { requests: [], error: null };

  const profileIds = [
    ...new Set(
      rows.flatMap((row) => [row.target_user_id, row.invited_by]).filter(Boolean),
    ),
  ];
  const profileMap = new Map<string, UserProfile>();
  if (profileIds.length > 0) {
    const { data: profiles } = await supabase
      .from("profiles")
      .select("id, username, display_name, avatar_url")
      .in("id", profileIds);
    for (const profile of (profiles ?? []) as UserProfile[]) {
      profileMap.set(profile.id, profile);
    }
  }

  return {
    requests: rows.map((row) => ({
      ...row,
      target_profile: profileMap.get(row.target_user_id) ?? null,
      inviter_profile: profileMap.get(row.invited_by) ?? null,
    })),
    error: null,
  };
}

export async function reviewGroupJoinRequest(
  supabase: SupabaseBrowserClient,
  requestId: string,
  decision: "approved" | "rejected",
): Promise<{
  status: "approved" | "rejected";
  targetUserId: string | null;
  systemMessage: ChatMessage | null;
  error: string | null;
}> {
  const { data, error } = await supabase.rpc("review_group_join_request", {
    p_request_id: requestId,
    p_decision: decision,
  });
  if (error) {
    return {
      status: decision,
      targetUserId: null,
      systemMessage: null,
      error: describeSupabaseError(error) || "Không thể xử lý yêu cầu tham gia.",
    };
  }
  const payload = (data && typeof data === "object" ? data : {}) as {
    status?: unknown;
    target_user_id?: unknown;
    message?: unknown;
  };
  return {
    status: payload.status === "rejected" ? "rejected" : "approved",
    targetUserId: typeof payload.target_user_id === "string" ? payload.target_user_id : null,
    systemMessage:
      payload.message && typeof payload.message === "object"
        ? (payload.message as ChatMessage)
        : null,
    error: null,
  };
}
