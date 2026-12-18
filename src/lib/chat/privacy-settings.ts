import type { SupabaseBrowserClient } from "@/lib/supabase/client";

export type DirectMessagePolicy = "everyone" | "friends";
export type FriendRequestPolicy = "everyone" | "nobody";
export type CallPolicy = "everyone" | "friends" | "known" | "nobody";
export type PersistedLanguage = "vi" | "en";
export type PersistedThemePreference = "dark" | "light" | "system";

export type UserPrivacySettings = {
  show_read_receipts: boolean;
  direct_message_policy: DirectMessagePolicy;
  friend_request_policy: FriendRequestPolicy;
  call_policy: CallPolicy;
  discoverable: boolean;
  discoverable_by_phone: boolean;
  language: PersistedLanguage;
  message_sound_enabled: boolean;
  browser_notifications_enabled: boolean;
  show_message_preview: boolean;
  friend_request_notifications_enabled: boolean;
  message_request_notifications_enabled: boolean;
  show_profile_details: boolean;
  theme_preference: PersistedThemePreference;
};

export const DEFAULT_USER_PRIVACY_SETTINGS: UserPrivacySettings = {
  show_read_receipts: true,
  direct_message_policy: "everyone",
  friend_request_policy: "everyone",
  call_policy: "everyone",
  discoverable: true,
  discoverable_by_phone: true,
  language: "vi",
  message_sound_enabled: true,
  browser_notifications_enabled: false,
  show_message_preview: true,
  friend_request_notifications_enabled: true,
  message_request_notifications_enabled: true,
  show_profile_details: true,
  theme_preference: "system",
};

const BASE_PRIVACY_COLUMNS =
  "show_read_receipts, direct_message_policy, call_policy, discoverable, discoverable_by_phone";
const EXTENDED_PRIVACY_COLUMNS = `${BASE_PRIVACY_COLUMNS}, language, message_sound_enabled, browser_notifications_enabled, show_message_preview, theme_preference`;
const FULL_PRIVACY_COLUMNS = `${EXTENDED_PRIVACY_COLUMNS}, friend_request_policy, friend_request_notifications_enabled, message_request_notifications_enabled`;
const PROFILE_PRIVACY_COLUMNS = `${FULL_PRIVACY_COLUMNS}, show_profile_details`;

const BASE_KEYS = new Set<string>([
  "show_read_receipts",
  "direct_message_policy",
  "call_policy",
  "discoverable",
  "discoverable_by_phone",
  "show_profile_details",
]);

function isMissingColumnError(error: unknown): boolean {
  const candidate = error as { code?: string; message?: string } | null;
  return (
    candidate?.code === "42703" ||
    candidate?.code === "PGRST204" ||
    /column .* does not exist/i.test(candidate?.message ?? "")
  );
}

export function normalizeUserPrivacySettings(
  row: Partial<Record<string, unknown>> | null | undefined,
): UserPrivacySettings {
  const showReadReceipts =
    typeof row?.show_read_receipts === "boolean"
      ? row.show_read_receipts
      : DEFAULT_USER_PRIVACY_SETTINGS.show_read_receipts;

  const directMessagePolicy: DirectMessagePolicy =
    row?.direct_message_policy === "friends" || row?.direct_message_policy === "known"
      ? "friends"
      : "everyone";

  const friendRequestPolicy: FriendRequestPolicy =
    row?.friend_request_policy === "nobody" ? "nobody" : "everyone";

  const callPolicy: CallPolicy =
    row?.call_policy === "friends" ||
    row?.call_policy === "known" ||
    row?.call_policy === "nobody"
      ? row.call_policy
      : "everyone";

  const discoverable =
    typeof row?.discoverable === "boolean"
      ? row.discoverable
      : DEFAULT_USER_PRIVACY_SETTINGS.discoverable;

  const discoverableByPhone =
    typeof row?.discoverable_by_phone === "boolean"
      ? row.discoverable_by_phone
      : discoverable;

  const language: PersistedLanguage = row?.language === "en" ? "en" : "vi";
  const messageSoundEnabled =
    typeof row?.message_sound_enabled === "boolean"
      ? row.message_sound_enabled
      : DEFAULT_USER_PRIVACY_SETTINGS.message_sound_enabled;
  const browserNotificationsEnabled =
    typeof row?.browser_notifications_enabled === "boolean"
      ? row.browser_notifications_enabled
      : DEFAULT_USER_PRIVACY_SETTINGS.browser_notifications_enabled;
  const showMessagePreview =
    typeof row?.show_message_preview === "boolean"
      ? row.show_message_preview
      : DEFAULT_USER_PRIVACY_SETTINGS.show_message_preview;
  const friendRequestNotificationsEnabled =
    typeof row?.friend_request_notifications_enabled === "boolean"
      ? row.friend_request_notifications_enabled
      : DEFAULT_USER_PRIVACY_SETTINGS.friend_request_notifications_enabled;
  const messageRequestNotificationsEnabled =
    typeof row?.message_request_notifications_enabled === "boolean"
      ? row.message_request_notifications_enabled
      : DEFAULT_USER_PRIVACY_SETTINGS.message_request_notifications_enabled;
  const showProfileDetails = typeof row?.show_profile_details === "boolean"
    ? row.show_profile_details
    : DEFAULT_USER_PRIVACY_SETTINGS.show_profile_details;
  const themePreference: PersistedThemePreference =
    row?.theme_preference === "light" ||
    row?.theme_preference === "dark" ||
    row?.theme_preference === "system"
      ? row.theme_preference
      : DEFAULT_USER_PRIVACY_SETTINGS.theme_preference;

  return {
    show_read_receipts: showReadReceipts,
    direct_message_policy: directMessagePolicy,
    friend_request_policy: friendRequestPolicy,
    call_policy: callPolicy,
    discoverable,
    discoverable_by_phone: discoverableByPhone,
    language,
    message_sound_enabled: messageSoundEnabled,
    browser_notifications_enabled: browserNotificationsEnabled,
    show_message_preview: showMessagePreview,
    friend_request_notifications_enabled: friendRequestNotificationsEnabled,
    message_request_notifications_enabled: messageRequestNotificationsEnabled,
    show_profile_details: showProfileDetails,
    theme_preference: themePreference,
  };
}

export async function loadUserPrivacySettings(
  client: SupabaseBrowserClient,
  userId: string,
): Promise<{
  settings: UserPrivacySettings;
  hasExtendedPreferences: boolean;
  error: unknown | null;
}> {
  const full = await client
    .from("user_privacy_settings")
    .select(PROFILE_PRIVACY_COLUMNS)
    .eq("user_id", userId)
    .maybeSingle();

  if (!full.error) {
    return {
      settings: normalizeUserPrivacySettings(
        full.data as Partial<Record<string, unknown>> | null,
      ),
      hasExtendedPreferences: Boolean(full.data),
      error: null,
    };
  }

  if (!isMissingColumnError(full.error)) {
    return {
      settings: DEFAULT_USER_PRIVACY_SETTINGS,
      hasExtendedPreferences: false,
      error: full.error,
    };
  }

  const current = await client
    .from("user_privacy_settings")
    .select(FULL_PRIVACY_COLUMNS)
    .eq("user_id", userId)
    .maybeSingle();
  if (!current.error) {
    return {
      settings: normalizeUserPrivacySettings(current.data as Partial<Record<string, unknown>> | null),
      hasExtendedPreferences: Boolean(current.data),
      error: null,
    };
  }
  if (!isMissingColumnError(current.error)) {
    return { settings: DEFAULT_USER_PRIVACY_SETTINGS, hasExtendedPreferences: false, error: current.error };
  }

  const extended = await client
    .from("user_privacy_settings")
    .select(EXTENDED_PRIVACY_COLUMNS)
    .eq("user_id", userId)
    .maybeSingle();

  if (!extended.error) {
    return {
      settings: normalizeUserPrivacySettings(
        extended.data as Partial<Record<string, unknown>> | null,
      ),
      hasExtendedPreferences: Boolean(extended.data),
      error: null,
    };
  }

  if (!isMissingColumnError(extended.error)) {
    return {
      settings: DEFAULT_USER_PRIVACY_SETTINGS,
      hasExtendedPreferences: false,
      error: extended.error,
    };
  }

  const fallback = await client
    .from("user_privacy_settings")
    .select(BASE_PRIVACY_COLUMNS)
    .eq("user_id", userId)
    .maybeSingle();

  if (fallback.error) {
    return {
      settings: DEFAULT_USER_PRIVACY_SETTINGS,
      hasExtendedPreferences: false,
      error: fallback.error,
    };
  }

  return {
    settings: normalizeUserPrivacySettings(
      fallback.data as Partial<Record<string, unknown>> | null,
    ),
    hasExtendedPreferences: false,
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

  if (!error) {
    return { saved: Boolean(data), error: null };
  }

  if (isMissingColumnError(error)) {
    if ("friend_request_policy" in patch || "show_profile_details" in patch) {
      return { saved: false, error };
    }
    const basePatch = Object.fromEntries(
      Object.entries(patch).filter(([key]) => BASE_KEYS.has(key)),
    );
    if (Object.keys(basePatch).length === 0) {
      return { saved: false, error };
    }
    const fallback = await client
      .from("user_privacy_settings")
      .upsert({ user_id: userId, ...basePatch }, { onConflict: "user_id" })
      .select("user_id")
      .maybeSingle();
    return { saved: Boolean(fallback.data) && !fallback.error, error: fallback.error };
  }

  return { saved: false, error };
}
