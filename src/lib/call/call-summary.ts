import type { CallMedia } from "@/lib/call/call-types";

export function formatCallTimer(elapsedSeconds: number): string {
  const clamped = Math.max(0, Math.floor(elapsedSeconds));
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

/**
 * Always produces the canonical Vietnamese string expected by `/api/calls/log`
 * (`body.startsWith("📞 Cuộc gọi ")`) and parsed for localization in chat bubbles.
 */
export function buildCanonicalCallSummary({
  media,
  wasConnected,
  elapsedSeconds,
  reason,
}: {
  media: CallMedia;
  wasConnected: boolean;
  elapsedSeconds: number;
  reason?: "missed" | "rejected" | "busy" | "ended" | "cancelled";
}): string {
  const mediaLabel = media === "video" ? "video" : "thoại";
  if (wasConnected) {
    return `📞 Cuộc gọi ${mediaLabel} · ${formatCallTimer(elapsedSeconds)}`;
  }
  if (reason === "rejected") {
    return `📞 Cuộc gọi ${mediaLabel} bị từ chối`;
  }
  if (reason === "busy") {
    return `📞 Cuộc gọi ${mediaLabel} · Người nhận đang bận`;
  }
  return `📞 Cuộc gọi ${mediaLabel} bị nhỡ`;
}

export async function persistCallLog({
  conversationId,
  clientMessageId,
  message,
  keepalive = false,
}: {
  conversationId: string;
  clientMessageId: string;
  message: string;
  keepalive?: boolean;
}): Promise<boolean> {
  try {
    const response = await fetch("/api/calls/log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      keepalive,
      body: JSON.stringify({
        conversationId,
        clientMessageId,
        message,
      }),
    });
    return response.ok;
  } catch {
    return false;
  }
}
