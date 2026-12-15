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
  onAutoplayBlocked,
}: {
  stream: MediaStream | null;
  speakerDeviceId: string;
  playbackNonce: number;
  onAutoplayBlocked: () => void;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !stream) return;
    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }
    el.muted = false;
    void el.play().catch((err: unknown) => {
      if (err instanceof DOMException && err.name === "NotAllowedError") {
        onAutoplayBlocked();
      }
    });
  }, [onAutoplayBlocked, playbackNonce, stream]);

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
      className={`${objectContain ? "object-contain bg-[#131314]" : "object-cover"} ${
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
      ? "bg-[#81c995]"
      : quality === "fair"
        ? "bg-[#fdd663]"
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
      className="inline-flex h-5 items-end gap-[2px] rounded-full bg-[#202124]/85 px-2 py-1 backdrop-blur-md"
      title={title}
    >
      {[5, 8, 11].map((heightPx, idx) => (
        <span
          key={heightPx}
          className={`w-[2.5px] rounded-full transition-colors ${
            idx < activeBars ? barColor : "bg-white/25"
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
          <span className="pointer-events-none absolute -inset-4 animate-ping rounded-full bg-[#8ab4f8]/20 motion-reduce:animate-none" />
          <span className="pointer-events-none absolute -inset-2 rounded-full bg-[#8ab4f8]/25" />
        </>
      ) : (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -inset-3 rounded-full bg-[#8ab4f8]/30 transition-transform duration-150 motion-reduce:transition-none"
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
  remotePeers,
  isMicMuted,
  isCameraOff,
  isScreenSharing,
  facingMode,
  toasts,
  isMinimized,
  networkQuality,
  networkMetrics,
  audioLevels,
  audioInputDevices,
  audioOutputDevices,
  selectedMicId,
  selectedSpeakerId,
  isSinkIdSupported,
  onToggleMinimize,
  onToggleMic,
  onToggleCamera,
  onUpgradeToVideoCall,
  onSwitchCamera,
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
  remotePeers: RemotePeerView[];
  isMicMuted: boolean;
  isCameraOff: boolean;
  isScreenSharing: boolean;
  facingMode: "user" | "environment";
  toasts: CallNoticeToast[];
  isMinimized: boolean;
  networkQuality: NetworkQualityLevel;
  networkMetrics: { rttMs: number | null; jitterMs: number | null; packetLossPct: number | null };
  audioLevels: Record<string, number>;
  audioInputDevices: AudioDeviceOption[];
  audioOutputDevices: AudioDeviceOption[];
  selectedMicId: string;
  selectedSpeakerId: string;
  isSinkIdSupported: boolean;
  onToggleMinimize: () => void;
  onToggleMic: () => void;
  onToggleCamera: () => Promise<void> | void;
  onUpgradeToVideoCall: () => Promise<void> | void;
  onSwitchCamera: () => Promise<void> | void;
  onSelectMicrophone: (deviceId: string) => Promise<void> | void;
  onSelectSpeaker: (deviceId: string) => void;
  onToggleScreenShare: () => Promise<void> | void;
  onEndCall: () => void;
}) {
  const stageRootRef = useRef<HTMLDivElement>(null);
  const [showParticipantsDrawer, setShowParticipantsDrawer] = useState(false);
  const [showDeviceMenu, setShowDeviceMenu] = useState(false);
  const [isControlsVisible, setIsControlsVisible] = useState(true);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [playbackNonce, setPlaybackNonce] = useState(0);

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
  const pipDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const pipCardRef = useRef<HTMLDivElement>(null);
  const hideControlsTimerRef = useRef<number | null>(null);

  const isVideoMode = effectiveCallType === "video";
  const isFullscreen = isNativeFullscreen || isViewportFullscreen;

  const toggleFullscreen = useCallback(async () => {
    if (isNativeFullscreen) {
      try {
        const doc = document as Document & {
          webkitExitFullscreen?: () => Promise<void>;
        };
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        } else if (doc.webkitExitFullscreen) {
          await doc.webkitExitFullscreen();
        }
      } catch {
        // Ignore fullscreen exit errors.
      }
      setIsNativeFullscreen(false);
      setIsViewportFullscreen(false);
      return;
    }

    if (isViewportFullscreen) {
      setIsViewportFullscreen(false);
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
  }, [isNativeFullscreen, isViewportFullscreen]);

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
    if (isVideoMode && status === "connected" && !showDeviceMenu && !showParticipantsDrawer) {
      hideControlsTimerRef.current = window.setTimeout(() => {
        setIsControlsVisible(false);
      }, 3500);
    }
  }, [isVideoMode, showDeviceMenu, showParticipantsDrawer, status]);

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
    if (!isMinimized) return;
    const clampPip = () => {
      const cardWidth = pipCardRef.current?.offsetWidth || 200;
      const cardHeight = pipCardRef.current?.offsetHeight || 220;
      const maxX = Math.max(12, window.innerWidth - cardWidth - 16);
      const maxY = Math.max(12, window.innerHeight - cardHeight - 16);
      setPipCoords((current) => {
        if (!current) {
          return {
            x: maxX,
            y: Math.max(12, window.innerHeight - cardHeight - 92),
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
  }, [isMinimized]);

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

  function handlePipCardPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if ((event.target as HTMLElement).closest("button")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const origin = pipCoords ?? { x: window.innerWidth - 216, y: window.innerHeight - 310 };
    pipDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: origin.x,
      originY: origin.y,
      moved: false,
    };
  }

  function handlePipCardPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = pipDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      drag.moved = true;
    }
    const cardWidth = pipCardRef.current?.offsetWidth || 200;
    const cardHeight = pipCardRef.current?.offsetHeight || 220;
    const maxX = Math.max(12, window.innerWidth - cardWidth - 12);
    const maxY = Math.max(12, window.innerHeight - cardHeight - 12);
    setPipCoords({
      x: Math.min(maxX, Math.max(12, drag.originX + dx)),
      y: Math.min(maxY, Math.max(12, drag.originY + dy)),
    });
  }

  function handlePipCardPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = pipDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const wasTap = !drag.moved;
    pipDragRef.current = null;
    if (wasTap && !(event.target as HTMLElement).closest("button")) {
      onToggleMinimize();
    }
  }

  const statusText = statusNotice || formatCallStatusText(status, elapsedSeconds);
  const gridClass =
    remotePeers.length <= 1
      ? "grid-cols-1"
      : remotePeers.length === 2
        ? "grid-cols-1 sm:grid-cols-2"
        : "grid-cols-2 lg:grid-cols-3";
  const isRingingOrCalling = status === "calling" || status === "ringing";
  const showChrome = !isVideoMode || isControlsVisible;
  const shouldContainVideo =
    preferContainFit || primaryRemoteMeta.mediaState.screenSharing;

  return (
    <>
      {/* Always keep audio elements mounted regardless of minimized/video state */}
      {remotePeers.map((peer) => (
        <StreamAudioPlayer
          key={`audio-${peer.peerId}`}
          onAutoplayBlocked={handleAutoplayBlocked}
          playbackNonce={playbackNonce}
          speakerDeviceId={selectedSpeakerId}
          stream={peer.stream}
        />
      ))}

      {isMinimized ? (
        <div
          ref={pipCardRef}
          aria-label={translateCurrentUiText("Cuộc gọi đang thu nhỏ")}
          className="fixed z-[9995] w-48 overflow-hidden rounded-2xl bg-[#202124]/95 text-white shadow-2xl backdrop-blur-md touch-none select-none sm:w-56"
          onPointerDown={handlePipCardPointerDown}
          onPointerMove={handlePipCardPointerMove}
          onPointerUp={handlePipCardPointerUp}
          style={{
            left: pipCoords ? `${pipCoords.x}px` : undefined,
            top: pipCoords ? `${pipCoords.y}px` : undefined,
            right: pipCoords ? undefined : "16px",
            bottom: pipCoords ? undefined : "92px",
          }}
        >
          <div className="relative flex h-44 w-full cursor-pointer flex-col items-center justify-center bg-[#131314]">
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
                className="h-full w-full"
              />
            ) : (
              <div className="flex flex-col items-center gap-2 px-3 text-center">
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
                <p className="w-full truncate text-xs font-semibold text-white">
                  {session.isGroup ? session.title : primaryRemoteMeta.displayName}
                </p>
              </div>
            )}

            <div className="pointer-events-none absolute left-2 right-2 top-2 flex items-center justify-between gap-1.5">
              <span className="truncate rounded-full bg-[#202124]/85 px-2 py-0.5 text-[11px] font-medium tabular-nums text-white backdrop-blur-md">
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

          <div className="flex items-center justify-around bg-[#202124] px-2 py-2">
            <button
              aria-label={translateCurrentUiText(isMicMuted ? "Bật micro" : "Tắt micro")}
              className={`grid size-9 place-items-center transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                isMicMuted ? "rounded-xl bg-[#ea4335] text-white" : "rounded-full bg-[#3c4043] text-white hover:bg-[#4b5054]"
              }`}
              onClick={onToggleMic}
              type="button"
            >
              <Icon className="size-4" name={isMicMuted ? "mic-off" : "mic"} />
            </button>
            <button
              aria-label={translateCurrentUiText("Phóng to cuộc gọi")}
              className="grid size-9 place-items-center rounded-full bg-[#3c4043] text-white transition-colors hover:bg-[#4b5054] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={onToggleMinimize}
              type="button"
            >
              <Icon className="size-4" name="maximize" />
            </button>
            <button
              aria-label={translateCurrentUiText("Kết thúc cuộc gọi")}
              className="grid size-9 place-items-center rounded-full bg-[#ea4335] text-white transition-colors hover:bg-[#d93025] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              onClick={onEndCall}
              type="button"
            >
              <Icon className="size-4 rotate-[135deg]" name="phone" />
            </button>
          </div>
        </div>
      ) : (
        <div
          ref={stageRootRef}
          aria-modal="true"
          aria-label={session.title}
          className="fixed inset-0 z-[9999] flex h-[100dvh] w-[100dvw] flex-col overflow-hidden bg-[#131314] text-white select-none"
          onClick={() => bumpControlsVisibility()}
          onMouseMove={() => bumpControlsVisibility()}
          onTouchStart={() => bumpControlsVisibility()}
          role="dialog"
        >
          {/* Floating Minimal Top Bar (Auto-hides alongside bottom pill during connected video call) */}
          <header
            className={`pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center justify-between gap-3 transition-opacity duration-300 ${
              showChrome ? "opacity-100" : "opacity-0"
            }`}
            style={{
              paddingTop: "max(14px, env(safe-area-inset-top))",
              paddingLeft: "max(16px, env(safe-area-inset-left))",
              paddingRight: "max(16px, env(safe-area-inset-right))",
            }}
          >
            {/* Top-left: Name + Timer + Network badge + Minimize to chat PiP */}
            <div className="pointer-events-auto flex min-w-0 items-center gap-2 rounded-full bg-[#202124]/85 py-1.5 pl-2 pr-3 shadow-lg backdrop-blur-md">
              <button
                aria-label={translateCurrentUiText("Thu nhỏ cuộc gọi")}
                className="grid size-8 shrink-0 place-items-center rounded-full text-white/85 transition-colors hover:bg-[#3c4043] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleMinimize();
                }}
                type="button"
              >
                <Icon className="size-4" name="minimize" />
              </button>
              <span className="max-w-[10rem] truncate text-sm font-medium text-white sm:max-w-[16rem]">
                {session.title}
              </span>
              {statusText ? (
                <span className="shrink-0 text-xs font-medium tabular-nums text-white/75">
                  {statusText}
                </span>
              ) : null}
              {status === "connected" || status === "reconnecting" ? (
                <NetworkSignalBadge metrics={networkMetrics} quality={networkQuality} />
              ) : null}
            </div>

            {/* Top-right: Fit toggle (when video) + Switch Camera + Fullscreen + Group participants */}
            <div className="pointer-events-auto flex shrink-0 items-center gap-2">
              {isVideoMode && anyRemoteHasVideo ? (
                <button
                  aria-label={translateCurrentUiText(preferContainFit ? "Tràn viền" : "Toàn khung")}
                  className="grid size-10 place-items-center rounded-full bg-[#202124]/85 text-white shadow-lg backdrop-blur-md transition-colors hover:bg-[#3c4043] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                  data-tooltip={translateCurrentUiText(preferContainFit ? "Tràn viền" : "Toàn khung")}
                  data-tooltip-pos="bottom"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPreferContainFit((prev) => !prev);
                  }}
                  type="button"
                >
                  <Icon className="size-5" name={preferContainFit ? "fit-cover" : "fit-contain"} />
                </button>
              ) : null}

              {isVideoMode && localHasActiveCamera && !isScreenSharing ? (
                <button
                  aria-label={translateCurrentUiText("Đổi camera trước/sau")}
                  className="grid size-10 place-items-center rounded-full bg-[#202124]/85 text-white shadow-lg backdrop-blur-md transition-colors hover:bg-[#3c4043] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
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

              <button
                aria-label={translateCurrentUiText(isFullscreen ? "Thoát toàn màn hình" : "Toàn màn hình")}
                className={`grid size-10 place-items-center rounded-full shadow-lg backdrop-blur-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                  isFullscreen
                    ? "bg-[#8ab4f8] text-[#131314]"
                    : "bg-[#202124]/85 text-white hover:bg-[#3c4043]"
                }`}
                data-tooltip={translateCurrentUiText(
                  isFullscreen ? "Thoát toàn màn hình" : "Toàn màn hình",
                )}
                data-tooltip-pos="bottom"
                onClick={(e) => {
                  e.stopPropagation();
                  void toggleFullscreen();
                }}
                type="button"
              >
                <Icon className="size-5" name={isFullscreen ? "minimize" : "maximize"} />
              </button>

              {session.isGroup ? (
                <button
                  aria-expanded={showParticipantsDrawer}
                  aria-label={translateCurrentUiText("Người tham gia cuộc gọi")}
                  className={`flex h-10 items-center gap-1.5 rounded-full px-3 text-xs font-semibold shadow-lg backdrop-blur-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                    showParticipantsDrawer
                      ? "bg-[#8ab4f8] text-[#131314]"
                      : "bg-[#202124]/85 text-white hover:bg-[#3c4043]"
                  }`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowParticipantsDrawer((prev) => !prev);
                  }}
                  type="button"
                >
                  <Icon className="size-4" name="users" />
                  <span className="tabular-nums">{remotePeers.length + 1}</span>
                </button>
              ) : null}
            </div>
          </header>

          {/* Main Dark Stage (#131314) */}
          <div
            className={`relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[#131314] ${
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
                      : "bg-[#202124]/90 text-white"
                  }`}
                  role="status"
                >
                  <Icon className="size-4 shrink-0" name={toast.icon} />
                  <span><LocalizedText text={toast.message} /></span>
                </div>
              ))}
            </div>

            {/* Audio Call Stage OR Remote Camera Off / Connecting */}
            {!isVideoMode || remotePeers.length === 0 || (!session.isGroup && !anyRemoteHasVideo) ? (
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
                <h3 className="mt-7 text-2xl font-semibold text-white sm:text-3xl">
                  {session.isGroup ? session.title : primaryRemoteMeta.displayName}
                </h3>
                <p className="mt-2 text-sm font-medium text-white/70 tabular-nums">
                  {statusText}
                </p>

                {remotePeers.length > 0 ? (
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    {!primaryRemoteMeta.mediaState.audioEnabled ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#ea4335]/20 px-3 py-1 text-xs font-medium text-[#f28b82]">
                        <Icon className="size-3.5" name="mic-off" />
                        <LocalizedText text={"Đối phương đang tắt micro"} />
                      </span>
                    ) : null}
                    {isVideoMode &&
                    status === "connected" &&
                    !primaryRemoteMeta.mediaState.videoEnabled &&
                    !primaryRemoteMeta.mediaState.screenSharing ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#202124]/85 px-3 py-1 text-xs font-medium text-white/80 backdrop-blur-md">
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
                    className="absolute left-1/2 z-20 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-[#202124]/85 px-3.5 py-1.5 text-xs font-medium text-[#f28b82] backdrop-blur-md"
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
                className={`grid h-full w-full gap-3 p-3 pb-24 sm:p-4 sm:pb-28 ${gridClass}`}
                style={{ paddingTop: "max(64px, calc(env(safe-area-inset-top) + 54px))" }}
              >
                {remotePeers.map((peer) => {
                  const showVideo = hasLiveVideo(
                    peer.stream,
                    peer.mediaState.videoEnabled,
                    peer.mediaState.screenSharing,
                  );
                  const peerLevel = audioLevels[peer.peerId] ?? 0;
                  return (
                    <div
                      key={peer.peerId}
                      className={`relative flex min-h-48 items-center justify-center overflow-hidden bg-[#202124] ${
                        isFullscreen ? "rounded-none" : "rounded-2xl"
                      }`}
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
                            <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-black/35 px-2.5 py-0.5 text-[11px] text-white/75">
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
            {isVideoMode && !isMinimized && (localHasActiveCamera || isScreenSharing) ? (
              isLocalPipCollapsed ? (
                <button
                  aria-label={translateCurrentUiText("Hiện khung hình")}
                  className={`absolute z-20 flex items-center gap-1.5 rounded-full bg-[#202124]/90 px-3 py-1.5 text-xs font-medium text-white shadow-xl backdrop-blur-md transition-colors hover:bg-[#3c4043] ${cornerPositionClass[localCorner]}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsLocalPipCollapsed(false);
                  }}
                  type="button"
                >
                  <Icon className="size-3.5 text-[#8ab4f8]" name="video" />
                  <span><LocalizedText text={"Bạn"} /></span>
                </button>
              ) : (
                <div
                  aria-label={translateCurrentUiText("Khung hình của bạn")}
                  className={`group absolute z-20 h-36 w-28 cursor-grab overflow-hidden rounded-[16px] bg-[#202124] shadow-2xl touch-none active:cursor-grabbing sm:h-44 sm:w-32 ${cornerPositionClass[localCorner]}`}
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
                  {localHasActiveCamera ? (
                    <StreamVideoPlayer
                      mirrored={facingMode === "user" && !isScreenSharing}
                      muted
                      stream={localStream}
                      className="h-full w-full"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 p-2 text-center">
                      <Icon className="size-5 text-[#8ab4f8]" name="screen-share" />
                      <span className="text-[11px] font-medium text-white/85">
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
                className="absolute right-4 z-30 flex w-64 flex-col rounded-2xl bg-[#202124]/95 p-3 shadow-2xl backdrop-blur-md"
                onClick={(e) => e.stopPropagation()}
                style={{
                  top: "max(64px, calc(env(safe-area-inset-top) + 52px))",
                  bottom: "max(96px, calc(env(safe-area-inset-bottom) + 84px))",
                }}
              >
                <div className="mb-2 flex items-center justify-between pb-2">
                  <p className="text-sm font-semibold text-white">
                    <LocalizedText text={"Thành viên trong cuộc gọi"} />
                  </p>
                  <button
                    aria-label={translateCurrentUiText("Đóng")}
                    className="grid size-7 place-items-center rounded-full text-white/75 hover:bg-[#3c4043] hover:text-white"
                    onClick={() => setShowParticipantsDrawer(false)}
                    type="button"
                  >
                    <Icon className="size-4" name="close" />
                  </button>
                </div>
                <ul className="space-y-1.5 overflow-y-auto pr-1">
                  <li className="flex items-center gap-2.5 rounded-xl bg-white/[0.06] px-2.5 py-2">
                    <ProfileAvatar
                      className="size-8 text-xs"
                      profile={{
                        id: session.currentUserId,
                        username: null,
                        display_name: session.currentUserName,
                        avatar_url: session.currentUserAvatar,
                      }}
                    />
                    <span className="min-w-0 flex-1 truncate text-xs font-medium text-white">
                      {session.currentUserName} ({translateCurrentUiText("Bạn")})
                    </span>
                    <Icon
                      className={`size-3.5 ${isMicMuted ? "text-[#ea4335]" : "text-[#81c995]"}`}
                      name={isMicMuted ? "mic-off" : "mic"}
                    />
                  </li>
                  {remotePeers.map((peer) => (
                    <li
                      key={peer.peerId}
                      className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 hover:bg-white/[0.05]"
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
                      <span className="min-w-0 flex-1 truncate text-xs font-medium text-white">
                        {peer.displayName}
                      </span>
                      <Icon
                        className={`size-3.5 ${peer.mediaState.audioEnabled ? "text-[#81c995]" : "text-[#ea4335]"}`}
                        name={peer.mediaState.audioEnabled ? "mic" : "mic-off"}
                      />
                      <Icon
                        className={`size-3.5 ${peer.mediaState.videoEnabled ? "text-[#81c995]" : "text-white/45"}`}
                        name={peer.mediaState.videoEnabled ? "video" : "video-off"}
                      />
                    </li>
                  ))}
                </ul>
              </aside>
            ) : null}

            {/* Audio Devices & Screen Share Popover */}
            {showDeviceMenu ? (
              <>
                <button
                  aria-label={translateCurrentUiText("Đóng")}
                  className="fixed inset-0 z-30 cursor-default"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowDeviceMenu(false);
                  }}
                  tabIndex={-1}
                  type="button"
                />
                <div
                  aria-label={translateCurrentUiText("Thiết bị âm thanh")}
                  className="absolute left-1/2 z-40 w-[min(20rem,calc(100vw-2rem))] -translate-x-1/2 rounded-2xl bg-[#202124]/95 p-4 text-white shadow-2xl backdrop-blur-md"
                  onClick={(e) => e.stopPropagation()}
                  style={{ bottom: "max(92px, calc(env(safe-area-inset-bottom) + 84px))" }}
                  role="dialog"
                >
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase tracking-wide text-white/80">
                      <LocalizedText text={"Thiết bị âm thanh"} />
                    </span>
                    <button
                      aria-label={translateCurrentUiText("Đóng")}
                      className="grid size-6 place-items-center rounded-full text-white/70 hover:bg-[#3c4043] hover:text-white"
                      onClick={() => setShowDeviceMenu(false)}
                      type="button"
                    >
                      <Icon className="size-3.5" name="close" />
                    </button>
                  </div>

                  <div className="space-y-3">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-white/65" htmlFor="call-mic-select">
                        <LocalizedText text={"Micro"} />
                      </label>
                      <select
                        id="call-mic-select"
                        className="w-full rounded-xl bg-[#3c4043] px-2.5 py-2 text-xs text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8ab4f8]"
                        onChange={(e) => void onSelectMicrophone(e.target.value)}
                        value={selectedMicId}
                      >
                        {audioInputDevices.length === 0 ? (
                          <option value="">{translateCurrentUiText("Mặc định hệ thống")}</option>
                        ) : (
                          audioInputDevices.map((dev) => (
                            <option key={dev.deviceId} value={dev.deviceId} className="bg-[#202124] text-white">
                              {dev.label}
                            </option>
                          ))
                        )}
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-white/65" htmlFor="call-speaker-select">
                        <LocalizedText text={"Loa"} />
                      </label>
                      {isSinkIdSupported && audioOutputDevices.length > 0 ? (
                        <select
                          id="call-speaker-select"
                          className="w-full rounded-xl bg-[#3c4043] px-2.5 py-2 text-xs text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8ab4f8]"
                          onChange={(e) => onSelectSpeaker(e.target.value)}
                          value={selectedSpeakerId}
                        >
                          {audioOutputDevices.map((dev) => (
                            <option key={dev.deviceId} value={dev.deviceId} className="bg-[#202124] text-white">
                              {dev.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <p className="rounded-xl bg-[#3c4043]/60 px-2.5 py-2 text-[11px] text-white/70">
                          <LocalizedText text={"Trình duyệt dùng loa mặc định hệ thống"} />
                        </p>
                      )}
                    </div>

                    <button
                      className={`flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-medium transition-colors ${
                        isScreenSharing
                          ? "bg-[#8ab4f8] text-[#131314]"
                          : "bg-[#3c4043] text-white hover:bg-[#4b5054]"
                      }`}
                      onClick={() => {
                        setShowDeviceMenu(false);
                        void onToggleScreenShare();
                      }}
                      type="button"
                    >
                      <Icon className="size-4" name="screen-share" />
                      <span>
                        <LocalizedText
                          text={isScreenSharing ? "Dừng chia sẻ màn hình" : "Chia sẻ màn hình"}
                        />
                      </span>
                    </button>
                  </div>
                </div>
              </>
            ) : null}
          </div>

          {/* Floating Bottom Pill Control Bar (Material You / Google Meet style) */}
          <div
            className={`pointer-events-none absolute inset-x-0 z-30 flex justify-center px-4 transition-all duration-300 ${
              showChrome ? "translate-y-0 opacity-100" : "translate-y-6 opacity-0"
            }`}
            style={{ bottom: "max(20px, env(safe-area-inset-bottom))" }}
          >
            <div
              className="pointer-events-auto flex items-center gap-2.5 rounded-full bg-[#202124]/85 px-3.5 py-2.5 shadow-2xl backdrop-blur-md sm:gap-3 sm:px-4"
              onClick={(e) => e.stopPropagation()}
            >
              {/* 1. Mic (round when ON, rounded-2xl red when OFF) */}
              <button
                aria-label={translateCurrentUiText(isMicMuted ? "Bật micro" : "Tắt micro")}
                className={`relative grid size-12 place-items-center text-white transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8ab4f8] ${
                  isMicMuted
                    ? "rounded-2xl bg-[#ea4335] hover:bg-[#d93025]"
                    : "rounded-full bg-[#3c4043] hover:bg-[#4b5054]"
                }`}
                data-tooltip={translateCurrentUiText(isMicMuted ? "Bật micro" : "Tắt micro")}
                data-tooltip-pos="top"
                onClick={onToggleMic}
                type="button"
              >
                <Icon className="size-5" name={isMicMuted ? "mic-off" : "mic"} />
              </button>

              {/* 2. Camera (round when ON, rounded-2xl red when OFF in video; or switch to video in audio mode) */}
              <button
                aria-label={translateCurrentUiText(
                  !isVideoMode
                    ? "Chuyển sang gọi video"
                    : isCameraOff
                      ? "Bật camera"
                      : "Tắt camera",
                )}
                className={`relative grid size-12 place-items-center text-white transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8ab4f8] ${
                  !isVideoMode
                    ? "rounded-full bg-[#3c4043] hover:bg-[#4b5054]"
                    : isCameraOff
                      ? "rounded-2xl bg-[#ea4335] hover:bg-[#d93025]"
                      : "rounded-full bg-[#3c4043] hover:bg-[#4b5054]"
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

              {/* 3. Audio Devices / Speaker */}
              <button
                aria-expanded={showDeviceMenu}
                aria-label={translateCurrentUiText("Thiết bị âm thanh")}
                className={`relative grid size-12 place-items-center transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8ab4f8] ${
                  showDeviceMenu
                    ? "rounded-2xl bg-[#8ab4f8] text-[#131314]"
                    : "rounded-full bg-[#3c4043] text-white hover:bg-[#4b5054]"
                }`}
                data-tooltip={translateCurrentUiText("Thiết bị âm thanh")}
                data-tooltip-pos="top"
                onClick={() => setShowDeviceMenu((prev) => !prev)}
                type="button"
              >
                <Icon className="size-5" name="volume" />
              </button>

              {/* 4. Fullscreen toggle (Native API + iOS Viewport fallback) */}
              <button
                aria-label={translateCurrentUiText(isFullscreen ? "Thoát toàn màn hình" : "Toàn màn hình")}
                className={`relative grid size-12 place-items-center transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8ab4f8] ${
                  isFullscreen
                    ? "rounded-2xl bg-[#8ab4f8] text-[#131314]"
                    : "rounded-full bg-[#3c4043] text-white hover:bg-[#4b5054]"
                }`}
                data-tooltip={translateCurrentUiText(
                  isFullscreen ? "Thoát toàn màn hình" : "Toàn màn hình",
                )}
                data-tooltip-pos="top"
                onClick={() => void toggleFullscreen()}
                type="button"
              >
                <Icon className="size-5" name={isFullscreen ? "minimize" : "maximize"} />
              </button>

              {/* 5. Hangup pill button */}
              <button
                aria-label={translateCurrentUiText("Kết thúc cuộc gọi")}
                className="relative grid h-12 w-16 place-items-center rounded-full bg-[#ea4335] text-white shadow-lg transition-colors hover:bg-[#d93025] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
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
