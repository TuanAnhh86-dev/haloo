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
  kind?: "direct" | "group";
  created_by?: string | null;
  dissolved_at?: string | null;
  dissolved_by?: string | null;
  title?: string | null;
  avatar_url?: string | null;
  avatar_path?: string | null;
  members?: UserProfile[];
  memberCount?: number;
  preferences?: ConversationPreferences;
  mutedUntil?: string | null;
  clearedAt?: string | null;
  participant: UserProfile;
  lastMessage: string;
  lastMessageAt: string | null;
  lastMessageSenderId?: string | null;
  hasUnreadMessage?: boolean;
  unreadMessageCount?: number;
};

export type ConversationPreferences = {
  theme: "blue" | "purple" | "green" | "orange" | "pink";
  emoji: string;
  nickname: string | null;
  muted: boolean;
  avatar_path?: string | null;
  avatar_url?: string | null;
};

export type AttachmentKind = "image" | "video" | "document" | "file";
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

export type ChatMessage = {
  id: string;
  conversation_id: string;
  sender_id: string | null;
  client_message_id: string | null;
  body: string;
  created_at: string;
  reply_to_message_id?: string | null;
  forwarded_from_message_id?: string | null;
  recalled_at?: string | null;
  attachments?: ChatAttachment[];
  local_send_state?: "sending" | "failed";
  local_error?: string;
};

export type MessageCursor = Pick<ChatMessage, "created_at" | "id">;
export type RealtimeStatus = "idle" | "connecting" | "connected" | "error";
export type BlockStatus = "none" | "blocked_by_me" | "blocked_by_other";
