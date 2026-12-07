"use client";

import { useCallback, useMemo } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/chat/shared/chat-icons";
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

      const sendTemporarySignal = async (topic: string) => {
        if (!client) return;
        const temporaryChannel = client.channel(topic);
        try {
          const isSubscribed = temporaryChannel.state === "joined" || await new Promise<boolean>((resolve) => {
            let settled = false;
            const finish = (subscribed: boolean) => {
              if (settled) return;
              settled = true;
              window.clearTimeout(timeoutId);
              resolve(subscribed);
            };
            const timeoutId = window.setTimeout(() => finish(false), 1200);
            temporaryChannel.subscribe((status) => {
              if (status === "SUBSCRIBED") finish(true);
              else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") finish(false);
            });
          });
          if (isSubscribed) {
            await temporaryChannel.send({
              type: "broadcast",
              event: "signal",
              payload: signalPayload,
            });
          }
        } catch {
          // Try the other signaling channel if this one is unavailable.
        } finally {
          await client.removeChannel(temporaryChannel).catch(() => {});
        }
      };

      // Send through the target's personal channel and the conversation fallback.
      await sendTemporarySignal(`user-call:${participant.id}`);
      await sendTemporarySignal(`chat-call:${conversationId}`);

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

    </>
  );
}
