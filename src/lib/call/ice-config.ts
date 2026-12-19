const BASE_STUN_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" },
];

const TURN_CACHE_TTL_MS = 10 * 60 * 1000;
const TURN_FETCH_TIMEOUT_MS = 1400;

type TurnCacheEntry = {
  iceServers: RTCIceServer[];
  expiresAtMs: number;
};

const turnServerCache = new Map<string, TurnCacheEntry>();
const turnInFlight = new Map<string, Promise<RTCIceServer[]>>();

function getPublicTurnIceServers(): RTCIceServer[] {
  const rawUrl = process.env.NEXT_PUBLIC_TURN_URL?.trim();
  if (!rawUrl) return [];

  const urls = rawUrl
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (urls.length === 0) return [];

  const username = process.env.NEXT_PUBLIC_TURN_USERNAME?.trim();
  const credential = process.env.NEXT_PUBLIC_TURN_CREDENTIAL?.trim();

  return [
    {
      urls: urls.length === 1 ? urls[0] : urls,
      ...(username ? { username } : {}),
      ...(credential ? { credential } : {}),
    },
  ];
}

export function getDefaultIceServers(): RTCIceServer[] {
  return [...BASE_STUN_SERVERS, ...getPublicTurnIceServers()];
}

function mergeIceServers(base: RTCIceServer[], extra: RTCIceServer[]): RTCIceServer[] {
  const seen = new Set<string>();
  const merged: RTCIceServer[] = [];

  for (const server of [...base, ...extra]) {
    if (!server?.urls) continue;
    const key = `${Array.isArray(server.urls) ? server.urls.join(",") : server.urls}|${server.username ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(server);
  }

  return merged;
}

export async function fetchIceServers(conversationId?: string): Promise<RTCIceServer[]> {
  const baseServers = getDefaultIceServers();
  if (!conversationId) {
    return baseServers;
  }

  const cached = turnServerCache.get(conversationId);
  if (cached && cached.expiresAtMs > Date.now()) {
    return cached.iceServers;
  }

  const existing = turnInFlight.get(conversationId);
  if (existing) {
    return existing;
  }

  const requestPromise = (async (): Promise<RTCIceServer[]> => {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), TURN_FETCH_TIMEOUT_MS);

    try {
      const response = await fetch("/api/calls/turn-credentials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        credentials: "include",
        signal: controller.signal,
        body: JSON.stringify({ conversationId }),
      });
      if (!response.ok) return baseServers;
      const payload = (await response.json()) as { iceServers?: RTCIceServer[] };
      if (!Array.isArray(payload.iceServers) || payload.iceServers.length === 0) {
        turnServerCache.set(conversationId, {
          iceServers: baseServers,
          expiresAtMs: Date.now() + TURN_CACHE_TTL_MS,
        });
        return baseServers;
      }
      const merged = mergeIceServers(baseServers, payload.iceServers);
      turnServerCache.set(conversationId, {
        iceServers: merged,
        expiresAtMs: Date.now() + TURN_CACHE_TTL_MS,
      });
      return merged;
    } catch {
      return baseServers;
    } finally {
      window.clearTimeout(timeoutId);
      turnInFlight.delete(conversationId);
    }
  })();

  turnInFlight.set(conversationId, requestPromise);
  return requestPromise;
}

export function getCachedIceServers(conversationId?: string): RTCIceServer[] {
  if (conversationId) {
    const cached = turnServerCache.get(conversationId);
    if (cached && cached.expiresAtMs > Date.now()) {
      return cached.iceServers;
    }
  }
  return getDefaultIceServers();
}

export function prewarmIceServers(conversationId?: string): void {
  if (typeof window === "undefined" || !conversationId) return;
  void fetchIceServers(conversationId);
}
