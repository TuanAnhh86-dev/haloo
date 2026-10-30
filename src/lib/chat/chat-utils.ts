import type {
  AttachmentKind,
  ChatAttachment,
  ChatMessage,
  Conversation,
} from "@/types/chat";

export const MESSAGE_PAGE_SIZE = 50;
export const CHAT_ATTACHMENT_BUCKET = "haloo-chat-attachments";
export const MAX_ATTACHMENT_FILE_SIZE = 25 * 1024 * 1024;
export const MAX_ATTACHMENT_TOTAL_SIZE = 50 * 1024 * 1024;
export const MAX_ATTACHMENT_COUNT = 10;
export const ATTACHMENT_MIME_TYPES = new Set([
  "image/jpeg", "image/png", "image/gif", "image/webp", "image/avif", "image/heic",
  "video/mp4", "video/webm", "video/quicktime",
  "video/x-msvideo", "video/x-matroska", "video/x-ms-wmv",
  "audio/mpeg", "audio/mp4", "audio/wav", "audio/ogg",
  "application/pdf", "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/rtf", "text/rtf",
  "application/vnd.oasis.opendocument.text",
  "application/vnd.oasis.opendocument.spreadsheet",
  "application/vnd.oasis.opendocument.presentation",
  "application/x-7z-compressed", "application/x-rar-compressed", "application/vnd.rar",
  "text/plain", "text/csv", "application/zip", "application/octet-stream",
]);

export const COMPOSER_EMOJIS = [
  "😀", "😃", "😄", "😁", "😊", "😍", "🥰", "😘", "😂", "🤣", "😉", "😎",
  "😭", "🥹", "😅", "🤔", "👍", "👎", "👏", "🙏", "❤️", "🎉", "🔥", "✨",
];

const messageTimeFormatter = new Intl.DateTimeFormat("vi-VN", {
  hour: "2-digit",
  minute: "2-digit",
});

export function readMonotonicTime() {
  return performance.now();
}

export function readWallClockTime() {
  return Date.now();
}

export function describeSupabaseError(error: unknown) {
  if (error && typeof error === "object") {
    const value = error as Record<string, unknown>;
    const fields = ["code", "message", "details", "hint"] as const;
    const description = fields
      .filter((field) => typeof value[field] === "string" && value[field] !== "")
      .map((field) => `${field}=${value[field]}`)
      .join(" | ");
    if (description) return description;
  }
  return error instanceof Error ? error.message : String(error);
}

export function sortMessages(messages: ChatMessage[]) {
  return [...messages].sort(
    (first, second) =>
      first.created_at.localeCompare(second.created_at) || first.id.localeCompare(second.id),
  );
}

export function formatMessageTime(value: string) {
  return messageTimeFormatter.format(new Date(value));
}

export function getLocalDateKey(value: string | Date) {
  const date = typeof value === "string" ? new Date(value) : value;
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

export function formatConversationTime(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const today = new Date();
  if (getLocalDateKey(date) === getLocalDateKey(today)) return formatMessageTime(value);
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  if (getLocalDateKey(date) === getLocalDateKey(yesterday)) return "Hôm qua";
  if (today.getTime() - date.getTime() < 6 * 24 * 60 * 60 * 1000) {
    return date.toLocaleDateString("vi-VN", { weekday: "short" });
  }
  return date.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" });
}

export function shouldKeepConversationPreview(conversation: Conversation, message: ChatMessage) {
  if (!conversation.lastMessageAt) return false;
  const existingTimestamp = Date.parse(conversation.lastMessageAt);
  const incomingTimestamp = Date.parse(message.created_at);
  return (
    existingTimestamp > incomingTimestamp ||
    (existingTimestamp === incomingTimestamp && conversation.lastMessage === message.body)
  );
}

export function getMessagePreview(message: ChatMessage) {
  return message.body.trim() || "Tệp đính kèm";
}

export function formatMessageDate(value: string) {
  const date = new Date(value);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (getLocalDateKey(date) === getLocalDateKey(today)) return "Hôm nay";
  if (getLocalDateKey(date) === getLocalDateKey(yesterday)) return "Hôm qua";
  return date.toLocaleDateString("vi-VN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export function mergeConversationMessages(
  current: ChatMessage[],
  incoming: ChatMessage[],
  conversationId: string,
) {
  const byIdentity = new Map<string, ChatMessage>();
  for (const message of current) {
    if (message.conversation_id !== conversationId) continue;
    byIdentity.set(
      message.client_message_id ? `client:${message.client_message_id}` : `server:${message.id}`,
      message,
    );
  }
  for (const message of incoming) {
    if (message.conversation_id !== conversationId) continue;
    const key = message.client_message_id
      ? `client:${message.client_message_id}`
      : `server:${message.id}`;
    const existing = byIdentity.get(key);
    byIdentity.set(key, {
      ...existing,
      ...message,
      attachments: message.attachments ?? existing?.attachments,
      // Confirmed database/realtime rows omit client-only send state. Explicitly
      // overwrite it so merging a server row cannot leave an optimistic message
      // stuck in "sending" after the INSERT has succeeded.
      local_send_state: message.local_send_state,
      local_error: message.local_error,
    });
  }

  const merged = sortMessages([...byIdentity.values()]);
  const isUnchanged =
    current.length === merged.length &&
    current.every((message, index) => {
      const next = merged[index];
      return (
        message.id === next.id &&
        message.conversation_id === next.conversation_id &&
        message.sender_id === next.sender_id &&
        message.client_message_id === next.client_message_id &&
        message.body === next.body &&
        message.created_at === next.created_at &&
        message.attachments === next.attachments &&
        message.local_send_state === next.local_send_state &&
        message.local_error === next.local_error
      );
    });
  return isUnchanged ? current : merged;
}

export function mergeIds(current: Set<string>, incoming: string[]) {
  const additions = incoming.filter((id) => !current.has(id));
  return additions.length === 0 ? current : new Set([...current, ...additions]);
}

export function getAttachmentKind(mimeType: string): AttachmentKind {
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType.startsWith("video/")) return "video";
  if (
    mimeType === "application/pdf" ||
    mimeType.includes("msword") ||
    mimeType.includes("wordprocessingml") ||
    mimeType.includes("spreadsheetml") ||
    mimeType.includes("presentationml") ||
    mimeType.includes("opendocument") ||
    mimeType.includes("ms-excel") ||
    mimeType.includes("ms-powerpoint") ||
    mimeType.includes("rtf")
  ) {
    return "document";
  }
  return "file";
}

export function resolveAttachmentMimeType(file: File) {
  const suppliedType = file.type.trim().toLowerCase();
  if (suppliedType && ATTACHMENT_MIME_TYPES.has(suppliedType)) return suppliedType;
  if (suppliedType && suppliedType !== "application/octet-stream") return null;
  const extension = file.name.split(".").pop()?.toLowerCase();
  const mimeByExtension: Record<string, string> = {
    avif: "image/avif", avi: "video/x-msvideo", csv: "text/csv",
    doc: "application/msword",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    gif: "image/gif", heic: "image/heic", m4a: "audio/mp4", mkv: "video/x-matroska",
    mp3: "audio/mpeg", odp: "application/vnd.oasis.opendocument.presentation",
    ods: "application/vnd.oasis.opendocument.spreadsheet",
    odt: "application/vnd.oasis.opendocument.text", ogg: "audio/ogg",
    jpeg: "image/jpeg", jpg: "image/jpeg", pdf: "application/pdf", png: "image/png",
    ppt: "application/vnd.ms-powerpoint",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    rar: "application/vnd.rar", rtf: "application/rtf", txt: "text/plain",
    webm: "video/webm", webp: "image/webp", mov: "video/quicktime", mp4: "video/mp4",
    xls: "application/vnd.ms-excel",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    wav: "audio/wav", wmv: "video/x-ms-wmv", "7z": "application/x-7z-compressed",
    zip: "application/zip",
  };
  return extension && mimeByExtension[extension]
    ? mimeByExtension[extension]
    : "application/octet-stream";
}

export function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function groupFolderAttachments(attachments: ChatAttachment[]) {
  const folders = new Map<string, ChatAttachment[]>();
  const files: ChatAttachment[] = [];
  for (const attachment of attachments) {
    if (!attachment.folder_name) {
      files.push(attachment);
      continue;
    }
    const folderFiles = folders.get(attachment.folder_name) ?? [];
    folderFiles.push(attachment);
    folders.set(attachment.folder_name, folderFiles);
  }
  return { folders: [...folders.entries()], files };
}

export function areMessagesInSameGroup(first: ChatMessage, second: ChatMessage) {
  return (
    first.sender_id === second.sender_id &&
    getLocalDateKey(first.created_at) === getLocalDateKey(second.created_at) &&
    Date.parse(second.created_at) - Date.parse(first.created_at) < 60 * 60 * 1000
  );
}

export function shouldShowMessageTime(messages: ChatMessage[], index: number) {
  const nextMessage = messages[index + 1];
  return !nextMessage || !areMessagesInSameGroup(messages[index], nextMessage);
}

export function scrollElementToLatest(element: HTMLDivElement | null) {
  if (!element) return;
  const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ? "auto"
    : "smooth";
  element.scrollIntoView({ behavior, block: "end" });
}
