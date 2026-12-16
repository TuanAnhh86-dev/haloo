"use client";

import type { useRouter } from "next/navigation";
import { getInAppCallLauncher } from "@/lib/call/call-context";
import { sendOneOffBroadcast } from "@/lib/call/realtime-helpers";
import { isBlockedBetweenUsers } from "@/lib/chat/block-service";
import type { SupabaseBrowserClient } from "@/lib/supabase/client";
import type { UserProfile } from "@/types/chat";

export type CallMedia = "audio" | "video";

type CallRouter = Pick<ReturnType<typeof useRouter>, "push">;

export async function startHalooCall({
  client,
  router,
  conversationId,
  isGroup,
  currentUserId,
  currentUserProfile,
  participant,
  members = [],
  callType,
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
  callType?: CallMedia;
  media?: CallMedia;
}) {
  const resolvedType: CallMedia = callType ?? media ?? "audio";
  const inAppLauncher = getInAppCallLauncher();
  if (inAppLauncher) {
    await inAppLauncher({
      client,
      conversationId,
      isGroup,
      currentUserId,
      currentUserProfile,
      participant,
      members,
      callType: resolvedType,
      media: resolvedType,
    });
    return;
  }

  // Fallback for invocation outside HalooCallProvider (direct /call route navigation)
  if (!client || !conversationId || !currentUserId) return;

  if (!isGroup && participant.id !== currentUserId) {
    try {
      const isBlocked = await isBlockedBetweenUsers(client, currentUserId, participant.id);
      if (isBlocked) return;
    } catch {
      return;
    }
  }

  try {
    const { data: canStartCall, error: canStartError } = await client.rpc(
      "can_start_conversation_call",
      { target_conversation_id: conversationId },
    );
    const isMissingRpc =
      canStartError?.code === "42883" || canStartError?.code === "PGRST202";
    if (!isMissingRpc && (canStartError || canStartCall !== true)) {
      return;
    }
  } catch {
    // Allow fallback on environments where RPC is absent.
  }

  const callId =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `call-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  const recipients = (isGroup ? members : [participant]).filter(
    (member) => member.id !== currentUserId,
  );
  if (recipients.length === 0) return;

  const callerName =
    currentUserProfile?.display_name?.trim() ||
    currentUserProfile?.username?.trim() ||
    "Người dùng Haloo";
  const callerAvatar = currentUserProfile?.avatar_url ?? "";

  await Promise.allSettled(
    recipients.map((recipient) =>
      sendOneOffBroadcast(client, `user-call:${recipient.id}`, "call-signal", {
        type: "invite",
        callId,
        conversationId,
        from: currentUserId,
        to: recipient.id,
        callType: resolvedType,
        media: resolvedType,
        isGroup,
        callerName,
        callerAvatar: callerAvatar || null,
      }),
    ),
  );

  const params = new URLSearchParams({
    conversationId,
    callId,
    role: "caller",
    callType: resolvedType,
    media: resolvedType,
    callerId: currentUserId,
    callerName,
    recipientId: participant.id,
    recipientName: participant.display_name,
    isGroup: isGroup ? "1" : "0",
  });
  if (callerAvatar) params.set("callerAvatar", callerAvatar);
  if (participant.avatar_url) params.set("recipientAvatar", participant.avatar_url);

  router.push(`/call?${params.toString()}`);
}
