import type { SupabaseBrowserClient } from "@/lib/supabase/client";
import type { ScheduledMessageRecord } from "@/types/chat";

const SCHEDULED_FIELDS =
  "id, conversation_id, sender_id, client_message_id, body, reply_to_message_id, is_spoiler, is_silent, is_view_once, scheduled_for, status, dispatched_message_id, error_message, created_at, updated_at";
const SCHEDULED_LEGACY_FIELDS =
  "id, conversation_id, sender_id, client_message_id, body, reply_to_message_id, is_spoiler, is_silent, scheduled_for, status, dispatched_message_id, error_message, created_at, updated_at";

function isMissingScheduledTableError(error: { code?: string; message?: string } | null) {
  return error?.code === "42P01" || error?.code === "PGRST205" || error?.code === "42883" || error?.code === "PGRST202";
}

function isMissingViewOnceColError(error: { code?: string; message?: string } | null) {
  return (error?.code === "42703" || error?.code === "PGRST204") && /is_view_once/.test(error.message ?? "");
}

export async function fetchPendingScheduledMessages(
  supabase: SupabaseBrowserClient,
  userId: string,
  conversationId?: string,
): Promise<ScheduledMessageRecord[]> {
  const run = async (fields: string) => {
    let query = supabase
      .from("scheduled_messages")
      .select(fields)
      .eq("sender_id", userId)
      .eq("status", "pending")
      .order("scheduled_for", { ascending: true });
    if (conversationId) query = query.eq("conversation_id", conversationId);
    return query;
  };

  let { data, error } = await run(SCHEDULED_FIELDS);
  if (isMissingViewOnceColError(error)) {
    const fallback = await run(SCHEDULED_LEGACY_FIELDS);
    data = fallback.data;
    error = fallback.error;
  }
  if (error) {
    if (isMissingScheduledTableError(error)) return [];
    return [];
  }
  return ((data ?? []) as unknown as ScheduledMessageRecord[]).map((row) => ({
    ...row,
    is_view_once: Boolean(row.is_view_once),
  }));
}

export async function createScheduledMessage(
  supabase: SupabaseBrowserClient,
  params: {
    conversationId: string;
    senderId: string;
    body: string;
    scheduledForIso: string;
    replyToMessageId?: string | null;
    isSpoiler?: boolean;
    isSilent?: boolean;
    isViewOnce?: boolean;
  },
): Promise<{ record: ScheduledMessageRecord | null; error: string | null }> {
  const trimmed = params.body.trim();
  if (!trimmed) {
    return { record: null, error: "Nội dung tin nhắn không được để trống." };
  }
  const targetMs = Date.parse(params.scheduledForIso);
  if (Number.isNaN(targetMs) || targetMs <= Date.now() + 30_000) {
    return { record: null, error: "Thời gian hẹn gửi phải lớn hơn hiện tại." };
  }

  const basePayload = {
    conversation_id: params.conversationId,
    sender_id: params.senderId,
    client_message_id: crypto.randomUUID(),
    body: trimmed,
    reply_to_message_id: params.replyToMessageId ?? null,
    is_spoiler: params.isViewOnce ? false : Boolean(params.isSpoiler),
    is_silent: Boolean(params.isSilent),
    scheduled_for: new Date(targetMs).toISOString(),
    status: "pending" as const,
  };

  let { data, error } = await supabase
    .from("scheduled_messages")
    .insert({ ...basePayload, is_view_once: Boolean(params.isViewOnce) })
    .select(SCHEDULED_FIELDS)
    .single();

  if (isMissingViewOnceColError(error)) {
    const fallback = await supabase
      .from("scheduled_messages")
      .insert(basePayload)
      .select(SCHEDULED_LEGACY_FIELDS)
      .single();
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error) {
    return {
      record: null,
      error: isMissingScheduledTableError(error)
        ? "Bảng scheduled_messages chưa được tạo trên Supabase. Hãy chạy file SQL migration mới."
        : error.message,
    };
  }

  return { record: data as unknown as ScheduledMessageRecord, error: null };
}

export async function updateScheduledMessageRecord(
  supabase: SupabaseBrowserClient,
  id: string,
  updates: {
    body: string;
    scheduledForIso: string;
    isSpoiler?: boolean;
    isSilent?: boolean;
    isViewOnce?: boolean;
  },
): Promise<{ record: ScheduledMessageRecord | null; error: string | null }> {
  const trimmed = updates.body.trim();
  if (!trimmed) {
    return { record: null, error: "Nội dung tin nhắn không được để trống." };
  }
  const targetMs = Date.parse(updates.scheduledForIso);
  if (Number.isNaN(targetMs) || targetMs <= Date.now() + 30_000) {
    return { record: null, error: "Thời gian hẹn gửi phải lớn hơn hiện tại." };
  }

  const baseUpdate = {
    body: trimmed,
    scheduled_for: new Date(targetMs).toISOString(),
    ...(updates.isSpoiler !== undefined ? { is_spoiler: updates.isViewOnce ? false : updates.isSpoiler } : {}),
    ...(updates.isSilent !== undefined ? { is_silent: updates.isSilent } : {}),
  };

  let { data, error } = await supabase
    .from("scheduled_messages")
    .update({
      ...baseUpdate,
      ...(updates.isViewOnce !== undefined ? { is_view_once: updates.isViewOnce } : {}),
    })
    .eq("id", id)
    .eq("status", "pending")
    .select(SCHEDULED_FIELDS)
    .single();

  if (isMissingViewOnceColError(error)) {
    const fallback = await supabase
      .from("scheduled_messages")
      .update(baseUpdate)
      .eq("id", id)
      .eq("status", "pending")
      .select(SCHEDULED_LEGACY_FIELDS)
      .single();
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error) {
    return { record: null, error: error.message };
  }

  return { record: data as unknown as ScheduledMessageRecord, error: null };
}

export async function cancelScheduledMessageRecord(
  supabase: SupabaseBrowserClient,
  id: string,
): Promise<{ error: string | null }> {
  const { error } = await supabase
    .from("scheduled_messages")
    .update({ status: "cancelled" })
    .eq("id", id)
    .eq("status", "pending");

  return { error: error ? error.message : null };
}

export async function dispatchDueScheduledMessagesClient(
  conversationId?: string | null,
): Promise<number> {
  try {
    const res = await fetch("/api/scheduled-messages/dispatch", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversationId: conversationId ?? null }),
    });
    if (!res.ok) return 0;
    const json = (await res.json()) as { dispatched?: number };
    return typeof json.dispatched === "number" ? json.dispatched : 0;
  } catch {
    return 0;
  }
}
