import type { SupabaseBrowserClient } from "@/lib/supabase/client";
import { describeSupabaseError } from "@/lib/chat/chat-utils";
import type { Conversation, ConversationPreferences, UserProfile } from "@/types/chat";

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

export async function loadDirectConversations(
  supabase: SupabaseBrowserClient,
  currentUserId: string,
): Promise<{ conversations: Conversation[]; error: boolean }> {
  const { data: memberships, error: membershipError } = await supabase
    .from("conversation_members")
    .select("conversation_id, last_read_at")
    .eq("user_id", currentUserId);

  if (membershipError) return { conversations: [], error: true };

  const conversationIds = [...new Set((memberships ?? []).map((row) => row.conversation_id))];
  if (conversationIds.length === 0) return { conversations: [], error: false };
  const lastReadAtByConversation = new Map(
    memberships.map((row) => [row.conversation_id, row.last_read_at as string | null]),
  );

  const conversationResult = await supabase
    .from("conversations")
    .select("id, kind, title, avatar_url, avatar_path, last_message_at, messages(body, sender_id, created_at, recalled_at)")
    .in("id", conversationIds)
    .order("created_at", { ascending: false, referencedTable: "messages" })
    .limit(1, { referencedTable: "messages" });

  let conversationData: Array<{
    id: string;
    kind: string | null;
    title: string | null;
    avatar_url: string | null;
    avatar_path?: string | null;
    last_message_at: string | null;
    messages?: Array<{
      body: string;
      sender_id: string | null;
      created_at: string;
      recalled_at?: string | null;
    }>;
  }>;
  if (conversationResult.error) {
    const legacyConversationResult = await supabase
      .from("conversations")
      .select("id, kind, title, avatar_url, last_message_at, messages(body, sender_id, created_at, recalled_at)")
      .in("id", conversationIds)
      .order("created_at", { ascending: false, referencedTable: "messages" })
      .limit(1, { referencedTable: "messages" });
    if (legacyConversationResult.error) return { conversations: [], error: true };
    conversationData = legacyConversationResult.data ?? [];
  } else {
    conversationData = conversationResult.data ?? [];
  }
  const conversationRows = conversationData.map((row) => ({
    ...row,
    avatar_path: row.avatar_path ?? null,
  }));
  const unreadCountResults = await Promise.all(conversationRows.map(async (row) => {
    const latestMessage = row.messages?.[0];
    if (!latestMessage) return [row.id, 0] as const;
    const lastReadAt = lastReadAtByConversation.get(row.id) ?? null;
    if (
      lastReadAt &&
      Date.parse(lastReadAt) >= Date.parse(latestMessage.created_at)
    ) {
      return [row.id, 0] as const;
    }

    const result = await countUnreadMessages(
      supabase,
      row.id,
      currentUserId,
      lastReadAt,
    );
    return [row.id, result.error ? null : result.count] as const;
  }));
  const unreadCountByConversation = new Map(
    unreadCountResults.map(([conversationId, count]) => [conversationId, count ?? 0]),
  );

  const preferencesResult = await supabase
    .from("conversation_preferences")
    .select("conversation_id, theme, emoji, nickname, muted, avatar_path")
    .eq("user_id", currentUserId)
    .in("conversation_id", conversationIds);
  const preferencesByConversation = new Map<string, ConversationPreferences>();
  if (!preferencesResult.error) {
    for (const preference of preferencesResult.data ?? []) {
      preferencesByConversation.set(preference.conversation_id as string, {
        theme: preference.theme as ConversationPreferences["theme"],
        emoji: preference.emoji as string,
        nickname: preference.nickname as string | null,
        muted: preference.muted as boolean,
        avatar_path: preference.avatar_path as string | null,
      });
    }
  } else if (
    preferencesResult.error.code !== "42P01" &&
    preferencesResult.error.code !== "PGRST205"
  ) {
    return { conversations: [], error: true };
  }
  const preferenceAvatarPaths = [...new Set(
    [...preferencesByConversation.values()].flatMap((preference) =>
      preference.avatar_path ? [preference.avatar_path] : [],
    ),
  )];
  if (preferenceAvatarPaths.length > 0) {
    try {
      const { data: signedList } = await supabase.storage
        .from("haloo-chat-attachments")
        .createSignedUrls(preferenceAvatarPaths, 60 * 60);
      if (signedList) {
        const urlMap = new Map(
          signedList
            .filter((item): item is typeof item & { path: string; signedUrl: string } => Boolean(item.path && item.signedUrl))
            .map((item) => [item.path, item.signedUrl]),
        );
        for (const preference of preferencesByConversation.values()) {
          if (preference.avatar_path && urlMap.has(preference.avatar_path)) {
            preference.avatar_url = urlMap.get(preference.avatar_path) ?? null;
          }
        }
      }
    } catch {
      // Keep conversations usable if signed avatar fetching fails
    }
  }

  const memberResult = await supabase
    .from("conversation_members")
    .select("conversation_id, user_id")
    .in("conversation_id", conversationIds)
    .neq("user_id", currentUserId);

  if (memberResult.error) {
    return { conversations: [], error: true };
  }

  const counterpartByConversation = new Map<string, string>();
  for (const member of memberResult.data ?? []) {
    counterpartByConversation.set(member.conversation_id, member.user_id);
  }

  const counterpartIds = [...new Set(counterpartByConversation.values())];
  let profileById = new Map<string, UserProfile>();

  if (counterpartIds.length > 0) {
    const { data: profiles, error: profileQueryError } = await supabase
      .from("profiles")
      .select("id, username, display_name, avatar_url")
      .in("id", counterpartIds);

    if (profileQueryError) return { conversations: [], error: true };

    profileById = new Map(
      (profiles ?? []).map((profile) => [profile.id, profile as UserProfile]),
    );
  }

  const signedAvatarByPath = new Map<string, string>();
  const avatarPaths = [...new Set(conversationRows.flatMap((row) => row.avatar_path ? [row.avatar_path] : []))];
  if (avatarPaths.length > 0) {
    try {
      const { data: signedList } = await supabase.storage
        .from("haloo-chat-attachments")
        .createSignedUrls(avatarPaths, 60 * 60);
      if (signedList) {
        for (const item of signedList) {
          if (item.path && item.signedUrl) signedAvatarByPath.set(item.path, item.signedUrl);
        }
      }
    } catch {
      // Keep conversations usable if signed avatar fetching fails
    }
  }

  const conversations: Conversation[] = conversationRows.flatMap((row): Conversation[] => {
    const latestMessage = row.messages?.[0];
    const lastMessage = latestMessage
      ? latestMessage.recalled_at
        ? "Tin nhắn đã thu hồi"
        : latestMessage.body.trim() || "Tệp đính kèm"
      : "Nhấn để chat";
    const lastMessageAt = latestMessage?.created_at ?? row.last_message_at;
    const unreadMessageCount = unreadCountByConversation.get(row.id) ?? 0;
    const hasUnreadMessage = unreadMessageCount > 0;
    if (row.kind === "group") {
      const groupTitle = row.title?.trim() || "Nhóm trò chuyện";
      const avatarUrl = row.avatar_path
        ? signedAvatarByPath.get(row.avatar_path) ?? row.avatar_url ?? null
        : row.avatar_url ?? null;
      return [{
        id: row.id,
        kind: "group",
        title: groupTitle,
        avatar_url: avatarUrl,
        avatar_path: row.avatar_path ?? null,
        preferences: preferencesByConversation.get(row.id),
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
        unreadMessageCount,
      }];
    }

    const participantId = counterpartByConversation.get(row.id);
    const participant = participantId ? profileById.get(participantId) : undefined;
    if (!participant) return [];

    return [{
      id: row.id,
      kind: "direct",
      title: null,
      avatar_url: null,
      preferences: preferencesByConversation.get(row.id),
      participant: {
        ...participant,
        display_name: preferencesByConversation.get(row.id)?.nickname?.trim() || participant.display_name,
      },
      lastMessage,
      lastMessageAt,
      lastMessageSenderId: latestMessage?.sender_id ?? null,
      hasUnreadMessage,
      unreadMessageCount,
    }];
  });

  conversations.sort((a, b) => {
    const aTime = a.lastMessageAt ?? "";
    const bTime = b.lastMessageAt ?? "";
    return bTime.localeCompare(aTime);
  });

  return { conversations, error: false };
}
