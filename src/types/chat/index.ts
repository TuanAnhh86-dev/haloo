export type UserProfile = {
  id: string;
  username: string | null;
  display_name: string;
  avatar_url: string | null;
  created_at?: string;
  show_activity_status?: boolean;
};

export type Conversation = {
  id: string;
  kind?: "direct" | "group" | "saved";
  created_by?: string | null;
  dissolved_at?: string | null;
  dissolved_by?: string | null;
  disappearing_seconds?: number | null;
  require_member_approval?: boolean;
  inbox_status?: "normal" | "request";
  request_initiator_id?: string | null;
  request_message_count?: number;
  title?: string | null;
  avatar_url?: string | null;
  avatar_path?: string | null;
  members?: UserProfile[];
  memberCount?: number;
  preferences?: ConversationPreferences;
  mutedUntil?: string | null;
  archivedAt?: string | null;
  clearedAt?: string | null;
  pinnedAt?: string | null;
  participant: UserProfile;
  lastMessage: string;
  lastMessageAt: string | null;
  lastMessageSenderId?: string | null;
  hasUnreadMessage?: boolean;
  hasUnreadMention?: boolean;
  unreadMessageCount?: number;
};

export type ConversationPreferences = {
  theme: "blue" | "purple" | "green" | "orange" | "pink";
  emoji: string;
  nickname: string | null;
  muted: boolean;
  avatar_path?: string | null;
  avatar_url?: string | null;
  wallpaper_path?: string | null;
  wallpaper_url?: string | null;
  pinned_at?: string | null;
};

export type AttachmentKind = "image" | "video" | "audio" | "document" | "file";
export type AttachmentSendState = "selected" | "uploading" | "uploaded" | "failed";

export type ChatAttachment = {
  id: string;
  conversation_id: string;
  message_id: string | null;
  sender_id: string | null;
  sort_order: number;
  file_name: string;
  file_size: number;
  mime_type: string;
  storage_path: string;
  file_kind: AttachmentKind;
  duration_seconds?: number | null;
  transcript?: string | null;
  folder_name?: string | null;
  relative_path?: string | null;
  created_at?: string;
  recalled_at?: string | null;
  local_file?: File;
  local_send_state?: AttachmentSendState;
  local_upload_phase?: "preparing" | "uploading";
  local_upload_progress?: number;
  local_error?: string;
};

export type PollOption = {
  id: string;
  text: string;
};

export type PollVoterProfile = {
  id: string;
  display_name: string;
  avatar_url: string | null;
};

export type PollSummary = {
  id: string;
  conversation_id: string;
  message_id: string;
  created_by: string;
  question: string;
  options: PollOption[];
  allow_multiple: boolean;
  is_anonymous: boolean;
  closed_at: string | null;
  expires_at?: string | null;
  created_at: string;
  updated_at?: string;
  total_voters: number;
  counts: Record<string, number>;
  my_option_ids: string[];
  voters: Record<string, PollVoterProfile[]> | null;
};

export type MessageBookmarkRecord = {
  user_id: string;
  message_id: string;
  conversation_id: string;
  created_at: string;
  message?: Partial<ChatMessage> | null;
};

export type TypingActivityState = {
  userId: string;
  kind: "typing" | "recording";
  expiresAt: number;
};

export type GroupJoinRequestStatus = "pending" | "approved" | "rejected";

export type GroupJoinRequest = {
  id: string;
  conversation_id: string;
  target_user_id: string;
  invited_by: string;
  status: GroupJoinRequestStatus;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  created_at: string;
  target_profile?: UserProfile | null;
  inviter_profile?: UserProfile | null;
};

export type ChatMessage = {
  id: string;
  conversation_id: string;
  sender_id: string | null;
  client_message_id: string | null;
  body: string;
  created_at: string;
  edited_at?: string | null;
  expires_at?: string | null;
  mentions?: string[] | null;
  reply_to_message_id?: string | null;
  forwarded_from_message_id?: string | null;
  recalled_at?: string | null;
  is_spoiler?: boolean;
  is_silent?: boolean;
  is_view_once?: boolean;
  spoiler_revealed?: boolean;
  view_once_consumed?: boolean;
  view_once_media_kind?: "text" | "image" | "video" | "audio" | "file";
  poll?: PollSummary | null;
  attachments?: ChatAttachment[];
  local_send_state?: "sending" | "failed";
  local_error?: string;
};

export type KeywordEffectType = "confetti" | "snow" | "hearts" | "sparkles";

export type KeywordEffectRule = {
  id: string;
  keyword: string;
  effect: KeywordEffectType;
  /** Optional for backwards compatibility with previously saved rules. */
  icon?: string;
};

export type ConversationKeywordEffectsConfig = {
  conversation_id: string;
  enabled: boolean;
  rules: KeywordEffectRule[];
  updated_by?: string | null;
  updated_at?: string;
};

export type ScheduledMessageStatus = "pending" | "sent" | "cancelled" | "failed";

export type ScheduledMessageRecord = {
  id: string;
  conversation_id: string;
  sender_id: string;
  client_message_id: string;
  body: string;
  reply_to_message_id?: string | null;
  is_spoiler: boolean;
  is_silent: boolean;
  is_view_once?: boolean;
  scheduled_for: string;
  status: ScheduledMessageStatus;
  dispatched_message_id?: string | null;
  error_message?: string | null;
  created_at: string;
  updated_at: string;
};

export type MessageCursor = Pick<ChatMessage, "created_at" | "id">;
export type BlockStatus = "none" | "blocked_by_me" | "blocked_by_other";

export type FriendshipStatus = "pending" | "accepted" | "declined" | "cancelled";

export type FriendshipRecord = {
  id: string;
  user_low: string;
  user_high: string;
  requester_id: string;
  addressee_id: string;
  status: FriendshipStatus;
  note: string | null;
  created_at: string;
  updated_at: string;
  responded_at: string | null;
};

export type FriendRelationshipState =
  | "none"
  | "friends"
  | "outgoing_pending"
  | "incoming_pending";

export type UserNotificationKind =
  | "friend_request"
  | "friend_accepted"
  | "message_request"
  | "group_join_request"
  | "mention"
  | "missed_call";

export type UserNotificationRecord = {
  id: string;
  user_id: string;
  actor_id: string | null;
  kind: UserNotificationKind;
  reference_id: string | null;
  conversation_id: string | null;
  body: string | null;
  read_at: string | null;
  created_at: string;
  actor?: UserProfile | null;
};
