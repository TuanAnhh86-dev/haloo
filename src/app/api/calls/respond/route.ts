import { NextResponse } from "next/server";
import { dispatchConversationWebPush } from "@/lib/push/push-server";
import { createClient } from "@/lib/supabase/server";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    { status, headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function POST(request: Request) {
  const supabase = await createClient();
  if (!supabase) return jsonError("Dịch vụ chưa được cấu hình.", 503);

  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return jsonError("Cần đăng nhập.", 401);

  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return jsonError("Dữ liệu phản hồi không hợp lệ.", 400);
  }

  const data = body as Record<string, unknown>;
  const callId = typeof data.callId === "string" ? data.callId : "";
  const action = data.action;
  const answerSdp = typeof data.answerSdp === "string" ? data.answerSdp : null;

  if (!UUID_PATTERN.test(callId)) {
    return jsonError("Mã cuộc gọi không hợp lệ.", 400);
  }

  if (
    action !== "accept" &&
    action !== "decline" &&
    action !== "missed" &&
    action !== "ended"
  ) {
    return jsonError("Thao tác không hợp lệ.", 400);
  }

  const { data: sessionRow, error: fetchError } = await supabase
    .from("call_sessions")
    .select("id, conversation_id, caller_id, callee_id, call_type, status")
    .eq("id", callId)
    .maybeSingle();

  if (fetchError) return jsonError("Không thể truy xuất phiên cuộc gọi.", 500);
  if (!sessionRow) return jsonError("Không tìm thấy cuộc gọi.", 404);

  const isParticipant =
    sessionRow.caller_id === user.id || sessionRow.callee_id === user.id;
  if (!isParticipant) {
    if (sessionRow.callee_id !== null) {
      return jsonError("Bạn không có quyền phản hồi cuộc gọi này.", 403);
    }
    const { data: membership, error: memberError } = await supabase
      .from("conversation_members")
      .select("conversation_id")
      .eq("conversation_id", sessionRow.conversation_id)
      .eq("user_id", user.id)
      .maybeSingle();
    if (memberError) return jsonError("Không thể xác minh thành viên.", 500);
    if (!membership) return jsonError("Bạn không có quyền phản hồi cuộc gọi này.", 403);
  }

  if (action === "accept" && sessionRow.caller_id === user.id && sessionRow.callee_id !== null) {
    return jsonError("Người gọi không thể tự chấp nhận cuộc gọi.", 403);
  }

  const nextStatus =
    action === "accept"
      ? "accepted"
      : action === "decline"
        ? "declined"
        : action;
  const isAlreadyTerminal =
    sessionRow.status === "declined" ||
    sessionRow.status === "missed" ||
    sessionRow.status === "ended";
  if (isAlreadyTerminal && (nextStatus === "accepted" || nextStatus === "declined" || nextStatus === "missed")) {
    return NextResponse.json(
      { ok: false, status: sessionRow.status },
      { status: 409, headers: { "Cache-Control": "private, no-store" } },
    );
  }
  const endedAt =
    nextStatus === "declined" || nextStatus === "missed" || nextStatus === "ended"
      ? new Date().toISOString()
      : null;

  const updatePayload: Record<string, unknown> = { status: nextStatus };
  if (answerSdp && action === "accept") {
    updatePayload.answer_sdp = answerSdp;
  }
  if (endedAt) {
    updatePayload.ended_at = endedAt;
  }

  const { error: updateError } = await supabase
    .from("call_sessions")
    .update(updatePayload)
    .eq("id", callId);

  if (updateError) {
    return jsonError("Không thể cập nhật trạng thái cuộc gọi.", 500);
  }

  // If caller cancels before callee picks up, notify callee's push worker to convert to missed call.
  if (
    (nextStatus === "missed" || nextStatus === "ended") &&
    sessionRow.status === "ringing" &&
    sessionRow.caller_id === user.id
  ) {
    const { data: callerProfile } = await supabase
      .from("profiles")
      .select("display_name, username, avatar_url")
      .eq("id", user.id)
      .maybeSingle();
    const callerName =
      callerProfile?.display_name?.trim() ||
      callerProfile?.username?.trim() ||
      "Haloo";

    await dispatchConversationWebPush({
      senderUserId: user.id,
      conversationId: sessionRow.conversation_id as string,
      isCall: true,
      targetUserId: (sessionRow.callee_id as string | null) ?? null,
      payload: {
        type: "call-cancelled",
        callId,
        conversationId: sessionRow.conversation_id as string,
        callType: sessionRow.call_type === "video" ? "video" : "audio",
        callerName,
        callerAvatar: callerProfile?.avatar_url ?? null,
        body:
          sessionRow.call_type === "video"
            ? "Đã nhỡ cuộc gọi video"
            : "Cuộc gọi nhỡ",
      },
      urgency: "high",
      ttl: 30,
    });
  }

  return NextResponse.json(
    { ok: true, status: nextStatus },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
