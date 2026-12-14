"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { ActiveCallOverlay } from "@/components/call/active-call-overlay";
import { LocalizedText } from "@/components/common/localized-text";
import { useWebRtcCall } from "@/hooks/call/use-webrtc-call";
import { useAppSettings } from "@/hooks/use-app-settings";
import { startIncomingRing, stopAllCallRingtones } from "@/lib/call/call-audio";
import {
  HalooCallContext,
  registerInAppCallLauncher,
  type StartInAppCallInput,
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
  ensureRealtimeAuth,
  getCallTabId,
  isAnotherTabInActiveCall,
  publishCrossTabCallEvent,
  sendOneOffBroadcast,
  subscribeCrossTabCallEvents,
} from "@/lib/call/realtime-helpers";
import { isBlockedBetweenUsers } from "@/lib/chat/block-service";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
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

export function HalooCallProvider({
  currentUserId,
  currentProfile,
  conversations,
  children,
}: {
  currentUserId: string | null;
  currentProfile: UserProfile | null;
  conversations: Conversation[];
  children: ReactNode;
}) {
  const appSettings = useAppSettings();
  const supabase = useMemo<SupabaseBrowserClient | null>(() => createClient(), []);

  const [activeSession, setActiveSession] = useState<ActiveCallSession | null>(null);
  const [incomingInvite, setIncomingInvite] = useState<IncomingCallInvite | null>(null);
  const [isMinimized, setIsMinimized] = useState(false);
  const [callBannerAlert, setCallBannerAlert] = useState<string | null>(null);

  const activeSessionRef = useRef<ActiveCallSession | null>(null);
  const incomingInviteRef = useRef<IncomingCallInvite | null>(null);
  const conversationsRef = useRef<Conversation[]>(conversations);
  const appSettingsRef = useRef(appSettings);

  const dismissedCallIdsRef = useRef<Set<string>>(new Set());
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
    conversationsRef.current = conversations;
  }, [conversations]);

  useEffect(() => {
    appSettingsRef.current = appSettings;
  }, [appSettings]);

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
      media,
    }: StartInAppCallInput) => {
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

      if (!isGroup && participant.id !== callerUserId) {
        const blocked = await isBlockedBetweenUsers(client, callerUserId, participant.id);
        if (blocked) {
          showAlertBanner("Không thể gọi vì hai tài khoản đang chặn nhau.");
          return;
        }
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

      try {
        const { data: allowed, error } = await client.rpc("can_start_conversation_call", {
          target_conversation_id: conversationId,
        });
        if (!error && allowed === false) {
          showAlertBanner(
            "Người nhận hiện không cho phép nhận cuộc gọi từ bạn hoặc đã bật giới hạn quyền riêng tư.",
          );
          return;
        }
      } catch {
        // Backward compatible if RPC hasn't rolled out yet.
      }

      const participantsMap = new Map<string, CallParticipantInfo>();
      const selfProfile = currentUserProfile ?? currentProfile;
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

      setIsMinimized(false);
      setActiveSession({
        callId: createCallId(),
        conversationId,
        role: "caller",
        media,
        isGroup,
        title,
        currentUserId: callerUserId,
        currentUserName: selfInfo.displayName,
        currentUserAvatar: selfInfo.avatarUrl,
        participants: Array.from(participantsMap.values()),
        targetUserId: !isGroup ? participant.id : undefined,
      });
    },
    [clearIncomingState, currentProfile, showAlertBanner, supabase],
  );

  useEffect(() => {
    registerInAppCallLauncher(startCall);
    return () => registerInAppCallLauncher(null);
  }, [startCall]);

  // Cross-tab call sync (e.g. dismiss ring if answered on another tab)
  useEffect(() => {
    if (!currentUserId) return;
    return subscribeCrossTabCallEvents((event) => {
      if (event.userId !== currentUserId) return;
      if (event.type === "call-claimed" || event.type === "call-dismiss-ring") {
        const incoming = incomingInviteRef.current;
        if (incoming && (!event.callId || incoming.callId === event.callId)) {
          dismissedCallIdsRef.current.add(incoming.callId);
          clearIncomingState();
        }
      }
    });
  }, [clearIncomingState, currentUserId]);

  const handleIncomingSignal = useCallback(
    (payload: unknown) => {
      if (!currentUserId || !supabase) return;
      const signal = payload as CallSignalPayload | undefined;
      if (!signal || !signal.callId || !signal.conversationId || !signal.from) return;
      if (signal.from === currentUserId) return;
      if (signal.to && signal.to !== currentUserId) return;

      if (signal.type === "cancel" || signal.type === "end") {
        dismissedCallIdsRef.current.add(signal.callId);
        if (incomingInviteRef.current?.callId === signal.callId) {
          clearIncomingState();
        }
        return;
      }

      if (signal.type !== "invite") return;
      if (dismissedCallIdsRef.current.has(signal.callId)) return;

      // Deduplicate repeated invite retries from caller across both user-call and chat-call
      if (incomingInviteRef.current?.callId === signal.callId) return;
      if (activeSessionRef.current?.callId === signal.callId) return;

      // Reply busy if already in any active/incoming call (here or another tab)
      const busyElsewhere =
        activeSessionRef.current !== null ||
        incomingInviteRef.current !== null ||
        isAnotherTabInActiveCall(currentUserId, signal.callId);

      if (busyElsewhere) {
        dismissedCallIdsRef.current.add(signal.callId);
        const busyPayload = {
          type: "busy",
          callId: signal.callId,
          conversationId: signal.conversationId,
          from: currentUserId,
          to: signal.from,
        };
        void sendOneOffBroadcast(supabase, `chat-call:${signal.conversationId}`, "call-signal", busyPayload);
        void sendOneOffBroadcast(supabase, `user-call:${signal.from}`, "call-signal", busyPayload);
        return;
      }

      const conv = conversationsRef.current.find((item) => item.id === signal.conversationId);
      const callerMeta =
        conv?.kind === "group"
          ? conv.members?.find((m) => m.id === signal.from)
          : conv?.participant.id === signal.from
            ? conv.participant
            : undefined;

      const resolvedCallerName =
        signal.callerName?.trim() ||
        callerMeta?.display_name ||
        "Người dùng Haloo";
      const resolvedCallerAvatar =
        signal.callerAvatar ?? callerMeta?.avatar_url ?? null;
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

      const nextInvite: IncomingCallInvite = {
        callId: signal.callId,
        conversationId: signal.conversationId,
        fromUserId: signal.from,
        callerName: resolvedCallerName,
        callerAvatar: resolvedCallerAvatar,
        title,
        isGroup,
        media: signal.media === "video" ? "video" : "audio",
        participantIds: signal.participantIds ?? participantsList.map((p) => p.id),
        participants: participantsList,
        receivedAt: Date.now(),
      };

      clearIncomingState();
      setIncomingInvite(nextInvite);

      // Acknowledge ringing immediately so caller updates from "Đang gọi..." -> "Đang đổ chuông..."
      const ringingPayload = {
        type: "ringing",
        callId: signal.callId,
        conversationId: signal.conversationId,
        from: currentUserId,
        to: signal.from,
      };
      void sendOneOffBroadcast(supabase, `chat-call:${signal.conversationId}`, "call-signal", ringingPayload);
      void sendOneOffBroadcast(supabase, `user-call:${signal.from}`, "call-signal", ringingPayload);

      stopIncomingRingRef.current = startIncomingRing();
      incomingTimeoutRef.current = window.setTimeout(() => {
        dismissedCallIdsRef.current.add(signal.callId);
        if (incomingInviteRef.current?.callId === signal.callId) {
          clearIncomingState();
        }
      }, CALL_RING_TIMEOUT_MS + 3000);

      if (
        typeof document !== "undefined" &&
        document.hidden &&
        appSettingsRef.current.browserNotificationsEnabled &&
        "Notification" in window &&
        Notification.permission === "granted"
      ) {
        try {
          const notif = new Notification(title, {
            body: translateCurrentUiText(
              nextInvite.media === "video"
                ? "Cuộc gọi video đến qua Haloo"
                : "Cuộc gọi thoại đến qua Haloo",
            ),
            icon: resolvedCallerAvatar ?? undefined,
            tag: `haloo-call-${signal.callId}`,
            requireInteraction: true,
          });
          notif.onclick = () => {
            window.focus();
            notif.close();
          };
          incomingNotifRef.current = notif;
        } catch {
          // Ignore Notification errors on restricted platforms.
        }
      }
    },
    [clearIncomingState, currentUserId, supabase],
  );

  // Unified per-user signaling inbox with explicit Realtime auth sync and error retry
  useEffect(() => {
    if (!currentUserId || !supabase) return;

    let active = true;
    let retryTimer: number | null = null;
    let currentChannel: ReturnType<SupabaseBrowserClient["channel"]> | null = null;

    const connectUserInbox = async () => {
      if (!active) return;
      await ensureRealtimeAuth(supabase);
      if (!active) return;

      const userChannel = supabase.channel(`user-call:${currentUserId}`, {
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
            if (currentChannel) {
              void supabase.removeChannel(currentChannel).catch(() => {});
              currentChannel = null;
            }
            void connectUserInbox();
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
  }, [currentUserId, handleIncomingSignal, supabase]);

  // Also listen on top active conversation WebSocket channels (`chat-call:<id>`)
  // so incoming call invites arrive instantaneously over WebSocket without REST delay.
  const backgroundCallConversationKey = useMemo(
    () =>
      conversations
        .filter((conversation) => !conversation.dissolved_at)
        .slice(0, 12)
        .map((conversation) => conversation.id)
        .sort()
        .join(","),
    [conversations],
  );

  useEffect(() => {
    if (!currentUserId || !supabase || !backgroundCallConversationKey) return;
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
  }, [backgroundCallConversationKey, currentUserId, handleIncomingSignal, supabase]);

  const declineIncomingCall = useCallback(async () => {
    const invite = incomingInviteRef.current;
    if (!invite || !currentUserId) return;

    dismissedCallIdsRef.current.add(invite.callId);
    clearIncomingState();
    publishCrossTabCallEvent({
      type: "call-dismiss-ring",
      userId: currentUserId,
      callId: invite.callId,
      tabId: getCallTabId(),
    });

    if (!supabase) return;
    const rejectPayload = {
      type: "reject",
      callId: invite.callId,
      conversationId: invite.conversationId,
      from: currentUserId,
      to: invite.fromUserId,
    };

    await Promise.allSettled([
      sendOneOffBroadcast(supabase, `chat-call:${invite.conversationId}`, "call-signal", rejectPayload),
      sendOneOffBroadcast(supabase, `user-call:${invite.fromUserId}`, "call-signal", rejectPayload),
    ]);
  }, [clearIncomingState, currentUserId, supabase]);

  const acceptIncomingCall = useCallback(() => {
    const invite = incomingInviteRef.current;
    if (!invite || !currentUserId) return;

    dismissedCallIdsRef.current.add(invite.callId);
    clearIncomingState();
    publishCrossTabCallEvent({
      type: "call-dismiss-ring",
      userId: currentUserId,
      callId: invite.callId,
      tabId: getCallTabId(),
    });

    const selfName =
      currentProfile?.display_name?.trim() ||
      currentProfile?.username?.trim() ||
      "Bạn";
    const selfAvatar = currentProfile?.avatar_url ?? null;

    const participantMap = new Map<string, CallParticipantInfo>();
    participantMap.set(currentUserId, {
      id: currentUserId,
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

    setIsMinimized(false);
    setActiveSession({
      callId: invite.callId,
      conversationId: invite.conversationId,
      role: "callee",
      media: invite.media,
      isGroup: invite.isGroup,
      title: invite.title,
      currentUserId,
      currentUserName: selfName,
      currentUserAvatar: selfAvatar,
      participants: Array.from(participantMap.values()),
      targetUserId: !invite.isGroup ? invite.fromUserId : undefined,
    });
  }, [clearIncomingState, currentProfile, currentUserId]);

  const handleCallFinished = useCallback(
    ({ statusMessage }: { callId: string; statusMessage?: string }) => {
      setActiveSession(null);
      setIsMinimized(false);
      if (statusMessage) {
        showAlertBanner(statusMessage);
      }
    },
    [showAlertBanner],
  );

  const webrtc = useWebRtcCall({
    session: activeSession,
    supabase,
    onFinished: handleCallFinished,
  });

  const contextValue = useMemo(
    () => ({
      startCall,
      isInCall: Boolean(activeSession),
      activeCallConversationId: activeSession?.conversationId ?? null,
    }),
    [activeSession, startCall],
  );

  return (
    <HalooCallContext.Provider value={contextValue}>
      {children}

      {/* Non-blocking preflight / post-call banner alert */}
      {callBannerAlert ? (
        <div
          aria-live="polite"
          className="fixed left-1/2 top-4 z-[125] flex max-w-[min(26rem,calc(100vw-2rem))] -translate-x-1/2 items-center gap-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-4 py-2.5 text-sm text-[var(--foreground)] shadow-2xl"
          role="alert"
        >
          <Icon className="size-4 shrink-0 text-[var(--status-error)]" name="alert" />
          <p className="min-w-0 flex-1 text-[13px] leading-snug">
            <LocalizedText text={callBannerAlert} />
          </p>
          <button
            aria-label={translateCurrentUiText("Đóng thông báo")}
            className="grid size-7 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"
            onClick={() => setCallBannerAlert(null)}
            type="button"
          >
            <Icon className="size-3.5" name="close" />
          </button>
        </div>
      ) : null}

      {/* Single Incoming Call Popup Banner */}
      {incomingInvite ? (
        <div
          aria-live="assertive"
          aria-label={translateCurrentUiText("Cuộc gọi đến")}
          className="fixed right-4 top-4 z-[120] w-[min(22rem,calc(100vw-2rem))] rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4 text-[var(--foreground)] shadow-2xl"
          role="dialog"
        >
          <div className="flex items-center gap-3.5">
            <div className="relative shrink-0">
              <span className="pointer-events-none absolute -inset-1.5 animate-ping rounded-full bg-emerald-500/25 motion-reduce:animate-none" />
              <ProfileAvatar
                className="relative size-12 text-base"
                profile={{
                  id: incomingInvite.fromUserId,
                  username: null,
                  display_name: incomingInvite.callerName,
                  avatar_url: incomingInvite.callerAvatar,
                }}
              />
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-semibold text-[var(--foreground)]">
                {incomingInvite.title}
              </p>
              <p className="mt-0.5 flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                <Icon
                  className="size-3.5 text-emerald-500"
                  name={incomingInvite.media === "video" ? "video" : "phone"}
                />
                <span>
                  <LocalizedText
                    text={
                      incomingInvite.media === "video"
                        ? "Cuộc gọi video đến..."
                        : "Cuộc gọi thoại đến..."
                    }
                  />
                </span>
              </p>
            </div>
          </div>

          <div className="mt-4 flex items-center gap-2.5">
            <button
              aria-label={translateCurrentUiText("Từ chối cuộc gọi")}
              className="flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#e53935] px-3 text-sm font-semibold text-white transition-colors hover:bg-[#d32f2f] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={() => void declineIncomingCall()}
              type="button"
            >
              <Icon className="size-4 rotate-[135deg]" name="phone" />
              <span><LocalizedText text={"Từ chối"} /></span>
            </button>
            <button
              aria-label={translateCurrentUiText("Trả lời cuộc gọi")}
              className="flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-sm font-semibold text-white transition-colors hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={acceptIncomingCall}
              type="button"
            >
              <Icon
                className="size-4"
                name={incomingInvite.media === "video" ? "video" : "phone"}
              />
              <span><LocalizedText text={"Chấp nhận"} /></span>
            </button>
          </div>
        </div>
      ) : null}

      {/* Active Call Modal / Minimized In-App PiP */}
      {activeSession ? (
        <ActiveCallOverlay
          elapsedSeconds={webrtc.elapsedSeconds}
          facingMode={webrtc.facingMode}
          isCameraOff={webrtc.isCameraOff}
          isMicMuted={webrtc.isMicMuted}
          isMinimized={isMinimized}
          isScreenSharing={webrtc.isScreenSharing}
          localStream={webrtc.localStream}
          onEndCall={webrtc.endCall}
          onSwitchCamera={webrtc.switchCamera}
          onToggleCamera={webrtc.toggleCamera}
          onToggleMic={webrtc.toggleMic}
          onToggleMinimize={() => setIsMinimized((prev) => !prev)}
          onToggleScreenShare={webrtc.toggleScreenShare}
          remotePeers={webrtc.remotePeers}
          session={activeSession}
          status={webrtc.status}
          statusNotice={webrtc.statusNotice}
          toasts={webrtc.toasts}
        />
      ) : null}
    </HalooCallContext.Provider>
  );
}
