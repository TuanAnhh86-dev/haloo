import { QUICK_REACTION_DEFAULTS, EMOJI_CATALOG, MAX_QUICK_REACTIONS } from "@/lib/chat/reaction-emoji-catalog";
import type { SupabaseBrowserClient } from "@/lib/supabase/client";

const availableEmojis = new Set(EMOJI_CATALOG.map((entry) => entry.emoji));

export function normalizeQuickReactions(value: unknown) {
  if (!Array.isArray(value)) return [...QUICK_REACTION_DEFAULTS];
  const unique = [...new Set(value.filter((emoji): emoji is string =>
    typeof emoji === "string" && availableEmojis.has(emoji),
  ))].slice(0, MAX_QUICK_REACTIONS);
  return unique.length ? unique : [...QUICK_REACTION_DEFAULTS];
}

export async function loadQuickReactions(client: SupabaseBrowserClient, userId: string) {
  const { data, error } = await client
    .from("user_chat_preferences")
    .select("quick_reaction_emojis")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return normalizeQuickReactions(data?.quick_reaction_emojis);
}

export async function saveQuickReactions(
  client: SupabaseBrowserClient,
  userId: string,
  emojis: string[],
) {
  const normalized = normalizeQuickReactions(emojis);
  const { error } = await client
    .from("user_chat_preferences")
    .upsert(
      { user_id: userId, quick_reaction_emojis: normalized },
      { onConflict: "user_id" },
    );
  if (error) throw error;
  return normalized;
}
