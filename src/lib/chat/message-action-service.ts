import type { SupabaseBrowserClient } from "@/lib/supabase/client";
import type { ChatMessage } from "@/types/chat";

export type MessageReaction = {
  id: string;
  conversation_id: string;
  message_id: string;
  user_id: string;
  reaction_emoji: string;
  profile?: { display_name: string; avatar_url: string | null } | null;
};

export type ConversationPin = {
  conversation_id: string;
  message_id: string;
  pinned_by: string;
  created_at: string;
  message?: Partial<ChatMessage> | null;
};

export async function loadMessageInteractions(
  client: SupabaseBrowserClient,
  conversationId: string,
) {
  const [reactionResult, pinResult] = await Promise.all([
    client
      .from("message_reactions")
      .select("id, conversation_id, message_id, user_id, reaction_emoji, profile:profiles!message_reactions_user_id_fkey(display_name, avatar_url)")
      .eq("conversation_id", conversationId),
    client
      .from("conversation_pins")
      .select("conversation_id, message_id, pinned_by, created_at, message:messages!conversation_pins_message_fk(id, sender_id, body, recalled_at, created_at)")
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: false }),
  ]);
  return {
    reactions: ((reactionResult.data ?? []) as unknown as Array<Omit<MessageReaction, "profile"> & {
      profile?: { display_name: string; avatar_url: string | null } | { display_name: string; avatar_url: string | null }[] | null;
    }>).map((reaction) => ({
      ...reaction,
      profile: Array.isArray(reaction.profile) ? reaction.profile[0] ?? null : reaction.profile,
    })),
    pins: ((pinResult.data ?? []) as unknown as Array<Omit<ConversationPin, "message"> & {
      message?: ConversationPin["message"] | NonNullable<ConversationPin["message"]>[] | null;
    }>).map((pin) => ({
      ...pin,
      message: Array.isArray(pin.message) ? pin.message[0] ?? null : pin.message,
    })),
    error: reactionResult.error ?? pinResult.error,
  };
}

export async function toggleMessageReaction(
  client: SupabaseBrowserClient,
  conversationId: string,
  messageId: string,
  userId: string,
  emoji: string,
) {
  const { data: existing, error: lookupError } = await client
    .from("message_reactions")
    .select("id")
    .eq("message_id", messageId)
    .eq("user_id", userId)
    .eq("reaction_emoji", emoji)
    .maybeSingle();
  if (lookupError) throw lookupError;

  if (existing) {
    const { error } = await client
      .from("message_reactions")
      .delete()
      .eq("id", existing.id);
    if (error) throw error;
    return null;
  }

  const { error: upsertError } = await client
    .from("message_reactions")
    .upsert(
      { conversation_id: conversationId, message_id: messageId, user_id: userId, reaction_emoji: emoji },
      { onConflict: "message_id,user_id,reaction_emoji", ignoreDuplicates: true },
    );
  if (upsertError) throw upsertError;

  const { data, error } = await client
    .from("message_reactions")
    .select("id, conversation_id, message_id, user_id, reaction_emoji")
    .eq("message_id", messageId)
    .eq("user_id", userId)
    .eq("reaction_emoji", emoji)
    .single();
  if (error) throw error;
  return data as MessageReaction;
}

export async function toggleConversationPin(
  client: SupabaseBrowserClient,
  conversationId: string,
  messageId: string,
  userId: string,
  isPinned: boolean,
) {
  if (isPinned) {
    const { error } = await client
      .from("conversation_pins")
      .delete()
      .eq("conversation_id", conversationId)
      .eq("message_id", messageId);
    if (error) throw error;
    return false;
  }
  const { error } = await client
    .from("conversation_pins")
    .insert({ conversation_id: conversationId, message_id: messageId, pinned_by: userId });
  if (error) throw error;
  return true;
}

export async function recallMessage(
  client: SupabaseBrowserClient,
  conversationId: string,
  messageId: string,
) {
  const { data, error } = await client
    .from("messages")
    .update({ recalled_at: new Date().toISOString() })
    .eq("id", messageId)
    .eq("conversation_id", conversationId)
    .is("recalled_at", null)
    .select("id, recalled_at")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Tin nhắn không còn khả dụng để thu hồi.");
}

export async function hideMessageForUser(
  client: SupabaseBrowserClient,
  conversationId: string,
  messageId: string,
  userId: string,
) {
  const { error } = await client
    .from("message_hidden_for_users")
    .insert({ conversation_id: conversationId, message_id: messageId, user_id: userId });
  if (error && error.code !== "23505") throw error;
}

export async function loadHiddenMessageIds(
  client: SupabaseBrowserClient,
  conversationId: string,
  userId: string,
) {
  const { data, error } = await client
    .from("message_hidden_for_users")
    .select("message_id")
    .eq("conversation_id", conversationId)
    .eq("user_id", userId);
  return { ids: (data ?? []).map((row) => row.message_id as string), error };
}
