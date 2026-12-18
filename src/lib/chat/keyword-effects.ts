import type { SupabaseBrowserClient } from "@/lib/supabase/client";
import type {
  ConversationKeywordEffectsConfig,
  KeywordEffectRule,
  KeywordEffectType,
} from "@/types/chat";

export const KEYWORD_EFFECT_OPTIONS: Array<{
  type: KeywordEffectType;
  label: string;
}> = [
  { type: "confetti", label: "Pháo giấy" },
  { type: "snow", label: "Tuyết rơi" },
  { type: "hearts", label: "Trái tim" },
  { type: "sparkles", label: "Lấp lánh" },
];

export const DEFAULT_KEYWORD_RULES: KeywordEffectRule[] = [
  { id: "default-congrats", keyword: "chúc mừng", effect: "confetti", icon: "🎉" },
  { id: "default-birthday", keyword: "sinh nhật", effect: "confetti", icon: "🎂" },
  { id: "default-snow", keyword: "tuyết rơi", effect: "snow", icon: "❄️" },
];

const DEFAULT_ICON_BY_EFFECT: Record<KeywordEffectType, string> = {
  confetti: "🎉",
  snow: "❄️",
  hearts: "💖",
  sparkles: "✨",
};

export function getEffectiveKeywordRules(
  config: ConversationKeywordEffectsConfig | null,
): KeywordEffectRule[] {
  if (!config) return DEFAULT_KEYWORD_RULES;
  return Array.isArray(config.rules) ? config.rules : DEFAULT_KEYWORD_RULES;
}

export function matchKeywordEffectRule(
  text: string,
  config: ConversationKeywordEffectsConfig | null,
): KeywordEffectRule | null {
  if (config && !config.enabled) return null;
  const normalizedText = text.trim().toLocaleLowerCase("vi");
  if (!normalizedText) return null;
  return getEffectiveKeywordRules(config).find((rule) => {
    const keyword = rule.keyword.trim().toLocaleLowerCase("vi");
    return keyword.length > 0 && normalizedText.includes(keyword);
  }) ?? null;
}

function normalizeRules(raw: unknown): KeywordEffectRule[] {
  if (!Array.isArray(raw)) return [];
  const validEffects = new Set<KeywordEffectType>(["confetti", "snow", "hearts", "sparkles"]);
  const seen = new Set<string>();
  const out: KeywordEffectRule[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const keyword = typeof row.keyword === "string" ? row.keyword.trim() : "";
    const effect = typeof row.effect === "string" && validEffects.has(row.effect as KeywordEffectType)
      ? (row.effect as KeywordEffectType)
      : "confetti";
    if (!keyword) continue;
    const keyLower = keyword.toLocaleLowerCase("vi");
    if (seen.has(keyLower)) continue;
    seen.add(keyLower);
    out.push({
      id: typeof row.id === "string" && row.id.trim() ? row.id : `${keyLower}-${out.length}`,
      keyword: keyword.slice(0, 60),
      effect,
      icon: typeof row.icon === "string" && row.icon.trim()
        ? row.icon.trim().slice(0, 16)
        : DEFAULT_ICON_BY_EFFECT[effect],
    });
  }
  return out.slice(0, 30);
}

function isMissingKeywordTableError(error: { code?: string; message?: string } | null) {
  return error?.code === "42P01" || error?.code === "PGRST205";
}

export async function fetchConversationKeywordEffects(
  supabase: SupabaseBrowserClient,
  conversationId: string,
): Promise<ConversationKeywordEffectsConfig | null> {
  const { data, error } = await supabase
    .from("conversation_keyword_effects")
    .select("conversation_id, enabled, rules, updated_by, updated_at")
    .eq("conversation_id", conversationId)
    .maybeSingle();

  if (error) {
    if (isMissingKeywordTableError(error)) return null;
    return null;
  }
  if (!data) return null;

  return {
    conversation_id: data.conversation_id as string,
    enabled: Boolean(data.enabled),
    rules: normalizeRules(data.rules),
    updated_by: typeof data.updated_by === "string" ? data.updated_by : null,
    updated_at: typeof data.updated_at === "string" ? data.updated_at : undefined,
  };
}

export async function saveConversationKeywordEffects(
  supabase: SupabaseBrowserClient,
  config: {
    conversation_id: string;
    enabled: boolean;
    rules: KeywordEffectRule[];
    updated_by?: string | null;
  },
): Promise<{ config: ConversationKeywordEffectsConfig | null; error: string | null }> {
  const normalizedRules = normalizeRules(config.rules);
  const payload = {
    conversation_id: config.conversation_id,
    enabled: config.enabled,
    rules: normalizedRules,
    updated_by: config.updated_by ?? null,
  };

  const { data, error } = await supabase
    .from("conversation_keyword_effects")
    .upsert(payload, { onConflict: "conversation_id" })
    .select("conversation_id, enabled, rules, updated_by, updated_at")
    .single();

  if (error) {
    return {
      config: null,
      error: isMissingKeywordTableError(error)
        ? "Bảng hiệu ứng từ khóa chưa được tạo trên Supabase. Hãy chạy file SQL migration mới."
        : error.message,
    };
  }

  return {
    config: {
      conversation_id: data.conversation_id as string,
      enabled: Boolean(data.enabled),
      rules: normalizeRules(data.rules),
      updated_by: typeof data.updated_by === "string" ? data.updated_by : null,
      updated_at: typeof data.updated_at === "string" ? data.updated_at : undefined,
    },
    error: null,
  };
}
