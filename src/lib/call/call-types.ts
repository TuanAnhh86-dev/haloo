export type CallMedia = "audio" | "video";

export type CallType = CallMedia;

export type CallLifecycleStatus =
  | "idle"
  | "calling"
  | "ringing"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "ended";

export type NetworkQualityLevel = "good" | "fair" | "poor";

export type PeerMediaState = {
  audioEnabled: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
  callType?: CallType;
};

export type AudioDeviceOption = {
  deviceId: string;
  label: string;
  kind: "audioinput" | "audiooutput" | "videoinput";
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
  | "reject"
  | "cancel"
  | "busy"
  | "leave"
  | "offer"
  | "answer"
  | "ice-candidate"
  | "media-state"
  | "ice-restart"
  // Legacy aliases retained briefly for mixed-version tabs
  | "end"
  | "join"
  | "ice";

export type CallSignalPayload = {
  type: CallSignalType;
  callId: string;
  conversationId: string;
  from: string;
  to?: string;
  callType?: CallType;
  media?: CallMedia;
  isGroup?: boolean;
  title?: string;
  callerName?: string;
  callerAvatar?: string | null;
  participantIds?: string[];
  participants?: CallParticipantInfo[];
  mediaState?: PeerMediaState;
  description?: RTCSessionDescriptionInit;
  offerSdp?: string;
  answerSdp?: string;
  forceRenegotiate?: boolean;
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
  callType: CallType;
  media: CallMedia;
  participantIds: string[];
  participants: CallParticipantInfo[];
  offerSdp?: string;
  receivedAt: number;
};

export type ActiveCallSession = {
  callId: string;
  conversationId: string;
  role: "caller" | "callee";
  callType: CallType;
  media: CallMedia;
  initialCameraOff?: boolean;
  offerSdp?: string;
  callAcceptedImmediately?: boolean;
  startedAtMs?: number;
  connectedAtMs?: number | null;
  isReloadRecovery?: boolean;
  isGroup: boolean;
  title: string;
  currentUserId: string;
  currentUserName: string;
  currentUserAvatar: string | null;
  participants: CallParticipantInfo[];
  targetUserId?: string;
};

export const MAX_GROUP_CALL_PARTICIPANTS = 6;
export const CALL_RING_TIMEOUT_MS = 35_000;
