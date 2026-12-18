import { NextResponse } from "next/server";
import { dispatchConversationWebPush } from "@/lib/push/push-server";
import { createClient } from "@/lib/supabase/server";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const supabase = await createClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase not configured" },
      { status: 503, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const body: unknown = await request.json().catch(() => ({}));
  const rawConvId =
    body && typeof body === "object"
      ? (body as Record<string, unknown>).conversationId
      : null;
  const conversationId =
    typeof rawConvId === "string" && UUID_PATTERN.test(rawConvId) ? rawConvId : null;

  const nowIso = new Date().toISOString();
  let dueQuery = supabase
    .from("scheduled_messages")
    .select("id, conversation_id, body, is_spoiler, is_silent")
    .eq("sender_id", user.id)
    .eq("status", "pending")
    .lte("scheduled_for", nowIso);
  if (conversationId) {
    dueQuery = dueQuery.eq("conversation_id", conversationId);
  }
  const { data: ownDueBefore } = await dueQuery.limit(50);

  const { data, error } = await supabase.rpc("dispatch_due_scheduled_messages", {
    p_conversation_id: conversationId,
  });

  if (error) {
    const isMissingRpc = error.code === "42883" || error.code === "PGRST202";
    return NextResponse.json(
      { dispatched: 0, missingRpc: isMissingRpc, error: isMissingRpc ? undefined : error.message },
      { status: isMissingRpc ? 200 : 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const dispatchedCount = typeof data === "number" ? data : 0;
  if (dispatchedCount > 0 && Array.isArray(ownDueBefore) && ownDueBefore.length > 0) {
    const nonSilentIds = ownDueBefore
      .filter((row) => !row.is_silent)
      .map((row) => row.id as string);
    if (nonSilentIds.length > 0) {
      const [initialSentRes, { data: profile }] = await Promise.all([
        supabase
          .from("scheduled_messages")
          .select("id, conversation_id, body, is_spoiler, is_view_once")
          .in("id", nonSilentIds)
          .eq("status", "sent"),
        supabase
          .from("profiles")
          .select("display_name, username, avatar_url")
          .eq("id", user.id)
          .maybeSingle(),
      ]);
      let sentRows = initialSentRes.data as Array<{
        id: string;
        conversation_id: string;
        body: string;
        is_spoiler: boolean;
        is_view_once?: boolean;
      }> | null;
      if (
        initialSentRes.error &&
        (initialSentRes.error.code === "42703" || initialSentRes.error.code === "PGRST204")
      ) {
        const legacyRes = await supabase
          .from("scheduled_messages")
          .select("id, conversation_id, body, is_spoiler")
          .in("id", nonSilentIds)
          .eq("status", "sent");
        sentRows = legacyRes.data as typeof sentRows;
      }
      const senderName =
        (typeof profile?.display_name === "string" && profile.display_name.trim()) ||
        (typeof profile?.username === "string" && profile.username.trim()) ||
        "Haloo";
      const senderAvatar = typeof profile?.avatar_url === "string" ? profile.avatar_url : null;
      await Promise.all(
        (sentRows ?? []).map((row) =>
          dispatchConversationWebPush({
            senderUserId: user.id,
            conversationId: row.conversation_id as string,
            isCall: false,
            targetUserId: null,
            payload: {
              type: "message",
              conversationId: row.conversation_id as string,
              senderName,
              senderAvatar,
              body: row.is_view_once
                ? "Tin nhắn đọc 1 lần"
                : row.is_spoiler
                  ? "Tin nhắn che mờ"
                  : String(row.body ?? "").trim().slice(0, 140) || "Tin nhắn mới",
            },
            urgency: "normal",
            ttl: 86400,
          }).catch(() => {}),
        ),
      );
    }
  }

  return NextResponse.json(
    { dispatched: dispatchedCount },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
