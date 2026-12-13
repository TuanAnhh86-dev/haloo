import { isBlockedBetweenUsers } from "@/lib/chat/block-service";
import type { SupabaseBrowserClient } from "@/lib/supabase/client";
import type { UserProfile } from "@/types/chat";

export type CallMedia = "audio" | "video";

type CallInviteSignal = {
  type: "invite";
  callId: string;
  conversationId: string;
  from: string;
  to?: string;
  media: CallMedia;
  name: string;
  avatar: string | null;
};

type CallRouter = {
  push: (href: string) => void;
};

export async function startHalooCall({
  client,
  router,
  conversationId,
  isGroup,
  currentUserId,
  currentUserProfile,
  participant,
  members = [],
  media,
}: {
  client: SupabaseBrowserClient | null;
  router: CallRouter;
  conversationId: string;
  isGroup: boolean;
  currentUserId: string;
  currentUserProfile?: UserProfile | null;
  participant: UserProfile;
  members?: UserProfile[];
  media: CallMedia;
}) {
  if (!conversationId || !currentUserId) return;
  if (!isGroup && !participant.id) return;
  if (client) {
    const { data: canStartCall, error } = await client.rpc("can_start_conversation_call", {
      target_conversation_id: conversationId,
    });
    if (error) {
      if (typeof window !== "undefined") {
        window.alert("Không kiểm tra được quyền nhận cuộc gọi. Hãy áp dụng migration quyền riêng tư mới nhất rồi thử lại.");
      }
      return;
    }
    if (canStartCall !== true) {
      if (typeof window !== "undefined") {
        window.alert(isGroup ? "Có thành viên hiện không nhận cuộc gọi nhóm." : "Người này hiện không nhận cuộc gọi.");
      }
      return;
    }
  }
  if (!isGroup && client && participant.id) {
    const blocked = await isBlockedBetweenUsers(client, currentUserId, participant.id);
    if (blocked) {
      if (typeof window !== "undefined") {
        window.alert("Không thể thực hiện cuộc gọi vì cuộc trò chuyện này đang bị chặn.");
      }
      return;
    }
  }

  const callId = crypto.randomUUID();
  const recipientUserIds = isGroup
    ? Array.from(new Set(members.map((member) => member.id).filter((id) => id && id !== currentUserId)))
    : participant.id
      ? [participant.id]
      : [];

  const sendTemporarySignal = async (topic: string, toUserId?: string) => {
    if (!client) return;
    const temporaryChannel = client.channel(topic);
    const signalPayload: CallInviteSignal = {
      type: "invite",
      callId,
      conversationId,
      from: currentUserId,
      to: toUserId,
      media,
      name: currentUserProfile?.display_name || "Bạn",
      avatar: currentUserProfile?.avatar_url || null,
    };

    try {
      const isSubscribed =
        temporaryChannel.state === "joined" ||
        (await new Promise<boolean>((resolve) => {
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
            else if (
              status === "CHANNEL_ERROR" ||
              status === "TIMED_OUT" ||
              status === "CLOSED"
            ) {
              finish(false);
            }
          });
        }));

      if (isSubscribed) {
        await temporaryChannel.send({
          type: "broadcast",
          event: "signal",
          payload: signalPayload,
        });
      }
    } catch {
      // Ignore single-channel failure and rely on sibling/conversation fallback channels.
    } finally {
      await client.removeChannel(temporaryChannel).catch(() => {});
    }
  };

  await Promise.all([
    ...recipientUserIds.map((targetId) => sendTemporarySignal(`user-call:${targetId}`, targetId)),
    sendTemporarySignal(`chat-call:${conversationId}`, isGroup ? undefined : participant.id),
  ]);

  const isMobile =
    typeof window !== "undefined" &&
    (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) ||
      window.innerWidth < 768);

  const recipientParamId = isGroup ? "" : participant.id;
  const url = `/call?conversationId=${encodeURIComponent(conversationId)}&callId=${encodeURIComponent(callId)}&role=caller&media=${media}&recipientId=${encodeURIComponent(recipientParamId)}&callerId=${encodeURIComponent(currentUserId)}&callerName=${encodeURIComponent(currentUserProfile?.display_name || "")}&callerAvatar=${encodeURIComponent(currentUserProfile?.avatar_url || "")}&recipientName=${encodeURIComponent(participant.display_name || "")}&recipientAvatar=${encodeURIComponent(participant.avatar_url || "")}`;

  if (isMobile) {
    router.push(url);
  } else {
    const windowFeatures =
      "width=1280,height=750,menubar=no,toolbar=no,location=no,status=no,resizable=yes";
    const win = window.open(url, `haloo_call_${conversationId}`, windowFeatures);
    if (!win) {
      router.push(url);
    }
  }
}
