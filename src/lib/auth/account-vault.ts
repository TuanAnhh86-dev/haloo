import type { Session } from "@supabase/supabase-js";

const LEGACY_ACCOUNT_VAULT_KEY = "haloo.auth-account-vault.v1";
const ACCOUNT_VAULT_KEY = "haloo.auth-account-vault.v2";
const KEY_DB_NAME = "haloo-auth-vault";
const KEY_STORE_NAME = "keys";
const VAULT_KEY_ID = "aes-gcm-v2";
const MAX_STORED_ACCOUNTS = 5;

export const ACCOUNT_VAULT_UPDATED_EVENT = "haloo:auth-account-vault-updated";

export type StoredAuthAccount = {
  userId: string;
  email: string | null;
  displayName: string;
  avatarUrl: string | null;
  expiresAt: number | null;
};

type SealedCredential = {
  iv: string;
  ct: string;
};

type PersistedVaultEntry = StoredAuthAccount & {
  sealed?: SealedCredential;
};

const inMemoryRefreshTokens = new Map<string, string>();
let cachedCryptoKeyPromise: Promise<CryptoKey | null> | null = null;

function announceVaultUpdate() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(ACCOUNT_VAULT_UPDATED_EVENT));
  }
}

function purgeLegacyPlaintextVault() {
  if (typeof window === "undefined") return;
  try {
    if (window.localStorage.getItem(LEGACY_ACCOUNT_VAULT_KEY) !== null) {
      window.localStorage.removeItem(LEGACY_ACCOUNT_VAULT_KEY);
    }
  } catch {
    // Ignore storage failures.
  }
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function getVaultCryptoKey(): Promise<CryptoKey | null> {
  if (typeof window === "undefined" || !window.crypto?.subtle || !window.indexedDB) {
    return null;
  }
  if (cachedCryptoKeyPromise) return cachedCryptoKeyPromise;

  cachedCryptoKeyPromise = (async () => {
    try {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = window.indexedDB.open(KEY_DB_NAME, 1);
        request.onupgradeneeded = () => {
          const database = request.result;
          if (!database.objectStoreNames.contains(KEY_STORE_NAME)) {
            database.createObjectStore(KEY_STORE_NAME);
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });

      const existingKey = await new Promise<CryptoKey | null>((resolve, reject) => {
        const tx = db.transaction(KEY_STORE_NAME, "readonly");
        const store = tx.objectStore(KEY_STORE_NAME);
        const req = store.get(VAULT_KEY_ID);
        req.onsuccess = () => resolve((req.result as CryptoKey | undefined) ?? null);
        req.onerror = () => reject(req.error);
      });

      if (existingKey) {
        db.close();
        return existingKey;
      }

      const generated = await window.crypto.subtle.generateKey(
        { name: "AES-GCM", length: 256 },
        false, // Non-extractable key stays inside IndexedDB / WebCrypto
        ["encrypt", "decrypt"],
      );

      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(KEY_STORE_NAME, "readwrite");
        const store = tx.objectStore(KEY_STORE_NAME);
        const req = store.put(generated, VAULT_KEY_ID);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });

      db.close();
      return generated;
    } catch {
      cachedCryptoKeyPromise = null;
      return null;
    }
  })();

  return cachedCryptoKeyPromise;
}

async function sealRefreshToken(refreshToken: string): Promise<SealedCredential | null> {
  const key = await getVaultCryptoKey();
  if (!key || typeof window === "undefined") return null;
  try {
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(refreshToken);
    const cipherBuffer = await window.crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv as Uint8Array<ArrayBuffer> },
      key,
      encoded,
    );
    return {
      iv: encodeBase64(iv),
      ct: encodeBase64(new Uint8Array(cipherBuffer)),
    };
  } catch {
    return null;
  }
}

async function unsealRefreshToken(sealed: SealedCredential): Promise<string | null> {
  const key = await getVaultCryptoKey();
  if (!key) return null;
  try {
    const iv = decodeBase64(sealed.iv);
    const ct = decodeBase64(sealed.ct);
    const plainBuffer = await window.crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv as Uint8Array<ArrayBuffer> },
      key,
      ct as Uint8Array<ArrayBuffer>,
    );
    return new TextDecoder().decode(plainBuffer);
  } catch {
    return null;
  }
}

function readPersistedEntries(): PersistedVaultEntry[] {
  if (typeof window === "undefined") return [];
  purgeLegacyPlaintextVault();
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(ACCOUNT_VAULT_KEY) ?? "[]");
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is PersistedVaultEntry => {
      if (!item || typeof item !== "object") return false;
      const candidate = item as Record<string, unknown>;
      return (
        typeof candidate.userId === "string" &&
        (candidate.email === null || typeof candidate.email === "string") &&
        typeof candidate.displayName === "string"
      );
    });
  } catch {
    return [];
  }
}

function writePersistedEntries(entries: PersistedVaultEntry[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      ACCOUNT_VAULT_KEY,
      JSON.stringify(entries.slice(0, MAX_STORED_ACCOUNTS)),
    );
    announceVaultUpdate();
  } catch {
    // Account switching remains optional if browser storage is unavailable.
  }
}

export function getStoredAuthAccounts(): StoredAuthAccount[] {
  return readPersistedEntries().map(({ userId, email, displayName, avatarUrl, expiresAt }) => ({
    userId,
    email,
    displayName,
    avatarUrl: typeof avatarUrl === "string" && avatarUrl.trim() ? avatarUrl.trim() : null,
    expiresAt: typeof expiresAt === "number" ? expiresAt : null,
  }));
}

export function syncStoredAccountProfile(profile: {
  id: string;
  display_name?: string | null;
  avatar_url?: string | null;
} | null) {
  if (typeof window === "undefined" || !profile?.id) return;
  const entries = readPersistedEntries();
  const target = entries.find((item) => item.userId === profile.id);
  if (!target) return;
  const nextName = profile.display_name?.trim() || target.displayName;
  const nextAvatar =
    profile.avatar_url === undefined
      ? (target.avatarUrl ?? null)
      : (typeof profile.avatar_url === "string" && profile.avatar_url.trim() ? profile.avatar_url.trim() : null);
  if (target.displayName === nextName && (target.avatarUrl ?? null) === nextAvatar) return;
  writePersistedEntries(
    entries.map((item) =>
      item.userId === profile.id
        ? { ...item, displayName: nextName, avatarUrl: nextAvatar }
        : item,
    ),
  );
}

export async function rememberAuthSession(session: Session): Promise<void> {
  if (typeof window === "undefined" || !session.user.id || !session.refresh_token) return;
  purgeLegacyPlaintextVault();

  inMemoryRefreshTokens.set(session.user.id, session.refresh_token);
  const existingTarget = readPersistedEntries().find((item) => item.userId === session.user.id);
  const metaAvatar =
    (typeof session.user.user_metadata?.avatar_url === "string" &&
      session.user.user_metadata.avatar_url.trim()) ||
    (typeof session.user.user_metadata?.picture === "string" &&
      session.user.user_metadata.picture.trim()) ||
    existingTarget?.avatarUrl ||
    null;

  const account: StoredAuthAccount = {
    userId: session.user.id,
    email: session.user.email ?? null,
    displayName:
      (typeof session.user.user_metadata?.display_name === "string" &&
      session.user.user_metadata.display_name.trim()) ||
      (typeof session.user.user_metadata?.full_name === "string" &&
      session.user.user_metadata.full_name.trim()) ||
      existingTarget?.displayName ||
      session.user.email?.split("@")[0] ||
      "Tài khoản Haloo",
    avatarUrl: metaAvatar,
    expiresAt: session.expires_at ?? null,
  };

  // Write metadata synchronously first so account menus reflect the active account immediately
  const existingEntries = readPersistedEntries().filter((item) => item.userId !== account.userId);
  const previousSealed = existingTarget?.sealed;
  writePersistedEntries([{ ...account, sealed: previousSealed }, ...existingEntries]);

  // Never persist plaintext refresh_token or access_token into localStorage
  const sealed = await sealRefreshToken(session.refresh_token);
  if (!sealed) return;
  const refreshedEntries = readPersistedEntries().filter((item) => item.userId !== account.userId);
  writePersistedEntries([{ ...account, sealed }, ...refreshedEntries]);
}

export async function getVaultRefreshToken(userId: string): Promise<string | null> {
  const memoryToken = inMemoryRefreshTokens.get(userId);
  if (memoryToken) return memoryToken;
  const entry = readPersistedEntries().find((item) => item.userId === userId);
  if (!entry?.sealed) return null;
  const decrypted = await unsealRefreshToken(entry.sealed);
  if (decrypted) {
    inMemoryRefreshTokens.set(userId, decrypted);
  }
  return decrypted;
}

export function forgetAuthAccount(userId: string) {
  inMemoryRefreshTokens.delete(userId);
  if (typeof window === "undefined") return;
  purgeLegacyPlaintextVault();
  try {
    const entries = readPersistedEntries().filter((item) => item.userId !== userId);
    if (entries.length === 0) {
      window.localStorage.removeItem(ACCOUNT_VAULT_KEY);
      announceVaultUpdate();
      return;
    }
    writePersistedEntries(entries);
  } catch {
    // Ignore storage failures; the active Supabase session can still sign out.
  }
}
