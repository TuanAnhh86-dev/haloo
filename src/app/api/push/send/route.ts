import { NextResponse } from "next/server";
import {
  dispatchConversationWebPush,
  dispatchFriendWebPush,
  type WebPushPayload,
} from "@/lib/push/push-server";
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
    return jsonError("Payload không hợp lệ.", 400);
  }

  const data = body as Record<string, unknown>;
  const type = data.type;
  const targetUserId =
    typeof data.targetUserId === "string" && UUID_PATTERN.test(data.targetUserId)
      ? data.targetUserId
      : null;

  if (type === "friend-request" || type === "friend-accepted") {
    if (!targetUserId || targetUserId === user.id) {
      return jsonError("Người nhận không hợp lệ.", 400);
    }

    const { data: profile } = await supabase
      .from("profiles")
      .select("display_name, username, avatar_url")
      .eq("id", user.id)
      .maybeSingle();

    const resolvedName =
      (typeof profile?.display_name === "string" && profile.display_name.trim()) ||
      (typeof profile?.username === "string" && profile.username.trim()) ||
      "Haloo";
    const resolvedAvatar =
      typeof profile?.avatar_url === "string" ? profile.avatar_url : null;
    const note =
      typeof data.note === "string" && data.note.trim()
        ? data.note.trim().slice(0, 120)
        : null;

    const notificationBody =
      type === "friend-request"
        ? note
          ? `${resolvedName} đã gửi lời mời kết bạn: "${note}"`
          : `${resolvedName} đã gửi lời mời kết bạn`
        : `${resolvedName} đã chấp nhận lời mời kết bạn`;

    const result = await dispatchFriendWebPush({
      supabase,
      targetUserId,
      payload: {
        type,
        senderId: user.id,
        senderName: resolvedName,
        senderAvatar: resolvedAvatar,
        body: notificationBody,
      },
    });

    return NextResponse.json(result, {
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  const conversationId = typeof data.conversationId === "string" ? data.conversationId : "";
  if (!UUID_PATTERN.test(conversationId)) {
    return jsonError("Cuộc trò chuyện không hợp lệ.", 400);
  }

  const { data: membership, error: membershipError } = await supabase
    .from("conversation_members")
    .select("conversation_id")
    .eq("conversation_id", conversationId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (membershipError) return jsonError("Không thể xác minh thành viên.", 500);
  if (!membership) return jsonError("Không có quyền gửi thông báo.", 403);

  const { data: profile } = await supabase
    .from("profiles")
    .select("display_name, username, avatar_url")
    .eq("id", user.id)
    .maybeSingle();

  const resolvedName =
    (typeof profile?.display_name === "string" && profile.display_name.trim()) ||
    (typeof profile?.username === "string" && profile.username.trim()) ||
    "Haloo";
  const resolvedAvatar =
    typeof profile?.avatar_url === "string" ? profile.avatar_url : null;

  if (type === "call-invite" || type === "call-cancelled") {
    const callId = typeof data.callId === "string" ? data.callId : "";
    if (!UUID_PATTERN.test(callId)) {
      return jsonError("Mã cuộc gọi không hợp lệ.", 400);
    }
    if (type === "call-invite") {
      const { data: canCall, error: canCallError } = await supabase.rpc(
        "can_start_conversation_call",
        { target_conversation_id: conversationId },
      );
      const isMissingRpc =
        canCallError?.code === "42883" || canCallError?.code === "PGRST202";
      if (!isMissingRpc && (canCallError || canCall !== true)) {
        return jsonError("Không thể thực hiện cuộc gọi trong cuộc trò chuyện này.", 403);
      }
    }
    const callType = data.callType === "video" ? "video" : "audio";
    const pushPayload: WebPushPayload =
      type === "call-invite"
        ? {
            type: "call-invite",
            callId,
            conversationId,
            callType,
            callerName: resolvedName,
            callerAvatar: resolvedAvatar,
            body:
              callType === "video"
                ? "Cuộc gọi video đến..."
                : "Cuộc gọi thoại đến...",
            acceptLabel: "Nghe máy",
            declineLabel: "Từ chối",
          }
        : {
            type: "call-cancelled",
            callId,
            conversationId,
            callType,
            callerName: resolvedName,
            callerAvatar: resolvedAvatar,
            body:
              callType === "video"
                ? "Đã nhỡ cuộc gọi video"
                : "Cuộc gọi nhỡ",
          };

    const result = await dispatchConversationWebPush({
      supabase,
      conversationId,
      isCall: true,
      targetUserId,
      payload: pushPayload,
      urgency: "high",
      ttl: type === "call-invite" ? 35 : 30,
    });

    return NextResponse.json(result, {
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  if (type === "message") {
    if (data.isSilent === true) {
      return NextResponse.json(
        { sent: 0, skippedSilent: true },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }
    const preview =
      typeof data.preview === "string" && data.preview.trim()
        ? data.preview.trim().slice(0, 140)
        : "Tin nhắn mới";
    const mentionedUserIds = Array.isArray(data.mentionedUserIds)
      ? data.mentionedUserIds.filter((id): id is string => typeof id === "string" && UUID_PATTERN.test(id))
      : undefined;
    const pushPayload: WebPushPayload = {
      type: "message",
      conversationId,
      senderName: resolvedName,
      senderAvatar: resolvedAvatar,
      body: preview,
    };

    const result = await dispatchConversationWebPush({
      supabase,
      conversationId,
      isCall: false,
      targetUserId,
      mentionedUserIds,
      payload: pushPayload,
      urgency: "normal",
      ttl: 86400,
    });

    return NextResponse.json(result, {
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  return jsonError("Loại thông báo không được hỗ trợ.", 400);
}
