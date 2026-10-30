import { describeSupabaseError, MESSAGE_PAGE_SIZE, sortMessages } from "@/lib/chat/chat-utils";
import type { SupabaseBrowserClient } from "@/lib/supabase/client";
import type { ChatAttachment, ChatMessage, MessageCursor } from "@/types/chat";

export async function fetchMessageAttachments(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  messageIds: string[],
) {
  if (messageIds.length === 0) return new Map<string, ChatAttachment[]>();

  const { data, error } = await supabase
    .from("message_attachments")
    .select("id, conversation_id, message_id, sender_id, sort_order, file_name, file_size, mime_type, storage_path, file_kind, folder_name, relative_path, created_at")
    .eq("conversation_id", conversationId)
    .in("message_id", messageIds)
    .order("sort_order", { ascending: true });
  if (error) {
    if (process.env.NODE_ENV === "development") {
      console.error(`[chat] failed to load attachment metadata: ${describeSupabaseError(error)}`);
    }
    return new Map<string, ChatAttachment[]>();
  }

  const attachments = (data ?? []) as ChatAttachment[];
  const byMessage = new Map<string, ChatAttachment[]>();
  for (const attachment of attachments) {
    if (!attachment.message_id) continue;
    const existing = byMessage.get(attachment.message_id) ?? [];
    byMessage.set(attachment.message_id, [...existing, attachment]);
  }
  return byMessage;
}

export async function attachMessageFiles(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  messages: ChatMessage[],
) {
  const attachmentMap = await fetchMessageAttachments(
    supabase,
    conversationId,
    messages.map((message) => message.id),
  );
  return messages.map((message) => ({
    ...message,
    attachments: attachmentMap.get(message.id) ?? [],
  }));
}

export async function fetchRecentMessages(
  supabase: SupabaseBrowserClient,
  conversationId: string,
) {
  const { data, error } = await supabase
    .from("messages")
    .select("id, conversation_id, sender_id, client_message_id, body, created_at")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(MESSAGE_PAGE_SIZE);
  const messages = error ? [] : sortMessages((data ?? []) as ChatMessage[]);

  return {
    messages: error ? [] : await attachMessageFiles(supabase, conversationId, messages),
    hasMore: !error && (data ?? []).length === MESSAGE_PAGE_SIZE,
    error,
  };
}

export async function fetchOlderMessages(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  cursor: MessageCursor,
) {
  const { data, error } = await supabase
    .from("messages")
    .select("id, conversation_id, sender_id, client_message_id, body, created_at")
    .eq("conversation_id", conversationId)
    .or(
      `created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`,
    )
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(MESSAGE_PAGE_SIZE);
  const messages = error ? [] : sortMessages((data ?? []) as ChatMessage[]);

  return {
    messages: error ? [] : await attachMessageFiles(supabase, conversationId, messages),
    hasMore: !error && (data ?? []).length === MESSAGE_PAGE_SIZE,
    error,
  };
}

export async function fetchMessagesAfter(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  cursor: MessageCursor,
) {
  const messages: ChatMessage[] = [];
  let nextCursor = cursor;

  while (true) {
    const { data, error } = await supabase
      .from("messages")
      .select("id, conversation_id, sender_id, client_message_id, body, created_at")
      .eq("conversation_id", conversationId)
      .or(
        `created_at.gt.${nextCursor.created_at},and(created_at.eq.${nextCursor.created_at},id.gt.${nextCursor.id})`,
      )
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(MESSAGE_PAGE_SIZE);

    if (error) return { messages: [], error };

    const page = (data ?? []) as ChatMessage[];
    messages.push(...page);
    if (page.length < MESSAGE_PAGE_SIZE) break;
    nextCursor = page[page.length - 1];
  }

  return {
    messages: await attachMessageFiles(supabase, conversationId, messages),
    error: null,
  };
}

export async function fetchDeliveredMessageIds(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  currentUserId: string,
  messageIds: string[],
) {
  if (messageIds.length === 0) return { messageIds: [], error: null };

  const chunks: string[][] = [];
  for (let index = 0; index < messageIds.length; index += MESSAGE_PAGE_SIZE) {
    chunks.push(messageIds.slice(index, index + MESSAGE_PAGE_SIZE));
  }
  const results = await Promise.all(
    chunks.map((chunk) =>
      supabase
        .from("message_receipts")
        .select("message_id")
        .eq("conversation_id", conversationId)
        .neq("user_id", currentUserId)
        .in("message_id", chunk),
    ),
  );
  const error = results.find((result) => result.error)?.error ?? null;

  return {
    messageIds: error
      ? []
      : results.flatMap((result) =>
          (result.data ?? []).map((receipt) => receipt.message_id as string),
        ),
    error,
  };
}

export async function fetchRecipientReadAt(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  recipientId: string,
) {
  const { data, error } = await supabase
    .from("conversation_members")
    .select("last_read_at")
    .eq("conversation_id", conversationId)
    .eq("user_id", recipientId)
    .maybeSingle();

  return {
    lastReadAt: error ? null : (data?.last_read_at as string | null | undefined) ?? null,
    error,
  };
}

export async function markConversationRead(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  userId: string,
  readAt: string,
) {
  try {
    const { error } = await supabase
      .from("conversation_members")
      .update({ last_read_at: readAt })
      .eq("conversation_id", conversationId)
      .eq("user_id", userId);

    if (error && process.env.NODE_ENV === "development") {
      console.error(`[chat] failed to update read marker: ${describeSupabaseError(error)}`);
    }
  } catch (error) {
    if (process.env.NODE_ENV === "development") {
      console.error(`[chat] failed to update read marker: ${describeSupabaseError(error)}`);
    }
  }
}

export async function markMessagesDelivered(
  supabase: SupabaseBrowserClient,
  messages: ChatMessage[],
  conversationId: string,
  currentUserId: string,
) {
  const messageIds = messages
    .filter((message) => message.sender_id && message.sender_id !== currentUserId)
    .map((message) => message.id);

  if (messageIds.length === 0) return;

  try {
    const candidateReceipts = messageIds.map((messageId) => ({
      message_id: messageId,
      conversation_id: conversationId,
      user_id: currentUserId,
    }));

    // A live INSERT normally contains one new message. Try the immutable
    // receipt directly and treat a concurrent duplicate as already delivered.
    if (candidateReceipts.length === 1) {
      const { error } = await supabase.from("message_receipts").insert(candidateReceipts);
      if (error && error.code !== "23505" && process.env.NODE_ENV === "development") {
        console.error(
          `[chat] failed to mark message delivered: ${describeSupabaseError(error)}`,
        );
      }
      return;
    }

    // Receipts are immutable. Read existing ones first, then INSERT only the
    // missing rows so PostgREST does not need to run an UPSERT/UPDATE path.
    const { data: existingReceipts, error: lookupError } = await supabase
      .from("message_receipts")
      .select("message_id")
      .eq("conversation_id", conversationId)
      .eq("user_id", currentUserId)
      .in("message_id", messageIds);

    if (lookupError) {
      if (process.env.NODE_ENV === "development") {
        console.error(
          `[chat] failed to check delivery receipts: ${describeSupabaseError(lookupError)}`,
        );
      }
      return;
    }

    const existingIds = new Set((existingReceipts ?? []).map((receipt) => receipt.message_id));
    const receipts = candidateReceipts
      .filter((receipt) => !existingIds.has(receipt.message_id));

    if (receipts.length === 0) return;

    const { error } = await supabase.from("message_receipts").insert(receipts);

    if (error?.code === "23505") {
      // A concurrent tab can win the lookup/insert race. Retry individually
      // so one duplicate cannot roll back other receipts in this batch.
      for (const receipt of receipts) {
        const { error: retryError } = await supabase
          .from("message_receipts")
          .insert(receipt);
        if (retryError && retryError.code !== "23505" && process.env.NODE_ENV === "development") {
          console.error(
            `[chat] failed to mark message delivered: ${describeSupabaseError(retryError)}`,
          );
        }
      }
    } else if (error && process.env.NODE_ENV === "development") {
      console.error(
        `[chat] failed to mark messages delivered: ${describeSupabaseError(error)}`,
      );
    }
  } catch (error) {
    if (process.env.NODE_ENV === "development") {
      console.error(
        `[chat] failed to mark messages delivered: ${describeSupabaseError(error)}`,
      );
    }
  }
}

