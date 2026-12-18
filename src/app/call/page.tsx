"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ActiveCallOverlay } from "@/components/call/active-call-overlay";
import { LocalizedText } from "@/components/common/localized-text";
import { useWebRtcCall } from "@/hooks/call/use-webrtc-call";
import { unlockCallAudioPlayback } from "@/lib/call/call-audio";
import type { ActiveCallSession, CallMedia, CallParticipantInfo } from "@/lib/call/call-types";
import { createClient } from "@/lib/supabase/client";

function StandaloneCallContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = useMemo(() => createClient(), []);

  const conversationId = searchParams.get("conversationId") ?? "";
  const callId = searchParams.get("callId") ?? "";
  const role: "caller" | "callee" =
    searchParams.get("role") === "callee" ? "callee" : "caller";
  const rawCallType = searchParams.get("callType") ?? searchParams.get("media");
  const initialMedia: CallMedia = rawCallType === "video" ? "video" : "audio";
  const initialCameraOff = searchParams.get("cameraOff") === "1";
  const autoAnswer = searchParams.get("autoAnswer") === "1";
  const recipientId = searchParams.get("recipientId") ?? "";
  const callerId = searchParams.get("callerId") ?? "";
  const callerName = searchParams.get("callerName") ?? "";
  const callerAvatar = searchParams.get("callerAvatar") || null;
  const recipientName = searchParams.get("recipientName") ?? "";
  const recipientAvatar = searchParams.get("recipientAvatar") || null;
  const isGroup = searchParams.get("isGroup") === "1";

  const [session, setSession] = useState<ActiveCallSession | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isMinimized, setIsMinimized] = useState(false);

  useEffect(() => {
    if (!supabase || !conversationId || !callId) {
      return;
    }

    let active = true;
    if (autoAnswer) {
      unlockCallAudioPlayback();
    }
    void (async () => {
      const { data: userData } = await supabase.auth.getUser();
      const user = userData.user;
      if (!active) return;
      if (!user) {
        setLoadError("Bạn cần đăng nhập để tham gia cuộc gọi.");
        return;
      }

      if (role === "caller") {
        const { data: canStartCall, error: canStartError } = await supabase.rpc(
          "can_start_conversation_call",
          { target_conversation_id: conversationId },
        );
        const isMissingRpc =
          canStartError?.code === "42883" || canStartError?.code === "PGRST202";
        if (!active) return;
        if (!isMissingRpc && (canStartError || canStartCall !== true)) {
          setLoadError("Không thể thực hiện cuộc gọi trong cuộc trò chuyện này.");
          return;
        }
      }

      const [selfRes, membersRes] = await Promise.all([
        supabase
          .from("profiles")
          .select("id, display_name, username, avatar_url")
          .eq("id", user.id)
          .maybeSingle(),
        supabase
          .from("conversation_members")
          .select("user_id, profiles(id, display_name, username, avatar_url)")
          .eq("conversation_id", conversationId),
      ]);
      if (!active) return;

      const selfProfile = selfRes.data as
        | { id: string; display_name: string | null; username: string | null; avatar_url: string | null }
        | null;
      const selfName =
        selfProfile?.display_name?.trim() ||
        selfProfile?.username?.trim() ||
        (role === "caller" ? callerName : recipientName) ||
        "Bạn";
      const selfAvatar =
        selfProfile?.avatar_url ??
        (role === "caller" ? callerAvatar : recipientAvatar);

      const participantsMap = new Map<string, CallParticipantInfo>();
      participantsMap.set(user.id, {
        id: user.id,
        displayName: selfName,
        avatarUrl: selfAvatar ?? null,
      });

      const memberRows = (membersRes.data ?? []) as unknown as Array<{
        user_id: string;
        profiles:
          | { id: string; display_name: string | null; username: string | null; avatar_url: string | null }
          | Array<{ id: string; display_name: string | null; username: string | null; avatar_url: string | null }>
          | null;
      }>;

      for (const row of memberRows) {
        const profile = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
        if (profile && !participantsMap.has(profile.id)) {
          participantsMap.set(profile.id, {
            id: profile.id,
            displayName:
              profile.display_name?.trim() ||
              profile.username?.trim() ||
              "Người dùng Haloo",
            avatarUrl: profile.avatar_url ?? null,
          });
        }
      }

      if (role === "caller" && recipientId && !participantsMap.has(recipientId)) {
        participantsMap.set(recipientId, {
          id: recipientId,
          displayName: recipientName || "Người dùng Haloo",
          avatarUrl: recipientAvatar,
        });
      }
      if (role === "callee" && callerId && !participantsMap.has(callerId)) {
        participantsMap.set(callerId, {
          id: callerId,
          displayName: callerName || "Người dùng Haloo",
          avatarUrl: callerAvatar,
        });
      }

      const peerTitle =
        (role === "caller" ? recipientName : callerName) ||
        Array.from(participantsMap.values()).find((p) => p.id !== user.id)?.displayName ||
        "Cuộc gọi Haloo";

      setSession({
        callId,
        conversationId,
        role,
        callType: initialMedia,
        media: initialMedia,
        initialCameraOff,
        callAcceptedImmediately: autoAnswer,
        isGroup,
        title: peerTitle,
        currentUserId: user.id,
        currentUserName: selfName,
        currentUserAvatar: selfAvatar ?? null,
        participants: Array.from(participantsMap.values()),
        targetUserId: !isGroup ? (role === "caller" ? recipientId : callerId) : undefined,
      });
    })();

    return () => {
      active = false;
    };
  }, [
    autoAnswer,
    callId,
    callerAvatar,
    callerId,
    callerName,
    conversationId,
    initialCameraOff,
    initialMedia,
    isGroup,
    recipientAvatar,
    recipientId,
    recipientName,
    role,
    supabase,
  ]);

  const handleFinished = useCallback(() => {
    if (window.opener && !window.opener.closed) {
      window.close();
      return;
    }
    router.replace(conversationId ? `/?openConversation=${encodeURIComponent(conversationId)}` : "/");
  }, [conversationId, router]);

  const webrtc = useWebRtcCall({
    session,
    supabase,
    onFinished: handleFinished,
  });

  if (!conversationId || !callId) {
    return (
      <main className="grid min-h-dvh place-items-center bg-[var(--call-stage-bg)] p-6 text-center text-[var(--call-stage-text)]">
        <div className="space-y-4">
          <p className="text-sm text-[var(--call-stage-muted)]">
            <LocalizedText text={"Thiếu thông tin cuộc gọi hợp lệ."} />
          </p>
          <button
            className="rounded-xl bg-[var(--call-stage-accent)] px-4 py-2 text-sm font-semibold text-[var(--call-stage-accent-fg)]"
            onClick={() => router.replace("/")}
            type="button"
          >
            <LocalizedText text={"Quay lại Haloo"} />
          </button>
        </div>
      </main>
    );
  }

  if (loadError) {
    return (
      <main className="grid min-h-dvh place-items-center bg-[var(--call-stage-bg)] p-6 text-center text-[var(--call-stage-text)]">
        <div className="space-y-4">
          <p className="text-sm text-[var(--status-error)]">
            <LocalizedText text={loadError} />
          </p>
          <button
            className="rounded-xl bg-[var(--call-stage-control)] px-4 py-2 text-sm font-semibold text-[var(--call-stage-text)] hover:bg-[var(--call-stage-control-hover)]"
            onClick={() => router.replace("/")}
            type="button"
          >
            <LocalizedText text={"Quay lại Haloo"} />
          </button>
        </div>
      </main>
    );
  }

  if (!session) {
    return (
      <main className="grid min-h-dvh place-items-center bg-[var(--call-stage-bg)] p-6 text-center text-[var(--call-stage-text)]">
        <p className="text-sm text-[var(--call-stage-muted)]" role="status">
          <LocalizedText text={"Đang khởi tạo cuộc gọi..."} />
        </p>
      </main>
    );
  }

  return (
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
      isMinimized={isMinimized}
      isScreenSharing={webrtc.isScreenSharing}
      isSinkIdSupported={webrtc.isSinkIdSupported}
      localStream={webrtc.localStream}
      networkMetrics={webrtc.networkMetrics}
      networkQuality={webrtc.networkQuality}
      onDismissMinimized={webrtc.endCall}
      onEndCall={webrtc.endCall}
      onSelectCamera={webrtc.selectCamera}
      onSelectMicrophone={webrtc.selectMicrophone}
      onSelectSpeaker={webrtc.selectSpeaker}
      onSwitchCamera={webrtc.switchCamera}
      onToggleBackgroundBlur={webrtc.toggleBackgroundBlur}
      onToggleCamera={webrtc.toggleCamera}
      onToggleMic={webrtc.toggleMic}
      onToggleMinimize={() => {
        setIsMinimized((prev) => !prev);
      }}
      onToggleScreenShare={webrtc.toggleScreenShare}
      onUpgradeToVideoCall={webrtc.upgradeToVideoCall}
      remotePeers={webrtc.remotePeers}
      screenStream={webrtc.screenStream}
      selectedCameraId={webrtc.selectedCameraId}
      selectedMicId={webrtc.selectedMicId}
      selectedSpeakerId={webrtc.selectedSpeakerId}
      session={session}
      status={webrtc.status}
      statusNotice={webrtc.statusNotice}
      toasts={webrtc.toasts}
      videoInputDevices={webrtc.videoInputDevices}
    />
  );
}

export default function CallPage() {
  return (
    <Suspense
      fallback={
        <main className="grid min-h-dvh place-items-center bg-[var(--call-stage-bg)] p-6 text-center text-[var(--call-stage-text)]">
          <p className="text-sm text-[var(--call-stage-muted)]" role="status">
            <LocalizedText text={"Đang khởi tạo cuộc gọi..."} />
          </p>
        </main>
      }
    >
      <StandaloneCallContent />
    </Suspense>
  );
}
