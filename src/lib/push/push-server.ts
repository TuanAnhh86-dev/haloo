import { sendNotification, setVapidDetails } from "web-push";
import type { SupabaseClient } from "@supabase/supabase-js";

export type WebPushPayload =
  | {
      type: "message";
      conversationId: string;
      senderName: string;
      senderAvatar?: string | null;
      body: string;
      isMessageRequest?: boolean;
    }
  | {
      type: "friend-request" | "friend-accepted";
      senderName: string;
      senderAvatar?: string | null;
      body: string;
      senderId?: string;
    }
  | {
      type: "call-invite";
      callId: string;
      conversationId: string;
      callType: "audio" | "video";
      callerName: string;
      callerAvatar?: string | null;
      body?: string;
      acceptLabel?: string;
      declineLabel?: string;
    }
  | {
      type: "call-cancelled";
      callId: string;
      conversationId: string;
      callType: "audio" | "video";
      callerName: string;
      callerAvatar?: string | null;
      body?: string;
    };

let configuredVapidKeySignature = "";

function getVapidConfig() {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() ?? "";
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim() ?? "";
  const subject = process.env.VAPID_SUBJECT?.trim() || "mailto:admin@haloo.app";
  return { publicKey, privateKey, subject };
}

function ensureVapidConfigured(): boolean {
  const { publicKey, privateKey, subject } = getVapidConfig();
  if (!publicKey || !privateKey) return false;
  const signature = `${subject}|${publicKey}|${privateKey}`;
  if (configuredVapidKeySignature !== signature) {
    setVapidDetails(subject, publicKey, privateKey);
    configuredVapidKeySignature = signature;
  }
  return true;
}

type PushTargetRow = {
  recipient_user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  show_message_preview?: boolean | null;
  is_message_request?: boolean | null;
};

export async function dispatchConversationWebPush({
  supabase,
  conversationId,
  isCall,
  targetUserId,
  mentionedUserIds,
  payload,
  urgency = "normal",
  ttl = 86400,
}: {
  supabase: SupabaseClient;
  conversationId: string;
  isCall: boolean;
  targetUserId?: string | null;
  mentionedUserIds?: string[] | null;
  payload: WebPushPayload;
  urgency?: "very-low" | "low" | "normal" | "high";
  ttl?: number;
}): Promise<{ sent: number; failed: number }> {
  if (!ensureVapidConfigured()) {
    return { sent: 0, failed: 0 };
  }

  let { data, error } = await supabase.rpc("get_push_targets_for_conversation", {
    p_conversation_id: conversationId,
    p_is_call: isCall,
    p_target_user_id: targetUserId ?? null,
    p_mentioned_user_ids:
      Array.isArray(mentionedUserIds) && mentionedUserIds.length > 0 ? mentionedUserIds : null,
  });

  if (error && (error.code === "42883" || error.code === "PGRST202")) {
    const legacy = await supabase.rpc("get_push_targets_for_conversation", {
      p_conversation_id: conversationId,
      p_is_call: isCall,
      p_target_user_id: targetUserId ?? null,
    });
    data = legacy.data;
    error = legacy.error;
  }

  if (error || !Array.isArray(data) || data.length === 0) {
    return { sent: 0, failed: 0 };
  }

  const targets = data as PushTargetRow[];
  let sent = 0;
  let failed = 0;

  await Promise.allSettled(
    targets.map(async (target) => {
      let recipientPayload = payload;
      if (!isCall && payload.type === "message") {
        const isReq = Boolean(target.is_message_request);
        const maskedBody = isReq ? "Tin nhắn chờ mới" : "Tin nhắn mới";
        recipientPayload = {
          ...payload,
          ...(isReq ? { isMessageRequest: true } : {}),
          ...(target.show_message_preview === false ? { body: maskedBody } : {}),
        };
      }
      try {
        await sendNotification(
          {
            endpoint: target.endpoint,
            keys: {
              p256dh: target.p256dh,
              auth: target.auth,
            },
          },
          JSON.stringify(recipientPayload),
          {
            TTL: ttl,
            urgency,
          },
        );
        sent += 1;
      } catch (err: unknown) {
        failed += 1;
        const statusCode =
          err && typeof err === "object" && "statusCode" in err
            ? Number((err as { statusCode?: unknown }).statusCode)
            : 0;
        if (statusCode === 404 || statusCode === 410) {
          await supabase.rpc("prune_expired_push_subscription", {
            p_endpoint: target.endpoint,
          });
        }
      }
    }),
  );

  return { sent, failed };
}

export async function dispatchFriendWebPush({
  supabase,
  targetUserId,
  payload,
}: {
  supabase: SupabaseClient;
  targetUserId: string;
  payload: Extract<WebPushPayload, { type: "friend-request" | "friend-accepted" }>;
}): Promise<{ sent: number; failed: number }> {
  if (!ensureVapidConfigured()) {
    return { sent: 0, failed: 0 };
  }

  const { data, error } = await supabase.rpc("get_friend_push_targets", {
    p_target_user_id: targetUserId,
  });

  if (error || !Array.isArray(data) || data.length === 0) {
    return { sent: 0, failed: 0 };
  }

  const targets = data as PushTargetRow[];
  let sent = 0;
  let failed = 0;

  await Promise.allSettled(
    targets.map(async (target) => {
      try {
        await sendNotification(
          {
            endpoint: target.endpoint,
            keys: {
              p256dh: target.p256dh,
              auth: target.auth,
            },
          },
          JSON.stringify(payload),
          {
            TTL: 86400,
            urgency: "normal",
          },
        );
        sent += 1;
      } catch (err: unknown) {
        failed += 1;
        const statusCode =
          err && typeof err === "object" && "statusCode" in err
            ? Number((err as { statusCode?: unknown }).statusCode)
            : 0;
        if (statusCode === 404 || statusCode === 410) {
          await supabase.rpc("prune_expired_push_subscription", {
            p_endpoint: target.endpoint,
          });
        }
      }
    }),
  );

  return { sent, failed };
}
