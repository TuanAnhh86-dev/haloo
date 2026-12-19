"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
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
import {
  fetchIceServers,
  getCachedIceServers,
} from "@/lib/call/ice-config";
import { buildCanonicalCallSummary, persistCallLog } from "@/lib/call/call-summary";
import { startOutgoingRing, stopAllCallRingtones } from "@/lib/call/call-audio";
import {
  acquireCallSignalChannel,
  clearActiveTabCallLock,
  clearCallRecoverySnapshot,
  markCallRecoveryConnected,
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
  createVideoBackgroundBlurProcessor,
  supportsVideoBackgroundBlur,
  type VideoBackgroundBlurProcessor,
} from "@/lib/webrtc/background-blur";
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
const MAX_ICE_RESTART_ATTEMPTS = 3;
const STATS_POLL_INTERVAL_MS = 2500;

function supportsAudioOutputSelection(): boolean {
  if (typeof window === "undefined" || typeof HTMLMediaElement === "undefined") return false;
  return typeof (HTMLMediaElement.prototype as { setSinkId?: unknown }).setSinkId === "function";
}

const subscribeNoop = () => () => {};

function getCanShareScreen(): boolean {
  return (
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices) &&
    typeof navigator.mediaDevices.getDisplayMedia === "function"
  );
}

function isMobileCallDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  return (
    /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

async function createReadyBackgroundBlurProcessor(track: MediaStreamTrack) {
  const processor = createVideoBackgroundBlurProcessor(track);
  try {
    await processor.ready;
    return processor;
  } catch (error) {
    processor.dispose();
    throw error;
  }
}

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function isHardwareBusyError(err: unknown): boolean {
  const name = err instanceof DOMException ? err.name : "";
  return name === "NotReadableError" || name === "TrackStartError" || name === "AbortError";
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
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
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
  const [videoInputDevices, setVideoInputDevices] = useState<AudioDeviceOption[]>([]);
  const [selectedMicId, setSelectedMicId] = useState<string>("");
  const [selectedSpeakerId, setSelectedSpeakerId] = useState<string>("");
  const [selectedCameraId, setSelectedCameraId] = useState<string>("");
  const [canSwitchCamera, setCanSwitchCamera] = useState<boolean>(false);
  const canShareScreen = useSyncExternalStore(subscribeNoop, getCanShareScreen, () => false);
  const isBackgroundBlurSupported = useSyncExternalStore(
    subscribeNoop,
    supportsVideoBackgroundBlur,
    () => false,
  );
  const [isBackgroundBlurEnabled, setIsBackgroundBlurEnabled] = useState(false);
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
  const rawCameraTrackRef = useRef<MediaStreamTrack | null>(null);
  const blurProcessorRef = useRef<VideoBackgroundBlurProcessor | null>(null);
  const isBackgroundBlurEnabledRef = useRef(false);
  const isTogglingBlurRef = useRef(false);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const screenAudioSendersRef = useRef<Map<string, RTCRtpSender>>(new Map());
  const peersRef = useRef<Map<string, PeerRuntime>>(new Map());
  const pendingIceServersRef = useRef<RTCIceServer[]>(getCachedIceServers());
  const mediaInitPromiseRef = useRef<Promise<MediaStream | null> | null>(null);
  const selectedMicIdRef = useRef<string>("");
  const selectedCameraIdRef = useRef<string>("");
  const videoInputDevicesRef = useRef<AudioDeviceOption[]>([]);
  const isSwitchingCameraRef = useRef<boolean>(false);
  const isTogglingCameraRef = useRef<boolean>(false);
  const isSwitchingMicRef = useRef<boolean>(false);
  const isTogglingScreenShareRef = useRef<boolean>(false);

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
  const icePromiseRef = useRef<Promise<void> | null>(null);
  const stopRingRef = useRef<(() => void) | null>(null);
  const ringTimeoutRef = useRef<number | null>(null);
  const inviteRetryTimerRef = useRef<number | null>(null);
  const acceptRetryTimerRef = useRef<number | null>(null);
  const durationTimerRef = useRef<number | null>(null);
  const lockHeartbeatRef = useRef<number | null>(null);
  const statsTimerRef = useRef<number | null>(null);
  const toastTimersRef = useRef<Set<number>>(new Set());
  const finishTimerRef = useRef<number | null>(null);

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
      const timerId = window.setTimeout(() => {
        toastTimersRef.current.delete(timerId);
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 3600);
      toastTimersRef.current.add(timerId);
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
    if (finishTimerRef.current !== null) {
      window.clearTimeout(finishTimerRef.current);
      finishTimerRef.current = null;
    }
    for (const toastTimerId of toastTimersRef.current) {
      window.clearTimeout(toastTimerId);
    }
    toastTimersRef.current.clear();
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
      const videoInputs: AudioDeviceOption[] = [];
      let micIdx = 1;
      let spkIdx = 1;
      let camIdx = 1;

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
        } else if (dev.kind === "videoinput" && dev.deviceId) {
          videoInputs.push({
            deviceId: dev.deviceId,
            kind: "videoinput",
            label: dev.label.trim() || `Camera ${camIdx++}`,
          });
        }
      }

      setAudioInputDevices(inputs);
      setAudioOutputDevices(outputs);
      setVideoInputDevices(videoInputs);
      videoInputDevicesRef.current = videoInputs;

      const isTouchCapable =
        typeof window !== "undefined" &&
        (navigator.maxTouchPoints > 0 || window.matchMedia?.("(pointer: coarse)")?.matches);
      setCanSwitchCamera(
        videoInputs.length >= 2 || (Boolean(isTouchCapable) && videoInputs.length >= 1),
      );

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
      if (videoInputs.length > 0) {
        const activeCamId = (
          rawCameraTrackRef.current ?? localStreamRef.current?.getVideoTracks()[0]
        )?.getSettings().deviceId;
        if (activeCamId && videoInputs.some((item) => item.deviceId === activeCamId)) {
          selectedCameraIdRef.current = activeCamId;
          setSelectedCameraId(activeCamId);
        } else if (!selectedCameraIdRef.current) {
          selectedCameraIdRef.current = videoInputs[0].deviceId;
          setSelectedCameraId(videoInputs[0].deviceId);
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

    const blurProcessor = blurProcessorRef.current;
    blurProcessorRef.current = null;
    blurProcessor?.dispose();

    const rawCamTrack = rawCameraTrackRef.current;
    rawCameraTrackRef.current = null;
    if (rawCamTrack) {
      rawCamTrack.enabled = false;
      rawCamTrack.stop();
    }

    stopMediaStreamTracks(screenStreamRef.current);
    screenStreamRef.current = null;
    screenAudioSendersRef.current.clear();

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
    setScreenStream(null);
    setIsScreenSharing(false);
    isBackgroundBlurEnabledRef.current = false;
    setIsBackgroundBlurEnabled(false);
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
      const hadRemotePeers = peersRef.current.size > 0;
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
        clearCallRecoverySnapshot(active.currentUserId, active.callId);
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

        const shouldCloseGroupSession =
          active.isGroup &&
          ((!wasConnected && active.role === "caller") || (wasConnected && !hadRemotePeers));
        if (
          (reason === "cancelled" || reason === "missed" || reason === "ended") &&
          (!active.isGroup || shouldCloseGroupSession)
        ) {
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
          finishTimerRef.current = window.setTimeout(() => {
            finishTimerRef.current = null;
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
    const active = sessionRef.current;
    if (active) {
      markCallRecoveryConnected(
        active.currentUserId,
        active.callId,
        active.connectedAtMs ?? Date.now(),
      );
    }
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

        for (const track of acquired.getAudioTracks()) track.enabled = true;

        const rawCamTrack = hasVideo ? acquired.getVideoTracks()[0] ?? null : null;
        rawCameraTrackRef.current = rawCamTrack;
        if (rawCamTrack && isBackgroundBlurEnabledRef.current && supportsVideoBackgroundBlur()) {
          try {
            const processor = await createReadyBackgroundBlurProcessor(rawCamTrack);
            blurProcessorRef.current = processor;
            acquired.removeTrack(rawCamTrack);
            acquired.addTrack(processor.outputTrack);
          } catch {
            isBackgroundBlurEnabledRef.current = false;
            setIsBackgroundBlurEnabled(false);
          }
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
      const activeScreen = screenStreamRef.current;
      const screenTrack = activeScreen?.getVideoTracks()[0] ?? null;
      const videoTrack = screenTrack ?? activeStream?.getVideoTracks()[0] ?? null;
      const videoOwnerStream = screenTrack ? activeScreen : activeStream;

      if (audioTrack && activeStream) {
        pc.addTrack(audioTrack, activeStream);
      } else {
        pc.addTransceiver("audio", { direction: "recvonly" });
      }

      if (videoTrack && videoOwnerStream) {
        pc.addTrack(videoTrack, videoOwnerStream);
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
            const hasAnotherConnectedPeer =
              active.isGroup &&
              Array.from(peersRef.current.values()).some(
                (other) =>
                  other.peerId !== peerId &&
                  (other.pc.connectionState === "connected" ||
                    other.pc.iceConnectionState === "connected" ||
                    other.pc.iceConnectionState === "completed"),
              );
            if (!hasAnotherConnectedPeer) {
              setLifecycleStatus("reconnecting");
              setStatusNotice("Đang kết nối lại...");
            }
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

  const negotiatePeer = useCallback(
    async (entry: PeerRuntime) => {
      if (callEndedRef.current || entry.makingOffer || entry.pc.signalingState !== "stable") return;
      try {
        entry.makingOffer = true;
        const offer = await createAndSetOptimizedLocalDescription(entry.pc, "offer");
        if (offer) {
          await sendSignal({
            type: "offer",
            to: entry.peerId,
            description: offer,
          });
        }
      } catch {
        // Safe to ignore mid-teardown negotiation errors.
      } finally {
        entry.makingOffer = false;
      }
    },
    [sendSignal],
  );

  const syncTrackToPeers = useCallback(
    async (
      kind: "audio" | "video",
      nextTrack: MediaStreamTrack | null,
      sourceStream?: MediaStream | null,
    ) => {
      const attachStream = sourceStream ?? localStreamRef.current;
      for (const entry of peersRef.current.values()) {
        const transceivers = entry.pc.getTransceivers();
        const matchingTransceiver =
          transceivers.find((t) => t.sender.track?.kind === kind) ??
          transceivers.find((t) => t.receiver.track?.kind === kind);

        if (matchingTransceiver) {
          const wasReceivingOnly =
            matchingTransceiver.direction === "recvonly" ||
            matchingTransceiver.direction === "inactive";
          await matchingTransceiver.sender.replaceTrack(nextTrack).catch(() => {});
          if (kind === "video" && nextTrack && wasReceivingOnly) {
            // Promote recvonly video transceiver to sendrecv and explicitly trigger renegotiation
            // for browsers that do not emit negotiationneeded automatically after replaceTrack.
            matchingTransceiver.direction = "sendrecv";
            if (!entry.makingOffer && entry.pc.signalingState === "stable") {
              void negotiatePeer(entry);
            }
          }
        } else if (nextTrack) {
          if (attachStream) {
            entry.pc.addTrack(nextTrack, attachStream);
          } else {
            entry.pc.addTransceiver(nextTrack, { direction: "sendrecv" });
          }
        }
      }
    },
    [negotiatePeer],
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
    if (!stream || isTogglingCameraRef.current) return;

    isTogglingCameraRef.current = true;
    try {
      if (!isCameraOff) {
        // Truly release and stop video tracks so browser camera hardware LED turns off 100%.
        const blurProcessor = blurProcessorRef.current;
        blurProcessorRef.current = null;
        blurProcessor?.dispose();

        const rawCamTrack = rawCameraTrackRef.current;
        rawCameraTrackRef.current = null;
        if (rawCamTrack) {
          rawCamTrack.enabled = false;
          rawCamTrack.stop();
        }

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

      const camStream = await navigator.mediaDevices.getUserMedia({
        video: buildVideoConstraints(facingModeRef.current, selectedCameraIdRef.current || null),
      });
      if (callEndedRef.current) {
        stopMediaStreamTracks(camStream);
        return;
      }
      const camTrack = camStream.getVideoTracks()[0];
      if (!camTrack) {
        stopMediaStreamTracks(camStream);
        return;
      }

      const actualDeviceId = camTrack.getSettings().deviceId;
      const actualFacing = camTrack.getSettings().facingMode;
      rawCameraTrackRef.current = camTrack;
      let outgoingTrack: MediaStreamTrack = camTrack;
      if (isBackgroundBlurEnabledRef.current && supportsVideoBackgroundBlur()) {
        try {
          const processor = await createReadyBackgroundBlurProcessor(camTrack);
          blurProcessorRef.current = processor;
          outgoingTrack = processor.outputTrack;
        } catch {
          isBackgroundBlurEnabledRef.current = false;
          setIsBackgroundBlurEnabled(false);
        }
      }

      stream.addTrack(outgoingTrack);
      setLocalStream(new MediaStream(stream.getTracks()));
      if (actualDeviceId) {
        selectedCameraIdRef.current = actualDeviceId;
        setSelectedCameraId(actualDeviceId);
      }
      if (actualFacing === "user" || actualFacing === "environment") {
        facingModeRef.current = actualFacing;
        setFacingMode(actualFacing);
      }
      updateEffectiveCallType("video");
      await syncTrackToPeers("video", outgoingTrack, stream);
      setIsCameraOff(false);
      localMediaStateRef.current.videoEnabled = true;
      localMediaStateRef.current.callType = "video";
      broadcastMediaState();
      void refreshAudioDevices();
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
    } finally {
      isTogglingCameraRef.current = false;
    }
  }, [
    broadcastMediaState,
    isCameraOff,
    refreshAudioDevices,
    showToast,
    syncTrackToPeers,
    updateEffectiveCallType,
  ]);

  const upgradeToVideoCall = useCallback(async () => {
    if (effectiveCallTypeRef.current === "video" && !isCameraOff) return;
    await toggleCamera();
  }, [isCameraOff, toggleCamera]);

  const toggleBackgroundBlur = useCallback(async () => {
    if (isTogglingBlurRef.current || !supportsVideoBackgroundBlur()) return;
    const stream = localStreamRef.current;
    if (!stream || isCameraOff || isScreenSharing) {
      showToast("Hãy bật camera để dùng làm mờ nền.", "camera");
      return;
    }

    isTogglingBlurRef.current = true;
    try {
      const nextEnabled = !isBackgroundBlurEnabledRef.current;
      if (nextEnabled) {
        const rawTrack = rawCameraTrackRef.current ?? stream.getVideoTracks()[0] ?? null;
        if (!rawTrack || rawTrack.readyState === "ended") {
          showToast("Không tìm thấy nguồn camera để làm mờ nền.", "video-off", true);
          return;
        }
        rawCameraTrackRef.current = rawTrack;

        const prevProcessor = blurProcessorRef.current;
        blurProcessorRef.current = null;
        prevProcessor?.dispose();

        const processor = await createReadyBackgroundBlurProcessor(rawTrack);
        blurProcessorRef.current = processor;

        for (const existingVideo of stream.getVideoTracks()) {
          stream.removeTrack(existingVideo);
          if (existingVideo !== rawTrack) {
            existingVideo.enabled = false;
            existingVideo.stop();
          }
        }
        stream.addTrack(processor.outputTrack);
        setLocalStream(new MediaStream(stream.getTracks()));
        await syncTrackToPeers("video", processor.outputTrack, stream);
        isBackgroundBlurEnabledRef.current = true;
        setIsBackgroundBlurEnabled(true);
      } else {
        const processor = blurProcessorRef.current;
        blurProcessorRef.current = null;
        const outputTrack = processor?.outputTrack ?? null;
        processor?.dispose();

        const rawTrack = rawCameraTrackRef.current;
        for (const existingVideo of stream.getVideoTracks()) {
          stream.removeTrack(existingVideo);
          if (existingVideo !== rawTrack && existingVideo !== outputTrack) {
            existingVideo.enabled = false;
            existingVideo.stop();
          }
        }

        if (rawTrack && rawTrack.readyState === "live") {
          stream.addTrack(rawTrack);
          setLocalStream(new MediaStream(stream.getTracks()));
          await syncTrackToPeers("video", rawTrack, stream);
        } else {
          const fallbackStream = await navigator.mediaDevices.getUserMedia({
            video: buildVideoConstraints(facingModeRef.current, selectedCameraIdRef.current || null),
          });
          const nextRaw = fallbackStream.getVideoTracks()[0];
          if (nextRaw && !callEndedRef.current) {
            rawCameraTrackRef.current = nextRaw;
            stream.addTrack(nextRaw);
            setLocalStream(new MediaStream(stream.getTracks()));
            await syncTrackToPeers("video", nextRaw, stream);
          } else {
            stopMediaStreamTracks(fallbackStream);
          }
        }

        isBackgroundBlurEnabledRef.current = false;
        setIsBackgroundBlurEnabled(false);
      }
    } catch {
      showToast("Không thể chuyển chế độ làm mờ nền.", "video-off", true);
    } finally {
      isTogglingBlurRef.current = false;
    }
  }, [isCameraOff, isScreenSharing, showToast, syncTrackToPeers]);

  const replaceLocalCameraTrack = useCallback(
    async ({
      targetFacing,
      targetDeviceId,
    }: {
      targetFacing: "user" | "environment";
      targetDeviceId?: string | null;
    }) => {
      const stream = localStreamRef.current;
      if (!stream || isCameraOff || isScreenSharing || isSwitchingCameraRef.current) return;

      isSwitchingCameraRef.current = true;
      const prevFacing = facingModeRef.current;
      const currentTrack = rawCameraTrackRef.current ?? stream.getVideoTracks()[0];
      const prevDeviceId =
        currentTrack?.getSettings().deviceId ?? selectedCameraIdRef.current ?? "";

      // Step 1: Release current video tracks BEFORE requesting the target camera so Android/mobile
      // hardware locks are freed cleanly without triggering NotReadableError.
      const prevBlur = blurProcessorRef.current;
      blurProcessorRef.current = null;
      prevBlur?.dispose();

      const prevRawTrack = rawCameraTrackRef.current;
      rawCameraTrackRef.current = null;
      if (prevRawTrack) {
        prevRawTrack.enabled = false;
        prevRawTrack.stop();
      }

      for (const oldTrack of stream.getVideoTracks()) {
        oldTrack.enabled = false;
        oldTrack.stop();
        stream.removeTrack(oldTrack);
      }
      setLocalStream(new MediaStream(stream.getTracks()));

      const tryOpenVideo = async (
        constraints: MediaTrackConstraints,
        retryBusy = true,
      ): Promise<MediaStream> => {
        try {
          return await navigator.mediaDevices.getUserMedia({
            video: constraints,
            audio: false,
          });
        } catch (err) {
          if (retryBusy && isHardwareBusyError(err)) {
            await delayMs(150);
            return await navigator.mediaDevices.getUserMedia({
              video: constraints,
              audio: false,
            });
          }
          throw err;
        }
      };

      const candidateConstraints: MediaTrackConstraints[] = [];
      if (targetDeviceId) {
        candidateConstraints.push(buildVideoConstraints(targetFacing, targetDeviceId, false));
      } else {
        candidateConstraints.push(buildVideoConstraints(targetFacing, null, true));
        const otherDevice = videoInputDevicesRef.current.find(
          (dev) => dev.deviceId && dev.deviceId !== prevDeviceId,
        );
        if (otherDevice) {
          candidateConstraints.push(buildVideoConstraints(targetFacing, otherDevice.deviceId, false));
        }
        candidateConstraints.push(buildVideoConstraints(targetFacing, null, false));
      }

      let acquiredStream: MediaStream | null = null;
      let lastError: unknown = null;

      try {
        for (let idx = 0; idx < candidateConstraints.length; idx += 1) {
          try {
            acquiredStream = await tryOpenVideo(candidateConstraints[idx], idx === 0);
            if (acquiredStream.getVideoTracks()[0]) break;
          } catch (err) {
            lastError = err;
            const errName = err instanceof DOMException ? err.name : "";
            if (errName === "NotAllowedError" || errName === "PermissionDeniedError") {
              break;
            }
          }
        }

        const nextTrack = acquiredStream?.getVideoTracks()[0] ?? null;
        if (callEndedRef.current) {
          stopMediaStreamTracks(acquiredStream);
          return;
        }
        if (!nextTrack) {
          stopMediaStreamTracks(acquiredStream);
          throw lastError ?? new DOMException("Unable to open camera", "NotFoundError");
        }

        const settings = nextTrack.getSettings();
        rawCameraTrackRef.current = nextTrack;
        let outgoingTrack: MediaStreamTrack = nextTrack;
        if (isBackgroundBlurEnabledRef.current && supportsVideoBackgroundBlur()) {
          try {
            const processor = await createReadyBackgroundBlurProcessor(nextTrack);
            blurProcessorRef.current = processor;
            outgoingTrack = processor.outputTrack;
          } catch {
            isBackgroundBlurEnabledRef.current = false;
            setIsBackgroundBlurEnabled(false);
          }
        }

        stream.addTrack(outgoingTrack);
        setLocalStream(new MediaStream(stream.getTracks()));
        await syncTrackToPeers("video", outgoingTrack, stream);

        const resolvedFacing: "user" | "environment" =
          settings.facingMode === "environment" || settings.facingMode === "user"
            ? settings.facingMode
            : targetFacing;
        facingModeRef.current = resolvedFacing;
        setFacingMode(resolvedFacing);

        if (settings.deviceId) {
          selectedCameraIdRef.current = settings.deviceId;
          setSelectedCameraId(settings.deviceId);
        }
        void refreshAudioDevices();
      } catch (err) {
        // Attempt to restore previous camera so the user isn't left with a blank feed.
        let restored = false;
        const restoreOptions = [
          ...(prevDeviceId ? [buildVideoConstraints(prevFacing, prevDeviceId, false)] : []),
          buildVideoConstraints(prevFacing, null, false),
        ];
        for (const constraint of restoreOptions) {
          try {
            const fallbackStream = await tryOpenVideo(constraint, false);
            const fallbackTrack = fallbackStream.getVideoTracks()[0];
            if (fallbackTrack) {
              rawCameraTrackRef.current = fallbackTrack;
              let outgoingFallback: MediaStreamTrack = fallbackTrack;
              if (isBackgroundBlurEnabledRef.current && supportsVideoBackgroundBlur()) {
                try {
                  const processor = await createReadyBackgroundBlurProcessor(fallbackTrack);
                  blurProcessorRef.current = processor;
                  outgoingFallback = processor.outputTrack;
                } catch {
                  isBackgroundBlurEnabledRef.current = false;
                  setIsBackgroundBlurEnabled(false);
                }
              }
              stream.addTrack(outgoingFallback);
              setLocalStream(new MediaStream(stream.getTracks()));
              await syncTrackToPeers("video", outgoingFallback, stream);
              restored = true;
              break;
            }
          } catch {
            // Try next fallback constraint.
          }
        }
        if (!restored) {
          await syncTrackToPeers("video", null);
          setIsCameraOff(true);
          localMediaStateRef.current.videoEnabled = false;
          broadcastMediaState();
        }
        showToast(getCameraErrorMessage(err, "flip"), "camera", true);
      } finally {
        isSwitchingCameraRef.current = false;
      }
    },
    [broadcastMediaState, isCameraOff, isScreenSharing, refreshAudioDevices, showToast, syncTrackToPeers],
  );

  const switchCamera = useCallback(async () => {
    const nextFacing: "user" | "environment" =
      facingModeRef.current === "user" ? "environment" : "user";
    await replaceLocalCameraTrack({ targetFacing: nextFacing });
  }, [replaceLocalCameraTrack]);

  const selectCamera = useCallback(
    async (deviceId: string) => {
      if (!deviceId) return;
      selectedCameraIdRef.current = deviceId;
      setSelectedCameraId(deviceId);
      const stream = localStreamRef.current;
      if (!stream || isCameraOff || isScreenSharing) return;
      await replaceLocalCameraTrack({
        targetFacing: facingModeRef.current,
        targetDeviceId: deviceId,
      });
    },
    [isCameraOff, isScreenSharing, replaceLocalCameraTrack],
  );

  const selectMicrophone = useCallback(
    async (deviceId: string) => {
      if (!deviceId || isSwitchingMicRef.current) return;
      selectedMicIdRef.current = deviceId;
      setSelectedMicId(deviceId);

      const stream = localStreamRef.current;
      if (!stream) return;

      isSwitchingMicRef.current = true;
      try {
        const nextAudio = await navigator.mediaDevices.getUserMedia({
          audio: buildVoiceAudioConstraints(deviceId),
          video: false,
        });
        if (callEndedRef.current) {
          stopMediaStreamTracks(nextAudio);
          return;
        }
        const nextTrack = nextAudio.getAudioTracks()[0];
        if (!nextTrack) {
          stopMediaStreamTracks(nextAudio);
          return;
        }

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
      } finally {
        isSwitchingMicRef.current = false;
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

    const shouldRestoreCamera = wasCameraOnBeforeShareRef.current;
    wasCameraOnBeforeShareRef.current = false;

    stopMediaStreamTracks(screen);
    screenStreamRef.current = null;
    setScreenStream(null);
    setIsScreenSharing(false);
    localMediaStateRef.current.screenSharing = false;

    const removeScreenAudioSenders = () => {
      for (const [peerId, audioSender] of screenAudioSendersRef.current.entries()) {
        const peerEntry = peersRef.current.get(peerId);
        if (peerEntry && peerEntry.pc.signalingState !== "closed") {
          try {
            peerEntry.pc.removeTrack(audioSender);
          } catch {
            // Ignore sender removal failures mid-teardown.
          }
        }
      }
      screenAudioSendersRef.current.clear();
    };

    const stream = localStreamRef.current;
    if (shouldRestoreCamera && stream) {
      try {
        const camStream = await navigator.mediaDevices.getUserMedia({
          video: buildVideoConstraints(facingModeRef.current, selectedCameraIdRef.current || null),
        });
        if (callEndedRef.current) {
          stopMediaStreamTracks(camStream);
          removeScreenAudioSenders();
          return;
        }
        const camTrack = camStream.getVideoTracks()[0];
        if (camTrack) {
          rawCameraTrackRef.current = camTrack;
          let outgoingTrack: MediaStreamTrack = camTrack;
          if (isBackgroundBlurEnabledRef.current && supportsVideoBackgroundBlur()) {
            try {
              const processor = await createReadyBackgroundBlurProcessor(camTrack);
              blurProcessorRef.current = processor;
              outgoingTrack = processor.outputTrack;
            } catch {
              isBackgroundBlurEnabledRef.current = false;
              setIsBackgroundBlurEnabled(false);
            }
          }
          stream.addTrack(outgoingTrack);
          setLocalStream(new MediaStream(stream.getTracks()));
          removeScreenAudioSenders();
          await syncTrackToPeers("video", outgoingTrack, stream);
          setIsCameraOff(false);
          localMediaStateRef.current.videoEnabled = true;
        } else {
          stopMediaStreamTracks(camStream);
          removeScreenAudioSenders();
        }
      } catch {
        removeScreenAudioSenders();
        await syncTrackToPeers("video", null);
        setIsCameraOff(true);
        localMediaStateRef.current.videoEnabled = false;
      }
    } else {
      removeScreenAudioSenders();
      await syncTrackToPeers("video", null);
    }

    broadcastMediaState();
    showToast("Đã dừng chia sẻ màn hình.", "screen-share");
  }, [broadcastMediaState, showToast, syncTrackToPeers]);

  const toggleScreenShare = useCallback(async () => {
    if (isTogglingScreenShareRef.current) return;
    isTogglingScreenShareRef.current = true;
    try {
      if (isScreenSharing) {
        await stopScreenShare();
        return;
      }

      const isMobileDevice = isMobileCallDevice();
      if (!getCanShareScreen()) {
        showToast(
          isMobileDevice
            ? "Trình duyệt trên điện thoại này không hỗ trợ chia sẻ màn hình. Hãy bật camera và chuyển sang Camera sau để quay thay thế."
            : "Trình duyệt này không hỗ trợ chia sẻ màn hình.",
          "screen-share",
          true,
        );
        return;
      }

      let displayStream: MediaStream;
      if (isMobileDevice) {
        displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      } else {
        try {
          displayStream = await navigator.mediaDevices.getDisplayMedia({
            video: true,
            audio: true,
          });
        } catch (audioShareErr) {
          const name = audioShareErr instanceof DOMException ? audioShareErr.name : "";
          if (name === "NotAllowedError" || name === "AbortError") {
            throw audioShareErr;
          }
          // Fallback if OS / browser declines display-audio capture.
          displayStream = await navigator.mediaDevices.getDisplayMedia({
            video: true,
            audio: false,
          });
        }
      }

      if (callEndedRef.current) {
        stopMediaStreamTracks(displayStream);
        return;
      }

      const screenTrack = displayStream.getVideoTracks()[0];
      if (!screenTrack) {
        stopMediaStreamTracks(displayStream);
        return;
      }

      wasCameraOnBeforeShareRef.current = !isCameraOff;
      if (!isCameraOff && localStreamRef.current) {
        const prevBlur = blurProcessorRef.current;
        blurProcessorRef.current = null;
        prevBlur?.dispose();

        const prevRaw = rawCameraTrackRef.current;
        rawCameraTrackRef.current = null;
        if (prevRaw) {
          prevRaw.enabled = false;
          prevRaw.stop();
        }

        for (const camTrack of localStreamRef.current.getVideoTracks()) {
          camTrack.enabled = false;
          camTrack.stop();
          localStreamRef.current.removeTrack(camTrack);
        }
        setLocalStream(new MediaStream(localStreamRef.current.getTracks()));
        setIsCameraOff(true);
        localMediaStateRef.current.videoEnabled = false;
      }

      screenStreamRef.current = displayStream;
      setScreenStream(displayStream);
      setIsScreenSharing(true);
      updateEffectiveCallType("video");
      localMediaStateRef.current.screenSharing = true;
      localMediaStateRef.current.callType = "video";

      // Attach screen audio before syncing video so both tracks batch into one negotiation cycle.
      const screenAudioTrack = displayStream.getAudioTracks()[0] ?? null;
      if (screenAudioTrack) {
        for (const entry of peersRef.current.values()) {
          if (entry.pc.signalingState !== "closed") {
            const sender = entry.pc.addTrack(screenAudioTrack, displayStream);
            screenAudioSendersRef.current.set(entry.peerId, sender);
          }
        }
      }

      await syncTrackToPeers("video", screenTrack, displayStream);

      broadcastMediaState();
      showToast("Bạn đang chia sẻ màn hình.", "screen-share");

      screenTrack.onended = () => {
        void stopScreenShare();
      };
    } catch (err) {
      const errorName = err instanceof DOMException ? err.name : err instanceof Error ? err.name : "";
      if (
        isMobileCallDevice() &&
        (errorName === "NotSupportedError" || errorName === "TypeError" || errorName === "InvalidStateError")
      ) {
        showToast(
          "Trình duyệt trên điện thoại này không hỗ trợ chia sẻ màn hình. Hãy bật camera và chuyển sang Camera sau để quay thay thế.",
          "screen-share",
          true,
        );
        return;
      }
      const aborted =
        err instanceof DOMException &&
        (err.name === "AbortError" || err.name === "NotAllowedError");
      if (!aborted) {
        showToast("Không thể bắt đầu chia sẻ màn hình.", "screen-share", true);
      }
    } finally {
      isTogglingScreenShareRef.current = false;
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

  useEffect(
    () => () => {
      audioLevelMonitorRef.current?.dispose();
      audioLevelMonitorRef.current = null;
    },
    [],
  );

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
    const isConnectedRecovery = Boolean(session.isReloadRecovery && session.connectedAtMs);
    callEndedRef.current = false;
    hasConnectedRef.current = isConnectedRecovery;
    logPersistedRef.current = false;
    elapsedSecondsRef.current = isConnectedRecovery && session.connectedAtMs
      ? Math.max(1, Math.floor((Date.now() - session.connectedAtMs) / 1000))
      : 0;

    const initialType: CallType = session.callType ?? session.media ?? "audio";
    const initialCamOff = initialType === "audio" || Boolean(session.initialCameraOff);
    effectiveCallTypeRef.current = initialType;
    statusRef.current = isConnectedRecovery
      ? "reconnecting"
      : session.role === "caller"
        ? "calling"
        : "connecting";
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

    if (session.role === "caller" && !isConnectedRecovery) {
      const elapsedSinceStartMs = session.startedAtMs
        ? Math.max(0, Date.now() - session.startedAtMs)
        : 0;
      const remainingRingMs = Math.max(6000, CALL_RING_TIMEOUT_MS - elapsedSinceStartMs);
      stopRingtone();
      stopRingRef.current = startOutgoingRing();
      ringTimeoutRef.current = window.setTimeout(() => {
        if (!hasConnectedRef.current && !callEndedRef.current) {
          void endCallInternal("missed", {
            notifyPeers: true,
            statusMessage: "Không có phản hồi.",
          });
        }
      }, remainingRingMs);
    } else if (isConnectedRecovery) {
      if (durationTimerRef.current !== null) {
        window.clearInterval(durationTimerRef.current);
      }
      durationTimerRef.current = window.setInterval(() => {
        elapsedSecondsRef.current += 1;
        setElapsedSeconds(elapsedSecondsRef.current);
      }, 1000);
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

    const repliedJoinPeers = new Set<string>();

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

      if (incoming.type === "invite") {
        if (session.role === "callee") {
          await Promise.all([icePromiseRef.current, ensureLocalMedia(initialType, initialCamOff)]);
          if (cancelled || callEndedRef.current) return;

          if (incoming.offerSdp) {
            const entry = getOrCreatePeerConnection(peerId);
            if (entry && !entry.pc.remoteDescription && entry.pc.signalingState === "stable") {
              const incomingSdp = optimizeOpusSdp(incoming.offerSdp);
              try {
                try {
                  await entry.pc.setRemoteDescription(
                    new RTCSessionDescription({ type: "offer", sdp: incomingSdp }),
                  );
                } catch {
                  await entry.pc.setRemoteDescription(
                    new RTCSessionDescription({ type: "offer", sdp: incoming.offerSdp }),
                  );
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
                // Safe guard against late invite offer race.
              }
            }
          } else if (session.isGroup && !peersRef.current.has(peerId)) {
            void sendSignal({
              type: "join",
              to: peerId,
              callType: initialType,
              media: initialType,
              mediaState: { ...localMediaStateRef.current },
            });
          }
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
        await Promise.all([icePromiseRef.current, ensureLocalMedia(initialType, initialCamOff)]);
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
          } else if (
            incoming.forceRenegotiate &&
            existingEntry.pc.signalingState === "stable"
          ) {
            // Remote peer reloaded tab and needs a fresh offer to re-establish media.
            void negotiatePeer(existingEntry);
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
          } else if (session.isGroup && !repliedJoinPeers.has(peerId)) {
            // Higher-ID participant already in call announces itself so lower-ID newcomer initiates WebRTC mesh.
            repliedJoinPeers.add(peerId);
            void sendSignal({
              type: "join",
              to: peerId,
              callType: initialType,
              media: initialType,
              mediaState: { ...localMediaStateRef.current },
            });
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
        await Promise.all([icePromiseRef.current, ensureLocalMedia(initialType, initialCamOff)]);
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
          await Promise.all([icePromiseRef.current, ensureLocalMedia(initialType, initialCamOff)]);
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

    const sendCalleeAccept = async (answerSdp?: string, forceRenegotiate?: boolean) => {
      await sendSignal({
        type: "accept",
        callType: initialType,
        media: initialType,
        answerSdp,
        forceRenegotiate,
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
      setElapsedSeconds(elapsedSecondsRef.current);
      setStatusNotice(isConnectedRecovery ? "Đang kết nối lại..." : null);
      setToasts([]);
      setRemotePeers([]);
      setLocalStream(null);
      setScreenStream(null);
      setIsScreenSharing(false);
      setIsCameraOff(initialCamOff);
      setNetworkQuality("good");
      setNetworkMetrics({ rttMs: null, jitterMs: null, packetLossPct: null });
      setLifecycleStatus(
        isConnectedRecovery
          ? "reconnecting"
          : session.role === "caller"
            ? "calling"
            : "connecting",
      );

      pendingIceServersRef.current = getCachedIceServers(session.conversationId);
      const icePromise = fetchIceServers(session.conversationId).then((servers) => {
        pendingIceServersRef.current = servers;
      });
      icePromiseRef.current = icePromise;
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

      let callerSessionInsertOk = true;
      let callerEarlyInvitesFired = false;
      let calleeSessionLookup: { offer_sdp?: string | null; status?: string | null } | null = null;

      if (session.role === "caller" && !session.isReloadRecovery) {
        const recipients = session.participants.filter((participant) => participant.id !== session.currentUserId);
        const directPeerId = !session.isGroup
          ? (session.targetUserId ?? recipients[0]?.id ?? null)
          : null;

        // Subscribe to DB answer/decline updates immediately at t=0 so fast callees are never missed.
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

              if ((row.status === "missed" || row.status === "ended") && !session.isGroup) {
                void endCallInternal(hasConnectedRef.current ? "ended" : "missed", {
                  notifyPeers: false,
                  statusMessage: "Cuộc gọi đã kết thúc.",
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
                } else if (directPeerId) {
                  void ensureLocalMedia(initialType, initialCamOff).then(() => {
                    if (cancelled || callEndedRef.current) return;
                    const entry = getOrCreatePeerConnection(directPeerId);
                    if (entry?.pc.signalingState === "have-local-offer" && entry.pc.localDescription) {
                      void sendSignal({
                        type: "offer",
                        to: directPeerId,
                        description: entry.pc.localDescription.toJSON(),
                      });
                    }
                  });
                }
              }
            },
          )
          .subscribe();
        callSessionWatchRef.current = sessionWatchChannel;

        const insertPromise = Promise.resolve(
          supabase.from("call_sessions").upsert(
            {
              id: session.callId,
              conversation_id: session.conversationId,
              caller_id: session.currentUserId,
              callee_id: directPeerId,
              call_type: initialType,
              status: "ringing",
              offer_sdp: null,
            },
            { onConflict: "id", ignoreDuplicates: true },
          ),
        ).then(({ error }) => {
          if (cancelled || callEndedRef.current) return false;
          if (error?.code === "42501") {
            callerSessionInsertOk = false;
            void endCallInternal("ended", {
              notifyPeers: false,
              statusMessage: "Call is not allowed in this conversation.",
            });
            return false;
          }
          callerEarlyInvitesFired = true;
          const earlySignalTasks: Promise<unknown>[] = [
            sendCallerInvite(),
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
              }),
            ),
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
          ];
          void Promise.allSettled(earlySignalTasks);
          return true;
        });

        const [subscribed] = await Promise.all([subscribePromise, insertPromise]);
        if (cancelled || callEndedRef.current || !callerSessionInsertOk) return;
        if (!subscribed) {
          showToast("Không thể kết nối máy chủ tín hiệu cuộc gọi.", "alert", true);
          void endCallInternal("ended", {
            notifyPeers: false,
            statusMessage: "Không thể kết nối máy chủ tín hiệu cuộc gọi.",
          });
          return;
        }
      } else {
        const [subscribed, initialCalleeSessionLookup] = await Promise.all([
          subscribePromise,
          calleeOfferLookupPromise,
        ]);

        if (cancelled || callEndedRef.current) return;
        if (!subscribed) {
          showToast("Không thể kết nối máy chủ tín hiệu cuộc gọi.", "alert", true);
          void endCallInternal("ended", {
            notifyPeers: false,
            statusMessage: "Không thể kết nối máy chủ tín hiệu cuộc gọi.",
          });
          return;
        }
        calleeSessionLookup = initialCalleeSessionLookup;
      }

      await Promise.all([icePromise, mediaReadyPromise]);
      if (cancelled || callEndedRef.current) return;

      if (session.role === "caller") {
        const recipients = session.participants.filter((p) => p.id !== session.currentUserId);
        const directPeerId = !session.isGroup
          ? (session.targetUserId ?? recipients[0]?.id ?? null)
          : null;

        let upfrontOfferSdp: string | undefined = session.isReloadRecovery ? undefined : session.offerSdp;
        let upfrontOfferDescription: RTCSessionDescriptionInit | null = null;
        if (directPeerId) {
          const entry = getOrCreatePeerConnection(directPeerId);
          if (!upfrontOfferSdp && entry && !entry.makingOffer && entry.pc.signalingState === "stable") {
            entry.makingOffer = true;
            try {
              const offer = await createAndSetOptimizedLocalDescription(entry.pc, "offer");
              if (offer?.sdp) {
                upfrontOfferSdp = offer.sdp;
                upfrontOfferDescription = offer;
              }
            } catch {
              // Fall back cleanly to accept-triggered offer negotiation.
            } finally {
              entry.makingOffer = false;
            }
          } else if (!upfrontOfferSdp && entry?.pc.localDescription?.type === "offer" && entry.pc.localDescription.sdp) {
            upfrontOfferSdp = entry.pc.localDescription.sdp;
            upfrontOfferDescription = entry.pc.localDescription.toJSON();
          }
        }

        if (cancelled || callEndedRef.current) return;

        if (session.isReloadRecovery && !callSessionWatchRef.current) {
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
                const row = payload.new as { status?: string; answer_sdp?: string | null } | null;
                if (!row) return;
                if (row.status === "declined" && !hasConnectedRef.current && !session.isGroup) {
                  void endCallInternal("rejected", { notifyPeers: false, statusMessage: "Cuộc gọi bị từ chối." });
                } else if ((row.status === "missed" || row.status === "ended") && !session.isGroup) {
                  void endCallInternal(hasConnectedRef.current ? "ended" : "missed", { notifyPeers: false, statusMessage: "Cuộc gọi đã kết thúc." });
                } else if (row.status === "accepted" && directPeerId && row.answer_sdp) {
                  replayLocalCandidatesOnce(directPeerId);
                  void applyRemoteAnswerOnce(directPeerId, row.answer_sdp);
                }
              },
            )
            .subscribe();
          callSessionWatchRef.current = sessionWatchChannel;
        }

        if (upfrontOfferSdp) {
          const { error: sessionUpdateError } = await supabase
            .from("call_sessions")
            .update({ offer_sdp: upfrontOfferSdp })
            .eq("id", session.callId);
          if (sessionUpdateError && process.env.NODE_ENV === "development") {
            console.warn("[haloo:call] call_sessions offer_sdp update failed:", sessionUpdateError.message);
          }
        }

        if (cancelled || callEndedRef.current) return;

        // Re-check row status once in case callee accepted during initial setup
        if (directPeerId) {
          const { data: latestRow } = await supabase
            .from("call_sessions")
            .select("status, answer_sdp")
            .eq("id", session.callId)
            .maybeSingle();
          if (cancelled || callEndedRef.current) return;
          if (latestRow?.status === "declined" && !hasConnectedRef.current && !session.isGroup) {
            await endCallInternal("rejected", { notifyPeers: false, statusMessage: "Cuộc gọi bị từ chối." });
            return;
          }
          if ((latestRow?.status === "missed" || latestRow?.status === "ended") && !session.isGroup) {
            await endCallInternal("missed", { notifyPeers: false, statusMessage: "Cuộc gọi đã kết thúc." });
            return;
          }
          if (latestRow?.status === "accepted") {
            stopRingtone();
            if (statusRef.current === "calling" || statusRef.current === "ringing") {
              setLifecycleStatus("connecting");
            }
            if (latestRow.answer_sdp) {
              replayLocalCandidatesOnce(directPeerId);
              await applyRemoteAnswerOnce(directPeerId, latestRow.answer_sdp);
            } else if (upfrontOfferDescription) {
              await sendSignal({
                type: "offer",
                to: directPeerId,
                description: upfrontOfferDescription,
              });
            }
          }
        }

        if (session.isReloadRecovery && directPeerId && upfrontOfferDescription) {
          // Immediately re-negotiate with remote peer's existing PeerConnection after tab reload.
          await sendSignal({
            type: "offer",
            to: directPeerId,
            description: upfrontOfferDescription,
          });
          broadcastMediaState();
          if (!isConnectedRecovery) {
            await sendCallerInvite(upfrontOfferSdp);
          }
        } else {
          const dispatchInvites = async (includePush: boolean) => {
            if (cancelled || callEndedRef.current || statusRef.current === "connected") return;
            const peerEntry = directPeerId ? peersRef.current.get(directPeerId) : undefined;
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
            if (directPeerId && upfrontOfferDescription && peerEntry && !peerEntry.pc.remoteDescription) {
              tasks.push(
                sendSignal({
                  type: "offer",
                  to: directPeerId,
                  description: upfrontOfferDescription,
                }),
              );
            }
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

          await dispatchInvites(!callerEarlyInvitesFired && !session.isReloadRecovery);
          let retryCount = 0;
          inviteRetryTimerRef.current = window.setInterval(() => {
            retryCount += 1;
            const directConnected = directPeerId
              ? Boolean(peersRef.current.get(directPeerId)?.pc.remoteDescription)
              : false;
            if (
              retryCount > 4 ||
              directConnected ||
              statusRef.current === "connected" ||
              callEndedRef.current
            ) {
              if (inviteRetryTimerRef.current !== null) {
                window.clearInterval(inviteRetryTimerRef.current);
                inviteRetryTimerRef.current = null;
              }
              return;
            }
            void dispatchInvites(false);
          }, 1600);
        }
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

        await sendCalleeAccept(createdAnswerSdp, Boolean(session.isReloadRecovery));
        let retries = 0;
        acceptRetryTimerRef.current = window.setInterval(() => {
          retries += 1;
          const callerPeerEntry = callerPeerId ? peersRef.current.get(callerPeerId) : undefined;
          const hasRemoteOfferApplied = Boolean(
            !session.isGroup && callerPeerEntry?.pc.remoteDescription?.type === "offer",
          );
          if (
            retries > 5 ||
            hasConnectedRef.current ||
            statusRef.current === "connected" ||
            (createdAnswerSdp ? hasRemoteOfferApplied && retries >= 2 : hasRemoteOfferApplied) ||
            callEndedRef.current
          ) {
            if (acceptRetryTimerRef.current !== null) {
              window.clearInterval(acceptRetryTimerRef.current);
              acceptRetryTimerRef.current = null;
            }
            return;
          }
          if (!session.isGroup && callerPeerId && !callerPeerEntry?.pc.remoteDescription && retries === 2) {
            void supabase
              .from("call_sessions")
              .select("offer_sdp")
              .eq("id", session.callId)
              .maybeSingle()
              .then(({ data: row }) => {
                if (!cancelled && !callEndedRef.current && row?.offer_sdp) {
                  void handleSignal({
                    type: "invite",
                    callId: session.callId,
                    conversationId: session.conversationId,
                    from: callerPeerId,
                    offerSdp: row.offer_sdp,
                  });
                }
              });
          }
          void sendCalleeAccept(createdAnswerSdp, Boolean(session.isReloadRecovery));
        }, 1000);
      }
    })();

    const handlePageHideOrReload = () => {
      // Do NOT end or mark calls as missed during browser reload/pagehide:
      // sessionStorage recovery snapshot preserves active/ringing calls across reload,
      // while genuine closed-tab disconnects clean up safely via peer ICE/ring timeouts.
      if (hasConnectedRef.current) {
        const connectedAt =
          session.connectedAtMs ?? Date.now() - elapsedSecondsRef.current * 1000;
        markCallRecoveryConnected(session.currentUserId, session.callId, connectedAt);
      }
      teardownExternalResources();
    };
    window.addEventListener("beforeunload", handlePageHideOrReload);
    window.addEventListener("pagehide", handlePageHideOrReload);

    return () => {
      cancelled = true;
      window.removeEventListener("beforeunload", handlePageHideOrReload);
      window.removeEventListener("pagehide", handlePageHideOrReload);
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
    negotiatePeer,
    persistSummaryOnce,
    refreshAudioDevices,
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
    screenStream: session ? screenStream : null,
    remotePeers: session ? remotePeers : [],
    isMicMuted: session ? isMicMuted : false,
    isCameraOff: session ? isCameraOff : true,
    isScreenSharing: session ? isScreenSharing : false,
    facingMode,
    canSwitchCamera,
    canShareScreen,
    isBackgroundBlurEnabled: session ? isBackgroundBlurEnabled : false,
    isBackgroundBlurSupported,
    toasts: session ? toasts : [],
    networkQuality: session ? networkQuality : "good",
    networkMetrics: session ? networkMetrics : { rttMs: null, jitterMs: null, packetLossPct: null },
    audioLevels: session ? audioLevels : {},
    audioInputDevices,
    audioOutputDevices,
    videoInputDevices,
    selectedMicId,
    selectedSpeakerId,
    selectedCameraId,
    isSinkIdSupported,
    toggleMic,
    toggleCamera,
    toggleBackgroundBlur,
    upgradeToVideoCall,
    switchCamera,
    selectCamera,
    selectMicrophone,
    selectSpeaker,
    toggleScreenShare,
    endCall,
  };
}
