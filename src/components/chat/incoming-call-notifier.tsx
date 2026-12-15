"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { IncomingCallBanner } from "@/components/call/incoming-call-banner";
import { useAppSettings } from "@/hooks/use-app-settings";
import { startIncomingRing, stopAllCallRingtones } from "@/lib/call/call-audio";
import { useOptionalHalooCall } from "@/lib/call/call-context";
import { CALL_RING_TIMEOUT_MS, type CallSignalPayload, type CallType } from "@/lib/call/call-types";
import { ensureRealtimeAuth, isAnotherTabInActiveCall, sendOneOffBroadcast } from "@/lib/call/realtime-helpers";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import { createClient } from "@/lib/supabase/client";
import type { Conversation } from "@/types/chat";

type IncomingBannerState = {
  callId: string;
  conversationId: string;
  fromUserId: string;
  callerName: string;
  callerAvatar: string | null;
  callType: CallType;
};

/**
 * Legacy-compatible incoming call listener.
 * When rendered inside `HalooCallProvider`, it becomes a no-op so duplicate banners
 * and duplicate Realtime channel subscriptions never occur.
 */
export function IncomingCallNotifier({
  conversations,
  currentUserId,
}: {
  conversations: Conversation[];
  currentUserId: string | null;
}) {
  const providerContext = useOptionalHalooCall();
  const router = useRouter();
  const appSettings = useAppSettings();
  const client = useMemo(() => createClient(), []);
  const [incoming, setIncoming] = useState<IncomingBannerState | null>(null);

  const conversationsRef = useRef(conversations);
  const incomingRef = useRef<IncomingBannerState | null>(null);
  const stopRingRef = useRef<(() => void) | null>(null);
  const dismissedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  useEffect(() => {
    incomingRef.current = incoming;
  }, [incoming]);

  const stopRing = useCallback(() => {
    if (stopRingRef.current) {
      stopRingRef.current();
      stopRingRef.current = null;
    }
    stopAllCallRingtones();
  }, []);

  useEffect(() => {
    if (providerContext || !currentUserId || !client) return;

    const userChannel = client.channel(`user-call:${currentUserId}`, {
      config: {
        broadcast: { self: false },
        private: true,
      },
    });

    userChannel.on("broadcast", { event: "call-signal" }, ({ payload }) => {
      const signal = payload as CallSignalPayload | undefined;
      if (!signal || !signal.callId || !signal.conversationId || !signal.from) return;
      if (signal.from === currentUserId) return;

      if (signal.type === "cancel" || signal.type === "end") {
        dismissedRef.current.add(signal.callId);
        if (incomingRef.current?.callId === signal.callId) {
          stopRing();
          setIncoming(null);
        }
        return;
      }

      if (signal.type !== "invite") return;
      if (dismissedRef.current.has(signal.callId)) return;

      if (incomingRef.current || isAnotherTabInActiveCall(currentUserId, signal.callId)) {
        const busyPayload = {
          type: "busy",
          callId: signal.callId,
          conversationId: signal.conversationId,
          from: currentUserId,
          to: signal.from,
        };
        void sendOneOffBroadcast(client, `chat-call:${signal.conversationId}`, "call-signal", busyPayload);
        void sendOneOffBroadcast(client, `user-call:${signal.from}`, "call-signal", busyPayload);
        return;
      }

      const conv = conversationsRef.current.find((c) => c.id === signal.conversationId);
      const callerName =
        signal.callerName?.trim() || conv?.participant.display_name || "Người dùng Haloo";
      const callerAvatar = signal.callerAvatar ?? conv?.participant.avatar_url ?? null;

      const resolvedType: CallType =
        signal.callType === "video" || signal.media === "video" ? "video" : "audio";
      stopRing();
      stopRingRef.current = startIncomingRing();
      setIncoming({
        callId: signal.callId,
        conversationId: signal.conversationId,
        fromUserId: signal.from,
        callerName,
        callerAvatar,
        callType: resolvedType,
      });

      if (
        appSettings.browserNotificationsEnabled &&
        document.hidden &&
        "Notification" in window &&
        Notification.permission === "granted"
      ) {
        try {
          new Notification(callerName, {
            body: translateCurrentUiText(
              signal.media === "video"
                ? "Cuộc gọi video đến qua Haloo"
                : "Cuộc gọi thoại đến qua Haloo",
            ),
            tag: `haloo-call-${signal.callId}`,
          });
        } catch {
          // Ignore blocked notification creation.
        }
      }

      window.setTimeout(() => {
        if (incomingRef.current?.callId === signal.callId) {
          stopRing();
          setIncoming(null);
        }
      }, CALL_RING_TIMEOUT_MS + 2000);
    });

    let active = true;
    void ensureRealtimeAuth(client).then(() => {
      if (!active) return;
      userChannel.subscribe();
    });
    return () => {
      active = false;
      stopRing();
      void client.removeChannel(userChannel).catch(() => {});
    };
  }, [appSettings.browserNotificationsEnabled, client, currentUserId, providerContext, stopRing]);

  const declineCall = useCallback(async () => {
    const active = incomingRef.current;
    if (!active || !currentUserId) return;
    dismissedRef.current.add(active.callId);
    stopRing();
    setIncoming(null);
    if (!client) return;

    const payload = {
      type: "reject",
      callId: active.callId,
      conversationId: active.conversationId,
      from: currentUserId,
      to: active.fromUserId,
    };
    await Promise.allSettled([
      sendOneOffBroadcast(client, `chat-call:${active.conversationId}`, "call-signal", payload),
      sendOneOffBroadcast(client, `user-call:${active.fromUserId}`, "call-signal", payload),
    ]);
  }, [client, currentUserId, stopRing]);

  const answerCall = useCallback(
    (options?: { audioOnly?: boolean }) => {
      const active = incomingRef.current;
      if (!active || !currentUserId) return;
      dismissedRef.current.add(active.callId);
      stopRing();
      setIncoming(null);

      const params = new URLSearchParams({
        conversationId: active.conversationId,
        callId: active.callId,
        role: "callee",
        callType: active.callType,
        media: active.callType,
        callerId: active.fromUserId,
        callerName: active.callerName,
        recipientId: currentUserId,
      });
      if (options?.audioOnly) params.set("cameraOff", "1");
      if (active.callerAvatar) params.set("callerAvatar", active.callerAvatar);
      router.push(`/call?${params.toString()}`);
    },
    [currentUserId, router, stopRing],
  );

  if (providerContext || !incoming) return null;

  return (
    <IncomingCallBanner
      callType={incoming.callType}
      callerAvatar={incoming.callerAvatar}
      callerId={incoming.fromUserId}
      callerName={incoming.callerName}
      onAccept={() => answerCall()}
      onAcceptAudioOnly={
        incoming.callType === "video" ? () => answerCall({ audioOnly: true }) : undefined
      }
      onDecline={() => void declineCall()}
      title={incoming.callerName}
    />
  );
}
