"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { acquireCallSignalChannel, type SharedCallChannelHandle } from "@/lib/call/realtime-helpers";
import { createClient } from "@/lib/supabase/client";
import type { TypingActivityState } from "@/types/chat";

type TypingWirePayload = {
  userId?: unknown;
  kind?: unknown;
  ts?: unknown;
};

export function useTypingBroadcast({
  conversationId,
  currentUserId,
  enabled = true,
}: {
  conversationId: string | null;
  currentUserId: string | null;
  enabled?: boolean;
}) {
  const [activityByUserId, setActivityByUserId] = useState<Record<string, TypingActivityState>>({});
  const handleRef = useRef<SharedCallChannelHandle | null>(null);
  const readyRef = useRef(false);
  const lastSentAtRef = useRef<{ kind: "typing" | "recording" | "idle"; ts: number }>({
    kind: "idle",
    ts: 0,
  });

  useEffect(() => {
    readyRef.current = false;
    handleRef.current = null;

    if (!enabled || !conversationId || !currentUserId) {
      queueMicrotask(() => setActivityByUserId({}));
      return;
    }

    const client = createClient();
    if (!client) return;

    let isActive = true;
    queueMicrotask(() => {
      if (isActive) setActivityByUserId({});
    });

    const handle = acquireCallSignalChannel(
      client,
      `chat-typing:${conversationId}`,
      "typing",
      (rawPayload) => {
        if (!isActive || !rawPayload || typeof rawPayload !== "object") return;
        const payload = rawPayload as TypingWirePayload;
        if (typeof payload.userId !== "string" || payload.userId === currentUserId) return;
        const senderId = payload.userId;
        const kind = payload.kind;

        if (kind === "idle") {
          setActivityByUserId((current) => {
            if (!(senderId in current)) return current;
            const next = { ...current };
            delete next[senderId];
            return next;
          });
          return;
        }

        if (kind !== "typing" && kind !== "recording") return;
        const ttlMs = kind === "recording" ? 4500 : 3200;
        const expiresAt = Date.now() + ttlMs;
        setActivityByUserId((current) => ({
          ...current,
          [senderId]: { userId: senderId, kind, expiresAt },
        }));
      },
    );

    handleRef.current = handle;
    void handle.waitForReady(3500).then((ok) => {
      if (isActive) {
        readyRef.current = ok;
        if (!ok && process.env.NODE_ENV === "development") {
          console.warn(`[chat] typing channel not ready (${conversationId}); ensure chat-typing RLS migration is applied.`);
        }
      }
    });

    const cleanupInterval = window.setInterval(() => {
      const now = Date.now();
      setActivityByUserId((current) => {
        const entries = Object.entries(current);
        if (entries.length === 0) return current;
        let changed = false;
        const next: Record<string, TypingActivityState> = {};
        for (const [id, entry] of entries) {
          if (entry.expiresAt > now) {
            next[id] = entry;
          } else {
            changed = true;
          }
        }
        return changed ? next : current;
      });
    }, 500);

    return () => {
      isActive = false;
      readyRef.current = false;
      window.clearInterval(cleanupInterval);
      if (lastSentAtRef.current.kind !== "idle") {
        void handle.send({ userId: currentUserId, kind: "idle", ts: Date.now() }).catch(() => {});
        lastSentAtRef.current = { kind: "idle", ts: Date.now() };
      }
      handle.release();
      if (handleRef.current === handle) {
        handleRef.current = null;
      }
    };
  }, [conversationId, currentUserId, enabled]);

  const notifyActivity = useCallback(
    (kind: "typing" | "recording" | "idle") => {
      if (!enabled || !conversationId || !currentUserId) return;
      const handle = handleRef.current;
      if (!handle) return;

      const now = Date.now();
      const prev = lastSentAtRef.current;
      if (kind === "idle") {
        if (prev.kind === "idle") return;
        lastSentAtRef.current = { kind: "idle", ts: now };
      } else {
        if (prev.kind === kind && now - prev.ts < 400) return;
        lastSentAtRef.current = { kind, ts: now };
      }

      if (!readyRef.current) {
        void handle.waitForReady(2000).then((ok) => {
          readyRef.current = ok;
          if (ok && handleRef.current === handle) {
            void handle.send({ userId: currentUserId, kind, ts: Date.now() });
          }
        });
        return;
      }

      void handle.send({ userId: currentUserId, kind, ts: now });
    },
    [conversationId, currentUserId, enabled],
  );

  const clearUserActivity = useCallback((userId: string | null) => {
    if (!userId) return;
    setActivityByUserId((current) => {
      if (!(userId in current)) return current;
      const next = { ...current };
      delete next[userId];
      return next;
    });
  }, []);

  return {
    activeTypers: Object.values(activityByUserId),
    notifyActivity,
    clearUserActivity,
  };
}
