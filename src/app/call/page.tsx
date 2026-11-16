"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Icon } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { createClient } from "@/lib/supabase/client";
import type { UserProfile } from "@/types/chat";

type CallMedia = "audio" | "video";
type CallRole = "caller" | "callee";

type CallSignal = {
  type: "invite" | "join" | "reject" | "busy" | "end" | "leave" | "offer" | "answer" | "ice";
  callId: string;
  from: string;
  to?: string;
  media?: CallMedia;
  name?: string;
  description?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
  iceServers?: RTCIceServer[];
};

function RemoteAudio({ stream }: { stream: MediaStream }) {
  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    const audio = audioRef.current;
    if (audio) audio.srcObject = stream;
    return () => {
      if (audio) audio.srcObject = null;
    };
  }, [stream]);

  return <audio autoPlay className="hidden" ref={audioRef} />;
}

function CallScreenContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const conversationId = searchParams.get("conversationId") ?? "";
  const callId = searchParams.get("callId") ?? "";
  const role: CallRole = (searchParams.get("role") as CallRole) ?? "caller";
  const initialMedia: CallMedia = (searchParams.get("media") as CallMedia) ?? "audio";

  const client = useMemo(() => createClient(), []);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [remoteUser, setRemoteUser] = useState<UserProfile | null>(null);
  const [callStatus, setCallStatus] = useState<"connecting" | "ringing" | "connected" | "ended">("connecting");
  const [statusText, setStatusText] = useState<string>(role === "caller" ? "Đang gọi..." : "Đang kết nối...");
  const [callNotice, setCallNotice] = useState<string | null>(null);
  const [callError, setCallError] = useState<string | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});

  const [isMuted, setIsMuted] = useState(false);
  const [isCameraOff, setIsCameraOff] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [audioDeviceLabel, setAudioDeviceLabel] = useState<string>("Micrô và loa mặc định");

  const channelRef = useRef<ReturnType<NonNullable<typeof client>["channel"]> | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
  const queuedCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const iceServersRef = useRef<RTCIceServer[]>([{ urls: "stun:stun.l.google.com:19302" }]);
  const callEndedRef = useRef(false);

  const isScreenSharing = Boolean(screenStream);

  // Fetch current user and conversation participant
  useEffect(() => {
    if (!client || !conversationId) return;
    const supabase = client;
    let active = true;

    async function loadData() {
      const { data: { user } } = await supabase.auth.getUser();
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
      const { data: members } = await supabase
        .from("conversation_members")
        .select("user_id")
        .eq("conversation_id", conversationId)
        .neq("user_id", user.id);

      if (active && members && members.length > 0) {
        const otherUserId = members[0].user_id;
        const { data: otherProfile } = await supabase
          .from("profiles")
          .select("id, username, display_name, avatar_url")
          .eq("id", otherUserId)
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
  }, [client, conversationId]);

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
      // Ignore policy errors
    }
  }, []);

  // Detect audio devices
  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) return;
    const fetchDevices = () => {
      const clean = (label: string) => label.replace(/^(Default|Communications)\s*-\s*/i, "").trim();
      navigator.mediaDevices.enumerateDevices().then((devices) => {
        const audioInput = devices.find((d) => d.kind === "audioinput" && d.label);
        const audioOutput = devices.find((d) => d.kind === "audiooutput" && d.label);
        if (audioInput?.label) {
          setAudioDeviceLabel(clean(audioInput.label) || audioInput.label);
        } else if (audioOutput?.label) {
          setAudioDeviceLabel(clean(audioOutput.label) || audioOutput.label);
        } else {
          setAudioDeviceLabel("Thiết bị âm thanh hệ thống");
        }
      }).catch(() => {
        setAudioDeviceLabel("Thiết bị âm thanh hệ thống");
      });
    };
    fetchDevices();
    navigator.mediaDevices.addEventListener?.("devicechange", fetchDevices);
    return () => {
      navigator.mediaDevices.removeEventListener?.("devicechange", fetchDevices);
    };
  }, [localStream]);

  // Duration timer
  useEffect(() => {
    if (callStatus !== "connected") return;
    const interval = window.setInterval(() => {
      setElapsedSeconds((sec) => sec + 1);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [callStatus]);

  const elapsedLabel = `${String(Math.floor(elapsedSeconds / 60)).padStart(2, "0")}:${String(elapsedSeconds % 60).padStart(2, "0")}`;

  // Close call helper
  const handleClose = useCallback(() => {
    if (callEndedRef.current) return;
    callEndedRef.current = true;
    setCallStatus("ended");
    setStatusText("Cuộc gọi đã kết thúc");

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

    // Try closing window (if popup) or navigate back after 1 second
    window.setTimeout(() => {
      if (window.opener) {
        window.close();
      } else {
        router.push("/");
      }
    }, 1200);
  }, [router]);

  // End Call button action
  const endCall = useCallback(async () => {
    if (channelRef.current && currentUser) {
      try {
        await channelRef.current.send({
          type: "broadcast",
          event: "signal",
          payload: {
            type: "end",
            callId,
            from: currentUser.id,
          } satisfies CallSignal,
        });
      } catch {
        // Ignore send errors on hangup
      }
    }
    handleClose();
  }, [callId, currentUser, handleClose]);

  // WebRTC Setup & Realtime Signaling
  useEffect(() => {
    if (!client || !conversationId || !currentUser) return;
    let active = true;

    // Use standard broadcast channel without private: true to prevent socket closed: 1006
    const channel = client.channel(`chat-call:${conversationId}`, {
      config: { broadcast: { ack: true } },
    });
    channelRef.current = channel;

    const send = async (signal: CallSignal) => {
      await channel.send({
        type: "broadcast",
        event: "signal",
        payload: signal,
      });
    };

    const getOrCreatePeerConnection = async () => {
      if (peerConnectionRef.current) return peerConnectionRef.current;

      const pc = new RTCPeerConnection({ iceServers: iceServersRef.current });
      peerConnectionRef.current = pc;

      // Add local audio track
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((track) => {
          pc.addTrack(track, localStreamRef.current!);
        });
      }

      // Add transceiver for video
      if (!pc.getTransceivers().some((t) => t.receiver.track.kind === "video")) {
        pc.addTransceiver("video", { direction: "sendrecv" });
      }

      pc.onicecandidate = (event) => {
        if (!event.candidate || !active) return;
        void send({
          type: "ice",
          callId,
          from: currentUser.id,
          candidate: event.candidate.toJSON(),
        });
      };

      pc.ontrack = (event) => {
        if (!active) return;
        const stream = event.streams[0] ?? new MediaStream([event.track]);
        setRemoteStreams((prev) => ({ ...prev, remote: stream }));
        setCallStatus("connected");
      };

      pc.onconnectionstatechange = () => {
        if (!active) return;
        if (pc.connectionState === "connected") {
          setCallStatus("connected");
        } else if (pc.connectionState === "failed" || pc.connectionState === "disconnected") {
          setCallNotice("Đang tối ưu lại kết nối mạng...");
        }
      };

      return pc;
    };

    const flushIceCandidates = async (pc: RTCPeerConnection) => {
      const candidates = queuedCandidatesRef.current;
      queuedCandidatesRef.current = [];
      for (const cand of candidates) {
        await pc.addIceCandidate(cand);
      }
    };

    // Listen to signals
    channel.on("broadcast", { event: "signal" }, ({ payload }) => {
      if (!active || !payload || typeof payload !== "object") return;
      const signal = payload as CallSignal;
      if (signal.callId !== callId || signal.from === currentUser.id) return;

      void (async () => {
        if (signal.type === "join") {
          // Callee joined: caller creates offer
          const pc = await getOrCreatePeerConnection();
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          await send({
            type: "offer",
            callId,
            from: currentUser.id,
            description: pc.localDescription?.toJSON(),
          });
          setCallStatus("connected");
          return;
        }

        if (signal.type === "offer" && signal.description) {
          // Callee receives offer: set remote description, create answer
          const pc = await getOrCreatePeerConnection();
          await pc.setRemoteDescription(signal.description);
          await flushIceCandidates(pc);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          await send({
            type: "answer",
            callId,
            from: currentUser.id,
            description: pc.localDescription?.toJSON(),
          });
          setCallStatus("connected");
          return;
        }

        if (signal.type === "answer" && signal.description) {
          const pc = peerConnectionRef.current;
          if (pc && pc.signalingState === "have-local-offer") {
            await pc.setRemoteDescription(signal.description);
            await flushIceCandidates(pc);
            setCallStatus("connected");
          }
          return;
        }

        if (signal.type === "ice" && signal.candidate) {
          const pc = peerConnectionRef.current;
          if (pc && pc.remoteDescription) {
            await pc.addIceCandidate(signal.candidate);
          } else {
            queuedCandidatesRef.current.push(signal.candidate);
          }
          return;
        }

        if (signal.type === "reject" || signal.type === "busy") {
          setStatusText(signal.type === "busy" ? "Người nhận đang bận" : "Cuộc gọi bị từ chối");
          handleClose();
          return;
        }

        if (signal.type === "end" || signal.type === "leave") {
          setStatusText("Cuộc gọi đã kết thúc");
          handleClose();
        }
      })().catch((err: unknown) => {
        if (active) {
          setCallError(err instanceof Error ? err.message : "Lỗi kết nối cuộc gọi");
        }
      });
    });

    // Subscribe to channel
    channel.subscribe(async (status) => {
      if (!active) return;
      if (status === "SUBSCRIBED") {
        setCallError(null);

        // Fetch TURN credentials
        try {
          const turnRes = await fetch("/api/calls/turn-credentials", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ conversationId }),
          });
          if (turnRes.ok) {
            const { iceServers } = (await turnRes.json()) as { iceServers: RTCIceServer[] };
            iceServersRef.current = [{ urls: "stun:stun.l.google.com:19302" }, ...iceServers];
          }
        } catch {
          // Use default STUN fallback
        }

        // Get local audio media (default voice call, camera OFF)
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: false,
          });
          localStreamRef.current = stream;
          setLocalStream(stream);

          if (role === "caller") {
            setStatusText("Đang gọi...");
            // Send invite signal
            await send({
              type: "invite",
              callId,
              from: currentUser.id,
              media: initialMedia,
              name: currentUser.display_name,
            });
          } else {
            setStatusText("Đang kết nối...");
            // Callee sends join signal
            await send({
              type: "join",
              callId,
              from: currentUser.id,
            });
          }
        } catch (mediaErr) {
          setCallError(
            mediaErr instanceof DOMException && mediaErr.name === "NotAllowedError"
              ? "Vui lòng cho phép quyền truy cập Micro để đàm thoại."
              : "Không thể mở microphone thiết bị.",
          );
        }
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        setCallNotice("Đang kết nối lại dịch vụ đàm thoại...");
      }
    });

    return () => {
      active = false;
      client.removeChannel(channel);
      channelRef.current = null;
    };
  }, [client, conversationId, callId, currentUser, role, initialMedia, handleClose]);

  // Toggle Microphone
  const toggleMicrophone = useCallback(() => {
    const nextMuted = !isMuted;
    localStreamRef.current?.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted;
    });
    setIsMuted(nextMuted);
  }, [isMuted]);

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
        }
        setIsCameraOff(false);
      } catch {
        setCallError("Không thể bật camera. Vui lòng kiểm tra quyền thiết bị.");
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
    }
  }, [isCameraOff]);

  // Toggle Screen Share
  const stopScreenShare = useCallback(() => {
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
        void videoSender.replaceTrack(cameraTrack);
      }
    }
  }, [isCameraOff]);

  const toggleScreenShare = useCallback(async () => {
    if (screenStreamRef.current) {
      stopScreenShare();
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

      videoTrack.onended = () => {
        stopScreenShare();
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
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "NotAllowedError") return;
      setCallError("Không thể chia sẻ màn hình.");
    }
  }, [stopScreenShare]);

  const hasRemoteVideo = Object.values(remoteStreams).some((s) =>
    s.getVideoTracks().some((t) => t.enabled && !t.muted)
  );

  return (
    <div className="flex h-[100dvh] min-h-screen w-screen flex-col justify-between overflow-hidden bg-black text-white select-none">
      {/* Top Header: Caller Profile (Left) & Device Toast / Fullscreen (Right) */}
      <header className="flex shrink-0 items-center justify-between px-6 pt-5 pb-3">
        {/* Left: Current User Profile & Encrypted Indicator */}
        <div className="flex items-center gap-3">
          <ProfileAvatar
            className="size-10 shrink-0 text-sm ring-1 ring-white/10"
            profile={currentUser ?? { id: "user", username: null, display_name: "Bạn", avatar_url: null }}
          />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-white">
              {currentUser?.display_name || "Bạn"}
            </p>
            <div className="flex items-center gap-1.5 text-xs text-[#a8adb4]">
              <Icon className="size-3 shrink-0 text-[#a8adb4]" name="lock" />
              <span>Được mã hóa đầu cuối</span>
            </div>
          </div>
        </div>

        {/* Right: Audio device pill, Fullscreen toggle & More button */}
        <div className="flex items-center gap-3">
          <div
            className="hidden sm:flex items-center gap-2.5 rounded-2xl bg-[#242424] px-3.5 py-2 text-xs text-white border border-white/5 shadow-md max-w-[min(26rem,calc(100vw-10rem))]"
            title={`Micrô và loa được kết nối: ${audioDeviceLabel}`}
          >
            <Icon className="size-4 shrink-0 text-white/80" name="headphones" />
            <span className="truncate">
              Micrô và loa được kết nối: <span className="font-normal text-white/90">{audioDeviceLabel}</span>
            </span>
          </div>

          <button
            aria-label={isFullscreen ? "Thu nhỏ màn hình" : "Toàn màn hình"}
            className="relative grid size-9 shrink-0 place-items-center rounded-full text-white/80 transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            data-tooltip={isFullscreen ? "Thu nhỏ" : "Toàn màn hình"}
            data-tooltip-pos="bottom"
            data-tooltip-align="right"
            onClick={() => void toggleFullscreen()}
            type="button"
          >
            <Icon className="size-4" name={isFullscreen ? "minimize" : "maximize"} />
          </button>

          <button
            aria-label="Tùy chọn cuộc gọi"
            className="relative grid size-9 shrink-0 place-items-center rounded-full text-white/80 transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            data-tooltip="Tùy chọn khác"
            data-tooltip-pos="bottom"
            data-tooltip-align="right"
            onClick={() => {
              setCallNotice("Các tùy chọn cài đặt nâng cao sẽ sớm được bổ sung.");
            }}
            type="button"
          >
            <Icon className="size-5" name="more" />
          </button>
        </div>
      </header>

      {/* Notice / Error banner */}
      {callError || callNotice ? (
        <div className="mx-auto mt-2 flex max-w-md items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#1f1f1f] px-4 py-2.5 text-xs text-white shadow-lg">
          <p className={callError ? "text-red-400" : "text-white/80"}>
            {callError ?? callNotice}
          </p>
          <button
            aria-label="Đóng"
            className="shrink-0 p-1 text-white/60 hover:text-white"
            onClick={() => {
              setCallError(null);
              setCallNotice(null);
            }}
            type="button"
          >
            <Icon className="size-3.5" name="close" />
          </button>
        </div>
      ) : null}

      {/* Main Canvas: Avatar & Name or Active Video */}
      <main className="relative flex min-h-0 flex-1 flex-col items-center justify-center p-6">
        {screenStream ? (
          <div className="relative flex max-h-[72vh] w-full max-w-5xl items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-black shadow-2xl">
            <video
              autoPlay
              className="max-h-[72vh] w-auto max-w-full object-contain"
              muted
              playsInline
              ref={(el) => {
                if (el && el.srcObject !== screenStream) el.srcObject = screenStream;
              }}
            />
            <div className="absolute bottom-3 left-3 flex items-center gap-2 rounded-lg bg-black/70 px-3 py-1.5 text-xs text-white backdrop-blur-md">
              <Icon className="size-4 text-[var(--accent)]" name="screen-share" />
              <span>Bạn đang chia sẻ màn hình</span>
            </div>
          </div>
        ) : hasRemoteVideo ? (
          <div className="relative flex max-h-[72vh] w-full max-w-5xl items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-black shadow-2xl">
            {Object.entries(remoteStreams).map(([id, stream]) => (
              <video
                autoPlay
                className="max-h-[72vh] w-auto max-w-full object-contain"
                key={id}
                muted
                playsInline
                ref={(el) => {
                  if (el && el.srcObject !== stream) el.srcObject = stream;
                }}
              />
            ))}
          </div>
        ) : (
          <div className="flex flex-col items-center text-center">
            <ProfileAvatar
              className="size-36 sm:size-44 text-5xl rounded-full shadow-2xl ring-2 ring-white/10"
              profile={remoteUser ?? { id: "remote", username: null, display_name: "Đoạn chat", avatar_url: null }}
            />
            <h2 className="mt-5 text-2xl sm:text-3xl font-semibold text-white tracking-tight">
              {remoteUser?.display_name || "Đoạn chat"}
            </h2>
            <p className="mt-2 text-sm text-[#999999]" role="status">
              {callStatus === "connected" ? elapsedLabel : statusText}
            </p>
          </div>
        )}

        {/* Remote Audio playback */}
        {Object.entries(remoteStreams).map(([id, stream]) => (
          <RemoteAudio key={id} stream={stream} />
        ))}
      </main>

      {/* Bottom Footer Controls (From left to right: Screen Share, Add Person, Camera, Mic; Red Hangup centered below) */}
      <footer className="flex shrink-0 flex-col items-center gap-4 pb-8 pt-3">
        <div className="flex items-center justify-center gap-4 sm:gap-6">
          {/* Button 1: Share screen */}
          <button
            aria-label={isScreenSharing ? "Dừng chia sẻ màn hình" : "Chia sẻ màn hình"}
            className={`relative grid size-12 sm:size-14 place-items-center rounded-full transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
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
            aria-label="Thêm người"
            className="relative grid size-12 sm:size-14 place-items-center rounded-full bg-[#3a3b3c] text-white transition-all hover:bg-[#4e4f50] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            data-tooltip="Thêm người"
            data-tooltip-pos="top"
            onClick={() => {
              setCallNotice("Tính năng thêm người vào cuộc gọi sẽ sớm ra mắt ở phiên bản tới.");
            }}
            type="button"
          >
            <Icon className="size-5 sm:size-6" name="user-plus" />
          </button>

          {/* Button 3: Camera (Default off) */}
          <button
            aria-label={isCameraOff ? "Bật camera" : "Tắt camera"}
            aria-pressed={!isCameraOff}
            className={`relative grid size-12 sm:size-14 place-items-center rounded-full transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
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
            className={`relative grid size-12 sm:size-14 place-items-center rounded-full transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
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
        <div className="flex justify-center pt-1">
          <button
            aria-label="Kết thúc cuộc gọi"
            className="relative grid size-14 sm:size-16 place-items-center rounded-full bg-[#ff3b30] text-white shadow-xl transition-all hover:bg-[#e0352b] hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            data-tooltip="Kết thúc cuộc gọi"
            data-tooltip-pos="top"
            onClick={() => void endCall()}
            type="button"
          >
            <Icon className="size-7 rotate-[135deg]" name="phone" />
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
        <div className="flex h-screen w-screen items-center justify-center bg-black text-white">
          <p className="text-sm text-white/70">Đang khởi tạo cuộc gọi...</p>
        </div>
      }
    >
      <CallScreenContent />
    </Suspense>
  );
}
