import type { SupabaseBrowserClient } from "@/lib/supabase/client";

export type DirectMessagePolicy = "everyone" | "friends";
export type CallPolicy = "everyone" | "friends" | "known";

export type UserPrivacySettings = {
  show_read_receipts: boolean;
  direct_message_policy: DirectMessagePolicy;
  call_policy: CallPolicy;
  discoverable: boolean;
  discoverable_by_phone: boolean;
};

export const DEFAULT_USER_PRIVACY_SETTINGS: UserPrivacySettings = {
  show_read_receipts: true,
  direct_message_policy: "everyone",
  call_policy: "everyone",
  discoverable: true,
  discoverable_by_phone: true,
};

export async function loadUserPrivacySettings(
  client: SupabaseBrowserClient,
  userId: string,
): Promise<{ settings: UserPrivacySettings; error: unknown | null }> {
  const { data, error } = await client
    .from("user_privacy_settings")
    .select("show_read_receipts, direct_message_policy, call_policy, discoverable, discoverable_by_phone")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) return { settings: DEFAULT_USER_PRIVACY_SETTINGS, error };
  const row = data as Partial<UserPrivacySettings> | null;
  return {
    settings: {
      show_read_receipts: typeof row?.show_read_receipts === "boolean"
        ? row.show_read_receipts
        : DEFAULT_USER_PRIVACY_SETTINGS.show_read_receipts,
      direct_message_policy: row?.direct_message_policy === "friends" ? "friends" : "everyone",
      call_policy: row?.call_policy === "friends" ? "friends" : row?.call_policy === "known" ? "known" : "everyone",
      discoverable: typeof row?.discoverable === "boolean"
        ? row.discoverable
        : DEFAULT_USER_PRIVACY_SETTINGS.discoverable,
      discoverable_by_phone: typeof row?.discoverable_by_phone === "boolean"
        ? row.discoverable_by_phone
        : DEFAULT_USER_PRIVACY_SETTINGS.discoverable_by_phone,
    },
    error: null,
  };
}

export async function saveUserPrivacySettings(
  client: SupabaseBrowserClient,
  userId: string,
  patch: Partial<UserPrivacySettings>,
) {
  const { data, error } = await client
    .from("user_privacy_settings")
    .upsert({ user_id: userId, ...patch }, { onConflict: "user_id" })
    .select("user_id")
    .maybeSingle();
  return { saved: Boolean(data) && !error, error };
}
