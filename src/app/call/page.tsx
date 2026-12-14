"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Icon, type IconName } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { createClient } from "@/lib/supabase/client";
import { startOutgoingRing } from "@/lib/call/call-audio";
import type { UserProfile } from "@/types/chat";
import { LocalizedText } from "@/components/common/localized-text";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import { useAppSettings } from "@/hooks/use-app-settings";
import { getAppSettingsSnapshot } from "@/lib/chat/app-settings";

type CallMedia = "audio" | "video";
type CallRole = "caller" | "callee";

type CallSignal = {
  type: "invite" | "join" | "reject" | "busy" | "end" | "leave" | "offer" | "answer" | "ice";
  callId: string;
  conversationId?: string;
  from: string;
  to?: string;
  media?: CallMedia;
  name?: string;
  avatar?: string | null;
  description?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
  iceServers?: RTCIceServer[];
};

type CallToast = {
  id: string;
  icon: IconName;
  message: string;
  isError?: boolean;
};

function buildCallSummary(
  media: CallMedia,
  wasConnected: boolean,
  elapsedSeconds: number,
  reason?: string,
) {
  const isEnglish = getAppSettingsSnapshot().language === "en";
  const mediaLabel = media === "video" ? "video" : isEnglish ? "voice" : "thoại";
  if (wasConnected) {
    const minutes = Math.floor(elapsedSeconds / 60);
    const seconds = elapsedSeconds % 60;
    const duration = isEnglish
      ? minutes > 0
        ? `${minutes} min${seconds > 0 ? ` ${seconds} sec` : ""}`
        : `${seconds} sec`
      : minutes > 0
        ? `${minutes} phút${seconds > 0 ? ` ${seconds} giây` : ""}`
        : `${seconds} giây`;
    return isEnglish
      ? `📞 ${mediaLabel} call ended · ${duration}`
      : `📞 Cuộc gọi ${mediaLabel} kết thúc · ${duration}`;
  }
  if (reason === "Cuộc gọi bị từ chối") return isEnglish ? `📞 ${mediaLabel} call declined` : `📞 Cuộc gọi ${mediaLabel} bị từ chối`;
  if (reason === "Người nhận đang bận") return isEnglish ? `📞 ${mediaLabel} call · Recipient is busy` : `📞 Cuộc gọi ${mediaLabel} · Người nhận đang bận`;
  return isEnglish ? `📞 Missed ${mediaLabel} call` : `📞 Cuộc gọi ${mediaLabel} nhỡ`;
}

// Robust public STUN servers for cross-device & mobile networks
const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun2.l.google.com:19302" },
  { urls: "stun:stun3.l.google.com:19302" },
  { urls: "stun:stun4.l.google.com:19302" },
  { urls: "stun:stun.relay.metered.ca:80" },
];

function RemoteAudio({ stream }: { stream: MediaStream }) {
  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.srcObject = stream;
      const playPromise = audio.play();
      if (playPromise !== undefined) {
        playPromise.catch(() => {
          // Mobile browser policy: resume playback on user touch/click
          const resumeAudio = () => {
            audio.play().catch(() => {});
            window.removeEventListener("touchstart", resumeAudio);
            window.removeEventListener("click", resumeAudio);
          };
          window.addEventListener("touchstart", resumeAudio, { once: true, passive: true });
          window.addEventListener("click", resumeAudio, { once: true, passive: true });
        });
      }
    }
    return () => {
      if (audio) audio.srcObject = null;
    };
  }, [stream]);

  return <audio autoPlay className="hidden" playsInline ref={audioRef} />;
}

function CallScreenContent() {
  useAppSettings();
  const router = useRouter();
  const searchParams = useSearchParams();
  const conversationId = searchParams.get("conversationId") ?? "";
  const callId = searchParams.get("callId") ?? "";
  const role: CallRole = (searchParams.get("role") as CallRole) ?? "caller";
  const initialMedia: CallMedia = (searchParams.get("media") as CallMedia) ?? "audio";
  const recipientId = searchParams.get("recipientId") ?? "";
  const callerId = searchParams.get("callerId") ?? "";
  const callerName = searchParams.get("callerName") ?? "";
  const callerAvatar = searchParams.get("callerAvatar") ?? "";
  const initialRecipientName = searchParams.get("recipientName") ?? "";
  const initialRecipientAvatar = searchParams.get("recipientAvatar") ?? "";

  const initialCallerProfile: UserProfile | null = callerId
    ? {
        id: callerId,
        username: null,
        display_name: callerName || (role === "caller" ? "Bạn" : "Người dùng"),
        avatar_url: callerAvatar || null,
      }
    : null;

  const initialRecipientProfile: UserProfile | null = recipientId
    ? {
        id: recipientId,
        username: null,
        display_name: initialRecipientName || "Người dùng Haloo",
        avatar_url: initialRecipientAvatar || null,
      }
    : null;

  const client = useMemo(() => createClient(), []);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(
    role === "caller" ? initialCallerProfile : null,
  );
  const [remoteUser, setRemoteUser] = useState<UserProfile | null>(
    role === "caller" ? initialRecipientProfile : initialCallerProfile,
  );
  const [remoteUserId, setRemoteUserId] = useState<string | null>(recipientId || null);
  const [callStatus, setCallStatus] = useState<"connecting" | "ringing" | "negotiating" | "connected" | "ended">("connecting");
  const [statusText, setStatusText] = useState<string>(role === "caller" ? "Đang gọi..." : "Đang kết nối...");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [cameraFacingMode, setCameraFacingMode] = useState<"user" | "environment">("user");
  const [hasRemoteVideo, setHasRemoteVideo] = useState(false);

  // References to eliminate unwanted useEffect restarts
  const currentUserRef = useRef<UserProfile | null>(currentUser ?? initialCallerProfile);
  const remoteUserIdRef = useRef<string | null>(recipientId || remoteUserId);
  const callStatusRef = useRef(callStatus);
  const roleRef = useRef(role);
  const elapsedSecondsRef = useRef(0);
  const loggedCallMessageRef = useRef(false);
  const callLogMessageIdRef = useRef<string | null>(null);
  const sendSignalRef = useRef<((signal: CallSignal) => Promise<void>) | null>(null);

  // Toast Notification System
  const [toasts, setToasts] = useState<CallToast[]>([]);

  const showToast = useCallback((message: string, icon: IconName = "info", isError = false) => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((prev) => [...prev, { id, icon, message, isError }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3800);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToastRef = useRef(showToast);

  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});

  const [isMuted, setIsMuted] = useState(false);
  const [isCameraOff, setIsCameraOff] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const channelRef = useRef<ReturnType<NonNullable<typeof client>["channel"]> | null>(null);
  const userChannelRef = useRef<ReturnType<NonNullable<typeof client>["channel"]> | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const localMediaReadyRef = useRef<Promise<MediaStream | null> | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
  const queuedCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const iceServersRef = useRef<RTCIceServer[]>(DEFAULT_ICE_SERVERS);
  const callEndedRef = useRef(false);
  const stopRingRef = useRef<(() => void) | null>(null);
  const ringIntervalRef = useRef<number | null>(null);
  const joinIntervalRef = useRef<number | null>(null);
  const callTimeoutRef = useRef<number | null>(null);
  const iceDisconnectTimerRef = useRef<number | null>(null);
  const isCreatingOfferRef = useRef(false);
  const hasRemoteOfferRef = useRef(false);

  const isScreenSharing = Boolean(screenStream);

  // Stop Ring helper
  const stopAllRinging = useCallback(() => {
    if (stopRingRef.current) {
      stopRingRef.current();
      stopRingRef.current = null;
    }
    if (ringIntervalRef.current) {
      window.clearInterval(ringIntervalRef.current);
      ringIntervalRef.current = null;
    }
    if (joinIntervalRef.current) {
      window.clearInterval(joinIntervalRef.current);
      joinIntervalRef.current = null;
    }
    if (callTimeoutRef.current) {
      window.clearTimeout(callTimeoutRef.current);
      callTimeoutRef.current = null;
    }
    if (iceDisconnectTimerRef.current) {
      window.clearTimeout(iceDisconnectTimerRef.current);
      iceDisconnectTimerRef.current = null;
    }
  }, []);

  const stopAllRingingRef = useRef(stopAllRinging);

  // Log call summary message in conversation chat history
  const logCallSummaryMessage = useCallback(
    async (summaryText: string) => {
      if (loggedCallMessageRef.current || !conversationId) return;
      const currentUid = currentUserRef.current?.id || callerId;
      if (!currentUid) return;

      loggedCallMessageRef.current = true;
      const isValidUuid = (id: string) =>
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
      const clientMessageId = callLogMessageIdRef.current ??
        (isValidUuid(callId) ? callId : crypto.randomUUID());
      callLogMessageIdRef.current = clientMessageId;

      try {
        const response = await fetch("/api/calls/log", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            conversationId,
            clientMessageId,
            message: summaryText,
          }),
          keepalive: true,
        });
        if (!response.ok && process.env.NODE_ENV === "development") {
          console.warn(`[call] failed to save call log (HTTP ${response.status})`);
        }
        if (!response.ok) loggedCallMessageRef.current = false;
      } catch (err) {
        loggedCallMessageRef.current = false;
        if (process.env.NODE_ENV === "development") {
          console.error("[call] failed to insert call log message:", err);
        }
      }
    },
    [conversationId, callId, callerId],
  );

  const logCallSummaryMessageRef = useRef(logCallSummaryMessage);

  // Close call helper
  const handleClose = useCallback(
    (reason?: string) => {
      if (callEndedRef.current) return;
      callEndedRef.current = true;

      stopAllRinging();
      setCallStatus("ended");
      if (reason) setStatusText(reason);

      // Record call outcome message into chat conversation (caller records history)
      if (roleRef.current === "caller") {
        const wasConnected = callStatusRef.current === "connected" || elapsedSecondsRef.current > 0;
        void logCallSummaryMessageRef.current(
          buildCallSummary(initialMedia, wasConnected, elapsedSecondsRef.current, reason),
        );
      }

      // Stop streams
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;

      // Close peer connection
      if (peerConnectionRef.current) {
        peerConnectionRef.current.close();
        peerConnectionRef.current = null;
      }

      if (typeof document !== "undefined" && document.fullscreenElement && document.exitFullscreen) {
        void document.exitFullscreen().catch(() => {});
      }

      // Try closing window (if popup) or navigate back after 1.5 seconds
      window.setTimeout(() => {
        if (window.opener) {
          window.close();
        } else {
          router.push("/");
        }
      }, 1500);
    },
    [initialMedia, router, stopAllRinging],
  );

  const handleCloseRef = useRef(handleClose);

  // Keep latest refs in effect (satisfies react-hooks/refs)
  useEffect(() => {
    currentUserRef.current = currentUser;
    remoteUserIdRef.current = remoteUserId;
    callStatusRef.current = callStatus;
    roleRef.current = role;
    elapsedSecondsRef.current = elapsedSeconds;
    showToastRef.current = showToast;
    stopAllRingingRef.current = stopAllRinging;
    handleCloseRef.current = handleClose;
    logCallSummaryMessageRef.current = logCallSummaryMessage;
  });

  // Keep the call summary idempotent when the browser closes or backgrounds the tab.
  useEffect(() => {
    const handlePageExit = () => {
      if (roleRef.current === "caller" && !loggedCallMessageRef.current) {
        const wasConnected = callStatusRef.current === "connected" || elapsedSecondsRef.current > 0;
        void logCallSummaryMessageRef.current(
          buildCallSummary(initialMedia, wasConnected, elapsedSecondsRef.current),
        );
      }
    };
    window.addEventListener("beforeunload", handlePageExit);
    window.addEventListener("pagehide", handlePageExit);
    return () => {
      window.removeEventListener("beforeunload", handlePageExit);
      window.removeEventListener("pagehide", handlePageExit);
    };
  }, [initialMedia]);

  // End Call button action
  const endCall = useCallback(async () => {
    stopAllRinging();
    const endPayload: CallSignal = {
      type: "end",
      callId,
      conversationId,
      from: currentUserRef.current?.id || "",
      to: remoteUserIdRef.current ?? undefined,
    };
    await Promise.allSettled([
      channelRef.current
        ? channelRef.current.send({ type: "broadcast", event: "signal", payload: endPayload })
        : Promise.resolve(),
      userChannelRef.current
        ? userChannelRef.current.send({ type: "broadcast", event: "signal", payload: endPayload })
        : Promise.resolve(),
    ]);
    handleClose("Cuộc gọi đã kết thúc");
  }, [callId, conversationId, handleClose, stopAllRinging]);

  // Fetch current user and conversation participant
  useEffect(() => {
    if (!client || !conversationId) return;
    const supabase = client;
    let active = true;

    async function loadData() {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user || !active) return;

      const { data: currentProfile } = await supabase
        .from("profiles")
        .select("id, username, display_name, avatar_url")
        .eq("id", user.id)
        .maybeSingle();

      if (active && currentProfile) {
        setCurrentUser(currentProfile as UserProfile);
      }

      // Find the other member in the conversation
      const targetMemberId = recipientId;
      let finalTargetId = targetMemberId;

      if (!finalTargetId) {
        const { data: members } = await supabase
          .from("conversation_members")
          .select("user_id")
          .eq("conversation_id", conversationId)
          .neq("user_id", user.id);

        if (members && members.length > 0) {
          finalTargetId = members[0].user_id;
        }
      }

      if (active && finalTargetId) {
        setRemoteUserId(finalTargetId);

        const { data: otherProfile } = await supabase
          .from("profiles")
          .select("id, username, display_name, avatar_url")
          .eq("id", finalTargetId)
          .maybeSingle();

        if (active && otherProfile) {
          setRemoteUser(otherProfile as UserProfile);
          document.title = `Cuộc gọi qua Haloo - ${otherProfile.display_name || "Đoạn chat"}`;
        }
      }
    }

    void loadData();
    return () => {
      active = false;
    };
  }, [client, conversationId, recipientId]);

  // Set up personal direct channel to recipient so PC or mobile rings immediately
  useEffect(() => {
    if (!client || role !== "caller") return;
    const targetId = recipientId || remoteUserId;
    if (!targetId) return;

    const userChan = client.channel(`user-call:${targetId}`);
    userChan.subscribe();
    userChannelRef.current = userChan;

    return () => {
      client.removeChannel(userChan);
      userChannelRef.current = null;
    };
  }, [client, role, recipientId, remoteUserId]);

  // Fullscreen management
  useEffect(() => {
    if (typeof document === "undefined") return;
    const handleFullscreen = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", handleFullscreen);
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreen);
    };
  }, []);

  const toggleFullscreen = useCallback(async () => {
    if (typeof document === "undefined") return;
    try {
      if (!document.fullscreenElement) {
        if (document.documentElement.requestFullscreen) {
          await document.documentElement.requestFullscreen();
        }
      } else {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        }
      }
    } catch {
      // Ignore fullscreen policy errors
    }
  }, []);

  // Detect audio devices on start and show toast
  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) return;
    let reported = false;

    const checkDevices = () => {
      const clean = (label: string) => label.replace(/^(Default|Communications)\s*-\s*/i, "").trim();
      navigator.mediaDevices
        .enumerateDevices()
        .then((devices) => {
          const audioInput = devices.find((d) => d.kind === "audioinput" && d.label);
          const audioOutput = devices.find((d) => d.kind === "audiooutput" && d.label);
          const label = audioInput?.label
            ? clean(audioInput.label)
            : audioOutput?.label
              ? clean(audioOutput.label)
              : "Microphone Array";

          if (!reported) {
            reported = true;
            showToast(`Micrô và loa được kết nối: ${label}`, "headphones");
          }
        })
        .catch(() => {});
    };

    checkDevices();
    navigator.mediaDevices.addEventListener?.("devicechange", checkDevices);
    return () => {
      navigator.mediaDevices.removeEventListener?.("devicechange", checkDevices);
    };
  }, [showToast]);

  // Duration timer
  useEffect(() => {
    if (callStatus !== "connected") return;
    const interval = window.setInterval(() => {
      setElapsedSeconds((sec) => sec + 1);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [callStatus]);

  const elapsedLabel = `${String(Math.floor(elapsedSeconds / 60)).padStart(2, "0")}:${String(
    elapsedSeconds % 60,
  ).padStart(2, "0")}`;

  // Dedicated WebRTC Setup & Room Signaling (STABLE LIFECYCLE)
  useEffect(() => {
    if (!client || !conversationId || !callId) return;
    let active = true;

    // Single room channel dedicated to this conversation call
    const channel = client.channel(`chat-call:${conversationId}`);
    channelRef.current = channel;

    const sendSignal = async (signal: CallSignal) => {
      if (!active || callEndedRef.current) return;
      try {
        await channel.send({
          type: "broadcast",
          event: "signal",
          payload: signal,
        });
      } catch {
        // Ignore send errors during transitions
      }
    };
    sendSignalRef.current = sendSignal;

    const flushIceCandidates = async (pc: RTCPeerConnection) => {
      const candidates = queuedCandidatesRef.current;
      queuedCandidatesRef.current = [];
      for (const cand of candidates) {
        try {
          await pc.addIceCandidate(cand);
        } catch {
          // Ignore duplicate or late candidate
        }
      }
    };

    const getOrCreatePeerConnection = async () => {
      if (peerConnectionRef.current) return peerConnectionRef.current;

      if (!localStreamRef.current && localMediaReadyRef.current) {
        await localMediaReadyRef.current.catch(() => null);
      }

      const pc = new RTCPeerConnection({ iceServers: iceServersRef.current });
      peerConnectionRef.current = pc;

      // Add local audio/video tracks
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((track) => {
          pc.addTrack(track, localStreamRef.current!);
        });
      }

      // Ensure video transceiver exists for mid-call video upgrade
      if (!pc.getTransceivers().some((t) => t.receiver.track.kind === "video")) {
        pc.addTransceiver("video", { direction: "sendrecv" });
      }

      const markPeerConnected = () => {
        if (!active || callEndedRef.current) return;
        if (iceDisconnectTimerRef.current) {
          window.clearTimeout(iceDisconnectTimerRef.current);
          iceDisconnectTimerRef.current = null;
        }
        stopAllRingingRef.current();
        setCallStatus("connected");
        setStatusText("Đã kết nối");
      };

      const attemptIceRestart = async () => {
        if (!active || callEndedRef.current || roleRef.current !== "caller") return;
        try {
          const offer = await pc.createOffer({ iceRestart: true });
          await pc.setLocalDescription(offer);
          await sendSignal({
            type: "offer",
            callId,
            conversationId,
            from: currentUserRef.current?.id || "",
            description: pc.localDescription?.toJSON(),
          });
        } catch {
          // Ignore ICE restart error
        }
      };

      pc.onicecandidate = (event) => {
        if (!event.candidate || !active || callEndedRef.current) return;
        void sendSignal({
          type: "ice",
          callId,
          conversationId,
          from: currentUserRef.current?.id || "",
          candidate: event.candidate.toJSON(),
        });
      };

      pc.ontrack = (event) => {
        if (!active || callEndedRef.current) return;
        const stream = event.streams[0] ?? new MediaStream([event.track]);
        setRemoteStreams((prev) => ({ ...prev, remote: stream }));
      };

      pc.oniceconnectionstatechange = () => {
        if (!active || callEndedRef.current) return;
        if (pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed") {
          markPeerConnected();
        } else if (pc.iceConnectionState === "disconnected") {
          setStatusText("Đang khôi phục kết nối...");
          if (iceDisconnectTimerRef.current) {
            window.clearTimeout(iceDisconnectTimerRef.current);
          }
          iceDisconnectTimerRef.current = window.setTimeout(() => {
            if (pc.iceConnectionState === "disconnected") {
              void attemptIceRestart();
            }
          }, 3500);
        } else if (pc.iceConnectionState === "failed") {
          setStatusText("Đang thử kết nối lại...");
          void attemptIceRestart();
        }
      };

      pc.onconnectionstatechange = () => {
        if (!active || callEndedRef.current) return;
        if (pc.connectionState === "connected") {
          markPeerConnected();
        } else if (pc.connectionState === "failed") {
          setStatusText("Đang thử kết nối lại...");
          void attemptIceRestart();
        }
      };

      return pc;
    };

    // Listen to signals on room channel
    channel.on("broadcast", { event: "signal" }, ({ payload }) => {
      if (!active || callEndedRef.current || !payload || typeof payload !== "object") return;
      const signal = payload as CallSignal;
      if (signal.callId !== callId) return;

      const currentUid = currentUserRef.current?.id;
      if (currentUid && signal.from === currentUid) return;

      void (async () => {
        if (signal.type === "join") {
          // Callee joined room: stop outgoing ring and negotiate WebRTC SDP
          if (ringIntervalRef.current) {
            window.clearInterval(ringIntervalRef.current);
            ringIntervalRef.current = null;
          }
          if (stopRingRef.current) {
            stopRingRef.current();
            stopRingRef.current = null;
          }
          if (callStatusRef.current !== "connected") {
            setCallStatus("negotiating");
            setStatusText("Đang thiết lập kết nối...");
          }

          if (isCreatingOfferRef.current) return;
          isCreatingOfferRef.current = true;
          try {
            const pc = await getOrCreatePeerConnection();
            const offer = await pc.createOffer({
              offerToReceiveAudio: true,
              offerToReceiveVideo: true,
            });
            await pc.setLocalDescription(offer);

            await sendSignal({
              type: "offer",
              callId,
              conversationId,
              from: currentUid || "",
              description: pc.localDescription?.toJSON(),
            });
          } finally {
            isCreatingOfferRef.current = false;
          }
          return;
        }

        if (signal.type === "offer" && signal.description) {
          // Peer receives offer: create answer while keeping status negotiating until ICE connects
          hasRemoteOfferRef.current = true;
          if (joinIntervalRef.current) {
            window.clearInterval(joinIntervalRef.current);
            joinIntervalRef.current = null;
          }
          if (callStatusRef.current !== "connected") {
            setCallStatus("negotiating");
            setStatusText("Đang thiết lập kết nối...");
          }

          const pc = await getOrCreatePeerConnection();
          if (pc.signalingState !== "stable" && pc.signalingState !== "have-local-offer") {
            try {
              await Promise.all([
                pc.setLocalDescription({ type: "rollback" }),
                pc.setRemoteDescription(signal.description),
              ]);
            } catch {
              await pc.setRemoteDescription(signal.description);
            }
          } else {
            await pc.setRemoteDescription(signal.description);
          }

          await flushIceCandidates(pc);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);

          await sendSignal({
            type: "answer",
            callId,
            conversationId,
            from: currentUid || "",
            description: pc.localDescription?.toJSON(),
          });
          return;
        }

        if (signal.type === "answer" && signal.description) {
          const pc = peerConnectionRef.current;
          if (pc && pc.signalingState === "have-local-offer") {
            await pc.setRemoteDescription(signal.description);
            await flushIceCandidates(pc);
            if (pc.connectionState === "connected" || pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed") {
              stopAllRingingRef.current();
              setCallStatus("connected");
              setStatusText("Đã kết nối");
            }
          }
          return;
        }

        if (signal.type === "ice" && signal.candidate) {
          const pc = peerConnectionRef.current;
          if (pc && pc.remoteDescription) {
            try {
              await pc.addIceCandidate(signal.candidate);
            } catch {
              // Ignore late candidate
            }
          } else {
            queuedCandidatesRef.current.push(signal.candidate);
          }
          return;
        }

        if (signal.type === "reject" || signal.type === "busy") {
          stopAllRingingRef.current();
          handleCloseRef.current(signal.type === "busy" ? "Người nhận đang bận" : "Cuộc gọi bị từ chối");
          return;
        }

        if (signal.type === "end" || signal.type === "leave") {
          stopAllRingingRef.current();
          handleCloseRef.current("Cuộc gọi đã kết thúc");
        }
      })().catch(() => {
        // Ignore internal signal handling errors to prevent crash
      });
    });

    // Subscribe to channel
    channel.subscribe(async (status) => {
      if (!active || callEndedRef.current) return;

      if (status === "SUBSCRIBED") {
        // Fetch TURN credentials
        try {
          const turnRes = await fetch("/api/calls/turn-credentials", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ conversationId }),
          });
          if (turnRes.ok) {
            const { iceServers } = (await turnRes.json()) as { iceServers: RTCIceServer[] };
            if (iceServers && iceServers.length > 0) {
              iceServersRef.current = [...DEFAULT_ICE_SERVERS, ...iceServers];
            }
          }
        } catch {
          // STUN fallback
        }

        // Get local media (enable camera on video call, falling back to audio-only if unavailable/denied)
        const acquireMedia = async (): Promise<MediaStream | null> => {
          let stream: MediaStream;
          if (initialMedia === "video") {
            try {
              stream = await navigator.mediaDevices.getUserMedia({
                audio: true,
                video: { facingMode: "user" },
              });
              if (active) setIsCameraOff(false);
            } catch (videoErr) {
              const deniedCamera =
                videoErr instanceof DOMException &&
                (videoErr.name === "NotAllowedError" || videoErr.name === "PermissionDeniedError");
              showToastRef.current(
                deniedCamera
                  ? "Không có quyền truy cập camera, đang tiếp tục bằng cuộc gọi thoại."
                  : "Không tìm thấy hoặc không mở được camera, đang tiếp tục bằng cuộc gọi thoại.",
                "video-off",
                true,
              );
              stream = await navigator.mediaDevices.getUserMedia({
                audio: true,
                video: false,
              });
              if (active) setIsCameraOff(true);
            }
          } else {
            stream = await navigator.mediaDevices.getUserMedia({
              audio: true,
              video: false,
            });
            if (active) setIsCameraOff(true);
          }

          if (!active || callEndedRef.current) {
            stream.getTracks().forEach((track) => track.stop());
            return null;
          }

          localStreamRef.current = stream;
          setLocalStream(stream);
          return stream;
        };

        try {
          const mediaPromise = acquireMedia();
          localMediaReadyRef.current = mediaPromise;
          const stream = await mediaPromise;
          if (!stream) return;

          if (roleRef.current === "caller") {
            setStatusText("Đang gọi...");
            // Start outgoing ringing tone
            stopRingRef.current = startOutgoingRing();

            const broadcastInvite = async () => {
              if (callEndedRef.current || callStatusRef.current === "connected" || callStatusRef.current === "negotiating") return;
              const invitePayload: CallSignal = {
                type: "invite",
                callId,
                conversationId,
                from: currentUserRef.current?.id || callerId,
                to: remoteUserIdRef.current ?? undefined,
                media: initialMedia,
                name: currentUserRef.current?.display_name || callerName || "Người dùng Haloo",
                avatar: currentUserRef.current?.avatar_url || callerAvatar || null,
              };

              // 1. Send to room channel
              await sendSignal(invitePayload);

              // 2. Also send directly to callee's personal user channel to ring PC or phone!
              if (userChannelRef.current) {
                try {
                  await userChannelRef.current.send({
                    type: "broadcast",
                    event: "signal",
                    payload: invitePayload,
                  });
                } catch {
                  // ignore
                }
              }
            };

            await broadcastInvite();

            // Resend invite pulse every 2.5 seconds until answered
            ringIntervalRef.current = window.setInterval(() => {
              if (callStatusRef.current === "connected" || callStatusRef.current === "negotiating" || callEndedRef.current) {
                if (ringIntervalRef.current) {
                  window.clearInterval(ringIntervalRef.current);
                  ringIntervalRef.current = null;
                }
                return;
              }
              void broadcastInvite();
            }, 2500);

            // Timeout after 45 seconds if no answer
            callTimeoutRef.current = window.setTimeout(() => {
              stopAllRingingRef.current();
              handleCloseRef.current("Người nhận không trả lời");
            }, 45000);
          } else {
            setStatusText("Đang kết nối...");
            // Callee sends join signal immediately and retries until offer arrives or connected
            const broadcastJoin = async () => {
              if (callEndedRef.current || callStatusRef.current === "connected" || hasRemoteOfferRef.current) return;
              await sendSignal({
                type: "join",
                callId,
                conversationId,
                from: currentUserRef.current?.id || callerId,
              });
            };

            await broadcastJoin();

            joinIntervalRef.current = window.setInterval(() => {
              if (callStatusRef.current === "connected" || hasRemoteOfferRef.current || callEndedRef.current) {
                if (joinIntervalRef.current) {
                  window.clearInterval(joinIntervalRef.current);
                  joinIntervalRef.current = null;
                }
                return;
              }
              void broadcastJoin();
            }, 1500);
          }
        } catch (mediaErr) {
          showToastRef.current(
            mediaErr instanceof DOMException && mediaErr.name === "NotAllowedError"
              ? "Vui lòng cho phép quyền truy cập Micro để đàm thoại."
              : "Không thể mở micro thiết bị.",
            "mic-off",
            true,
          );
        }
      }
    });

    return () => {
      active = false;
      stopAllRingingRef.current();
      client.removeChannel(channel);
      channelRef.current = null;
      sendSignalRef.current = null;
    };
  }, [client, conversationId, callId, initialMedia, callerId, callerName, callerAvatar]);

  // Toggle Microphone
  const toggleMicrophone = useCallback(() => {
    const nextMuted = !isMuted;
    localStreamRef.current?.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted;
    });
    setIsMuted(nextMuted);
    showToast(nextMuted ? "Đã tắt micrô" : "Đã bật micrô", nextMuted ? "mic-off" : "mic");
  }, [isMuted, showToast]);

  // Toggle Camera
  const toggleCamera = useCallback(async () => {
    const pc = peerConnectionRef.current;
    if (isCameraOff) {
      try {
        const stream = localStreamRef.current;
        let videoTrack = stream?.getVideoTracks()[0];
        if (!videoTrack) {
          const videoStream = await navigator.mediaDevices.getUserMedia({ video: true });
          videoTrack = videoStream.getVideoTracks()[0];
          if (stream && videoTrack) {
            stream.addTrack(videoTrack);
          } else {
            localStreamRef.current = videoStream;
            setLocalStream(videoStream);
          }
        } else {
          videoTrack.enabled = true;
        }

        if (videoTrack && pc && !screenStreamRef.current) {
          const videoSender =
            pc.getTransceivers().find((t) => t.receiver.track.kind === "video")?.sender ??
            pc.getSenders().find((s) => s.track?.kind === "video");
          if (videoSender) {
            await videoSender.replaceTrack(videoTrack);
          } else if (stream) {
            pc.addTrack(videoTrack, stream);
          }
          try {
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            await sendSignalRef.current?.({
              type: "offer",
              callId,
              conversationId,
              from: currentUserRef.current?.id || callerId,
              description: pc.localDescription?.toJSON(),
            });
          } catch {
            // Ignore renegotiation error
          }
        }
        setIsCameraOff(false);
        showToast("Đã bật camera", "video");
      } catch {
        showToast("Không thể bật camera. Vui lòng kiểm tra quyền thiết bị.", "video-off", true);
      }
    } else {
      localStreamRef.current?.getVideoTracks().forEach((t) => {
        t.enabled = false;
      });
      if (pc && !screenStreamRef.current) {
        const videoSender =
          pc.getTransceivers().find((t) => t.receiver.track.kind === "video")?.sender ??
          pc.getSenders().find((s) => s.track?.kind === "video");
        if (videoSender) {
          void videoSender.replaceTrack(null);
        }
      }
      setIsCameraOff(true);
      showToast("Đã tắt camera", "video-off");
    }
  }, [callId, callerId, conversationId, isCameraOff, showToast]);

  const switchCamera = useCallback(async () => {
    if (isCameraOff) return;
    const nextFacingMode: "user" | "environment" =
      cameraFacingMode === "user" ? "environment" : "user";
    try {
      const nextStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: nextFacingMode } },
      });
      const nextTrack = nextStream.getVideoTracks()[0];
      if (!nextTrack) return;

      const stream = localStreamRef.current;
      if (stream) {
        stream.getVideoTracks().forEach((oldTrack) => {
          oldTrack.stop();
          stream.removeTrack(oldTrack);
        });
        stream.addTrack(nextTrack);
        setLocalStream(new MediaStream(stream.getTracks()));
      }

      const pc = peerConnectionRef.current;
      if (pc && !screenStreamRef.current) {
        const videoSender =
          pc.getTransceivers().find((t) => t.receiver.track.kind === "video")?.sender ??
          pc.getSenders().find((s) => s.track?.kind === "video");
        if (videoSender) {
          await videoSender.replaceTrack(nextTrack);
        }
      }
      setCameraFacingMode(nextFacingMode);
      showToast(nextFacingMode === "environment" ? "Đã chuyển sang camera sau" : "Đã chuyển sang camera trước", "camera");
    } catch {
      showToast("Thiết bị không hỗ trợ đổi camera.", "camera", true);
    }
  }, [cameraFacingMode, isCameraOff, showToast]);

  // Toggle Screen Share
  const stopScreenShare = useCallback(async () => {
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    setScreenStream(null);
    const pc = peerConnectionRef.current;
    if (pc) {
      const videoSender =
        pc.getTransceivers().find((t) => t.receiver.track.kind === "video")?.sender ??
        pc.getSenders().find((s) => s.track?.kind === "video");
      if (videoSender) {
        const cameraTrack = !isCameraOff ? localStreamRef.current?.getVideoTracks()[0] ?? null : null;
        await videoSender.replaceTrack(cameraTrack);
      }
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await sendSignalRef.current?.({
          type: "offer",
          callId,
          conversationId,
          from: currentUserRef.current?.id || callerId,
          description: pc.localDescription?.toJSON(),
        });
      } catch {
        // ignore
      }
    }
    showToast("Đã dừng chia sẻ màn hình", "screen-share");
  }, [callId, callerId, conversationId, isCameraOff, showToast]);

  const toggleScreenShare = useCallback(async () => {
    if (screenStreamRef.current) {
      void stopScreenShare();
      return;
    }

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getDisplayMedia !== "function"
    ) {
      showToast("Thiết bị hoặc trình duyệt này không hỗ trợ chia sẻ màn hình.", "screen-share", true);
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      const videoTrack = displayStream.getVideoTracks()[0];
      if (!videoTrack) return;

      screenStreamRef.current = displayStream;
      setScreenStream(displayStream);
      showToast("Bạn đang chia sẻ màn hình", "screen-share");

      videoTrack.onended = () => {
        void stopScreenShare();
      };

      const pc = peerConnectionRef.current;
      if (pc) {
        const videoSender =
          pc.getTransceivers().find((t) => t.receiver.track.kind === "video")?.sender ??
          pc.getSenders().find((s) => s.track?.kind === "video");
        if (videoSender) {
          await videoSender.replaceTrack(videoTrack);
        } else {
          pc.addTrack(videoTrack, displayStream);
        }

        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          await sendSignalRef.current?.({
            type: "offer",
            callId,
            conversationId,
            from: currentUserRef.current?.id || callerId,
            description: pc.localDescription?.toJSON(),
          });
        } catch {
          // ignore
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "NotAllowedError") return;
      showToast("Không thể chia sẻ màn hình trên thiết bị này.", "screen-share", true);
    }
  }, [callId, callerId, conversationId, stopScreenShare, showToast]);

  useEffect(() => {
    const streams = Object.values(remoteStreams);
    const computeActive = () =>
      streams.some((stream) =>
        stream.getVideoTracks().some((track) => track.readyState === "live" && track.enabled && !track.muted),
      );
    const syncRemoteVideo = () => {
      setHasRemoteVideo(computeActive());
    };
    const frameId = window.requestAnimationFrame(syncRemoteVideo);
    const cleanups: Array<() => void> = [];
    for (const stream of streams) {
      const bindTrack = (track: MediaStreamTrack) => {
        track.addEventListener("unmute", syncRemoteVideo);
        track.addEventListener("mute", syncRemoteVideo);
        track.addEventListener("ended", syncRemoteVideo);
        cleanups.push(() => {
          track.removeEventListener("unmute", syncRemoteVideo);
          track.removeEventListener("mute", syncRemoteVideo);
          track.removeEventListener("ended", syncRemoteVideo);
        });
      };
      stream.getVideoTracks().forEach(bindTrack);
      const onAddTrack = (event: MediaStreamTrackEvent) => {
        if (event.track.kind === "video") bindTrack(event.track);
        syncRemoteVideo();
      };
      stream.addEventListener("addtrack", onAddTrack);
      stream.addEventListener("removetrack", syncRemoteVideo);
      cleanups.push(() => {
        stream.removeEventListener("addtrack", onAddTrack);
        stream.removeEventListener("removetrack", syncRemoteVideo);
      });
    }
    return () => {
      window.cancelAnimationFrame(frameId);
      cleanups.forEach((cleanup) => cleanup());
    };
  }, [remoteStreams]);

  return (
    <div className="fixed inset-0 h-[100dvh] max-h-[100dvh] w-full flex flex-col justify-between overflow-hidden bg-black text-white select-none">
      {/* Top Header: Caller Profile (Left) & Controls (Right) */}
      <header className="flex shrink-0 items-center justify-between px-3 sm:px-6 pt-[max(0.75rem,env(safe-area-inset-top))] pb-1 sm:pb-3">
        {/* Left: Current User Profile & Encrypted Indicator */}
        <div className="flex items-center gap-2.5 sm:gap-3">
          <ProfileAvatar
            className="size-8 sm:size-10 shrink-0 text-xs sm:text-sm ring-1 ring-white/10"
            profile={currentUser ?? { id: "user", username: null, display_name: "Bạn", avatar_url: null }}
          />
          <div className="min-w-0">
            <p className="truncate text-xs sm:text-sm font-semibold text-white tracking-tight">
              {currentUser?.display_name || "Bạn"}
            </p>
            <div className="flex items-center gap-1.5 text-[11px] sm:text-xs text-[#a8adb4]">
              <Icon className="size-3 shrink-0 text-[#a8adb4]" name="lock" />
              <span><LocalizedText text={"Được mã hóa đầu cuối"} /></span>
            </div>
          </div>
        </div>

        {/* Right: Fullscreen toggle & More options button */}
        <div className="flex items-center gap-1 sm:gap-2">
          <button
            aria-label={isFullscreen ? "Thu nhỏ màn hình" : "Toàn màn hình"}
            className="relative grid size-8 sm:size-9 shrink-0 place-items-center rounded-full text-white/80 transition-colors hover:bg-white/10 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            data-tooltip={isFullscreen ? "Thu nhỏ" : "Toàn màn hình"}
            data-tooltip-pos="bottom"
            data-tooltip-align="right"
            onClick={() => void toggleFullscreen()}
            type="button"
          >
            <Icon className="size-4" name={isFullscreen ? "minimize" : "maximize"} />
          </button>

          <button
            aria-label={translateCurrentUiText("Tùy chọn cuộc gọi")}
            className="relative grid size-8 sm:size-9 shrink-0 place-items-center rounded-full text-white/80 transition-colors hover:bg-white/10 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            data-tooltip={translateCurrentUiText("Tùy chọn khác")}
            data-tooltip-pos="bottom"
            data-tooltip-align="right"
            onClick={() => {
              showToast("Các tùy chọn cài đặt nâng cao sẽ sớm được bổ sung.", "more");
            }}
            type="button"
          >
            <Icon className="size-5" name="more" />
          </button>
        </div>
      </header>

      {/* Floating Toast Notification Container (Top Right - Messenger style) */}
      <div className="fixed top-12 sm:top-16 right-3 sm:right-6 z-50 flex flex-col items-end gap-2 max-w-[calc(100vw-1.5rem)] sm:max-w-sm pointer-events-none">
        {toasts.map((toast) => (
          <div
            className="pointer-events-auto flex items-center gap-2.5 sm:gap-3 rounded-2xl bg-[#242526]/95 backdrop-blur-md px-3 sm:px-4 py-2 sm:py-2.5 text-xs text-[#e4e6eb] border border-white/10 shadow-2xl transition-all duration-300 animate-in fade-in slide-in-from-top-2"
            key={toast.id}
          >
            <Icon
              className={`size-4 shrink-0 ${toast.isError ? "text-red-400" : "text-[#2e89ff]"}`}
              name={toast.icon}
            />
            <span className="font-medium leading-relaxed"><LocalizedText text={toast.message} /></span>
            <button
              aria-label={translateCurrentUiText("Đóng thông báo")}
              className="ml-1 text-white/50 hover:text-white transition-colors"
              onClick={() => dismissToast(toast.id)}
              type="button"
            >
              <Icon className="size-3" name="close" />
            </button>
          </div>
        ))}
      </div>

      {/* Main Canvas: Avatar & Name or Active Video */}
      <main className="relative flex min-h-0 flex-1 flex-col items-center justify-center p-3 sm:p-6 my-auto">
        {screenStream ? (
          <div className="relative flex max-h-[70vh] w-full max-w-5xl items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-black shadow-2xl">
            <video
              autoPlay
              className="max-h-[70vh] w-auto max-w-full object-contain"
              muted
              playsInline
              ref={(el) => {
                if (el && el.srcObject !== screenStream) el.srcObject = screenStream;
              }}
            />
            <div className="absolute bottom-3 left-3 flex items-center gap-2 rounded-lg bg-black/70 px-3 py-1.5 text-xs text-white backdrop-blur-md">
              <Icon className="size-4 text-[var(--accent)]" name="screen-share" />
              <span><LocalizedText text={"Bạn đang chia sẻ màn hình"} /></span>
            </div>
          </div>
        ) : hasRemoteVideo ? (
          <div className="relative flex max-h-[70vh] w-full max-w-5xl items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-black shadow-2xl">
            {Object.entries(remoteStreams).map(([id, stream]) => (
              <video
                autoPlay
                className="max-h-[70vh] w-auto max-w-full object-contain"
                key={id}
                muted
                playsInline
                ref={(el) => {
                  if (el && el.srcObject !== stream) el.srcObject = stream;
                }}
              />
            ))}
            <div className="absolute left-3 top-3 flex items-center gap-2 rounded-full bg-black/65 px-3 py-1 text-xs text-white backdrop-blur-md">
              <span
                className={`size-2 rounded-full ${callStatus === "connected" ? "bg-emerald-400" : "bg-amber-400 animate-pulse"}`}
              />
              <span className="max-w-36 truncate font-medium">
                {remoteUser?.display_name || translateCurrentUiText("Đoạn chat")}
              </span>
              <span className="tabular-nums text-white/75">
                {callStatus === "connected" ? elapsedLabel : <LocalizedText text={statusText} />}
              </span>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center text-center">
            {/* Pulsing Avatar Halo while Calling */}
            <div className="relative flex items-center justify-center">
              {callStatus !== "connected" && callStatus !== "ended" ? (
                <>
                  <div className="absolute size-32 sm:size-48 md:size-56 rounded-full bg-blue-500/15 animate-ping" />
                  <div className="absolute size-28 sm:size-44 md:size-52 rounded-full border border-blue-500/30 animate-pulse" />
                </>
              ) : null}
              <ProfileAvatar
                className="size-28 sm:size-40 md:size-48 text-3xl sm:text-5xl rounded-full shadow-2xl ring-2 ring-white/10 relative z-10"
                profile={
                  remoteUser ?? { id: "remote", username: null, display_name: "Đoạn chat", avatar_url: null }
                }
              />
            </div>
            <h2 className="mt-3 sm:mt-5 text-xl sm:text-3xl font-semibold text-white tracking-tight">
              {remoteUser?.display_name || translateCurrentUiText("Đoạn chat")}
            </h2>
            <p className="mt-1.5 sm:mt-2 text-xs sm:text-sm text-[#999999]" role="status">
              {callStatus === "connected" ? elapsedLabel : <LocalizedText text={statusText} />}
            </p>
          </div>
        )}

        {/* Local Video PiP Tile (when Camera is enabled) */}
        {!isCameraOff && localStream ? (
          <div className="fixed bottom-24 right-3 sm:bottom-28 sm:right-6 z-40 h-32 w-24 sm:h-44 sm:w-32 overflow-hidden rounded-2xl border border-white/20 bg-[#1e1e1e] shadow-2xl">
            <video
              autoPlay
              className="h-full w-full object-cover scale-x-[-1]"
              muted
              playsInline
              ref={(el) => {
                if (el && el.srcObject !== localStream) el.srcObject = localStream;
              }}
            />
            <div className="absolute bottom-1.5 left-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white/90 backdrop-blur-sm">
              Bạn
            </div>
            <button
              aria-label="Đổi camera trước/sau"
              className="absolute right-1.5 top-1.5 grid size-7 place-items-center rounded-full bg-black/60 text-white/90 backdrop-blur-sm transition-colors hover:bg-black/80"
              onClick={() => void switchCamera()}
              title="Đổi camera"
              type="button"
            >
              <Icon className="size-3.5" name="camera" />
            </button>
          </div>
        ) : null}

        {/* Remote Audio playback */}
        {Object.entries(remoteStreams).map(([id, stream]) => (
          <RemoteAudio key={id} stream={stream} />
        ))}
      </main>

      {/* Bottom Footer Controls */}
      <footer className="flex shrink-0 flex-col items-center gap-2.5 sm:gap-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-1 px-3">
        <div className="flex items-center justify-center gap-2.5 sm:gap-6">
          {/* Button 1: Share screen */}
          <button
            aria-label={isScreenSharing ? "Dừng chia sẻ màn hình" : "Chia sẻ màn hình"}
            className={`relative grid size-11 sm:size-14 place-items-center rounded-full transition-all active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
              isScreenSharing
                ? "bg-[var(--accent)] text-white hover:bg-[var(--accent-strong)]"
                : "bg-[#3a3b3c] text-white hover:bg-[#4e4f50]"
            }`}
            data-tooltip={isScreenSharing ? "Dừng chia sẻ màn hình" : "Chia sẻ màn hình"}
            data-tooltip-pos="top"
            onClick={() => void toggleScreenShare()}
            type="button"
          >
            <Icon className="size-5 sm:size-6" name="screen-share" />
          </button>

          {/* Button 2: Add person */}
          <button
            aria-label={translateCurrentUiText("Thêm người")}
            className="relative grid size-11 sm:size-14 place-items-center rounded-full bg-[#3a3b3c] text-white transition-all hover:bg-[#4e4f50] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            data-tooltip={translateCurrentUiText("Thêm người")}
            data-tooltip-pos="top"
            onClick={() => {
              showToast("Tính năng thêm người vào cuộc gọi sẽ sớm được bổ sung.", "user-plus");
            }}
            type="button"
          >
            <Icon className="size-5 sm:size-6" name="user-plus" />
          </button>

          {/* Button 3: Camera (Default off) */}
          <button
            aria-label={isCameraOff ? "Bật camera" : "Tắt camera"}
            aria-pressed={!isCameraOff}
            className={`relative grid size-11 sm:size-14 place-items-center rounded-full transition-all active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
              isCameraOff
                ? "bg-[#3a3b3c] text-white hover:bg-[#4e4f50]"
                : "bg-white text-black hover:bg-white/90"
            }`}
            data-tooltip={isCameraOff ? "Bật camera" : "Tắt camera"}
            data-tooltip-pos="top"
            onClick={() => void toggleCamera()}
            type="button"
          >
            <Icon className="size-5 sm:size-6" name={isCameraOff ? "video-off" : "video"} />
          </button>

          {/* Button 4: Microphone */}
          <button
            aria-label={isMuted ? "Bật micro" : "Tắt micro"}
            aria-pressed={!isMuted}
            className={`relative grid size-11 sm:size-14 place-items-center rounded-full transition-all active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
              isMuted
                ? "bg-[#3a3b3c] text-[#ff6b6b] hover:bg-[#4e4f50]"
                : "bg-[#3a3b3c] text-white hover:bg-[#4e4f50]"
            }`}
            data-tooltip={isMuted ? "Bật micro" : "Tắt micro"}
            data-tooltip-pos="top"
            onClick={toggleMicrophone}
            type="button"
          >
            <Icon className="size-5 sm:size-6" name={isMuted ? "mic-off" : "mic"} />
          </button>
        </div>

        {/* Centered Red End Call Button */}
        <div className="flex justify-center pt-0.5">
          <button
            aria-label={translateCurrentUiText("Kết thúc cuộc gọi")}
            className="relative grid size-13 sm:size-16 place-items-center rounded-full bg-[#ff3b30] text-white shadow-xl transition-all hover:bg-[#e0352b] hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            data-tooltip={translateCurrentUiText("Kết thúc cuộc gọi")}
            data-tooltip-pos="top"
            onClick={() => void endCall()}
            type="button"
          >
            <Icon className="size-6 sm:size-7 rotate-[135deg]" name="phone" />
          </button>
        </div>
      </footer>
    </div>
  );
}

export default function CallPage() {
  return (
    <Suspense
      fallback={
        <div className="fixed inset-0 flex h-[100dvh] w-screen items-center justify-center bg-black text-white">
          <p className="text-sm text-white/70"><LocalizedText text={"Đang khởi tạo cuộc gọi..."} /></p>
        </div>
      }
    >
      <CallScreenContent />
    </Suspense>
  );
}
