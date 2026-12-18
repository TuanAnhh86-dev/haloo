"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Icon } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { LocalizedText } from "@/components/common/localized-text";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import { formatCallTimer } from "@/lib/call/call-summary";
import type {
  ActiveCallSession,
  AudioDeviceOption,
  CallLifecycleStatus,
  CallType,
  NetworkQualityLevel,
} from "@/lib/call/call-types";
import type { CallNoticeToast, RemotePeerView } from "@/hooks/call/use-webrtc-call";

type Corner = "top-left" | "top-right" | "bottom-left" | "bottom-right";

function StreamAudioPlayer({
  stream,
  speakerDeviceId,
  playbackNonce,
  volume,
  muted,
  onAutoplayBlocked,
}: {
  stream: MediaStream | null;
  speakerDeviceId: string;
  playbackNonce: number;
  volume: number;
  muted: boolean;
  onAutoplayBlocked: () => void;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    const el = audioRef.current;
    return () => {
      if (!el) return;
      el.pause();
      el.srcObject = null;
    };
  }, []);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;

    const syncAndPlay = () => {
      if (!stream) {
        el.pause();
        el.srcObject = null;
        return;
      }
      if (el.srcObject !== stream) el.srcObject = stream;
      el.muted = muted;
      el.volume = Math.max(0, Math.min(1, volume));
      if (!stream?.getAudioTracks().some((track) => track.readyState === "live")) return;
      void el.play().catch(() => onAutoplayBlocked());
    };

    syncAndPlay();
    if (!stream) return;
    stream.addEventListener("addtrack", syncAndPlay);
    stream.addEventListener("removetrack", syncAndPlay);
    const audioTracks = stream.getAudioTracks();
    for (const track of audioTracks) track.addEventListener("unmute", syncAndPlay);
    return () => {
      stream.removeEventListener("addtrack", syncAndPlay);
      stream.removeEventListener("removetrack", syncAndPlay);
      for (const track of audioTracks) track.removeEventListener("unmute", syncAndPlay);
    };
  }, [muted, onAutoplayBlocked, playbackNonce, stream, volume]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.muted = muted;
    el.volume = Math.max(0, Math.min(1, volume));
  }, [muted, volume]);

  useEffect(() => {
    const el = audioRef.current as (HTMLAudioElement & {
      setSinkId?: (id: string) => Promise<void>;
    }) | null;
    if (!el || !speakerDeviceId || typeof el.setSinkId !== "function") return;
    void el.setSinkId(speakerDeviceId).catch(() => {});
  }, [speakerDeviceId]);

  return <audio ref={audioRef} autoPlay playsInline className="hidden" />;
}

function StreamVideoPlayer({
  stream,
  muted = false,
  mirrored = false,
  objectContain = false,
  className = "",
}: {
  stream: MediaStream | null;
  muted?: boolean;
  mirrored?: boolean;
  objectContain?: boolean;
  className?: string;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (stream && el.srcObject !== stream) {
      el.srcObject = stream;
      void el.play().catch(() => {});
    } else if (!stream) {
      el.srcObject = null;
    }
  }, [stream]);

  return (
    <video
      ref={videoRef}
      autoPlay
      muted={muted}
      playsInline
      className={`${objectContain ? "object-contain bg-[var(--media-backdrop)]" : "object-cover"} ${
        mirrored ? "scale-x-[-1]" : ""
      } ${className}`}
    />
  );
}

function hasLiveVideo(stream: MediaStream | null, videoEnabled: boolean, screenSharing: boolean): boolean {
  if (!stream) return false;
  if (!videoEnabled && !screenSharing) return false;
  return stream.getVideoTracks().some((track) => track.readyState === "live" && track.enabled);
}

function GroupParticipantTile({
  participantId,
  displayName,
  avatarUrl,
  stream,
  videoEnabled,
  screenSharing,
  audioEnabled,
  audioLevel,
  isSelf,
  isSelfMuted = false,
  facingMode = "user",
  objectContain = false,
}: {
  participantId: string;
  displayName: string;
  avatarUrl: string | null;
  stream: MediaStream | null;
  videoEnabled: boolean;
  screenSharing: boolean;
  audioEnabled: boolean;
  audioLevel: number;
  isSelf: boolean;
  isSelfMuted?: boolean;
  facingMode?: "user" | "environment";
  objectContain?: boolean;
}) {
  const showVideo = hasLiveVideo(stream, videoEnabled, screenSharing);
  const isSpeaking = audioEnabled && audioLevel > 0.04;

  return (
    <div
      aria-label={displayName}
      className="relative flex min-h-0 min-w-0 items-center justify-center overflow-hidden rounded-2xl border bg-[var(--call-stage-surface)] transition-[border-color,box-shadow] duration-150 motion-reduce:transition-none"
      style={{
        borderColor: isSpeaking ? "var(--call-stage-accent)" : "var(--call-stage-border)",
        boxShadow: isSpeaking
          ? "0 0 0 2px var(--call-stage-accent), 0 0 20px color-mix(in srgb, var(--call-stage-accent) 52%, transparent)"
          : undefined,
      }}
    >
      {showVideo ? (
        <StreamVideoPlayer
          muted
          mirrored={isSelf && facingMode === "user" && !screenSharing}
          objectContain={objectContain || screenSharing}
          stream={stream}
          className="absolute inset-0 h-full w-full"
        />
      ) : (
        <div className="flex flex-col items-center gap-2 px-3 text-center">
          <VoiceWaveRing isRinging={false} level={audioEnabled ? audioLevel : 0}>
            <ProfileAvatar
              className="relative size-16 text-xl sm:size-20"
              profile={{
                id: participantId,
                username: null,
                display_name: displayName,
                avatar_url: avatarUrl,
              }}
            />
          </VoiceWaveRing>
          {!videoEnabled && !screenSharing ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--call-stage-control)] px-2.5 py-0.5 text-[11px] text-[var(--call-stage-muted)]">
              <Icon className="size-3" name="video-off" />
              <LocalizedText text={"Camera đang tắt"} />
            </span>
          ) : null}
        </div>
      )}
      <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between gap-2 sm:bottom-2.5 sm:left-2.5 sm:right-2.5">
        <span className="min-w-0 truncate rounded-full bg-black/65 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-sm sm:text-xs">
          {displayName}{isSelf ? ` (${translateCurrentUiText("Bạn")})` : ""}
        </span>
        {!audioEnabled || isSelfMuted ? (
          <span
            className="grid size-7 shrink-0 place-items-center rounded-full bg-[#ea4335] text-white"
            title={translateCurrentUiText("Đã tắt micro")}
          >
            <Icon className="size-3.5" name="mic-off" />
          </span>
        ) : null}
      </div>
    </div>
  );
}

function formatCallStatusText(status: CallLifecycleStatus, elapsedSeconds: number): string {
  switch (status) {
    case "calling":
      return translateCurrentUiText("Đang gọi...");
    case "ringing":
      return translateCurrentUiText("Đang đổ chuông...");
    case "connecting":
      return translateCurrentUiText("Đang kết nối...");
    case "reconnecting":
      return translateCurrentUiText("Đang kết nối lại...");
    case "connected":
      return formatCallTimer(elapsedSeconds);
    case "ended":
      return translateCurrentUiText("Cuộc gọi đã kết thúc");
    default:
      return "";
  }
}

function NetworkSignalBadge({
  quality,
  metrics,
}: {
  quality: NetworkQualityLevel;
  metrics: { rttMs: number | null; jitterMs: number | null; packetLossPct: number | null };
}) {
  const activeBars = quality === "good" ? 3 : quality === "fair" ? 2 : 1;
  const barColor =
    quality === "good"
      ? "bg-[var(--presence-color)]"
      : quality === "fair"
        ? "bg-[var(--presence-away)]"
        : "bg-[#ea4335]";
  const qualityText = translateCurrentUiText(
    quality === "good"
      ? "Chất lượng kết nối tốt"
      : quality === "fair"
        ? "Kết nối trung bình"
        : "Kết nối yếu",
  );
  const detailParts: string[] = [qualityText];
  if (metrics.rttMs !== null) detailParts.push(`${metrics.rttMs} ms`);
  if (metrics.packetLossPct !== null && metrics.packetLossPct > 0) {
    detailParts.push(`${metrics.packetLossPct}% loss`);
  }
  const title = detailParts.join(" · ");

  return (
    <span
      aria-label={title}
      className="inline-flex h-5 items-end gap-[2px] rounded-full bg-[var(--call-stage-control)] px-2 py-1"
      title={title}
    >
      {[5, 8, 11].map((heightPx, idx) => (
        <span
          key={heightPx}
          className={`w-[2.5px] rounded-full transition-colors ${
            idx < activeBars ? barColor : "bg-[var(--call-stage-muted)]/35"
          }`}
          style={{ height: `${heightPx}px` }}
        />
      ))}
    </span>
  );
}

function VoiceWaveRing({
  level,
  isRinging,
  children,
}: {
  level: number;
  isRinging: boolean;
  children: React.ReactNode;
}) {
  const scale = level > 0.04 ? 1 + Math.min(0.32, level * 0.32) : 1;
  const glowOpacity = level > 0.04 ? Math.min(0.75, 0.22 + level * 0.65) : 0;

  return (
    <div className="relative flex items-center justify-center">
      {isRinging ? (
        <>
          <span className="pointer-events-none absolute -inset-4 animate-ping rounded-full bg-[var(--call-stage-accent)]/20 motion-reduce:animate-none" />
          <span className="pointer-events-none absolute -inset-2 rounded-full bg-[var(--call-stage-accent)]/25" />
        </>
      ) : (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -inset-3 rounded-full bg-[var(--call-stage-accent)]/30 transition-transform duration-150 motion-reduce:transition-none"
          style={{
            transform: `scale(${scale})`,
            opacity: glowOpacity,
          }}
        />
      )}
      {children}
    </div>
  );
}

export function ActiveCallOverlay({
  session,
  effectiveCallType,
  status,
  statusNotice,
  elapsedSeconds,
  localStream,
  screenStream = null,
  remotePeers,
  isMicMuted,
  isCameraOff,
  isScreenSharing,
  facingMode,
  canSwitchCamera = false,
  canShareScreen = false,
  isBackgroundBlurEnabled = false,
  isBackgroundBlurSupported = false,
  toasts,
  isMinimized,
  networkQuality,
  networkMetrics,
  audioLevels,
  audioInputDevices,
  audioOutputDevices,
  videoInputDevices = [],
  selectedMicId,
  selectedSpeakerId,
  selectedCameraId = "",
  isSinkIdSupported,
  isMiniDismissed,
  onDismissMinimized,
  onToggleMinimize,
  onToggleMic,
  onToggleCamera,
  onToggleBackgroundBlur,
  onUpgradeToVideoCall,
  onSwitchCamera,
  onSelectCamera,
  onSelectMicrophone,
  onSelectSpeaker,
  onToggleScreenShare,
  onEndCall,
}: {
  session: ActiveCallSession;
  effectiveCallType: CallType;
  status: CallLifecycleStatus;
  statusNotice: string | null;
  elapsedSeconds: number;
  localStream: MediaStream | null;
  screenStream?: MediaStream | null;
  remotePeers: RemotePeerView[];
  isMicMuted: boolean;
  isCameraOff: boolean;
  isScreenSharing: boolean;
  facingMode: "user" | "environment";
  canSwitchCamera?: boolean;
  canShareScreen?: boolean;
  isBackgroundBlurEnabled?: boolean;
  isBackgroundBlurSupported?: boolean;
  toasts: CallNoticeToast[];
  isMinimized: boolean;
  networkQuality: NetworkQualityLevel;
  networkMetrics: { rttMs: number | null; jitterMs: number | null; packetLossPct: number | null };
  audioLevels: Record<string, number>;
  audioInputDevices: AudioDeviceOption[];
  audioOutputDevices: AudioDeviceOption[];
  videoInputDevices?: AudioDeviceOption[];
  selectedMicId: string;
  selectedSpeakerId: string;
  selectedCameraId?: string;
  isSinkIdSupported: boolean;
  isMiniDismissed?: boolean;
  onDismissMinimized?: () => void;
  onToggleMinimize: () => void;
  onToggleMic: () => void;
  onToggleCamera: () => Promise<void> | void;
  onToggleBackgroundBlur?: () => Promise<void> | void;
  onUpgradeToVideoCall: () => Promise<void> | void;
  onSwitchCamera: () => Promise<void> | void;
  onSelectCamera?: (deviceId: string) => Promise<void> | void;
  onSelectMicrophone: (deviceId: string) => Promise<void> | void;
  onSelectSpeaker: (deviceId: string) => void;
  onToggleScreenShare: () => Promise<void> | void;
  onEndCall: () => void;
}) {
  const stageRootRef = useRef<HTMLDivElement>(null);
  const [showParticipantsDrawer, setShowParticipantsDrawer] = useState(false);
  const [showOptionsMenu, setShowOptionsMenu] = useState(false);
  const [showDeviceSettingsModal, setShowDeviceSettingsModal] = useState(false);
  const [isControlsVisible, setIsControlsVisible] = useState(true);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [playbackNonce, setPlaybackNonce] = useState(0);
  const [speakerVolume, setSpeakerVolume] = useState(1);
  const [isSpeakerMuted, setIsSpeakerMuted] = useState(false);

  // Two-layer fullscreen state: Native Fullscreen API + Viewport Fullscreen fallback (iOS Safari)
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [isViewportFullscreen, setIsViewportFullscreen] = useState(false);
  const [preferContainFit, setPreferContainFit] = useState(false);
  const [isLocalPipCollapsed, setIsLocalPipCollapsed] = useState(false);

  // Draggable snap-to-corner state for local PiP preview
  const [localCorner, setLocalCorner] = useState<Corner>("bottom-right");
  const [localDragDelta, setLocalDragDelta] = useState<{ x: number; y: number } | null>(null);
  const localDragStartRef = useRef<{ pointerId: number; startX: number; startY: number } | null>(null);

  // Draggable free-position coordinates for minimized In-App PiP card
  const [pipCoords, setPipCoords] = useState<{ x: number; y: number } | null>(null);
  const [isPipPointerActive, setIsPipPointerActive] = useState(false);
  const [isDraggingPip, setIsDraggingPip] = useState(false);
  const [isOverPipDismiss, setIsOverPipDismiss] = useState(false);
  const [localMiniDismissed, setLocalMiniDismissed] = useState(false);
  const pipDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const isOverPipDismissRef = useRef(false);
  const pipCardRef = useRef<HTMLDivElement>(null);
  const pipDismissZoneRef = useRef<HTMLDivElement>(null);
  const hideControlsTimerRef = useRef<number | null>(null);

  const effectiveMiniDismissed = isMiniDismissed ?? (isMinimized && localMiniDismissed);

  const isVideoMode = effectiveCallType === "video";
  const isFullscreen = (isNativeFullscreen || isViewportFullscreen) && !isMinimized;

  const exitFullscreenIfActive = useCallback(async () => {
    if (typeof document !== "undefined") {
      const doc = document as Document & {
        webkitFullscreenElement?: Element | null;
        webkitExitFullscreen?: () => Promise<void>;
      };
      const activeFullscreenEl = document.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
      if (activeFullscreenEl) {
        try {
          if (document.exitFullscreen) {
            await document.exitFullscreen();
          } else if (doc.webkitExitFullscreen) {
            await doc.webkitExitFullscreen();
          }
        } catch {
          // Ignore exitFullscreen errors.
        }
      }
    }
    setIsNativeFullscreen(false);
    setIsViewportFullscreen(false);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    if (isNativeFullscreen || isViewportFullscreen) {
      await exitFullscreenIfActive();
      return;
    }

    const container = stageRootRef.current as (HTMLDivElement & {
      webkitRequestFullscreen?: () => Promise<void>;
    }) | null;

    if (container) {
      try {
        if (typeof container.requestFullscreen === "function") {
          await container.requestFullscreen();
          setIsNativeFullscreen(true);
          return;
        }
        if (typeof container.webkitRequestFullscreen === "function") {
          await container.webkitRequestFullscreen();
          setIsNativeFullscreen(true);
          return;
        }
      } catch {
        // Fall through cleanly to viewport fullscreen (e.g. iOS Safari or permission restriction).
      }
    }

    setIsViewportFullscreen(true);
  }, [exitFullscreenIfActive, isNativeFullscreen, isViewportFullscreen]);

  const handleMinimizeFromStage = useCallback(async () => {
    setShowOptionsMenu(false);
    setShowDeviceSettingsModal(false);
    setShowParticipantsDrawer(false);
    setLocalMiniDismissed(false);
    await exitFullscreenIfActive();
    onToggleMinimize();
  }, [exitFullscreenIfActive, onToggleMinimize]);

  // Safety guarantee: fullscreen and minimized states are strictly mutually exclusive.
  useEffect(() => {
    if (!isMinimized) return;
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void>;
    };
    const activeFullscreenEl = document.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
    if (activeFullscreenEl) {
      if (document.exitFullscreen) {
        void document.exitFullscreen().catch(() => {});
      } else if (doc.webkitExitFullscreen) {
        void doc.webkitExitFullscreen().catch(() => {});
      }
    }
    const resetTimer = window.setTimeout(() => {
      setIsNativeFullscreen(false);
      setIsViewportFullscreen(false);
    }, 0);
    return () => window.clearTimeout(resetTimer);
  }, [isMinimized]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element | null };
      const activeEl = document.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
      setIsNativeFullscreen(Boolean(activeEl));
    };
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    document.addEventListener("webkitfullscreenchange", handleFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", handleFullscreenChange);
    };
  }, []);

  const bumpControlsVisibility = useCallback(() => {
    setIsControlsVisible(true);
    if (hideControlsTimerRef.current !== null) {
      window.clearTimeout(hideControlsTimerRef.current);
      hideControlsTimerRef.current = null;
    }
    // Auto-hide controls after 3.5s only when connected in Video mode without open menus.
    if (
      isVideoMode &&
      status === "connected" &&
      !showOptionsMenu &&
      !showDeviceSettingsModal &&
      !showParticipantsDrawer
    ) {
      hideControlsTimerRef.current = window.setTimeout(() => {
        setIsControlsVisible(false);
      }, 3500);
    }
  }, [isVideoMode, showDeviceSettingsModal, showOptionsMenu, showParticipantsDrawer, status]);

  useEffect(() => {
    const syncTimer = window.setTimeout(() => {
      bumpControlsVisibility();
    }, 0);
    return () => {
      window.clearTimeout(syncTimer);
      if (hideControlsTimerRef.current !== null) {
        window.clearTimeout(hideControlsTimerRef.current);
        hideControlsTimerRef.current = null;
      }
    };
  }, [bumpControlsVisibility]);

  // Keep minimized In-App PiP card safely clamped inside viewport
  useEffect(() => {
    if (!isMinimized || effectiveMiniDismissed) return;
    const clampPip = () => {
      const cardWidth = pipCardRef.current?.offsetWidth || 200;
      const cardHeight = pipCardRef.current?.offsetHeight || 220;
      const maxX = Math.max(12, window.innerWidth - cardWidth - 16);
      const maxY = Math.max(12, window.innerHeight - cardHeight - 16);
      setPipCoords((current) => {
        if (!current) {
          return {
            x: maxX,
            y: Math.max(12, window.innerHeight - cardHeight - 104),
          };
        }
        return {
          x: Math.min(maxX, Math.max(12, current.x)),
          y: Math.min(maxY, Math.max(12, current.y)),
        };
      });
    };
    clampPip();
    window.addEventListener("resize", clampPip);
    return () => window.removeEventListener("resize", clampPip);
  }, [effectiveMiniDismissed, isMinimized]);

  const handleAutoplayBlocked = useCallback(() => {
    setAutoplayBlocked(true);
  }, []);

  const primaryPeer = remotePeers[0] ?? null;
  const primaryRemoteMeta = useMemo(() => {
    if (primaryPeer) return primaryPeer;
    const fallback = session.participants.find((p) => p.id !== session.currentUserId);
    return {
      peerId: fallback?.id ?? session.conversationId,
      displayName: fallback?.displayName ?? session.title,
      avatarUrl: fallback?.avatarUrl ?? null,
      stream: null,
      mediaState: {
        audioEnabled: true,
        videoEnabled: effectiveCallType === "video",
        screenSharing: false,
        callType: effectiveCallType,
      },
      connectionState: status,
    } satisfies RemotePeerView;
  }, [
    effectiveCallType,
    primaryPeer,
    session.conversationId,
    session.currentUserId,
    session.participants,
    session.title,
    status,
  ]);

  const anyRemoteHasVideo = remotePeers.some((peer) =>
    hasLiveVideo(peer.stream, peer.mediaState.videoEnabled, peer.mediaState.screenSharing),
  );
  const localHasActiveCamera = Boolean(
    localStream && !isCameraOff && localStream.getVideoTracks().some((t) => t.readyState === "live"),
  );
  const activeSpeakerLevel = Math.max(
    audioLevels[primaryRemoteMeta.peerId] ?? 0,
    audioLevels.local ?? 0,
  );

  const cornerPositionClass: Record<Corner, string> = {
    "top-left": "top-20 left-4 sm:left-6",
    "top-right": "top-20 right-4 sm:right-6",
    "bottom-left": "bottom-24 left-4 sm:bottom-28 sm:left-6",
    "bottom-right": "bottom-24 right-4 sm:bottom-28 sm:right-6",
  };

  function handleLocalPipPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if ((event.target as HTMLElement).closest("button")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    localDragStartRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
    };
    setLocalDragDelta({ x: 0, y: 0 });
  }

  function handleLocalPipPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const start = localDragStartRef.current;
    if (!start || start.pointerId !== event.pointerId) return;
    setLocalDragDelta({
      x: event.clientX - start.startX,
      y: event.clientY - start.startY,
    });
  }

  function handleLocalPipPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const start = localDragStartRef.current;
    if (!start || start.pointerId !== event.pointerId) return;
    localDragStartRef.current = null;
    setLocalDragDelta(null);

    const midX = window.innerWidth / 2;
    const midY = window.innerHeight / 2;
    const isRight = event.clientX >= midX;
    const isBottom = event.clientY >= midY;
    setLocalCorner(`${isBottom ? "bottom" : "top"}-${isRight ? "right" : "left"}`);
  }

  const isPointOverDismissZone = useCallback(
    (
      clientX: number,
      clientY: number,
      nextX: number,
      nextY: number,
      cardWidth: number,
      cardHeight: number,
    ) => {
      const zoneRect = pipDismissZoneRef.current?.getBoundingClientRect();
      const zoneCx = zoneRect ? zoneRect.left + zoneRect.width / 2 : window.innerWidth / 2;
      const zoneCy = zoneRect ? zoneRect.top + zoneRect.height / 2 : window.innerHeight - 52;
      const pointerDistance = Math.hypot(clientX - zoneCx, clientY - zoneCy);
      if (pointerDistance <= 72) return true;

      const cardCenterX = nextX + cardWidth / 2;
      const cardBottomY = nextY + cardHeight;
      return Math.abs(cardCenterX - zoneCx) <= 84 && cardBottomY >= zoneCy - 28;
    },
    [],
  );

  const resetPipDragState = useCallback(() => {
    pipDragRef.current = null;
    isOverPipDismissRef.current = false;
    setIsPipPointerActive(false);
    setIsDraggingPip(false);
    setIsOverPipDismiss(false);
  }, []);

  useEffect(() => {
    if (!isPipPointerActive) return;

    const handleWindowPointerMove = (event: PointerEvent) => {
      const drag = pipDragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      if (event.cancelable) {
        event.preventDefault();
      }
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) > 6) {
        drag.moved = true;
        setIsDraggingPip(true);
      }
      const cardWidth = pipCardRef.current?.offsetWidth || 200;
      const cardHeight = pipCardRef.current?.offsetHeight || 220;
      const maxX = Math.max(12, window.innerWidth - cardWidth - 12);
      const maxDragY = Math.max(12, window.innerHeight - Math.min(cardHeight, 110));
      const nextX = Math.min(maxX, Math.max(12, drag.originX + dx));
      const nextY = Math.min(maxDragY, Math.max(12, drag.originY + dy));
      setPipCoords({ x: nextX, y: nextY });

      if (drag.moved) {
        const over = isPointOverDismissZone(
          event.clientX,
          event.clientY,
          nextX,
          nextY,
          cardWidth,
          cardHeight,
        );
        if (isOverPipDismissRef.current !== over) {
          isOverPipDismissRef.current = over;
          setIsOverPipDismiss(over);
        }
      }
    };

    const handleWindowPointerUp = (event: PointerEvent) => {
      const drag = pipDragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const wasTap = !drag.moved;
      const shouldDismiss = drag.moved && isOverPipDismissRef.current;
      resetPipDragState();

      if (shouldDismiss) {
        setPipCoords(null);
        if (!isCameraOff) {
          void onToggleCamera();
        }
        if (onDismissMinimized) {
          onDismissMinimized();
        } else {
          setLocalMiniDismissed(true);
        }
        return;
      }

      if (wasTap && !(event.target as HTMLElement | null)?.closest("button")) {
        setLocalMiniDismissed(false);
        onToggleMinimize();
        return;
      }

      // If dropped outside the dismiss zone, re-clamp cleanly above bottom safe area
      const cardWidth = pipCardRef.current?.offsetWidth || 200;
      const cardHeight = pipCardRef.current?.offsetHeight || 220;
      const maxX = Math.max(12, window.innerWidth - cardWidth - 12);
      const maxRestY = Math.max(12, window.innerHeight - cardHeight - 16);
      setPipCoords((current) =>
        current
          ? {
              x: Math.min(maxX, Math.max(12, current.x)),
              y: Math.min(maxRestY, Math.max(12, current.y)),
            }
          : current,
      );
    };

    const handleWindowPointerCancel = (event: PointerEvent) => {
      const drag = pipDragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      resetPipDragState();
    };

    window.addEventListener("pointermove", handleWindowPointerMove, { passive: false });
    window.addEventListener("pointerup", handleWindowPointerUp);
    window.addEventListener("pointercancel", handleWindowPointerCancel);
    return () => {
      window.removeEventListener("pointermove", handleWindowPointerMove);
      window.removeEventListener("pointerup", handleWindowPointerUp);
      window.removeEventListener("pointercancel", handleWindowPointerCancel);
    };
  }, [
    isCameraOff,
    isPipPointerActive,
    isPointOverDismissZone,
    onDismissMinimized,
    onToggleCamera,
    onToggleMinimize,
    resetPipDragState,
  ]);

  function handlePipCardPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if ((event.target as HTMLElement).closest("button")) return;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Window pointer listeners still track drag cleanly if pointer capture fails on mobile.
    }
    const rect = pipCardRef.current?.getBoundingClientRect();
    const origin = pipCoords ?? {
      x: rect?.left ?? window.innerWidth - 216,
      y: rect?.top ?? window.innerHeight - 324,
    };
    isOverPipDismissRef.current = false;
    setIsOverPipDismiss(false);
    pipDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: origin.x,
      originY: origin.y,
      moved: false,
    };
    setIsPipPointerActive(true);
  }

  const statusText = statusNotice || formatCallStatusText(status, elapsedSeconds);
  const gridClass =
    remotePeers.length === 0
      ? "grid-cols-1"
      : remotePeers.length === 1
        ? "grid-cols-2"
        : "grid-cols-2 lg:grid-cols-3";
  const isRingingOrCalling = status === "calling" || status === "ringing";
  const showChrome = !isVideoMode || isControlsVisible;
  const shouldContainVideo =
    preferContainFit || primaryRemoteMeta.mediaState.screenSharing;

  return (
    <>
      {/* Always keep audio elements mounted regardless of minimized/video state */}
      {session.participants
        .filter((participant) => participant.id !== session.currentUserId)
        .map((participant) => {
          const peer = remotePeers.find((item) => item.peerId === participant.id);
          return (
            <StreamAudioPlayer
              key={`audio-${participant.id}`}
              muted={isSpeakerMuted}
              onAutoplayBlocked={handleAutoplayBlocked}
              playbackNonce={playbackNonce}
              speakerDeviceId={selectedSpeakerId}
              stream={peer?.stream ?? null}
              volume={speakerVolume}
            />
          );
        })}

      {isMinimized ? (
        !effectiveMiniDismissed ? (
          <>
            <div
              ref={pipCardRef}
              aria-label={translateCurrentUiText("Cuộc gọi đang thu nhỏ")}
              className={`fixed z-[9995] w-48 overflow-hidden rounded-2xl border border-[var(--call-stage-border)] bg-[var(--call-stage-surface)] text-[var(--call-stage-text)] shadow-2xl backdrop-blur-md transition-[transform,opacity] duration-150 touch-none select-none sm:w-56 ${
                isOverPipDismiss ? "scale-90 opacity-85 ring-2 ring-[#ea4335]" : ""
              }`}
              onPointerDown={handlePipCardPointerDown}
              style={{
                left: pipCoords ? `${pipCoords.x}px` : undefined,
                top: pipCoords ? `${pipCoords.y}px` : undefined,
                right: pipCoords ? undefined : "16px",
                bottom: pipCoords ? undefined : "104px",
              }}
            >
          <div className="pointer-events-none touch-none relative flex h-44 w-full cursor-pointer flex-col items-center justify-center bg-[var(--call-stage-bg)]">
            {isVideoMode &&
            hasLiveVideo(
              primaryRemoteMeta.stream,
              primaryRemoteMeta.mediaState.videoEnabled,
              primaryRemoteMeta.mediaState.screenSharing,
            ) ? (
              <StreamVideoPlayer
                muted
                objectContain={shouldContainVideo}
                stream={primaryRemoteMeta.stream}
                className="pointer-events-none touch-none h-full w-full"
              />
            ) : (
              <div className="pointer-events-none touch-none flex flex-col items-center gap-2 px-3 text-center">
                <VoiceWaveRing isRinging={isRingingOrCalling} level={activeSpeakerLevel}>
                  <ProfileAvatar
                    className="relative size-16 text-lg"
                    profile={{
                      id: primaryRemoteMeta.peerId,
                      username: null,
                      display_name: primaryRemoteMeta.displayName,
                      avatar_url: primaryRemoteMeta.avatarUrl,
                    }}
                  />
                </VoiceWaveRing>
                <p className="w-full truncate text-xs font-semibold text-[var(--call-stage-text)]">
                  {session.isGroup ? session.title : primaryRemoteMeta.displayName}
                </p>
              </div>
            )}

            <div className="pointer-events-none absolute left-2 right-2 top-2 flex items-center justify-between gap-1.5">
              <span className="truncate rounded-full border border-[var(--call-stage-border)] bg-[var(--call-stage-surface)] px-2 py-0.5 text-[11px] font-medium tabular-nums text-[var(--call-stage-text)] backdrop-blur-md">
                {status === "connected" ? formatCallTimer(elapsedSeconds) : statusText}
              </span>
              {remotePeers.length > 0 && !primaryRemoteMeta.mediaState.audioEnabled ? (
                <span
                  aria-label={translateCurrentUiText("Đối phương đang tắt micro")}
                  className="grid size-6 shrink-0 place-items-center rounded-full bg-[#ea4335] text-white"
                >
                  <Icon className="size-3.5" name="mic-off" />
                </span>
              ) : null}
            </div>
          </div>

          <div className="touch-none flex items-center justify-around border-t border-[var(--call-stage-border)] bg-[var(--call-stage-surface)] px-2 py-2">
            <button
              aria-label={translateCurrentUiText(isMicMuted ? "Bật micro" : "Tắt micro")}
              className={`grid size-9 place-items-center transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                isMicMuted ? "rounded-xl bg-[#ea4335] text-white" : "rounded-full bg-[var(--call-stage-control)] text-[var(--call-stage-text)] hover:bg-[var(--call-stage-control-hover)]"
              }`}
              onClick={onToggleMic}
              type="button"
            >
              <Icon className="size-4" name={isMicMuted ? "mic-off" : "mic"} />
            </button>
            <button
              aria-label={translateCurrentUiText("Phóng to cuộc gọi")}
              className="grid size-9 place-items-center rounded-full bg-[var(--call-stage-control)] text-[var(--call-stage-text)] transition-colors hover:bg-[var(--call-stage-control-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={() => {
                setLocalMiniDismissed(false);
                onToggleMinimize();
              }}
              type="button"
            >
              <Icon className="size-4" name="maximize" />
            </button>
            <button
              aria-label={translateCurrentUiText("Kết thúc cuộc gọi")}
              className="grid size-9 place-items-center rounded-full bg-[#ea4335] text-white transition-colors hover:bg-[#d93025] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={onEndCall}
              type="button"
            >
              <Icon className="size-4 rotate-[135deg]" name="phone" />
            </button>
          </div>
        </div>
            <div
              aria-hidden="true"
              className={`pointer-events-none fixed left-1/2 z-[9996] flex -translate-x-1/2 flex-col items-center gap-2 transition-all duration-150 ${
                isDraggingPip
                  ? "translate-y-0 scale-100 opacity-100"
                  : "translate-y-3 scale-75 opacity-0"
              }`}
              style={{ bottom: "max(24px, env(safe-area-inset-bottom))" }}
            >
              <span
                className={`whitespace-nowrap rounded-full px-3 py-1 text-[11px] font-medium shadow-lg backdrop-blur-md transition-colors ${
                  isOverPipDismiss
                    ? "bg-[#ea4335] text-white"
                    : "border border-[var(--call-stage-border)] bg-[var(--call-stage-surface)] text-[var(--call-stage-text)]"
                }`}
              >
                <LocalizedText
                  text={
                    isOverPipDismiss
                      ? "Thả để ẩn & tắt camera"
                      : "Kéo xuống đây để ẩn cửa sổ"
                  }
                />
              </span>
              <div
                ref={pipDismissZoneRef}
                className={`grid size-14 place-items-center rounded-full border shadow-2xl backdrop-blur-md transition-all duration-150 ${
                  isOverPipDismiss
                    ? "scale-110 border-white/60 bg-[#ea4335] text-white shadow-[#ea4335]/40"
                    : "border-[var(--call-stage-border)] bg-[var(--call-stage-surface)] text-[var(--call-stage-text)]"
                }`}
              >
                <Icon className="size-6" name="close" />
              </div>
            </div>
          </>
        ) : null
      ) : (
        <div
          ref={stageRootRef}
          aria-modal="true"
          aria-label={session.title}
          className="fixed inset-0 z-[9999] flex h-[100dvh] w-[100dvw] flex-col overflow-hidden bg-[var(--call-stage-bg)] text-[var(--call-stage-text)] select-none"
          onClick={() => bumpControlsVisibility()}
          onMouseMove={() => bumpControlsVisibility()}
          onTouchStart={() => bumpControlsVisibility()}
          role="dialog"
        >
          {/* Floating Minimal Top Bar (Auto-hides alongside bottom pill during connected video call) */}
          <header
            className={`pointer-events-none absolute inset-x-0 top-0 ${
              showOptionsMenu ? "z-50" : "z-30"
            } flex items-center justify-between gap-3 transition-opacity duration-300 ${
              showChrome ? "opacity-100" : "opacity-0"
            }`}
            style={{
              paddingTop: "max(14px, env(safe-area-inset-top))",
              paddingLeft: "max(16px, env(safe-area-inset-left))",
              paddingRight: "max(16px, env(safe-area-inset-right))",
            }}
          >
            {/* Top-left: Name + Timer + Network badge + Minimize to chat PiP */}
            <div className="pointer-events-auto flex min-w-0 items-center gap-2 rounded-full border border-[var(--call-stage-border)] bg-[var(--call-stage-surface)] py-1.5 pl-2 pr-3 shadow-lg backdrop-blur-md">
              <button
                aria-label={translateCurrentUiText("Thu nhỏ cuộc gọi")}
                className="grid size-8 shrink-0 place-items-center rounded-full text-[var(--call-stage-muted)] transition-colors hover:bg-[var(--call-stage-control)] hover:text-[var(--call-stage-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={(e) => {
                  e.stopPropagation();
                  void handleMinimizeFromStage();
                }}
                type="button"
              >
                <Icon className="size-4" name="minimize" />
              </button>
              <span className="max-w-[10rem] truncate text-sm font-medium text-[var(--call-stage-text)] sm:max-w-[16rem]">
                {session.title}
              </span>
              {statusText ? (
                <span className="shrink-0 text-xs font-medium tabular-nums text-[var(--call-stage-muted)]">
                  {statusText}
                </span>
              ) : null}
              {status === "connected" || status === "reconnecting" ? (
                <NetworkSignalBadge metrics={networkMetrics} quality={networkQuality} />
              ) : null}
            </div>

            {/* Top-right: Switch Camera + Group participants + Options (...) */}
            <div className="pointer-events-auto relative z-40 flex shrink-0 items-center gap-2">
              {isVideoMode && localHasActiveCamera && !isScreenSharing && canSwitchCamera ? (
                <button
                  aria-label={translateCurrentUiText("Đổi camera trước/sau")}
                  className="grid size-10 place-items-center rounded-full border border-[var(--call-stage-border)] bg-[var(--call-stage-surface)] text-[var(--call-stage-text)] shadow-lg backdrop-blur-md transition-colors hover:bg-[var(--call-stage-control)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                  data-tooltip={translateCurrentUiText("Đổi camera")}
                  data-tooltip-pos="bottom"
                  onClick={(e) => {
                    e.stopPropagation();
                    void onSwitchCamera();
                  }}
                  type="button"
                >
                  <Icon className="size-5" name="camera-switch" />
                </button>
              ) : null}

              {session.isGroup ? (
                <button
                  aria-expanded={showParticipantsDrawer}
                  aria-label={translateCurrentUiText("Người tham gia cuộc gọi")}
                  className={`flex h-10 items-center gap-1.5 rounded-full border border-[var(--call-stage-border)] px-3 text-xs font-semibold shadow-lg backdrop-blur-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                    showParticipantsDrawer
                      ? "bg-[var(--call-stage-accent)] text-[var(--call-stage-accent-fg)]"
                      : "bg-[var(--call-stage-surface)] text-[var(--call-stage-text)] hover:bg-[var(--call-stage-control)]"
                  }`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowOptionsMenu(false);
                    setShowParticipantsDrawer((prev) => !prev);
                  }}
                  type="button"
                >
                  <Icon className="size-4" name="users" />
                  <span className="tabular-nums">{remotePeers.length + 1}</span>
                </button>
              ) : null}

              {/* Top-right Options Menu (...) button & dropdown */}
              <div className="relative">
                <button
                  aria-expanded={showOptionsMenu}
                  aria-haspopup="menu"
                  aria-label={translateCurrentUiText("Tùy chọn cuộc gọi")}
                  className={`grid size-10 place-items-center rounded-full border border-[var(--call-stage-border)] shadow-lg backdrop-blur-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                    showOptionsMenu
                      ? "bg-[var(--call-stage-accent)] text-[var(--call-stage-accent-fg)]"
                      : "bg-[var(--call-stage-surface)] text-[var(--call-stage-text)] hover:bg-[var(--call-stage-control)]"
                  }`}
                  data-tooltip={translateCurrentUiText("Tùy chọn cuộc gọi")}
                  data-tooltip-align="right"
                  data-tooltip-pos="bottom"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowParticipantsDrawer(false);
                    setShowOptionsMenu((prev) => !prev);
                  }}
                  type="button"
                >
                  <Icon className="size-5" name="more" />
                </button>

                {showOptionsMenu ? (
                  <>
                    <button
                      aria-label={translateCurrentUiText("Đóng")}
                      className="pointer-events-auto fixed inset-0 z-30 cursor-default"
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowOptionsMenu(false);
                      }}
                      tabIndex={-1}
                      type="button"
                    />
                    <div
                      aria-label={translateCurrentUiText("Tùy chọn cuộc gọi")}
                      className="pointer-events-auto absolute right-0 top-[calc(100%+0.5rem)] z-50 w-[min(19.5rem,calc(100vw-2rem))] origin-top-right overflow-hidden rounded-2xl border border-[var(--call-stage-border)] bg-[var(--call-stage-surface)] p-2 text-[var(--call-stage-text)] shadow-2xl backdrop-blur-md"
                      onClick={(e) => e.stopPropagation()}
                      role="menu"
                    >
                      <button
                        className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-[var(--call-stage-text)] transition-colors hover:bg-[var(--call-stage-control)]"
                        onClick={() => {
                          setShowOptionsMenu(false);
                          void toggleFullscreen();
                        }}
                        role="menuitem"
                        type="button"
                      >
                        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--call-stage-control)] text-[var(--call-stage-text)]">
                          <Icon className="size-4" name={isFullscreen ? "minimize" : "maximize"} />
                        </span>
                        <span className="flex-1 truncate">
                          <LocalizedText
                            text={isFullscreen ? "Thoát toàn màn hình" : "Chuyển sang toàn màn hình"}
                          />
                        </span>
                      </button>

                      {isVideoMode && anyRemoteHasVideo ? (
                        <button
                          className="mt-0.5 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-[var(--call-stage-text)] transition-colors hover:bg-[var(--call-stage-control)]"
                          onClick={() => {
                            setShowOptionsMenu(false);
                            setPreferContainFit((prev) => !prev);
                          }}
                          role="menuitem"
                          type="button"
                        >
                          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--call-stage-control)] text-[var(--call-stage-text)]">
                            <Icon className="size-4" name={preferContainFit ? "fit-cover" : "fit-contain"} />
                          </span>
                          <span className="flex-1 truncate">
                            <LocalizedText text={preferContainFit ? "Tràn viền" : "Toàn khung"} />
                          </span>
                        </button>
                      ) : null}

                      {isVideoMode &&
                      localHasActiveCamera &&
                      !isScreenSharing &&
                      isBackgroundBlurSupported &&
                      onToggleBackgroundBlur ? (
                        <button
                          aria-checked={isBackgroundBlurEnabled}
                          className="mt-0.5 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-[var(--call-stage-text)] transition-colors hover:bg-[var(--call-stage-control)]"
                          onClick={() => {
                            setShowOptionsMenu(false);
                            void onToggleBackgroundBlur();
                          }}
                          role="menuitemcheckbox"
                          type="button"
                        >
                          <span
                            className={`grid size-8 shrink-0 place-items-center rounded-full ${
                              isBackgroundBlurEnabled
                                ? "bg-[var(--call-stage-accent)] text-[#062e6f]"
                                : "bg-[var(--call-stage-control)] text-[var(--call-stage-text)]"
                            }`}
                          >
                            <Icon className="size-4" name="blur" />
                          </span>
                          <span className="flex-1 truncate">
                            <LocalizedText
                              text={isBackgroundBlurEnabled ? "Tắt làm mờ nền" : "Làm mờ nền"}
                            />
                          </span>
                        </button>
                      ) : null}

                      <div className="my-1 h-px bg-[var(--call-stage-border)]" role="separator" />

                      <div className="space-y-2 rounded-xl px-3 py-2">
                        <div className="flex items-center gap-2.5">
                          <button
                            aria-label={translateCurrentUiText(isSpeakerMuted ? "Bật tiếng loa" : "Tắt tiếng loa")}
                            className={`grid size-8 shrink-0 place-items-center rounded-full transition-colors ${
                              isSpeakerMuted || speakerVolume === 0
                                ? "bg-[#ea4335] text-white"
                                : "bg-[var(--call-stage-control)] text-[var(--call-stage-text)] hover:bg-[var(--call-stage-control-hover)]"
                            }`}
                            onClick={() => setIsSpeakerMuted((prev) => !prev)}
                            type="button"
                          >
                            <Icon
                              className="size-4"
                              name={isSpeakerMuted || speakerVolume === 0 ? "volume-off" : "volume"}
                            />
                          </button>
                          <div className="flex min-w-0 flex-1 flex-col gap-1">
                            <div className="flex items-center justify-between text-xs text-[var(--call-stage-text)]">
                              <label className="font-medium" htmlFor="call-options-volume">
                                <LocalizedText text={"Âm lượng cuộc gọi"} />
                              </label>
                              <span className="tabular-nums text-[11px] text-[var(--call-stage-muted)]">
                                {isSpeakerMuted ? "0%" : `${Math.round(speakerVolume * 100)}%`}
                              </span>
                            </div>
                            <input
                              id="call-options-volume"
                              className="h-1.5 w-full cursor-pointer accent-[var(--call-stage-accent)]"
                              max={1}
                              min={0}
                              onChange={(e) => {
                                const nextVol = Number(e.target.value);
                                setSpeakerVolume(nextVol);
                                if (nextVol > 0 && isSpeakerMuted) {
                                  setIsSpeakerMuted(false);
                                }
                              }}
                              step={0.05}
                              type="range"
                              value={isSpeakerMuted ? 0 : speakerVolume}
                            />
                          </div>
                        </div>

                        {isSinkIdSupported && audioOutputDevices.length > 0 ? (
                          <div className="pt-1">
                            <label className="sr-only" htmlFor="call-options-speaker-select">
                              <LocalizedText text={"Chọn đầu ra âm thanh"} />
                            </label>
                            <select
                              id="call-options-speaker-select"
                              className="w-full rounded-xl border border-[var(--call-stage-border)] bg-[var(--call-stage-control)] px-2.5 py-2 text-xs text-[var(--call-stage-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                              onChange={(e) => onSelectSpeaker(e.target.value)}
                              value={selectedSpeakerId}
                            >
                              {audioOutputDevices.map((dev) => (
                                <option key={dev.deviceId} value={dev.deviceId} className="bg-[var(--surface-panel)] text-[var(--foreground)]">
                                  {dev.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        ) : null}
                      </div>

                      <div className="my-1 h-px bg-[var(--call-stage-border)]" role="separator" />

                      <button
                        className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-[var(--call-stage-text)] transition-colors hover:bg-[var(--call-stage-control)]"
                        onClick={() => {
                          setShowOptionsMenu(false);
                          setShowDeviceSettingsModal(true);
                        }}
                        role="menuitem"
                        type="button"
                      >
                        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--call-stage-control)] text-[var(--call-stage-text)]">
                          <Icon className="size-4" name="settings" />
                        </span>
                        <span className="flex-1 truncate">
                          <LocalizedText text={"Cài đặt thiết bị"} />
                        </span>
                      </button>
                    </div>
                  </>
                ) : null}
              </div>
            </div>
          </header>

          {/* Main Stage */}
          <div
            className={`relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[var(--call-stage-bg)] ${
              isFullscreen ? "p-0" : isVideoMode && anyRemoteHasVideo ? "sm:p-3" : ""
            }`}
            onDoubleClick={() => {
              if (isVideoMode && anyRemoteHasVideo) {
                void toggleFullscreen();
              }
            }}
          >
            {/* Toasts & Autoplay blocked prompt */}
            <div
              className="pointer-events-none absolute left-1/2 z-40 flex -translate-x-1/2 flex-col items-center gap-2"
              style={{ top: "max(64px, calc(env(safe-area-inset-top) + 52px))" }}
            >
              {autoplayBlocked ? (
                <button
                  className="pointer-events-auto flex items-center gap-2 rounded-full bg-[#34a853] px-4 py-2 text-xs font-semibold text-white shadow-xl hover:bg-[#2d9247]"
                  onClick={(e) => {
                    e.stopPropagation();
                    setAutoplayBlocked(false);
                    setPlaybackNonce((n) => n + 1);
                  }}
                  type="button"
                >
                  <Icon className="size-4" name="volume" />
                  <span><LocalizedText text={"Không nhận được âm thanh? Chạm vào đây"} /></span>
                </button>
              ) : null}
              {toasts.map((toast) => (
                <div
                  key={toast.id}
                  className={`flex items-center gap-2 rounded-full px-3.5 py-2 text-xs font-medium shadow-lg backdrop-blur-md ${
                    toast.isError
                      ? "bg-[#ea4335]/90 text-white"
                      : "border border-[var(--call-stage-border)] bg-[var(--call-stage-surface)] text-[var(--call-stage-text)]"
                  }`}
                  role="status"
                >
                  <Icon className="size-4 shrink-0" name={toast.icon} />
                  <span><LocalizedText text={toast.message} /></span>
                </div>
              ))}
            </div>

            {/* Audio Call Stage OR Remote Camera Off / Connecting */}
            {!session.isGroup && (!isVideoMode || remotePeers.length === 0 || !anyRemoteHasVideo) ? (
              <div className="flex flex-col items-center px-6 text-center">
                <VoiceWaveRing isRinging={isRingingOrCalling} level={activeSpeakerLevel}>
                  <ProfileAvatar
                    className="relative size-28 text-3xl shadow-2xl sm:size-36"
                    profile={{
                      id: primaryRemoteMeta.peerId,
                      username: null,
                      display_name: session.isGroup ? session.title : primaryRemoteMeta.displayName,
                      avatar_url: primaryRemoteMeta.avatarUrl,
                    }}
                  />
                </VoiceWaveRing>
                <h3 className="mt-7 text-2xl font-semibold text-[var(--call-stage-text)] sm:text-3xl">
                  {session.isGroup ? session.title : primaryRemoteMeta.displayName}
                </h3>
                <p className="mt-2 text-sm font-medium text-[var(--call-stage-muted)] tabular-nums">
                  {statusText}
                </p>

                {remotePeers.length > 0 ? (
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    {!primaryRemoteMeta.mediaState.audioEnabled ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--status-error-surface)] px-3 py-1 text-xs font-medium text-[var(--status-error)]">
                        <Icon className="size-3.5" name="mic-off" />
                        <LocalizedText text={"Đối phương đang tắt micro"} />
                      </span>
                    ) : null}
                    {isVideoMode &&
                    status === "connected" &&
                    !primaryRemoteMeta.mediaState.videoEnabled &&
                    !primaryRemoteMeta.mediaState.screenSharing ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--call-stage-border)] bg-[var(--call-stage-surface)] px-3 py-1 text-xs font-medium text-[var(--call-stage-muted)] backdrop-blur-md">
                        <Icon className="size-3.5" name="video-off" />
                        <LocalizedText text={"Camera đang tắt"} />
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : !session.isGroup ? (
              /* 1-1 Full Remote Video Stage */
              <div
                className={`relative h-full w-full overflow-hidden bg-black ${
                  isFullscreen ? "rounded-none" : "sm:rounded-2xl"
                }`}
              >
                <StreamVideoPlayer
                  muted
                  objectContain={shouldContainVideo}
                  stream={primaryRemoteMeta.stream}
                  className="h-full w-full"
                />
                {!primaryRemoteMeta.mediaState.audioEnabled ? (
                  <span
                    className="absolute left-1/2 z-20 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-[var(--call-stage-border)] bg-[var(--call-stage-surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--status-error)] backdrop-blur-md"
                    style={{ bottom: "max(92px, calc(env(safe-area-inset-bottom) + 84px))" }}
                  >
                    <Icon className="size-3.5" name="mic-off" />
                    <LocalizedText text={"Đối phương đang tắt micro"} />
                  </span>
                ) : null}
              </div>
            ) : (
              /* Group WebRTC Mesh Grid */
              <div
                className={`grid h-full min-h-0 w-full auto-rows-fr gap-2 overflow-y-auto p-2 pb-24 sm:gap-3 sm:p-4 sm:pb-28 ${gridClass}`}
                style={{ paddingTop: "max(64px, calc(env(safe-area-inset-top) + 54px))" }}
              >
                <GroupParticipantTile
                  participantId={session.currentUserId}
                  displayName={session.currentUserName}
                  avatarUrl={session.currentUserAvatar}
                  stream={isScreenSharing ? screenStream : localStream}
                  videoEnabled={!isCameraOff || isScreenSharing}
                  screenSharing={isScreenSharing}
                  audioEnabled={!isMicMuted}
                  audioLevel={audioLevels.local ?? 0}
                  isSelf
                  isSelfMuted={isMicMuted}
                  facingMode={facingMode}
                />
                {remotePeers.map((peer) => {
                  const showVideo = hasLiveVideo(
                    peer.stream,
                    peer.mediaState.videoEnabled,
                    peer.mediaState.screenSharing,
                  );
                  const peerLevel = audioLevels[peer.peerId] ?? 0;
                  const peerIsSpeaking = peer.mediaState.audioEnabled && peerLevel > 0.04;
                  return (
                    <div
                      key={peer.peerId}
                      className={`relative flex min-h-0 min-w-0 items-center justify-center overflow-hidden border border-[var(--call-stage-border)] bg-[var(--call-stage-surface)] ${
                        isFullscreen ? "rounded-none" : "rounded-2xl"
                      }`}
                      style={
                        peerIsSpeaking
                          ? {
                              borderColor: "var(--call-stage-accent)",
                              boxShadow:
                                "0 0 0 2px var(--call-stage-accent), 0 0 20px color-mix(in srgb, var(--call-stage-accent) 52%, transparent)",
                            }
                          : undefined
                      }
                    >
                      {showVideo ? (
                        <StreamVideoPlayer
                          muted
                          objectContain={preferContainFit || peer.mediaState.screenSharing}
                          stream={peer.stream}
                          className="h-full w-full"
                        />
                      ) : (
                        <div className="flex flex-col items-center gap-2 px-4 text-center">
                          <VoiceWaveRing isRinging={false} level={peerLevel}>
                            <ProfileAvatar
                              className="relative size-20 text-xl"
                              profile={{
                                id: peer.peerId,
                                username: null,
                                display_name: peer.displayName,
                                avatar_url: peer.avatarUrl,
                              }}
                            />
                          </VoiceWaveRing>
                          {!peer.mediaState.videoEnabled ? (
                            <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-[var(--call-stage-control)] px-2.5 py-0.5 text-[11px] text-[var(--call-stage-muted)]">
                              <Icon className="size-3" name="video-off" />
                              <LocalizedText text={"Camera đang tắt"} />
                            </span>
                          ) : null}
                        </div>
                      )}
                      <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2">
                        <span className="truncate rounded-full bg-black/60 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-sm">
                          {peer.displayName}
                        </span>
                        {!peer.mediaState.audioEnabled ? (
                          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[#ea4335] text-white">
                            <Icon className="size-3.5" name="mic-off" />
                          </span>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Draggable Snap-to-Corner Self Preview (PiP) */}
            {isVideoMode && !session.isGroup && !isMinimized && (localHasActiveCamera || isScreenSharing) ? (
              isLocalPipCollapsed ? (
                <button
                  aria-label={translateCurrentUiText("Hiện khung hình")}
                  className={`absolute z-20 flex items-center gap-1.5 rounded-full border border-[var(--call-stage-border)] bg-[var(--call-stage-surface)] px-3 py-1.5 text-xs font-medium text-[var(--call-stage-text)] shadow-xl backdrop-blur-md transition-colors hover:bg-[var(--call-stage-control)] ${cornerPositionClass[localCorner]}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsLocalPipCollapsed(false);
                  }}
                  type="button"
                >
                  <Icon className="size-3.5 text-[var(--call-stage-accent)]" name={isScreenSharing ? "screen-share" : "video"} />
                  <span><LocalizedText text={isScreenSharing ? "Đang chia sẻ" : "Bạn"} /></span>
                </button>
              ) : (
                <div
                  aria-label={translateCurrentUiText("Khung hình của bạn")}
                  className={`group absolute z-20 h-36 w-28 cursor-grab overflow-hidden rounded-[16px] border border-[var(--call-stage-border)] bg-[var(--call-stage-surface)] shadow-2xl touch-none active:cursor-grabbing sm:h-44 sm:w-32 ${cornerPositionClass[localCorner]}`}
                  onClick={(e) => e.stopPropagation()}
                  onPointerDown={handleLocalPipPointerDown}
                  onPointerMove={handleLocalPipPointerMove}
                  onPointerUp={handleLocalPipPointerUp}
                  style={
                    localDragDelta
                      ? { transform: `translate3d(${localDragDelta.x}px, ${localDragDelta.y}px, 0)` }
                      : undefined
                  }
                >
                  <button
                    aria-label={translateCurrentUiText("Thu gọn khung hình")}
                    className="absolute right-1.5 top-1.5 z-10 grid size-6 place-items-center rounded-full bg-black/55 text-white/90 opacity-100 transition-opacity hover:bg-black/80 sm:opacity-0 sm:group-hover:opacity-100"
                    onClick={() => setIsLocalPipCollapsed(true)}
                    type="button"
                  >
                    <Icon className="size-3.5" name="minimize" />
                  </button>
                  {isScreenSharing && screenStream ? (
                    <StreamVideoPlayer
                      mirrored={false}
                      muted
                      objectContain
                      stream={screenStream}
                      className="h-full w-full"
                    />
                  ) : localHasActiveCamera ? (
                    <StreamVideoPlayer
                      mirrored={facingMode === "user" && !isScreenSharing}
                      muted
                      stream={localStream}
                      className="h-full w-full"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 p-2 text-center">
                      <Icon className="size-5 text-[var(--call-stage-accent)]" name="screen-share" />
                      <span className="text-[11px] font-medium text-[var(--call-stage-text)]">
                        <LocalizedText text={"Đang chia sẻ"} />
                      </span>
                    </div>
                  )}
                </div>
              )
            ) : null}

            {/* Group Participants Drawer */}
            {showParticipantsDrawer && session.isGroup ? (
              <aside
                className="absolute right-4 z-30 flex w-64 flex-col rounded-2xl border border-[var(--call-stage-border)] bg-[var(--call-stage-surface)] p-3 shadow-2xl backdrop-blur-md"
                onClick={(e) => e.stopPropagation()}
                style={{
                  top: "max(64px, calc(env(safe-area-inset-top) + 52px))",
                  bottom: "max(96px, calc(env(safe-area-inset-bottom) + 84px))",
                }}
              >
                <div className="mb-2 flex items-center justify-between pb-2">
                  <p className="text-sm font-semibold text-[var(--call-stage-text)]">
                    <LocalizedText text={"Thành viên trong cuộc gọi"} />
                  </p>
                  <button
                    aria-label={translateCurrentUiText("Đóng")}
                    className="grid size-7 place-items-center rounded-full text-[var(--call-stage-muted)] hover:bg-[var(--call-stage-control)] hover:text-[var(--call-stage-text)]"
                    onClick={() => setShowParticipantsDrawer(false)}
                    type="button"
                  >
                    <Icon className="size-4" name="close" />
                  </button>
                </div>
                <ul className="space-y-1.5 overflow-y-auto pr-1">
                  <li className="flex items-center gap-2.5 rounded-xl bg-[var(--call-stage-control)]/55 px-2.5 py-2">
                    <ProfileAvatar
                      className="size-8 text-xs"
                      profile={{
                        id: session.currentUserId,
                        username: null,
                        display_name: session.currentUserName,
                        avatar_url: session.currentUserAvatar,
                      }}
                    />
                    <span className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--call-stage-text)]">
                      {session.currentUserName} ({translateCurrentUiText("Bạn")})
                    </span>
                    <Icon
                      className={`size-3.5 ${isMicMuted ? "text-[#ea4335]" : "text-[var(--presence-color)]"}`}
                      name={isMicMuted ? "mic-off" : "mic"}
                    />
                  </li>
                  {remotePeers.map((peer) => (
                    <li
                      key={peer.peerId}
                      className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 hover:bg-[var(--call-stage-control)]/45"
                    >
                      <ProfileAvatar
                        className="size-8 text-xs"
                        profile={{
                          id: peer.peerId,
                          username: null,
                          display_name: peer.displayName,
                          avatar_url: peer.avatarUrl,
                        }}
                      />
                      <span className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--call-stage-text)]">
                        {peer.displayName}
                      </span>
                      <Icon
                        className={`size-3.5 ${peer.mediaState.audioEnabled ? "text-[var(--presence-color)]" : "text-[#ea4335]"}`}
                        name={peer.mediaState.audioEnabled ? "mic" : "mic-off"}
                      />
                      <Icon
                        className={`size-3.5 ${peer.mediaState.videoEnabled ? "text-[var(--presence-color)]" : "text-[var(--call-stage-muted)]"}`}
                        name={peer.mediaState.videoEnabled ? "video" : "video-off"}
                      />
                    </li>
                  ))}
                </ul>
              </aside>
            ) : null}

            {/* Clean Device Settings Modal (Camera, Mic, Speaker) */}
            {showDeviceSettingsModal ? (
              <div
                aria-label={translateCurrentUiText("Cài đặt thiết bị")}
                className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay-backdrop)] p-4 backdrop-blur-sm"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowDeviceSettingsModal(false);
                }}
                role="dialog"
              >
                <div
                  className="w-full max-w-md rounded-2xl border border-[var(--call-stage-border)] bg-[var(--surface-panel)] p-5 text-[var(--foreground)] shadow-2xl"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="mb-4 flex items-center justify-between">
                    <h4 className="text-base font-semibold text-[var(--foreground)]">
                      <LocalizedText text={"Cài đặt thiết bị"} />
                    </h4>
                    <button
                      aria-label={translateCurrentUiText("Đóng")}
                      className="grid size-8 place-items-center rounded-full bg-[var(--surface-elevated)] text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                      onClick={() => setShowDeviceSettingsModal(false)}
                      type="button"
                    >
                      <Icon className="size-4" name="close" />
                    </button>
                  </div>

                  <div className="space-y-4">
                    {/* Camera selector + Live preview */}
                    <div>
                      <span className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                        Camera
                      </span>
                      <div className="flex items-center gap-3">
                        <div className="min-w-0 flex-1 space-y-2">
                          <select
                            aria-label="Camera"
                            className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3 py-2 text-xs text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                            disabled={!onSelectCamera || videoInputDevices.length === 0}
                            onChange={(e) => void onSelectCamera?.(e.target.value)}
                            value={selectedCameraId}
                          >
                            {videoInputDevices.length === 0 ? (
                              <option value="">{translateCurrentUiText("Mặc định hệ thống")}</option>
                            ) : (
                              videoInputDevices.map((dev) => (
                                <option key={dev.deviceId} value={dev.deviceId} className="bg-[var(--surface-panel)] text-[var(--foreground)]">
                                  {dev.label}
                                </option>
                              ))
                            )}
                          </select>
                          {(isVideoMode &&
                            localHasActiveCamera &&
                            !isScreenSharing &&
                            canSwitchCamera) ||
                          (isVideoMode &&
                            localHasActiveCamera &&
                            !isScreenSharing &&
                            isBackgroundBlurSupported &&
                            onToggleBackgroundBlur) ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {isVideoMode &&
                              localHasActiveCamera &&
                              !isScreenSharing &&
                              canSwitchCamera ? (
                                <button
                                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)]"
                                  onClick={() => void onSwitchCamera()}
                                  type="button"
                                >
                                  <Icon className="size-3.5" name="camera-switch" />
                                  <span>
                                    <LocalizedText text={"Đổi camera trước/sau"} />
                                  </span>
                                </button>
                              ) : null}
                              {isVideoMode &&
                              localHasActiveCamera &&
                              !isScreenSharing &&
                              isBackgroundBlurSupported &&
                              onToggleBackgroundBlur ? (
                                <button
                                  aria-pressed={isBackgroundBlurEnabled}
                                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                                    isBackgroundBlurEnabled
                                      ? "bg-[var(--accent)] text-[var(--accent-contrast)]"
                                      : "bg-[var(--surface-elevated)] text-[var(--foreground)] hover:bg-[var(--surface-hover)]"
                                  }`}
                                  onClick={() => void onToggleBackgroundBlur()}
                                  type="button"
                                >
                                  <Icon className="size-3.5" name="blur" />
                                  <span>
                                    <LocalizedText
                                      text={isBackgroundBlurEnabled ? "Tắt làm mờ nền" : "Làm mờ nền"}
                                    />
                                  </span>
                                </button>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                        <div className="grid h-16 w-24 shrink-0 place-items-center overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--call-stage-bg)]">
                          {localHasActiveCamera ? (
                            <StreamVideoPlayer
                              mirrored={facingMode === "user" && !isScreenSharing}
                              muted
                              stream={localStream}
                              className="h-full w-full"
                            />
                          ) : (
                            <Icon className="size-5 text-[var(--text-muted)]" name="video-off" />
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Microphone selector */}
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]" htmlFor="modal-mic-select">
                        <LocalizedText text={"Micro"} />
                      </label>
                      <select
                        id="modal-mic-select"
                        className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3 py-2 text-xs text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                        onChange={(e) => void onSelectMicrophone(e.target.value)}
                        value={selectedMicId}
                      >
                        {audioInputDevices.length === 0 ? (
                          <option value="">{translateCurrentUiText("Mặc định hệ thống")}</option>
                        ) : (
                          audioInputDevices.map((dev) => (
                            <option key={dev.deviceId} value={dev.deviceId} className="bg-[var(--surface-panel)] text-[var(--foreground)]">
                              {dev.label}
                            </option>
                          ))
                        )}
                      </select>
                    </div>

                    {/* Speaker & Volume */}
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]" htmlFor="modal-speaker-select">
                        <LocalizedText text={"Loa"} />
                      </label>
                      {isSinkIdSupported && audioOutputDevices.length > 0 ? (
                        <select
                          id="modal-speaker-select"
                          className="mb-2.5 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3 py-2 text-xs text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                          onChange={(e) => onSelectSpeaker(e.target.value)}
                          value={selectedSpeakerId}
                        >
                          {audioOutputDevices.map((dev) => (
                            <option key={dev.deviceId} value={dev.deviceId} className="bg-[var(--surface-panel)] text-[var(--foreground)]">
                              {dev.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <p className="mb-2.5 rounded-xl bg-[var(--surface-elevated)] px-3 py-2 text-[11px] text-[var(--text-secondary)]">
                          <LocalizedText text={"Trình duyệt dùng loa mặc định hệ thống"} />
                        </p>
                      )}
                      <div className="flex items-center gap-2.5">
                        <button
                          aria-label={translateCurrentUiText(isSpeakerMuted ? "Bật tiếng loa" : "Tắt tiếng loa")}
                          className={`grid size-8 shrink-0 place-items-center rounded-full transition-colors ${
                            isSpeakerMuted || speakerVolume === 0
                              ? "bg-[#ea4335] text-white"
                              : "bg-[var(--surface-elevated)] text-[var(--foreground)] hover:bg-[var(--surface-hover)]"
                          }`}
                          onClick={() => setIsSpeakerMuted((prev) => !prev)}
                          type="button"
                        >
                          <Icon
                            className="size-4"
                            name={isSpeakerMuted || speakerVolume === 0 ? "volume-off" : "volume"}
                          />
                        </button>
                        <input
                          aria-label={translateCurrentUiText("Âm lượng cuộc gọi")}
                          className="h-1.5 flex-1 cursor-pointer accent-[var(--accent)]"
                          max={1}
                          min={0}
                          onChange={(e) => {
                            const nextVol = Number(e.target.value);
                            setSpeakerVolume(nextVol);
                            if (nextVol > 0 && isSpeakerMuted) {
                              setIsSpeakerMuted(false);
                            }
                          }}
                          step={0.05}
                          type="range"
                          value={isSpeakerMuted ? 0 : speakerVolume}
                        />
                        <span className="w-9 text-right text-xs tabular-nums text-[var(--text-secondary)]">
                          {isSpeakerMuted ? "0%" : `${Math.round(speakerVolume * 100)}%`}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="mt-5 flex justify-end">
                    <button
                      className="rounded-xl bg-[var(--accent)] px-5 py-2 text-xs font-semibold text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-strong)]"
                      onClick={() => setShowDeviceSettingsModal(false)}
                      type="button"
                    >
                      <LocalizedText text={"Xong"} />
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
          </div>

          {/* Floating Bottom Pill Control Bar (Material You / Google Meet style - Compact 4 buttons) */}
          <div
            className={`pointer-events-none absolute inset-x-0 z-30 flex justify-center px-4 transition-all duration-300 ${
              showChrome ? "translate-y-0 opacity-100" : "translate-y-6 opacity-0"
            }`}
            style={{ bottom: "max(20px, env(safe-area-inset-bottom))" }}
          >
            <div
              className="pointer-events-auto flex items-center gap-2.5 rounded-full border border-[var(--call-stage-border)] bg-[var(--call-stage-surface)] px-3.5 py-2.5 shadow-2xl backdrop-blur-md sm:gap-3 sm:px-4"
              onClick={(e) => e.stopPropagation()}
            >
              {/* 1. Mic */}
              <button
                aria-label={translateCurrentUiText(isMicMuted ? "Bật micro" : "Tắt micro")}
                className={`relative grid size-12 place-items-center transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                  isMicMuted
                    ? "rounded-2xl bg-[#ea4335] text-white hover:bg-[#d93025]"
                    : "rounded-full bg-[var(--call-stage-control)] text-[var(--call-stage-text)] hover:bg-[var(--call-stage-control-hover)]"
                }`}
                data-tooltip={translateCurrentUiText(isMicMuted ? "Bật micro" : "Tắt micro")}
                data-tooltip-pos="top"
                onClick={onToggleMic}
                type="button"
              >
                <Icon className="size-5" name={isMicMuted ? "mic-off" : "mic"} />
              </button>

              {/* 2. Camera */}
              <button
                aria-label={translateCurrentUiText(
                  !isVideoMode
                    ? "Chuyển sang gọi video"
                    : isCameraOff
                      ? "Bật camera"
                      : "Tắt camera",
                )}
                className={`relative grid size-12 place-items-center transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                  !isVideoMode
                    ? "rounded-full bg-[var(--call-stage-control)] text-[var(--call-stage-text)] hover:bg-[var(--call-stage-control-hover)]"
                    : isCameraOff
                      ? "rounded-2xl bg-[#ea4335] text-white hover:bg-[#d93025]"
                      : "rounded-full bg-[var(--call-stage-control)] text-[var(--call-stage-text)] hover:bg-[var(--call-stage-control-hover)]"
                }`}
                data-tooltip={translateCurrentUiText(
                  !isVideoMode
                    ? "Chuyển sang gọi video"
                    : isCameraOff
                      ? "Bật camera"
                      : "Tắt camera",
                )}
                data-tooltip-pos="top"
                onClick={() => {
                  if (!isVideoMode) {
                    void onUpgradeToVideoCall();
                  } else {
                    void onToggleCamera();
                  }
                }}
                type="button"
              >
                <Icon
                  className="size-5"
                  name={!isVideoMode ? "video" : isCameraOff ? "video-off" : "video"}
                />
              </button>

              {/* Keep this control visible so unsupported mobile browsers can show a recovery hint. */}
              <button
                aria-pressed={isScreenSharing}
                data-share-supported={canShareScreen ? "true" : "false"}
                aria-label={translateCurrentUiText(
                  isScreenSharing ? "Dừng chia sẻ màn hình" : "Chia sẻ màn hình",
                )}
                className={`relative grid size-12 place-items-center transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                  isScreenSharing
                    ? "rounded-2xl bg-[var(--call-stage-accent)] text-[var(--call-stage-accent-fg)]"
                    : "rounded-full bg-[var(--call-stage-control)] text-[var(--call-stage-text)] hover:bg-[var(--call-stage-control-hover)]"
                }`}
                data-tooltip={translateCurrentUiText(
                  isScreenSharing ? "Dừng chia sẻ màn hình" : "Chia sẻ màn hình",
                )}
                data-tooltip-pos="top"
                title={!canShareScreen ? "Trình duyệt không hỗ trợ chia sẻ màn hình" : undefined}
                onClick={() => {
                  void onToggleScreenShare();
                }}
                type="button"
              >
                <Icon className="size-5" name="screen-share" />
              </button>

              {/* 4. Hangup pill button */}
              <button
                aria-label={translateCurrentUiText("Kết thúc cuộc gọi")}
                className="relative grid h-12 w-16 place-items-center rounded-full bg-[#ea4335] text-white shadow-lg transition-colors hover:bg-[#d93025] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                data-tooltip={translateCurrentUiText("Kết thúc cuộc gọi")}
                data-tooltip-pos="top"
                onClick={onEndCall}
                type="button"
              >
                <Icon className="size-6 rotate-[135deg]" name="phone" />
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
