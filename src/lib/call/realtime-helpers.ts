import type { SupabaseBrowserClient } from "@/lib/supabase/client";

type RealtimeBroadcastChannel = ReturnType<SupabaseBrowserClient["channel"]>;

export async function subscribeBroadcastChannel(
  channel: RealtimeBroadcastChannel,
  timeoutMs = 3000,
): Promise<boolean> {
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

export async function sendOneOffBroadcast(
  client: SupabaseBrowserClient,
  topic: string,
  event: string,
  payload: Record<string, unknown>,
  timeoutMs = 2500,
): Promise<boolean> {
  const channel = client.channel(topic, {
    config: {
      broadcast: { self: false },
      private: true,
    },
  });

  try {
    const subscribed = await subscribeBroadcastChannel(channel, timeoutMs);
    if (!subscribed) return false;
    const status = await channel.send({
      type: "broadcast",
      event,
      payload,
    });
    return status === "ok";
  } catch {
    return false;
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
