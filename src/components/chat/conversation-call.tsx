"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { createClient } from "@/lib/supabase/client";
import type { UserProfile } from "@/types/chat";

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

type IncomingCallInfo = {
  callId: string;
  from: string;
  name: string;
  media: CallMedia;
};

export function ConversationCall({
  conversationId,
  currentUserId,
  currentUserProfile,
  participant,
}: {
  conversationId: string;
  isGroup: boolean;
  currentUserId: string;
  currentUserProfile?: UserProfile | null;
  participant: UserProfile;
}) {
  const router = useRouter();
  const client = useMemo(() => createClient(), []);
  const channelRef = useRef<ReturnType<NonNullable<typeof client>["channel"]> | null>(null);
  const [incomingCall, setIncomingCall] = useState<IncomingCallInfo | null>(null);
  const [callNotice, setCallNotice] = useState<string | null>(null);

  // Subscribe to call signaling for this conversation (no private: true to avoid 1006 error)
  useEffect(() => {
    if (!client || !conversationId) return;
    let active = true;

    const channel = client.channel(`chat-call:${conversationId}`, {
      config: { broadcast: { ack: true } },
    });
    channelRef.current = channel;

    channel.on("broadcast", { event: "signal" }, ({ payload }) => {
      if (!active || !payload || typeof payload !== "object") return;
      const signal = payload as CallSignal;
      if (signal.from === currentUserId) return;

      if (signal.type === "invite") {
        setIncomingCall({
          callId: signal.callId,
          from: signal.from,
          name: signal.name || participant.display_name,
          media: signal.media || "audio",
        });
      } else if (signal.type === "end" || signal.type === "reject" || signal.type === "busy") {
        setIncomingCall((current) => (current?.callId === signal.callId ? null : current));
      }
    });

    channel.subscribe((status) => {
      if (!active) return;
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        // Silently retry or reconnect in background
      }
    });

    return () => {
      active = false;
      client.removeChannel(channel);
      channelRef.current = null;
    };
  }, [client, conversationId, currentUserId, participant.display_name]);

  // Open separate Messenger-style Call Window / Page (Responsive: full-page on mobile, popup on desktop)
  const openCallWindow = useCallback(
    (callId: string, role: "caller" | "callee", media: CallMedia) => {
      const isMobile =
        typeof window !== "undefined" &&
        (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) ||
          window.innerWidth < 768);

      const url = `/call?conversationId=${encodeURIComponent(conversationId)}&callId=${encodeURIComponent(callId)}&role=${role}&media=${media}&recipientId=${encodeURIComponent(participant.id)}&callerId=${encodeURIComponent(currentUserId)}&callerName=${encodeURIComponent(currentUserProfile?.display_name || "")}&callerAvatar=${encodeURIComponent(currentUserProfile?.avatar_url || "")}&recipientName=${encodeURIComponent(participant.display_name || "")}&recipientAvatar=${encodeURIComponent(participant.avatar_url || "")}`;

      if (isMobile) {
        router.push(url);
      } else {
        const windowFeatures = "width=1280,height=750,menubar=no,toolbar=no,location=no,status=no,resizable=yes";
        const win = window.open(url, `haloo_call_${conversationId}`, windowFeatures);
        if (!win) {
          router.push(url);
        }
      }
    },
    [
      conversationId,
      currentUserId,
      currentUserProfile?.avatar_url,
      currentUserProfile?.display_name,
      participant.avatar_url,
      participant.display_name,
      participant.id,
      router,
    ],
  );

  const startCall = useCallback(
    async (media: CallMedia) => {
      if (!participant.id) return;
      const callId = crypto.randomUUID();

      const signalPayload: CallSignal = {
        type: "invite",
        callId,
        conversationId,
        from: currentUserId,
        to: participant.id,
        media,
        name: currentUserProfile?.display_name || "Bạn",
        avatar: currentUserProfile?.avatar_url || null,
      };

      // 1. Broadcast invite to participant's personal user channel (wait briefly to ensure delivery before navigation)
      try {
        const userChannel = client?.channel(`user-call:${participant.id}`);
        if (userChannel) {
          await new Promise<void>((resolve) => {
            if (userChannel.state === "joined") {
              void userChannel.send({
                type: "broadcast",
                event: "signal",
                payload: signalPayload,
              }).finally(() => resolve());
            } else {
              userChannel.subscribe((status) => {
                if (status === "SUBSCRIBED") {
                  void userChannel.send({
                    type: "broadcast",
                    event: "signal",
                    payload: signalPayload,
                  }).finally(() => resolve());
                } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
                  resolve();
                }
              });
            }
            setTimeout(resolve, 600);
          });
        }
      } catch {
        // Ignore user channel error
      }

      // 2. Also broadcast invite to the conversation channel
      if (channelRef.current) {
        try {
          await channelRef.current.send({
            type: "broadcast",
            event: "signal",
            payload: signalPayload,
          });
        } catch {
          // Ignore conversation channel error
        }
      }

      // 3. Open dedicated call window
      openCallWindow(callId, "caller", media);
    },
    [
      participant.id,
      currentUserId,
      currentUserProfile?.display_name,
      currentUserProfile?.avatar_url,
      conversationId,
      client,
      openCallWindow,
    ],
  );

  const acceptIncomingCall = useCallback(() => {
    if (!incomingCall) return;
    const { callId, media } = incomingCall;
    setIncomingCall(null);
    openCallWindow(callId, "callee", media);
  }, [incomingCall, openCallWindow]);

  const declineIncomingCall = useCallback(async () => {
    if (!incomingCall) return;
    const { callId, from } = incomingCall;
    setIncomingCall(null);

    if (channelRef.current) {
      try {
        await channelRef.current.send({
          type: "broadcast",
          event: "signal",
          payload: {
            type: "reject",
            callId,
            from: currentUserId,
            to: from,
          } satisfies CallSignal,
        });
      } catch {
        // Ignore send errors
      }
    }
  }, [incomingCall, currentUserId]);

  return (
    <>
      {/* Header action buttons */}
      <div className="flex shrink-0 items-center gap-1 sm:gap-2">
        <button
          aria-label="Bắt đầu gọi thoại"
          className="relative grid size-11 shrink-0 place-items-center rounded-full text-[var(--call-phone)] transition-colors hover:bg-[var(--call-phone)]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          data-tooltip="Bắt đầu gọi thoại"
          data-tooltip-pos="bottom"
          onClick={() => void startCall("audio")}
          type="button"
        >
          <Icon className="size-[22px] fill-current" name="phone" />
        </button>
        <button
          aria-label="Bắt đầu gọi video"
          className="relative grid size-11 shrink-0 place-items-center rounded-full text-[var(--call-video)] transition-colors hover:bg-[var(--call-video)]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          data-tooltip="Bắt đầu gọi video"
          data-tooltip-pos="bottom"
          onClick={() => void startCall("video")}
          type="button"
        >
          <Icon className="size-[22px] fill-current" name="video" />
        </button>
      </div>

      {/* Notice alert if any */}
      {callNotice ? (
        <div className="absolute right-4 top-[76px] z-40 flex max-w-[min(26rem,calc(100vw-2rem))] items-start gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-4 py-3 text-sm shadow-lg">
          <p className="text-[var(--text-secondary)]" role="status">
            {callNotice}
          </p>
          <button
            aria-label="Đóng thông báo"
            className="shrink-0 rounded-md p-1 text-[var(--text-secondary)] hover:bg-white/10"
            onClick={() => setCallNotice(null)}
            type="button"
          >
            <Icon className="size-4" name="close" />
          </button>
        </div>
      ) : null}

      {/* Incoming Call Toast / Notification Banner */}
      {incomingCall ? (
        <div
          aria-label="Thông báo cuộc gọi đến"
          className="fixed top-6 right-6 z-[99999] flex items-center gap-4 rounded-2xl border border-white/15 bg-[#1e1e1e]/95 p-4 text-white shadow-2xl backdrop-blur-xl animate-in fade-in slide-in-from-top-4"
          role="alertdialog"
        >
          <ProfileAvatar
            className="size-12 shrink-0 text-base ring-2 ring-[var(--accent)]"
            profile={participant}
          />
          <div className="min-w-0 pr-3">
            <p className="truncate font-semibold text-sm text-white">
              {incomingCall.name || participant.display_name}
            </p>
            <p className="text-xs text-white/70">
              {incomingCall.media === "video" ? "Cuộc gọi video đến…" : "Cuộc gọi thoại đến…"}
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              aria-label="Từ chối cuộc gọi"
              className="grid size-10 place-items-center rounded-full bg-[#ff3b30] text-white shadow-md transition-all hover:bg-[#e0352b] hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              data-tooltip="Từ chối"
              data-tooltip-pos="bottom"
              onClick={() => void declineIncomingCall()}
              type="button"
            >
              <Icon className="size-5 rotate-[135deg]" name="phone" />
            </button>
            <button
              aria-label="Trả lời cuộc gọi"
              className="grid size-10 place-items-center rounded-full bg-[#34c759] text-white shadow-md transition-all hover:bg-[#2fb34f] hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              data-tooltip="Trả lời"
              data-tooltip-pos="bottom"
              onClick={() => void acceptIncomingCall()}
              type="button"
            >
              <Icon className="size-5 fill-current" name="phone" />
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
