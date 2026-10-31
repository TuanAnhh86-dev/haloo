import type { Session } from "@supabase/supabase-js";

const ACCOUNT_VAULT_KEY = "haloo.auth-account-vault.v1";
export const ACCOUNT_VAULT_UPDATED_EVENT = "haloo:auth-account-vault-updated";

export type StoredAuthAccount = {
  userId: string;
  email: string | null;
  displayName: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number | null;
};

function announceVaultUpdate() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(ACCOUNT_VAULT_UPDATED_EVENT));
  }
}

export function getStoredAuthAccounts(): StoredAuthAccount[] {
  if (typeof window === "undefined") return [];
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(ACCOUNT_VAULT_KEY) ?? "[]");
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is StoredAuthAccount =>
      Boolean(item) &&
      typeof item === "object" &&
      typeof item.userId === "string" &&
      typeof item.accessToken === "string" &&
      typeof item.refreshToken === "string" &&
      (item.email === null || typeof item.email === "string") &&
      typeof item.displayName === "string",
    );
  } catch {
    return [];
  }
}

export function rememberAuthSession(session: Session) {
  if (typeof window === "undefined" || !session.user.id) return;
  const account: StoredAuthAccount = {
    userId: session.user.id,
    email: session.user.email ?? null,
    displayName:
      (typeof session.user.user_metadata?.display_name === "string" &&
      session.user.user_metadata.display_name.trim()) ||
      session.user.email?.split("@")[0] ||
      "Tài khoản Haloo",
    accessToken: session.access_token,
    refreshToken: session.refresh_token,
    expiresAt: session.expires_at ?? null,
  };
  try {
    const accounts = getStoredAuthAccounts().filter((item) => item.userId !== account.userId);
    window.localStorage.setItem(ACCOUNT_VAULT_KEY, JSON.stringify([account, ...accounts]));
    announceVaultUpdate();
  } catch {
    // Account switching remains optional if browser storage is unavailable.
  }
}

export function forgetAuthAccount(userId: string) {
  if (typeof window === "undefined") return;
  try {
    const accounts = getStoredAuthAccounts().filter((item) => item.userId !== userId);
    window.localStorage.setItem(ACCOUNT_VAULT_KEY, JSON.stringify(accounts));
    announceVaultUpdate();
  } catch {
    // Ignore storage failures; the active Supabase session can still sign out.
  }
}
