import type { SupabaseBrowserClient } from "@/lib/supabase/client";
import type { Conversation, UserProfile } from "@/types/chat";

export async function loadDirectConversations(
  supabase: SupabaseBrowserClient,
  currentUserId: string,
): Promise<{ conversations: Conversation[]; error: boolean }> {
  const { data: memberships, error: membershipError } = await supabase
    .from("conversation_members")
    .select("conversation_id")
    .eq("user_id", currentUserId);

  if (membershipError) return { conversations: [], error: true };

  const conversationIds = [...new Set((memberships ?? []).map((row) => row.conversation_id))];
  if (conversationIds.length === 0) return { conversations: [], error: false };

  const [conversationResult, memberResult] = await Promise.all([
    supabase
      .from("conversations")
      .select("id, last_message_at")
      .eq("kind", "direct")
      .in("id", conversationIds),
    supabase
      .from("conversation_members")
      .select("conversation_id, user_id")
      .in("conversation_id", conversationIds)
      .neq("user_id", currentUserId),
  ]);

  if (conversationResult.error || memberResult.error) {
    return { conversations: [], error: true };
  }

  const rows = conversationResult.data ?? [];
  const counterpartByConversation = new Map<string, string>();
  for (const member of memberResult.data ?? []) {
    counterpartByConversation.set(member.conversation_id, member.user_id);
  }

  const counterpartIds = [...new Set(counterpartByConversation.values())];
  if (rows.length === 0 || counterpartIds.length === 0) {
    return { conversations: [], error: false };
  }

  const { data: profiles, error: profileQueryError } = await supabase
    .from("profiles")
    .select("id, username, display_name, avatar_url")
    .in("id", counterpartIds);

  if (profileQueryError) return { conversations: [], error: true };

  const profileById = new Map(
    (profiles ?? []).map((profile) => [profile.id, profile as UserProfile]),
  );
  const conversations = rows.flatMap((row) => {
    const participantId = counterpartByConversation.get(row.id);
    const participant = participantId ? profileById.get(participantId) : undefined;
    if (!participant) return [];

    return [{
      id: row.id,
      participant,
      lastMessage: row.last_message_at ? "Mở để xem tin nhắn" : "Chưa có tin nhắn",
      lastMessageAt: row.last_message_at,
    }];
  });

  conversations.sort((a, b) => {
    const aTime = a.lastMessageAt ?? "";
    const bTime = b.lastMessageAt ?? "";
    return bTime.localeCompare(aTime);
  });

  return { conversations, error: false };
}

