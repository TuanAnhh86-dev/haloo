"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  CALL_RING_TIMEOUT_MS,
  MAX_GROUP_CALL_PARTICIPANTS,
  type ActiveCallSession,
  type AudioDeviceOption,
  type CallLifecycleStatus,
  type CallParticipantInfo,
  type CallSignalPayload,
  type CallType,
  type NetworkQualityLevel,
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
import {
  buildVideoConstraints,
  buildVoiceAudioConstraints,
  getCameraErrorMessage,
  getMicErrorMessage,
  optimizeOpusSdp,
  stopMediaStreamTracks,
} from "@/lib/webrtc/media-constraints";
import {
  CallAudioLevelMonitor,
  pickWorstNetworkQuality,
  samplePeerNetworkMetrics,
  type PeerStatsSnapshot,
} from "@/lib/webrtc/quality-and-audio-level";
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
  isSettingRemoteAnswerPending: boolean;
  disconnectTimer: number | null;
  iceRestartTimer: number | null;
  iceRestartAttempts: number;
  mediaState: PeerMediaState;
  connectionState: string;
  localCandidates: RTCIceCandidateInit[];
  replayedLocalCandidates: boolean;
  statsSnapshot?: PeerStatsSnapshot;
  quality: NetworkQualityLevel;
};

const DISCONNECT_RECONNECT_DELAY_MS = 3000;
const ICE_RESTART_RETRY_MS = 3500;
const MAX_ICE_RESTART_ATTEMPTS = 2;
const STATS_POLL_INTERVAL_MS = 2500;

function supportsAudioOutputSelection(): boolean {
  if (typeof window === "undefined" || typeof HTMLMediaElement === "undefined") return false;
  return typeof (HTMLMediaElement.prototype as { setSinkId?: unknown }).setSinkId === "function";
}

async function createAndSetOptimizedLocalDescription(
  pc: RTCPeerConnection,
  kind: "offer" | "answer",
  options?: RTCOfferOptions,
): Promise<RTCSessionDescriptionInit | null> {
  const description = kind === "offer" ? await pc.createOffer(options) : await pc.createAnswer();
  const rawSdp = description.sdp ?? "";
  const optimizedSdp = rawSdp ? optimizeOpusSdp(rawSdp) : "";

  if (optimizedSdp && optimizedSdp !== rawSdp) {
    try {
      await pc.setLocalDescription({ type: description.type, sdp: optimizedSdp });
      return pc.localDescription?.toJSON() ?? { type: description.type, sdp: optimizedSdp };
    } catch {
      // Fallback cleanly to unmodified SDP if browser rejects fmtp tuning.
    }
  }

  await pc.setLocalDescription(description);
  return pc.localDescription?.toJSON() ?? description;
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
  const [effectiveCallType, setEffectiveCallType] = useState<CallType>("audio");
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remotePeers, setRemotePeers] = useState<RemotePeerView[]>([]);
  const [isMicMuted, setIsMicMuted] = useState(false);
  const [isCameraOff, setIsCameraOff] = useState(true);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [facingMode, setFacingMode] = useState<"user" | "environment">("user");
  const [toasts, setToasts] = useState<CallNoticeToast[]>([]);

  // Google Meet style monitoring & device selection state
  const [networkQuality, setNetworkQuality] = useState<NetworkQualityLevel>("good");
  const [networkMetrics, setNetworkMetrics] = useState<{
    rttMs: number | null;
    jitterMs: number | null;
    packetLossPct: number | null;
  }>({ rttMs: null, jitterMs: null, packetLossPct: null });
  const [audioLevels, setAudioLevels] = useState<Record<string, number>>({});
  const [audioInputDevices, setAudioInputDevices] = useState<AudioDeviceOption[]>([]);
  const [audioOutputDevices, setAudioOutputDevices] = useState<AudioDeviceOption[]>([]);
  const [selectedMicId, setSelectedMicId] = useState<string>("");
  const [selectedSpeakerId, setSelectedSpeakerId] = useState<string>("");
  const [isSinkIdSupported] = useState<boolean>(() => supportsAudioOutputSelection());

  const statusRef = useRef<CallLifecycleStatus>("idle");
  const sessionRef = useRef<ActiveCallSession | null>(null);
  const effectiveCallTypeRef = useRef<CallType>("audio");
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
  const selectedMicIdRef = useRef<string>("");

  const localMediaStateRef = useRef<PeerMediaState>({
    audioEnabled: true,
    videoEnabled: false,
    screenSharing: false,
    callType: "audio",
  });
  const wasCameraOnBeforeShareRef = useRef(false);
  const facingModeRef = useRef<"user" | "environment">("user");

  const chatChannelHandleRef = useRef<SharedCallChannelHandle | null>(null);
  const callSessionWatchRef = useRef<ReturnType<SupabaseBrowserClient["channel"]> | null>(null);
  const supabaseRef = useRef(supabase);
  useEffect(() => {
    supabaseRef.current = supabase;
  }, [supabase]);
  const audioLevelMonitorRef = useRef<CallAudioLevelMonitor | null>(null);
  const stopRingRef = useRef<(() => void) | null>(null);
  const ringTimeoutRef = useRef<number | null>(null);
  const inviteRetryTimerRef = useRef<number | null>(null);
  const acceptRetryTimerRef = useRef<number | null>(null);
  const durationTimerRef = useRef<number | null>(null);
  const lockHeartbeatRef = useRef<number | null>(null);
  const statsTimerRef = useRef<number | null>(null);

  useEffect(() => {
    onFinishedRef.current = onFinished;
  }, [onFinished]);

  const setLifecycleStatus = useCallback((next: CallLifecycleStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const updateEffectiveCallType = useCallback((nextType: CallType) => {
    effectiveCallTypeRef.current = nextType;
    localMediaStateRef.current.callType = nextType;
    setEffectiveCallType(nextType);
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

  const clearPeerTimers = useCallback((peer: PeerRuntime) => {
    if (peer.disconnectTimer !== null) {
      window.clearTimeout(peer.disconnectTimer);
      peer.disconnectTimer = null;
    }
    if (peer.iceRestartTimer !== null) {
      window.clearTimeout(peer.iceRestartTimer);
      peer.iceRestartTimer = null;
    }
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
    if (statsTimerRef.current !== null) {
      window.clearInterval(statsTimerRef.current);
      statsTimerRef.current = null;
    }
    for (const peer of peersRef.current.values()) {
      clearPeerTimers(peer);
    }
  }, [clearPeerTimers, stopRingtone]);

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

  const refreshAudioDevices = useCallback(async () => {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.enumerateDevices !== "function"
    ) {
      return;
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs: AudioDeviceOption[] = [];
      const outputs: AudioDeviceOption[] = [];
      let micIdx = 1;
      let spkIdx = 1;

      for (const dev of devices) {
        if (dev.kind === "audioinput" && dev.deviceId) {
          inputs.push({
            deviceId: dev.deviceId,
            kind: "audioinput",
            label: dev.label.trim() || `Micro ${micIdx++}`,
          });
        } else if (dev.kind === "audiooutput" && dev.deviceId) {
          outputs.push({
            deviceId: dev.deviceId,
            kind: "audiooutput",
            label: dev.label.trim() || `Loa ${spkIdx++}`,
          });
        }
      }

      setAudioInputDevices(inputs);
      setAudioOutputDevices(outputs);
      if (inputs.length > 0 && !selectedMicIdRef.current) {
        const activeMicId = localStreamRef.current?.getAudioTracks()[0]?.getSettings().deviceId;
        if (activeMicId && inputs.some((item) => item.deviceId === activeMicId)) {
          selectedMicIdRef.current = activeMicId;
          setSelectedMicId(activeMicId);
        } else {
          selectedMicIdRef.current = inputs[0].deviceId;
          setSelectedMicId(inputs[0].deviceId);
        }
      }
    } catch {
      // Ignore permission-restricted device enumeration.
    }
  }, []);

  const teardownExternalResources = useCallback(() => {
    clearAllTimers();

    if (audioLevelMonitorRef.current) {
      audioLevelMonitorRef.current.dispose();
      audioLevelMonitorRef.current = null;
    }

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

    stopMediaStreamTracks(localStreamRef.current);
    localStreamRef.current = null;

    stopMediaStreamTracks(screenStreamRef.current);
    screenStreamRef.current = null;

    const active = sessionRef.current;
    if (active) {
      clearActiveTabCallLock(active.currentUserId, active.callId);
    }

    const channelHandle = chatChannelHandleRef.current;
    chatChannelHandleRef.current = null;
    channelHandle?.release();

    const watchChannel = callSessionWatchRef.current;
    callSessionWatchRef.current = null;
    if (watchChannel && supabaseRef.current) {
      void supabaseRef.current.removeChannel(watchChannel);
    }
  }, [clearAllTimers]);

  const cleanupAllResources = useCallback(() => {
    teardownExternalResources();
    setRemotePeers([]);
    setLocalStream(null);
    setIsScreenSharing(false);
    setAudioLevels({});
    setNetworkQuality("good");
    setNetworkMetrics({ rttMs: null, jitterMs: null, packetLossPct: null });
  }, [teardownExternalResources]);

  const persistSummaryOnce = useCallback(
    async (
      reason?: "missed" | "rejected" | "busy" | "ended" | "cancelled",
      keepalive = false,
      snapshot?: { wasConnected: boolean; elapsedSeconds: number; callType: CallType },
    ) => {
      const active = sessionRef.current;
      if (!active || logPersistedRef.current) return;
      const connected = snapshot?.wasConnected ?? hasConnectedRef.current;
      const duration = snapshot?.elapsedSeconds ?? elapsedSecondsRef.current;
      const callType = snapshot?.callType ?? effectiveCallTypeRef.current;
      // Initiator records canonical summary (idempotent on clientMessageId = callId)
      if (active.role !== "caller") return;

      logPersistedRef.current = true;
      const summary = buildCanonicalCallSummary({
        media: callType,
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
      const callTypeSnapshot = effectiveCallTypeRef.current;
      const detachedChannelHandle = chatChannelHandleRef.current;
      chatChannelHandleRef.current = null;

      setLifecycleStatus("ended");
      if (options?.statusMessage) {
        setStatusNotice(options.statusMessage);
      }

      // Silence ringtones, stop hardware mic/cam LEDs, close PCs & AudioContext immediately.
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
          callType: callTypeSnapshot,
        });

        if (reason === "cancelled" || reason === "missed" || reason === "ended") {
          const respondAction =
            !wasConnected && reason === "missed" ? "missed" : "ended";
          void fetch("/api/calls/respond", {
            method: "POST",
            keepalive: true,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              callId: active.callId,
              action: respondAction,
            }),
          }).catch(() => {});
        }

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

    if (durationTimerRef.current !== null) return;
    durationTimerRef.current = window.setInterval(() => {
      elapsedSecondsRef.current += 1;
      setElapsedSeconds(elapsedSecondsRef.current);
    }, 1000);
  }, [setLifecycleStatus, stopRingtone]);

  const ensureLocalMedia = useCallback(
    async (callType: CallType, initialCameraOff = false): Promise<MediaStream | null> => {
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

        const audioConstraints = buildVoiceAudioConstraints(selectedMicIdRef.current || null);
        const wantsCamera = callType === "video" && !initialCameraOff;

        let acquired: MediaStream | null = null;
        let hasVideo = false;

        if (wantsCamera) {
          try {
            acquired = await navigator.mediaDevices.getUserMedia({
              audio: audioConstraints,
              video: buildVideoConstraints(facingModeRef.current),
            });
            hasVideo = acquired.getVideoTracks().length > 0;
          } catch (videoErr) {
            showToast(getCameraErrorMessage(videoErr, "init", callType), "video-off", true);
          }
        }

        if (!acquired) {
          try {
            acquired = await navigator.mediaDevices.getUserMedia({
              audio: audioConstraints,
              video: false,
            });
            hasVideo = false;
          } catch (audioErr) {
            showToast(getMicErrorMessage(audioErr), "mic-off", true);
            return null;
          }
        }

        if (callEndedRef.current) {
          stopMediaStreamTracks(acquired);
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
          callType: effectiveCallTypeRef.current,
        };
        void refreshAudioDevices();
        return acquired;
      })();

      mediaInitPromiseRef.current = task;
      try {
        return await task;
      } finally {
        mediaInitPromiseRef.current = null;
      }
    },
    [refreshAudioDevices, showToast],
  );

  const triggerIceRestart = useCallback(
    async (entry: PeerRuntime) => {
      const active = sessionRef.current;
      if (!active || callEndedRef.current || entry.pc.signalingState === "closed") return;
      const isPolite = active.currentUserId < entry.peerId;
      if (isPolite) {
        // Polite side asks impolite peer to emit an iceRestart offer (unless already failed locally).
        await sendSignal({ type: "ice-restart", to: entry.peerId });
        if (entry.pc.iceConnectionState !== "failed") return;
      }
      if (entry.makingOffer || entry.pc.signalingState !== "stable") return;

      try {
        entry.makingOffer = true;
        const offer = await createAndSetOptimizedLocalDescription(entry.pc, "offer", {
          iceRestart: true,
        });
        if (offer) {
          await sendSignal({
            type: "offer",
            to: entry.peerId,
            description: offer,
          });
        }
      } catch {
        // Ignore transient iceRestart failure; retry timer or connectionState handles recovery.
      } finally {
        entry.makingOffer = false;
      }
    },
    [sendSignal],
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
        isSettingRemoteAnswerPending: false,
        disconnectTimer: null,
        iceRestartTimer: null,
        iceRestartAttempts: 0,
        mediaState: {
          audioEnabled: true,
          videoEnabled: active.callType === "video",
          screenSharing: false,
          callType: active.callType,
        },
        connectionState: "connecting",
        localCandidates: [],
        replayedLocalCandidates: false,
        quality: "good",
      };

      const activeStream = localStreamRef.current;
      const audioTrack = activeStream?.getAudioTracks()[0] ?? null;
      const screenTrack = screenStreamRef.current?.getVideoTracks()[0] ?? null;
      const videoTrack = screenTrack ?? activeStream?.getVideoTracks()[0] ?? null;

      if (audioTrack && activeStream) {
        pc.addTrack(audioTrack, activeStream);
      } else {
        pc.addTransceiver("audio", { direction: "recvonly" });
      }

      if (videoTrack && activeStream) {
        pc.addTrack(videoTrack, activeStream);
      } else if (active.callType === "video") {
        // Keep a recvonly m=video line so callee/caller can receive remote video even without a camera.
        pc.addTransceiver("video", { direction: "recvonly" });
      }

      pc.ontrack = (event) => {
        const tracks = event.streams[0]?.getTracks() ?? [event.track];
        for (const track of tracks) {
          const alreadyAdded = entry.remoteStream.getTracks().some((item) => item.id === track.id);
          if (!alreadyAdded) {
            entry.remoteStream.addTrack(track);
          }
          if (track.kind === "video" && effectiveCallTypeRef.current !== "video") {
            updateEffectiveCallType("video");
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
        const json = event.candidate.toJSON();
        if (entry.localCandidates.length < 32) {
          entry.localCandidates.push(json);
        }
        void sendSignal({
          type: "ice-candidate",
          to: peerId,
          candidate: json,
        });
      };

      pc.onnegotiationneeded = async () => {
        if (callEndedRef.current || entry.makingOffer || pc.signalingState !== "stable") return;
        try {
          entry.makingOffer = true;
          const offer = await createAndSetOptimizedLocalDescription(pc, "offer");
          if (offer) {
            await sendSignal({
              type: "offer",
              to: peerId,
              description: offer,
            });
          }
        } catch {
          // Safe to ignore mid-teardown negotiation race.
        } finally {
          entry.makingOffer = false;
        }
      };

      const scheduleReconnectFailureTimeout = () => {
        if (entry.iceRestartTimer !== null) return;
        const scheduleAttempt = () => {
          if (callEndedRef.current || entry.pc.signalingState === "closed") return;
          if (
            pc.connectionState === "connected" ||
            pc.iceConnectionState === "connected" ||
            pc.iceConnectionState === "completed"
          ) {
            clearPeerTimers(entry);
            return;
          }

          if (entry.iceRestartAttempts < MAX_ICE_RESTART_ATTEMPTS) {
            entry.iceRestartAttempts += 1;
            setLifecycleStatus("reconnecting");
            setStatusNotice("Đang kết nối lại...");
            void triggerIceRestart(entry);
            entry.iceRestartTimer = window.setTimeout(scheduleAttempt, ICE_RESTART_RETRY_MS);
            return;
          }

          clearPeerTimers(entry);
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
        };
        scheduleAttempt();
      };

      const handleConnectivityChange = () => {
        const state = pc.connectionState || pc.iceConnectionState;
        const iceState = pc.iceConnectionState;
        entry.connectionState = state;
        syncRemotePeersState();

        if (state === "connected" || iceState === "connected" || iceState === "completed") {
          entry.iceRestartAttempts = 0;
          clearPeerTimers(entry);
          startDurationTimerIfNeeded();
        } else if (iceState === "disconnected" || state === "disconnected") {
          if (entry.disconnectTimer === null) {
            entry.disconnectTimer = window.setTimeout(() => {
              entry.disconnectTimer = null;
              if (
                !callEndedRef.current &&
                (pc.iceConnectionState === "disconnected" ||
                  pc.connectionState === "disconnected" ||
                  pc.iceConnectionState === "failed" ||
                  pc.connectionState === "failed")
              ) {
                scheduleReconnectFailureTimeout();
              }
            }, DISCONNECT_RECONNECT_DELAY_MS);
          }
        } else if (iceState === "failed" || state === "failed") {
          if (entry.disconnectTimer !== null) {
            window.clearTimeout(entry.disconnectTimer);
            entry.disconnectTimer = null;
          }
          scheduleReconnectFailureTimeout();
        } else if (state === "closed") {
          clearPeerTimers(entry);
        }
      };

      pc.onconnectionstatechange = handleConnectivityChange;
      pc.oniceconnectionstatechange = handleConnectivityChange;

      peersRef.current.set(peerId, entry);
      syncRemotePeersState();
      return entry;
    },
    [
      clearPeerTimers,
      endCallInternal,
      sendSignal,
      setLifecycleStatus,
      startDurationTimerIfNeeded,
      syncRemotePeersState,
      triggerIceRestart,
      updateEffectiveCallType,
    ],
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
        const transceivers = entry.pc.getTransceivers();
        const matchingTransceiver =
          transceivers.find((t) => t.sender.track?.kind === kind) ??
          transceivers.find((t) => t.receiver.track?.kind === kind);

        if (matchingTransceiver) {
          await matchingTransceiver.sender.replaceTrack(nextTrack).catch(() => {});
          if (kind === "video") {
            if (nextTrack && (matchingTransceiver.direction === "recvonly" || matchingTransceiver.direction === "inactive")) {
              // Promote recvonly video transceiver to sendrecv so Perfect Negotiation triggers renegotiation.
              matchingTransceiver.direction = "sendrecv";
            }
          }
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
      // Truly release and stop video tracks so browser camera hardware LED turns off 100%.
      for (const track of stream.getVideoTracks()) {
        track.enabled = false;
        track.stop();
        stream.removeTrack(track);
      }
      setLocalStream(new MediaStream(stream.getTracks()));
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
        video: buildVideoConstraints(facingModeRef.current),
      });
      const camTrack = camStream.getVideoTracks()[0];
      if (!camTrack) return;

      stream.addTrack(camTrack);
      setLocalStream(new MediaStream(stream.getTracks()));
      updateEffectiveCallType("video");
      await syncTrackToPeers("video", camTrack);
      setIsCameraOff(false);
      localMediaStateRef.current.videoEnabled = true;
      localMediaStateRef.current.callType = "video";
      broadcastMediaState();
    } catch (err) {
      showToast(
        getCameraErrorMessage(
          err,
          effectiveCallTypeRef.current === "audio" ? "upgrade" : "enable",
          effectiveCallTypeRef.current,
        ),
        "video-off",
        true,
      );
    }
  }, [broadcastMediaState, isCameraOff, showToast, syncTrackToPeers, updateEffectiveCallType]);

  const upgradeToVideoCall = useCallback(async () => {
    if (effectiveCallTypeRef.current === "video" && !isCameraOff) return;
    await toggleCamera();
  }, [isCameraOff, toggleCamera]);

  const switchCamera = useCallback(async () => {
    const stream = localStreamRef.current;
    if (!stream || isCameraOff || isScreenSharing) return;
    const nextFacing: "user" | "environment" =
      facingModeRef.current === "user" ? "environment" : "user";

    try {
      const nextStream = await navigator.mediaDevices.getUserMedia({
        video: buildVideoConstraints(nextFacing),
      });
      const nextTrack = nextStream.getVideoTracks()[0];
      if (!nextTrack) return;

      for (const oldTrack of stream.getVideoTracks()) {
        oldTrack.enabled = false;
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

  const selectMicrophone = useCallback(
    async (deviceId: string) => {
      if (!deviceId) return;
      selectedMicIdRef.current = deviceId;
      setSelectedMicId(deviceId);

      const stream = localStreamRef.current;
      if (!stream) return;

      try {
        const nextAudio = await navigator.mediaDevices.getUserMedia({
          audio: buildVoiceAudioConstraints(deviceId),
          video: false,
        });
        const nextTrack = nextAudio.getAudioTracks()[0];
        if (!nextTrack) return;

        nextTrack.enabled = !isMicMuted;
        for (const oldTrack of stream.getAudioTracks()) {
          oldTrack.enabled = false;
          oldTrack.stop();
          stream.removeTrack(oldTrack);
        }
        stream.addTrack(nextTrack);
        setLocalStream(new MediaStream(stream.getTracks()));
        await syncTrackToPeers("audio", nextTrack);
      } catch (err) {
        showToast(getMicErrorMessage(err), "mic-off", true);
      }
    },
    [isMicMuted, showToast, syncTrackToPeers],
  );

  const selectSpeaker = useCallback((deviceId: string) => {
    setSelectedSpeakerId(deviceId);
  }, []);

  const stopScreenShare = useCallback(async () => {
    const screen = screenStreamRef.current;
    if (!screen) return;
    stopMediaStreamTracks(screen);
    screenStreamRef.current = null;
    setIsScreenSharing(false);
    localMediaStateRef.current.screenSharing = false;

    const stream = localStreamRef.current;
    if (wasCameraOnBeforeShareRef.current && stream) {
      try {
        const camStream = await navigator.mediaDevices.getUserMedia({
          video: buildVideoConstraints(facingModeRef.current),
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
          camTrack.enabled = false;
          camTrack.stop();
          localStreamRef.current.removeTrack(camTrack);
        }
        setIsCameraOff(true);
        localMediaStateRef.current.videoEnabled = false;
      }

      screenStreamRef.current = displayStream;
      setIsScreenSharing(true);
      updateEffectiveCallType("video");
      localMediaStateRef.current.screenSharing = true;
      localMediaStateRef.current.callType = "video";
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
  }, [
    broadcastMediaState,
    isCameraOff,
    isScreenSharing,
    showToast,
    stopScreenShare,
    syncTrackToPeers,
    updateEffectiveCallType,
  ]);

  // Synchronize audio level analyser with live local & remote streams
  useEffect(() => {
    if (!session || status === "ended" || status === "idle") {
      if (audioLevelMonitorRef.current) {
        audioLevelMonitorRef.current.dispose();
        audioLevelMonitorRef.current = null;
      }
      return;
    }

    if (!audioLevelMonitorRef.current) {
      audioLevelMonitorRef.current = new CallAudioLevelMonitor((levels) => {
        setAudioLevels(levels);
      });
    }

    const targets: Array<{ key: string; stream: MediaStream | null; enabled: boolean }> = [
      { key: "local", stream: localStream, enabled: !isMicMuted },
      ...remotePeers.map((peer) => ({
        key: peer.peerId,
        stream: peer.stream,
        enabled: peer.mediaState.audioEnabled,
      })),
    ];
    audioLevelMonitorRef.current.syncStreams(targets);
  }, [isMicMuted, localStream, remotePeers, session, status]);

  // Monitor device additions/removals cleanly while in call
  useEffect(() => {
    if (!session || typeof navigator === "undefined" || !navigator.mediaDevices) return;
    const handleDeviceChange = () => {
      void refreshAudioDevices();
    };
    const initTimer = window.setTimeout(() => {
      void refreshAudioDevices();
    }, 0);
    navigator.mediaDevices.addEventListener?.("devicechange", handleDeviceChange);
    return () => {
      window.clearTimeout(initTimer);
      navigator.mediaDevices.removeEventListener?.("devicechange", handleDeviceChange);
    };
  }, [refreshAudioDevices, session]);

  // Main session lifecycle, Perfect Negotiation & signaling effect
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

    const initialType: CallType = session.callType ?? session.media ?? "audio";
    const initialCamOff = initialType === "audio" || Boolean(session.initialCameraOff);
    effectiveCallTypeRef.current = initialType;
    statusRef.current = session.role === "caller" ? "calling" : "connecting";
    localMediaStateRef.current = {
      audioEnabled: true,
      videoEnabled: !initialCamOff,
      screenSharing: false,
      callType: initialType,
    };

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

    // Periodic pc.getStats() quality check every 2.5 seconds
    statsTimerRef.current = window.setInterval(() => {
      if (cancelled || callEndedRef.current || peersRef.current.size === 0) return;
      void (async () => {
        const entries = [...peersRef.current.values()];
        const results = await Promise.all(
          entries.map(async (entry) => {
            const metrics = await samplePeerNetworkMetrics(entry.pc, entry.statsSnapshot);
            entry.statsSnapshot = metrics.nextSnapshot;
            entry.quality = metrics.quality;
            return metrics;
          }),
        );
        if (cancelled || callEndedRef.current || results.length === 0) return;
        setNetworkQuality(pickWorstNetworkQuality(results.map((r) => r.quality)));
        const first = results[0];
        setNetworkMetrics({
          rttMs: first.rttMs,
          jitterMs: first.jitterMs,
          packetLossPct: first.packetLossPct,
        });
      })();
    }, STATS_POLL_INTERVAL_MS);

    const applyRemoteAnswerOnce = async (peerId: string, answerSdp: string) => {
      const entry = peersRef.current.get(peerId);
      if (!entry || callEndedRef.current || entry.pc.signalingState === "closed") return;
      if (entry.pc.signalingState !== "have-local-offer") return;

      const optimizedSdp = answerSdp ? optimizeOpusSdp(answerSdp) : answerSdp;
      try {
        entry.isSettingRemoteAnswerPending = true;
        try {
          await entry.pc.setRemoteDescription(
            new RTCSessionDescription({ type: "answer", sdp: optimizedSdp }),
          );
        } catch {
          await entry.pc.setRemoteDescription(
            new RTCSessionDescription({ type: "answer", sdp: answerSdp }),
          );
        }
        await flushQueuedCandidates(entry);
      } catch {
        // Safe guard against duplicate or stale answer.
      } finally {
        entry.isSettingRemoteAnswerPending = false;
      }
    };

    const replayLocalCandidatesOnce = (peerId: string) => {
      const entry = peersRef.current.get(peerId);
      if (!entry || entry.replayedLocalCandidates) return;
      entry.replayedLocalCandidates = true;
      for (const candidate of entry.localCandidates) {
        void sendSignal({
          type: "ice-candidate",
          to: peerId,
          candidate,
        });
      }
    };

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
            clearPeerTimers(peerEntry);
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
        const nextMediaState = incoming.mediaState;
        if (
          (nextMediaState.callType === "video" ||
            nextMediaState.videoEnabled ||
            nextMediaState.screenSharing) &&
          effectiveCallTypeRef.current !== "video"
        ) {
          updateEffectiveCallType("video");
        }
        const entry = peersRef.current.get(peerId);
        if (entry) {
          entry.mediaState = { ...nextMediaState };
          syncRemotePeersState();
        }
        return;
      }

      if (incoming.type === "ice-restart") {
        const entry = peersRef.current.get(peerId);
        if (entry && session.currentUserId >= peerId && entry.pc.signalingState === "stable") {
          setLifecycleStatus("reconnecting");
          setStatusNotice("Đang kết nối lại...");
          void triggerIceRestart(entry);
        }
        return;
      }

      if (incoming.type === "accept" || incoming.type === "join") {
        if (statusRef.current === "calling" || statusRef.current === "ringing") {
          setLifecycleStatus("connecting");
        }
        stopRingtone();
        if (inviteRetryTimerRef.current !== null) {
          window.clearInterval(inviteRetryTimerRef.current);
          inviteRetryTimerRef.current = null;
        }
        await ensureLocalMedia(initialType, initialCamOff);
        if (cancelled || callEndedRef.current) return;

        const existingEntry = peersRef.current.get(peerId);
        if (existingEntry) {
          if (incoming.mediaState) {
            existingEntry.mediaState = { ...incoming.mediaState };
            syncRemotePeersState();
          }
          replayLocalCandidatesOnce(peerId);
          if (incoming.answerSdp) {
            await applyRemoteAnswerOnce(peerId, incoming.answerSdp);
          } else if (
            existingEntry.pc.signalingState === "have-local-offer" &&
            existingEntry.pc.localDescription?.sdp
          ) {
            await sendSignal({
              type: "offer",
              to: peerId,
              description: existingEntry.pc.localDescription.toJSON(),
            });
          }
        } else {
          // Caller (or lower ID in group mesh) creates PeerConnection; addTrack/addTransceiver
          // automatically triggers `onnegotiationneeded` cleanly once under Perfect Negotiation.
          const shouldInitiate =
            session.role === "caller" || (session.isGroup && session.currentUserId < peerId);
          if (shouldInitiate) {
            const entry = getOrCreatePeerConnection(peerId);
            if (entry && incoming.mediaState) {
              entry.mediaState = { ...incoming.mediaState };
              syncRemotePeersState();
            }
          }
        }
        broadcastMediaState();
        return;
      }

      if (incoming.type === "offer" && incoming.description) {
        stopRingtone();
        if (statusRef.current === "calling" || statusRef.current === "ringing") {
          setLifecycleStatus("connecting");
        }
        await ensureLocalMedia(initialType, initialCamOff);
        if (cancelled || callEndedRef.current) return;

        const entry = getOrCreatePeerConnection(peerId);
        if (!entry) return;

        const incomingSdp = incoming.description.sdp
          ? optimizeOpusSdp(incoming.description.sdp)
          : incoming.description.sdp;

        // Skip duplicate upfront offer retry if this exact remote offer was already applied.
        if (
          entry.pc.remoteDescription?.type === "offer" &&
          incoming.description.sdp &&
          (entry.pc.remoteDescription.sdp === incoming.description.sdp ||
            entry.pc.remoteDescription.sdp === incomingSdp)
        ) {
          replayLocalCandidatesOnce(peerId);
          return;
        }

        const isPolite = session.currentUserId < peerId;
        const readyForOffer =
          !entry.makingOffer &&
          (entry.pc.signalingState === "stable" || entry.isSettingRemoteAnswerPending);
        const offerCollision = !readyForOffer;
        entry.ignoreOffer = !isPolite && offerCollision;
        if (entry.ignoreOffer) return;

        try {
          if (offerCollision && entry.pc.signalingState !== "stable") {
            await entry.pc.setLocalDescription({ type: "rollback" }).catch(() => {});
          }
          try {
            await entry.pc.setRemoteDescription(
              new RTCSessionDescription({ type: incoming.description.type, sdp: incomingSdp }),
            );
          } catch {
            await entry.pc.setRemoteDescription(new RTCSessionDescription(incoming.description));
          }
          await flushQueuedCandidates(entry);

          const answer = await createAndSetOptimizedLocalDescription(entry.pc, "answer");
          if (answer) {
            await sendSignal({
              type: "answer",
              to: peerId,
              description: answer,
            });
          }
          broadcastMediaState();
        } catch {
          // Safe guard against torn-down peer connection.
        }
        return;
      }

      if (incoming.type === "answer" && incoming.description) {
        stopRingtone();
        if (inviteRetryTimerRef.current !== null) {
          window.clearInterval(inviteRetryTimerRef.current);
          inviteRetryTimerRef.current = null;
        }
        if (statusRef.current === "calling" || statusRef.current === "ringing") {
          setLifecycleStatus("connecting");
        }
        replayLocalCandidatesOnce(peerId);
        if (incoming.description.sdp) {
          await applyRemoteAnswerOnce(peerId, incoming.description.sdp);
        }
        return;
      }

      if ((incoming.type === "ice-candidate" || incoming.type === "ice") && incoming.candidate) {
        let entry = peersRef.current.get(peerId);
        if (!entry) {
          await ensureLocalMedia(initialType, initialCamOff);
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

    const sendCalleeAccept = async (answerSdp?: string) => {
      await sendSignal({
        type: "accept",
        callType: initialType,
        media: initialType,
        answerSdp,
        mediaState: { ...localMediaStateRef.current },
      });
    };

    const sendCallerInvite = async (offerSdp?: string) => {
      await sendSignal({
        type: "invite",
        callType: initialType,
        media: initialType,
        isGroup: session.isGroup,
        title: session.title,
        callerName: session.currentUserName,
        callerAvatar: session.currentUserAvatar,
        participantIds: session.participants.map((item) => item.id),
        offerSdp,
      });
    };

    void (async () => {
      await Promise.resolve();
      if (cancelled || callEndedRef.current) return;
      setEffectiveCallType(initialType);
      setElapsedSeconds(0);
      setStatusNotice(null);
      setToasts([]);
      setRemotePeers([]);
      setLocalStream(null);
      setIsScreenSharing(false);
      setIsCameraOff(initialCamOff);
      setNetworkQuality("good");
      setNetworkMetrics({ rttMs: null, jitterMs: null, packetLossPct: null });
      setLifecycleStatus(session.role === "caller" ? "calling" : "connecting");

      const icePromise = fetchIceServers(session.conversationId).then((servers) => {
        pendingIceServersRef.current = servers;
      });
      const mediaReadyPromise = ensureLocalMedia(initialType, initialCamOff);
      const subscribePromise = channelHandle.waitForReady(4000);
      const calleeOfferLookupPromise =
        session.role === "callee" && !session.isGroup && !session.offerSdp
          ? Promise.resolve(
              supabase
                .from("call_sessions")
                .select("offer_sdp, status")
                .eq("id", session.callId)
                .maybeSingle(),
            )
              .then(({ data }) => data)
              .catch(() => null)
          : Promise.resolve(null);

      const [, , subscribed, calleeSessionLookup] = await Promise.all([
        icePromise,
        mediaReadyPromise,
        subscribePromise,
        calleeOfferLookupPromise,
      ]);

      if (cancelled || callEndedRef.current) return;
      if (!subscribed) {
        showToast("Không thể kết nối máy chủ tín hiệu cuộc gọi.", "alert", true);
      }

      if (session.role === "caller") {
        const recipients = session.participants.filter((p) => p.id !== session.currentUserId);
        const directPeerId = !session.isGroup
          ? (session.targetUserId ?? recipients[0]?.id ?? null)
          : null;

        let upfrontOfferSdp: string | undefined = session.offerSdp;
        if (directPeerId && !upfrontOfferSdp) {
          const entry = getOrCreatePeerConnection(directPeerId);
          if (entry && entry.pc.signalingState === "stable") {
            entry.makingOffer = true;
            try {
              const offer = await createAndSetOptimizedLocalDescription(entry.pc, "offer");
              if (offer?.sdp) {
                upfrontOfferSdp = offer.sdp;
              }
            } catch {
              // Fall back cleanly to accept-triggered offer negotiation.
            } finally {
              entry.makingOffer = false;
            }
          }
        }

        if (cancelled || callEndedRef.current) return;

        // Watch call_sessions DB row for answer_sdp / declined status (Dual-Channel signaling).
        const sessionWatchChannel = supabase
          .channel(`call-session-watch:${session.callId}`)
          .on(
            "postgres_changes",
            {
              event: "UPDATE",
              schema: "public",
              table: "call_sessions",
              filter: `id=eq.${session.callId}`,
            },
            (payload) => {
              if (cancelled || callEndedRef.current) return;
              const row = payload.new as {
                status?: string;
                answer_sdp?: string | null;
              } | null;
              if (!row) return;

              if (row.status === "declined" && !hasConnectedRef.current && !session.isGroup) {
                void endCallInternal("rejected", {
                  notifyPeers: false,
                  statusMessage: "Cuộc gọi bị từ chối.",
                });
                return;
              }

              if (row.status === "accepted") {
                stopRingtone();
                if (inviteRetryTimerRef.current !== null) {
                  window.clearInterval(inviteRetryTimerRef.current);
                  inviteRetryTimerRef.current = null;
                }
                if (statusRef.current === "calling" || statusRef.current === "ringing") {
                  setLifecycleStatus("connecting");
                }
                if (directPeerId && row.answer_sdp) {
                  replayLocalCandidatesOnce(directPeerId);
                  void applyRemoteAnswerOnce(directPeerId, row.answer_sdp);
                }
              }
            },
          )
          .subscribe();
        callSessionWatchRef.current = sessionWatchChannel;

        const { error: sessionInsertError } = await supabase.from("call_sessions").upsert(
          {
            id: session.callId,
            conversation_id: session.conversationId,
            caller_id: session.currentUserId,
            callee_id: directPeerId,
            call_type: initialType,
            status: "ringing",
            offer_sdp: upfrontOfferSdp ?? null,
          },
          { onConflict: "id", ignoreDuplicates: true },
        );
        if (sessionInsertError) {
          console.warn("[haloo:call] call_sessions upsert failed:", sessionInsertError.message);
        }

        if (cancelled || callEndedRef.current) return;

        const dispatchInvites = async (includePush: boolean) => {
          if (cancelled || callEndedRef.current || statusRef.current === "connected") return;
          const tasks: Array<Promise<unknown>> = [
            sendCallerInvite(upfrontOfferSdp),
            ...recipients.map((recipient) =>
              sendOneOffBroadcast(supabase, `user-call:${recipient.id}`, "call-signal", {
                type: "invite",
                callId: session.callId,
                conversationId: session.conversationId,
                from: session.currentUserId,
                to: recipient.id,
                callType: initialType,
                media: initialType,
                isGroup: session.isGroup,
                title: session.title,
                callerName: session.currentUserName,
                callerAvatar: session.currentUserAvatar,
                participantIds: session.participants.map((item) => item.id),
                participants: session.participants,
                offerSdp: upfrontOfferSdp,
              }),
            ),
          ];
          if (includePush) {
            tasks.push(
              fetch("/api/push/send", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  type: "call-invite",
                  callId: session.callId,
                  conversationId: session.conversationId,
                  callType: initialType,
                  targetUserId: directPeerId ?? undefined,
                }),
              }).catch(() => null),
            );
          }
          await Promise.allSettled(tasks);
        };

        await dispatchInvites(true);
        let retryCount = 0;
        inviteRetryTimerRef.current = window.setInterval(() => {
          retryCount += 1;
          if (
            retryCount > 3 ||
            statusRef.current === "connecting" ||
            statusRef.current === "connected" ||
            statusRef.current === "reconnecting" ||
            callEndedRef.current
          ) {
            if (inviteRetryTimerRef.current !== null) {
              window.clearInterval(inviteRetryTimerRef.current);
              inviteRetryTimerRef.current = null;
            }
            return;
          }
          void dispatchInvites(false);
        }, 2000);
      } else {
        if (
          calleeSessionLookup &&
          (calleeSessionLookup.status === "declined" ||
            calleeSessionLookup.status === "missed" ||
            calleeSessionLookup.status === "ended")
        ) {
          await endCallInternal("ended", {
            notifyPeers: false,
            statusMessage: "Cuộc gọi đã kết thúc.",
          });
          return;
        }

        const effectiveOfferSdp =
          session.offerSdp ?? calleeSessionLookup?.offer_sdp ?? undefined;
        const callerPeerId = !session.isGroup
          ? (session.targetUserId ??
            session.participants.find((p) => p.id !== session.currentUserId)?.id ??
            null)
          : null;

        let createdAnswerSdp: string | undefined;
        if (callerPeerId && effectiveOfferSdp) {
          const entry = getOrCreatePeerConnection(callerPeerId);
          if (entry && !entry.pc.remoteDescription) {
            const optimizedOffer = optimizeOpusSdp(effectiveOfferSdp);
            try {
              try {
                await entry.pc.setRemoteDescription(
                  new RTCSessionDescription({ type: "offer", sdp: optimizedOffer }),
                );
              } catch {
                await entry.pc.setRemoteDescription(
                  new RTCSessionDescription({ type: "offer", sdp: effectiveOfferSdp }),
                );
              }
              await flushQueuedCandidates(entry);
              const answer = await createAndSetOptimizedLocalDescription(entry.pc, "answer");
              if (answer?.sdp) {
                createdAnswerSdp = answer.sdp;
                await Promise.allSettled([
                  sendSignal({
                    type: "answer",
                    to: callerPeerId,
                    description: answer,
                  }),
                  fetch("/api/calls/respond", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      callId: session.callId,
                      action: "accept",
                      answerSdp: answer.sdp,
                    }),
                  }),
                ]);
                broadcastMediaState();
              }
            } catch {
              // Fall back cleanly if upfront SDP fails.
            }
          }
        }

        if (!createdAnswerSdp) {
          void fetch("/api/calls/respond", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ callId: session.callId, action: "accept" }),
          }).catch(() => {});
        }

        await sendCalleeAccept(createdAnswerSdp);
        let retries = 0;
        acceptRetryTimerRef.current = window.setInterval(() => {
          retries += 1;
          if (
            retries > 2 ||
            statusRef.current === "connected" ||
            (!createdAnswerSdp && peersRef.current.size > 0) ||
            callEndedRef.current
          ) {
            if (acceptRetryTimerRef.current !== null) {
              window.clearInterval(acceptRetryTimerRef.current);
              acceptRetryTimerRef.current = null;
            }
            return;
          }
          void sendCalleeAccept(createdAnswerSdp);
        }, 1200);
      }
    })();

    const handleBeforeUnload = () => {
      if (callEndedRef.current) return;
      callEndedRef.current = true;
      const reason = !hasConnectedRef.current && session.role === "caller" ? "cancelled" : "ended";
      const signalType = !hasConnectedRef.current && session.role === "caller" ? "cancel" : "leave";

      void sendSignal({ type: signalType, reason });
      if (!hasConnectedRef.current && session.role === "caller") {
        for (const recipient of session.participants.filter((p) => p.id !== session.currentUserId)) {
          void sendOneOffBroadcast(supabase, `user-call:${recipient.id}`, "call-signal", {
            type: "cancel",
            callId: session.callId,
            conversationId: session.conversationId,
            from: session.currentUserId,
            to: recipient.id,
          });
        }
      }
      void fetch("/api/calls/respond", {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          callId: session.callId,
          action: "ended",
        }),
      }).catch(() => {});
      void persistSummaryOnce(reason, true, {
        wasConnected: hasConnectedRef.current,
        elapsedSeconds: elapsedSecondsRef.current,
        callType: effectiveCallTypeRef.current,
      });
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
    clearPeerTimers,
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
    triggerIceRestart,
    updateEffectiveCallType,
  ]);

  return {
    status: session ? status : "idle",
    statusNotice: session ? statusNotice : null,
    elapsedSeconds: session ? elapsedSeconds : 0,
    effectiveCallType: session ? effectiveCallType : "audio",
    localStream: session ? localStream : null,
    remotePeers: session ? remotePeers : [],
    isMicMuted: session ? isMicMuted : false,
    isCameraOff: session ? isCameraOff : true,
    isScreenSharing: session ? isScreenSharing : false,
    facingMode,
    toasts: session ? toasts : [],
    networkQuality: session ? networkQuality : "good",
    networkMetrics: session ? networkMetrics : { rttMs: null, jitterMs: null, packetLossPct: null },
    audioLevels: session ? audioLevels : {},
    audioInputDevices,
    audioOutputDevices,
    selectedMicId,
    selectedSpeakerId,
    isSinkIdSupported,
    toggleMic,
    toggleCamera,
    upgradeToVideoCall,
    switchCamera,
    selectMicrophone,
    selectSpeaker,
    toggleScreenShare,
    endCall,
  };
}
