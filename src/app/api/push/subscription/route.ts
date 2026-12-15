import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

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
    return jsonError("Dữ liệu đăng ký push không hợp lệ.", 400);
  }

  const { endpoint, p256dh, auth, userAgent } = body as Record<string, unknown>;
  if (
    typeof endpoint !== "string" || !endpoint.startsWith("https://") ||
    typeof p256dh !== "string" || p256dh.length < 10 ||
    typeof auth !== "string" || auth.length < 6
  ) {
    return jsonError("Thông số Web Push không hợp lệ.", 400);
  }

  const safeUserAgent =
    typeof userAgent === "string" ? userAgent.slice(0, 300) : null;

  const rpcRes = await supabase.rpc("upsert_my_push_subscription", {
    p_endpoint: endpoint,
    p_p256dh: p256dh,
    p_auth: auth,
    p_user_agent: safeUserAgent,
  });

  if (rpcRes.error) {
    const isMissingRpc =
      rpcRes.error.code === "42883" || rpcRes.error.code === "PGRST202";
    if (isMissingRpc) {
      const { error: upsertError } = await supabase
        .from("push_subscriptions")
        .upsert(
          {
            user_id: user.id,
            endpoint,
            p256dh,
            auth,
            user_agent: safeUserAgent,
          },
          { onConflict: "user_id,endpoint" },
        );
      if (upsertError) {
        return jsonError("Không lưu được đăng ký thông báo đẩy.", 500);
      }
    } else {
      return jsonError("Không lưu được đăng ký thông báo đẩy.", 500);
    }
  }

  return NextResponse.json(
    { saved: true },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function DELETE(request: Request) {
  const supabase = await createClient();
  if (!supabase) return jsonError("Dịch vụ chưa được cấu hình.", 503);

  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return jsonError("Cần đăng nhập.", 401);

  const body: unknown = await request.json().catch(() => null);
  const endpoint =
    body && typeof body === "object" && "endpoint" in body && typeof body.endpoint === "string"
      ? body.endpoint
      : null;

  let query = supabase
    .from("push_subscriptions")
    .delete()
    .eq("user_id", user.id);

  if (endpoint) {
    query = query.eq("endpoint", endpoint);
  }

  const { error } = await query;
  if (error && error.code !== "42P01" && error.code !== "PGRST205") {
    return jsonError("Không xóa được đăng ký thông báo đẩy.", 500);
  }

  return NextResponse.json(
    { removed: true },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
