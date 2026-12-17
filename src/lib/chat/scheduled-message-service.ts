import type { SupabaseBrowserClient } from "@/lib/supabase/client";
import type { ScheduledMessageRecord } from "@/types/chat";

function isMissingScheduledTableError(error: { code?: string; message?: string } | null) {
  return error?.code === "42P01" || error?.code === "PGRST205" || error?.code === "42883" || error?.code === "PGRST202";
}

export async function fetchPendingScheduledMessages(
  supabase: SupabaseBrowserClient,
  userId: string,
  conversationId?: string,
): Promise<ScheduledMessageRecord[]> {
  let query = supabase
    .from("scheduled_messages")
    .select("id, conversation_id, sender_id, client_message_id, body, reply_to_message_id, is_spoiler, is_silent, scheduled_for, status, dispatched_message_id, error_message, created_at, updated_at")
    .eq("sender_id", userId)
    .eq("status", "pending")
    .order("scheduled_for", { ascending: true });

  if (conversationId) {
    query = query.eq("conversation_id", conversationId);
  }

  const { data, error } = await query;
  if (error) {
    if (isMissingScheduledTableError(error)) return [];
    return [];
  }
  return (data ?? []) as ScheduledMessageRecord[];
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
  },
): Promise<{ record: ScheduledMessageRecord | null; error: string | null }> {
  const trimmed = params.body.trim();
  if (!trimmed) {
    return { record: null, error: "Nội dung tin nhắn không được để trống." };
  }
  const targetMs = Date.parse(params.scheduledForIso);
  if (Number.isNaN(targetMs) || targetMs <= Date.now()) {
    return { record: null, error: "Thời gian hẹn gửi phải lớn hơn hiện tại." };
  }

  const { data, error } = await supabase
    .from("scheduled_messages")
    .insert({
      conversation_id: params.conversationId,
      sender_id: params.senderId,
      client_message_id: crypto.randomUUID(),
      body: trimmed,
      reply_to_message_id: params.replyToMessageId ?? null,
      is_spoiler: Boolean(params.isSpoiler),
      is_silent: Boolean(params.isSilent),
      scheduled_for: new Date(targetMs).toISOString(),
      status: "pending",
    })
    .select("id, conversation_id, sender_id, client_message_id, body, reply_to_message_id, is_spoiler, is_silent, scheduled_for, status, dispatched_message_id, error_message, created_at, updated_at")
    .single();

  if (error) {
    return {
      record: null,
      error: isMissingScheduledTableError(error)
        ? "Bảng scheduled_messages chưa được tạo trên Supabase. Hãy chạy file SQL migration mới."
        : error.message,
    };
  }

  return { record: data as ScheduledMessageRecord, error: null };
}

export async function updateScheduledMessageRecord(
  supabase: SupabaseBrowserClient,
  id: string,
  updates: { body: string; scheduledForIso: string },
): Promise<{ record: ScheduledMessageRecord | null; error: string | null }> {
  const trimmed = updates.body.trim();
  if (!trimmed) {
    return { record: null, error: "Nội dung tin nhắn không được để trống." };
  }
  const targetMs = Date.parse(updates.scheduledForIso);
  if (Number.isNaN(targetMs) || targetMs <= Date.now()) {
    return { record: null, error: "Thời gian hẹn gửi phải lớn hơn hiện tại." };
  }

  const { data, error } = await supabase
    .from("scheduled_messages")
    .update({
      body: trimmed,
      scheduled_for: new Date(targetMs).toISOString(),
    })
    .eq("id", id)
    .eq("status", "pending")
    .select("id, conversation_id, sender_id, client_message_id, body, reply_to_message_id, is_spoiler, is_silent, scheduled_for, status, dispatched_message_id, error_message, created_at, updated_at")
    .single();

  if (error) {
    return { record: null, error: error.message };
  }

  return { record: data as ScheduledMessageRecord, error: null };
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
