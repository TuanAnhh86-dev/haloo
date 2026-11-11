"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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

function MediaTile({
  profile,
  stream,
  video,
  muted = false,
  label,
  className,
}: {
  profile: UserProfile;
  stream: MediaStream | null;
  video: boolean;
  muted?: boolean;
  label?: string;
  className?: string;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    const audio = audioRef.current;
    if (video) video.srcObject = stream;
    if (audio) audio.srcObject = stream;
    return () => {
      if (video) video.srcObject = null;
      if (audio) audio.srcObject = null;
    };
  }, [stream]);

  return (
    <div className={`relative grid min-h-44 min-w-0 place-items-center overflow-hidden rounded-2xl border border-white/10 bg-[#151515] ${className ?? ""}`}>
      {video && stream ? (
        <video
          aria-label={label ?? profile.display_name}
          autoPlay
          className="absolute inset-0 size-full object-cover"
          muted={muted}
          playsInline
          ref={videoRef}
        />
      ) : (
        <>
          <ProfileAvatar className="size-20 text-2xl" profile={profile} />
          {stream ? <audio autoPlay ref={audioRef} /> : null}
        </>
      )}
      <span className="absolute inset-x-2 bottom-2 truncate rounded-lg bg-black/50 px-2 py-1 text-center text-xs text-white">
        {label ?? profile.display_name}
      </span>
    </div>
  );
}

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
  participant,
}: {
  conversationId: string;
  isGroup: boolean;
  currentUserId: string;
  participant: UserProfile;
}) {
  const client = useMemo(() => createClient(), []);
  const channelRef = useRef<ReturnType<NonNullable<typeof client>["channel"]> | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const iceServersRef = useRef<RTCIceServer[]>([{ urls: "stun:stun.l.google.com:19302" }]);
  const peerConnectionsRef = useRef(new Map<string, RTCPeerConnection>());
  const queuedCandidatesRef = useRef(new Map<string, RTCIceCandidateInit[]>());
  const sessionRef = useRef<CallSession | null>(null);
  const [session, setSession] = useState<CallSession | null>(null);
  const [isChannelReady, setIsChannelReady] = useState(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const [members, setMembers] = useState<UserProfile[]>(isGroup ? [] : [participant]);
  const [isMuted, setIsMuted] = useState(false);
  const [isCameraOff, setIsCameraOff] = useState(false);
  const [callError, setCallError] = useState<string | null>(null);
  const [callNotice, setCallNotice] = useState<string | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [channelAttempt, setChannelAttempt] = useState(0);
  const [canRetryCallChannel, setCanRetryCallChannel] = useState(false);
  const channelErrorRef = useRef<string | null>(null);

  const updateSession = useCallback((next: CallSession | null) => {
    sessionRef.current = next;
    setSession(next);
    if (!next || next.status !== "active") setElapsedSeconds(0);
  }, []);

  const clearMedia = useCallback(() => {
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
    setLocalStream(null);
    setRemoteStreams({});
    setIsMuted(false);
    setIsCameraOff(false);
  }, []);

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
          setCallError((current) => current === previousChannelError ? null : current);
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
        const message = status === "TIMED_OUT"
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
  const elapsedLabel = `${Math.floor(elapsedSeconds / 60)}:${String(elapsedSeconds % 60).padStart(2, "0")}`;

  async function startCall(media: CallMedia) {
    if (!channelRef.current || !isChannelReady || !client) return;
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
      const { iceServers } = await response.json() as { iceServers: RTCIceServer[] };
      iceServersRef.current = [
        { urls: "stun:stun.l.google.com:19302" },
        ...iceServers,
      ];
      const call: CallSession = {
        id: crypto.randomUUID(),
        media,
        status: "outgoing",
        callerId: currentUserId,
      };
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: media === "video",
      });
      localStreamRef.current = stream;
      setLocalStream(stream);
      updateSession(call);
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
          ? "Hãy cho phép truy cập micro/camera để gọi."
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
        video: current.media === "video",
      });
      const { iceServers } = await response.json() as { iceServers: RTCIceServer[] };
      if (iceServers.length) {
        iceServersRef.current = [
          { urls: "stun:stun.l.google.com:19302" },
          ...iceServers,
        ];
      }
      localStreamRef.current = stream;
      setLocalStream(stream);
      updateSession({ ...current, status: "active", startedAt: Date.now() });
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
          ? "Hãy cho phép truy cập micro/camera để nhận cuộc gọi."
          : error instanceof Error
            ? error.message
            : "Không thể nhận cuộc gọi.",
      );
    }
  }

  async function declineCall() {
    const current = sessionRef.current;
    if (!current) return;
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

  function toggleMicrophone() {
    const nextMuted = !isMuted;
    localStreamRef.current?.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted;
    });
    setIsMuted(nextMuted);
  }

  function toggleCamera() {
    const nextCameraOff = !isCameraOff;
    localStreamRef.current?.getVideoTracks().forEach((track) => {
      track.enabled = !nextCameraOff;
    });
    setIsCameraOff(nextCameraOff);
  }

  return (
    <>
      <div className="flex shrink-0 items-center gap-1 sm:gap-2">
        <button
          aria-label="Bắt đầu gọi thoại"
          className="relative grid size-11 shrink-0 place-items-center rounded-full text-[var(--call-phone)] transition-colors hover:bg-[var(--call-phone)]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:cursor-not-allowed disabled:opacity-40"
          data-tooltip="Bắt đầu gọi thoại"
          data-tooltip-pos="bottom"
          disabled={!isChannelReady || !participant.id}
          onClick={() => void startCall("audio")}
          type="button"
        >
          <Icon className="size-[22px] fill-current" name="phone" />
        </button>
        <button
          aria-label="Bắt đầu gọi video"
          className="relative grid size-11 shrink-0 place-items-center rounded-full text-[var(--call-video)] transition-colors hover:bg-[var(--call-video)]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:cursor-not-allowed disabled:opacity-40"
          data-tooltip="Bắt đầu gọi video"
          data-tooltip-pos="bottom"
          disabled={!isChannelReady || !participant.id}
          onClick={() => void startCall("video")}
          type="button"
        >
          <Icon className="size-[22px] fill-current" name="video" />
        </button>
      </div>
      {callError || callNotice ? (
        <div className="absolute right-4 top-[76px] z-40 flex max-w-[min(26rem,calc(100vw-2rem))] items-start gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-4 py-3 text-sm shadow-lg">
          <p className={callError ? "text-[var(--status-error)]" : "text-[var(--text-secondary)]"} role={callError ? "alert" : "status"}>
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
      {session ? (
        <section
          aria-label={session.media === "video" ? "Cuộc gọi video" : "Cuộc gọi thoại"}
          aria-modal="true"
          className="fixed inset-0 z-[70] flex h-[100dvh] min-h-0 w-screen flex-col overflow-hidden bg-[#080808] text-white"
          role="dialog"
        >
          <header className="flex shrink-0 items-center gap-3 border-b border-white/10 bg-black/40 px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-6">
            <ProfileAvatar
              className="size-11 shrink-0 text-sm"
              profile={isGroup ? participant : primaryParticipant}
            />
            <div className="min-w-0">
              <p className="truncate font-semibold">
                {isGroup ? "Cuộc gọi nhóm" : primaryParticipant.display_name}
              </p>
              <p className="text-xs text-white/65">
                {session.media === "video" ? "Cuộc gọi video" : "Cuộc gọi thoại"}
              </p>
            </div>
          </header>
          {callError ? (
            <p className="mx-4 mt-3 rounded-lg bg-red-950/70 px-3 py-2 text-sm text-red-200 sm:mx-6" role="alert">
              {callError}
            </p>
          ) : null}
          <main className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden px-4 py-6">
            {session.media === "video" && Object.keys(remoteStreams).length > 0 ? (
              <div className="grid h-full w-full auto-rows-fr grid-cols-1 content-center gap-3 sm:grid-cols-2 sm:p-4">
                {(isGroup ? members : [participant]).filter((member) => remoteStreams[member.id]).map((member) => (
                  <MediaTile
                    className="h-full min-h-56"
                    key={member.id}
                    profile={member}
                    stream={remoteStreams[member.id]}
                    video
                  />
                ))}
              </div>
            ) : (
              <div className="flex flex-col items-center text-center">
                <ProfileAvatar
                  className={`text-3xl ${session.media === "video" ? "size-32 sm:size-40" : "size-28 sm:size-36"}`}
                  profile={isGroup ? participant : primaryParticipant}
                />
                <h2 className="mt-4 max-w-[min(80vw,32rem)] truncate text-2xl font-semibold sm:text-3xl">
                  {isGroup ? "Cuộc gọi nhóm" : primaryParticipant.display_name}
                </h2>
                <p className="mt-2 text-sm text-white/65" role="status">
                  {session.status === "incoming"
                    ? session.media === "video" ? "Cuộc gọi video đến…" : "Cuộc gọi thoại đến…"
                    : session.status === "outgoing"
                      ? "Đang gọi…"
                      : elapsedLabel}
                </p>
              </div>
            )}
            {session.media === "video" && localStream && session.status !== "incoming" ? (
              <MediaTile
                className="absolute bottom-4 right-4 z-10 aspect-video w-28 min-h-0 rounded-xl sm:bottom-6 sm:right-6 sm:w-48"
                label="Bạn"
                muted
                profile={{ id: currentUserId, username: null, display_name: "Bạn", avatar_url: null }}
                stream={localStream}
                video={!isCameraOff}
              />
            ) : null}
            {session.media === "audio" && session.status === "active"
              ? Object.values(remoteStreams).map((stream, index) => (
                  <RemoteAudio key={`${session.id}:${index}`} stream={stream} />
                ))
              : null}
          </main>
          <footer className="flex shrink-0 flex-col items-center gap-4 border-t border-white/10 bg-black/40 px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-5">
            {session.status === "incoming" ? (
              <div className="flex items-start justify-center gap-10">
                <button
                  aria-label="Từ chối cuộc gọi"
                  className="flex min-w-16 flex-col items-center gap-2 text-xs text-white/75"
                  onClick={() => void declineCall()}
                  type="button"
                >
                  <span className="grid size-14 place-items-center rounded-full bg-red-600 text-white transition-colors hover:bg-red-500">
                    <Icon className="size-6 rotate-[135deg]" name="phone" />
                  </span>
                  Từ chối
                </button>
                <button
                  aria-label={session.media === "video" ? "Nhận cuộc gọi video" : "Nhận cuộc gọi thoại"}
                  className="flex min-w-16 flex-col items-center gap-2 text-xs text-white/75"
                  onClick={() => void acceptCall()}
                  type="button"
                >
                  <span className="grid size-14 place-items-center rounded-full bg-emerald-600 text-white transition-colors hover:bg-emerald-500">
                    <Icon className={`size-6 ${session.media === "audio" ? "fill-current" : ""}`} name={session.media === "video" ? "video" : "phone"} />
                  </span>
                  Trả lời
                </button>
              </div>
            ) : (
              <div className="flex items-start justify-center gap-5 sm:gap-8">
                {session.status === "active" ? (
                  <>
                    <button
                      aria-label={isMuted ? "Bật micro" : "Tắt micro"}
                      aria-pressed={isMuted}
                      className="flex min-w-14 flex-col items-center gap-2 text-xs text-white/75"
                      onClick={toggleMicrophone}
                      type="button"
                    >
                      <span className={`grid size-14 place-items-center rounded-full transition-colors ${isMuted ? "bg-white text-black" : "bg-white/15 text-white hover:bg-white/25"}`}>
                        <Icon className="size-6" name="mic" />
                      </span>
                      {isMuted ? "Bật mic" : "Tắt mic"}
                    </button>
                    {session.media === "video" ? (
                      <button
                        aria-label={isCameraOff ? "Bật camera" : "Tắt camera"}
                        aria-pressed={isCameraOff}
                        className="flex min-w-14 flex-col items-center gap-2 text-xs text-white/75"
                        onClick={toggleCamera}
                        type="button"
                      >
                        <span className={`grid size-14 place-items-center rounded-full transition-colors ${isCameraOff ? "bg-white text-black" : "bg-white/15 text-white hover:bg-white/25"}`}>
                          <Icon className="size-6" name="video" />
                        </span>
                        {isCameraOff ? "Bật camera" : "Tắt camera"}
                      </button>
                    ) : null}
                  </>
                ) : null}
                <button
                  aria-label={session.status === "outgoing" ? "Hủy cuộc gọi" : "Kết thúc cuộc gọi"}
                  className="flex min-w-14 flex-col items-center gap-2 text-xs text-white/75"
                  onClick={() => void endCall()}
                  type="button"
                >
                  <span className="grid size-14 place-items-center rounded-full bg-red-600 text-white transition-colors hover:bg-red-500">
                    <Icon className="size-6 rotate-[135deg]" name="phone" />
                  </span>
                  {session.status === "outgoing" ? "Hủy" : "Kết thúc"}
                </button>
              </div>
            )}
          </footer>
        </section>
      ) : null}
    </>
  );
}
