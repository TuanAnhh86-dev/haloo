"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/chat/shared/chat-icons";
import { ActiveCallOverlay } from "@/components/call/active-call-overlay";
import { IncomingCallOverlay } from "@/components/call/incoming-call-overlay";
import { LocalizedText } from "@/components/common/localized-text";
import { useWebRtcCall } from "@/hooks/call/use-webrtc-call";
import { useAppSettings } from "@/hooks/use-app-settings";
import {
  startIncomingRing,
  stopAllCallRingtones,
  unlockCallAudioPlayback,
} from "@/lib/call/call-audio";
import {
  HalooCallContext,
  registerInAppCallLauncher,
  type ActiveCallBannerState,
  type JoinableGroupCallState,
  type StartInAppCallInput,
  type SyncedCallChatState,
} from "@/lib/call/call-context";
import {
  CALL_RING_TIMEOUT_MS,
  MAX_GROUP_CALL_PARTICIPANTS,
  type ActiveCallSession,
  type CallParticipantInfo,
  type CallSignalPayload,
  type IncomingCallInvite,
} from "@/lib/call/call-types";
import {
  acquireCallSignalChannel,
  clearCallRecoverySnapshot,
  ensureRealtimeAuth,
  getCallTabId,
  isAnotherTabInActiveCall,
  loadCallRecoverySnapshot,
  publishCrossTabCallEvent,
  saveCallRecoverySnapshot,
  sendOneOffBroadcast,
  subscribeCrossTabCallEvents,
} from "@/lib/call/realtime-helpers";
import { prewarmIceServers } from "@/lib/call/ice-config";
import { isBlockedBetweenUsers } from "@/lib/chat/block-service";
import { isConversationMuted } from "@/lib/chat/mute-and-notification";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import {
  registerHalooServiceWorker,
  syncBrowserPushSubscription,
} from "@/lib/push/push-client";
import { createClient, type SupabaseBrowserClient } from "@/lib/supabase/client";
import type { Conversation, UserProfile } from "@/types/chat";

function createCallId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `call-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function toParticipantInfo(profile: {
  id: string;
  display_name?: string | null;
  username?: string | null;
  avatar_url?: string | null;
}): CallParticipantInfo {
  return {
    id: profile.id,
    displayName:
      profile.display_name?.trim() ||
      profile.username?.trim() ||
      translateCurrentUiText("Người dùng Haloo"),
    avatarUrl: profile.avatar_url ?? null,
  };
}

type CallSessionRow = {
  id: string;
  conversation_id: string;
  caller_id: string;
  callee_id: string | null;
  call_type: string;
  status: string;
  offer_sdp: string | null;
  created_at: string;
};

const EMPTY_CONVERSATIONS: Conversation[] = [];

export function HalooCallProvider({
  currentUserId: propUserId,
  currentProfile: propProfile,
  conversations: propConversations,
  children,
}: {
  currentUserId?: string | null;
  currentProfile?: UserProfile | null;
  conversations?: Conversation[];
  children: ReactNode;
}) {
  const appSettings = useAppSettings();
  const supabase = useMemo<SupabaseBrowserClient | null>(() => createClient(), []);

  const [syncedChatState, setSyncedChatState] = useState<SyncedCallChatState | null>(null);
  const [authUserId, setAuthUserId] = useState<string | null>(null);
  const [fetchedProfile, setFetchedProfile] = useState<UserProfile | null>(null);
  const [fetchedConversationIds, setFetchedConversationIds] = useState<string[]>([]);

  const effectiveUserId = propUserId ?? syncedChatState?.currentUserId ?? authUserId;
  const effectiveProfile = propProfile ?? syncedChatState?.currentProfile ?? fetchedProfile;
  const effectiveConversations =
    propConversations ?? syncedChatState?.conversations ?? EMPTY_CONVERSATIONS;
  const activeGroupConversationId = effectiveConversations.find(
    (conversation) =>
      conversation.id === syncedChatState?.activeConversationId &&
      conversation.kind === "group" &&
      !conversation.dissolved_at,
  )?.id ?? null;

  const [activeSession, setActiveSession] = useState<ActiveCallSession | null>(null);
  const [joinableGroupCall, setJoinableGroupCall] = useState<JoinableGroupCallState | null>(null);
  const visibleJoinableGroupCall =
    effectiveUserId &&
    activeGroupConversationId &&
    joinableGroupCall?.conversationId === activeGroupConversationId
      ? joinableGroupCall
      : null;
  const [incomingInvite, setIncomingInvite] = useState<IncomingCallInvite | null>(null);
  const [isMinimized, setIsMinimized] = useState(false);
  const [isMiniWindowDismissed, setIsMiniWindowDismissed] = useState(false);
  const [isIncomingMinimized, setIsIncomingMinimized] = useState(false);
  const [callBannerAlert, setCallBannerAlert] = useState<string | null>(null);

  const activeSessionRef = useRef<ActiveCallSession | null>(null);
  const incomingInviteRef = useRef<IncomingCallInvite | null>(null);
  const conversationsRef = useRef<Conversation[]>(effectiveConversations);
  const effectiveProfileRef = useRef<UserProfile | null>(effectiveProfile);
  const appSettingsRef = useRef(appSettings);
  const restoredUserIdRef = useRef<string | null>(null);
  const connectedAtMsRef = useRef<number | null>(null);

  const dismissedCallIdsRef = useRef<Set<string>>(new Set());
  const pendingAutoAnswerCallIdsRef = useRef<Set<string>>(new Set());
  const autoAnswerInFlightRef = useRef<Set<string>>(new Set());
  const pendingUrlAnswerCallIdRef = useRef<string | null>(null);
  const acceptIncomingCallRef = useRef<((options?: { audioOnly?: boolean }) => void) | null>(null);
  const answerCallByIdRef = useRef<((callId: string, options?: { audioOnly?: boolean }) => Promise<void>) | null>(null);
  const stopIncomingRingRef = useRef<(() => void) | null>(null);
  const incomingTimeoutRef = useRef<number | null>(null);
  const incomingNotifRef = useRef<Notification | null>(null);
  const bannerTimerRef = useRef<number | null>(null);

  useEffect(() => {
    activeSessionRef.current = activeSession;
  }, [activeSession]);

  useEffect(() => {
    incomingInviteRef.current = incomingInvite;
  }, [incomingInvite]);

  useEffect(() => {
    conversationsRef.current = effectiveConversations;
  }, [effectiveConversations]);

  useEffect(() => {
    effectiveProfileRef.current = effectiveProfile;
  }, [effectiveProfile]);

  useEffect(() => {
    appSettingsRef.current = appSettings;
  }, [appSettings]);

  const syncChatCallState = useCallback((next: SyncedCallChatState) => {
    setSyncedChatState(next);
  }, []);

  // Global auth listener when mounted at Root Layout so calls work across every Haloo route
  useEffect(() => {
    if (!supabase) return;
    let active = true;

    void supabase.auth.getUser().then(({ data }) => {
      if (!active) return;
      setAuthUserId(data.user?.id ?? null);
    });

    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setAuthUserId(session?.user?.id ?? null);
    });

    return () => {
      active = false;
      authListener.subscription.unsubscribe();
    };
  }, [supabase]);

  // Register PWA Service Worker on login & silently keep granted push subscription synced
  useEffect(() => {
    if (!effectiveUserId) return;
    let cancelled = false;

    void (async () => {
      await registerHalooServiceWorker();
      if (cancelled) return;
      if (
        typeof Notification !== "undefined" &&
        Notification.permission === "granted" &&
        appSettingsRef.current.browserNotificationsEnabled
      ) {
        await syncBrowserPushSubscription();
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [effectiveUserId]);

  // Lightweight Root fallback for profile & top conversation IDs when outside ChatHome
  useEffect(() => {
    if (!effectiveUserId || !supabase) return;
    if (effectiveConversations.length > 0 && effectiveProfile) return;

    let active = true;
    void (async () => {
      const [profileRes, membershipRes] = await Promise.all([
        !effectiveProfile
          ? supabase
              .from("profiles")
              .select("id, username, display_name, avatar_url")
              .eq("id", effectiveUserId)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        effectiveConversations.length === 0
          ? supabase
              .from("conversation_members")
              .select("conversation_id")
              .eq("user_id", effectiveUserId)
              .limit(12)
          : Promise.resolve({ data: null }),
      ]);

      if (!active) return;
      if (profileRes.data) {
        setFetchedProfile(profileRes.data as UserProfile);
      }
      if (Array.isArray(membershipRes.data)) {
        setFetchedConversationIds(
          membershipRes.data
            .map((row) => row.conversation_id)
            .filter((id): id is string => typeof id === "string" && id.length > 0),
        );
      }
    })();

    return () => {
      active = false;
    };
  }, [effectiveConversations.length, effectiveProfile, effectiveUserId, supabase]);

  const showAlertBanner = useCallback((message: string) => {
    setCallBannerAlert(message);
    if (bannerTimerRef.current !== null) {
      window.clearTimeout(bannerTimerRef.current);
    }
    bannerTimerRef.current = window.setTimeout(() => {
      setCallBannerAlert(null);
    }, 4500);
  }, []);

  const clearIncomingState = useCallback(() => {
    const prevCallId = incomingInviteRef.current?.callId ?? null;
    if (stopIncomingRingRef.current) {
      stopIncomingRingRef.current();
      stopIncomingRingRef.current = null;
    }
    stopAllCallRingtones();
    if (incomingTimeoutRef.current !== null) {
      window.clearTimeout(incomingTimeoutRef.current);
      incomingTimeoutRef.current = null;
    }
    if (incomingNotifRef.current) {
      try {
        incomingNotifRef.current.close();
      } catch {
        // Ignore closed notifications.
      }
      incomingNotifRef.current = null;
    }
    if (prevCallId && typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      void navigator.serviceWorker
        .getRegistration()
        .then((reg) => reg?.getNotifications({ tag: `call-${prevCallId}` }))
        .then((notifications) => {
          notifications?.forEach((n) => n.close());
        })
        .catch(() => {});
    }
    setIsIncomingMinimized(false);
    setIncomingInvite(null);
  }, []);

  useEffect(() => {
    return () => {
      if (bannerTimerRef.current !== null) window.clearTimeout(bannerTimerRef.current);
      clearIncomingState();
    };
  }, [clearIncomingState]);

  const startCall = useCallback(
    async ({
      client: providedClient,
      conversationId,
      isGroup,
      currentUserId: callerUserId,
      currentUserProfile,
      participant,
      members = [],
      callType,
      media,
    }: StartInAppCallInput) => {
      unlockCallAudioPlayback();
      const resolvedCallType = callType ?? media ?? "audio";
      const client = providedClient ?? supabase;
      if (!client) {
        showAlertBanner("Chưa kết nối được dịch vụ cuộc gọi.");
        return;
      }

      if (activeSessionRef.current) {
        if (activeSessionRef.current.conversationId === conversationId) {
          setIsMinimized(false);
        } else {
          showAlertBanner("Bạn đang ở trong một cuộc gọi khác.");
        }
        return;
      }

      if (isAnotherTabInActiveCall(callerUserId)) {
        showAlertBanner("Bạn đang gọi ở một tab Haloo khác.");
        return;
      }

      const conversation = conversationsRef.current.find((c) => c.id === conversationId);
      if (conversation?.dissolved_at) {
        showAlertBanner("Nhóm này đã bị giải tán, không thể bắt đầu cuộc gọi.");
        return;
      }

      if (isGroup) {
        const uniqueMemberIds = new Set(members.map((m) => m.id).concat(callerUserId));
        if (uniqueMemberIds.size > MAX_GROUP_CALL_PARTICIPANTS) {
          showAlertBanner(
            `Cuộc gọi nhóm hiện hỗ trợ tối đa ${MAX_GROUP_CALL_PARTICIPANTS} thành viên để đảm bảo đường truyền ổn định.`,
          );
          return;
        }
      }

      prewarmIceServers(conversationId);
      const [blockState, allowedResult] = await Promise.all([
        !isGroup && participant.id !== callerUserId
          ? isBlockedBetweenUsers(client, callerUserId, participant.id)
              .then((blocked) => (blocked ? ("blocked" as const) : ("none" as const)))
              .catch(() => "error" as const)
          : Promise.resolve("none" as const),
        Promise.resolve(
          client.rpc("can_start_conversation_call", {
            target_conversation_id: conversationId,
          }),
        )
          .then(({ data, error }) => {
            if (!error) return data === true;
            const isMissingRpc = error.code === "42883" || error.code === "PGRST202";
            return isMissingRpc;
          })
          .catch(() => false),
      ]);

      if (blockState === "blocked") {
        showAlertBanner("Không thể gọi vì hai tài khoản đang chặn nhau.");
        return;
      }
      if (blockState === "error") {
        showAlertBanner("Không thể xác minh trạng thái chặn. Hãy thử lại.");
        return;
      }
      if (!allowedResult) {
        showAlertBanner(
          "Người nhận hiện không cho phép nhận cuộc gọi từ bạn hoặc đã bật giới hạn quyền riêng tư.",
        );
        return;
      }

      const participantsMap = new Map<string, CallParticipantInfo>();
      const selfProfile = currentUserProfile ?? effectiveProfileRef.current;
      const selfInfo: CallParticipantInfo = {
        id: callerUserId,
        displayName:
          selfProfile?.display_name?.trim() ||
          selfProfile?.username?.trim() ||
          "Bạn",
        avatarUrl: selfProfile?.avatar_url ?? null,
      };
      participantsMap.set(callerUserId, selfInfo);

      if (isGroup) {
        for (const member of members) {
          if (!participantsMap.has(member.id)) {
            participantsMap.set(member.id, toParticipantInfo(member));
          }
        }
      } else if (participant.id !== callerUserId) {
        participantsMap.set(participant.id, toParticipantInfo(participant));
      }

      const recipientCount = participantsMap.size - 1;
      if (recipientCount <= 0) {
        showAlertBanner("Không tìm thấy người nhận hợp lệ cho cuộc gọi này.");
        return;
      }

      const title = isGroup
        ? conversation?.title?.trim() || participant.display_name || "Cuộc gọi nhóm"
        : participant.display_name || "Người dùng Haloo";

      if (incomingInviteRef.current) {
        clearIncomingState();
      }

      connectedAtMsRef.current = null;
      setIsMinimized(false);
      setIsMiniWindowDismissed(false);
      setActiveSession({
        callId: createCallId(),
        conversationId,
        role: "caller",
        callType: resolvedCallType,
        media: resolvedCallType,
        startedAtMs: Date.now(),
        connectedAtMs: null,
        isGroup,
        title,
        currentUserId: callerUserId,
        currentUserName: selfInfo.displayName,
        currentUserAvatar: selfInfo.avatarUrl,
        participants: Array.from(participantsMap.values()),
        targetUserId: !isGroup ? participant.id : undefined,
      });
    },
    [clearIncomingState, showAlertBanner, supabase],
  );

  useEffect(() => {
    registerInAppCallLauncher(startCall);
    return () => registerInAppCallLauncher(null);
  }, [startCall]);

  // Cross-tab call sync (e.g. dismiss ring if answered on another tab)
  useEffect(() => {
    if (!effectiveUserId) return;
    return subscribeCrossTabCallEvents((event) => {
      if (event.userId !== effectiveUserId) return;
      if (event.type === "call-claimed" || event.type === "call-dismiss-ring") {
        const incoming = incomingInviteRef.current;
        if (incoming && (!event.callId || incoming.callId === event.callId)) {
          dismissedCallIdsRef.current.add(incoming.callId);
          clearIncomingState();
        }
      }
    });
  }, [clearIncomingState, effectiveUserId]);

  const presentIncomingInvite = useCallback(
    (nextInvite: IncomingCallInvite) => {
      if (!effectiveUserId || !supabase) return;
      if (typeof window !== "undefined") {
        if (window.location.pathname.startsWith("/call")) return;
        const urlAnswerCallId = new URLSearchParams(window.location.search).get("answerCall");
        if (urlAnswerCallId) {
          pendingAutoAnswerCallIdsRef.current.add(urlAnswerCallId);
          dismissedCallIdsRef.current.add(urlAnswerCallId);
        }
      }
      if (pendingAutoAnswerCallIdsRef.current.has(nextInvite.callId)) {
        dismissedCallIdsRef.current.add(nextInvite.callId);
        void answerCallByIdRef.current?.(nextInvite.callId);
        return;
      }
      if (dismissedCallIdsRef.current.has(nextInvite.callId)) return;
      if (incomingInviteRef.current?.callId === nextInvite.callId) {
        if (!incomingInviteRef.current.offerSdp && nextInvite.offerSdp) {
          setIncomingInvite((current) =>
            current && current.callId === nextInvite.callId
              ? { ...current, offerSdp: nextInvite.offerSdp }
              : current,
          );
        }
        return;
      }
      if (activeSessionRef.current?.callId === nextInvite.callId) return;

      const busyElsewhere =
        activeSessionRef.current !== null ||
        incomingInviteRef.current !== null ||
        isAnotherTabInActiveCall(effectiveUserId, nextInvite.callId);

      if (busyElsewhere) {
        dismissedCallIdsRef.current.add(nextInvite.callId);
        const busyPayload = {
          type: "busy",
          callId: nextInvite.callId,
          conversationId: nextInvite.conversationId,
          from: effectiveUserId,
          to: nextInvite.fromUserId,
        };
        void sendOneOffBroadcast(
          supabase,
          `chat-call:${nextInvite.conversationId}`,
          "call-signal",
          busyPayload,
        );
        void sendOneOffBroadcast(
          supabase,
          `user-call:${nextInvite.fromUserId}`,
          "call-signal",
          busyPayload,
        );
        return;
      }

      const mutedConversation = conversationsRef.current.find(
        (conversation) => conversation.id === nextInvite.conversationId,
      );
      const isCallMuted = Boolean(mutedConversation && isConversationMuted(
        mutedConversation.mutedUntil,
        mutedConversation.preferences?.muted,
      ));

      clearIncomingState();
      setIsIncomingMinimized(isCallMuted);
      setIncomingInvite(nextInvite);

      // Acknowledge ringing immediately so caller updates from "Đang gọi..." -> "Đang đổ chuông..."
      const ringingPayload = {
        type: "ringing",
        callId: nextInvite.callId,
        conversationId: nextInvite.conversationId,
        from: effectiveUserId,
        to: nextInvite.fromUserId,
      };
      void sendOneOffBroadcast(
        supabase,
        `chat-call:${nextInvite.conversationId}`,
        "call-signal",
        ringingPayload,
      );
      void sendOneOffBroadcast(
        supabase,
        `user-call:${nextInvite.fromUserId}`,
        "call-signal",
        ringingPayload,
      );

      if (!isCallMuted) stopIncomingRingRef.current = startIncomingRing();
      incomingTimeoutRef.current = window.setTimeout(() => {
        dismissedCallIdsRef.current.add(nextInvite.callId);
        if (incomingInviteRef.current?.callId === nextInvite.callId) {
          clearIncomingState();
        }
      }, CALL_RING_TIMEOUT_MS + 3000);

      // Show prominent OS/browser heads-up notification whenever tab is backgrounded/unfocused
      // (both desktop and mobile, using ServiceWorker showNotification with accept/decline actions).
      if (
        typeof document !== "undefined" &&
        !isCallMuted &&
        (document.hidden || !document.hasFocus()) &&
        "Notification" in window &&
        Notification.permission === "granted"
      ) {
        const notifBody = translateCurrentUiText(
          nextInvite.media === "video"
            ? "Cuộc gọi video đến..."
            : "Cuộc gọi thoại đến...",
        );
        const callUrl = `/?answerCall=${encodeURIComponent(nextInvite.callId)}${
          nextInvite.conversationId
            ? `&openConversation=${encodeURIComponent(nextInvite.conversationId)}`
            : ""
        }`;

        void (async () => {
          if ("serviceWorker" in navigator) {
            try {
              const registration = await navigator.serviceWorker.getRegistration();
              if (registration) {
                const swOptions: NotificationOptions & {
                  renotify?: boolean;
                  vibrate?: number[];
                  actions?: Array<{ action: string; title: string }>;
                } = {
                  body: notifBody,
                  icon: nextInvite.callerAvatar || "/logo-transparent.png",
                  badge: "/logo-transparent.png",
                  tag: `call-${nextInvite.callId}`,
                  requireInteraction: true,
                  renotify: true,
                  vibrate: [500, 300, 500, 300, 500, 300, 500],
                  actions: [
                    { action: "accept", title: translateCurrentUiText("Nghe máy") },
                    { action: "decline", title: translateCurrentUiText("Từ chối") },
                  ],
                  data: {
                    type: "call-invite",
                    callId: nextInvite.callId,
                    conversationId: nextInvite.conversationId,
                    callType: nextInvite.callType,
                    url: callUrl,
                  },
                };
                await registration.showNotification(nextInvite.title, swOptions);
                return;
              }
            } catch {
              // Fall back to classic Notification API if SW notification fails.
            }
          }
          try {
            const notif = new Notification(nextInvite.title, {
              body: notifBody,
              icon: nextInvite.callerAvatar || "/logo-transparent.png",
              tag: `call-${nextInvite.callId}`,
              requireInteraction: true,
            });
            notif.onclick = () => {
              window.focus();
              notif.close();
              acceptIncomingCallRef.current?.();
            };
            incomingNotifRef.current = notif;
          } catch {
            // Ignore Notification errors on restricted platforms.
          }
        })();
      }
    },
    [clearIncomingState, effectiveUserId, supabase],
  );

  const hydrateAndPresentCallSession = useCallback(
    async (row: CallSessionRow) => {
      if (!effectiveUserId || !supabase) return;
      if (row.caller_id === effectiveUserId) return;

      if (row.status !== "ringing") {
        dismissedCallIdsRef.current.add(row.id);
        if (incomingInviteRef.current?.callId === row.id) {
          clearIncomingState();
        }
        return;
      }

      const ageMs = Date.now() - Date.parse(row.created_at);
      if (!Number.isFinite(ageMs) || ageMs > CALL_RING_TIMEOUT_MS + 10_000) return;

      if (dismissedCallIdsRef.current.has(row.id)) return;
      if (incomingInviteRef.current?.callId === row.id) return;
      if (activeSessionRef.current?.callId === row.id) return;

      const conv = conversationsRef.current.find((c) => c.id === row.conversation_id);
      let callerProfile: {
        id: string;
        display_name?: string | null;
        username?: string | null;
        avatar_url?: string | null;
      } | null =
        conv?.kind === "group"
          ? conv.members?.find((m) => m.id === row.caller_id) ?? null
          : conv?.participant.id === row.caller_id
            ? conv.participant
            : null;

      if (!callerProfile) {
        const { data: fetchedCaller } = await supabase
          .from("profiles")
          .select("id, display_name, username, avatar_url")
          .eq("id", row.caller_id)
          .maybeSingle();
        if (fetchedCaller) callerProfile = fetchedCaller;
      }

      const resolvedCallerName =
        callerProfile?.display_name?.trim() ||
        callerProfile?.username?.trim() ||
        "Người dùng Haloo";
      const resolvedCallerAvatar = callerProfile?.avatar_url ?? null;
      const isGroup = row.callee_id === null || conv?.kind === "group";
      const title = isGroup ? conv?.title?.trim() || resolvedCallerName : resolvedCallerName;
      const resolvedType = row.call_type === "video" ? "video" : "audio";

      const participantsList: CallParticipantInfo[] = conv
        ? [
            toParticipantInfo({
              id: row.caller_id,
              display_name: resolvedCallerName,
              avatar_url: resolvedCallerAvatar,
            }),
            ...(conv.kind === "group"
              ? (conv.members ?? []).map((m) => toParticipantInfo(m))
              : []),
          ]
        : [
            toParticipantInfo({
              id: row.caller_id,
              display_name: resolvedCallerName,
              avatar_url: resolvedCallerAvatar,
            }),
          ];

      presentIncomingInvite({
        callId: row.id,
        conversationId: row.conversation_id,
        fromUserId: row.caller_id,
        callerName: resolvedCallerName,
        callerAvatar: resolvedCallerAvatar,
        title,
        isGroup,
        callType: resolvedType,
        media: resolvedType,
        participantIds: participantsList.map((p) => p.id),
        participants: participantsList,
        offerSdp: row.offer_sdp ?? undefined,
        receivedAt: Date.now(),
      });
    },
    [clearIncomingState, effectiveUserId, presentIncomingInvite, supabase],
  );

  const handleIncomingSignal = useCallback(
    (payload: unknown) => {
      if (!effectiveUserId || !supabase) return;
      const signal = payload as CallSignalPayload | undefined;
      if (!signal || !signal.callId || !signal.conversationId || !signal.from) return;
      if (signal.from === effectiveUserId) return;
      if (signal.to && signal.to !== effectiveUserId) return;

      if (signal.type === "cancel" || signal.type === "end") {
        dismissedCallIdsRef.current.add(signal.callId);
        if (incomingInviteRef.current?.callId === signal.callId) {
          clearIncomingState();
        }
        return;
      }

      if (signal.type !== "invite") return;

      const conv = conversationsRef.current.find((item) => item.id === signal.conversationId);
      const callerMeta =
        conv?.kind === "group"
          ? conv.members?.find((m) => m.id === signal.from)
          : conv?.participant.id === signal.from
            ? conv.participant
            : undefined;

      const resolvedCallerName =
        signal.callerName?.trim() || callerMeta?.display_name || "Người dùng Haloo";
      const resolvedCallerAvatar = signal.callerAvatar ?? callerMeta?.avatar_url ?? null;
      const isGroup = Boolean(signal.isGroup || conv?.kind === "group");
      const title = isGroup
        ? signal.title?.trim() || conv?.title || resolvedCallerName
        : resolvedCallerName;

      const participantsList: CallParticipantInfo[] = signal.participants?.length
        ? signal.participants
        : conv
          ? [
              toParticipantInfo({
                id: signal.from,
                display_name: resolvedCallerName,
                avatar_url: resolvedCallerAvatar,
              }),
              ...(conv.kind === "group"
                ? (conv.members ?? []).map((m) => toParticipantInfo(m))
                : []),
            ]
          : [
              toParticipantInfo({
                id: signal.from,
                display_name: resolvedCallerName,
                avatar_url: resolvedCallerAvatar,
              }),
            ];

      const resolvedType =
        signal.callType === "video" || signal.media === "video" ? "video" : "audio";

      presentIncomingInvite({
        callId: signal.callId,
        conversationId: signal.conversationId,
        fromUserId: signal.from,
        callerName: resolvedCallerName,
        callerAvatar: resolvedCallerAvatar,
        title,
        isGroup,
        callType: resolvedType,
        media: resolvedType,
        participantIds: signal.participantIds ?? participantsList.map((p) => p.id),
        participants: participantsList,
        offerSdp: signal.offerSdp,
        receivedAt: Date.now(),
      });
    },
    [clearIncomingState, effectiveUserId, presentIncomingInvite, supabase],
  );

  // Check database for any missed ringing call_sessions (on mount, wake-up / tab visibility, reconnect)
  const consumePendingNotificationHandoff = useCallback(async (): Promise<string | null> => {
    if (typeof window === "undefined" || !("caches" in window)) return null;
    try {
      const cache = await window.caches.open("haloo-call-handoff");
      const matched = await cache.match("/__haloo_pending_answer");
      if (!matched) return null;
      await cache.delete("/__haloo_pending_answer");
      const data = (await matched.json()) as { callId?: unknown; at?: unknown } | null;
      const callId = typeof data?.callId === "string" ? data.callId : "";
      const at = typeof data?.at === "number" ? data.at : 0;
      if (!callId || Date.now() - at > 120_000) return null;
      pendingAutoAnswerCallIdsRef.current.add(callId);
      dismissedCallIdsRef.current.add(callId);
      if (effectiveUserId && supabase) {
        void answerCallByIdRef.current?.(callId);
      } else {
        pendingUrlAnswerCallIdRef.current = callId;
      }
      return callId;
    } catch {
      return null;
    }
  }, [effectiveUserId, supabase]);

  const checkPendingRingingSessions = useCallback(async () => {
    if (!effectiveUserId || !supabase) return;
    if (typeof window !== "undefined") {
      if (window.location.pathname.startsWith("/call")) return;
      const urlAnswerCallId = new URLSearchParams(window.location.search).get("answerCall");
      if (urlAnswerCallId) {
        pendingAutoAnswerCallIdsRef.current.add(urlAnswerCallId);
        dismissedCallIdsRef.current.add(urlAnswerCallId);
        return;
      }
      const handoffCallId = await consumePendingNotificationHandoff();
      if (handoffCallId) return;
    }
    if (activeSessionRef.current || incomingInviteRef.current) return;

    const cutoffIso = new Date(Date.now() - (CALL_RING_TIMEOUT_MS + 10_000)).toISOString();
    const { data: rows } = await supabase
      .from("call_sessions")
      .select("id, conversation_id, caller_id, callee_id, call_type, status, offer_sdp, created_at")
      .or(`callee_id.eq.${effectiveUserId},callee_id.is.null`)
      .neq("caller_id", effectiveUserId)
      .eq("status", "ringing")
      .gte("created_at", cutoffIso)
      .order("created_at", { ascending: false })
      .limit(1);

    const latest = rows?.[0] as CallSessionRow | undefined;
    if (latest) {
      await hydrateAndPresentCallSession(latest);
    }
  }, [consumePendingNotificationHandoff, effectiveUserId, hydrateAndPresentCallSession, supabase]);

  useEffect(() => {
    if (!effectiveUserId || !supabase) return;

    void checkPendingRingingSessions();

    const handleVisibilityOrOnline = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void checkPendingRingingSessions();
    };
    window.addEventListener("online", handleVisibilityOrOnline);
    window.addEventListener("focus", handleVisibilityOrOnline);
    document.addEventListener("visibilitychange", handleVisibilityOrOnline);

    let active = true;
    let sessionChannel: ReturnType<SupabaseBrowserClient["channel"]> | null = null;

    void (async () => {
      await ensureRealtimeAuth(supabase);
      if (!active) return;

      // Subscribe to Postgres Changes on call_sessions for Dual-Channel ring & cancellation
      // (RLS restricts delivered rows to caller/callee/group members cleanly, including callee_id IS NULL group calls)
      sessionChannel = supabase
        .channel(`user-call-sessions:${effectiveUserId}`)
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "call_sessions",
          },
          (payload) => {
            void hydrateAndPresentCallSession(payload.new as CallSessionRow);
          },
        )
        .on(
          "postgres_changes",
          {
            event: "UPDATE",
            schema: "public",
            table: "call_sessions",
          },
          (payload) => {
            void hydrateAndPresentCallSession(payload.new as CallSessionRow);
          },
        )
        .subscribe();
    })();

    return () => {
      active = false;
      window.removeEventListener("online", handleVisibilityOrOnline);
      window.removeEventListener("focus", handleVisibilityOrOnline);
      document.removeEventListener("visibilitychange", handleVisibilityOrOnline);
      if (sessionChannel) {
        void supabase.removeChannel(sessionChannel).catch(() => {});
      }
    };
  }, [checkPendingRingingSessions, effectiveUserId, hydrateAndPresentCallSession, supabase]);

  // Unified per-user signaling inbox with explicit Realtime auth sync and error retry
  useEffect(() => {
    if (!effectiveUserId || !supabase) return;

    let active = true;
    let retryTimer: number | null = null;
    let currentChannel: ReturnType<SupabaseBrowserClient["channel"]> | null = null;

    const connectUserInbox = async () => {
      if (!active) return;
      await ensureRealtimeAuth(supabase);
      if (!active) return;

      const userChannel = supabase.channel(`user-call:${effectiveUserId}`, {
        config: {
          broadcast: { self: false },
          private: true,
        },
      });
      currentChannel = userChannel;

      userChannel.on("broadcast", { event: "call-signal" }, ({ payload }) => {
        if (!active) return;
        handleIncomingSignal(payload);
      });

      userChannel.subscribe((status) => {
        if (!active) return;
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          if (retryTimer !== null) window.clearTimeout(retryTimer);
          retryTimer = window.setTimeout(() => {
            if (!active) return;
            const channelToRemove = currentChannel;
            currentChannel = null;
            void (async () => {
              if (channelToRemove) {
                await supabase.removeChannel(channelToRemove).catch(() => {});
              }
              if (!active) return;
              void connectUserInbox();
            })();
          }, 2500);
        }
      });
    };

    void connectUserInbox();

    return () => {
      active = false;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      if (currentChannel) {
        void supabase.removeChannel(currentChannel).catch(() => {});
      }
    };
  }, [effectiveUserId, handleIncomingSignal, supabase]);

  // Also listen on top active conversation WebSocket channels (`chat-call:<id>`)
  const backgroundCallConversationKey = useMemo(() => {
    if (effectiveConversations.length > 0) {
      return effectiveConversations
        .filter((conversation) => !conversation.dissolved_at)
        .slice(0, 12)
        .map((conversation) => conversation.id)
        .sort()
        .join(",");
    }
    return fetchedConversationIds.slice(0, 12).sort().join(",");
  }, [effectiveConversations, fetchedConversationIds]);

  useEffect(() => {
    if (!effectiveUserId || !supabase || !backgroundCallConversationKey) return;
    const conversationIds = backgroundCallConversationKey.split(",").filter(Boolean);
    const handles = conversationIds.map((conversationId) =>
      acquireCallSignalChannel(
        supabase,
        `chat-call:${conversationId}`,
        "call-signal",
        handleIncomingSignal,
      ),
    );
    return () => {
      for (const handle of handles) {
        handle.release();
      }
    };
  }, [backgroundCallConversationKey, effectiveUserId, handleIncomingSignal, supabase]);

  const declineIncomingCall = useCallback(async () => {
    const invite = incomingInviteRef.current;
    if (!invite || !effectiveUserId) return;

    dismissedCallIdsRef.current.add(invite.callId);
    clearCallRecoverySnapshot(effectiveUserId, invite.callId);
    clearIncomingState();
    publishCrossTabCallEvent({
      type: "call-dismiss-ring",
      userId: effectiveUserId,
      callId: invite.callId,
      tabId: getCallTabId(),
    });

    if (!supabase) return;
    const rejectPayload = {
      type: "reject",
      callId: invite.callId,
      conversationId: invite.conversationId,
      from: effectiveUserId,
      to: invite.fromUserId,
    };

    const declineTasks: Promise<unknown>[] = [
      sendOneOffBroadcast(supabase, `chat-call:${invite.conversationId}`, "call-signal", rejectPayload),
      sendOneOffBroadcast(supabase, `user-call:${invite.fromUserId}`, "call-signal", rejectPayload),
    ];
    // A group member declining should not mark the shared call session declined for everyone.
    if (!invite.isGroup) {
      declineTasks.push(fetch("/api/calls/respond", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ callId: invite.callId, action: "decline" }),
      }));
    }
    await Promise.allSettled(declineTasks);
  }, [clearIncomingState, effectiveUserId, supabase]);

  const acceptIncomingCall = useCallback(
    (options?: { audioOnly?: boolean }) => {
      unlockCallAudioPlayback();
      const invite = incomingInviteRef.current;
      if (!invite || !effectiveUserId) return;

      dismissedCallIdsRef.current.add(invite.callId);
      clearIncomingState();
      publishCrossTabCallEvent({
        type: "call-dismiss-ring",
        userId: effectiveUserId,
        callId: invite.callId,
        tabId: getCallTabId(),
      });

      const selfProfile = effectiveProfileRef.current;
      const selfName =
        selfProfile?.display_name?.trim() || selfProfile?.username?.trim() || "Bạn";
      const selfAvatar = selfProfile?.avatar_url ?? null;

      const participantMap = new Map<string, CallParticipantInfo>();
      participantMap.set(effectiveUserId, {
        id: effectiveUserId,
        displayName: selfName,
        avatarUrl: selfAvatar,
      });
      for (const p of invite.participants) {
        if (!participantMap.has(p.id)) participantMap.set(p.id, p);
      }
      if (!participantMap.has(invite.fromUserId)) {
        participantMap.set(invite.fromUserId, {
          id: invite.fromUserId,
          displayName: invite.callerName,
          avatarUrl: invite.callerAvatar,
        });
      }

      connectedAtMsRef.current = null;
      setIsMinimized(false);
      setIsMiniWindowDismissed(false);
      setActiveSession({
        callId: invite.callId,
        conversationId: invite.conversationId,
        role: "callee",
        callType: invite.callType,
        media: invite.media,
        initialCameraOff: Boolean(options?.audioOnly),
        offerSdp: invite.offerSdp,
        callAcceptedImmediately: true,
        startedAtMs: invite.receivedAt,
        connectedAtMs: null,
        isGroup: invite.isGroup,
        title: invite.title,
        currentUserId: effectiveUserId,
        currentUserName: selfName,
        currentUserAvatar: selfAvatar,
        participants: Array.from(participantMap.values()),
        targetUserId: !invite.isGroup ? invite.fromUserId : undefined,
      });
    },
    [clearIncomingState, effectiveUserId],
  );

  const answerCallById = useCallback(
    async (callId: string, options?: { audioOnly?: boolean }) => {
      if (!callId || !effectiveUserId || !supabase) return;
      unlockCallAudioPlayback();
      pendingAutoAnswerCallIdsRef.current.add(callId);

      if (incomingInviteRef.current?.callId === callId) {
        dismissedCallIdsRef.current.add(callId);
        acceptIncomingCall({ audioOnly: options?.audioOnly });
        return;
      }

      if (activeSessionRef.current?.callId === callId) {
        setIsMinimized(false);
        return;
      }

      if (autoAnswerInFlightRef.current.has(callId)) return;
      autoAnswerInFlightRef.current.add(callId);

      try {
        let { data: sessionRow, error: sessionErr } = await supabase
          .from("call_sessions")
          .select("id, conversation_id, caller_id, callee_id, call_type, status, offer_sdp, created_at")
          .eq("id", callId)
          .maybeSingle();

        if (sessionErr) {
          await new Promise((resolve) => window.setTimeout(resolve, 450));
          const retryRes = await supabase
            .from("call_sessions")
            .select("id, conversation_id, caller_id, callee_id, call_type, status, offer_sdp, created_at")
            .eq("id", callId)
            .maybeSingle();
          sessionRow = retryRes.data;
          sessionErr = retryRes.error;
        }

        if (!sessionRow) return;
        dismissedCallIdsRef.current.add(callId);
        const row = sessionRow as CallSessionRow;
        if (row.status !== "ringing" && row.status !== "accepted") {
          showAlertBanner("Cuộc gọi đã kết thúc.");
          return;
        }

        const conv = conversationsRef.current.find((c) => c.id === row.conversation_id);
        let callerName =
          conv?.kind !== "group" && conv?.participant.id === row.caller_id
            ? conv.participant.display_name
            : "";
        let callerAvatar =
          conv?.kind !== "group" && conv?.participant.id === row.caller_id
            ? conv.participant.avatar_url
            : null;

        if (!callerName) {
          const { data: callerProfile } = await supabase
            .from("profiles")
            .select("id, display_name, username, avatar_url")
            .eq("id", row.caller_id)
            .maybeSingle();

          callerName =
            callerProfile?.display_name?.trim() || callerProfile?.username?.trim() || "Người dùng Haloo";
          callerAvatar = callerProfile?.avatar_url ?? null;
        }

        const selfProfile = effectiveProfileRef.current;
        const selfName = selfProfile?.display_name?.trim() || selfProfile?.username?.trim() || "Bạn";
        const selfAvatar = selfProfile?.avatar_url ?? null;
        const callType = row.call_type === "video" ? "video" : "audio";
        const isGroup = row.callee_id === null || conv?.kind === "group";
        const title = isGroup ? conv?.title?.trim() || callerName : callerName;

        const participantMap = new Map<string, CallParticipantInfo>();
        participantMap.set(effectiveUserId, {
          id: effectiveUserId,
          displayName: selfName,
          avatarUrl: selfAvatar,
        });
        if (conv?.kind === "group" && conv.members) {
          for (const member of conv.members) {
            if (!participantMap.has(member.id)) {
              participantMap.set(member.id, toParticipantInfo(member));
            }
          }
        }
        if (!participantMap.has(row.caller_id)) {
          participantMap.set(row.caller_id, {
            id: row.caller_id,
            displayName: callerName,
            avatarUrl: callerAvatar,
          });
        }

        clearIncomingState();
        connectedAtMsRef.current = null;
        setIsMinimized(false);
        setIsMiniWindowDismissed(false);
        setActiveSession({
          callId: row.id,
          conversationId: row.conversation_id,
          role: "callee",
          callType,
          media: callType,
          initialCameraOff: Boolean(options?.audioOnly),
          offerSdp: row.offer_sdp ?? undefined,
          callAcceptedImmediately: true,
          startedAtMs: Date.parse(row.created_at) || Date.now(),
          connectedAtMs: null,
          isGroup,
          title,
          currentUserId: effectiveUserId,
          currentUserName: selfName,
          currentUserAvatar: selfAvatar,
          participants: Array.from(participantMap.values()),
          targetUserId: !isGroup ? row.caller_id : undefined,
        });
      } finally {
        autoAnswerInFlightRef.current.delete(callId);
      }
    },
    [acceptIncomingCall, clearIncomingState, effectiveUserId, showAlertBanner, supabase],
  );

  const joinGroupCall = useCallback(
    async (callId: string) => {
      const activeCall = activeSessionRef.current;
      if (activeCall) {
        if (activeCall.callId === callId) {
          setIsMinimized(false);
          return;
        }
        showAlertBanner("Bạn đang ở trong một cuộc gọi khác.");
        return;
      }
      if (incomingInviteRef.current?.callId === callId) {
        acceptIncomingCall();
        return;
      }
      if (incomingInviteRef.current) {
        showAlertBanner("Hãy xử lý cuộc gọi đến trước khi tham gia cuộc gọi nhóm.");
        return;
      }
      try {
        await answerCallById(callId);
      } catch {
        showAlertBanner("Không thể tham gia cuộc gọi nhóm. Hãy thử lại.");
      }
    },
    [acceptIncomingCall, answerCallById, showAlertBanner],
  );

  useEffect(() => {
    acceptIncomingCallRef.current = acceptIncomingCall;
    answerCallByIdRef.current = answerCallById;
  }, [acceptIncomingCall, answerCallById]);

  // Capture `?answerCall=<callId>` launched from a mobile notification click without clearing before auth settles
  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    const requestedCallId = url.searchParams.get("answerCall");
    if (!requestedCallId) return;

    pendingAutoAnswerCallIdsRef.current.add(requestedCallId);
    dismissedCallIdsRef.current.add(requestedCallId);
    pendingUrlAnswerCallIdRef.current = requestedCallId;
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || !effectiveUserId || !supabase) return;
    const url = new URL(window.location.href);
    const urlCallId = url.searchParams.get("answerCall");
    const pendingCallId = urlCallId ?? pendingUrlAnswerCallIdRef.current;
    if (pendingCallId) {
      pendingUrlAnswerCallIdRef.current = null;
      pendingAutoAnswerCallIdsRef.current.add(pendingCallId);
      dismissedCallIdsRef.current.add(pendingCallId);
      if (urlCallId) {
        url.searchParams.delete("answerCall");
        window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
      }
      void answerCallById(pendingCallId);
      return;
    }
    void consumePendingNotificationHandoff();
  }, [answerCallById, consumePendingNotificationHandoff, effectiveUserId, supabase]);

  // Listen to notification click actions via Service Worker `postMessage` & BroadcastChannel
  useEffect(() => {
    if (!effectiveUserId || !supabase || typeof window === "undefined") {
      return;
    }

    const handleActionPayload = (raw: unknown) => {
      if (!raw || typeof raw !== "object") return;
      const payload = raw as { type?: string; callId?: string; audioOnly?: boolean };
      if (!payload.callId) return;

      if (payload.type === "haloo:decline-call") {
        dismissedCallIdsRef.current.add(payload.callId);
        if (incomingInviteRef.current?.callId === payload.callId) {
          clearIncomingState();
        }
        return;
      }

      if (payload.type === "haloo:answer-call") {
        void answerCallById(payload.callId, { audioOnly: payload.audioOnly });
      }
    };

    const onSwMessage = (event: MessageEvent) => {
      handleActionPayload(event.data);
    };

    const sw = "serviceWorker" in navigator ? navigator.serviceWorker : null;
    sw?.addEventListener("message", onSwMessage);

    let swActionChannel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== "undefined") {
      try {
        swActionChannel = new BroadcastChannel("haloo:sw-call-action");
        swActionChannel.onmessage = (event: MessageEvent) => {
          handleActionPayload(event.data);
        };
      } catch {
        swActionChannel = null;
      }
    }

    return () => {
      sw?.removeEventListener("message", onSwMessage);
      swActionChannel?.close();
    };
  }, [answerCallById, clearIncomingState, effectiveUserId, supabase]);

  const handleCallFinished = useCallback(
    ({ callId, statusMessage }: { callId: string; statusMessage?: string }) => {
      if (effectiveUserId) {
        clearCallRecoverySnapshot(effectiveUserId, callId);
      }
      connectedAtMsRef.current = null;
      setActiveSession(null);
      setIsMinimized(false);
      setIsMiniWindowDismissed(false);
      if (statusMessage) {
        showAlertBanner(statusMessage);
      }
    },
    [effectiveUserId, showAlertBanner],
  );

  const webrtc = useWebRtcCall({
    session: activeSession,
    supabase,
    onFinished: handleCallFinished,
  });

  useEffect(() => {
    if (!effectiveUserId || !supabase || !activeGroupConversationId) return;

    let active = true;
    const refreshJoinableGroupCall = async () => {
      const { data, error } = await supabase
        .from("call_sessions")
        .select("id, conversation_id, call_type")
        .eq("conversation_id", activeGroupConversationId)
        .is("callee_id", null)
        .eq("status", "accepted")
        .order("created_at", { ascending: false })
        .limit(1);
      if (!active || error) return;

      const row = data?.[0];
      const nextCall = row
        ? {
            callId: row.id,
            conversationId: row.conversation_id,
            callType: row.call_type === "video" ? ("video" as const) : ("audio" as const),
          }
        : null;
      setJoinableGroupCall((current) =>
        current?.callId === nextCall?.callId && current?.callType === nextCall?.callType
          ? current
          : nextCall,
      );
    };

    const lobbyChannel = supabase
      .channel(`group-call-lobby:${activeGroupConversationId}:${effectiveUserId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "call_sessions",
          filter: `conversation_id=eq.${activeGroupConversationId}`,
        },
        () => void refreshJoinableGroupCall(),
      )
      .subscribe();
    const refreshTimer = window.setInterval(() => void refreshJoinableGroupCall(), 15_000);
    void refreshJoinableGroupCall();

    return () => {
      active = false;
      window.clearInterval(refreshTimer);
      void supabase.removeChannel(lobbyChannel);
    };
  }, [activeGroupConversationId, effectiveUserId, supabase]);

  // Restore ongoing / ringing call after a page reload instead of turning it into a missed call
  useEffect(() => {
    if (!effectiveUserId || !supabase) return;
    if (typeof window !== "undefined" && window.location.pathname.startsWith("/call")) {
      restoredUserIdRef.current = effectiveUserId;
      return;
    }
    if (restoredUserIdRef.current === effectiveUserId) return;
    restoredUserIdRef.current = effectiveUserId;

    const snapshot = loadCallRecoverySnapshot(effectiveUserId);
    if (!snapshot) return;
    if (
      pendingAutoAnswerCallIdsRef.current.has(snapshot.callId) ||
      (typeof window !== "undefined" &&
        new URLSearchParams(window.location.search).get("answerCall") === snapshot.callId)
    ) {
      return;
    }

    let active = true;
    void (async () => {
      const { data: row } = await supabase
        .from("call_sessions")
        .select("id, conversation_id, caller_id, callee_id, call_type, status, offer_sdp, created_at")
        .eq("id", snapshot.callId)
        .maybeSingle();

      if (!active) return;
      if (!row || (row.status !== "ringing" && row.status !== "accepted")) {
        clearCallRecoverySnapshot(effectiveUserId, snapshot.callId);
        return;
      }

      if (snapshot.kind === "active" && snapshot.session && !activeSessionRef.current) {
        if (incomingInviteRef.current?.callId === snapshot.callId) {
          clearIncomingState();
        }
        dismissedCallIdsRef.current.add(snapshot.callId);
        connectedAtMsRef.current = snapshot.connectedAtMs;
        // Recover call silently in minimized bar + PiP mode so user sees "Nhấn để quay lại cuộc gọi"
        setIsMinimized(true);
        setActiveSession({
          ...snapshot.session,
          offerSdp: (row.offer_sdp as string | null) ?? snapshot.session.offerSdp,
          connectedAtMs: snapshot.connectedAtMs,
          callAcceptedImmediately: true,
          isReloadRecovery: true,
        });
      } else if (
        snapshot.kind === "incoming" &&
        snapshot.invite &&
        row.status === "ringing" &&
        !activeSessionRef.current &&
        !incomingInviteRef.current &&
        !pendingAutoAnswerCallIdsRef.current.has(snapshot.callId)
      ) {
        presentIncomingInvite({
          ...snapshot.invite,
          offerSdp: (row.offer_sdp as string | null) ?? snapshot.invite.offerSdp,
        });
        if (snapshot.isMinimized) {
          setIsIncomingMinimized(true);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [clearIncomingState, effectiveUserId, presentIncomingInvite, supabase]);

  // Persist active/incoming call state into sessionStorage so reloads preserve the call cleanly
  useEffect(() => {
    if (!effectiveUserId || restoredUserIdRef.current !== effectiveUserId) return;
    if (typeof window !== "undefined" && window.location.pathname.startsWith("/call")) return;

    if (activeSession) {
      if (webrtc.status === "connected" && connectedAtMsRef.current === null) {
        connectedAtMsRef.current =
          activeSession.connectedAtMs ??
          Date.now() - Math.max(0, webrtc.elapsedSeconds) * 1000;
      }
      saveCallRecoverySnapshot({
        userId: effectiveUserId,
        callId: activeSession.callId,
        kind: "active",
        session: {
          ...activeSession,
          connectedAtMs: connectedAtMsRef.current ?? activeSession.connectedAtMs ?? null,
        },
        isMinimized,
        hasConnected: Boolean(connectedAtMsRef.current || webrtc.status === "connected"),
        connectedAtMs: connectedAtMsRef.current ?? activeSession.connectedAtMs ?? null,
        savedAtMs: Date.now(),
      });
    } else if (incomingInvite) {
      saveCallRecoverySnapshot({
        userId: effectiveUserId,
        callId: incomingInvite.callId,
        kind: "incoming",
        invite: incomingInvite,
        isMinimized: isIncomingMinimized,
        hasConnected: false,
        connectedAtMs: null,
        savedAtMs: Date.now(),
      });
    }
  }, [
    activeSession,
    effectiveUserId,
    incomingInvite,
    isIncomingMinimized,
    isMinimized,
    webrtc.elapsedSeconds,
    webrtc.status,
  ]);

  const returnToCall = useCallback(() => {
    if (incomingInviteRef.current) {
      setIsIncomingMinimized(false);
    }
    if (activeSessionRef.current) {
      setIsMiniWindowDismissed(false);
      setIsMinimized(false);
    }
  }, []);

  const endOrDeclineCurrentCall = useCallback(() => {
    if (incomingInviteRef.current) {
      void declineIncomingCall();
      return;
    }
    if (activeSessionRef.current) {
      webrtc.endCall();
    }
  }, [declineIncomingCall, webrtc]);

  const activeCallBanner = useMemo<ActiveCallBannerState | null>(() => {
    if (activeSession && isMinimized) {
      return {
        callId: activeSession.callId,
        conversationId: activeSession.conversationId,
        title: activeSession.title,
        role: activeSession.role,
        callType: webrtc.effectiveCallType,
        status: webrtc.status,
        elapsedSeconds: webrtc.elapsedSeconds,
        isIncomingPending: false,
        isMinimized: true,
      };
    }
    if (incomingInvite && isIncomingMinimized) {
      return {
        callId: incomingInvite.callId,
        conversationId: incomingInvite.conversationId,
        title: incomingInvite.title,
        role: "callee",
        callType: incomingInvite.callType,
        status: "ringing",
        elapsedSeconds: 0,
        isIncomingPending: true,
        isMinimized: true,
      };
    }
    return null;
  }, [
    activeSession,
    incomingInvite,
    isIncomingMinimized,
    isMinimized,
    webrtc.effectiveCallType,
    webrtc.elapsedSeconds,
    webrtc.status,
  ]);

  const contextValue = useMemo(
    () => ({
      startCall,
      isInCall: Boolean(activeSession),
      activeCallConversationId: activeSession?.conversationId ?? null,
      activeCallBanner,
      joinableGroupCall: visibleJoinableGroupCall,
      returnToCall,
      joinGroupCall,
      endOrDeclineCurrentCall,
      syncChatCallState,
    }),
    [
      activeCallBanner,
      activeSession,
      endOrDeclineCurrentCall,
      joinGroupCall,
      visibleJoinableGroupCall,
      returnToCall,
      startCall,
      syncChatCallState,
    ],
  );

  return (
    <HalooCallContext.Provider value={contextValue}>
      {children}

      {/* Non-blocking preflight / post-call banner alert */}
      {callBannerAlert ? (
        <div
          aria-live="polite"
          className="fixed left-1/2 top-4 z-[9998] flex max-w-[min(26rem,calc(100vw-2rem))] -translate-x-1/2 items-center gap-2.5 rounded-2xl border border-[var(--call-stage-border)] bg-[var(--call-stage-surface)] px-4 py-2.5 text-sm text-[var(--call-stage-text)] shadow-2xl backdrop-blur-md"
          role="alert"
        >
          <Icon className="size-4 shrink-0 text-[var(--status-error)]" name="alert" />
          <p className="min-w-0 flex-1 text-[13px] leading-snug">
            <LocalizedText text={callBannerAlert} />
          </p>
          <button
            aria-label={translateCurrentUiText("Đóng thông báo")}
            className="grid size-7 shrink-0 place-items-center rounded-full text-[var(--call-stage-muted)] hover:bg-[var(--call-stage-control)] hover:text-[var(--call-stage-text)]"
            onClick={() => setCallBannerAlert(null)}
            type="button"
          >
            <Icon className="size-3.5" name="close" />
          </button>
        </div>
      ) : null}

      {/* Fullscreen Google Meet / Phone-style Incoming Call Overlay */}
      {incomingInvite && !isIncomingMinimized ? (
        <IncomingCallOverlay
          callType={incomingInvite.callType}
          callerAvatar={incomingInvite.callerAvatar}
          callerId={incomingInvite.fromUserId}
          callerName={incomingInvite.callerName}
          onAccept={() => acceptIncomingCall()}
          onAcceptAudioOnly={
            incomingInvite.callType === "video"
              ? () => acceptIncomingCall({ audioOnly: true })
              : undefined
          }
          onDecline={() => void declineIncomingCall()}
          onMinimize={() => setIsIncomingMinimized(true)}
          title={incomingInvite.title}
        />
      ) : null}

      {/* Active Call Modal / Minimized In-App PiP */}
      {activeSession ? (
        <ActiveCallOverlay
          audioInputDevices={webrtc.audioInputDevices}
          audioLevels={webrtc.audioLevels}
          audioOutputDevices={webrtc.audioOutputDevices}
          canShareScreen={webrtc.canShareScreen}
          canSwitchCamera={webrtc.canSwitchCamera}
          effectiveCallType={webrtc.effectiveCallType}
          elapsedSeconds={webrtc.elapsedSeconds}
          facingMode={webrtc.facingMode}
          isBackgroundBlurEnabled={webrtc.isBackgroundBlurEnabled}
          isBackgroundBlurSupported={webrtc.isBackgroundBlurSupported}
          isCameraOff={webrtc.isCameraOff}
          isMicMuted={webrtc.isMicMuted}
          isMiniDismissed={isMiniWindowDismissed}
          isMinimized={isMinimized}
          isScreenSharing={webrtc.isScreenSharing}
          isSinkIdSupported={webrtc.isSinkIdSupported}
          localStream={webrtc.localStream}
          networkMetrics={webrtc.networkMetrics}
          networkQuality={webrtc.networkQuality}
          onDismissMinimized={() => setIsMiniWindowDismissed(true)}
          onEndCall={webrtc.endCall}
          onSelectCamera={webrtc.selectCamera}
          onSelectMicrophone={webrtc.selectMicrophone}
          onSelectSpeaker={webrtc.selectSpeaker}
          onSwitchCamera={webrtc.switchCamera}
          onToggleBackgroundBlur={webrtc.toggleBackgroundBlur}
          onToggleCamera={webrtc.toggleCamera}
          onToggleMic={webrtc.toggleMic}
          onToggleMinimize={() => {
            setIsMiniWindowDismissed(false);
            setIsMinimized((prev) => !prev);
          }}
          onToggleScreenShare={webrtc.toggleScreenShare}
          onUpgradeToVideoCall={webrtc.upgradeToVideoCall}
          remotePeers={webrtc.remotePeers}
          screenStream={webrtc.screenStream}
          selectedCameraId={webrtc.selectedCameraId}
          selectedMicId={webrtc.selectedMicId}
          selectedSpeakerId={webrtc.selectedSpeakerId}
          session={activeSession}
          status={webrtc.status}
          statusNotice={webrtc.statusNotice}
          toasts={webrtc.toasts}
          videoInputDevices={webrtc.videoInputDevices}
        />
      ) : null}
    </HalooCallContext.Provider>
  );
}
