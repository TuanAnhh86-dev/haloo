"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { describeSupabaseError } from "@/lib/chat/chat-utils";
import { createClient } from "@/lib/supabase/client";
import type { PresenceStatus, UserPresence } from "@/lib/chat/presence";

const PRESENCE_TOPIC = "haloo:presence";
const VISIBLE_HEARTBEAT_MS = 20_000;
const HIDDEN_HEARTBEAT_MS = 60_000;
const AWAY_AFTER_MS = 5 * 60_000;

type TrackedPresence = {
  user_id: string;
  session_id: string;
  status: "online" | "away";
  is_visible: boolean;
};

type LastSeenRow = {
  user_id: string;
  last_seen: string;
};

type PresenceConnection = {
  userId: string | null;
  status: "idle" | "connecting" | "connected" | "error";
  error: string | null;
};

function isTrackedPresence(value: unknown): value is TrackedPresence {
  if (!value || typeof value !== "object") return false;
  const presence = value as Record<string, unknown>;
  return typeof presence.user_id === "string" &&
    typeof presence.session_id === "string" &&
    (presence.status === "online" || presence.status === "away") &&
    typeof presence.is_visible === "boolean";
}

function sameStatusMap(
  left: Record<string, PresenceStatus>,
  right: Record<string, PresenceStatus>,
) {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  return leftKeys.length === rightKeys.length &&
    leftKeys.every((key) => left[key] === right[key]);
}

function mergeLastSeen(
  current: Record<string, string>,
  rows: LastSeenRow[],
): Record<string, string> {
  let next = current;
  for (const row of rows) {
    const previous = current[row.user_id];
    if (previous && Date.parse(previous) >= Date.parse(row.last_seen)) continue;
    if (next === current) next = { ...current };
    next[row.user_id] = row.last_seen;
  }
  return next;
}

export function useOnlinePresence(userId: string | null, activePeerId?: string | null) {
  const client = useMemo(() => createClient(), []);
  const [, setPresenceClock] = useState(0);
  const subscribeToPeerRef = useRef<((targetUserId: string) => void) | null>(null);
  const [presenceConnection, setPresenceConnection] = useState<PresenceConnection>({
    userId: null,
    status: "idle",
    error: null,
  });
  const [livePresence, setLivePresence] = useState<{
    userId: string | null;
    statuses: Record<string, PresenceStatus>;
    synced: boolean;
  }>({ userId: null, statuses: {}, synced: false });
  const [lastSeenState, setLastSeenState] = useState<{
    userId: string | null;
    values: Record<string, string>;
    loaded: boolean;
  }>({ userId: null, values: {}, loaded: false });

  useEffect(() => {
    if (!client || !userId) return;
    const activeClient: NonNullable<typeof client> = client;
    const activeUserId: string = userId;

    let active = true;
    let channelReady = false;
    let heartbeatInFlight = false;
    let presenceStatus: "online" | "away" = "online";
    let isVisible = document.visibilityState === "visible";
    let lastActivityAt = Date.now();
    let lastThrottledActivityAt = 0;
    let trackedStatus: "online" | "away" | null = null;
    let trackedVisibility: boolean | null = null;
    let heartbeatTimer: number | null = null;
    let awayTimer: number | null = null;
    let trackQueue = Promise.resolve();
    const peerChannelsMap = new Map<string, ReturnType<typeof activeClient.channel>>();
    const sessionId = crypto.randomUUID();

    const setConnection = (status: PresenceConnection["status"], error: string | null = null) => {
      if (!active) return;
      setPresenceConnection((current) =>
        current.userId === activeUserId && current.status === status && current.error === error
          ? current
          : { userId: activeUserId, status, error },
      );
    };

    function subscribeToPeer(targetUserId: string) {
      if (!active || !targetUserId || targetUserId === activeUserId || peerChannelsMap.has(targetUserId)) return;
      const channel = activeClient.channel(`${PRESENCE_TOPIC}:${targetUserId}`, {
        config: {
          private: true,
          presence: { key: targetUserId },
        },
      });
      peerChannelsMap.set(targetUserId, channel);
      channel
        .on("presence", { event: "sync" }, () => {
          if (!active) return;
          let nextStatus: PresenceStatus | null = null;
          const states = channel.presenceState<TrackedPresence>();
          for (const entries of Object.values(states)) {
            for (const entry of entries) {
              if (!isTrackedPresence(entry) || entry.user_id !== targetUserId) continue;
              nextStatus = "online";
            }
          }
          setLivePresence((current) => {
            const statuses = current.userId === activeUserId ? { ...current.statuses } : {};
            if (nextStatus) statuses[targetUserId] = nextStatus;
            else delete statuses[targetUserId];
            return current.userId === activeUserId && sameStatusMap(current.statuses, statuses)
              ? current
              : { userId: activeUserId, statuses, synced: true };
          });
        })
        .subscribe((status) => {
          if (!active) return;
          if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
            // Peer channel timeouts should not crash user connection; gracefully cleanup so it can retry later
            peerChannelsMap.delete(targetUserId);
            void activeClient.removeChannel(channel);
          }
        });
    }

    subscribeToPeerRef.current = subscribeToPeer;

    function scheduleHeartbeat(delay?: number) {
      if (heartbeatTimer !== null) window.clearTimeout(heartbeatTimer);
      heartbeatTimer = window.setTimeout(
        () => void sendHeartbeat(),
        delay ?? (isVisible ? VISIBLE_HEARTBEAT_MS : HIDDEN_HEARTBEAT_MS),
      );
    }

    async function sendHeartbeat() {
      if (!active || !channelReady || heartbeatInFlight) {
        if (active && channelReady) scheduleHeartbeat();
        return;
      }
      heartbeatInFlight = true;
      try {
        await activeClient.rpc("heartbeat_presence", {
          p_session_id: sessionId,
          p_is_visible: isVisible,
          p_is_active: presenceStatus === "online",
        });
      } catch {
        // Transient network drops will naturally retry on the next heartbeat cycle
      } finally {
        heartbeatInFlight = false;
      }
      if (!active) return;
      scheduleHeartbeat();
    }

    function publishPresence(force = false) {
      if (!active || !channelReady) return;
      if (!force && trackedStatus === presenceStatus && trackedVisibility === isVisible) return;
      trackQueue = trackQueue.then(async () => {
        if (!active || !channelReady) return;
        const nextStatus = presenceStatus;
        const nextVisibility = isVisible;
        if (!force && trackedStatus === nextStatus && trackedVisibility === nextVisibility) return;
        const result = await ownPresenceChannel.track({
          user_id: activeUserId,
          session_id: sessionId,
          status: nextStatus,
          is_visible: nextVisibility,
        } satisfies TrackedPresence);
        if (!active) return;
        if (result === "ok") {
          trackedStatus = nextStatus;
          trackedVisibility = nextVisibility;
        }
      }).catch(() => {
        // Track error will retry on next state transition or heartbeat
      });
    }

    function updateActivityStatus() {
      const nextStatus = Date.now() - lastActivityAt >= AWAY_AFTER_MS ? "away" : "online";
      if (nextStatus !== presenceStatus) {
        presenceStatus = nextStatus;
        publishPresence();
      }
      if (awayTimer !== null) window.clearTimeout(awayTimer);
      if (presenceStatus === "online") {
        awayTimer = window.setTimeout(updateActivityStatus, Math.max(0, AWAY_AFTER_MS - (Date.now() - lastActivityAt)));
      }
    }

    function handleActivity() {
      const now = Date.now();
      if (presenceStatus === "online" && now - lastThrottledActivityAt < 5_000) return;
      lastThrottledActivityAt = now;
      lastActivityAt = now;
      updateActivityStatus();
    }

    function refreshLastSeen() {
      if (!active) return;
      void activeClient
        .from("user_presence")
        .select("user_id, last_seen")
        .then(({ data, error }) => {
          if (!active || error || !data) return;
          const rows = data.filter(
            (row): row is LastSeenRow =>
              typeof row.user_id === "string" && typeof row.last_seen === "string",
          );
          setLastSeenState((current) => {
            const values = current.userId === activeUserId ? current.values : {};
            const next = mergeLastSeen(values, rows);
            return current.userId === activeUserId && next === values && current.loaded
              ? current
              : { userId: activeUserId, values: next, loaded: true };
          });
        });
    }

    function handleVisibilityChange() {
      isVisible = document.visibilityState === "visible";
      updateActivityStatus();
      if (isVisible) {
        publishPresence(true);
        void sendHeartbeat();
        refreshLastSeen();
      }
    }

    function handleOnline() {
      if (!active) return;
      channelReady = true;
      publishPresence(true);
      void sendHeartbeat();
      refreshLastSeen();
    }

    const ownPresenceChannel = activeClient.channel(`${PRESENCE_TOPIC}:${activeUserId}`, {
      config: {
        private: true,
        presence: { key: activeUserId },
      },
    });

    ownPresenceChannel
      .on("presence", { event: "sync" }, () => {
        if (!active) return;
        setLivePresence((current) => ({
          ...current,
          synced: true,
        }));
      })
      .subscribe((status, error) => {
        if (!active) return;
        if (status === "SUBSCRIBED") {
          channelReady = true;
          setConnection("connected", null);
          publishPresence(true);
          void sendHeartbeat();
          return;
        }
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          channelReady = false;
          setConnection("connecting", describeSupabaseError(error));
        }
      });

    // Subscribe to top direct contacts with slight stagger to prevent join rate limiting
    void activeClient
      .from("conversation_members")
      .select("user_id")
      .then(({ data, error }) => {
        if (!active || error) return;
        const distinctMembers = new Set<string>();
        for (const member of data ?? []) {
          if (typeof member.user_id === "string" && member.user_id !== activeUserId) {
            distinctMembers.add(member.user_id);
          }
        }
        const MAX_PEER_CHANNELS = 15;
        let count = 0;
        for (const memberId of distinctMembers) {
          if (count >= MAX_PEER_CHANNELS) break;
          const targetId = memberId;
          window.setTimeout(() => {
            if (active) subscribeToPeer(targetId);
          }, count * 80);
          count++;
        }
      });

    const lastSeenChannel = activeClient
      .channel("user-presence:last-seen")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "user_presence" },
        (payload) => {
          if (!active || payload.eventType === "DELETE") return;
          const row = payload.new as Partial<LastSeenRow>;
          if (typeof row.user_id !== "string" || typeof row.last_seen !== "string") return;
          setLastSeenState((current) => {
            const values = current.userId === activeUserId ? current.values : {};
            const next = mergeLastSeen(values, [row as LastSeenRow]);
            return next === values && current.userId === activeUserId
              ? current
              : { userId: activeUserId, values: next, loaded: current.userId === activeUserId && current.loaded };
          });
        },
      )
      .subscribe();

    // Initial fetch of user_presence table
    refreshLastSeen();

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("online", handleOnline);
    document.addEventListener("pointermove", handleActivity, { passive: true });
    document.addEventListener("pointerdown", handleActivity, { passive: true });
    document.addEventListener("keydown", handleActivity);
    document.addEventListener("touchstart", handleActivity, { passive: true });
    document.addEventListener("click", handleActivity, { passive: true });
    awayTimer = window.setTimeout(updateActivityStatus, AWAY_AFTER_MS);
    const presenceClockTimer = window.setInterval(() => {
      setPresenceClock(Date.now());
      refreshLastSeen();
    }, 60_000);

    return () => {
      active = false;
      channelReady = false;
      subscribeToPeerRef.current = null;
      if (heartbeatTimer !== null) window.clearTimeout(heartbeatTimer);
      if (awayTimer !== null) window.clearTimeout(awayTimer);
      window.clearInterval(presenceClockTimer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("online", handleOnline);
      document.removeEventListener("pointermove", handleActivity);
      document.removeEventListener("pointerdown", handleActivity);
      document.removeEventListener("keydown", handleActivity);
      document.removeEventListener("touchstart", handleActivity);
      document.removeEventListener("click", handleActivity);
      void activeClient.rpc("end_presence_session", { p_session_id: sessionId });
      void ownPresenceChannel.untrack();
      void activeClient.removeChannel(ownPresenceChannel);
      for (const channel of peerChannelsMap.values()) void activeClient.removeChannel(channel);
      peerChannelsMap.clear();
      void activeClient.removeChannel(lastSeenChannel);
    };
  }, [client, userId]);

  // When active peer changes, subscribe dynamically
  useEffect(() => {
    if (!activePeerId || !userId || activePeerId === userId) return;
    subscribeToPeerRef.current?.(activePeerId);
  }, [activePeerId, userId]);

  const connection = !userId
    ? { userId, status: "idle" as const, error: null }
    : !client
      ? { userId, status: "error" as const, error: "Cấu hình Supabase chưa được thiết lập." }
      : presenceConnection.userId === userId
        ? presenceConnection
        : { userId, status: "connecting" as const, error: null };

  const presenceByUserId = useMemo(() => {
    const statuses = livePresence.userId === userId ? livePresence.statuses : {};
    const lastSeen = lastSeenState.userId === userId ? lastSeenState.values : {};
    const result: Record<string, UserPresence> = {};

    // 1. Populate all users from database lastSeen rows
    for (const [id, lastSeenAt] of Object.entries(lastSeen)) {
      result[id] = {
        status: statuses[id] === "online" ? "online" : "offline",
        lastSeen: lastSeenAt,
      };
    }

    // 2. Overlay any real-time online status
    for (const [id, status] of Object.entries(statuses)) {
      if (status === "online") {
        result[id] = {
          status: "online",
          lastSeen: result[id]?.lastSeen ?? null,
        };
      }
    }

    return result;
  }, [lastSeenState.userId, lastSeenState.values, livePresence.statuses, livePresence.userId, userId]);

  return {
    presenceByUserId,
    presenceSynced: (lastSeenState.userId === userId && lastSeenState.loaded) ||
      (livePresence.userId === userId && livePresence.synced),
    presenceConnectionStatus: connection.status,
    presenceError: connection.error,
  };
}
