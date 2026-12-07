import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function POST(request: Request) {
  const supabase = await createClient();
  if (!supabase) return jsonError("Dịch vụ chưa được cấu hình.", 503);

  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return jsonError("Cần đăng nhập.", 401);

  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return jsonError("Dữ liệu không hợp lệ.", 400);

  const { conversationId, clientMessageId, message } = body as Record<string, unknown>;
  if (
    typeof conversationId !== "string" || !UUID_PATTERN.test(conversationId) ||
    typeof clientMessageId !== "string" || !UUID_PATTERN.test(clientMessageId) ||
    typeof message !== "string" || message.length > 180 || !message.startsWith("📞 Cuộc gọi ")
  ) {
    return jsonError("Thông tin cuộc gọi không hợp lệ.", 400);
  }

  const { data: membership, error: membershipError } = await supabase
    .from("conversation_members")
    .select("conversation_id")
    .eq("conversation_id", conversationId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (membershipError) return jsonError("Không thể xác minh thành viên.", 500);
  if (!membership) return jsonError("Không có quyền ghi lịch sử vào cuộc trò chuyện này.", 403);

  const findExisting = async () => supabase
    .from("messages")
    .select("id, body")
    .eq("conversation_id", conversationId)
    .eq("sender_id", user.id)
    .eq("client_message_id", clientMessageId)
    .maybeSingle();

  const { data: existing, error: lookupError } = await findExisting();
  if (lookupError) return jsonError("Không thể kiểm tra lịch sử cuộc gọi.", 500);
  if (existing) {
    if (existing.body !== message) return jsonError("Mã yêu cầu đã được dùng cho nội dung khác.", 409);
    return NextResponse.json({ saved: true, duplicate: true }, { headers: { "Cache-Control": "private, no-store" } });
  }

  const { error: insertError } = await supabase.from("messages").insert({
    conversation_id: conversationId,
    sender_id: user.id,
    client_message_id: clientMessageId,
    body: message,
  });
  if (insertError?.code === "23505") {
    const { data: racedMessage, error: racedLookupError } = await findExisting();
    if (!racedLookupError && racedMessage?.body === message) {
      return NextResponse.json({ saved: true, duplicate: true }, { headers: { "Cache-Control": "private, no-store" } });
    }
  }
  if (insertError) return jsonError("Không lưu được lịch sử cuộc gọi.", 500);

  return NextResponse.json({ saved: true, duplicate: false }, { headers: { "Cache-Control": "private, no-store" } });
}
