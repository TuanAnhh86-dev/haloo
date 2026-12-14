export type CallMedia = "audio" | "video";

export type CallLifecycleStatus =
  | "idle"
  | "calling"
  | "ringing"
  | "negotiating"
  | "connected"
  | "ended";

export type PeerMediaState = {
  audioEnabled: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
};

export type CallParticipantInfo = {
  id: string;
  displayName: string;
  avatarUrl: string | null;
};

export type CallSignalType =
  | "invite"
  | "ringing"
  | "accept"
  | "join"
  | "reject"
  | "cancel"
  | "busy"
  | "end"
  | "leave"
  | "offer"
  | "answer"
  | "ice-candidate"
  | "ice"
  | "media-state";

export type CallSignalPayload = {
  type: CallSignalType;
  callId: string;
  conversationId: string;
  from: string;
  to?: string;
  media?: CallMedia;
  isGroup?: boolean;
  title?: string;
  callerName?: string;
  callerAvatar?: string | null;
  participantIds?: string[];
  participants?: CallParticipantInfo[];
  mediaState?: PeerMediaState;
  description?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
  reason?: "missed" | "rejected" | "busy" | "ended" | "cancelled";
  sentAt?: string;
};

export type IncomingCallInvite = {
  callId: string;
  conversationId: string;
  fromUserId: string;
  callerName: string;
  callerAvatar: string | null;
  title: string;
  isGroup: boolean;
  media: CallMedia;
  participantIds: string[];
  participants: CallParticipantInfo[];
  receivedAt: number;
};

export type ActiveCallSession = {
  callId: string;
  conversationId: string;
  role: "caller" | "callee";
  media: CallMedia;
  isGroup: boolean;
  title: string;
  currentUserId: string;
  currentUserName: string;
  currentUserAvatar: string | null;
  participants: CallParticipantInfo[];
  targetUserId?: string;
};

export const MAX_GROUP_CALL_PARTICIPANTS = 6;
export const CALL_RING_TIMEOUT_MS = 45_000;
