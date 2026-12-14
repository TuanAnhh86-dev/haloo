"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  CALL_RING_TIMEOUT_MS,
  MAX_GROUP_CALL_PARTICIPANTS,
  type ActiveCallSession,
  type CallLifecycleStatus,
  type CallMedia,
  type CallParticipantInfo,
  type CallSignalPayload,
  type PeerMediaState,
} from "@/lib/call/call-types";
import { fetchIceServers, getDefaultIceServers } from "@/lib/call/ice-config";
import { buildCanonicalCallSummary, persistCallLog } from "@/lib/call/call-summary";
import { startOutgoingRing, stopAllCallRingtones } from "@/lib/call/call-audio";
import {
  acquireCallSignalChannel,
  clearActiveTabCallLock,
  sendOneOffBroadcast,
  setActiveTabCallLock,
  type SharedCallChannelHandle,
} from "@/lib/call/realtime-helpers";
import type { IconName } from "@/components/chat/shared/chat-icons";
import type { SupabaseBrowserClient } from "@/lib/supabase/client";

export type RemotePeerView = {
  peerId: string;
  displayName: string;
  avatarUrl: string | null;
  stream: MediaStream | null;
  mediaState: PeerMediaState;
  connectionState: string;
};

export type CallNoticeToast = {
  id: string;
  icon: IconName;
  message: string;
  isError?: boolean;
};

type PeerRuntime = {
  peerId: string;
  pc: RTCPeerConnection;
  remoteStream: MediaStream;
  queuedCandidates: RTCIceCandidateInit[];
  makingOffer: boolean;
  ignoreOffer: boolean;
  disconnectTimer: number | null;
  mediaState: PeerMediaState;
  connectionState: string;
};

const AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

function stopStreamTracks(stream: MediaStream | null) {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.enabled = false;
      track.stop();
    } catch {
      // Ignore already stopped tracks.
    }
  }
}

function getCameraErrorMessage(err: unknown, context: "init" | "enable" | "flip"): string {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return context === "init"
      ? "Không có quyền truy cập camera, đang tiếp tục bằng cuộc gọi thoại."
      : "Bạn chưa cấp quyền sử dụng camera cho trình duyệt.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "Camera đang được ứng dụng khác sử dụng.";
  }
  if (context === "flip") {
    return "Thiết bị này chỉ có một camera hoặc không chuyển được camera.";
  }
  return context === "init"
    ? "Không tìm thấy hoặc không mở được camera, đang tiếp tục bằng cuộc gọi thoại."
    : "Không tìm thấy thiết bị camera.";
}

function getMicErrorMessage(err: unknown): string {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "Bạn chưa cấp quyền micro. Hãy bật quyền micro trong cài đặt trình duyệt rồi thử lại.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "Không tìm thấy micro trên thiết bị của bạn.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "Micro đang được ứng dụng hoặc tab khác sử dụng.";
  }
  return "Không thể truy cập micro. Hãy kiểm tra thiết bị của bạn.";
}

export function useWebRtcCall({
  session,
  supabase,
  onFinished,
}: {
  session: ActiveCallSession | null;
  supabase: SupabaseBrowserClient | null;
  onFinished: (result: { callId: string; statusMessage?: string }) => void;
}) {
  const [status, setStatus] = useState<CallLifecycleStatus>("idle");
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remotePeers, setRemotePeers] = useState<RemotePeerView[]>([]);
  const [isMicMuted, setIsMicMuted] = useState(false);
  const [isCameraOff, setIsCameraOff] = useState(true);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [facingMode, setFacingMode] = useState<"user" | "environment">("user");
  const [toasts, setToasts] = useState<CallNoticeToast[]>([]);

  const statusRef = useRef<CallLifecycleStatus>("idle");
  const sessionRef = useRef<ActiveCallSession | null>(null);
  const onFinishedRef = useRef(onFinished);
  const callEndedRef = useRef(false);
  const hasConnectedRef = useRef(false);
  const logPersistedRef = useRef(false);
  const elapsedSecondsRef = useRef(0);

  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef<Map<string, PeerRuntime>>(new Map());
  const pendingIceServersRef = useRef<RTCIceServer[]>(getDefaultIceServers());
  const mediaInitPromiseRef = useRef<Promise<MediaStream | null> | null>(null);

  const localMediaStateRef = useRef<PeerMediaState>({
    audioEnabled: true,
    videoEnabled: false,
    screenSharing: false,
  });
  const wasCameraOnBeforeShareRef = useRef(false);
  const facingModeRef = useRef<"user" | "environment">("user");

  const chatChannelHandleRef = useRef<SharedCallChannelHandle | null>(null);
  const stopRingRef = useRef<(() => void) | null>(null);
  const ringTimeoutRef = useRef<number | null>(null);
  const inviteRetryTimerRef = useRef<number | null>(null);
  const acceptRetryTimerRef = useRef<number | null>(null);
  const durationTimerRef = useRef<number | null>(null);
  const lockHeartbeatRef = useRef<number | null>(null);

  useEffect(() => {
    onFinishedRef.current = onFinished;
  }, [onFinished]);

  const setLifecycleStatus = useCallback((next: CallLifecycleStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const showToast = useCallback(
    (message: string, icon: IconName = "alert", isError = false) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.filter((t) => t.icon !== icon), { id, icon, message, isError }].slice(-3));
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 3600);
    },
    [],
  );

  const findParticipantMeta = useCallback((peerId: string): CallParticipantInfo => {
    const active = sessionRef.current;
    const matched = active?.participants.find((item) => item.id === peerId);
    if (matched) return matched;
    return { id: peerId, displayName: "Người dùng Haloo", avatarUrl: null };
  }, []);

  const syncRemotePeersState = useCallback(() => {
    const list: RemotePeerView[] = [];
    for (const entry of peersRef.current.values()) {
      const meta = findParticipantMeta(entry.peerId);
      list.push({
        peerId: entry.peerId,
        displayName: meta.displayName,
        avatarUrl: meta.avatarUrl,
        stream: entry.remoteStream,
        mediaState: { ...entry.mediaState },
        connectionState: entry.connectionState,
      });
    }
    setRemotePeers(list);
  }, [findParticipantMeta]);

  const stopRingtone = useCallback(() => {
    if (stopRingRef.current) {
      stopRingRef.current();
      stopRingRef.current = null;
    }
    stopAllCallRingtones();
  }, []);

  const clearAllTimers = useCallback(() => {
    stopRingtone();
    if (ringTimeoutRef.current !== null) {
      window.clearTimeout(ringTimeoutRef.current);
      ringTimeoutRef.current = null;
    }
    if (inviteRetryTimerRef.current !== null) {
      window.clearInterval(inviteRetryTimerRef.current);
      inviteRetryTimerRef.current = null;
    }
    if (acceptRetryTimerRef.current !== null) {
      window.clearInterval(acceptRetryTimerRef.current);
      acceptRetryTimerRef.current = null;
    }
    if (durationTimerRef.current !== null) {
      window.clearInterval(durationTimerRef.current);
      durationTimerRef.current = null;
    }
    if (lockHeartbeatRef.current !== null) {
      window.clearInterval(lockHeartbeatRef.current);
      lockHeartbeatRef.current = null;
    }
    for (const peer of peersRef.current.values()) {
      if (peer.disconnectTimer !== null) {
        window.clearTimeout(peer.disconnectTimer);
        peer.disconnectTimer = null;
      }
    }
  }, [stopRingtone]);

  const sendSignal = useCallback(
    async (payload: Omit<CallSignalPayload, "callId" | "conversationId" | "from">) => {
      const active = sessionRef.current;
      const channelHandle = chatChannelHandleRef.current;
      if (!active || !channelHandle) return;
      try {
        await channelHandle.send({
          ...payload,
          callId: active.callId,
          conversationId: active.conversationId,
          from: active.currentUserId,
        });
      } catch {
        // Channel may already be torn down on hangup.
      }
    },
    [],
  );

  const broadcastMediaState = useCallback(() => {
    void sendSignal({
      type: "media-state",
      mediaState: { ...localMediaStateRef.current },
    });
  }, [sendSignal]);

  const teardownExternalResources = useCallback(() => {
    clearAllTimers();

    for (const entry of peersRef.current.values()) {
      try {
        entry.pc.ontrack = null;
        entry.pc.onicecandidate = null;
        entry.pc.onnegotiationneeded = null;
        entry.pc.oniceconnectionstatechange = null;
        entry.pc.onconnectionstatechange = null;
        entry.pc.close();
      } catch {
        // Ignore PC close errors.
      }
    }
    peersRef.current.clear();

    stopStreamTracks(localStreamRef.current);
    localStreamRef.current = null;

    stopStreamTracks(screenStreamRef.current);
    screenStreamRef.current = null;

    const active = sessionRef.current;
    if (active) {
      clearActiveTabCallLock(active.currentUserId, active.callId);
    }

    const channelHandle = chatChannelHandleRef.current;
    chatChannelHandleRef.current = null;
    channelHandle?.release();
  }, [clearAllTimers]);

  const cleanupAllResources = useCallback(() => {
    teardownExternalResources();
    setRemotePeers([]);
    setLocalStream(null);
    setIsScreenSharing(false);
  }, [teardownExternalResources]);

  const persistSummaryOnce = useCallback(
    async (
      reason?: "missed" | "rejected" | "busy" | "ended" | "cancelled",
      keepalive = false,
      snapshot?: { wasConnected: boolean; elapsedSeconds: number },
    ) => {
      const active = sessionRef.current;
      if (!active || logPersistedRef.current) return;
      const connected = snapshot?.wasConnected ?? hasConnectedRef.current;
      const duration = snapshot?.elapsedSeconds ?? elapsedSecondsRef.current;
      // Initiator records canonical summary (idempotent on clientMessageId = callId)
      if (active.role !== "caller" && !connected) return;
      if (active.role !== "caller") return;

      logPersistedRef.current = true;
      const summary = buildCanonicalCallSummary({
        media: active.media,
        wasConnected: connected,
        elapsedSeconds: duration,
        reason,
      });
      await persistCallLog({
        conversationId: active.conversationId,
        clientMessageId: active.callId,
        message: summary,
        keepalive,
      });
    },
    [],
  );

  const endCallInternal = useCallback(
    async (
      reason: "missed" | "rejected" | "busy" | "ended" | "cancelled",
      options?: { notifyPeers?: boolean; statusMessage?: string },
    ) => {
      stopRingtone();
      if (callEndedRef.current) return;
      callEndedRef.current = true;

      const active = sessionRef.current;
      const wasConnected = hasConnectedRef.current;
      const durationSnapshot = elapsedSecondsRef.current;
      // Detach channel handle before synchronous cleanup so cancel/leave signals flush cleanly.
      const detachedChannelHandle = chatChannelHandleRef.current;
      chatChannelHandleRef.current = null;

      setLifecycleStatus("ended");
      if (options?.statusMessage) {
        setStatusNotice(options.statusMessage);
      }

      // Silence ringtones, stop mic/cam hardware LEDs, and close WebRTC immediately.
      cleanupAllResources();

      if (active) {
        const shouldNotifyPeers = options?.notifyPeers !== false && Boolean(supabase);
        const signalType = !wasConnected && active.role === "caller" ? "cancel" : "leave";
        const recipients = active.participants.filter((p) => p.id !== active.currentUserId);

        void (async () => {
          try {
            if (shouldNotifyPeers && supabase) {
              const signalTasks: Array<Promise<unknown>> = [];
              if (detachedChannelHandle) {
                signalTasks.push(
                  detachedChannelHandle.send({
                    type: signalType,
                    reason,
                    callId: active.callId,
                    conversationId: active.conversationId,
                    from: active.currentUserId,
                  }),
                );
              }
              if (!wasConnected && active.role === "caller") {
                for (const recipient of recipients) {
                  signalTasks.push(
                    sendOneOffBroadcast(supabase, `user-call:${recipient.id}`, "call-signal", {
                      type: "cancel",
                      callId: active.callId,
                      conversationId: active.conversationId,
                      from: active.currentUserId,
                      to: recipient.id,
                    }),
                  );
                }
              }
              await Promise.allSettled(signalTasks);
            }
          } finally {
            detachedChannelHandle?.release();
          }
        })();

        void persistSummaryOnce(reason, true, {
          wasConnected,
          elapsedSeconds: durationSnapshot,
        });

        if (options?.statusMessage) {
          window.setTimeout(() => {
            onFinishedRef.current({
              callId: active.callId,
              statusMessage: options.statusMessage,
            });
          }, 1100);
        } else {
          onFinishedRef.current({ callId: active.callId });
        }
      } else {
        detachedChannelHandle?.release();
      }
    },
    [cleanupAllResources, persistSummaryOnce, setLifecycleStatus, stopRingtone, supabase],
  );

  const endCall = useCallback(() => {
    stopRingtone();
    if (callEndedRef.current) {
      const active = sessionRef.current;
      cleanupAllResources();
      if (active) {
        onFinishedRef.current({ callId: active.callId });
      }
      return;
    }
    const reason =
      !hasConnectedRef.current && sessionRef.current?.role === "caller" ? "cancelled" : "ended";
    void endCallInternal(reason, { notifyPeers: true });
  }, [cleanupAllResources, endCallInternal, stopRingtone]);

  const startDurationTimerIfNeeded = useCallback(() => {
    if (durationTimerRef.current !== null) return;
    hasConnectedRef.current = true;
    stopRingtone();
    if (ringTimeoutRef.current !== null) {
      window.clearTimeout(ringTimeoutRef.current);
      ringTimeoutRef.current = null;
    }
    if (inviteRetryTimerRef.current !== null) {
      window.clearInterval(inviteRetryTimerRef.current);
      inviteRetryTimerRef.current = null;
    }
    if (acceptRetryTimerRef.current !== null) {
      window.clearInterval(acceptRetryTimerRef.current);
      acceptRetryTimerRef.current = null;
    }
    setLifecycleStatus("connected");
    setStatusNotice(null);

    durationTimerRef.current = window.setInterval(() => {
      elapsedSecondsRef.current += 1;
      setElapsedSeconds(elapsedSecondsRef.current);
    }, 1000);
  }, [setLifecycleStatus, stopRingtone]);

  const ensureLocalMedia = useCallback(
    async (initialMedia: CallMedia): Promise<MediaStream | null> => {
      if (localStreamRef.current) return localStreamRef.current;
      if (mediaInitPromiseRef.current) return mediaInitPromiseRef.current;

      const task = (async () => {
        if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
          showToast(
            "Trình duyệt không hỗ trợ gọi thoại/video hoặc chưa chạy trên HTTPS.",
            "alert",
            true,
          );
          return null;
        }

        let acquired: MediaStream | null = null;
        let hasVideo = false;

        if (initialMedia === "video") {
          try {
            acquired = await navigator.mediaDevices.getUserMedia({
              audio: AUDIO_CONSTRAINTS,
              video: { facingMode: { ideal: facingModeRef.current } },
            });
            hasVideo = acquired.getVideoTracks().length > 0;
          } catch (videoErr) {
            showToast(getCameraErrorMessage(videoErr, "init"), "video-off", true);
          }
        }

        if (!acquired) {
          try {
            acquired = await navigator.mediaDevices.getUserMedia({
              audio: AUDIO_CONSTRAINTS,
              video: false,
            });
            hasVideo = false;
          } catch (audioErr) {
            showToast(getMicErrorMessage(audioErr), "mic-off", true);
            return null;
          }
        }

        if (callEndedRef.current) {
          stopStreamTracks(acquired);
          return null;
        }

        localStreamRef.current = acquired;
        setLocalStream(acquired);
        setIsCameraOff(!hasVideo);
        setIsMicMuted(false);
        localMediaStateRef.current = {
          audioEnabled: true,
          videoEnabled: hasVideo,
          screenSharing: false,
        };
        return acquired;
      })();

      mediaInitPromiseRef.current = task;
      try {
        return await task;
      } finally {
        mediaInitPromiseRef.current = null;
      }
    },
    [showToast],
  );

  const getOrCreatePeerConnection = useCallback(
    (peerId: string): PeerRuntime | null => {
      const existing = peersRef.current.get(peerId);
      if (existing) return existing;

      const active = sessionRef.current;
      if (!active || callEndedRef.current) return null;

      if (!active.isGroup && peersRef.current.size >= 1) return null;
      if (peersRef.current.size >= MAX_GROUP_CALL_PARTICIPANTS - 1) return null;

      const pc = new RTCPeerConnection({
        iceServers: pendingIceServersRef.current,
        iceCandidatePoolSize: 4,
      });

      const remoteStream = new MediaStream();
      const entry: PeerRuntime = {
        peerId,
        pc,
        remoteStream,
        queuedCandidates: [],
        makingOffer: false,
        ignoreOffer: false,
        disconnectTimer: null,
        mediaState: {
          audioEnabled: true,
          videoEnabled: active.media === "video",
          screenSharing: false,
        },
        connectionState: "connecting",
      };

      const activeStream = localStreamRef.current;
      if (activeStream && activeStream.getTracks().length > 0) {
        const audioTrack = activeStream.getAudioTracks()[0];
        if (audioTrack) {
          pc.addTrack(audioTrack, activeStream);
        } else {
          pc.addTransceiver("audio", { direction: "recvonly" });
        }
        const screenTrack = screenStreamRef.current?.getVideoTracks()[0];
        const videoTrack = screenTrack ?? activeStream.getVideoTracks()[0];
        if (videoTrack) {
          pc.addTrack(videoTrack, activeStream);
        } else if (active.media === "video") {
          pc.addTransceiver("video", { direction: "recvonly" });
        }
      } else {
        pc.addTransceiver("audio", { direction: "recvonly" });
        if (active.media === "video") {
          pc.addTransceiver("video", { direction: "recvonly" });
        }
      }

      pc.ontrack = (event) => {
        const tracks = event.streams[0]?.getTracks() ?? [event.track];
        for (const track of tracks) {
          const alreadyAdded = entry.remoteStream.getTracks().some((item) => item.id === track.id);
          if (!alreadyAdded) {
            entry.remoteStream.addTrack(track);
          }
          track.onended = () => {
            entry.remoteStream.removeTrack(track);
            syncRemotePeersState();
          };
          track.onmute = () => syncRemotePeersState();
          track.onunmute = () => syncRemotePeersState();
        }
        syncRemotePeersState();
      };

      pc.onicecandidate = (event) => {
        if (!event.candidate) return;
        void sendSignal({
          type: "ice-candidate",
          to: peerId,
          candidate: event.candidate.toJSON(),
        });
      };

      pc.onnegotiationneeded = async () => {
        if (callEndedRef.current) return;
        try {
          entry.makingOffer = true;
          await pc.setLocalDescription();
          if (pc.localDescription) {
            await sendSignal({
              type: "offer",
              to: peerId,
              description: pc.localDescription.toJSON(),
            });
          }
        } catch {
          // Safe to ignore mid-teardown negotiation race.
        } finally {
          entry.makingOffer = false;
        }
      };

      const handleConnectivityChange = () => {
        const state = pc.connectionState || pc.iceConnectionState;
        entry.connectionState = state;
        syncRemotePeersState();

        if (state === "connected" || pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed") {
          if (entry.disconnectTimer !== null) {
            window.clearTimeout(entry.disconnectTimer);
            entry.disconnectTimer = null;
          }
          startDurationTimerIfNeeded();
        } else if (state === "disconnected") {
          if (entry.disconnectTimer === null) {
            entry.disconnectTimer = window.setTimeout(() => {
              entry.disconnectTimer = null;
              if (
                !callEndedRef.current &&
                (pc.connectionState === "disconnected" || pc.connectionState === "failed")
              ) {
                try {
                  pc.restartIce();
                } catch {
                  // Ignore unsupported ICE restart.
                }
              }
            }, 4000);
          }
        } else if (state === "failed" || state === "closed") {
          if (entry.disconnectTimer !== null) {
            window.clearTimeout(entry.disconnectTimer);
            entry.disconnectTimer = null;
          }
          if (!active.isGroup) {
            void endCallInternal(hasConnectedRef.current ? "ended" : "missed", {
              notifyPeers: false,
              statusMessage: hasConnectedRef.current
                ? "Kết nối cuộc gọi đã gián đoạn."
                : "Không thể kết nối WebRTC tới đối phương.",
            });
          } else {
            entry.pc.close();
            peersRef.current.delete(peerId);
            syncRemotePeersState();
            if (peersRef.current.size === 0 && hasConnectedRef.current) {
              void endCallInternal("ended", { notifyPeers: false });
            }
          }
        }
      };

      pc.onconnectionstatechange = handleConnectivityChange;
      pc.oniceconnectionstatechange = handleConnectivityChange;

      peersRef.current.set(peerId, entry);
      syncRemotePeersState();
      return entry;
    },
    [endCallInternal, sendSignal, startDurationTimerIfNeeded, syncRemotePeersState],
  );

  const flushQueuedCandidates = useCallback(async (entry: PeerRuntime) => {
    if (!entry.pc.remoteDescription || !entry.pc.remoteDescription.type) return;
    while (entry.queuedCandidates.length > 0) {
      const candidate = entry.queuedCandidates.shift();
      if (!candidate) continue;
      try {
        await entry.pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // Ignore stale candidates after reconnect.
      }
    }
  }, []);

  const syncTrackToPeers = useCallback(
    async (kind: "audio" | "video", nextTrack: MediaStreamTrack | null) => {
      const stream = localStreamRef.current;
      for (const entry of peersRef.current.values()) {
        const existingSender = entry.pc
          .getSenders()
          .find((sender) => sender.track?.kind === kind) ??
          entry.pc.getTransceivers().find((t) => t.sender.track === null && t.receiver.track?.kind === kind)?.sender;

        if (existingSender) {
          await existingSender.replaceTrack(nextTrack).catch(() => {});
        } else if (nextTrack && stream) {
          entry.pc.addTrack(nextTrack, stream);
        }
      }
    },
    [],
  );

  const toggleMic = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextMuted = !isMicMuted;
    for (const track of stream.getAudioTracks()) {
      track.enabled = !nextMuted;
    }
    setIsMicMuted(nextMuted);
    localMediaStateRef.current.audioEnabled = !nextMuted;
    broadcastMediaState();
  }, [broadcastMediaState, isMicMuted]);

  const toggleCamera = useCallback(async () => {
    const stream = localStreamRef.current;
    if (!stream) return;

    if (!isCameraOff) {
      for (const track of stream.getVideoTracks()) {
        track.enabled = false;
        track.stop();
        stream.removeTrack(track);
      }
      if (!screenStreamRef.current) {
        await syncTrackToPeers("video", null);
      }
      setIsCameraOff(true);
      localMediaStateRef.current.videoEnabled = false;
      broadcastMediaState();
      return;
    }

    if (screenStreamRef.current) {
      showToast("Hãy dừng chia sẻ màn hình trước khi bật camera.", "camera");
      return;
    }

    try {
      const camStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: facingModeRef.current } },
      });
      const camTrack = camStream.getVideoTracks()[0];
      if (!camTrack) return;

      stream.addTrack(camTrack);
      setLocalStream(new MediaStream(stream.getTracks()));
      await syncTrackToPeers("video", camTrack);
      setIsCameraOff(false);
      localMediaStateRef.current.videoEnabled = true;
      broadcastMediaState();
    } catch (err) {
      showToast(getCameraErrorMessage(err, "enable"), "video-off", true);
    }
  }, [broadcastMediaState, isCameraOff, showToast, syncTrackToPeers]);

  const switchCamera = useCallback(async () => {
    const stream = localStreamRef.current;
    if (!stream || isCameraOff || isScreenSharing) return;
    const nextFacing: "user" | "environment" =
      facingModeRef.current === "user" ? "environment" : "user";

    try {
      const nextStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: nextFacing } },
      });
      const nextTrack = nextStream.getVideoTracks()[0];
      if (!nextTrack) return;

      for (const oldTrack of stream.getVideoTracks()) {
        oldTrack.stop();
        stream.removeTrack(oldTrack);
      }
      stream.addTrack(nextTrack);
      setLocalStream(new MediaStream(stream.getTracks()));
      await syncTrackToPeers("video", nextTrack);
      facingModeRef.current = nextFacing;
      setFacingMode(nextFacing);
    } catch (err) {
      showToast(getCameraErrorMessage(err, "flip"), "camera", true);
    }
  }, [isCameraOff, isScreenSharing, showToast, syncTrackToPeers]);

  const stopScreenShare = useCallback(async () => {
    const screen = screenStreamRef.current;
    if (!screen) return;
    stopStreamTracks(screen);
    screenStreamRef.current = null;
    setIsScreenSharing(false);
    localMediaStateRef.current.screenSharing = false;

    const stream = localStreamRef.current;
    if (wasCameraOnBeforeShareRef.current && stream) {
      try {
        const camStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: facingModeRef.current } },
        });
        const camTrack = camStream.getVideoTracks()[0];
        if (camTrack) {
          stream.addTrack(camTrack);
          setLocalStream(new MediaStream(stream.getTracks()));
          await syncTrackToPeers("video", camTrack);
          setIsCameraOff(false);
          localMediaStateRef.current.videoEnabled = true;
        }
      } catch {
        await syncTrackToPeers("video", null);
        setIsCameraOff(true);
        localMediaStateRef.current.videoEnabled = false;
      }
    } else {
      await syncTrackToPeers("video", null);
    }

    wasCameraOnBeforeShareRef.current = false;
    broadcastMediaState();
    showToast("Đã dừng chia sẻ màn hình.", "screen-share");
  }, [broadcastMediaState, showToast, syncTrackToPeers]);

  const toggleScreenShare = useCallback(async () => {
    if (isScreenSharing) {
      await stopScreenShare();
      return;
    }

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getDisplayMedia !== "function"
    ) {
      showToast(
        "Thiết bị hoặc trình duyệt này không hỗ trợ chia sẻ màn hình.",
        "screen-share",
        true,
      );
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      const screenTrack = displayStream.getVideoTracks()[0];
      if (!screenTrack) return;

      wasCameraOnBeforeShareRef.current = !isCameraOff;
      if (!isCameraOff && localStreamRef.current) {
        for (const camTrack of localStreamRef.current.getVideoTracks()) {
          camTrack.stop();
          localStreamRef.current.removeTrack(camTrack);
        }
        setIsCameraOff(true);
        localMediaStateRef.current.videoEnabled = false;
      }

      screenStreamRef.current = displayStream;
      setIsScreenSharing(true);
      localMediaStateRef.current.screenSharing = true;
      await syncTrackToPeers("video", screenTrack);
      broadcastMediaState();
      showToast("Bạn đang chia sẻ màn hình.", "screen-share");

      screenTrack.onended = () => {
        void stopScreenShare();
      };
    } catch (err) {
      const aborted =
        err instanceof DOMException &&
        (err.name === "AbortError" || err.name === "NotAllowedError");
      if (!aborted) {
        showToast("Không thể bắt đầu chia sẻ màn hình.", "screen-share", true);
      }
    }
  }, [broadcastMediaState, isCameraOff, isScreenSharing, showToast, stopScreenShare, syncTrackToPeers]);

  useEffect(() => {
    sessionRef.current = session;
    if (!session || !supabase) {
      teardownExternalResources();
      elapsedSecondsRef.current = 0;
      statusRef.current = "idle";
      return;
    }

    let cancelled = false;
    callEndedRef.current = false;
    hasConnectedRef.current = false;
    logPersistedRef.current = false;
    elapsedSecondsRef.current = 0;
    statusRef.current = session.role === "caller" ? "calling" : "negotiating";

    setActiveTabCallLock(session.currentUserId, session.callId, session.conversationId);
    lockHeartbeatRef.current = window.setInterval(() => {
      setActiveTabCallLock(session.currentUserId, session.callId, session.conversationId);
    }, 3000);

    if (session.role === "caller") {
      stopRingtone();
      stopRingRef.current = startOutgoingRing();
      ringTimeoutRef.current = window.setTimeout(() => {
        if (!hasConnectedRef.current && !callEndedRef.current) {
          void endCallInternal("missed", {
            notifyPeers: true,
            statusMessage: "Không có phản hồi.",
          });
        }
      }, CALL_RING_TIMEOUT_MS);
    }

    const handleSignal = async (incoming: CallSignalPayload) => {
      if (cancelled || callEndedRef.current) return;
      if (!incoming || incoming.callId !== session.callId) return;
      if (incoming.from === session.currentUserId) return;
      if (incoming.to && incoming.to !== session.currentUserId) return;

      const peerId = incoming.from;

      if (incoming.type === "ringing") {
        if (statusRef.current === "calling") {
          setLifecycleStatus("ringing");
        }
        return;
      }

      if (incoming.type === "busy") {
        if (!session.isGroup && !hasConnectedRef.current) {
          await endCallInternal("busy", {
            notifyPeers: false,
            statusMessage: "Người nhận đang bận.",
          });
        } else if (session.isGroup) {
          showToast(`${findParticipantMeta(peerId).displayName} đang trong cuộc gọi khác.`, "phone");
        }
        return;
      }

      if (incoming.type === "reject") {
        if (!session.isGroup && !hasConnectedRef.current) {
          await endCallInternal("rejected", {
            notifyPeers: false,
            statusMessage: "Cuộc gọi bị từ chối.",
          });
        } else if (session.isGroup) {
          showToast(`${findParticipantMeta(peerId).displayName} đã từ chối cuộc gọi.`, "phone-missed");
        }
        return;
      }

      if (incoming.type === "cancel" || incoming.type === "end" || incoming.type === "leave") {
        if (!session.isGroup || incoming.type === "cancel") {
          await endCallInternal(hasConnectedRef.current ? "ended" : "missed", {
            notifyPeers: false,
            statusMessage:
              incoming.type === "cancel"
                ? "Cuộc gọi đã kết thúc."
                : "Đối phương đã kết thúc cuộc gọi.",
          });
        } else {
          const peerEntry = peersRef.current.get(peerId);
          if (peerEntry) {
            peerEntry.pc.close();
            peersRef.current.delete(peerId);
            syncRemotePeersState();
            showToast(`${findParticipantMeta(peerId).displayName} đã rời cuộc gọi.`, "phone");
          }
          if (peersRef.current.size === 0 && hasConnectedRef.current) {
            await endCallInternal("ended", {
              notifyPeers: false,
              statusMessage: "Mọi người đã rời cuộc gọi.",
            });
          }
        }
        return;
      }

      if (incoming.type === "media-state" && incoming.mediaState) {
        const entry = peersRef.current.get(peerId);
        if (entry) {
          entry.mediaState = { ...incoming.mediaState };
          syncRemotePeersState();
        }
        return;
      }

      if (incoming.type === "accept" || incoming.type === "join") {
        if (statusRef.current === "calling" || statusRef.current === "ringing") {
          setLifecycleStatus("negotiating");
        }
        stopRingtone();
        if (inviteRetryTimerRef.current !== null) {
          window.clearInterval(inviteRetryTimerRef.current);
          inviteRetryTimerRef.current = null;
        }
        await ensureLocalMedia(session.media);
        if (cancelled || callEndedRef.current) return;

        const entry = getOrCreatePeerConnection(peerId);
        if (entry && incoming.mediaState) {
          entry.mediaState = { ...incoming.mediaState };
          syncRemotePeersState();
        }
        if (entry && entry.pc.signalingState === "stable" && !entry.makingOffer) {
          // Ensure an initial offer kicks off even if tracks were attached earlier or peer initiates symmetrically.
          if (session.role === "caller" || session.currentUserId < peerId) {
            try {
              entry.makingOffer = true;
              await entry.pc.setLocalDescription();
              if (entry.pc.localDescription) {
                await sendSignal({
                  type: "offer",
                  to: peerId,
                  description: entry.pc.localDescription.toJSON(),
                });
              }
            } catch {
              // Ignored during reconnect races.
            } finally {
              entry.makingOffer = false;
            }
          }
        }
        broadcastMediaState();
        return;
      }

      if (incoming.type === "offer" && incoming.description) {
        stopRingtone();
        if (statusRef.current === "calling" || statusRef.current === "ringing") {
          setLifecycleStatus("negotiating");
        }
        await ensureLocalMedia(session.media);
        if (cancelled || callEndedRef.current) return;

        const entry = getOrCreatePeerConnection(peerId);
        if (!entry) return;

        const isPolite = session.currentUserId < peerId;
        const offerCollision = entry.makingOffer || entry.pc.signalingState !== "stable";
        entry.ignoreOffer = !isPolite && offerCollision;
        if (entry.ignoreOffer) return;

        try {
          await entry.pc.setRemoteDescription(new RTCSessionDescription(incoming.description));
          await flushQueuedCandidates(entry);
          await entry.pc.setLocalDescription();
          if (entry.pc.localDescription) {
            await sendSignal({
              type: "answer",
              to: peerId,
              description: entry.pc.localDescription.toJSON(),
            });
          }
          broadcastMediaState();
        } catch {
          // Safe guard against torn-down peer connection.
        }
        return;
      }

      if (incoming.type === "answer" && incoming.description) {
        const entry = peersRef.current.get(peerId);
        if (!entry) return;
        try {
          if (entry.pc.signalingState === "have-local-offer") {
            await entry.pc.setRemoteDescription(new RTCSessionDescription(incoming.description));
            await flushQueuedCandidates(entry);
          }
        } catch {
          // Safe guard against duplicate answer.
        }
        return;
      }

      if ((incoming.type === "ice-candidate" || incoming.type === "ice") && incoming.candidate) {
        let entry = peersRef.current.get(peerId);
        if (!entry) {
          await ensureLocalMedia(session.media);
          entry = getOrCreatePeerConnection(peerId) ?? undefined;
        }
        if (!entry) return;
        if (entry.pc.remoteDescription && entry.pc.remoteDescription.type) {
          try {
            await entry.pc.addIceCandidate(new RTCIceCandidate(incoming.candidate));
          } catch {
            // Safe guard against late ICE candidates.
          }
        } else {
          entry.queuedCandidates.push(incoming.candidate);
        }
      }
    };

    const channelHandle = acquireCallSignalChannel(
      supabase,
      `chat-call:${session.conversationId}`,
      "call-signal",
      (payload) => {
        void handleSignal(payload as CallSignalPayload);
      },
    );
    chatChannelHandleRef.current = channelHandle;

    const sendCalleeAccept = async () => {
      await sendSignal({
        type: "accept",
        mediaState: { ...localMediaStateRef.current },
      });
    };

    const sendCallerInvite = async () => {
      await sendSignal({
        type: "invite",
        media: session.media,
        isGroup: session.isGroup,
        title: session.title,
        callerName: session.currentUserName,
        callerAvatar: session.currentUserAvatar,
        participantIds: session.participants.map((item) => item.id),
      });
    };

    void (async () => {
      await Promise.resolve();
      if (cancelled || callEndedRef.current) return;
      setElapsedSeconds(0);
      setStatusNotice(null);
      setToasts([]);
      setRemotePeers([]);
      setLocalStream(null);
      setIsScreenSharing(false);
      setLifecycleStatus(session.role === "caller" ? "calling" : "negotiating");

      const icePromise = fetchIceServers(session.conversationId).then((servers) => {
        pendingIceServersRef.current = servers;
      });
      const mediaReadyPromise = ensureLocalMedia(session.media);
      const subscribePromise = channelHandle.waitForReady(4000);

      const [, , subscribed] = await Promise.all([
        icePromise,
        mediaReadyPromise,
        subscribePromise,
      ]);

      if (cancelled || callEndedRef.current) return;
      if (!subscribed) {
        showToast("Không thể kết nối máy chủ tín hiệu cuộc gọi.", "alert", true);
      }

      if (session.role === "caller") {
        const recipients = session.participants.filter((p) => p.id !== session.currentUserId);
        const dispatchInvites = async () => {
          if (cancelled || callEndedRef.current || statusRef.current === "connected") return;
          await Promise.allSettled([
            sendCallerInvite(),
            ...recipients.map((recipient) =>
              sendOneOffBroadcast(supabase, `user-call:${recipient.id}`, "call-signal", {
                type: "invite",
                callId: session.callId,
                conversationId: session.conversationId,
                from: session.currentUserId,
                to: recipient.id,
                media: session.media,
                isGroup: session.isGroup,
                title: session.title,
                callerName: session.currentUserName,
                callerAvatar: session.currentUserAvatar,
                participantIds: session.participants.map((item) => item.id),
                participants: session.participants,
              }),
            ),
          ]);
        };

        await dispatchInvites();
        // Repeat invites briefly in case the recipient's browser/tab is waking up cleanly.
        let retryCount = 0;
        inviteRetryTimerRef.current = window.setInterval(() => {
          retryCount += 1;
          if (
            retryCount > 3 ||
            statusRef.current === "negotiating" ||
            statusRef.current === "connected" ||
            callEndedRef.current
          ) {
            if (inviteRetryTimerRef.current !== null) {
              window.clearInterval(inviteRetryTimerRef.current);
              inviteRetryTimerRef.current = null;
            }
            return;
          }
          void dispatchInvites();
        }, 2000);
      } else {
        await sendCalleeAccept();
        let retries = 0;
        acceptRetryTimerRef.current = window.setInterval(() => {
          retries += 1;
          if (
            retries > 2 ||
            statusRef.current === "connected" ||
            peersRef.current.size > 0 ||
            callEndedRef.current
          ) {
            if (acceptRetryTimerRef.current !== null) {
              window.clearInterval(acceptRetryTimerRef.current);
              acceptRetryTimerRef.current = null;
            }
            return;
          }
          void sendCalleeAccept();
        }, 1200);
      }
    })();

      const handleBeforeUnload = () => {
      if (callEndedRef.current) return;
      callEndedRef.current = true;
      const reason = !hasConnectedRef.current && session.role === "caller" ? "cancelled" : "ended";
      void persistSummaryOnce(reason, true);
      teardownExternalResources();
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    window.addEventListener("pagehide", handleBeforeUnload);

    return () => {
      cancelled = true;
      window.removeEventListener("beforeunload", handleBeforeUnload);
      window.removeEventListener("pagehide", handleBeforeUnload);
      teardownExternalResources();
    };
  }, [
    broadcastMediaState,
    endCallInternal,
    ensureLocalMedia,
    findParticipantMeta,
    flushQueuedCandidates,
    getOrCreatePeerConnection,
    persistSummaryOnce,
    sendSignal,
    session,
    setLifecycleStatus,
    showToast,
    stopRingtone,
    supabase,
    syncRemotePeersState,
    teardownExternalResources,
  ]);

  return {
    status: session ? status : "idle",
    statusNotice: session ? statusNotice : null,
    elapsedSeconds: session ? elapsedSeconds : 0,
    localStream: session ? localStream : null,
    remotePeers: session ? remotePeers : [],
    isMicMuted: session ? isMicMuted : false,
    isCameraOff: session ? isCameraOff : true,
    isScreenSharing: session ? isScreenSharing : false,
    facingMode,
    toasts: session ? toasts : [],
    toggleMic,
    toggleCamera,
    switchCamera,
    toggleScreenShare,
    endCall,
  };
}
