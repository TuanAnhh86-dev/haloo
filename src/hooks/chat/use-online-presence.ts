"use client";

import { useEffect, useMemo, useState } from "react";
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

export function useOnlinePresence(userId: string | null) {
  const client = useMemo(() => createClient(), []);
  const [, setPresenceClock] = useState(0);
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
    let lastPointerMoveAt = 0;
    let trackedStatus: "online" | "away" | null = null;
    let trackedVisibility: boolean | null = null;
    let heartbeatTimer: number | null = null;
    let awayTimer: number | null = null;
    let trackQueue = Promise.resolve();
    let membershipLoaded = false;
    const targetUserIds = new Set<string>();
    const syncedTargetIds = new Set<string>();
    const presenceChannels = new Set<ReturnType<typeof activeClient.channel>>();
    const sessionId = crypto.randomUUID();

    const setConnection = (status: PresenceConnection["status"], error: string | null = null) => {
      if (!active) return;
      setPresenceConnection((current) =>
        current.userId === activeUserId && current.status === status && current.error === error
          ? current
          : { userId: activeUserId, status, error },
      );
    };

    const setPresenceError = (error: unknown) => {
      setConnection("error", describeSupabaseError(error));
    };

    function updateSyncCompletion() {
      if (!active || !membershipLoaded) return;
      const synced = Array.from(targetUserIds).every((id) => syncedTargetIds.has(id));
      setLivePresence((current) => {
        const statuses = current.userId === activeUserId ? current.statuses : {};
        return current.userId === activeUserId && current.synced === synced
          ? current
          : { userId: activeUserId, statuses, synced };
      });
    }

    function subscribeToUserPresence(targetUserId: string, isOwnChannel: boolean) {
      const channel = activeClient.channel(`${PRESENCE_TOPIC}:${targetUserId}`, {
        config: {
          private: true,
          presence: { key: targetUserId },
        },
      });
      presenceChannels.add(channel);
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
              : { userId: activeUserId, statuses, synced: current.userId === activeUserId && current.synced };
          });
          syncedTargetIds.add(targetUserId);
          updateSyncCompletion();
        })
        .subscribe((status, error) => {
          if (!active) return;
          if (status === "SUBSCRIBED") {
            syncedTargetIds.delete(targetUserId);
            updateSyncCompletion();
            if (isOwnChannel) {
              channelReady = true;
              setConnection("connected");
              publishPresence(true);
              void sendHeartbeat();
            }
            return;
          }
          syncedTargetIds.delete(targetUserId);
          updateSyncCompletion();
          if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
            setPresenceError(error ?? new Error("Không kết nối được kênh trạng thái hoạt động."));
          } else if (status === "CLOSED" && isOwnChannel) {
            channelReady = false;
            setConnection("connecting");
          }
        });
      return channel;
    }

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
      let heartbeatError: unknown = null;
      try {
        const { error } = await activeClient.rpc("heartbeat_presence", {
          p_session_id: sessionId,
          p_is_visible: isVisible,
          p_is_active: presenceStatus === "online",
        });
        heartbeatError = error;
      } catch (error: unknown) {
        heartbeatError = error;
      } finally {
        heartbeatInFlight = false;
      }
      if (!active) return;
      if (heartbeatError) setPresenceError(heartbeatError);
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
        if (result !== "ok") {
          setPresenceError(new Error(`Presence track failed: ${result}`));
          return;
        }
        trackedStatus = nextStatus;
        trackedVisibility = nextVisibility;
      }).catch((error: unknown) => {
        if (active) setPresenceError(error);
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

    function handleActivity(event: Event) {
      const now = Date.now();
      if (event.type === "pointermove") {
        if (now - lastPointerMoveAt < 5_000) return;
        lastPointerMoveAt = now;
      }
      lastActivityAt = now;
      updateActivityStatus();
    }

    function handleVisibilityChange() {
      isVisible = document.visibilityState === "visible";
      updateActivityStatus();
      publishPresence(true);
      void sendHeartbeat();
    }

    const ownPresenceChannel = subscribeToUserPresence(activeUserId, true);

    void activeClient
      .from("conversation_members")
      .select("user_id")
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          setPresenceError(error);
          return;
        }
        targetUserIds.add(activeUserId);
        for (const member of data ?? []) {
          if (typeof member.user_id === "string") targetUserIds.add(member.user_id);
        }
        membershipLoaded = true;
        for (const targetUserId of targetUserIds) {
          if (targetUserId !== activeUserId) subscribeToUserPresence(targetUserId, false);
        }
        updateSyncCompletion();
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
      .subscribe((status, error) => {
        if (!active) return;
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setPresenceError(error ?? new Error("Không thể đồng bộ thời gian hoạt động gần nhất."));
        }
      });

    void activeClient
      .from("user_presence")
      .select("user_id, last_seen")
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          setPresenceError(error);
          return;
        }
        const rows = (data ?? []).filter(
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

    document.addEventListener("visibilitychange", handleVisibilityChange);
    document.addEventListener("pointermove", handleActivity, { passive: true });
    document.addEventListener("pointerdown", handleActivity, { passive: true });
    document.addEventListener("keydown", handleActivity);
    document.addEventListener("touchstart", handleActivity, { passive: true });
    document.addEventListener("click", handleActivity, { passive: true });
    document.addEventListener("scroll", handleActivity, { passive: true, capture: true });
    awayTimer = window.setTimeout(updateActivityStatus, AWAY_AFTER_MS);
    const presenceClockTimer = window.setInterval(() => setPresenceClock(Date.now()), 60_000);

    return () => {
      active = false;
      channelReady = false;
      if (heartbeatTimer !== null) window.clearTimeout(heartbeatTimer);
      if (awayTimer !== null) window.clearTimeout(awayTimer);
      window.clearInterval(presenceClockTimer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      document.removeEventListener("pointermove", handleActivity);
      document.removeEventListener("pointerdown", handleActivity);
      document.removeEventListener("keydown", handleActivity);
      document.removeEventListener("touchstart", handleActivity);
      document.removeEventListener("click", handleActivity);
      document.removeEventListener("scroll", handleActivity, true);
      void activeClient.rpc("end_presence_session", { p_session_id: sessionId });
      void ownPresenceChannel.untrack();
      for (const channel of presenceChannels) void activeClient.removeChannel(channel);
      void activeClient.removeChannel(lastSeenChannel);
    };
  }, [client, userId]);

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
    const lastSeenLoaded = lastSeenState.userId === userId && lastSeenState.loaded;
    const result: Record<string, UserPresence> = {};
    for (const [id, status] of Object.entries(statuses)) {
      result[id] = {
        status: connection.status === "connected" ? status : "unknown",
        lastSeen: lastSeen[id] ?? null,
      };
    }
    if (livePresence.userId === userId && livePresence.synced && lastSeenLoaded) {
      for (const [id, lastSeenAt] of Object.entries(lastSeen)) {
        if (!result[id]) result[id] = {
          status: connection.status === "connected" ? "offline" : "unknown",
          lastSeen: lastSeenAt,
        };
      }
    }
    return result;
  }, [
    connection.status,
    lastSeenState.loaded,
    lastSeenState.userId,
    lastSeenState.values,
    livePresence.statuses,
    livePresence.synced,
    livePresence.userId,
    userId,
  ]);

  return {
    presenceByUserId,
    presenceSynced: livePresence.userId === userId &&
      livePresence.synced &&
      lastSeenState.userId === userId &&
      lastSeenState.loaded &&
      connection.status === "connected",
    presenceConnectionStatus: connection.status,
    presenceError: connection.error,
  };
}
