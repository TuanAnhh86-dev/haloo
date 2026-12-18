import type {
  AttachmentKind,
  ChatAttachment,
  ChatMessage,
  Conversation,
} from "@/types/chat";
import { getAppSettingsSnapshot } from "@/lib/chat/app-settings";

export const MESSAGE_PAGE_SIZE = 50;
export const CHAT_ATTACHMENT_BUCKET = "haloo-chat-attachments";
export const MAX_ATTACHMENT_FILE_SIZE = 50 * 1024 * 1024;
export const MAX_VIDEO_SOURCE_FILE_SIZE = 200 * 1024 * 1024;
export const MAX_ATTACHMENT_TOTAL_SIZE = 100 * 1024 * 1024;
export const MAX_ATTACHMENT_COUNT = 50;
export const ATTACHMENT_MIME_TYPES = new Set([
  "image/jpeg", "image/png", "image/gif", "image/webp", "image/avif", "image/heic",
  "video/mp4", "video/webm", "video/quicktime",
  "video/x-msvideo", "video/x-matroska", "video/x-ms-wmv", "video/3gpp",
  "video/hevc", "video/h264", "video/x-m4v", "video/mpeg", "video/ogg", "video/mp2t",
  "audio/mpeg", "audio/mp4", "audio/wav", "audio/ogg", "audio/webm",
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

export function formatMessageTime(value: string, language?: "vi" | "en") {
  const effectiveLang = language ?? getAppSettingsSnapshot().language;
  const locale = effectiveLang === "en" ? "en-US" : "vi-VN";
  return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(new Date(value));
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
  const todayStart = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const messageStart = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const daysAgo = Math.max(1, Math.round((todayStart - messageStart) / (24 * 60 * 60 * 1000)));
  return getAppSettingsSnapshot().language === "en"
    ? `${daysAgo} ${daysAgo === 1 ? "day" : "days"} ago`
    : `${daysAgo} ngày trước`;
}

export function shouldKeepConversationPreview(conversation: Conversation, message: ChatMessage) {
  if (!conversation.lastMessageAt) return false;
  const existingTimestamp = Date.parse(conversation.lastMessageAt);
  const incomingTimestamp = Date.parse(message.created_at);
  const preview = getMessagePreview(message);
  return (
    existingTimestamp > incomingTimestamp ||
    (existingTimestamp === incomingTimestamp &&
      (conversation.lastMessage === preview || conversation.lastMessage === message.body))
  );
}

export function getMessagePreview(message: ChatMessage) {
  if (message.recalled_at) return "Tin nhắn đã thu hồi";
  if (message.is_view_once) {
    return message.view_once_consumed
      ? "Tin nhắn đọc 1 lần đã hết hạn"
      : "Tin nhắn đọc 1 lần";
  }
  if (message.is_spoiler && !message.spoiler_revealed) return "Tin nhắn che mờ";
  return message.body.trim() || "Tệp đính kèm";
}

export const GROUP_DISSOLVED_MESSAGE_BODY = "🚫 Nhóm đã bị giải tán";

export function isGroupDissolvedMessage(
  message: Pick<ChatMessage, "body" | "recalled_at">,
) {
  return !message.recalled_at && message.body === GROUP_DISSOLVED_MESSAGE_BODY;
}

function formatMessageDate(value: string, language?: "vi" | "en") {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const isEnglish = (language ?? getAppSettingsSnapshot().language) === "en";
  const locale = isEnglish ? "en-US" : "vi-VN";
  const parts = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: isEnglish ? "short" : "long",
    year: "numeric",
  }).formatToParts(date);
  const day = parts.find((part) => part.type === "day")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const year = parts.find((part) => part.type === "year")?.value;
  if (!day || !month || !year) return "";
  if (isEnglish) return `${month} ${day}, ${year}`;
  const capitalizedMonth = `${month.slice(0, 1).toLocaleUpperCase("vi-VN")}${month.slice(1)}`;
  return `${day} ${capitalizedMonth}, ${year}`;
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
    const mergedIsViewOnce = Boolean(message.is_view_once ?? existing?.is_view_once);
    const mergedSpoilerRevealed = Boolean(existing?.spoiler_revealed || message.spoiler_revealed);
    const mergedViewOnceConsumed = Boolean(existing?.view_once_consumed || message.view_once_consumed);
    byIdentity.set(key, {
      ...existing,
      ...message,
      spoiler_revealed: mergedSpoilerRevealed,
      view_once_consumed: mergedViewOnceConsumed,
      view_once_media_kind: message.view_once_media_kind ?? existing?.view_once_media_kind,
      body: mergedIsViewOnce ? "" : message.body,
      attachments: mergedIsViewOnce ? [] : (message.attachments ?? existing?.attachments),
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
        message.reply_to_message_id === next.reply_to_message_id &&
        message.forwarded_from_message_id === next.forwarded_from_message_id &&
        message.recalled_at === next.recalled_at &&
        Boolean(message.is_spoiler) === Boolean(next.is_spoiler) &&
        Boolean(message.is_silent) === Boolean(next.is_silent) &&
        Boolean(message.is_view_once) === Boolean(next.is_view_once) &&
        Boolean(message.spoiler_revealed) === Boolean(next.spoiler_revealed) &&
        Boolean(message.view_once_consumed) === Boolean(next.view_once_consumed) &&
        message.view_once_media_kind === next.view_once_media_kind &&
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
  const suppliedType = file.type.split(";")[0].trim().toLowerCase();
  const normalizedSuppliedType =
    suppliedType === "image/jpg" ? "image/jpeg" :
    suppliedType === "audio/mp3" ? "audio/mpeg" :
    suppliedType === "audio/x-wav" ? "audio/wav" :
    suppliedType === "video/x-m4v" ? "video/mp4" :
    suppliedType === "video/x-quicktime" ? "video/quicktime" :
    suppliedType === "video/3gpp2" ? "video/3gpp" :
    suppliedType === "application/x-zip-compressed" ? "application/zip" :
    suppliedType;

  const extension = file.name.split(".").pop()?.toLowerCase();
  if (normalizedSuppliedType === "application/octet-stream") {
    const audioMimeByExtension: Record<string, string> = {
      m4a: "audio/mp4",
      mp3: "audio/mpeg",
      mpga: "audio/mpeg",
      oga: "audio/ogg",
      ogg: "audio/ogg",
      opus: "audio/ogg",
      wav: "audio/wav",
      weba: "audio/webm",
      webm: "audio/webm",
    };
    if (extension && audioMimeByExtension[extension]) return audioMimeByExtension[extension];
  }

  if (normalizedSuppliedType && ATTACHMENT_MIME_TYPES.has(normalizedSuppliedType)) {
    return normalizedSuppliedType;
  }

  const mimeByExtension: Record<string, string> = {
    avif: "image/avif", avi: "video/x-msvideo", csv: "text/csv",
    doc: "application/msword",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    gif: "image/gif", heic: "image/heic", m4a: "audio/mp4", mkv: "video/x-matroska",
    mp3: "audio/mpeg", mpeg: "video/mpeg", mpg: "video/mpeg", mts: "video/mp2t",
    odp: "application/vnd.oasis.opendocument.presentation",
    ods: "application/vnd.oasis.opendocument.spreadsheet",
    odt: "application/vnd.oasis.opendocument.text", ogg: "audio/ogg",
    jpeg: "image/jpeg", jpg: "image/jpeg", pdf: "application/pdf", png: "image/png",
    ppt: "application/vnd.ms-powerpoint",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    rar: "application/vnd.rar", rtf: "application/rtf", ts: "video/mp2t", txt: "text/plain",
    webm: "video/webm", webp: "image/webp", mov: "video/quicktime", mp4: "video/mp4", m4v: "video/mp4", "3gp": "video/3gpp",
    hevc: "video/hevc", h264: "video/h264",
    xls: "application/vnd.ms-excel",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    wav: "audio/wav", wmv: "video/x-ms-wmv", "7z": "application/x-7z-compressed",
    zip: "application/zip",
  };

  if (extension && mimeByExtension[extension]) {
    return mimeByExtension[extension];
  }

  if (file.name.toLowerCase().startsWith("tin-nhan-thoai-")) {
    return "audio/webm";
  }

  // Chấp nhận mọi định dạng tệp khác (mã nguồn .php, .js, .py, tệp nhị phân...) dưới dạng dữ liệu chung
  return "application/octet-stream";
}

export function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatMediaDuration(seconds: number) {
  const safeSeconds = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const remainder = String(safeSeconds % 60).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${remainder}`
    : `${minutes}:${remainder}`;
}

const MAX_REASONABLE_AUDIO_DURATION_SECONDS = 36000;
const MIN_REASONABLE_AUDIO_BYTES_PER_SECOND = 350;

export function resolveSafeAudioDuration(
  reportedDuration: number,
  storedDuration?: number | null,
  fileSizeBytes?: number | null,
): number {
  const normalizedStored =
    typeof storedDuration === "number" &&
    Number.isFinite(storedDuration) &&
    storedDuration > 0 &&
    storedDuration <= MAX_REASONABLE_AUDIO_DURATION_SECONDS
      ? storedDuration
      : 0;

  let normalizedReported =
    Number.isFinite(reportedDuration) &&
    reportedDuration > 0 &&
    reportedDuration <= MAX_REASONABLE_AUDIO_DURATION_SECONDS
      ? reportedDuration
      : 0;

  if (
    normalizedReported > 20 &&
    typeof fileSizeBytes === "number" &&
    Number.isFinite(fileSizeBytes) &&
    fileSizeBytes > 0 &&
    fileSizeBytes / normalizedReported < MIN_REASONABLE_AUDIO_BYTES_PER_SECOND
  ) {
    // Reject corrupt WebM container durations (e.g. 30:20 on a few-KB voice note)
    normalizedReported = 0;
  }

  if (normalizedStored > 0) {
    if (normalizedReported <= 0) {
      return normalizedStored;
    }
    const tolerance = Math.max(1.5, normalizedStored * 0.2);
    return Math.abs(normalizedReported - normalizedStored) <= tolerance
      ? normalizedReported
      : normalizedStored;
  }

  return normalizedReported;
}

type AttachmentBadgeTone =
  | "pdf"
  | "word"
  | "spreadsheet"
  | "presentation"
  | "archive"
  | "image"
  | "video"
  | "audio"
  | "code"
  | "text"
  | "generic";

const attachmentBadgeTonesByExtension: Record<string, AttachmentBadgeTone> = {
  pdf: "pdf",
  doc: "word",
  docx: "word",
  odt: "word",
  xls: "spreadsheet",
  xlsx: "spreadsheet",
  ods: "spreadsheet",
  csv: "spreadsheet",
  ppt: "presentation",
  pptx: "presentation",
  odp: "presentation",
  zip: "archive",
  rar: "archive",
  "7z": "archive",
  tar: "archive",
  gz: "archive",
  jpg: "image",
  jpeg: "image",
  png: "image",
  gif: "image",
  webp: "image",
  avif: "image",
  heic: "image",
  mp4: "video",
  m4v: "video",
  "3gp": "video",
  webm: "video",
  mov: "video",
  mkv: "video",
  avi: "video",
  wmv: "video",
  mp3: "audio",
  wav: "audio",
  ogg: "audio",
  m4a: "audio",
  js: "code",
  jsx: "code",
  ts: "code",
  tsx: "code",
  py: "code",
  java: "code",
  c: "code",
  cpp: "code",
  h: "code",
  css: "code",
  html: "code",
  xml: "code",
  json: "code",
  sql: "code",
  sh: "code",
  bat: "code",
  txt: "text",
  md: "text",
  rtf: "text",
};

const attachmentBadgeTonesByMimePrefix: Array<[string, AttachmentBadgeTone]> = [
  ["image/", "image"],
  ["video/", "video"],
  ["audio/", "audio"],
];

export function getAttachmentBadgeAppearance(fileName: string, mimeType: string) {
  const extension = fileName.split(".").pop()?.toLowerCase() ?? "";
  const tone =
    attachmentBadgeTonesByExtension[extension] ??
    attachmentBadgeTonesByMimePrefix.find(([prefix]) => mimeType.startsWith(prefix))?.[1] ??
    (mimeType === "application/pdf"
      ? "pdf"
      : mimeType.includes("wordprocessingml") || mimeType === "application/msword"
        ? "word"
        : mimeType.includes("spreadsheet") || mimeType === "application/vnd.ms-excel"
          ? "spreadsheet"
          : mimeType.includes("presentation") || mimeType === "application/vnd.ms-powerpoint"
            ? "presentation"
            : mimeType.includes("zip") || mimeType.includes("rar") || mimeType.includes("7z")
              ? "archive"
              : mimeType.startsWith("text/")
                ? "text"
                : "generic");

  return {
    label: extension ? extension.slice(0, 4).toUpperCase() : "FILE",
    tone,
  };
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

export function getMessageTimelineMarker(
  messages: ChatMessage[],
  index: number,
  language?: "vi" | "en",
): string | null {
  if (!messages[index]) return null;
  const effectiveLang = language ?? getAppSettingsSnapshot().language;
  const isEnglish = effectiveLang === "en";
  const message = messages[index];
  const timestamp = Date.parse(message.created_at);
  if (!Number.isFinite(timestamp)) return null;
  const formatDateAndTime = () =>
    isEnglish
      ? `${formatMessageDate(message.created_at, effectiveLang)}, ${formatMessageTime(message.created_at, effectiveLang)}`
      : `${formatMessageTime(message.created_at, effectiveLang)} ${formatMessageDate(message.created_at, effectiveLang)}`;

  if (index === 0) return formatDateAndTime();

  const previousMessage = messages[index - 1];
  if (!previousMessage) return null;
  const previousTimestamp = Date.parse(previousMessage.created_at);
  if (!Number.isFinite(previousTimestamp) || timestamp <= previousTimestamp) return null;

  const crossesDate = getLocalDateKey(previousMessage.created_at) !== getLocalDateKey(message.created_at);
  if (crossesDate) return formatDateAndTime();
  if (timestamp - previousTimestamp > 30 * 60 * 1000) return formatMessageTime(message.created_at, effectiveLang);
  return null;
}

export function scrollElementToLatest(element: HTMLDivElement | null) {
  if (!element) return;
  element.scrollIntoView({ behavior: "auto", block: "end" });
}

export type DroppedAttachmentItem = {
  file: File;
  folderName: string | null;
  relativePath: string | null;
};

export async function extractFilesFromDataTransfer(
  dataTransfer: DataTransfer,
): Promise<DroppedAttachmentItem[]> {
  const results: DroppedAttachmentItem[] = [];
  const items = Array.from(dataTransfer.items ?? []);

  async function traverseEntry(
    entry: FileSystemEntry,
    currentFolder: string | null,
    pathPrefix: string,
  ): Promise<void> {
    if (entry.isFile) {
      const fileEntry = entry as FileSystemFileEntry;
      await new Promise<void>((resolve) => {
        fileEntry.file(
          (file) => {
            results.push({
              file,
              folderName: currentFolder,
              relativePath: pathPrefix ? `${pathPrefix}/${file.name}` : (currentFolder ? file.name : null),
            });
            resolve();
          },
          () => resolve(),
        );
      });
    } else if (entry.isDirectory) {
      const dirEntry = entry as FileSystemDirectoryEntry;
      const folder = currentFolder ?? dirEntry.name;
      const nextPrefix = currentFolder
        ? (pathPrefix ? `${pathPrefix}/${dirEntry.name}` : dirEntry.name)
        : "";
      const reader = dirEntry.createReader();
      const readAllEntries = async (): Promise<FileSystemEntry[]> => {
        const batch: FileSystemEntry[] = [];
        let done = false;
        while (!done) {
          const entries = await new Promise<FileSystemEntry[]>((resolve) => {
            reader.readEntries((ents) => resolve(ents), () => resolve([]));
          });
          if (entries.length === 0) {
            done = true;
          } else {
            batch.push(...entries);
          }
        }
        return batch;
      };
      const entries = await readAllEntries();
      for (const child of entries) {
        await traverseEntry(child, folder, nextPrefix);
      }
    }
  }

  const entries: FileSystemEntry[] = [];
  for (const item of items) {
    if (typeof item.webkitGetAsEntry === "function") {
      const entry = item.webkitGetAsEntry();
      if (entry) entries.push(entry);
    }
  }

  if (entries.length > 0) {
    for (const entry of entries) {
      await traverseEntry(entry, null, "");
    }
  } else if (dataTransfer.files?.length) {
    for (const file of Array.from(dataTransfer.files)) {
      results.push({
        file,
        folderName: null,
        relativePath: null,
      });
    }
  }

  return results;
}
