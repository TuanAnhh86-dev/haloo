import { describeSupabaseError, MESSAGE_PAGE_SIZE, sortMessages } from "@/lib/chat/chat-utils";
import type { SupabaseBrowserClient } from "@/lib/supabase/client";
import type { ChatAttachment, ChatMessage, MessageCursor } from "@/types/chat";

const MESSAGE_FIELDS = "id, conversation_id, sender_id, client_message_id, body, created_at, reply_to_message_id, forwarded_from_message_id, recalled_at, is_spoiler, is_silent";
const BASE_MESSAGE_FIELDS = "id, conversation_id, sender_id, client_message_id, body, created_at, reply_to_message_id, forwarded_from_message_id, recalled_at";
const LEGACY_MESSAGE_FIELDS = "id, conversation_id, sender_id, client_message_id, body, created_at";

function hasMissingInteractionColumns(error: { code?: string; message?: string } | null) {
  return (error?.code === "42703" || error?.code === "PGRST204") &&
    /reply_to_message_id|forwarded_from_message_id|recalled_at|is_spoiler|is_silent/.test(error.message ?? "");
}

function hasMissingSlashColumnsOnly(error: { code?: string; message?: string } | null) {
  return (error?.code === "42703" || error?.code === "PGRST204") &&
    /is_spoiler|is_silent/.test(error.message ?? "") &&
    !/reply_to_message_id|forwarded_from_message_id|recalled_at/.test(error.message ?? "");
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
    is_spoiler: Boolean((row as ChatMessage).is_spoiler),
    is_silent: Boolean((row as ChatMessage).is_silent),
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
    const existing = byMessage.get(attachment.message_id);
    if (existing) existing.push(attachment);
    else byMessage.set(attachment.message_id, [attachment]);
  }
  return byMessage;
}

export async function attachMessageFiles(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  messages: ChatMessage[],
  userId?: string | null,
) {
  if (messages.length === 0) return [];

  let hiddenMessagesQuery = supabase
    .from("message_hidden_for_users")
    .select("message_id")
    .eq("conversation_id", conversationId);
  if (userId) hiddenMessagesQuery = hiddenMessagesQuery.eq("user_id", userId);

  const loadHiddenAttachmentIds = async () => {
    const hiddenAttachmentIds = new Set<string>();
    try {
      let hiddenAttachmentsQuery = supabase
        .from("attachment_hidden_for_users")
        .select("attachment_id")
        .eq("conversation_id", conversationId);
      if (userId) hiddenAttachmentsQuery = hiddenAttachmentsQuery.eq("user_id", userId);
      const hiddenAttResult = await hiddenAttachmentsQuery;
      if (!hiddenAttResult.error) {
        for (const row of hiddenAttResult.data ?? []) {
          if (typeof row.attachment_id === "string") hiddenAttachmentIds.add(row.attachment_id);
        }
      }
    } catch {
      // Gracefully skip before attachment_hidden_for_users migration is applied
    }
    return hiddenAttachmentIds;
  };

  const [hiddenResult, attachmentMap, hiddenAttachmentIds] = await Promise.all([
    hiddenMessagesQuery,
    fetchMessageAttachments(
      supabase,
      conversationId,
      messages.map((message) => message.id),
    ),
    loadHiddenAttachmentIds(),
  ]);

  if (hiddenResult.error) {
    throw hiddenResult.error;
  }

  const hiddenIds = new Set((hiddenResult.data ?? []).map((row) => row.message_id as string));
  const visibleMessages = messages.filter((message) => !hiddenIds.has(message.id));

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
  clearedAfter?: string | null,
) {
  let query = supabase
    .from("messages")
    .select(MESSAGE_FIELDS)
    .eq("conversation_id", conversationId);
  if (clearedAfter) query = query.gt("created_at", clearedAfter);
  let { data, error } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(MESSAGE_PAGE_SIZE);
  if (hasMissingInteractionColumns(error)) {
    let fallbackQuery = supabase
      .from("messages")
      .select(hasMissingSlashColumnsOnly(error) ? BASE_MESSAGE_FIELDS : LEGACY_MESSAGE_FIELDS)
      .eq("conversation_id", conversationId);
    if (clearedAfter) fallbackQuery = fallbackQuery.gt("created_at", clearedAfter);
    const fallback = await fallbackQuery
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(MESSAGE_PAGE_SIZE);
    data = fallback.data as typeof data;
    error = fallback.error;
  }
  const messages = error ? [] : sortMessages(normalizeMessageRows(data as unknown[] | null));
  let attachedMessages: ChatMessage[] = [];
  let finalError: unknown = error;
  if (!finalError) {
    try {
      attachedMessages = await attachMessageFiles(supabase, conversationId, messages, userId);
    } catch (attachError) {
      finalError = attachError;
    }
  }

  return {
    messages: finalError ? [] : attachedMessages,
    hasMore: !finalError && (data ?? []).length === MESSAGE_PAGE_SIZE,
    error: finalError,
  };
}

export async function fetchOlderMessages(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  cursor: MessageCursor,
  userId?: string | null,
  clearedAfter?: string | null,
) {
  let query = supabase
    .from("messages")
    .select(MESSAGE_FIELDS)
    .eq("conversation_id", conversationId)
    .or(
      `created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`,
    );
  if (clearedAfter) query = query.gt("created_at", clearedAfter);
  let { data, error } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(MESSAGE_PAGE_SIZE);
  if (hasMissingInteractionColumns(error)) {
    let fallbackQuery = supabase
      .from("messages")
      .select(hasMissingSlashColumnsOnly(error) ? BASE_MESSAGE_FIELDS : LEGACY_MESSAGE_FIELDS)
      .eq("conversation_id", conversationId)
      .or(
        `created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`,
      );
    if (clearedAfter) fallbackQuery = fallbackQuery.gt("created_at", clearedAfter);
    const fallback = await fallbackQuery
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(MESSAGE_PAGE_SIZE);
    data = fallback.data as typeof data;
    error = fallback.error;
  }
  const messages = error ? [] : sortMessages(normalizeMessageRows(data as unknown[] | null));
  let attachedMessages: ChatMessage[] = [];
  let finalError: unknown = error;
  if (!finalError) {
    try {
      attachedMessages = await attachMessageFiles(supabase, conversationId, messages, userId);
    } catch (attachError) {
      finalError = attachError;
    }
  }

  return {
    messages: finalError ? [] : attachedMessages,
    hasMore: !finalError && (data ?? []).length === MESSAGE_PAGE_SIZE,
    error: finalError,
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
        .select(hasMissingSlashColumnsOnly(error) ? BASE_MESSAGE_FIELDS : LEGACY_MESSAGE_FIELDS)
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

  let attachedMessages: ChatMessage[] = [];
  let finalError: unknown = null;
  try {
    attachedMessages = await attachMessageFiles(supabase, conversationId, messages, userId);
  } catch (attachError) {
    finalError = attachError;
  }

  return {
    messages: finalError ? [] : attachedMessages,
    error: finalError,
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

const READ_MARKER_USER_CACHE_TTL_MS = 5_000;
const verifiedReadMarkerUserCache = new WeakMap<
  SupabaseBrowserClient,
  { userId: string; expiresAt: number }
>();

async function getAuthenticatedReadMarkerUserId(
  supabase: SupabaseBrowserClient,
  expectedUserId: string,
) {
  const cached = verifiedReadMarkerUserCache.get(supabase);
  if (cached && cached.userId === expectedUserId && cached.expiresAt > Date.now()) {
    return cached.userId;
  }
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  let user = sessionData.session?.user ?? null;
  if (!user && !sessionError) {
    const { data: authData } = await supabase.auth.getUser();
    user = authData.user ?? null;
  }
  if (!user) {
    verifiedReadMarkerUserCache.delete(supabase);
    return null;
  }
  if (user.id !== expectedUserId && process.env.NODE_ENV === "development") {
    console.warn("[chat] read marker used the current Supabase user instead of stale chat state");
  }
  verifiedReadMarkerUserCache.set(supabase, {
    userId: user.id,
    expiresAt: Date.now() + READ_MARKER_USER_CACHE_TTL_MS,
  });
  return user.id;
}

function isMissingRpcError(error: { code?: string | null; message?: string | null } | null) {
  if (!error) return false;
  if (error.code === "42883" || error.code === "PGRST202") return true;
  return (error.message ?? "").toLowerCase().includes("get_visible_read_markers");
}

export async function fetchConversationReadStates(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  currentUserId: string,
) {
  const rpcResult = await supabase.rpc("get_visible_read_markers", {
    p_conversation_id: conversationId,
  });

  if (!rpcResult.error && Array.isArray(rpcResult.data)) {
    const readAtByUserId: Record<string, string | null> = {};
    for (const row of rpcResult.data as Array<{ user_id?: unknown; last_read_at?: unknown }>) {
      if (typeof row.user_id === "string" && row.user_id !== currentUserId) {
        readAtByUserId[row.user_id] =
          typeof row.last_read_at === "string" ? row.last_read_at : null;
      }
    }
    return { readAtByUserId, error: null };
  }

  if (rpcResult.error && !isMissingRpcError(rpcResult.error)) {
    return { readAtByUserId: {} as Record<string, string | null>, error: rpcResult.error };
  }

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

export async function markConversationRead(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  userId: string,
  readAt: string,
) {
  try {
    const authenticatedUserId = await getAuthenticatedReadMarkerUserId(supabase, userId);
    if (!authenticatedUserId) return;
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

export async function markConversationLocalRead(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  userId: string,
  readAt: string,
) {
  try {
    const authenticatedUserId = await getAuthenticatedReadMarkerUserId(supabase, userId);
    if (!authenticatedUserId) return;
    const { error } = await supabase
      .from("user_conversation_read_cursors")
      .upsert(
        {
          user_id: authenticatedUserId,
          conversation_id: conversationId,
          local_read_at: readAt,
        },
        { onConflict: "user_id,conversation_id" },
      );

    if (
      error &&
      error.code !== "42P01" &&
      error.code !== "PGRST205" &&
      process.env.NODE_ENV === "development"
    ) {
      console.error(`[chat] failed to update local read cursor: ${describeSupabaseError(error)}`);
    }
  } catch (error) {
    if (process.env.NODE_ENV === "development") {
      console.error(`[chat] failed to update local read cursor: ${describeSupabaseError(error)}`);
    }
  }
}

export async function markMessagesDelivered(
  supabase: SupabaseBrowserClient,
  messages: ChatMessage[],
  conversationId: string,
  currentUserId: string,
) {
  const authenticatedUserId = await getAuthenticatedReadMarkerUserId(supabase, currentUserId);
  if (!authenticatedUserId) return;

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
