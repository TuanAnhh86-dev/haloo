"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { createClient } from "@/lib/supabase/client";
import type { UserProfile } from "@/types/chat";

type CallMedia = "audio" | "video";
type CallStatus = "incoming" | "outgoing" | "active";
type CallSession = {
  id: string;
  media: CallMedia;
  status: CallStatus;
  callerId: string;
  startedAt?: number;
};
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

export function ConversationCall({
  conversationId,
  isGroup,
  currentUserId,
  currentUserProfile,
  participant,
}: {
  conversationId: string;
  isGroup: boolean;
  currentUserId: string;
  currentUserProfile?: UserProfile | null;
  participant: UserProfile;
}) {
  const client = useMemo(() => createClient(), []);
  const channelRef = useRef<ReturnType<NonNullable<typeof client>["channel"]> | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const iceServersRef = useRef<RTCIceServer[]>([{ urls: "stun:stun.l.google.com:19302" }]);
  const peerConnectionsRef = useRef(new Map<string, RTCPeerConnection>());
  const queuedCandidatesRef = useRef(new Map<string, RTCIceCandidateInit[]>());
  const sessionRef = useRef<CallSession | null>(null);
  const [session, setSession] = useState<CallSession | null>(null);
  const [isChannelReady, setIsChannelReady] = useState(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const [members, setMembers] = useState<UserProfile[]>(isGroup ? [] : [participant]);
  const [isMuted, setIsMuted] = useState(false);
  const [isCameraOff, setIsCameraOff] = useState(true);
  const [callError, setCallError] = useState<string | null>(null);
  const [callNotice, setCallNotice] = useState<string | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [channelAttempt, setChannelAttempt] = useState(0);
  const [canRetryCallChannel, setCanRetryCallChannel] = useState(false);
  const [audioDeviceLabel, setAudioDeviceLabel] = useState<string>("Micrô và loa mặc định");
  const isMounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const [isFullscreen, setIsFullscreen] = useState(false);
  const channelErrorRef = useRef<string | null>(null);

  const isScreenSharing = Boolean(screenStream);

  // Listen to browser fullscreen changes
  useEffect(() => {
    if (typeof document === "undefined") return;
    const updateFullscreen = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", updateFullscreen);
    return () => {
      document.removeEventListener("fullscreenchange", updateFullscreen);
    };
  }, []);

  const enterFullscreen = useCallback(async () => {
    if (typeof document === "undefined") return;
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Graceful fallback if browser restricts auto-fullscreen
    }
  }, []);

  const exitFullscreen = useCallback(async () => {
    if (typeof document === "undefined") return;
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
      }
    } catch {
      // Graceful fallback
    }
  }, []);

  const toggleFullscreen = useCallback(async () => {
    if (typeof document === "undefined") return;
    if (!document.fullscreenElement) {
      await enterFullscreen();
    } else {
      await exitFullscreen();
    }
  }, [enterFullscreen, exitFullscreen]);

  // Lock body scroll when a call modal is open
  useEffect(() => {
    if (session) {
      const originalOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => {
        document.body.style.overflow = originalOverflow;
      };
    }
  }, [session]);

  const updateSession = useCallback((next: CallSession | null) => {
    sessionRef.current = next;
    setSession(next);
    if (!next || next.status !== "active") setElapsedSeconds(0);
  }, []);

  const clearMedia = useCallback(() => {
    if (typeof document !== "undefined" && document.fullscreenElement && document.exitFullscreen) {
      void document.exitFullscreen().catch(() => {});
    }
    for (const connection of peerConnectionsRef.current.values()) {
      connection.onicecandidate = null;
      connection.ontrack = null;
      connection.onconnectionstatechange = null;
      connection.close();
    }
    peerConnectionsRef.current.clear();
    queuedCandidatesRef.current.clear();
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    localStreamRef.current = null;
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((track) => track.stop());
      screenStreamRef.current = null;
    }
    setLocalStream(null);
    setScreenStream(null);
    setRemoteStreams({});
    setIsMuted(false);
    setIsCameraOff(true);
  }, []);

  // Detect audio device labels for the Messenger top-right badge
  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) return;
    const fetchDevices = () => {
      const cleanLabel = (label: string) =>
        label.replace(/^(Default|Communications)\s*-\s*/i, "").trim();

      navigator.mediaDevices
        .enumerateDevices()
        .then((devices) => {
          const audioInput = devices.find((d) => d.kind === "audioinput" && d.label);
          const audioOutput = devices.find((d) => d.kind === "audiooutput" && d.label);
          if (audioInput?.label) {
            setAudioDeviceLabel(cleanLabel(audioInput.label) || audioInput.label);
          } else if (audioOutput?.label) {
            setAudioDeviceLabel(cleanLabel(audioOutput.label) || audioOutput.label);
          } else {
            setAudioDeviceLabel("Thiết bị âm thanh hệ thống");
          }
        })
        .catch(() => {
          setAudioDeviceLabel("Thiết bị âm thanh hệ thống");
        });
    };
    fetchDevices();
    navigator.mediaDevices.addEventListener?.("devicechange", fetchDevices);
    return () => {
      navigator.mediaDevices.removeEventListener?.("devicechange", fetchDevices);
    };
  }, [localStream]);

  // Load group members if in a group conversation
  useEffect(() => {
    if (!client || !isGroup) return;
    let active = true;
    void client
      .from("conversation_members")
      .select("user_id")
      .eq("conversation_id", conversationId)
      .neq("user_id", currentUserId)
      .then(async ({ data, error }) => {
        if (error || !data?.length) return;
        const { data: profiles } = await client
          .from("profiles")
          .select("id, username, display_name, avatar_url")
          .in("id", data.map((member) => member.user_id));
        if (active && profiles) setMembers(profiles as UserProfile[]);
      });
    return () => {
      active = false;
    };
  }, [client, conversationId, currentUserId, isGroup]);

  // Supabase Realtime channel for call signaling
  useEffect(() => {
    if (!client) return;
    let active = true;
    const channel = client.channel(`chat-call:${conversationId}`, {
      config: { private: true, broadcast: { ack: true } },
    });
    channelRef.current = channel;

    const send = async (signal: CallSignal) => {
      const status = await channel.send({
        type: "broadcast",
        event: "signal",
        payload: signal,
      });
      if (status !== "ok") throw new Error("Không gửi được tín hiệu cuộc gọi.");
    };

    const sendTo = async (
      type: CallSignal["type"],
      call: CallSession,
      to: string,
      extra: Partial<CallSignal> = {},
    ) => send({ type, callId: call.id, from: currentUserId, to, ...extra });

    const addPeer = async (peerId: string, call: CallSession, createOffer = false) => {
      const existing = peerConnectionsRef.current.get(peerId);
      if (existing) return existing;

      const connection = new RTCPeerConnection({ iceServers: iceServersRef.current });
      peerConnectionsRef.current.set(peerId, connection);
      const localStream = localStreamRef.current;
      localStream?.getTracks().forEach((track) => connection.addTrack(track, localStream));
      if (screenStreamRef.current) {
        screenStreamRef.current
          .getTracks()
          .forEach((track) => connection.addTrack(track, screenStreamRef.current!));
      }
      if (!connection.getTransceivers().some((t) => t.receiver.track.kind === "video")) {
        connection.addTransceiver("video", { direction: "sendrecv" });
      }
      connection.onicecandidate = (event) => {
        if (!event.candidate || sessionRef.current?.id !== call.id) return;
        void sendTo("ice", call, peerId, { candidate: event.candidate.toJSON() }).catch(() => {
          if (active) setCallError("Mất kết nối khi thiết lập cuộc gọi.");
        });
      };
      connection.ontrack = (event) => {
        if (!active) return;
        const stream = event.streams[0] ?? new MediaStream([event.track]);
        setRemoteStreams((current) => ({ ...current, [peerId]: stream }));
      };
      connection.onconnectionstatechange = () => {
        if (connection.connectionState === "failed" && active) {
          setCallError("Không thể kết nối thiết bị. Hãy thử lại hoặc kiểm tra mạng.");
        }
      };

      if (createOffer) {
        const offer = await connection.createOffer();
        await connection.setLocalDescription(offer);
        await sendTo("offer", call, peerId, { description: connection.localDescription?.toJSON() });
      }
      return connection;
    };

    const flushCandidates = async (peerId: string, connection: RTCPeerConnection) => {
      const candidates = queuedCandidatesRef.current.get(peerId) ?? [];
      queuedCandidatesRef.current.delete(peerId);
      for (const candidate of candidates) {
        await connection.addIceCandidate(candidate);
      }
    };

    channel.on("broadcast", { event: "signal" }, ({ payload }) => {
      if (!active || !payload || typeof payload !== "object") return;
      const signal = payload as CallSignal;
      if (
        typeof signal.callId !== "string" ||
        typeof signal.from !== "string" ||
        signal.from === currentUserId ||
        !["invite", "join", "reject", "busy", "end", "leave", "offer", "answer", "ice"].includes(signal.type) ||
        (signal.to && signal.to !== currentUserId)
      ) return;

      void (async () => {
        const current = sessionRef.current;
        if (signal.type === "invite") {
          if (!signal.media) return;
          if (current) {
            await send({ type: "busy", callId: signal.callId, from: currentUserId, to: signal.from });
            return;
          }
          updateSession({
            id: signal.callId,
            media: signal.media,
            status: "incoming",
            callerId: signal.from,
          });
          if (signal.iceServers?.length) iceServersRef.current = signal.iceServers;
          setCallNotice(null);
          setCallError(null);
          return;
        }
        if (!current || signal.callId !== current.id) return;

        if (signal.type === "reject" || signal.type === "busy") {
          if (isGroup) {
            setCallNotice(signal.type === "busy" ? "Một thành viên đang bận." : "Một thành viên đã từ chối.");
            return;
          }
          setCallNotice(signal.type === "busy" ? "Người nhận đang bận." : "Cuộc gọi đã bị từ chối.");
          clearMedia();
          updateSession(null);
          return;
        }
        if (signal.type === "leave") {
          const connection = peerConnectionsRef.current.get(signal.from);
          connection?.close();
          peerConnectionsRef.current.delete(signal.from);
          setRemoteStreams((currentStreams) => {
            const next = { ...currentStreams };
            delete next[signal.from];
            return next;
          });
          return;
        }
        if (signal.type === "end") {
          setCallNotice("Cuộc gọi đã kết thúc.");
          clearMedia();
          updateSession(null);
          return;
        }
        if (signal.type === "join") {
          if (current.status === "incoming") return;
          if (current.status === "outgoing") {
            updateSession({ ...current, status: "active", startedAt: Date.now() });
          }
          await addPeer(signal.from, current, true);
          return;
        }
        if (signal.type === "offer" && signal.description) {
          if (current.status !== "active") return;
          const connection = await addPeer(signal.from, current);
          await connection.setRemoteDescription(signal.description);
          await flushCandidates(signal.from, connection);
          const answer = await connection.createAnswer();
          await connection.setLocalDescription(answer);
          await sendTo("answer", current, signal.from, {
            description: connection.localDescription?.toJSON(),
          });
          return;
        }
        if (signal.type === "answer" && signal.description) {
          const connection = peerConnectionsRef.current.get(signal.from);
          if (!connection || connection.signalingState !== "have-local-offer") return;
          await connection.setRemoteDescription(signal.description);
          await flushCandidates(signal.from, connection);
          return;
        }
        if (signal.type === "ice" && signal.candidate) {
          const connection = peerConnectionsRef.current.get(signal.from);
          if (connection?.remoteDescription) {
            await connection.addIceCandidate(signal.candidate);
          } else {
            const queued = queuedCandidatesRef.current.get(signal.from) ?? [];
            queued.push(signal.candidate);
            queuedCandidatesRef.current.set(signal.from, queued);
          }
        }
      })().catch((error: unknown) => {
        if (active) {
          setCallError(error instanceof Error ? error.message : "Có lỗi khi kết nối cuộc gọi.");
        }
      });
    });

    channel.subscribe((status, error) => {
      if (!active) return;
      setIsChannelReady(status === "SUBSCRIBED");
      if (status === "SUBSCRIBED") {
        const previousChannelError = channelErrorRef.current;
        if (previousChannelError) {
          setCallError((current) => (current === previousChannelError ? null : current));
          channelErrorRef.current = null;
          setCanRetryCallChannel(false);
        }
        return;
      }
      if (status === "CLOSED" && channelErrorRef.current) {
        setCanRetryCallChannel(true);
        return;
      }
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        const detail = error instanceof Error ? error.message.trim() : "";
        const message =
          status === "TIMED_OUT"
            ? "Không thể kết nối dịch vụ gọi do quá thời gian chờ. Hãy kiểm tra mạng rồi thử lại."
            : detail
              ? `Không thể kết nối dịch vụ gọi: ${detail}`
              : "Không thể kết nối dịch vụ gọi. Hãy kiểm tra cấu hình Realtime.";
        channelErrorRef.current = message;
        setCallError(message);
        setCanRetryCallChannel(true);
      }
    });

    return () => {
      active = false;
      const current = sessionRef.current;
      if (current && channelRef.current) {
        void channel.send({
          type: "broadcast",
          event: "signal",
          payload: {
            type: isGroup && current.callerId !== currentUserId ? "leave" : "end",
            callId: current.id,
            from: currentUserId,
          },
        });
      }
      channelRef.current = null;
      client.removeChannel(channel);
      clearMedia();
      sessionRef.current = null;
    };
  }, [client, clearMedia, conversationId, currentUserId, isGroup, updateSession, channelAttempt]);

  // Duration timer for active calls
  useEffect(() => {
    if (session?.status !== "active") {
      return;
    }
    const startedAt = session.startedAt ?? Date.now();
    const intervalId = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(intervalId);
  }, [session?.id, session?.startedAt, session?.status]);

  const primaryParticipant = members[0] ?? participant;
  const elapsedLabel = `${String(Math.floor(elapsedSeconds / 60)).padStart(2, "0")}:${String(elapsedSeconds % 60).padStart(2, "0")}`;

  async function startCall(media: CallMedia) {
    if (!participant.id) return;
    if (!channelRef.current || !isChannelReady || !client) {
      setCallNotice("Đang kết nối dịch vụ cuộc gọi, vui lòng thử lại sau giây lát...");
      return;
    }
    setCallError(null);
    setCallNotice(null);
    if (isGroup && members.length > 5) {
      setCallError("Cuộc gọi nhóm hiện hỗ trợ tối đa 6 người.");
      return;
    }
    try {
      const response = await fetch("/api/calls/turn-credentials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId }),
      });
      if (!response.ok) throw new Error("Không thể xác thực quyền gọi.");
      const { iceServers } = (await response.json()) as { iceServers: RTCIceServer[] };
      iceServersRef.current = [{ urls: "stun:stun.l.google.com:19302" }, ...iceServers];
      const call: CallSession = {
        id: crypto.randomUUID(),
        media,
        status: "outgoing",
        callerId: currentUserId,
      };

      // Voice call default: microphone only, camera is off by default
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: false,
      });
      localStreamRef.current = stream;
      setLocalStream(stream);
      setIsCameraOff(true);
      setIsMuted(false);
      updateSession(call);
      void enterFullscreen();
      const target = isGroup ? undefined : primaryParticipant.id;
      const channel = channelRef.current;
      const status = await channel.send({
        type: "broadcast",
        event: "signal",
        payload: {
          type: "invite",
          callId: call.id,
          from: currentUserId,
          to: target,
          media,
          name: "Cuộc gọi đến",
          iceServers: iceServersRef.current,
        } satisfies CallSignal,
      });
      if (status !== "ok") throw new Error("Không gửi được lời mời gọi.");
    } catch (error) {
      clearMedia();
      updateSession(null);
      setCallError(
        error instanceof DOMException && error.name === "NotAllowedError"
          ? "Hãy cho phép truy cập micro để gọi."
          : error instanceof Error
            ? error.message
            : "Không thể bắt đầu cuộc gọi.",
      );
    }
  }

  async function acceptCall() {
    const current = sessionRef.current;
    if (!current || current.status !== "incoming") return;
    try {
      const response = await fetch("/api/calls/turn-credentials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId }),
      });
      if (!response.ok) throw new Error("Không thể xác thực quyền gọi.");
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: false, // Voice call, default camera off
      });
      const { iceServers } = (await response.json()) as { iceServers: RTCIceServer[] };
      if (iceServers.length) {
        iceServersRef.current = [{ urls: "stun:stun.l.google.com:19302" }, ...iceServers];
      }
      localStreamRef.current = stream;
      setLocalStream(stream);
      setIsCameraOff(true);
      setIsMuted(false);
      updateSession({ ...current, status: "active", startedAt: Date.now() });
      void enterFullscreen();
      const channel = channelRef.current;
      const status = await channel!.send({
        type: "broadcast",
        event: "signal",
        payload: { type: "join", callId: current.id, from: currentUserId },
      });
      if (status !== "ok") throw new Error("Không thể tham gia cuộc gọi.");
    } catch (error) {
      clearMedia();
      updateSession(null);
      setCallError(
        error instanceof DOMException && error.name === "NotAllowedError"
          ? "Hãy cho phép truy cập micro để nhận cuộc gọi."
          : error instanceof Error
            ? error.message
            : "Không thể nhận cuộc gọi.",
      );
    }
  }

  async function declineCall() {
    const current = sessionRef.current;
    if (!current) return;
    void exitFullscreen();
    try {
      const status = await channelRef.current?.send({
        type: "broadcast",
        event: "signal",
        payload: { type: "reject", callId: current.id, from: currentUserId, to: current.callerId },
      });
      if (status && status !== "ok") setCallError("Không gửi được thông báo từ chối cuộc gọi.");
    } catch {
      setCallError("Không gửi được thông báo từ chối cuộc gọi.");
    }
    updateSession(null);
  }

  async function endCall() {
    const current = sessionRef.current;
    void exitFullscreen();
    if (current) {
      try {
        const status = await channelRef.current?.send({
          type: "broadcast",
          event: "signal",
          payload: {
            type: isGroup && current.callerId !== currentUserId ? "leave" : "end",
            callId: current.id,
            from: currentUserId,
          },
        });
        if (status && status !== "ok") setCallError("Không gửi được thông báo kết thúc cuộc gọi.");
      } catch {
        setCallError("Không gửi được thông báo kết thúc cuộc gọi.");
      }
    }
    clearMedia();
    updateSession(null);
  }

  // Toggle Screen Share via getDisplayMedia
  const stopScreenShare = useCallback(() => {
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((track) => track.stop());
      screenStreamRef.current = null;
    }
    setScreenStream(null);
    for (const connection of peerConnectionsRef.current.values()) {
      const videoSender =
        connection.getTransceivers().find((t) => t.receiver.track.kind === "video")?.sender ??
        connection.getSenders().find((s) => s.track?.kind === "video");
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

      for (const connection of peerConnectionsRef.current.values()) {
        const videoSender =
          connection.getTransceivers().find((t) => t.receiver.track.kind === "video")?.sender ??
          connection.getSenders().find((s) => s.track?.kind === "video");
        if (videoSender) {
          await videoSender.replaceTrack(videoTrack);
        } else {
          connection.addTrack(videoTrack, displayStream);
        }
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotAllowedError") {
        return;
      }
      setCallError("Không thể chia sẻ màn hình.");
    }
  }, [stopScreenShare]);

  // Toggle Camera (default is off as required)
  async function toggleCamera() {
    if (isCameraOff) {
      try {
        const cameraStream = localStreamRef.current;
        let videoTrack = cameraStream?.getVideoTracks()[0];
        if (!videoTrack) {
          const stream = await navigator.mediaDevices.getUserMedia({ video: true });
          videoTrack = stream.getVideoTracks()[0];
          if (cameraStream && videoTrack) {
            cameraStream.addTrack(videoTrack);
          } else {
            localStreamRef.current = stream;
            setLocalStream(stream);
          }
        } else {
          videoTrack.enabled = true;
        }

        if (videoTrack && !screenStreamRef.current) {
          for (const connection of peerConnectionsRef.current.values()) {
            const videoSender =
              connection.getTransceivers().find((t) => t.receiver.track.kind === "video")?.sender ??
              connection.getSenders().find((s) => s.track?.kind === "video");
            if (videoSender) {
              await videoSender.replaceTrack(videoTrack);
            } else if (cameraStream) {
              connection.addTrack(videoTrack, cameraStream);
            }
          }
        }
        setIsCameraOff(false);
      } catch {
        setCallError("Không thể bật camera. Hãy kiểm tra quyền truy cập thiết bị.");
      }
    } else {
      localStreamRef.current?.getVideoTracks().forEach((track) => {
        track.enabled = false;
      });
      if (!screenStreamRef.current) {
        for (const connection of peerConnectionsRef.current.values()) {
          const videoSender =
            connection.getTransceivers().find((t) => t.receiver.track.kind === "video")?.sender ??
            connection.getSenders().find((s) => s.track?.kind === "video");
          if (videoSender) {
            void videoSender.replaceTrack(null);
          }
        }
      }
      setIsCameraOff(true);
    }
  }

  // Toggle Microphone
  function toggleMicrophone() {
    const nextMuted = !isMuted;
    localStreamRef.current?.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted;
    });
    setIsMuted(nextMuted);
  }

  return (
    <>
      {/* Header call buttons inside chat panel */}
      <div className="flex shrink-0 items-center gap-1 sm:gap-2">
        <button
          aria-label="Bắt đầu gọi thoại"
          className="relative grid size-11 shrink-0 place-items-center rounded-full text-[var(--call-phone)] transition-colors hover:bg-[var(--call-phone)]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          data-tooltip="Bắt đầu gọi thoại"
          data-tooltip-pos="bottom"
          onClick={() => void startCall("audio")}
          type="button"
        >
          <Icon className="size-[22px] fill-current" name="phone" />
        </button>
        <button
          aria-label="Bắt đầu gọi video"
          className="relative grid size-11 shrink-0 place-items-center rounded-full text-[var(--call-video)] transition-colors hover:bg-[var(--call-video)]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          data-tooltip="Bắt đầu gọi video"
          data-tooltip-pos="bottom"
          onClick={() => void startCall("video")}
          type="button"
        >
          <Icon className="size-[22px] fill-current" name="video" />
        </button>
      </div>

      {/* Floating call notices/errors in header if any */}
      {(callError || callNotice) && !session ? (
        <div className="absolute right-4 top-[76px] z-40 flex max-w-[min(26rem,calc(100vw-2rem))] items-start gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-4 py-3 text-sm shadow-lg">
          <p
            className={callError ? "text-[var(--status-error)]" : "text-[var(--text-secondary)]"}
            role={callError ? "alert" : "status"}
          >
            {callError ?? callNotice}
          </p>
          {canRetryCallChannel ? (
            <button
              className="shrink-0 rounded-md px-2 py-1 text-[var(--accent)] hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={() => {
                setCanRetryCallChannel(false);
                setChannelAttempt((attempt) => attempt + 1);
              }}
              type="button"
            >
              Thử lại
            </button>
          ) : null}
          <button
            aria-label="Đóng thông báo"
            className="shrink-0 rounded-md p-1 text-[var(--text-secondary)] hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            onClick={() => {
              setCallError(null);
              setCallNotice(null);
              if (channelErrorRef.current) {
                channelErrorRef.current = null;
                setCanRetryCallChannel(false);
              }
            }}
            type="button"
          >
            <Icon className="size-4" name="close" />
          </button>
        </div>
      ) : null}

      {/* Fullscreen Voice Call Screen (Pure black #000000 portaled directly to document.body) */}
      {isMounted && session && typeof document !== "undefined" ?
        createPortal(
          <section
            aria-label={session.media === "video" ? "Cuộc gọi video" : "Cuộc gọi thoại"}
            aria-modal="true"
            className="fixed inset-0 z-[99999] flex h-[100dvh] min-h-0 w-screen flex-col overflow-hidden bg-black text-white select-none"
            role="dialog"
          >
            {/* Top Header: Caller Profile (Left) & Device Toast (Right) */}
            <header className="flex shrink-0 items-center justify-between px-6 pt-5 pb-3">
              {/* Top-Left: Caller avatar, display name, encrypted badge */}
              <div className="flex items-center gap-3">
                <ProfileAvatar
                  className="size-10 shrink-0 text-sm ring-1 ring-white/10"
                  profile={currentUserProfile ?? { id: currentUserId, username: null, display_name: "Bạn", avatar_url: null }}
                />
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-white">
                    {currentUserProfile?.display_name || "Bạn"}
                  </p>
                  <div className="flex items-center gap-1.5 text-xs text-[#a8adb4]">
                    <Icon className="size-3 shrink-0 text-[#a8adb4]" name="lock" />
                    <span>Được mã hóa đầu cuối</span>
                  </div>
                </div>
              </div>

              {/* Top-Right: Device Pill, Fullscreen Toggle & More button */}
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
                  data-tooltip={isFullscreen ? "Thu nhỏ màn hình" : "Toàn màn hình"}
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

          {/* Call Notice / Error banner */}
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

          {/* Center Main: Large Avatar & Status or Screen Share Canvas */}
          <main className="relative flex min-h-0 flex-1 flex-col items-center justify-center p-6">
            {screenStream ? (
              <div className="relative flex max-h-[68vh] w-full max-w-5xl items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-black">
                <video
                  autoPlay
                  className="max-h-[68vh] w-auto max-w-full object-contain"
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
            ) : Object.values(remoteStreams).some((s) => s.getVideoTracks().some((t) => t.enabled && !t.muted)) ? (
              <div className="relative flex max-h-[68vh] w-full max-w-5xl items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-black">
                {Object.entries(remoteStreams)
                  .filter(([, s]) => s.getVideoTracks().some((t) => t.enabled && !t.muted))
                  .map(([peerId, stream]) => (
                    <video
                      autoPlay
                      className="max-h-[68vh] w-auto max-w-full object-contain"
                      key={peerId}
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
                  profile={isGroup ? participant : primaryParticipant}
                />
                <h2 className="mt-5 text-2xl sm:text-3xl font-semibold text-white tracking-tight">
                  {isGroup ? "Cuộc gọi nhóm" : primaryParticipant.display_name}
                </h2>
                <p className="mt-2 text-sm text-[#999999]" role="status">
                  {session.status === "incoming"
                    ? "Cuộc gọi thoại đến…"
                    : session.status === "outgoing"
                      ? "Đang gọi…"
                      : elapsedLabel}
                </p>
              </div>
            )}

            {/* Remote Audio output elements */}
            {session.status === "active"
              ? Object.entries(remoteStreams).map(([peerId, stream]) => (
                  <RemoteAudio key={`${session.id}:${peerId}`} stream={stream} />
                ))
              : null}
          </main>

          {/* Bottom Footer Controls */}
          <footer className="flex shrink-0 flex-col items-center gap-4 pb-8 pt-3">
            {session.status === "incoming" ? (
              <div className="flex items-center justify-center gap-12">
                <button
                  aria-label="Từ chối cuộc gọi"
                  className="flex min-w-16 flex-col items-center gap-2 text-xs text-white/80"
                  onClick={() => void declineCall()}
                  type="button"
                >
                  <span className="grid size-14 place-items-center rounded-full bg-[#ff3b30] text-white shadow-lg transition-transform hover:scale-105 active:scale-95">
                    <Icon className="size-6 rotate-[135deg]" name="phone" />
                  </span>
                  <span>Từ chối</span>
                </button>
                <button
                  aria-label="Trả lời cuộc gọi"
                  className="flex min-w-16 flex-col items-center gap-2 text-xs text-white/80"
                  onClick={() => void acceptCall()}
                  type="button"
                >
                  <span className="grid size-14 place-items-center rounded-full bg-[#34c759] text-white shadow-lg transition-transform hover:scale-105 active:scale-95">
                    <Icon className="size-6 fill-current" name="phone" />
                  </span>
                  <span>Trả lời</span>
                </button>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-4">
                {/* 4 circular action buttons from left to right: Screen Share, Add Person, Camera, Mic */}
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

                {/* Below row of 4: Centered Red End Call Button */}
                <div className="flex justify-center pt-1">
                  <button
                    aria-label={session.status === "outgoing" ? "Hủy cuộc gọi" : "Kết thúc cuộc gọi"}
                    className="relative grid size-14 sm:size-16 place-items-center rounded-full bg-[#ff3b30] text-white shadow-xl transition-all hover:bg-[#e0352b] hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                    data-tooltip={session.status === "outgoing" ? "Hủy cuộc gọi" : "Kết thúc cuộc gọi"}
                    data-tooltip-pos="top"
                    onClick={() => void endCall()}
                    type="button"
                  >
                    <Icon className="size-7 rotate-[135deg]" name="phone" />
                  </button>
                </div>
              </div>
            )}
          </footer>
        </section>,
        document.body,
      ) : null}
    </>
  );
}
