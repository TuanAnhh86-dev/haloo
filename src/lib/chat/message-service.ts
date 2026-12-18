import { fetchConversationPolls } from "@/lib/chat/poll-service";
import { describeSupabaseError, MESSAGE_PAGE_SIZE, sortMessages } from "@/lib/chat/chat-utils";
import type { SupabaseBrowserClient } from "@/lib/supabase/client";
import type { ChatAttachment, ChatMessage, MessageCursor, PollSummary } from "@/types/chat";

const MESSAGE_FIELDS = "id, conversation_id, sender_id, client_message_id, body, created_at, edited_at, expires_at, mentions, reply_to_message_id, forwarded_from_message_id, recalled_at, is_spoiler, is_silent, is_view_once";
const SUITE_FALLBACK_MESSAGE_FIELDS = "id, conversation_id, sender_id, client_message_id, body, created_at, reply_to_message_id, forwarded_from_message_id, recalled_at, is_spoiler, is_silent, is_view_once";
const SLASH_V1_MESSAGE_FIELDS = "id, conversation_id, sender_id, client_message_id, body, created_at, reply_to_message_id, forwarded_from_message_id, recalled_at, is_spoiler, is_silent";
const BASE_MESSAGE_FIELDS = "id, conversation_id, sender_id, client_message_id, body, created_at, reply_to_message_id, forwarded_from_message_id, recalled_at";
const LEGACY_MESSAGE_FIELDS = "id, conversation_id, sender_id, client_message_id, body, created_at";

function getFallbackMessageFields(error: { code?: string; message?: string } | null) {
  if (error?.code !== "42703" && error?.code !== "PGRST204") return null;
  const msg = error.message ?? "";
  if (/edited_at|expires_at|mentions/.test(msg) && !/is_view_once|is_spoiler|is_silent|reply_to_message_id|recalled_at/.test(msg)) {
    return SUITE_FALLBACK_MESSAGE_FIELDS;
  }
  if (/is_view_once/.test(msg) && !/is_spoiler|is_silent|reply_to_message_id|recalled_at/.test(msg)) {
    return SLASH_V1_MESSAGE_FIELDS;
  }
  if (/is_spoiler|is_silent|is_view_once/.test(msg) && !/reply_to_message_id|forwarded_from_message_id|recalled_at/.test(msg)) {
    return BASE_MESSAGE_FIELDS;
  }
  if (/reply_to_message_id|forwarded_from_message_id|recalled_at|is_spoiler|is_silent|is_view_once/.test(msg)) {
    return LEGACY_MESSAGE_FIELDS;
  }
  return null;
}

function normalizeMessageRows(rows: unknown[] | null) {
  const now = Date.now();
  return (rows ?? [])
    .filter((row) => {
      const expiresAt = (row as ChatMessage).expires_at;
      if (!expiresAt) return true;
      const ts = Date.parse(expiresAt);
      return !Number.isFinite(ts) || ts > now;
    })
    .map((row) => ({
      ...(row as ChatMessage),
      edited_at: (row as ChatMessage).edited_at ?? null,
      expires_at: (row as ChatMessage).expires_at ?? null,
      mentions: Array.isArray((row as ChatMessage).mentions) ? (row as ChatMessage).mentions : null,
      reply_to_message_id: (row as ChatMessage).reply_to_message_id ?? null,
      forwarded_from_message_id: (row as ChatMessage).forwarded_from_message_id ?? null,
      recalled_at: (row as ChatMessage).recalled_at ?? null,
      is_spoiler: Boolean((row as ChatMessage).is_spoiler),
      is_silent: Boolean((row as ChatMessage).is_silent),
      is_view_once: Boolean((row as ChatMessage).is_view_once),
    }));
}

function inferViewOnceKind(attachments: ChatAttachment[]): ChatMessage["view_once_media_kind"] {
  if (attachments.some((att) => att.file_kind === "video" || att.mime_type.startsWith("video/"))) {
    return "video";
  }
  if (attachments.some((att) => att.file_kind === "image" || att.mime_type.startsWith("image/"))) {
    return "image";
  }
  if (attachments.some((att) => att.mime_type.startsWith("audio/"))) {
    return "audio";
  }
  if (attachments.length > 0) return "file";
  return "text";
}

function hasMissingAudioDurationColumn(error: { code?: string; message?: string } | null) {
  if (error?.code !== "42703" && error?.code !== "PGRST204") return false;
  return /transcript|duration_seconds|recalled_at/.test(error.message ?? "");
}

export async function fetchMessageAttachments(
  supabase: SupabaseBrowserClient,
  conversationId: string,
  messageIds: string[],
) {
  if (messageIds.length === 0) return new Map<string, ChatAttachment[]>();

  const result = await supabase
    .from("message_attachments")
    .select("id, conversation_id, message_id, sender_id, sort_order, file_name, file_size, mime_type, storage_path, file_kind, duration_seconds, transcript, folder_name, relative_path, created_at, recalled_at")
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
): Promise<ChatMessage[]> {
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

  const loadSpoilerRevealIds = async () => {
    const revealedIds = new Set<string>();
    if (!userId) return revealedIds;
    const spoilerMessageIds = messages
      .filter((message) => message.is_spoiler)
      .map((message) => message.id);
    if (spoilerMessageIds.length === 0) return revealedIds;
    try {
      const res = await supabase
        .from("message_spoiler_reveals")
        .select("message_id")
        .eq("user_id", userId)
        .in("message_id", spoilerMessageIds);
      if (!res.error) {
        for (const row of res.data ?? []) {
          if (typeof row.message_id === "string") revealedIds.add(row.message_id);
        }
      }
    } catch {
      // Skip cleanly before migration is applied
    }
    return revealedIds;
  };

  const loadViewOnceReceipts = async () => {
    const byMessage = new Map<string, string[]>();
    const viewOnceIds = messages
      .filter((message) => message.is_view_once)
      .map((message) => message.id);
    if (viewOnceIds.length === 0) return byMessage;
    try {
      const res = await supabase
        .from("message_view_once_receipts")
        .select("message_id, user_id")
        .in("message_id", viewOnceIds);
      if (!res.error) {
        for (const row of res.data ?? []) {
          const msgId = typeof row.message_id === "string" ? row.message_id : null;
          const uid = typeof row.user_id === "string" ? row.user_id : null;
          if (!msgId || !uid) continue;
          const list = byMessage.get(msgId);
          if (list) list.push(uid);
          else byMessage.set(msgId, [uid]);
        }
      }
    } catch {
      // Skip cleanly before migration is applied
    }
    return byMessage;
  };

  const pollCandidateIds = messages
    .filter((message) => !message.recalled_at && message.body?.startsWith("📊 "))
    .map((message) => message.id);

  const [hiddenResult, attachmentMap, hiddenAttachmentIds, spoilerRevealedIds, viewOnceReceipts, pollMap] =
    await Promise.all([
      hiddenMessagesQuery,
      fetchMessageAttachments(
        supabase,
        conversationId,
        messages.map((message) => message.id),
      ),
      loadHiddenAttachmentIds(),
      loadSpoilerRevealIds(),
      loadViewOnceReceipts(),
      pollCandidateIds.length > 0
        ? fetchConversationPolls(supabase, conversationId, pollCandidateIds)
        : Promise.resolve(new Map<string, PollSummary>()),
    ]);

  if (hiddenResult.error) {
    throw hiddenResult.error;
  }

  const hiddenIds = new Set((hiddenResult.data ?? []).map((row) => row.message_id as string));
  const visibleMessages = messages.filter((message) => !hiddenIds.has(message.id));

  return visibleMessages.flatMap((message): ChatMessage[] => {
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
    const spoilerRevealed = Boolean(message.spoiler_revealed || spoilerRevealedIds.has(message.id));
    if (message.is_view_once) {
      const readers = viewOnceReceipts.get(message.id) ?? [];
      const consumed = Boolean(
        message.view_once_consumed ||
          (userId
            ? message.sender_id === userId
              ? readers.some((uid) => uid !== userId)
              : readers.includes(userId)
            : false),
      );
      return [{
        ...message,
        body: "",
        attachments: [],
        spoiler_revealed: spoilerRevealed,
        view_once_consumed: consumed,
        view_once_media_kind: message.view_once_media_kind ?? inferViewOnceKind(remainingAttachments),
        poll: null,
      }];
    }
    return [{
      ...message,
      attachments: remainingAttachments,
      spoiler_revealed: spoilerRevealed,
      poll: pollMap.get(message.id) ?? message.poll ?? null,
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
  const fallbackFields = getFallbackMessageFields(error);
  if (fallbackFields) {
    let fallbackQuery = supabase
      .from("messages")
      .select(fallbackFields)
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
  const olderFallbackFields = getFallbackMessageFields(error);
  if (olderFallbackFields) {
    let fallbackQuery = supabase
      .from("messages")
      .select(olderFallbackFields)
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

    const afterFallbackFields = getFallbackMessageFields(error);
    if (afterFallbackFields) {
      const fallback = await supabase
        .from("messages")
        .select(afterFallbackFields)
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

export async function markSpoilerRevealedClient(
  supabase: SupabaseBrowserClient,
  messageId: string,
) {
  if (!messageId || messageId.startsWith("pending:")) return;
  try {
    await supabase.rpc("mark_spoiler_revealed", { p_message_id: messageId });
  } catch {
    // Non-fatal before migration is applied
  }
}

export async function openViewOnceMessageClient(
  supabase: SupabaseBrowserClient,
  messageId: string,
): Promise<{
  alreadyConsumed: boolean;
  body: string;
  attachments: ChatAttachment[];
  error: string | null;
}> {
  if (!messageId || messageId.startsWith("pending:")) {
    return {
      alreadyConsumed: true,
      body: "",
      attachments: [],
      error: "Tin nhắn chưa sẵn sàng.",
    };
  }
  const { data, error } = await supabase.rpc("open_view_once_message", {
    p_message_id: messageId,
  });
  if (error) {
    return {
      alreadyConsumed: true,
      body: "",
      attachments: [],
      error: describeSupabaseError(error),
    };
  }
  const payload = (data && typeof data === "object" ? data : {}) as {
    already_consumed?: unknown;
    body?: unknown;
    attachments?: unknown;
  };
  return {
    alreadyConsumed: Boolean(payload.already_consumed),
    body: typeof payload.body === "string" ? payload.body : "",
    attachments: Array.isArray(payload.attachments)
      ? (payload.attachments as ChatAttachment[])
      : [],
    error: null,
  };
}

export async function saveAttachmentTranscript(
  supabase: SupabaseBrowserClient,
  attachmentId: string,
  transcript: string,
): Promise<string | null> {
  const clean = transcript.trim();
  if (!attachmentId || attachmentId.startsWith("pending:") || !clean) {
    return null;
  }
  const { data, error } = await supabase.rpc("save_attachment_transcript", {
    p_attachment_id: attachmentId,
    p_transcript: clean,
  });
  if (error) {
    return null;
  }
  return typeof data === "string" && data.trim() ? data.trim() : clean;
}
