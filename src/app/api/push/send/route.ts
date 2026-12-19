import { NextResponse } from "next/server";
import {
  dispatchConversationWebPush,
  dispatchFriendWebPush,
  type WebPushPayload,
} from "@/lib/push/push-server";
import { resolveMentionedUserIds } from "@/lib/chat/mentions";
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
  const rawTargetUserId = data.targetUserId;
  if (
    rawTargetUserId !== undefined &&
    (typeof rawTargetUserId !== "string" || !UUID_PATTERN.test(rawTargetUserId))
  ) {
    return jsonError("Người nhận không hợp lệ.", 400);
  }
  const targetUserId = typeof rawTargetUserId === "string" ? rawTargetUserId : null;

  if (type === "friend-request" || type === "friend-accepted") {
    if (!targetUserId || targetUserId === user.id) {
      return jsonError("Người nhận không hợp lệ.", 400);
    }

    const userId = user.id.toLowerCase();
    const targetId = targetUserId.toLowerCase();
    const [userLow, userHigh] = userId < targetId
      ? [userId, targetId]
      : [targetId, userId];
    const { data: friendship, error: friendshipError } = await supabase
      .from("friendships")
      .select("requester_id, addressee_id, status, note")
      .eq("user_low", userLow)
      .eq("user_high", userHigh)
      .maybeSingle();
    if (friendshipError) return jsonError("Không thể xác minh lời mời kết bạn.", 500);
    if (
      !friendship ||
      (type === "friend-request" &&
        (friendship.status !== "pending" || friendship.requester_id !== user.id)) ||
      (type === "friend-accepted" &&
        (friendship.status !== "accepted" || friendship.addressee_id !== user.id))
    ) {
      return jsonError("Không có lời mời kết bạn tương ứng với thông báo này.", 403);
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
      type === "friend-request" &&
      typeof friendship.note === "string" &&
      friendship.note.trim()
        ? friendship.note.trim().slice(0, 120)
        : null;

    const notificationBody =
      type === "friend-request"
        ? note
          ? `${resolvedName} đã gửi lời mời kết bạn: "${note}"`
          : `${resolvedName} đã gửi lời mời kết bạn`
        : `${resolvedName} đã chấp nhận lời mời kết bạn`;

    const result = await dispatchFriendWebPush({
      senderUserId: user.id,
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

  const [membershipRes, profileRes, callSessionRes, canCallRes] = await Promise.all([
    supabase
      .from("conversation_members")
      .select("conversation_id")
      .eq("conversation_id", conversationId)
      .eq("user_id", user.id)
      .maybeSingle(),
    supabase
      .from("profiles")
      .select("display_name, username, avatar_url")
      .eq("id", user.id)
      .maybeSingle(),
    type === "call-invite" || type === "call-cancelled"
      ? supabase
          .from("call_sessions")
          .select("id, conversation_id, caller_id, callee_id, call_type, status")
          .eq("id", typeof data.callId === "string" ? data.callId : "")
          .eq("conversation_id", conversationId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    type === "call-invite"
      ? supabase.rpc("can_start_conversation_call", {
          target_conversation_id: conversationId,
        })
      : Promise.resolve({ data: true, error: null }),
  ]);

  if (membershipRes.error) return jsonError("Không thể xác minh thành viên.", 500);
  if (!membershipRes.data) return jsonError("Không có quyền gửi thông báo.", 403);

  const profile = profileRes.data;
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

    if (callSessionRes.error) return jsonError("Không thể xác minh cuộc gọi.", 500);
    const callSession = callSessionRes.data;
    if (!callSession || callSession.caller_id !== user.id) {
      return jsonError("Không có quyền gửi thông báo cho cuộc gọi này.", 403);
    }
    if (
      (type === "call-invite" && callSession.status !== "ringing") ||
      (type === "call-cancelled" &&
        !["declined", "missed", "ended"].includes(callSession.status))
    ) {
      return jsonError("Trạng thái cuộc gọi không cho phép gửi thông báo này.", 409);
    }
    if (callSession.callee_id && targetUserId && callSession.callee_id !== targetUserId) {
      return jsonError("Người nhận không khớp với cuộc gọi.", 403);
    }
    if (callSession.callee_id === null && targetUserId) {
      const { data: targetMembership, error: targetMembershipError } = await supabase
        .from("conversation_members")
        .select("conversation_id")
        .eq("conversation_id", conversationId)
        .eq("user_id", targetUserId)
        .maybeSingle();
      if (targetMembershipError) return jsonError("Không thể xác minh người nhận cuộc gọi.", 500);
      if (!targetMembership) return jsonError("Người nhận không thuộc nhóm này.", 403);
    }

    if (type === "call-invite" && (canCallRes.error || canCallRes.data !== true)) {
      return jsonError("Không thể thực hiện cuộc gọi trong cuộc trò chuyện này.", 403);
    }
    const callType = callSession.call_type === "video" ? "video" : "audio";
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
      senderUserId: user.id,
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
    const messageId = typeof data.messageId === "string" ? data.messageId : "";
    if (!UUID_PATTERN.test(messageId)) {
      return jsonError("Mã tin nhắn không hợp lệ.", 400);
    }

    const { data: message, error: messageError } = await supabase
      .from("messages")
      .select("id, conversation_id, sender_id, body, is_silent, is_spoiler, is_view_once, mentions")
      .eq("id", messageId)
      .maybeSingle();
    if (messageError) return jsonError("Không thể xác minh tin nhắn.", 500);
    if (
      !message ||
      message.conversation_id !== conversationId ||
      message.sender_id !== user.id
    ) {
      return jsonError("Không có quyền gửi thông báo cho tin nhắn này.", 403);
    }
    if (message.is_silent) {
      return NextResponse.json(
        { sent: 0, skippedSilent: true },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }
    const candidateMentionIds = Array.isArray(message.mentions)
      ? message.mentions.filter((id): id is string => typeof id === "string" && UUID_PATTERN.test(id))
      : [];
    let mentionedUserIds: string[] | undefined;
    if (candidateMentionIds.length > 0 && typeof message.body === "string") {
      const { data: mentionProfiles, error: mentionProfilesError } = await supabase
        .from("profiles")
        .select("id, username, display_name")
        .in("id", candidateMentionIds);
      if (mentionProfilesError) return jsonError("Không thể xác minh lượt nhắc.", 500);
      mentionedUserIds = resolveMentionedUserIds(message.body, mentionProfiles ?? [], user.id);
    }
    const preview = message.is_view_once
      ? "Tin nhắn đọc 1 lần"
      : message.is_spoiler
        ? "Tin nhắn che mờ"
        : typeof message.body === "string" && message.body.trim()
          ? message.body.trim().slice(0, 140)
          : "Tin nhắn mới";
    const pushPayload: WebPushPayload = {
      type: "message",
      conversationId,
      senderName: resolvedName,
      senderAvatar: resolvedAvatar,
      body: preview,
    };

    const result = await dispatchConversationWebPush({
      senderUserId: user.id,
      conversationId,
      isCall: false,
      targetUserId: null,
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
