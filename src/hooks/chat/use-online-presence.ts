"use client";

import { useEffect, useMemo, useState } from "react";
import { describeSupabaseError } from "@/lib/chat/chat-utils";
import { createClient } from "@/lib/supabase/client";
import type { UserPresence } from "@/lib/chat/presence";

const PRESENCE_TOPIC_PREFIX = "haloo:presence:";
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

export function useOnlinePresence(
  userId: string | null,
  observedUserIds: readonly string[] = [],
  showOwnActivityStatus = true,
) {
  const client = useMemo(() => createClient(), []);
  const observedUserIdsKey = useMemo(
    () => [...new Set([...(userId ? [userId] : []), ...observedUserIds])].sort().join(","),
    [observedUserIds, userId],
  );

  const [connection, setConnection] = useState<PresenceConnection>({
    userId: null,
    status: "idle",
    error: null,
  });

  // Realtime presence state: userId -> "online" | "away"
  const [onlineUsers, setOnlineUsers] = useState<Record<string, "online" | "away">>({});
  const [activityStatusVisibility, setActivityStatusVisibility] = useState<Record<string, boolean>>({});
  const [presenceSyncedKey, setPresenceSyncedKey] = useState("");
  const isPresenceSynced = Boolean(userId) && presenceSyncedKey === observedUserIdsKey;

  // Database last_seen state: userId -> ISO string timestamp
  const [lastSeenMap, setLastSeenMap] = useState<Record<string, string>>({});
  const [lastSeenLoadedKey, setLastSeenLoadedKey] = useState("");
  const isLastSeenLoaded = Boolean(userId) && lastSeenLoadedKey === observedUserIdsKey;

  useEffect(() => {
    if (!client || !userId) return;

    const activeClient = client;
    const activeUserId = userId;
    const userIds = observedUserIdsKey.split(",").filter(Boolean);
    const observedIdSet = new Set(userIds);
    const visibilityById = new Map<string, boolean>();
    const visibilityUpdatesSeen = new Set<string>();
    const sessionId = crypto.randomUUID();

    if (!showOwnActivityStatus) {
      queueMicrotask(() => {
        setConnection({ userId: null, status: "idle", error: null });
        setOnlineUsers({});
        setLastSeenMap({});
        setPresenceSyncedKey(observedUserIdsKey);
        setLastSeenLoadedKey(observedUserIdsKey);
      });
      return;
    }

    let active = true;
    let heartbeatTimer: number | null = null;
    let awayTimer: number | null = null;
    let lastActivityAt = Date.now();
    let currentStatus: "online" | "away" = "online";
    let isVisible = typeof document !== "undefined" ? document.visibilityState === "visible" : true;

    const presenceChannels = new Map<string, ReturnType<typeof activeClient.channel>>();
    let synchronizedChannelCount = 0;

    function clearCachedPresence(subjectUserId: string) {
      setOnlineUsers((current) => {
        if (!current[subjectUserId]) return current;
        const next = { ...current };
        delete next[subjectUserId];
        return next;
      });
      setLastSeenMap((current) => {
        if (!current[subjectUserId]) return current;
        const next = { ...current };
        delete next[subjectUserId];
        return next;
      });
    }

    function updateActivityVisibility(subjectUserId: string, isVisibleFlag: boolean) {
      const previous = visibilityById.get(subjectUserId);
      visibilityById.set(subjectUserId, isVisibleFlag);
      visibilityUpdatesSeen.add(subjectUserId);
      setActivityStatusVisibility((current) => current[subjectUserId] === isVisibleFlag
        ? current
        : { ...current, [subjectUserId]: isVisibleFlag });
      if (!isVisibleFlag) {
        clearCachedPresence(subjectUserId);
        return;
      }
      if (previous === false && subjectUserId !== activeUserId) {
        void subscribeSubjectPresence(subjectUserId);
        void fetchDatabasePresenceForUser(subjectUserId);
      }
    }

    function canShowActivity(subjectUserId: string) {
      return subjectUserId === activeUserId
        ? showOwnActivityStatus
        : visibilityById.get(subjectUserId) === true;
    }

    async function trackCurrentPresence(status: "online" | "away") {
      const ownPresenceChannel = presenceChannels.get(activeUserId);
      if (!active || !ownPresenceChannel || ownPresenceChannel.state !== "joined") return;
      try {
        await ownPresenceChannel.track({
          user_id: activeUserId,
          status,
          online_at: new Date().toISOString(),
        } satisfies TrackedPresence);
      } catch {
        // Will retry on the next heartbeat or status change.
      }
    }

    async function sendDatabaseHeartbeat() {
      if (!active || !showOwnActivityStatus) return;
      try {
        await activeClient.rpc("heartbeat_presence", {
          p_session_id: sessionId,
          p_is_visible: isVisible,
          p_is_active: currentStatus === "online",
        });
      } catch {
        // Ignore transient heartbeat errors.
      }
    }

    function subscribeSubjectPresence(subjectUserId: string) {
      const existing = presenceChannels.get(subjectUserId);
      if (existing) {
        presenceChannels.delete(subjectUserId);
        void activeClient.removeChannel(existing);
      }

      const presenceChannel = activeClient.channel(`${PRESENCE_TOPIC_PREFIX}${subjectUserId}`, {
        config: { presence: { key: subjectUserId } },
      });

      const syncTopicState = () => {
        if (!active) return;
        const presences = Object.values(presenceChannel.presenceState<TrackedPresence>()).flat();
        const entry = presences.find((presence) => presence.user_id === subjectUserId);
        if (!canShowActivity(subjectUserId)) {
          clearCachedPresence(subjectUserId);
          return;
        }
        if (entry) {
          const resolvedStatus = entry.status === "away" ? "away" : "online";
          setOnlineUsers((current) =>
            current[subjectUserId] === resolvedStatus
              ? current
              : { ...current, [subjectUserId]: resolvedStatus },
          );
          if (entry.online_at) {
            setLastSeenMap((current) => {
              const prev = current[subjectUserId];
              if (prev && Date.parse(prev) >= Date.parse(entry.online_at)) return current;
              return { ...current, [subjectUserId]: entry.online_at };
            });
          }
        } else {
          setOnlineUsers((current) => {
            if (!current[subjectUserId]) return current;
            const next = { ...current };
            delete next[subjectUserId];
            return next;
          });
        }
      };

      presenceChannel
        .on("presence", { event: "sync" }, syncTopicState)
        .on("presence", { event: "join" }, ({ newPresences }) => {
          if (!active) return;
          const entry = (newPresences as unknown as TrackedPresence[])?.find(
            (presence) => presence.user_id === subjectUserId,
          );
          if (entry && canShowActivity(subjectUserId)) {
            const resolvedStatus = entry.status === "away" ? "away" : "online";
            setOnlineUsers((current) =>
              current[subjectUserId] === resolvedStatus
                ? current
                : { ...current, [subjectUserId]: resolvedStatus },
            );
            if (entry.online_at) {
              setLastSeenMap((current) => {
                const prev = current[subjectUserId];
                if (prev && Date.parse(prev) >= Date.parse(entry.online_at)) return current;
                return { ...current, [subjectUserId]: entry.online_at };
              });
            }
          }
        })
        .on("presence", { event: "leave" }, () => {
          if (!active) return;
          if (!canShowActivity(subjectUserId)) {
            clearCachedPresence(subjectUserId);
            return;
          }
          // Verify no other tab/device session for this user remains connected in presence state.
          const remainingEntries = Object.values(
            presenceChannel.presenceState<TrackedPresence>(),
          )
            .flat()
            .filter((item) => item.user_id === subjectUserId);
          if (remainingEntries.length > 0) {
            const latestStatus = remainingEntries.some((item) => item.status === "online")
              ? "online"
              : "away";
            setOnlineUsers((current) =>
              current[subjectUserId] === latestStatus
                ? current
                : { ...current, [subjectUserId]: latestStatus },
            );
            return;
          }
          setOnlineUsers((current) => {
            if (!current[subjectUserId]) return current;
            const next = { ...current };
            delete next[subjectUserId];
            return next;
          });
          setLastSeenMap((current) => ({ ...current, [subjectUserId]: new Date().toISOString() }));
        });

      presenceChannels.set(subjectUserId, presenceChannel);
      presenceChannel.subscribe((status, error) => {
        if (!active) return;
        if (status === "SUBSCRIBED") {
          synchronizedChannelCount += 1;
          if (synchronizedChannelCount >= userIds.length) setPresenceSyncedKey(observedUserIdsKey);
          syncTopicState();
          if (subjectUserId === activeUserId) {
            setConnection({ userId: activeUserId, status: "connected", error: null });
            void trackCurrentPresence("online");
            void sendDatabaseHeartbeat();
          }
        } else if (subjectUserId === activeUserId && (status === "CHANNEL_ERROR" || status === "TIMED_OUT")) {
          setConnection({
            userId: activeUserId,
            status: "connecting",
            error: describeSupabaseError(error),
          });
        }
      });
    }

    for (const subjectUserId of userIds) {
      subscribeSubjectPresence(subjectUserId);
    }

    const visibilityChannel = activeClient
      .channel(`presence-visibility:${activeUserId}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "profiles" },
        (payload) => {
          if (!active) return;
          const row = payload.new as Record<string, unknown>;
          if (typeof row.id === "string" && observedIdSet.has(row.id) && typeof row.show_activity_status === "boolean") {
            updateActivityVisibility(row.id, row.show_activity_status);
          }
        },
      )
      .subscribe();

    void (async () => {
      const { data, error } = await activeClient
        .from("profiles")
        .select("id, show_activity_status")
        .in("id", userIds);
      if (!active) return;
      if (!error && data) {
        for (const row of data as Array<{ id: string; show_activity_status?: boolean }>) {
          if (!visibilityUpdatesSeen.has(row.id)) updateActivityVisibility(row.id, row.show_activity_status !== false);
        }
        return;
      }
      const legacyProfiles = await activeClient.from("profiles").select("id").in("id", userIds);
      if (!active || legacyProfiles.error || !legacyProfiles.data) return;
      for (const row of legacyProfiles.data as Array<{ id: string }>) {
        if (!visibilityUpdatesSeen.has(row.id)) updateActivityVisibility(row.id, true);
      }
    })();

    const parsePresenceState = () => {
      if (!active) return;
      setOnlineUsers((current) => {
        let next: Record<string, "online" | "away"> | null = null;
        for (const [subjectUserId, presenceChannel] of presenceChannels) {
          const presences = Object.values(presenceChannel.presenceState<TrackedPresence>()).flat();
          const entry = presences.find((presence) => presence.user_id === subjectUserId);
          if (entry && canShowActivity(subjectUserId)) {
            const resolvedStatus = entry.status === "away" ? "away" : "online";
            if (current[subjectUserId] !== resolvedStatus) {
              next ??= { ...current };
              next[subjectUserId] = resolvedStatus;
            }
          } else if (current[subjectUserId]) {
            next ??= { ...current };
            delete next[subjectUserId];
          }
        }
        return next ?? current;
      });
      if (synchronizedChannelCount >= userIds.length) setPresenceSyncedKey(observedUserIdsKey);
    };

    // 2. Fetch and listen to database user_presence table for accurate last_seen
    const fetchDatabasePresenceForUser = async (targetUserId: string) => {
      try {
        const { data, error } = await activeClient
          .from("user_presence")
          .select("user_id, last_seen")
          .eq("user_id", targetUserId)
          .maybeSingle();

        if (active && !error && data && typeof data.last_seen === "string") {
          const rowLastSeen = data.last_seen;
          setLastSeenMap((prev) => (prev[targetUserId] === rowLastSeen ? prev : { ...prev, [targetUserId]: rowLastSeen }));
        }
      } catch {
        // Fallback to memory
      }
    };

    const fetchDatabasePresence = async () => {
      try {
        const { data, error } = await activeClient
          .from("user_presence")
          .select("user_id, last_seen")
          .in("user_id", userIds);

        if (active && !error && data) {
          const map: Record<string, string> = {};
          for (const row of data as LastSeenRow[]) {
            if (row.user_id && row.last_seen && visibilityById.get(row.user_id) !== false) {
              map[row.user_id] = row.last_seen;
            }
          }
          setLastSeenMap((prev) => ({ ...prev, ...map }));
          setLastSeenLoadedKey(observedUserIdsKey);
        }
      } catch {
        // Fallback to memory
      }
    };

    void fetchDatabasePresence();

    // 3. Realtime postgres changes subscription on user_presence table
    const dbPresenceChannel = activeClient
      .channel(`user-presence:table-sync:${activeUserId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "user_presence" },
        (payload) => {
          if (!active || payload.eventType === "DELETE") return;
          const row = payload.new as Partial<LastSeenRow>;
          if (row?.user_id && observedIdSet.has(row.user_id) && row.last_seen) {
            const updatedUserId = row.user_id;
            const updatedLastSeen = row.last_seen;
            setLastSeenMap((prev) =>
              prev[updatedUserId] === updatedLastSeen
                ? prev
                : { ...prev, [updatedUserId]: updatedLastSeen },
            );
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

    window.addEventListener("focus", handleVisibility);
    document.addEventListener("visibilitychange", handleVisibility);
    document.addEventListener("pointerdown", handleUserActivity, { passive: true });
    document.addEventListener("keydown", handleUserActivity, { passive: true });
    document.addEventListener("touchstart", handleUserActivity, { passive: true });

    return () => {
      active = false;
      if (heartbeatTimer !== null) window.clearInterval(heartbeatTimer);
      if (awayTimer !== null) window.clearTimeout(awayTimer);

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
      const ownPresenceChannel = presenceChannels.get(activeUserId);
      if (ownPresenceChannel) void ownPresenceChannel.untrack().catch(() => {});
      for (const channel of presenceChannels.values()) {
        void activeClient.removeChannel(channel);
      }
      void activeClient.removeChannel(visibilityChannel);
      activeClient.removeChannel(dbPresenceChannel);
    };
  }, [client, observedUserIdsKey, showOwnActivityStatus, userId]);

  // Combine live WebSocket presence and database last_seen
  const observedUserIdSet = useMemo(
    () => new Set(observedUserIdsKey.split(",").filter(Boolean)),
    [observedUserIdsKey],
  );
  const presenceByUserId = useMemo(() => {
    const result: Record<string, UserPresence> = {};
    if (!showOwnActivityStatus) {
      return result;
    }

    // 1. Add all users from database last_seen (only when both viewer & subject allow activity status)
    for (const [id, lastSeenAt] of Object.entries(lastSeenMap)) {
      if (!observedUserIdSet.has(id)) continue;
      if (id !== userId && activityStatusVisibility[id] !== true) continue;
      result[id] = {
        status: "offline",
        lastSeen: lastSeenAt,
      };
    }

    // 2. Overlay live realtime online status
    for (const [id, status] of Object.entries(onlineUsers)) {
      if (!observedUserIdSet.has(id)) continue;
      if (id !== userId && activityStatusVisibility[id] !== true) continue;
      result[id] = {
        status: status === "online" ? "online" : "recent",
        lastSeen: result[id]?.lastSeen ?? null,
      };
    }

    // 3. Ensure active user is marked online if connected & sharing activity status
    if (userId && connection.userId === userId && connection.status === "connected") {
      result[userId] = {
        status: "online",
        lastSeen: result[userId]?.lastSeen ?? null,
      };
    }

    return result;
  }, [activityStatusVisibility, connection.status, connection.userId, lastSeenMap, observedUserIdSet, onlineUsers, showOwnActivityStatus, userId]);

  return {
    presenceByUserId,
    presenceSynced: isPresenceSynced || isLastSeenLoaded,
    presenceConnectionStatus: connection.status,
    presenceError: connection.error,
  };
}
