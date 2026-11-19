"use client";

import { useEffect, useMemo, useState } from "react";
import { describeSupabaseError } from "@/lib/chat/chat-utils";
import { createClient } from "@/lib/supabase/client";
import type { UserPresence } from "@/lib/chat/presence";

const PRESENCE_TOPIC = "haloo:online-presence";
const HEARTBEAT_INTERVAL_MS = 25_000;
const AWAY_AFTER_MS = 5 * 60_000;

type TrackedPresence = {
  user_id: string;
  status: "online" | "away";
  online_at: string;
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

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function useOnlinePresence(userId: string | null, ..._unused: unknown[]) {
  const client = useMemo(() => createClient(), []);
  const [, setClock] = useState(0);

  const [connection, setConnection] = useState<PresenceConnection>({
    userId: null,
    status: "idle",
    error: null,
  });

  // Realtime presence state: userId -> "online" | "away"
  const [onlineUsers, setOnlineUsers] = useState<Record<string, "online" | "away">>({});
  const [isPresenceSynced, setIsPresenceSynced] = useState(false);

  // Database last_seen state: userId -> ISO string timestamp
  const [lastSeenMap, setLastSeenMap] = useState<Record<string, string>>({});
  const [isLastSeenLoaded, setIsLastSeenLoaded] = useState(false);

  useEffect(() => {
    if (!client || !userId) return;

    const activeClient = client;
    const activeUserId = userId;
    const sessionId = crypto.randomUUID();

    let active = true;
    let heartbeatTimer: number | null = null;
    let awayTimer: number | null = null;
    let lastActivityAt = Date.now();
    let currentStatus: "online" | "away" = "online";
    let isVisible = typeof document !== "undefined" ? document.visibilityState === "visible" : true;

    // 1. Setup single shared presence channel
    const presenceChannel = activeClient.channel(PRESENCE_TOPIC, {
      config: {
        presence: { key: activeUserId },
      },
    });

    const trackCurrentPresence = async (status: "online" | "away") => {
      if (!active || presenceChannel.state !== "joined") return;
      try {
        await presenceChannel.track({
          user_id: activeUserId,
          status,
          online_at: new Date().toISOString(),
        } satisfies TrackedPresence);
      } catch {
        // Will retry on next heartbeat/transition
      }
    };

    const sendDatabaseHeartbeat = async () => {
      if (!active) return;
      try {
        await activeClient.rpc("heartbeat_presence", {
          p_session_id: sessionId,
          p_is_visible: isVisible,
          p_is_active: currentStatus === "online",
        });
      } catch {
        // Ignore transient heartbeat errors
      }
    };

    const parsePresenceState = () => {
      if (!active) return;
      const state = presenceChannel.presenceState<TrackedPresence>();
      const nextOnline: Record<string, "online" | "away"> = {};

      for (const [key, presences] of Object.entries(state)) {
        if (!presences || presences.length === 0) continue;
        const entry = presences[presences.length - 1];
        const status = entry?.status === "away" ? "away" : "online";
        nextOnline[key] = status;
        if (entry?.user_id) {
          nextOnline[entry.user_id] = status;
        }
      }

      setOnlineUsers(nextOnline);
      setIsPresenceSynced(true);
    };

    presenceChannel
      .on("presence", { event: "sync" }, () => {
        parsePresenceState();
      })
      .on("presence", { event: "join" }, ({ key, newPresences }) => {
        if (!active) return;
        const entry = (newPresences as unknown as TrackedPresence[])?.[0];
        const status = entry?.status === "away" ? "away" : "online";
        setOnlineUsers((prev) => ({
          ...prev,
          [key]: status,
          ...(entry?.user_id ? { [entry.user_id]: status } : {}),
        }));
      })
      .on("presence", { event: "leave" }, ({ key }) => {
        if (!active) return;
        const nowIso = new Date().toISOString();
        setOnlineUsers((prev) => {
          if (!prev[key]) return prev;
          const copy = { ...prev };
          delete copy[key];
          return copy;
        });
        setLastSeenMap((prev) => ({
          ...prev,
          [key]: nowIso,
        }));
      })
      .subscribe((status, error) => {
        if (!active) return;
        if (status === "SUBSCRIBED") {
          setConnection({ userId: activeUserId, status: "connected", error: null });
          void trackCurrentPresence("online");
          void sendDatabaseHeartbeat();
          parsePresenceState();
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setConnection({
            userId: activeUserId,
            status: "connecting",
            error: describeSupabaseError(error),
          });
        }
      });

    // 2. Fetch and listen to database user_presence table for accurate last_seen
    const fetchDatabasePresence = async () => {
      try {
        const { data, error } = await activeClient
          .from("user_presence")
          .select("user_id, last_seen");

        if (active && !error && data) {
          const map: Record<string, string> = {};
          for (const row of data as LastSeenRow[]) {
            if (row.user_id && row.last_seen) {
              map[row.user_id] = row.last_seen;
            }
          }
          setLastSeenMap((prev) => ({ ...map, ...prev }));
          setIsLastSeenLoaded(true);
        }
      } catch {
        // Fallback to memory
      }
    };

    void fetchDatabasePresence();

    // 3. Realtime postgres changes subscription on user_presence table
    const dbPresenceChannel = activeClient
      .channel("user-presence:table-sync")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "user_presence" },
        (payload) => {
          if (!active || payload.eventType === "DELETE") return;
          const row = payload.new as Partial<LastSeenRow>;
          if (row?.user_id && row?.last_seen) {
            setLastSeenMap((prev) => ({
              ...prev,
              [row.user_id!]: row.last_seen!,
            }));
          }
        },
      )
      .subscribe();

    // 4. Activity & Visibility handlers
    const updateActivityStatus = () => {
      const now = Date.now();
      const isAway = now - lastActivityAt >= AWAY_AFTER_MS;
      const nextStatus = isAway ? "away" : "online";

      if (nextStatus !== currentStatus) {
        currentStatus = nextStatus;
        void trackCurrentPresence(nextStatus);
        void sendDatabaseHeartbeat();
      }

      if (awayTimer !== null) window.clearTimeout(awayTimer);
      if (nextStatus === "online") {
        awayTimer = window.setTimeout(
          updateActivityStatus,
          Math.max(1000, AWAY_AFTER_MS - (now - lastActivityAt)),
        );
      }
    };

    let lastThrottledActivity = 0;
    const handleUserActivity = () => {
      const now = Date.now();
      if (now - lastThrottledActivity < 4000) return;
      lastThrottledActivity = now;
      lastActivityAt = now;
      if (currentStatus === "away") {
        updateActivityStatus();
      }
    };

    const handleVisibility = () => {
      isVisible = document.visibilityState === "visible";
      if (isVisible) {
        lastActivityAt = Date.now();
        currentStatus = "online";
        void trackCurrentPresence("online");
        void sendDatabaseHeartbeat();
        void fetchDatabasePresence();
        parsePresenceState();
      } else {
        updateActivityStatus();
      }
    };

    // Heartbeat schedule
    heartbeatTimer = window.setInterval(() => {
      if (isVisible) {
        void trackCurrentPresence(currentStatus);
        void sendDatabaseHeartbeat();
      }
    }, HEARTBEAT_INTERVAL_MS);

    // Refresh clock every 15s to update "X phút trước" relative time labels
    const clockInterval = window.setInterval(() => {
      setClock((c) => c + 1);
    }, 15_000);

    window.addEventListener("focus", handleVisibility);
    document.addEventListener("visibilitychange", handleVisibility);
    document.addEventListener("pointerdown", handleUserActivity, { passive: true });
    document.addEventListener("keydown", handleUserActivity, { passive: true });
    document.addEventListener("touchstart", handleUserActivity, { passive: true });

    return () => {
      active = false;
      if (heartbeatTimer !== null) window.clearInterval(heartbeatTimer);
      if (awayTimer !== null) window.clearTimeout(awayTimer);
      window.clearInterval(clockInterval);

      window.removeEventListener("focus", handleVisibility);
      document.removeEventListener("visibilitychange", handleVisibility);
      document.removeEventListener("pointerdown", handleUserActivity);
      document.removeEventListener("keydown", handleUserActivity);
      document.removeEventListener("touchstart", handleUserActivity);

      void (async () => {
        try {
          await activeClient.rpc("end_presence_session", { p_session_id: sessionId });
        } catch {
          // ignore
        }
      })();
      void presenceChannel.untrack().catch(() => {});
      activeClient.removeChannel(presenceChannel);
      activeClient.removeChannel(dbPresenceChannel);
    };
  }, [client, userId]);

  // Combine live WebSocket presence and database last_seen
  const presenceByUserId = useMemo(() => {
    const result: Record<string, UserPresence> = {};

    // 1. Add all users from database last_seen
    for (const [id, lastSeenAt] of Object.entries(lastSeenMap)) {
      result[id] = {
        status: "offline",
        lastSeen: lastSeenAt,
      };
    }

    // 2. Overlay live realtime online status
    for (const [id, status] of Object.entries(onlineUsers)) {
      result[id] = {
        status: status === "online" ? "online" : "recent",
        lastSeen: result[id]?.lastSeen ?? null,
      };
    }

    // 3. Ensure active user is marked online if connected
    if (userId && connection.status === "connected") {
      result[userId] = {
        status: "online",
        lastSeen: result[userId]?.lastSeen ?? new Date().toISOString(),
      };
    }

    return result;
  }, [connection.status, lastSeenMap, onlineUsers, userId]);

  return {
    presenceByUserId,
    presenceSynced: isPresenceSynced || isLastSeenLoaded,
    presenceConnectionStatus: connection.status,
    presenceError: connection.error,
  };
}
