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

  let conversationRows: Array<{ id: string; kind?: string | null; title?: string | null; avatar_url?: string | null; last_message_at: string | null }> = [];
  
  const conversationResult = await supabase
    .from("conversations")
    .select("id, kind, title, avatar_url, last_message_at")
    .in("id", conversationIds);

  if (conversationResult.error) {
    // Graceful fallback for database schemas prior to group conversation migration
    const fallbackResult = await supabase
      .from("conversations")
      .select("id, last_message_at")
      .eq("kind", "direct")
      .in("id", conversationIds);
    if (fallbackResult.error) return { conversations: [], error: true };
    conversationRows = (fallbackResult.data ?? []).map((row) => ({ ...row, kind: "direct" }));
  } else {
    conversationRows = conversationResult.data ?? [];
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

  const conversations: Conversation[] = conversationRows.flatMap((row): Conversation[] => {
    if (row.kind === "group") {
      const groupTitle = row.title?.trim() || "Nhóm trò chuyện";
      return [{
        id: row.id,
        kind: "group",
        title: groupTitle,
        avatar_url: row.avatar_url ?? null,
        participant: {
          id: row.id,
          username: null,
          display_name: groupTitle,
          avatar_url: row.avatar_url ?? null,
        },
        lastMessage: row.last_message_at ? "Mở để xem tin nhắn" : "Chưa có tin nhắn",
        lastMessageAt: row.last_message_at,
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

