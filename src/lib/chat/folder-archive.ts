import { getCloudinaryVideoUrls, isCloudinaryVideoUrl } from "@/lib/chat/cloudinary";
import {
  CHAT_ATTACHMENT_BUCKET,
  MAX_ATTACHMENT_COUNT,
  MAX_ATTACHMENT_TOTAL_SIZE,
} from "@/lib/chat/chat-utils";
import type { SupabaseBrowserClient } from "@/lib/supabase/client";
import type { ChatAttachment } from "@/types/chat";

const encoder = new TextEncoder();

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function write16(view: DataView, offset: number, value: number) {
  view.setUint16(offset, value, true);
}

function write32(view: DataView, offset: number, value: number) {
  view.setUint32(offset, value, true);
}

function makeZip(files: Array<{ path: string; bytes: Uint8Array }>) {
  const localChunks: Uint8Array[] = [];
  const centralChunks: Uint8Array[] = [];
  let localOffset = 0;

  for (const file of files) {
    const name = encoder.encode(file.path);
    const checksum = crc32(file.bytes);
    const localHeader = new Uint8Array(30);
    const localView = new DataView(localHeader.buffer);
    write32(localView, 0, 0x04034b50);
    write16(localView, 4, 20);
    write16(localView, 6, 0x0800);
    write16(localView, 8, 0);
    write32(localView, 14, checksum);
    write32(localView, 18, file.bytes.byteLength);
    write32(localView, 22, file.bytes.byteLength);
    write16(localView, 26, name.byteLength);
    localChunks.push(localHeader, name, file.bytes);

    const centralHeader = new Uint8Array(46);
    const centralView = new DataView(centralHeader.buffer);
    write32(centralView, 0, 0x02014b50);
    write16(centralView, 4, 20);
    write16(centralView, 6, 20);
    write16(centralView, 8, 0x0800);
    write16(centralView, 10, 0);
    write32(centralView, 16, checksum);
    write32(centralView, 20, file.bytes.byteLength);
    write32(centralView, 24, file.bytes.byteLength);
    write16(centralView, 28, name.byteLength);
    write32(centralView, 42, localOffset);
    centralChunks.push(centralHeader, name);
    localOffset += localHeader.byteLength + name.byteLength + file.bytes.byteLength;
  }

  const centralSize = centralChunks.reduce((total, chunk) => total + chunk.byteLength, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  write32(endView, 0, 0x06054b50);
  write16(endView, 8, files.length);
  write16(endView, 10, files.length);
  write32(endView, 12, centralSize);
  write32(endView, 16, localOffset);

  const chunks = [...localChunks, ...centralChunks, end].map((chunk) => {
    const copy = new Uint8Array(chunk.byteLength);
    copy.set(chunk);
    return copy.buffer;
  });
  return new Blob(chunks, { type: "application/zip" });
}

export async function downloadFolderArchive(
  supabase: SupabaseBrowserClient,
  folderName: string,
  attachments: ChatAttachment[],
) {
  if (attachments.length === 0 || attachments.length > MAX_ATTACHMENT_COUNT) {
    throw new Error("The folder contains an invalid number of files.");
  }
  if (attachments.reduce((total, file) => total + file.file_size, 0) > MAX_ATTACHMENT_TOTAL_SIZE) {
    throw new Error("The folder archive exceeds the supported size.");
  }
  if (folderName === "." || folderName === ".." || /[\\/]/.test(folderName)) {
    throw new Error("The saved folder name is invalid.");
  }
  const files: Array<{ path: string; bytes: Uint8Array }> = [];
  for (const attachment of attachments) {
    if (!attachment.relative_path || !attachment.storage_path) {
      throw new Error("A folder file is missing its saved relative path.");
    }
    let fileBytes: Uint8Array;
    if (isCloudinaryVideoUrl(attachment.storage_path)) {
      const response = await fetch(getCloudinaryVideoUrls(attachment.storage_path).downloadUrl);
      if (!response.ok) throw new Error(`Could not download ${attachment.file_name}.`);
      fileBytes = new Uint8Array(await response.arrayBuffer());
    } else {
      const { data, error } = await supabase
        .storage
        .from(CHAT_ATTACHMENT_BUCKET)
        .download(attachment.storage_path);
      if (error || !data) throw error ?? new Error(`Could not download ${attachment.file_name}.`);
      fileBytes = new Uint8Array(await data.arrayBuffer());
    }
    const safePath = attachment.relative_path.replaceAll("\\", "/");
    if (safePath.startsWith("/") || safePath.split("/").some((part) => part === ".." || part === ".")) {
      throw new Error("The saved folder path is invalid.");
    }
    files.push({ path: `${folderName}/${safePath}`, bytes: fileBytes });
  }

  return makeZip(files);
}
