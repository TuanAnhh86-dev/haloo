const BASE_STUN_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun2.l.google.com:19302" },
  { urls: "stun:stun3.l.google.com:19302" },
  { urls: "stun:stun4.l.google.com:19302" },
  { urls: "stun:stun.relay.metered.ca:80" },
];

export function getPublicTurnIceServers(): RTCIceServer[] {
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
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 2500);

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
      return baseServers;
    }
    return mergeIceServers(baseServers, payload.iceServers);
  } catch {
    return baseServers;
  } finally {
    window.clearTimeout(timeoutId);
  }
}
