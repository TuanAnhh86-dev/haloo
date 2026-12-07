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

type BrowserClient = NonNullable<ReturnType<typeof createClient>>;
type RealtimeChannel = ReturnType<BrowserClient["channel"]>;

function waitForSubscribed(channel: RealtimeChannel, timeoutMs = 1200): Promise<boolean> {
  if (channel.state === "joined") return Promise.resolve(true);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (subscribed: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      resolve(subscribed);
    };
    const timeoutId = window.setTimeout(() => finish(false), timeoutMs);
    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") finish(true);
      else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") finish(false);
    });
  });
}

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
  const activeCallIdRef = useRef<string | null>(null);
  const stopRingRef = useRef<(() => void) | null>(null);
  const timeoutRef = useRef<number | null>(null);
  const activeNotificationRef = useRef<Notification | null>(null);
  const originalTitleRef = useRef<string>("");
  const titleFlashIntervalRef = useRef<number | null>(null);

  // Register service worker for reliable web push & system notifications (Android / PC)
  useEffect(() => {
    if (typeof window !== "undefined" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);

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

  const stopTitleFlash = useCallback(() => {
    if (titleFlashIntervalRef.current) {
      window.clearInterval(titleFlashIntervalRef.current);
      titleFlashIntervalRef.current = null;
    }
    if (originalTitleRef.current && typeof document !== "undefined") {
      document.title = originalTitleRef.current;
      originalTitleRef.current = "";
    }
  }, []);

  const startTitleFlash = useCallback((name: string) => {
    if (typeof document === "undefined") return;
    if (!originalTitleRef.current) {
      originalTitleRef.current = document.title;
    }
    let flag = false;
    if (titleFlashIntervalRef.current) window.clearInterval(titleFlashIntervalRef.current);
    titleFlashIntervalRef.current = window.setInterval(() => {
      flag = !flag;
      document.title = flag ? `📞 [CUỘC GỌI ĐẾN] ${name}` : `🔔 ${name} đang gọi bạn...`;
    }, 800);
  }, []);

  // Stop ring, clear notification, stop vibration and restore title
  const stopRinging = useCallback(() => {
    activeCallIdRef.current = null;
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
    stopTitleFlash();
    if (typeof navigator !== "undefined" && "vibrate" in navigator) {
      try {
        navigator.vibrate(0);
      } catch {
        // ignore
      }
    }
  }, [stopTitleFlash]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopRinging();
    };
  }, [stopRinging]);

  // Accept incoming call
  const acceptCall = useCallback(() => {
    if (!incomingCall) return;
    stopRinging();

    const { callId, conversationId, media, from, name, avatar } = incomingCall;
    setIncomingCall(null);

    const isMobile =
      typeof window !== "undefined" &&
      (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) ||
        window.innerWidth < 768);

    const url = `/call?conversationId=${encodeURIComponent(conversationId)}&callId=${encodeURIComponent(callId)}&role=callee&media=${media}&recipientId=${encodeURIComponent(from)}&callerId=${encodeURIComponent(from)}&callerName=${encodeURIComponent(name)}&callerAvatar=${encodeURIComponent(avatar || "")}&recipientName=${encodeURIComponent(name)}&recipientAvatar=${encodeURIComponent(avatar || "")}`;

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

  const acceptCallRef = useRef(acceptCall);
  useEffect(() => {
    acceptCallRef.current = acceptCall;
  });

  // Show system notification outside browser (Android mobile and Desktop)
  const showOutsideNotification = useCallback(
    async (callData: IncomingCall) => {
      if (typeof window === "undefined" || !("Notification" in window) || Notification.permission !== "granted") {
        return;
      }

      const title = `📞 Cuộc gọi đến từ ${callData.name}`;
      const options: NotificationOptions = {
        body: callData.media === "video" ? "Cuộc gọi video đến qua Haloo" : "Cuộc gọi thoại đến qua Haloo",
        icon: callData.avatar || "/logo-transparent.png",
        badge: "/favicon.ico",
        tag: `haloo-call-${callData.callId}`,
        requireInteraction: true,
        data: {
          url: `/call?conversationId=${encodeURIComponent(callData.conversationId)}&callId=${encodeURIComponent(callData.callId)}&role=callee&media=${callData.media}&recipientId=${encodeURIComponent(callData.from)}`,
        },
      };

      // ServiceWorker showNotification works on mobile Chrome and does not throw Illegal constructor
      if ("serviceWorker" in navigator) {
        try {
          const reg = await navigator.serviceWorker.ready;
          await reg.showNotification(title, options);
          return;
        } catch {
          // Fallback to classic Notification if serviceWorker throws
        }
      }

      try {
        const notif = new Notification(title, options);
        notif.onclick = () => {
          window.focus();
          acceptCallRef.current();
          notif.close();
        };
        activeNotificationRef.current = notif;
      } catch {
        // Ignore mobile browser restrictions
      }
    },
    [],
  );

  // Signal handler
  const handleSignal = useCallback(
    (signal: CallSignal) => {
      if (!currentUserId || signal.from === currentUserId) return;
      if (signal.to && signal.to !== currentUserId) return;

      if (signal.type === "invite" && signal.conversationId) {
        if (activeCallIdRef.current === signal.callId) return;
        activeCallIdRef.current = signal.callId;
        // Start ringtone
        stopRinging();
        activeCallIdRef.current = signal.callId;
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

        // Flash title and vibrate device
        startTitleFlash(callData.name);
        if (typeof navigator !== "undefined" && "vibrate" in navigator) {
          try {
            navigator.vibrate([400, 200, 400, 200, 800]);
          } catch {
            // ignore
          }
        }

        // Show System Notification on device notification bar (PC & Mobile)
        void showOutsideNotification(callData);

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
    [currentUserId, showOutsideNotification, startTitleFlash, stopRinging],
  );

  const handleSignalRef = useRef(handleSignal);
  useEffect(() => {
    handleSignalRef.current = handleSignal;
  });

  // 1. Personal user channel: ALWAYS SUBSCRIBED, NEVER TORN DOWN by conversations array changes
  useEffect(() => {
    if (!client || !currentUserId) return;
    let active = true;

    const userChannel = client.channel(`user-call:${currentUserId}`);
    userChannel.on("broadcast", { event: "signal" }, ({ payload }) => {
      if (active && payload && typeof payload === "object") {
        handleSignalRef.current(payload as CallSignal);
      }
    });
    userChannel.subscribe();

    return () => {
      active = false;
      client.removeChannel(userChannel);
    };
  }, [client, currentUserId]);

  // 2. Active conversation channels fallback (stable key so it doesn't tear down on every message)
  const convIdsKey = useMemo(() => {
    return Array.from(new Set(conversations.map((c) => c.id).filter(Boolean)))
      .slice(0, 5)
      .sort()
      .join(",");
  }, [conversations]);

  useEffect(() => {
    if (!client || !currentUserId || !convIdsKey) return;
    let active = true;
    const convIds = convIdsKey.split(",").filter(Boolean);
    const channels: ReturnType<typeof client.channel>[] = [];

    for (const convId of convIds) {
      const chatChannel = client.channel(`chat-call:${convId}`);
      chatChannel.on("broadcast", { event: "signal" }, ({ payload }) => {
        if (active && payload && typeof payload === "object") {
          handleSignalRef.current(payload as CallSignal);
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
  }, [client, convIdsKey, currentUserId]);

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

    let chatChannel: RealtimeChannel | null = null;
    let userChannel: RealtimeChannel | null = null;

    try {
      const channels = [
        client.channel(`chat-call:${conversationId}`),
        client.channel(`user-call:${from}`),
      ];
      [chatChannel, userChannel] = channels;
      await Promise.allSettled(channels.map(async (channel) => {
        if (await waitForSubscribed(channel)) {
          await channel.send({ type: "broadcast", event: "signal", payload });
        }
      }));
    } catch {
      // Ignore broadcast errors on decline
    } finally {
      await Promise.allSettled(
        [chatChannel, userChannel]
          .filter((channel): channel is RealtimeChannel => channel !== null)
          .map((channel) => client.removeChannel(channel)),
      );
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
