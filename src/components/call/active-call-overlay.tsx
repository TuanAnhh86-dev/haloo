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
      className={`${objectContain ? "object-contain bg-black" : "object-cover"} ${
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
      ? "bg-emerald-400"
      : quality === "fair"
        ? "bg-amber-400"
        : "bg-rose-400";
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
      className="inline-flex h-6 items-end gap-[2.5px] rounded-full bg-white/10 px-2 py-1.5"
      title={title}
    >
      {[6, 9, 12].map((heightPx, idx) => (
        <span
          key={heightPx}
          className={`w-[3px] rounded-full transition-colors ${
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
  const scale = level > 0.04 ? 1 + Math.min(0.28, level * 0.28) : 1;
  const glowOpacity = level > 0.04 ? Math.min(0.7, 0.2 + level * 0.6) : 0;

  return (
    <div className="relative flex items-center justify-center">
      {isRinging ? (
        <>
          <span className="pointer-events-none absolute -inset-4 animate-ping rounded-full bg-[var(--accent)]/20 motion-reduce:animate-none" />
          <span className="pointer-events-none absolute -inset-2 rounded-full bg-[var(--accent)]/25" />
        </>
      ) : (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -inset-3 rounded-full bg-emerald-400/25 transition-transform duration-150 motion-reduce:transition-none"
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
  const [showParticipantsDrawer, setShowParticipantsDrawer] = useState(false);
  const [showDeviceMenu, setShowDeviceMenu] = useState(false);
  const [isControlsVisible, setIsControlsVisible] = useState(true);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [playbackNonce, setPlaybackNonce] = useState(0);

  // Draggable corner state for local preview inside video call stage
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

  const bumpControlsVisibility = useCallback(() => {
    setIsControlsVisible(true);
    if (hideControlsTimerRef.current !== null) {
      window.clearTimeout(hideControlsTimerRef.current);
      hideControlsTimerRef.current = null;
    }
    if (isVideoMode && status === "connected" && !showDeviceMenu && !showParticipantsDrawer) {
      hideControlsTimerRef.current = window.setTimeout(() => {
        setIsControlsVisible(false);
      }, 4200);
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

  // Keep minimized PiP card inside viewport bounds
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
          className="fixed z-[115] w-48 overflow-hidden rounded-2xl border border-white/15 bg-[#191c22] text-white shadow-2xl touch-none select-none sm:w-56"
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
          <div className="relative flex h-44 w-full cursor-pointer flex-col items-center justify-center bg-gradient-to-b from-[#232732] to-[#16181e]">
            {isVideoMode &&
            hasLiveVideo(
              primaryRemoteMeta.stream,
              primaryRemoteMeta.mediaState.videoEnabled,
              primaryRemoteMeta.mediaState.screenSharing,
            ) ? (
              <StreamVideoPlayer
                muted
                objectContain={primaryRemoteMeta.mediaState.screenSharing}
                stream={primaryRemoteMeta.stream}
                className="h-full w-full"
              />
            ) : (
              <div className="flex flex-col items-center gap-2 px-3 text-center">
                <VoiceWaveRing isRinging={isRingingOrCalling} level={activeSpeakerLevel}>
                  <ProfileAvatar
                    className="relative size-16 text-lg ring-2 ring-white/15"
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
                {isVideoMode && status === "connected" && !primaryRemoteMeta.mediaState.videoEnabled ? (
                  <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-white/80">
                    <LocalizedText text={"Camera đang tắt"} />
                  </span>
                ) : null}
              </div>
            )}

            <div className="pointer-events-none absolute left-2 right-2 top-2 flex items-center justify-between gap-1.5">
              <span className="truncate rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-medium tabular-nums text-white backdrop-blur-sm">
                {status === "connected" ? formatCallTimer(elapsedSeconds) : statusText}
              </span>
              {remotePeers.length > 0 && !primaryRemoteMeta.mediaState.audioEnabled ? (
                <span
                  aria-label={translateCurrentUiText("Đối phương đang tắt micro")}
                  className="grid size-6 shrink-0 place-items-center rounded-full bg-black/65 text-[#ff8a80]"
                >
                  <Icon className="size-3.5" name="mic-off" />
                </span>
              ) : null}
            </div>
          </div>

          <div className="flex items-center justify-around border-t border-white/10 bg-[#14161b] px-2 py-2">
            <button
              aria-label={translateCurrentUiText(isMicMuted ? "Bật micro" : "Tắt micro")}
              className={`grid size-9 place-items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                isMicMuted ? "bg-[#e53935]/25 text-[#ff8a80]" : "bg-white/10 text-white hover:bg-white/20"
              }`}
              onClick={onToggleMic}
              type="button"
            >
              <Icon className="size-4" name={isMicMuted ? "mic-off" : "mic"} />
            </button>
            <button
              aria-label={translateCurrentUiText("Phóng to cuộc gọi")}
              className="grid size-9 place-items-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={onToggleMinimize}
              type="button"
            >
              <Icon className="size-4" name="maximize" />
            </button>
            <button
              aria-label={translateCurrentUiText("Kết thúc cuộc gọi")}
              className="grid size-9 place-items-center rounded-full bg-[#e53935] text-white transition-colors hover:bg-[#d32f2f] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              onClick={onEndCall}
              type="button"
            >
              <Icon className="size-4 rotate-[135deg]" name="phone" />
            </button>
          </div>
        </div>
      ) : (
        <div
          aria-modal="true"
          aria-label={session.title}
          className="fixed inset-0 z-[115] flex flex-col overflow-hidden bg-[#101319] text-white"
          onMouseMove={bumpControlsVisibility}
          onTouchStart={bumpControlsVisibility}
          role="dialog"
        >
          {/* Top Bar */}
          <header
            className={`relative z-20 flex shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-black/35 px-4 py-3 backdrop-blur-md transition-opacity duration-300 sm:px-6 ${
              isVideoMode && !isControlsVisible ? "opacity-0 pointer-events-none" : "opacity-100"
            }`}
          >
            <div className="flex min-w-0 items-center gap-3">
              <button
                aria-label={translateCurrentUiText("Thu nhỏ cuộc gọi")}
                className="relative grid size-10 shrink-0 place-items-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                data-tooltip={translateCurrentUiText("Thu nhỏ để vừa nhắn tin")}
                data-tooltip-pos="bottom"
                onClick={onToggleMinimize}
                type="button"
              >
                <Icon className="size-5" name="minimize" />
              </button>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="truncate text-base font-semibold leading-tight text-white">
                    {session.title}
                  </h2>
                  {status === "connected" || status === "reconnecting" ? (
                    <NetworkSignalBadge metrics={networkMetrics} quality={networkQuality} />
                  ) : null}
                </div>
                <p className="mt-0.5 flex items-center gap-2 text-xs text-white/75 tabular-nums">
                  <span
                    className={`inline-block size-2 rounded-full ${
                      status === "connected"
                        ? "bg-emerald-400"
                        : status === "ended"
                          ? "bg-rose-400"
                          : "bg-amber-400 animate-pulse"
                    }`}
                  />
                  <span>{statusText}</span>
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {isVideoMode ? (
                <>
                  <button
                    aria-expanded={showDeviceMenu}
                    aria-label={translateCurrentUiText("Thiết bị âm thanh")}
                    className={`relative grid size-10 place-items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                      showDeviceMenu
                        ? "bg-[var(--accent)] text-white"
                        : "bg-white/10 text-white hover:bg-white/20"
                    }`}
                    data-tooltip={translateCurrentUiText("Thiết bị âm thanh")}
                    data-tooltip-pos="bottom"
                    onClick={() => setShowDeviceMenu((prev) => !prev)}
                    type="button"
                  >
                    <Icon className="size-5" name="volume" />
                  </button>
                  <button
                    aria-label={translateCurrentUiText(
                      isScreenSharing ? "Dừng chia sẻ màn hình" : "Chia sẻ màn hình",
                    )}
                    className={`relative grid size-10 place-items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                      isScreenSharing
                        ? "bg-[var(--accent)] text-white hover:brightness-110"
                        : "bg-white/10 text-white hover:bg-white/20"
                    }`}
                    data-tooltip={translateCurrentUiText(
                      isScreenSharing ? "Dừng chia sẻ màn hình" : "Chia sẻ màn hình",
                    )}
                    data-tooltip-pos="bottom"
                    onClick={() => void onToggleScreenShare()}
                    type="button"
                  >
                    <Icon className="size-5" name="screen-share" />
                  </button>
                </>
              ) : null}

              {session.isGroup ? (
                <button
                  aria-expanded={showParticipantsDrawer}
                  aria-label={translateCurrentUiText("Người tham gia cuộc gọi")}
                  className={`relative flex h-10 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                    showParticipantsDrawer
                      ? "bg-[var(--accent)] text-white"
                      : "bg-white/10 text-white hover:bg-white/20"
                  }`}
                  onClick={() => setShowParticipantsDrawer((prev) => !prev)}
                  type="button"
                >
                  <Icon className="size-4" name="users" />
                  <span className="tabular-nums">{remotePeers.length + 1}</span>
                </button>
              ) : null}
            </div>
          </header>

          {/* Main Voice or Video Stage */}
          <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-gradient-to-b from-[#171b24] via-[#12151c] to-[#0c0e13]">
            {/* Toasts + Autoplay Blocked Recovery */}
            <div className="pointer-events-none absolute left-1/2 top-4 z-30 flex -translate-x-1/2 flex-col items-center gap-2">
              {autoplayBlocked ? (
                <button
                  className="pointer-events-auto flex items-center gap-2 rounded-full border border-emerald-400/40 bg-emerald-950/90 px-4 py-2 text-xs font-semibold text-emerald-100 shadow-lg backdrop-blur-md hover:bg-emerald-900"
                  onClick={() => {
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
                  className={`flex items-center gap-2 rounded-full border px-3.5 py-2 text-xs font-medium shadow-lg backdrop-blur-md ${
                    toast.isError
                      ? "border-rose-400/35 bg-rose-950/85 text-rose-100"
                      : "border-white/15 bg-black/75 text-white"
                  }`}
                  role="status"
                >
                  <Icon className="size-4 shrink-0" name={toast.icon} />
                  <span><LocalizedText text={toast.message} /></span>
                </div>
              ))}
            </div>

            {/* Stage Content: Audio Call mode OR waiting / peer camera off */}
            {!isVideoMode || remotePeers.length === 0 || (!session.isGroup && !anyRemoteHasVideo) ? (
              <div className="flex flex-col items-center px-6 text-center">
                <VoiceWaveRing isRinging={isRingingOrCalling} level={activeSpeakerLevel}>
                  <ProfileAvatar
                    className="relative size-28 text-3xl ring-4 ring-white/15 sm:size-32"
                    profile={{
                      id: primaryRemoteMeta.peerId,
                      username: null,
                      display_name: session.isGroup ? session.title : primaryRemoteMeta.displayName,
                      avatar_url: primaryRemoteMeta.avatarUrl,
                    }}
                  />
                </VoiceWaveRing>
                <h3 className="mt-6 text-xl font-bold text-white sm:text-2xl">
                  {session.isGroup ? session.title : primaryRemoteMeta.displayName}
                </h3>
                <p className="mt-1.5 text-sm font-medium text-white/75 tabular-nums">
                  {statusText}
                </p>

                {remotePeers.length > 0 ? (
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    {!primaryRemoteMeta.mediaState.audioEnabled ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/20 px-3 py-1 text-xs font-medium text-rose-200 ring-1 ring-rose-400/30">
                        <Icon className="size-3.5" name="mic-off" />
                        <LocalizedText text={"Đối phương đang tắt micro"} />
                      </span>
                    ) : null}
                    {isVideoMode &&
                    status === "connected" &&
                    !primaryRemoteMeta.mediaState.videoEnabled &&
                    !primaryRemoteMeta.mediaState.screenSharing ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-white/80">
                        <Icon className="size-3.5" name="video-off" />
                        <LocalizedText text={"Camera đang tắt"} />
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : !session.isGroup ? (
              /* 1-1 Full Remote Video */
              <div className="relative h-full w-full">
                <StreamVideoPlayer
                  muted
                  objectContain={primaryRemoteMeta.mediaState.screenSharing}
                  stream={primaryRemoteMeta.stream}
                  className="h-full w-full"
                />
                {!primaryRemoteMeta.mediaState.audioEnabled ? (
                  <span className="absolute bottom-28 left-1/2 z-20 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-black/70 px-3.5 py-1.5 text-xs font-medium text-rose-200 backdrop-blur-md">
                    <Icon className="size-3.5" name="mic-off" />
                    <LocalizedText text={"Đối phương đang tắt micro"} />
                  </span>
                ) : null}
              </div>
            ) : (
              /* Small Group WebRTC Mesh Grid */
              <div className={`grid h-full w-full gap-3 p-4 pb-24 sm:p-6 sm:pb-28 ${gridClass}`}>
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
                      className="relative flex min-h-48 items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-[#1e222b]"
                    >
                      {showVideo ? (
                        <StreamVideoPlayer
                          muted
                          objectContain={peer.mediaState.screenSharing}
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
                            <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] text-white/75">
                              <Icon className="size-3" name="video-off" />
                              <LocalizedText text={"Camera đang tắt"} />
                            </span>
                          ) : null}
                        </div>
                      )}
                      <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2">
                        <span className="truncate rounded-full bg-black/65 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-sm">
                          {peer.displayName}
                        </span>
                        {!peer.mediaState.audioEnabled ? (
                          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-rose-600/85 text-white">
                            <Icon className="size-3.5" name="mic-off" />
                          </span>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Draggable Local Video / Screen Preview (Video Mode only) */}
            {isVideoMode && !isMinimized && (localHasActiveCamera || isScreenSharing) ? (
              <div
                aria-label={translateCurrentUiText("Khung hình của bạn")}
                className={`absolute z-20 h-36 w-28 cursor-grab overflow-hidden rounded-2xl border border-white/20 bg-[#1b1e25] shadow-2xl touch-none active:cursor-grabbing sm:h-44 sm:w-32 ${cornerPositionClass[localCorner]}`}
                onPointerDown={handleLocalPipPointerDown}
                onPointerMove={handleLocalPipPointerMove}
                onPointerUp={handleLocalPipPointerUp}
                style={
                  localDragDelta
                    ? { transform: `translate3d(${localDragDelta.x}px, ${localDragDelta.y}px, 0)` }
                    : undefined
                }
              >
                {localHasActiveCamera ? (
                  <StreamVideoPlayer
                    mirrored={facingMode === "user" && !isScreenSharing}
                    muted
                    stream={localStream}
                    className="h-full w-full"
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-[#1e222a] p-2 text-center">
                    <Icon className="size-5 text-[var(--accent)]" name="screen-share" />
                    <span className="text-[11px] font-medium text-white/85">
                      <LocalizedText text={"Đang chia sẻ"} />
                    </span>
                  </div>
                )}
              </div>
            ) : null}

            {/* Participants Drawer */}
            {showParticipantsDrawer && session.isGroup ? (
              <aside className="absolute bottom-24 right-4 top-4 z-30 flex w-64 flex-col rounded-2xl border border-white/15 bg-[#1a1d24]/95 p-3 shadow-2xl backdrop-blur-md">
                <div className="mb-2 flex items-center justify-between border-b border-white/10 pb-2">
                  <p className="text-sm font-semibold text-white">
                    <LocalizedText text={"Thành viên trong cuộc gọi"} />
                  </p>
                  <button
                    aria-label={translateCurrentUiText("Đóng")}
                    className="grid size-7 place-items-center rounded-full text-white/75 hover:bg-white/10 hover:text-white"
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
                      className={`size-3.5 ${isMicMuted ? "text-rose-400" : "text-emerald-400"}`}
                      name={isMicMuted ? "mic-off" : "mic"}
                    />
                  </li>
                  {remotePeers.map((peer) => (
                    <li key={peer.peerId} className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 hover:bg-white/[0.04]">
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
                        className={`size-3.5 ${peer.mediaState.audioEnabled ? "text-emerald-400" : "text-rose-400"}`}
                        name={peer.mediaState.audioEnabled ? "mic" : "mic-off"}
                      />
                      <Icon
                        className={`size-3.5 ${peer.mediaState.videoEnabled ? "text-emerald-400" : "text-white/45"}`}
                        name={peer.mediaState.videoEnabled ? "video" : "video-off"}
                      />
                    </li>
                  ))}
                </ul>
              </aside>
            ) : null}

            {/* Audio Device Selection Popover (Mic & Speaker) */}
            {showDeviceMenu ? (
              <>
                <button
                  aria-label={translateCurrentUiText("Đóng")}
                  className="fixed inset-0 z-30 cursor-default"
                  onClick={() => setShowDeviceMenu(false)}
                  tabIndex={-1}
                  type="button"
                />
                <div
                  aria-label={translateCurrentUiText("Thiết bị âm thanh")}
                  className="absolute bottom-24 left-1/2 z-40 w-[min(20rem,calc(100vw-2rem))] -translate-x-1/2 rounded-2xl border border-white/15 bg-[#1b1f27]/95 p-3.5 text-white shadow-2xl backdrop-blur-md"
                  role="dialog"
                >
                  <div className="mb-2.5 flex items-center justify-between border-b border-white/10 pb-2">
                    <span className="text-xs font-semibold uppercase tracking-wide text-white/80">
                      <LocalizedText text={"Thiết bị âm thanh"} />
                    </span>
                    <button
                      aria-label={translateCurrentUiText("Đóng")}
                      className="grid size-6 place-items-center rounded-full text-white/70 hover:bg-white/10 hover:text-white"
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
                        className="w-full rounded-xl border border-white/15 bg-black/40 px-2.5 py-2 text-xs text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                        onChange={(e) => void onSelectMicrophone(e.target.value)}
                        value={selectedMicId}
                      >
                        {audioInputDevices.length === 0 ? (
                          <option value="">{translateCurrentUiText("Mặc định hệ thống")}</option>
                        ) : (
                          audioInputDevices.map((dev) => (
                            <option key={dev.deviceId} value={dev.deviceId} className="bg-[#1b1f27] text-white">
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
                          className="w-full rounded-xl border border-white/15 bg-black/40 px-2.5 py-2 text-xs text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                          onChange={(e) => onSelectSpeaker(e.target.value)}
                          value={selectedSpeakerId}
                        >
                          {audioOutputDevices.map((dev) => (
                            <option key={dev.deviceId} value={dev.deviceId} className="bg-[#1b1f27] text-white">
                              {dev.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <p className="rounded-xl border border-white/10 bg-black/25 px-2.5 py-2 text-[11px] text-white/65">
                          <LocalizedText text={"Trình duyệt dùng loa mặc định hệ thống"} />
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              </>
            ) : null}
          </div>

          {/* Floating Control Pill: Distinct controls for Audio Call vs Video Call */}
          <div
            className={`pointer-events-none absolute inset-x-0 bottom-5 z-20 flex justify-center px-4 transition-all duration-300 ${
              isVideoMode && !isControlsVisible ? "translate-y-4 opacity-0" : "translate-y-0 opacity-100"
            }`}
          >
            <div className="pointer-events-auto flex items-center gap-2.5 rounded-full border border-white/15 bg-[#1e222b]/90 px-3.5 py-2.5 shadow-2xl backdrop-blur-md sm:gap-3 sm:px-4">
              {/* Mic toggle */}
              <button
                aria-label={translateCurrentUiText(isMicMuted ? "Bật micro" : "Tắt micro")}
                className={`relative grid size-12 place-items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                  isMicMuted
                    ? "bg-[#e53935]/25 text-[#ff8a80] hover:bg-[#e53935]/35"
                    : "bg-white/12 text-white hover:bg-white/20"
                }`}
                data-tooltip={translateCurrentUiText(isMicMuted ? "Bật micro" : "Tắt micro")}
                data-tooltip-pos="top"
                onClick={onToggleMic}
                type="button"
              >
                <Icon className="size-5" name={isMicMuted ? "mic-off" : "mic"} />
              </button>

              {!isVideoMode ? (
                /* Audio Call Controls: [Mic] [Speaker/Mic Device] [Upgrade to Video] [End] */
                <>
                  <button
                    aria-expanded={showDeviceMenu}
                    aria-label={translateCurrentUiText("Thiết bị âm thanh")}
                    className={`relative grid size-12 place-items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                      showDeviceMenu
                        ? "bg-[var(--accent)] text-white"
                        : "bg-white/12 text-white hover:bg-white/20"
                    }`}
                    data-tooltip={translateCurrentUiText("Thiết bị âm thanh")}
                    data-tooltip-pos="top"
                    onClick={() => setShowDeviceMenu((prev) => !prev)}
                    type="button"
                  >
                    <Icon className="size-5" name="volume" />
                  </button>

                  <button
                    aria-label={translateCurrentUiText("Chuyển sang gọi video")}
                    className="relative grid size-12 place-items-center rounded-full bg-white/12 text-white transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                    data-tooltip={translateCurrentUiText("Chuyển sang gọi video")}
                    data-tooltip-pos="top"
                    onClick={() => void onUpgradeToVideoCall()}
                    type="button"
                  >
                    <Icon className="size-5" name="video" />
                  </button>
                </>
              ) : (
                /* Video Call Controls: [Mic] [Camera] [Switch Camera] [End] */
                <>
                  <button
                    aria-label={translateCurrentUiText(isCameraOff ? "Bật camera" : "Tắt camera")}
                    className={`relative grid size-12 place-items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                      !isCameraOff
                        ? "bg-white text-[#14161a] hover:bg-white/90"
                        : "bg-white/12 text-white hover:bg-white/20"
                    }`}
                    data-tooltip={translateCurrentUiText(isCameraOff ? "Bật camera" : "Tắt camera")}
                    data-tooltip-pos="top"
                    onClick={() => void onToggleCamera()}
                    type="button"
                  >
                    <Icon className="size-5" name={isCameraOff ? "video-off" : "video"} />
                  </button>

                  {localHasActiveCamera && !isScreenSharing ? (
                    <button
                      aria-label={translateCurrentUiText("Đổi camera trước/sau")}
                      className="relative grid size-12 place-items-center rounded-full bg-white/12 text-white transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                      data-tooltip={translateCurrentUiText("Đổi camera")}
                      data-tooltip-pos="top"
                      onClick={() => void onSwitchCamera()}
                      type="button"
                    >
                      <Icon className="size-5" name="camera-switch" />
                    </button>
                  ) : null}
                </>
              )}

              {/* End call */}
              <button
                aria-label={translateCurrentUiText("Kết thúc cuộc gọi")}
                className="relative grid size-12 place-items-center rounded-full bg-[#e53935] text-white shadow-lg transition-colors hover:bg-[#d32f2f] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:w-16"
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
