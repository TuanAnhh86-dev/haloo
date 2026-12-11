import { getCloudinaryVideoUrls, isCloudinaryVideoUrl } from "@/lib/chat/cloudinary";
import { CHAT_ATTACHMENT_BUCKET, groupFolderAttachments } from "@/lib/chat/chat-utils";
import { downloadFolderArchive } from "@/lib/chat/folder-archive";
import { createClient } from "@/lib/supabase/client";
import type { ChatAttachment } from "@/types/chat";

function safeFileName(fileName: string) {
  return fileName
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/[. ]+$/g, "")
    .slice(0, 120) || "haloo";
}

function triggerDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function saveChatAttachments(attachments: ChatAttachment[]) {
  if (attachments.length === 0) {
    throw new Error("Không có tệp để lưu.");
  }
  const client = createClient();
  if (!client) {
    throw new Error("Chưa kết nối được với dịch vụ lưu trữ.");
  }

  const { folders, files } = groupFolderAttachments(attachments);
  for (const [folderName, folderFiles] of folders) {
    const archive = await downloadFolderArchive(client, folderName, folderFiles);
    triggerDownload(archive, `${safeFileName(folderName)}.zip`);
  }

  for (const [index, attachment] of files.entries()) {
    if (!attachment.storage_path) {
      throw new Error(`Tệp ${attachment.file_name} chưa được tải lên.`);
    }
    if (isCloudinaryVideoUrl(attachment.storage_path)) {
      const { downloadUrl } = getCloudinaryVideoUrls(attachment.storage_path);
      const response = await fetch(downloadUrl);
      if (!response.ok) {
        throw new Error(`Không tải được ${attachment.file_name}.`);
      }
      const blob = await response.blob();
      triggerDownload(blob, safeFileName(attachment.file_name));
    } else {
      const { data, error } = await client.storage
        .from(CHAT_ATTACHMENT_BUCKET)
        .download(attachment.storage_path);
      if (error || !data) {
        throw error ?? new Error(`Không tải được ${attachment.file_name}.`);
      }
      triggerDownload(data, safeFileName(attachment.file_name));
    }
    if (index < files.length - 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 250));
    }
  }
}
