import { createHmac } from "node:crypto";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: "Dịch vụ chưa được cấu hình." }, { status: 503 });

  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return NextResponse.json({ error: "Cần đăng nhập." }, { status: 401 });

  const body: unknown = await request.json().catch(() => null);
  const conversationId =
    body && typeof body === "object" && "conversationId" in body &&
    typeof body.conversationId === "string"
      ? body.conversationId
      : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(conversationId)) {
    return NextResponse.json({ error: "Cuộc trò chuyện không hợp lệ." }, { status: 400 });
  }

  const { data: membership, error: membershipError } = await supabase
    .from("conversation_members")
    .select("conversation_id")
    .eq("conversation_id", conversationId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (membershipError) return NextResponse.json({ error: "Không thể xác minh thành viên." }, { status: 500 });
  if (!membership) return NextResponse.json({ error: "Không có quyền tham gia cuộc gọi này." }, { status: 403 });

  const urls = process.env.TURN_SERVER_URL?.split(",").map((url) => url.trim()).filter(Boolean) ?? [];
  const secret = process.env.TURN_SHARED_SECRET;
  if (urls.length === 0 || !secret) return NextResponse.json({ iceServers: [] });

  const expiresAt = Math.floor(Date.now() / 1000) + 60 * 60;
  const username = `${expiresAt}:${user.id}`;
  const credential = createHmac("sha1", secret).update(username).digest("base64");
  return NextResponse.json({
    iceServers: [{ urls, username, credential }],
  }, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
