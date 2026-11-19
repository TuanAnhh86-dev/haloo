"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { createClient } from "@/lib/supabase/client";
import { startIncomingRing } from "@/lib/call/call-audio";
import type { Conversation, UserProfile } from "@/types/chat";

type CallMedia = "audio" | "video";

type CallSignal = {
  type: "invite" | "join" | "reject" | "busy" | "end" | "leave" | "offer" | "answer" | "ice";
  callId: string;
  conversationId?: string;
  from: string;
  to?: string;
  media?: CallMedia;
  name?: string;
  avatar?: string | null;
};

type IncomingCall = {
  callId: string;
  conversationId: string;
  from: string;
  name: string;
  avatar: string | null;
  media: CallMedia;
};

export function IncomingCallNotifier({
  currentUserId,
  conversations = [],
}: {
  currentUserId: string | null;
  conversations?: Conversation[];
}) {
  const router = useRouter();
  const client = useMemo(() => createClient(), []);
  const [incomingCall, setIncomingCall] = useState<IncomingCall | null>(null);
  const stopRingRef = useRef<(() => void) | null>(null);
  const timeoutRef = useRef<number | null>(null);
  const activeNotificationRef = useRef<Notification | null>(null);

  // Stop ring and clear system notification
  const stopRinging = useCallback(() => {
    if (stopRingRef.current) {
      stopRingRef.current();
      stopRingRef.current = null;
    }
    if (timeoutRef.current) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    if (activeNotificationRef.current) {
      activeNotificationRef.current.close();
      activeNotificationRef.current = null;
    }
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopRinging();
    };
  }, [stopRinging]);

  // Request browser notification permission for system notification bar
  useEffect(() => {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    if (Notification.permission === "default") {
      const handleUserGesture = () => {
        void Notification.requestPermission();
      };
      window.addEventListener("click", handleUserGesture, { once: true, passive: true });
      window.addEventListener("touchstart", handleUserGesture, { once: true, passive: true });
      return () => {
        window.removeEventListener("click", handleUserGesture);
        window.removeEventListener("touchstart", handleUserGesture);
      };
    }
  }, []);

  // Accept incoming call
  const acceptCall = useCallback(() => {
    if (!incomingCall) return;
    stopRinging();

    const { callId, conversationId, media, from } = incomingCall;
    setIncomingCall(null);

    const isMobile =
      typeof window !== "undefined" &&
      (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) ||
        window.innerWidth < 768);

    const url = `/call?conversationId=${encodeURIComponent(conversationId)}&callId=${encodeURIComponent(callId)}&role=callee&media=${media}&recipientId=${encodeURIComponent(from)}`;

    if (isMobile) {
      router.push(url);
    } else {
      const windowFeatures = "width=1280,height=750,menubar=no,toolbar=no,location=no,status=no,resizable=yes";
      const win = window.open(url, `haloo_call_${conversationId}`, windowFeatures);
      if (!win) {
        router.push(url);
      }
    }
  }, [incomingCall, router, stopRinging]);

  // Signal handler
  const handleSignal = useCallback(
    (signal: CallSignal) => {
      if (!currentUserId || signal.from === currentUserId) return;
      if (signal.to && signal.to !== currentUserId) return;

      if (signal.type === "invite" && signal.conversationId) {
        // Start ringtone
        stopRinging();
        stopRingRef.current = startIncomingRing();

        const callData: IncomingCall = {
          callId: signal.callId,
          conversationId: signal.conversationId,
          from: signal.from,
          name: signal.name || "Người dùng Haloo",
          avatar: signal.avatar ?? null,
          media: signal.media || "audio",
        };
        setIncomingCall(callData);

        // Show System Notification on device notification bar (PC & Mobile)
        if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
          try {
            const notif = new Notification(`Cuộc gọi đến từ ${callData.name}`, {
              body: callData.media === "video" ? "Cuộc gọi video đến trên Haloo" : "Cuộc gọi thoại đến trên Haloo",
              icon: callData.avatar || "/favicon.ico",
              badge: "/favicon.ico",
              tag: `haloo-call-${callData.callId}`,
              requireInteraction: true,
            });
            notif.onclick = () => {
              window.focus();
              acceptCall();
              notif.close();
            };
            activeNotificationRef.current = notif;
          } catch {
            // Mobile browser might require ServiceWorker for notification
          }
        }

        // Auto timeout after 45 seconds
        timeoutRef.current = window.setTimeout(() => {
          stopRinging();
          setIncomingCall(null);
        }, 45000);
      } else if (
        signal.type === "end" ||
        signal.type === "reject" ||
        signal.type === "busy" ||
        signal.type === "leave"
      ) {
        setIncomingCall((current) => {
          if (current?.callId === signal.callId) {
            stopRinging();
            return null;
          }
          return current;
        });
      }
    },
    [acceptCall, currentUserId, stopRinging],
  );

  // Subscribe to all conversations + personal channel
  useEffect(() => {
    if (!client || !currentUserId) return;
    let active = true;

    // Build unique list of conversation channels
    const convIds = Array.from(new Set(conversations.map((c) => c.id).filter(Boolean)));
    const channels: ReturnType<typeof client.channel>[] = [];

    // 1. Personal user channel (Primary inbox for all incoming call invites)
    const userChannel = client.channel(`user-call:${currentUserId}`);
    userChannel.on("broadcast", { event: "signal" }, ({ payload }) => {
      if (active && payload && typeof payload === "object") {
        handleSignal(payload as CallSignal);
      }
    });
    userChannel.subscribe();
    channels.push(userChannel);

    // 2. Active conversation channels fallback (limit to at most 3 recent conversations to prevent socket congestion)
    const recentConvIds = convIds.slice(0, 3);
    for (const convId of recentConvIds) {
      const chatChannel = client.channel(`chat-call:${convId}`);
      chatChannel.on("broadcast", { event: "signal" }, ({ payload }) => {
        if (active && payload && typeof payload === "object") {
          handleSignal(payload as CallSignal);
        }
      });
      chatChannel.subscribe();
      channels.push(chatChannel);
    }

    return () => {
      active = false;
      for (const ch of channels) {
        client.removeChannel(ch);
      }
    };
  }, [client, conversations, currentUserId, handleSignal]);

  // Decline incoming call
  const declineCall = useCallback(async () => {
    if (!incomingCall || !client || !currentUserId) return;
    stopRinging();

    const { callId, conversationId, from } = incomingCall;
    setIncomingCall(null);

    const payload: CallSignal = {
      type: "reject",
      callId,
      conversationId,
      from: currentUserId,
      to: from,
    };

    try {
      const chatChannel = client.channel(`chat-call:${conversationId}`);
      await chatChannel.subscribe();
      await chatChannel.send({
        type: "broadcast",
        event: "signal",
        payload,
      });

      const userChannel = client.channel(`user-call:${from}`);
      await userChannel.subscribe();
      await userChannel.send({
        type: "broadcast",
        event: "signal",
        payload,
      });
    } catch {
      // Ignore broadcast errors on decline
    }
  }, [client, currentUserId, incomingCall, stopRinging]);

  if (!incomingCall) return null;

  const callerProfile: UserProfile = {
    id: incomingCall.from,
    username: null,
    display_name: incomingCall.name,
    avatar_url: incomingCall.avatar,
  };

  return (
    <div
      aria-label="Cuộc gọi đến"
      aria-live="assertive"
      className="fixed top-4 right-4 sm:top-5 sm:right-5 z-[9999] w-84 max-w-[calc(100vw-2rem)] rounded-2xl border border-white/10 bg-[#242526]/95 p-4 text-white shadow-2xl backdrop-blur-xl transition-all duration-300 animate-in fade-in slide-in-from-top-4"
      role="alertdialog"
    >
      <div className="flex items-center gap-3.5">
        {/* Avatar with pulsing halo */}
        <div className="relative shrink-0">
          <span className="absolute -inset-1 rounded-full bg-emerald-500/30 animate-ping" />
          <span className="absolute -inset-0.5 rounded-full border border-emerald-500/50" />
          <ProfileAvatar
            className="size-12 sm:size-13 rounded-full text-base font-semibold ring-2 ring-emerald-500 relative z-10"
            profile={callerProfile}
          />
        </div>

        {/* Caller Info */}
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-semibold text-white tracking-tight">
            {incomingCall.name}
          </p>
          <p className="flex items-center gap-1.5 text-xs text-[#a8adb4] mt-0.5">
            <Icon
              className="size-3.5 shrink-0 text-emerald-400 animate-pulse"
              name={incomingCall.media === "video" ? "video" : "phone"}
            />
            <span>
              {incomingCall.media === "video"
                ? "Cuộc gọi video đến..."
                : "Cuộc gọi thoại đến..."}
            </span>
          </p>
        </div>
      </div>

      {/* Action Buttons */}
      <div className="mt-4 flex items-center justify-end gap-3 pt-2 border-t border-white/5">
        {/* Decline button */}
        <button
          aria-label="Từ chối cuộc gọi"
          className="flex items-center gap-2 rounded-xl bg-[#3a3b3c] px-3.5 py-2 text-xs font-medium text-white transition-all hover:bg-[#ff3b30] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          onClick={() => void declineCall()}
          type="button"
        >
          <Icon className="size-4 rotate-[135deg] text-red-400" name="phone" />
          <span>Từ chối</span>
        </button>

        {/* Accept button */}
        <button
          aria-label="Trả lời cuộc gọi"
          className="flex items-center gap-2 rounded-xl bg-[#31a24c] px-4 py-2 text-xs font-semibold text-white shadow-lg transition-all hover:bg-[#288a3f] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          onClick={acceptCall}
          type="button"
        >
          <Icon className="size-4" name={incomingCall.media === "video" ? "video" : "phone"} />
          <span>Trả lời</span>
        </button>
      </div>
    </div>
  );
}
