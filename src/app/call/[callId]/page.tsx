"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ActiveCallOverlay } from "@/components/call/active-call-overlay";
import { LocalizedText } from "@/components/common/localized-text";
import { useWebRtcCall } from "@/hooks/call/use-webrtc-call";
import { unlockCallAudioPlayback } from "@/lib/call/call-audio";
import type {
  ActiveCallSession,
  CallMedia,
  CallParticipantInfo,
} from "@/lib/call/call-types";
import { createClient } from "@/lib/supabase/client";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function DirectCallRouteContent() {
  const router = useRouter();
  const params = useParams<{ callId?: string }>();
  const searchParams = useSearchParams();
  const supabase = useMemo(() => createClient(), []);

  const rawCallId = typeof params?.callId === "string" ? params.callId : "";
  const isValidCallId = UUID_PATTERN.test(rawCallId);
  const autoAnswer = searchParams.get("autoAnswer") === "1";
  const cameraOff = searchParams.get("cameraOff") === "1";

  const [session, setSession] = useState<ActiveCallSession | null>(null);
  const [conversationId, setConversationId] = useState<string>("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isMinimized, setIsMinimized] = useState(false);

  useEffect(() => {
    if (!supabase || !isValidCallId) return;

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

      const { data: sessionRow, error: sessionErr } = await supabase
        .from("call_sessions")
        .select("id, conversation_id, caller_id, callee_id, call_type, status, offer_sdp")
        .eq("id", rawCallId)
        .maybeSingle();

      if (!active) return;
      if (sessionErr || !sessionRow) {
        setLoadError("Không tìm thấy cuộc gọi.");
        return;
      }

      if (sessionRow.status !== "ringing" && sessionRow.status !== "accepted") {
        setLoadError("Cuộc gọi đã kết thúc.");
        return;
      }

      const convId = sessionRow.conversation_id as string;
      setConversationId(convId);

      const [{ data: convRow }, { data: memberRows }] = await Promise.all([
        supabase
          .from("conversations")
          .select("id, title, kind")
          .eq("id", convId)
          .maybeSingle(),
        supabase
          .from("conversation_members")
          .select("user_id, profiles(id, display_name, username, avatar_url)")
          .eq("conversation_id", convId),
      ]);

      if (!active) return;

      const role: "caller" | "callee" =
        sessionRow.caller_id === user.id ? "caller" : "callee";
      const isGroup =
        sessionRow.callee_id === null || convRow?.kind === "group";

      const participantsMap = new Map<string, CallParticipantInfo>();
      const typedMembers = (memberRows ?? []) as unknown as Array<{
        user_id: string;
        profiles:
          | { id: string; display_name: string | null; username: string | null; avatar_url: string | null }
          | Array<{ id: string; display_name: string | null; username: string | null; avatar_url: string | null }>
          | null;
      }>;

      for (const row of typedMembers) {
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

      const selfInfo = participantsMap.get(user.id) ?? {
        id: user.id,
        displayName: "Bạn",
        avatarUrl: null,
      };
      participantsMap.set(user.id, selfInfo);

      const peerInfo = Array.from(participantsMap.values()).find((p) => p.id !== user.id);
      const callType: CallMedia =
        sessionRow.call_type === "video" ? "video" : "audio";
      const title = isGroup
        ? convRow?.title?.trim() || peerInfo?.displayName || "Cuộc gọi nhóm"
        : peerInfo?.displayName || "Cuộc gọi Haloo";

      setSession({
        callId: rawCallId,
        conversationId: convId,
        role,
        callType,
        media: callType,
        initialCameraOff: cameraOff,
        offerSdp: (sessionRow.offer_sdp as string | null) ?? undefined,
        callAcceptedImmediately: autoAnswer,
        isGroup,
        title,
        currentUserId: user.id,
        currentUserName: selfInfo.displayName,
        currentUserAvatar: selfInfo.avatarUrl,
        participants: Array.from(participantsMap.values()),
        targetUserId: !isGroup ? peerInfo?.id : undefined,
      });
    })();

    return () => {
      active = false;
    };
  }, [autoAnswer, cameraOff, isValidCallId, rawCallId, supabase]);

  const handleFinished = useCallback(() => {
    if (typeof window !== "undefined" && window.opener && !window.opener.closed) {
      window.close();
      return;
    }
    router.replace(
      conversationId ? `/?openConversation=${encodeURIComponent(conversationId)}` : "/",
    );
  }, [conversationId, router]);

  const webrtc = useWebRtcCall({
    session,
    supabase,
    onFinished: handleFinished,
  });

  if (!isValidCallId) {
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
          <LocalizedText text={"Đang kết nối..."} />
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
      onToggleMinimize={() => setIsMinimized((prev) => !prev)}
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

export default function CallByIdPage() {
  return (
    <Suspense
      fallback={
        <main className="grid min-h-dvh place-items-center bg-[var(--call-stage-bg)] p-6 text-center text-[var(--call-stage-text)]">
          <p className="text-sm text-[var(--call-stage-muted)]" role="status">
            <LocalizedText text={"Đang kết nối..."} />
          </p>
        </main>
      }
    >
      <DirectCallRouteContent />
    </Suspense>
  );
}
