import type { SupabaseBrowserClient } from "@/lib/supabase/client";
import type { ChatMessage, MessageBookmarkRecord } from "@/types/chat";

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
  clearedAt: string | null = null,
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
  const clearedTs = clearedAt ? Date.parse(clearedAt) : Number.NaN;
  const rawPins = ((pinResult.data ?? []) as unknown as Array<Omit<ConversationPin, "message"> & {
    message?: ConversationPin["message"] | NonNullable<ConversationPin["message"]>[] | null;
  }>).map((pin) => ({
    ...pin,
    message: Array.isArray(pin.message) ? pin.message[0] ?? null : pin.message,
  }));
  const visiblePins = Number.isFinite(clearedTs)
    ? rawPins.filter((pin) => {
        const referenceIso = pin.message?.created_at ?? pin.created_at;
        const referenceTs = Date.parse(referenceIso);
        return !Number.isFinite(referenceTs) || referenceTs > clearedTs;
      })
    : rawPins;
  return {
    reactions: ((reactionResult.data ?? []) as unknown as Array<Omit<MessageReaction, "profile"> & {
      profile?: { display_name: string; avatar_url: string | null } | { display_name: string; avatar_url: string | null }[] | null;
    }>).map((reaction) => ({
      ...reaction,
      profile: Array.isArray(reaction.profile) ? reaction.profile[0] ?? null : reaction.profile,
    })),
    pins: visiblePins,
    error: reactionResult.error ?? pinResult.error,
  };
}

export async function addMessageReaction(
  client: SupabaseBrowserClient,
  conversationId: string,
  messageId: string,
  emoji: string,
) {
  const { error } = await client.rpc("add_message_reaction", {
    p_conversation_id: conversationId,
    p_message_id: messageId,
    p_reaction_emoji: emoji,
  });
  if (error) throw error;
}

export async function removeMessageReactions(
  client: SupabaseBrowserClient,
  conversationId: string,
  messageId: string,
  emoji: string,
) {
  const { error } = await client.rpc("remove_message_reaction", {
    p_conversation_id: conversationId,
    p_message_id: messageId,
    p_reaction_emoji: emoji,
  });
  if (error) throw error;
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

export async function recallAttachment(
  client: SupabaseBrowserClient,
  conversationId: string,
  attachmentId: string,
) {
  const { data, error } = await client
    .from("message_attachments")
    .update({ recalled_at: new Date().toISOString() })
    .eq("id", attachmentId)
    .eq("conversation_id", conversationId)
    .is("recalled_at", null)
    .select("id, recalled_at")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Tệp không còn khả dụng để thu hồi.");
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

export async function hideAttachmentForUser(
  client: SupabaseBrowserClient,
  conversationId: string,
  attachmentId: string,
  userId: string,
) {
  const { error } = await client
    .from("attachment_hidden_for_users")
    .insert({ conversation_id: conversationId, attachment_id: attachmentId, user_id: userId });
  if (error && error.code !== "23505") throw error;
}

export async function editOwnMessage(
  client: SupabaseBrowserClient,
  messageId: string,
  body: string,
  mentions?: string[] | null,
): Promise<ChatMessage> {
  const { data, error } = await client.rpc("edit_own_message", {
    p_message_id: messageId,
    p_body: body,
    p_mentions: mentions ?? null,
  });
  if (error) {
    if (error.code === "42883" || error.code === "PGRST202") {
      throw new Error("Cơ sở dữ liệu chưa hỗ trợ chỉnh sửa tin nhắn. Hãy chạy migration mới.");
    }
    if (/15 minutes/i.test(error.message ?? "")) {
      throw new Error("Chỉ có thể chỉnh sửa tin nhắn trong vòng 15 phút sau khi gửi.");
    }
    throw error;
  }
  return data as ChatMessage;
}

export async function loadMessageBookmarks(
  client: SupabaseBrowserClient,
  conversationId: string,
  userId: string,
): Promise<MessageBookmarkRecord[]> {
  const { data, error } = await client
    .from("message_bookmarks")
    .select("user_id, message_id, conversation_id, created_at, message:messages!message_bookmarks_message_id_fkey(id, sender_id, body, recalled_at, created_at, is_spoiler, is_view_once)")
    .eq("conversation_id", conversationId)
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") return [];
    throw error;
  }
  return ((data ?? []) as unknown as Array<
    Omit<MessageBookmarkRecord, "message"> & {
      message?: MessageBookmarkRecord["message"] | NonNullable<MessageBookmarkRecord["message"]>[] | null;
    }
  >).map((row) => ({
    ...row,
    message: Array.isArray(row.message) ? row.message[0] ?? null : row.message,
  }));
}

export async function toggleMessageBookmark(
  client: SupabaseBrowserClient,
  conversationId: string,
  messageId: string,
  userId: string,
  isCurrentlyBookmarked: boolean,
): Promise<boolean> {
  if (isCurrentlyBookmarked) {
    const { error } = await client
      .from("message_bookmarks")
      .delete()
      .eq("user_id", userId)
      .eq("message_id", messageId);
    if (error) throw error;
    return false;
  }
  const { error } = await client
    .from("message_bookmarks")
    .insert({ user_id: userId, conversation_id: conversationId, message_id: messageId });
  if (error && error.code !== "23505") throw error;
  return true;
}

export async function setConversationDisappearingTimer(
  client: SupabaseBrowserClient,
  conversationId: string,
  seconds: number | null,
): Promise<{ disappearing_seconds: number | null; message: ChatMessage | null }> {
  const { data, error } = await client.rpc("set_conversation_disappearing_timer", {
    p_conversation_id: conversationId,
    p_seconds: seconds,
  });
  if (error) {
    if (error.code === "42883" || error.code === "PGRST202") {
      throw new Error("Cơ sở dữ liệu chưa cập nhật tính năng tin nhắn tự hủy. Hãy chạy migration mới.");
    }
    throw error;
  }
  const res = (data ?? {}) as { disappearing_seconds?: number | null; message?: ChatMessage | null };
  return {
    disappearing_seconds: typeof res.disappearing_seconds === "number" ? res.disappearing_seconds : null,
    message: res.message ?? null,
  };
}

