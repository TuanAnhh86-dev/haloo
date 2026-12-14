"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { LocalizedText } from "@/components/common/localized-text";
import { useAppSettings } from "@/hooks/use-app-settings";
import { startIncomingRing, stopAllCallRingtones } from "@/lib/call/call-audio";
import { useOptionalHalooCall } from "@/lib/call/call-context";
import { CALL_RING_TIMEOUT_MS, type CallMedia, type CallSignalPayload } from "@/lib/call/call-types";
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
  media: CallMedia;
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

      stopRing();
      stopRingRef.current = startIncomingRing();
      setIncoming({
        callId: signal.callId,
        conversationId: signal.conversationId,
        fromUserId: signal.from,
        callerName,
        callerAvatar,
        media: signal.media === "video" ? "video" : "audio",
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

  const answerCall = useCallback(() => {
    const active = incomingRef.current;
    if (!active || !currentUserId) return;
    dismissedRef.current.add(active.callId);
    stopRing();
    setIncoming(null);

    const params = new URLSearchParams({
      conversationId: active.conversationId,
      callId: active.callId,
      role: "callee",
      media: active.media,
      callerId: active.fromUserId,
      callerName: active.callerName,
      recipientId: currentUserId,
    });
    if (active.callerAvatar) params.set("callerAvatar", active.callerAvatar);
    router.push(`/call?${params.toString()}`);
  }, [currentUserId, router, stopRing]);

  if (providerContext || !incoming) return null;

  return (
    <div
      aria-live="assertive"
      className="fixed right-4 top-4 z-[120] w-[min(22rem,calc(100vw-2rem))] rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4 text-[var(--foreground)] shadow-2xl"
      role="dialog"
    >
      <div className="flex items-center gap-3">
        <ProfileAvatar
          className="size-12 text-base"
          profile={{
            id: incoming.fromUserId,
            username: null,
            display_name: incoming.callerName,
            avatar_url: incoming.callerAvatar,
          }}
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-semibold text-[var(--foreground)]">
            {incoming.callerName}
          </p>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            <LocalizedText
              text={
                incoming.media === "video"
                  ? "Cuộc gọi video đến..."
                  : "Cuộc gọi thoại đến..."
              }
            />
          </p>
        </div>
      </div>
      <div className="mt-4 flex gap-2">
        <button
          aria-label={translateCurrentUiText("Từ chối cuộc gọi")}
          className="flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#e53935] text-sm font-semibold text-white hover:bg-[#d32f2f]"
          onClick={() => void declineCall()}
          type="button"
        >
          <Icon className="size-4 rotate-[135deg]" name="phone" />
          <span><LocalizedText text={"Từ chối"} /></span>
        </button>
        <button
          aria-label={translateCurrentUiText("Trả lời cuộc gọi")}
          className="flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 text-sm font-semibold text-white hover:bg-emerald-500"
          onClick={answerCall}
          type="button"
        >
          <Icon className="size-4" name={incoming.media === "video" ? "video" : "phone"} />
          <span><LocalizedText text={"Chấp nhận"} /></span>
        </button>
      </div>
    </div>
  );
}
