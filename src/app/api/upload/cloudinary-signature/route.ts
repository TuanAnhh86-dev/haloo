import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CLOUDINARY_VIDEO_FOLDER = "haloo/videos";
const PLACEHOLDER_VALUES = new Set([
  "ten_cloud_cua_ban",
  "api_key_cua_ban",
  "api_secret_cua_ban",
]);

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    {
      status,
      headers: { "Cache-Control": "private, no-store" },
    },
  );
}

function readCloudinaryConfig() {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim() ?? "";
  const apiKey = process.env.CLOUDINARY_API_KEY?.trim() ?? "";
  const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim() ?? "";

  if (
    !cloudName ||
    !apiKey ||
    !apiSecret ||
    PLACEHOLDER_VALUES.has(cloudName) ||
    PLACEHOLDER_VALUES.has(apiKey) ||
    PLACEHOLDER_VALUES.has(apiSecret)
  ) {
    return null;
  }

  return { cloudName, apiKey, apiSecret };
}

export async function POST(request: Request) {
  const cloudinary = readCloudinaryConfig();
  if (!cloudinary) {
    return jsonError(
      "Cloudinary chưa được cấu hình (CLOUDINARY_CLOUD_NAME / CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET).",
      503,
    );
  }

  const supabase = await createClient();
  if (!supabase) {
    return jsonError("Dịch vụ xác thực chưa được cấu hình.", 503);
  }

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return jsonError("Cần đăng nhập để tải video lên.", 401);
  }

  const rawBody = await request.text().catch(() => "");
  if (rawBody.trim()) {
    let parsedBody: unknown = null;
    try {
      parsedBody = JSON.parse(rawBody);
    } catch {
      return jsonError("Dữ liệu yêu cầu chữ ký không hợp lệ.", 400);
    }
    if (parsedBody && typeof parsedBody === "object") {
      const { conversationId } = parsedBody as Record<string, unknown>;
      if (conversationId !== undefined) {
        if (typeof conversationId !== "string" || !UUID_PATTERN.test(conversationId)) {
          return jsonError("Mã cuộc trò chuyện không hợp lệ.", 400);
        }
        const { data: membership, error: membershipError } = await supabase
          .from("conversation_members")
          .select("conversation_id")
          .eq("conversation_id", conversationId)
          .eq("user_id", user.id)
          .maybeSingle();
        if (membershipError) {
          return jsonError("Không thể xác minh thành viên cuộc trò chuyện.", 500);
        }
        if (!membership) {
          return jsonError("Không có quyền tải video lên cuộc trò chuyện này.", 403);
        }
      }
    }
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const folder = CLOUDINARY_VIDEO_FOLDER;
  // Cloudinary SHA-1 signing string concatenates sorted key=value pairs followed directly by API_SECRET.
  const stringToSign = `folder=${folder}&timestamp=${timestamp}${cloudinary.apiSecret}`;
  const signature = createHash("sha1").update(stringToSign).digest("hex");

  return NextResponse.json(
    {
      signature,
      timestamp,
      cloudName: cloudinary.cloudName,
      apiKey: cloudinary.apiKey,
      folder,
    },
    {
      headers: { "Cache-Control": "private, no-store" },
    },
  );
}
