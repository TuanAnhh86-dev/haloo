"use client";

import { useEffect, useMemo, useRef, useState } from "react";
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

  const observedUserIdsKeyRef = useRef(observedUserIdsKey);
  const observedIdSetRef = useRef(new Set(observedUserIdsKey.split(",").filter(Boolean)));
  const syncObservedPeersRef = useRef<((ids: string[], key: string) => void) | null>(null);

  useEffect(() => {
    observedUserIdsKeyRef.current = observedUserIdsKey;
    const ids = observedUserIdsKey.split(",").filter(Boolean);
    observedIdSetRef.current = new Set(ids);
    syncObservedPeersRef.current?.(ids, observedUserIdsKey);
  }, [observedUserIdsKey]);

  useEffect(() => {
    if (!client || !userId) return;

    const activeClient = client;
    const activeUserId = userId;
    const visibilityById = new Map<string, boolean>();
    const visibilityUpdatesSeen = new Set<string>();
    const fetchedPeerIds = new Set<string>();
    const sessionId = crypto.randomUUID();

    if (!showOwnActivityStatus) {
      queueMicrotask(() => {
        setConnection({ userId: null, status: "idle", error: null });
        setOnlineUsers({});
        setLastSeenMap({});
        setPresenceSyncedKey(observedUserIdsKeyRef.current);
        setLastSeenLoadedKey(observedUserIdsKeyRef.current);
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
    const subscribedSubjects = new Set<string>();
    const channelCleanupChains = new Map<string, Promise<unknown>>();

    function markSyncedIfReady() {
      const currentIds = observedIdSetRef.current;
      let expectedSubscribed = 1; // activeUserId is always subscribed
      for (const peerId of currentIds) {
        if (peerId !== activeUserId && visibilityById.get(peerId) === true) {
          expectedSubscribed += 1;
        }
      }
      if (subscribedSubjects.size >= expectedSubscribed) {
        setPresenceSyncedKey(observedUserIdsKeyRef.current);
      }
    }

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

    function unsubscribeSubjectPresence(subjectUserId: string) {
      subscribedSubjects.delete(subjectUserId);
      const existing = presenceChannels.get(subjectUserId);
      if (!existing) return;
      presenceChannels.delete(subjectUserId);
      const removal = Promise.resolve(activeClient.removeChannel(existing)).catch(() => {});
      channelCleanupChains.set(subjectUserId, removal);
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

    function subscribeSubjectPresence(subjectUserId: string) {
      if (!active || presenceChannels.has(subjectUserId)) return;
      if (subjectUserId !== activeUserId && !canShowActivity(subjectUserId)) return;

      const startSubscription = async () => {
        const pendingRemoval = channelCleanupChains.get(subjectUserId);
        if (pendingRemoval) {
          await pendingRemoval;
        }
        if (!active || presenceChannels.has(subjectUserId)) return;
        if (subjectUserId !== activeUserId && (!observedIdSetRef.current.has(subjectUserId) || !canShowActivity(subjectUserId))) {
          return;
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
            subscribedSubjects.add(subjectUserId);
            markSyncedIfReady();
            syncTopicState();
            if (subjectUserId === activeUserId) {
              setConnection({ userId: activeUserId, status: "connected", error: null });
              void trackCurrentPresence(currentStatus);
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
      };

      void startSubscription();
    }

    function updateActivityVisibility(subjectUserId: string, isVisibleFlag: boolean) {
      visibilityById.set(subjectUserId, isVisibleFlag);
      visibilityUpdatesSeen.add(subjectUserId);
      setActivityStatusVisibility((current) => current[subjectUserId] === isVisibleFlag
        ? current
        : { ...current, [subjectUserId]: isVisibleFlag });
      if (!isVisibleFlag) {
        clearCachedPresence(subjectUserId);
        if (subjectUserId !== activeUserId) {
          unsubscribeSubjectPresence(subjectUserId);
        }
        markSyncedIfReady();
        return;
      }
      if (subjectUserId !== activeUserId && observedIdSetRef.current.has(subjectUserId)) {
        if (!presenceChannels.has(subjectUserId)) {
          subscribeSubjectPresence(subjectUserId);
        }
        void fetchDatabasePresenceForUser(subjectUserId);
      }
    }

    const fetchDatabasePresence = async (targetIds: string[], snapshotKey: string) => {
      if (targetIds.length === 0) {
        if (active) setLastSeenLoadedKey(snapshotKey);
        return;
      }
      try {
        const { data, error } = await activeClient
          .from("user_presence")
          .select("user_id, last_seen")
          .in("user_id", targetIds);

        if (active && !error && data) {
          const map: Record<string, string> = {};
          for (const row of data as LastSeenRow[]) {
            if (row.user_id && row.last_seen && visibilityById.get(row.user_id) !== false) {
              map[row.user_id] = row.last_seen;
            }
          }
          setLastSeenMap((prev) => ({ ...prev, ...map }));
          setLastSeenLoadedKey(snapshotKey);
        }
      } catch {
        // Fallback to memory
      }
    };

    const syncObservedPeers = (userIds: string[], key: string) => {
      if (!active) return;
      const nextSet = new Set(userIds);

      // Tear down channels for peers no longer observed
      for (const subjectUserId of [...presenceChannels.keys()]) {
        if (subjectUserId !== activeUserId && !nextSet.has(subjectUserId)) {
          unsubscribeSubjectPresence(subjectUserId);
        }
      }

      const newIdsToQuery = userIds.filter((id) => !fetchedPeerIds.has(id));
      for (const id of newIdsToQuery) fetchedPeerIds.add(id);

      // Re-subscribe any observed peers already known to allow visibility
      for (const subjectUserId of userIds) {
        if (subjectUserId !== activeUserId && visibilityById.get(subjectUserId) === true && !presenceChannels.has(subjectUserId)) {
          subscribeSubjectPresence(subjectUserId);
        }
      }

      if (newIdsToQuery.length === 0) {
        markSyncedIfReady();
        setLastSeenLoadedKey(key);
        return;
      }

      void (async () => {
        const { data, error } = await activeClient
          .from("profiles")
          .select("id, show_activity_status")
          .in("id", newIdsToQuery);
        if (!active) return;
        if (!error && data) {
          for (const row of data as Array<{ id: string; show_activity_status?: boolean }>) {
            if (!visibilityUpdatesSeen.has(row.id)) {
              updateActivityVisibility(row.id, row.show_activity_status !== false);
            }
          }
        } else {
          const legacyProfiles = await activeClient.from("profiles").select("id").in("id", newIdsToQuery);
          if (!active || legacyProfiles.error || !legacyProfiles.data) return;
          for (const row of legacyProfiles.data as Array<{ id: string }>) {
            if (!visibilityUpdatesSeen.has(row.id)) {
              updateActivityVisibility(row.id, true);
            }
          }
        }
        await fetchDatabasePresence(newIdsToQuery, key);
        markSyncedIfReady();
      })();
    };

    syncObservedPeersRef.current = syncObservedPeers;

    // 1. Subscribe own presence channel immediately & sync initial peers
    subscribeSubjectPresence(activeUserId);
    const initialIds = observedUserIdsKeyRef.current.split(",").filter(Boolean);
    syncObservedPeers(initialIds, observedUserIdsKeyRef.current);

    const visibilityChannel = activeClient
      .channel(`presence-visibility:${activeUserId}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "profiles" },
        (payload) => {
          if (!active) return;
          const row = payload.new as Record<string, unknown>;
          if (typeof row.id === "string" && observedIdSetRef.current.has(row.id) && typeof row.show_activity_status === "boolean") {
            updateActivityVisibility(row.id, row.show_activity_status);
          }
        },
      )
      .subscribe();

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
      markSyncedIfReady();
    };

    // 2. Realtime postgres changes subscription on user_presence table
    const dbPresenceChannel = activeClient
      .channel(`user-presence:table-sync:${activeUserId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "user_presence" },
        (payload) => {
          if (!active || payload.eventType === "DELETE") return;
          const row = payload.new as Partial<LastSeenRow>;
          if (row?.user_id && observedIdSetRef.current.has(row.user_id) && row.last_seen && visibilityById.get(row.user_id) !== false) {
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

    // 3. Activity & Visibility handlers
    const updateActivityStatus = () => {
      if (!active) return;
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
        updateActivityStatus();
        void trackCurrentPresence("online");
        void sendDatabaseHeartbeat();
        void fetchDatabasePresence([...observedIdSetRef.current], observedUserIdsKeyRef.current);
        parsePresenceState();
      } else {
        updateActivityStatus();
      }
    };

    // Start the initial idle-away timer immediately on mount
    updateActivityStatus();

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
      syncObservedPeersRef.current = null;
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
      presenceChannels.clear();
      void activeClient.removeChannel(visibilityChannel);
      void activeClient.removeChannel(dbPresenceChannel);
    };
  }, [client, showOwnActivityStatus, userId]);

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

    // 3. Default active user to online only when connected without an explicit online/recent status
    if (userId && connection.userId === userId && connection.status === "connected" && !result[userId]) {
      result[userId] = {
        status: "online",
        lastSeen: null,
      };
    }

    return result;
  }, [activityStatusVisibility, connection.status, connection.userId, lastSeenMap, observedUserIdSet, onlineUsers, showOwnActivityStatus, userId]);

  return {
    presenceByUserId,
    presenceSynced: isPresenceSynced || isLastSeenLoaded,
  };
}
