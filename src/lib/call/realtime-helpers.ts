import type { SupabaseBrowserClient } from "@/lib/supabase/client";
import type { ActiveCallSession, IncomingCallInvite } from "@/lib/call/call-types";

type RealtimeBroadcastChannel = ReturnType<SupabaseBrowserClient["channel"]>;

type RealtimeAuthState = {
  inFlight: Promise<void> | null;
  syncedAtMs: number;
};

const realtimeAuthCache = new WeakMap<SupabaseBrowserClient, RealtimeAuthState>();
const REALTIME_AUTH_CACHE_TTL_MS = 20_000;

export async function ensureRealtimeAuth(client: SupabaseBrowserClient): Promise<void> {
  const existing = realtimeAuthCache.get(client);
  if (existing) {
    if (existing.inFlight) return existing.inFlight;
    if (Date.now() - existing.syncedAtMs < REALTIME_AUTH_CACHE_TTL_MS) {
      return;
    }
  }

  const state: RealtimeAuthState = existing ?? { inFlight: null, syncedAtMs: 0 };
  if (!existing) realtimeAuthCache.set(client, state);

  state.inFlight = (async () => {
    try {
      const { data } = await client.auth.getSession();
      const token = data.session?.access_token;
      if (token) {
        await client.realtime.setAuth(token);
      }
      state.syncedAtMs = Date.now();
    } catch {
      // Keep existing realtime auth state when session retrieval fails transiently.
    } finally {
      state.inFlight = null;
    }
  })();

  return state.inFlight;
}

async function subscribeBroadcastChannel(
  channel: RealtimeBroadcastChannel,
  timeoutMs = 3000,
): Promise<boolean> {
  if (channel.state === "joined") {
    return true;
  }
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(ok);
    };

    const timer = window.setTimeout(() => finish(false), timeoutMs);
    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        finish(true);
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        finish(false);
      }
    });
  });
}

type SignalListener = (payload: unknown) => void;

type SharedBroadcastEntry = {
  channel: RealtimeBroadcastChannel;
  listeners: Set<SignalListener>;
  subscribePromise: Promise<boolean> | null;
};

const sharedBroadcastPool = new WeakMap<
  SupabaseBrowserClient,
  Map<string, SharedBroadcastEntry>
>();

function getClientBroadcastPool(client: SupabaseBrowserClient) {
  let pool = sharedBroadcastPool.get(client);
  if (!pool) {
    pool = new Map<string, SharedBroadcastEntry>();
    sharedBroadcastPool.set(client, pool);
  }
  return pool;
}

export type SharedCallChannelHandle = {
  waitForReady: (timeoutMs?: number) => Promise<boolean>;
  send: (payload: Record<string, unknown>) => Promise<boolean>;
  release: () => void;
};

/**
 * Shares a single private broadcast subscription per topic on a Supabase client
 * so background call listeners (`HalooCallProvider`) and active WebRTC sessions
 * (`useWebRtcCall`) never collide or tear down each other's WebSocket channels.
 */
export function acquireCallSignalChannel(
  client: SupabaseBrowserClient,
  topic: string,
  event: string,
  listener: SignalListener,
): SharedCallChannelHandle {
  const pool = getClientBroadcastPool(client);
  let entry = pool.get(topic);

  if (entry && (entry.channel.state === "errored" || entry.channel.state === "closed")) {
    pool.delete(topic);
    void client.removeChannel(entry.channel).catch(() => {});
    entry = undefined;
  }

  if (!entry) {
    const channel = client.channel(topic, {
      config: {
        broadcast: { self: false },
        private: true,
      },
    });
    const listeners = new Set<SignalListener>();
    const createdEntry: SharedBroadcastEntry = {
      channel,
      listeners,
      subscribePromise: null,
    };
    channel.on("broadcast", { event }, ({ payload }) => {
      for (const fn of [...createdEntry.listeners]) {
        try {
          fn(payload);
        } catch {
          // Isolate listener errors so other subscribers continue receiving signals.
        }
      }
    });
    pool.set(topic, createdEntry);
    entry = createdEntry;
  }

  const targetEntry = entry;
  targetEntry.listeners.add(listener);

  const ensureSubscribed = (timeoutMs = 4000): Promise<boolean> => {
    if (targetEntry.channel.state === "joined") {
      return Promise.resolve(true);
    }
    if (!targetEntry.subscribePromise) {
      targetEntry.subscribePromise = (async () => {
        await ensureRealtimeAuth(client);
        const ok = await subscribeBroadcastChannel(targetEntry.channel, timeoutMs);
        if (!ok && targetEntry.channel.state !== "joined") {
          targetEntry.subscribePromise = null;
        }
        return ok;
      })();
    }
    return targetEntry.subscribePromise;
  };

  void ensureSubscribed();

  let released = false;
  return {
    waitForReady: (timeoutMs = 4000) => ensureSubscribed(timeoutMs),
    send: async (payload: Record<string, unknown>) => {
      if (targetEntry.channel.state === "joined") {
        try {
          const status = await targetEntry.channel.send({
            type: "broadcast",
            event,
            payload,
          });
          if (status === "ok") return true;
        } catch {
          // Fall through to REST delivery when WebSocket push fails transiently.
        }
      }
      return sendViaRestBroadcast(client, targetEntry.channel, event, payload);
    },
    release: () => {
      if (released) return;
      released = true;
      targetEntry.listeners.delete(listener);
      if (targetEntry.listeners.size === 0) {
        if (pool.get(topic) === targetEntry) {
          pool.delete(topic);
        }
        void client.removeChannel(targetEntry.channel).catch(() => {});
      }
    },
  };
}

async function sendViaRestBroadcast(
  client: SupabaseBrowserClient,
  channel: RealtimeBroadcastChannel,
  event: string,
  payload: Record<string, unknown>,
  timeoutMs = 2500,
): Promise<boolean> {
  await ensureRealtimeAuth(client);
  try {
    await channel.httpSend(event, payload, { timeout: timeoutMs });
    return true;
  } catch {
    try {
      const status = await channel.send(
        {
          type: "broadcast",
          event,
          payload,
        },
        { timeout: timeoutMs },
      );
      return status === "ok";
    } catch {
      return false;
    }
  }
}

function findMatchingChannel(client: SupabaseBrowserClient, topic: string): RealtimeBroadcastChannel | undefined {
  const expectedTopic = topic.startsWith("realtime:") ? topic : `realtime:${topic}`;
  return client.getChannels().find((ch) => ch.topic === expectedTopic || ch.subTopic === topic);
}

/**
 * Sends a single call signal without forcing `.subscribe()` on write-only channels
 * such as `user-call:<targetUserId>` (whose RLS permits INSERT but forbids SELECT
 * by other users), and never removes an active joined channel on the client.
 */
export async function sendOneOffBroadcast(
  client: SupabaseBrowserClient,
  topic: string,
  event: string,
  payload: Record<string, unknown>,
  timeoutMs = 2500,
): Promise<boolean> {
  const existing = findMatchingChannel(client, topic);
  if (existing) {
    if (existing.state === "joined") {
      try {
        const status = await existing.send({
          type: "broadcast",
          event,
          payload,
        });
        if (status === "ok") return true;
      } catch {
        // Fall back to REST broadcast without altering existing WebSocket state.
      }
    }
    return sendViaRestBroadcast(client, existing, event, payload, timeoutMs);
  }

  const channel = client.channel(topic, {
    config: {
      broadcast: { self: false },
      private: true,
    },
  });

  try {
    return await sendViaRestBroadcast(client, channel, event, payload, timeoutMs);
  } finally {
    await client.removeChannel(channel).catch(() => {});
  }
}

const CALL_LOCK_STORAGE_KEY = "haloo.active_call_lock.v1";
const CALL_LOCK_TTL_MS = 12_000;
const CALL_SYNC_CHANNEL_NAME = "haloo-call-sync";

export type CrossTabCallEvent =
  | { type: "call-claimed"; userId: string; callId: string; conversationId: string; tabId: string }
  | { type: "call-released"; userId: string; callId: string; tabId: string }
  | { type: "call-dismiss-ring"; userId: string; callId: string; tabId: string };

type StoredCallLock = {
  userId: string;
  callId: string;
  conversationId: string;
  tabId: string;
  updatedAt: number;
};

let currentTabId: string | null = null;
export function getCallTabId(): string {
  if (!currentTabId) {
    currentTabId =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `tab-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  }
  return currentTabId;
}

export function publishCrossTabCallEvent(event: CrossTabCallEvent) {
  if (typeof window === "undefined") return;
  try {
    if ("BroadcastChannel" in window) {
      const bc = new BroadcastChannel(CALL_SYNC_CHANNEL_NAME);
      bc.postMessage(event);
      bc.close();
    }
  } catch {
    // Ignore unsupported BroadcastChannel environments.
  }
}

export function setActiveTabCallLock(userId: string, callId: string, conversationId: string) {
  if (typeof window === "undefined") return;
  const tabId = getCallTabId();
  const payload: StoredCallLock = {
    userId,
    callId,
    conversationId,
    tabId,
    updatedAt: Date.now(),
  };
  try {
    window.localStorage.setItem(CALL_LOCK_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors.
  }
  publishCrossTabCallEvent({ type: "call-claimed", userId, callId, conversationId, tabId });
}

export function clearActiveTabCallLock(userId: string, callId: string) {
  if (typeof window === "undefined") return;
  const tabId = getCallTabId();
  try {
    const raw = window.localStorage.getItem(CALL_LOCK_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredCallLock>;
      if (parsed.tabId === tabId || parsed.callId === callId) {
        window.localStorage.removeItem(CALL_LOCK_STORAGE_KEY);
      }
    }
  } catch {
    // Ignore malformed storage.
  }
  publishCrossTabCallEvent({ type: "call-released", userId, callId, tabId });
}

export function isAnotherTabInActiveCall(userId: string, excludingCallId?: string): boolean {
  if (typeof window === "undefined") return false;
  const tabId = getCallTabId();
  try {
    const raw = window.localStorage.getItem(CALL_LOCK_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Partial<StoredCallLock>;
    if (!parsed.userId || parsed.userId !== userId) return false;
    if (parsed.tabId === tabId) return false;
    if (excludingCallId && parsed.callId === excludingCallId) return false;
    return typeof parsed.updatedAt === "number" && Date.now() - parsed.updatedAt < CALL_LOCK_TTL_MS;
  } catch {
    return false;
  }
}

export function subscribeCrossTabCallEvents(
  handler: (event: CrossTabCallEvent) => void,
): () => void {
  if (typeof window === "undefined" || !("BroadcastChannel" in window)) {
    return () => {};
  }
  const tabId = getCallTabId();
  let bc: BroadcastChannel | null = null;
  try {
    bc = new BroadcastChannel(CALL_SYNC_CHANNEL_NAME);
    bc.onmessage = (message: MessageEvent<unknown>) => {
      if (!message.data || typeof message.data !== "object") return;
      const evt = message.data as Partial<CrossTabCallEvent>;
      if (evt.tabId === tabId) return;
      if (evt.type === "call-claimed" || evt.type === "call-released" || evt.type === "call-dismiss-ring") {
        handler(evt as CrossTabCallEvent);
      }
    };
  } catch {
    bc = null;
  }
  return () => {
    bc?.close();
  };
}

export type StoredCallRecoverySnapshot = {
  userId: string;
  callId: string;
  kind: "active" | "incoming";
  session?: ActiveCallSession;
  invite?: IncomingCallInvite;
  isMinimized: boolean;
  hasConnected: boolean;
  connectedAtMs: number | null;
  savedAtMs: number;
};

const CALL_RECOVERY_KEY_PREFIX = "haloo.call-recovery.v1:";

export function saveCallRecoverySnapshot(snapshot: StoredCallRecoverySnapshot): void {
  if (typeof window === "undefined" || !snapshot.userId || !snapshot.callId) return;
  try {
    window.sessionStorage.setItem(
      `${CALL_RECOVERY_KEY_PREFIX}${snapshot.userId}`,
      JSON.stringify(snapshot),
    );
  } catch {
    // Ignore storage quota / private mode restrictions.
  }
}

export function loadCallRecoverySnapshot(userId: string): StoredCallRecoverySnapshot | null {
  if (typeof window === "undefined" || !userId) return null;
  try {
    const raw = window.sessionStorage.getItem(`${CALL_RECOVERY_KEY_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredCallRecoverySnapshot>;
    if (!parsed || parsed.userId !== userId || !parsed.callId) return null;
    const ageMs = typeof parsed.savedAtMs === "number" ? Date.now() - parsed.savedAtMs : Number.POSITIVE_INFINITY;
    const maxAgeMs = parsed.hasConnected ? 12 * 60 * 60 * 1000 : 60 * 1000;
    if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > maxAgeMs) {
      window.sessionStorage.removeItem(`${CALL_RECOVERY_KEY_PREFIX}${userId}`);
      return null;
    }
    return parsed as StoredCallRecoverySnapshot;
  } catch {
    return null;
  }
}

export function markCallRecoveryConnected(
  userId: string,
  callId: string,
  connectedAtMs: number,
): void {
  if (typeof window === "undefined" || !userId || !callId) return;
  const existing = loadCallRecoverySnapshot(userId);
  if (!existing || existing.callId !== callId) return;
  saveCallRecoverySnapshot({
    ...existing,
    hasConnected: true,
    connectedAtMs: existing.connectedAtMs ?? connectedAtMs,
    session: existing.session
      ? { ...existing.session, connectedAtMs: existing.session.connectedAtMs ?? connectedAtMs }
      : undefined,
    savedAtMs: Date.now(),
  });
}

export function clearCallRecoverySnapshot(userId: string, callId?: string): void {
  if (typeof window === "undefined" || !userId) return;
  try {
    if (callId) {
      const existing = loadCallRecoverySnapshot(userId);
      if (existing && existing.callId !== callId) return;
    }
    window.sessionStorage.removeItem(`${CALL_RECOVERY_KEY_PREFIX}${userId}`);
  } catch {
    // Ignore storage errors.
  }
}
