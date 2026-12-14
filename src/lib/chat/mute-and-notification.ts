import { getAppSettingsSnapshot } from "@/lib/chat/app-settings";

export const FOREVER_MUTE_ISO = "9999-12-31T23:59:59.000Z";

export type MuteDurationOptionId = "15m" | "1h" | "8h" | "24h" | "forever";

export const MUTE_DURATION_OPTIONS: ReadonlyArray<{
  id: MuteDurationOptionId;
  label: string;
  durationMs: number | null;
}> = [
  { id: "15m", label: "Trong 15 phút", durationMs: 15 * 60 * 1000 },
  { id: "1h", label: "Trong 1 giờ", durationMs: 60 * 60 * 1000 },
  { id: "8h", label: "Trong 8 giờ", durationMs: 8 * 60 * 60 * 1000 },
  { id: "24h", label: "Trong 24 giờ", durationMs: 24 * 60 * 60 * 1000 },
  { id: "forever", label: "Cho đến khi tôi bật lại", durationMs: null },
];

export function computeMutedUntilIso(
  optionId: MuteDurationOptionId,
  nowMs = Date.now(),
): string {
  const option = MUTE_DURATION_OPTIONS.find((item) => item.id === optionId);
  if (!option || option.durationMs === null) {
    return FOREVER_MUTE_ISO;
  }
  return new Date(nowMs + option.durationMs).toISOString();
}

export function isConversationMuted(
  mutedUntil?: string | null,
  legacyMuted?: boolean,
  nowMs?: number,
): boolean {
  const effectiveNow = nowMs && nowMs > 0
    ? nowMs
    : (typeof window === "undefined" ? 0 : Date.now());
  if (typeof mutedUntil === "string" && mutedUntil.trim().length > 0) {
    const parsed = Date.parse(mutedUntil);
    if (Number.isFinite(parsed)) {
      return parsed > effectiveNow;
    }
  }
  if (mutedUntil === null) return false;
  return Boolean(legacyMuted);
}

export function formatMutedUntilLabel(
  mutedUntil?: string | null,
  legacyMuted?: boolean,
  nowMs = Date.now(),
): string | null {
  const isEnglish = getAppSettingsSnapshot().language === "en";
  if (!isConversationMuted(mutedUntil, legacyMuted, nowMs)) return null;
  if (!mutedUntil) return isEnglish ? "Notifications muted" : "Đã tắt thông báo";

  const parsed = new Date(mutedUntil);
  if (Number.isNaN(parsed.getTime()) || parsed.getFullYear() >= 9000) {
    return isEnglish ? "Notifications muted" : "Đã tắt thông báo";
  }

  const now = new Date(nowMs);
  const locale = isEnglish ? "en-US" : "vi-VN";
  const timeText = parsed.toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
  });
  const isSameDay =
    parsed.getFullYear() === now.getFullYear() &&
    parsed.getMonth() === now.getMonth() &&
    parsed.getDate() === now.getDate();

  if (isSameDay) {
    return isEnglish ? `Muted until ${timeText}` : `Tắt đến ${timeText}`;
  }

  const dateText = parsed.toLocaleDateString(locale, {
    day: "2-digit",
    month: "2-digit",
  });
  return isEnglish ? `Muted until ${timeText} ${dateText}` : `Tắt đến ${timeText} ${dateText}`;
}

export function playMessageNotificationChime(): void {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    gain.connect(ctx.destination);

    const osc1 = ctx.createOscillator();
    osc1.type = "sine";
    osc1.frequency.setValueAtTime(784, now);
    osc1.frequency.setValueAtTime(1046.5, now + 0.09);
    osc1.connect(gain);
    osc1.start(now);
    osc1.stop(now + 0.28);
    osc1.onended = () => {
      void ctx.close().catch(() => {});
    };
  } catch {
    // Ignore autoplay policy restrictions safely
  }
}
