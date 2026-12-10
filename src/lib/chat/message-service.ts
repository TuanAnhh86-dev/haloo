import { describeSupabaseError, MESSAGE_PAGE_SIZE, sortMessages } from "@/lib/chat/chat-utils";
import type { SupabaseBrowserClient } from "@/lib/supabase/client";
import type { ChatAttachment, ChatMessage, MessageCursor } from "@/types/chat";

const MESSAGE_FIELDS = "id, conversation_id, sender_id, client_message_id, body, created_at, reply_to_message_id, forwarded_from_message_id, recalled_at";
const LEGACY_MESSAGE_FIELDS = "id, conversation_id, sender_id, client_message_id, body, created_at";

function hasMissingInteractionColumns(error: { code?: string; message?: string } | null) {
  return (error?.code === "42703" || error?.code === "PGRST204") &&
    /reply_to_message_id|forwarded_from_message_id|recalled_at/.test(error.message ?? "");
}

function hasMissingAudioDurationColumn(error: { code?: string; message?: string } | null) {
  return (error?.code === "42703" || error?.code === "PGRST204") &&
    /duration_seconds|recalled_at/.test(error.message ?? "");
}

function normalizeMessageRows(rows: unknown[] | null) {
  return (rows ?? []).map((row) => ({
    ...(row as ChatMessage),
    reply_to_message_id: (row as ChatMessage).reply_to_message_id ?? null,
    forwarded_from_message_id: (row as ChatMessage).forwarded_from_message_id ?? null,
    recalled_at: (row as ChatMessage).recalled_at ?? null,
  }));
}

export async function fetchMessageAttachments(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  messageIds: string[],
) {
  if (messageIds.length === 0) return new Map<string, ChatAttachment[]>();

  const result = await supabase
    .from("message_attachments")
    .select("id, conversation_id, message_id, sender_id, sort_order, file_name, file_size, mime_type, storage_path, file_kind, duration_seconds, folder_name, relative_path, created_at, recalled_at")
    .eq("conversation_id", conversationId)
    .in("message_id", messageIds)
    .order("sort_order", { ascending: true });
  let data = result.data as ChatAttachment[] | null;
  let error = result.error;
  if (hasMissingAudioDurationColumn(error)) {
    const fallback = await supabase
      .from("message_attachments")
      .select("id, conversation_id, message_id, sender_id, sort_order, file_name, file_size, mime_type, storage_path, file_kind, folder_name, relative_path, created_at")
      .eq("conversation_id", conversationId)
      .in("message_id", messageIds)
      .order("sort_order", { ascending: true });
    data = fallback.data as ChatAttachment[] | null;
    error = fallback.error;
  }
  if (error) {
    if (process.env.NODE_ENV === "development") {
      console.error(`[chat] failed to load attachment metadata: ${describeSupabaseError(error)}`);
    }
    return new Map<string, ChatAttachment[]>();
  }

  const attachments = data ?? [];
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
  userId?: string | null,
) {
  let hiddenResult;
  if (userId) {
    hiddenResult = await supabase
      .from("message_hidden_for_users")
      .select("message_id")
      .eq("conversation_id", conversationId)
      .eq("user_id", userId);
  } else {
    hiddenResult = await supabase
      .from("message_hidden_for_users")
      .select("message_id")
      .eq("conversation_id", conversationId);
  }
  const hiddenIds = new Set((hiddenResult.data ?? []).map((row) => row.message_id as string));
  const visibleMessages = messages.filter((message) => !hiddenIds.has(message.id));
  const attachmentMap = await fetchMessageAttachments(
    supabase,
    conversationId,
    visibleMessages.map((message) => message.id),
  );
  const hiddenAttachmentIds = new Set<string>();
  try {
    const hiddenAttachmentsQuery = userId
      ? supabase
          .from("attachment_hidden_for_users")
          .select("attachment_id")
          .eq("conversation_id", conversationId)
          .eq("user_id", userId)
      : supabase
          .from("attachment_hidden_for_users")
          .select("attachment_id")
          .eq("conversation_id", conversationId);
    const hiddenAttResult = await hiddenAttachmentsQuery;
    if (!hiddenAttResult.error) {
      for (const row of hiddenAttResult.data ?? []) {
        if (typeof row.attachment_id === "string") hiddenAttachmentIds.add(row.attachment_id);
      }
    }
  } catch {
    // Gracefully skip before attachment_hidden_for_users migration is applied
  }

  return visibleMessages.flatMap((message) => {
    const allAttachments = attachmentMap.get(message.id) ?? [];
    const remainingAttachments = allAttachments.filter(
      (attachment) => !hiddenAttachmentIds.has(attachment.id),
    );
    if (
      allAttachments.length > 0 &&
      remainingAttachments.length === 0 &&
      !message.body?.trim() &&
      !message.recalled_at
    ) {
      return [];
    }
    return [{
      ...message,
      attachments: remainingAttachments,
    }];
  });
}

export async function fetchRecentMessages(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  userId?: string | null,
) {
  let { data, error } = await supabase
    .from("messages")
    .select(MESSAGE_FIELDS)
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(MESSAGE_PAGE_SIZE);
  if (hasMissingInteractionColumns(error)) {
    const fallback = await supabase
      .from("messages")
      .select(LEGACY_MESSAGE_FIELDS)
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(MESSAGE_PAGE_SIZE);
    data = fallback.data as typeof data;
    error = fallback.error;
  }
  const messages = error ? [] : sortMessages(normalizeMessageRows(data as unknown[] | null));

  return {
    messages: error ? [] : await attachMessageFiles(supabase, conversationId, messages, userId),
    hasMore: !error && (data ?? []).length === MESSAGE_PAGE_SIZE,
    error,
  };
}

export async function fetchOlderMessages(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  cursor: MessageCursor,
  userId?: string | null,
) {
  let { data, error } = await supabase
    .from("messages")
    .select(MESSAGE_FIELDS)
    .eq("conversation_id", conversationId)
    .or(
      `created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`,
    )
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(MESSAGE_PAGE_SIZE);
  if (hasMissingInteractionColumns(error)) {
    const fallback = await supabase
      .from("messages")
      .select(LEGACY_MESSAGE_FIELDS)
      .eq("conversation_id", conversationId)
      .or(
        `created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`,
      )
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(MESSAGE_PAGE_SIZE);
    data = fallback.data as typeof data;
    error = fallback.error;
  }
  const messages = error ? [] : sortMessages(normalizeMessageRows(data as unknown[] | null));

  return {
    messages: error ? [] : await attachMessageFiles(supabase, conversationId, messages, userId),
    hasMore: !error && (data ?? []).length === MESSAGE_PAGE_SIZE,
    error,
  };
}

export async function fetchMessagesAfter(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  cursor: MessageCursor,
  userId?: string | null,
) {
  const messages: ChatMessage[] = [];
  let nextCursor = cursor;

  while (true) {
    let { data, error } = await supabase
      .from("messages")
      .select(MESSAGE_FIELDS)
      .eq("conversation_id", conversationId)
      .or(
        `created_at.gt.${nextCursor.created_at},and(created_at.eq.${nextCursor.created_at},id.gt.${nextCursor.id})`,
      )
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(MESSAGE_PAGE_SIZE);

    if (hasMissingInteractionColumns(error)) {
      const fallback = await supabase
        .from("messages")
        .select(LEGACY_MESSAGE_FIELDS)
        .eq("conversation_id", conversationId)
        .or(
          `created_at.gt.${nextCursor.created_at},and(created_at.eq.${nextCursor.created_at},id.gt.${nextCursor.id})`,
        )
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .limit(MESSAGE_PAGE_SIZE);
      data = fallback.data as typeof data;
      error = fallback.error;
    }

    if (error) return { messages: [], error };

    const page = normalizeMessageRows(data as unknown[] | null);
    messages.push(...page);
    if (page.length < MESSAGE_PAGE_SIZE) break;
    nextCursor = page[page.length - 1];
  }

  return {
    messages: await attachMessageFiles(supabase, conversationId, messages, userId),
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

export async function fetchConversationReadStates(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  currentUserId: string,
) {
  const { data, error } = await supabase
    .from("conversation_members")
    .select("user_id, last_read_at")
    .eq("conversation_id", conversationId)
    .neq("user_id", currentUserId);

  if (error) {
    return { readAtByUserId: {} as Record<string, string | null>, error };
  }

  const readAtByUserId: Record<string, string | null> = {};
  for (const row of data ?? []) {
    if (typeof row.user_id === "string") {
      readAtByUserId[row.user_id] =
        typeof row.last_read_at === "string" ? row.last_read_at : null;
    }
  }

  return { readAtByUserId, error: null };
}

export async function fetchRecipientReadAt(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  recipientId: string | null,
  isGroup = false,
  currentUserId?: string | null,
) {
  if (isGroup && currentUserId) {
    const { data, error } = await supabase
      .from("conversation_members")
      .select("last_read_at")
      .eq("conversation_id", conversationId)
      .neq("user_id", currentUserId)
      .order("last_read_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    return {
      lastReadAt: error ? null : (data?.last_read_at as string | null | undefined) ?? null,
      error,
    };
  }

  if (!recipientId) return { lastReadAt: null, error: null };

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
    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (authError || !authData.user) return;
    const authenticatedUserId = authData.user.id;
    if (authenticatedUserId !== userId && process.env.NODE_ENV === "development") {
      console.warn("[chat] read marker used the current Supabase user instead of stale chat state");
    }
    const { error } = await supabase
      .from("conversation_members")
      .update({ last_read_at: readAt })
      .eq("conversation_id", conversationId)
      .eq("user_id", authenticatedUserId);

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
  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError || !authData.user) return;
  const authenticatedUserId = authData.user.id;
  if (authenticatedUserId !== currentUserId && process.env.NODE_ENV === "development") {
    console.warn("[chat] delivery receipt used the current Supabase user instead of stale chat state");
  }

  const messageIds = messages
    .filter((message) =>
      message.conversation_id === conversationId &&
      message.sender_id &&
      message.sender_id !== authenticatedUserId &&
      !message.local_send_state
    )
    .map((message) => message.id);

  if (messageIds.length === 0) return;

  try {
    // Avoid issuing an insert that RLS must reject when this session no longer
    // has membership in the conversation (for example, after an auth switch).
    const { data: membership, error: membershipError } = await supabase
      .from("conversation_members")
      .select("conversation_id")
      .eq("conversation_id", conversationId)
      .eq("user_id", authenticatedUserId)
      .maybeSingle();
    if (membershipError || !membership) {
      if (process.env.NODE_ENV === "development") {
        console.warn("[chat] delivery receipt skipped: current user is not a visible conversation member", {
          conversationId,
          userId: authenticatedUserId,
        });
      }
      return;
    }

    const receipts = messageIds.map((messageId) => ({
      message_id: messageId,
      conversation_id: conversationId,
      user_id: authenticatedUserId,
    }));

    // The primary key is (message_id, user_id). DO NOTHING keeps receipts
    // immutable and makes repeated delivery events safe without UPDATE grants.
    const { error } = await supabase
      .from("message_receipts")
      .upsert(receipts, {
        onConflict: "message_id,user_id",
        ignoreDuplicates: true,
      });

    if (error && process.env.NODE_ENV === "development") {
      console.error(
        `[chat] failed to mark messages delivered: ${describeSupabaseError(error)}`,
        { conversationId, messageIds, userId: authenticatedUserId },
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
