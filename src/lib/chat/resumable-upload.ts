import { getSupabaseConfig } from "@/lib/supabase/config";
import type { SupabaseBrowserClient } from "@/lib/supabase/client";

const RESUMABLE_THRESHOLD_BYTES = 4 * 1024 * 1024;
const TUS_CHUNK_SIZE_BYTES = 6 * 1024 * 1024;
const CHUNK_TIMEOUT_MS = 45_000;
const STANDARD_UPLOAD_TIMEOUT_MS = 120_000;
const MAX_CHUNK_RETRIES = 3;

function encodeBase64Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index]);
  }
  return btoa(binary);
}

function buildTusMetadata(headers: Record<string, string>): string {
  return Object.entries(headers)
    .map(([key, val]) => `${key} ${encodeBase64Utf8(val)}`)
    .join(",");
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timeoutId);
  }
}

async function uploadViaTus({
  accessToken,
  supabaseUrl,
  publishableKey,
  bucket,
  storagePath,
  file,
  contentType,
  onProgress,
}: {
  accessToken: string;
  supabaseUrl: string;
  publishableKey: string;
  bucket: string;
  storagePath: string;
  file: Blob;
  contentType: string;
  onProgress?: (percent: number) => void;
}) {
  const endpoint = `${supabaseUrl.replace(/\/+$/, "")}/storage/v1/upload/resumable`;
  const authHeaders = {
    Authorization: `Bearer ${accessToken}`,
    apikey: publishableKey,
  };

  const createResponse = await fetchWithTimeout(
    endpoint,
    {
      method: "POST",
      headers: {
        ...authHeaders,
        "Tus-Resumable": "1.0.0",
        "Upload-Length": String(file.size),
        "x-upsert": "true",
        "Upload-Metadata": buildTusMetadata({
          bucketName: bucket,
          objectName: storagePath,
          contentType,
          cacheControl: "3600",
        }),
      },
    },
    CHUNK_TIMEOUT_MS,
  );

  if (!createResponse.ok) {
    throw new Error(`TUS create failed (${createResponse.status})`);
  }

  const locationHeader = createResponse.headers.get("Location");
  if (!locationHeader) {
    throw new Error("TUS endpoint did not return an upload Location");
  }

  const uploadUrl = new URL(locationHeader, endpoint).toString();
  let offset = 0;

  while (offset < file.size) {
    const nextEnd = Math.min(offset + TUS_CHUNK_SIZE_BYTES, file.size);
    const chunk = file.slice(offset, nextEnd);
    let uploadedOffset: number | null = null;
    let lastError: unknown = null;

    for (let attempt = 0; attempt < MAX_CHUNK_RETRIES; attempt += 1) {
      try {
        const patchResponse = await fetchWithTimeout(
          uploadUrl,
          {
            method: "PATCH",
            headers: {
              ...authHeaders,
              "Tus-Resumable": "1.0.0",
              "Upload-Offset": String(offset),
              "Content-Type": "application/offset+octet-stream",
            },
            body: chunk,
          },
          CHUNK_TIMEOUT_MS,
        );
        if (!patchResponse.ok) {
          throw new Error(`TUS chunk failed (${patchResponse.status})`);
        }
        const rawOffset = patchResponse.headers.get("Upload-Offset");
        const parsedOffset = rawOffset ? Number(rawOffset) : nextEnd;
        uploadedOffset = Number.isFinite(parsedOffset) && parsedOffset > offset ? parsedOffset : nextEnd;
        break;
      } catch (error) {
        lastError = error;
        if (attempt < MAX_CHUNK_RETRIES - 1) {
          await new Promise((resolve) => window.setTimeout(resolve, 700 * (attempt + 1)));
        }
      }
    }

    if (uploadedOffset === null) {
      throw lastError ?? new Error("Tải tệp theo từng phần thất bại");
    }

    offset = uploadedOffset;
    onProgress?.(Math.min(100, Math.round((offset / file.size) * 100)));
  }
}

async function uploadViaStandardStorage({
  client,
  bucket,
  storagePath,
  file,
  contentType,
  onProgress,
}: {
  client: SupabaseBrowserClient;
  bucket: string;
  storagePath: string;
  file: Blob;
  contentType: string;
  onProgress?: (percent: number) => void;
}) {
  let uploadError: unknown = null;
  let timerId: number | null = null;
  try {
    const uploadPromise = client.storage.from(bucket).upload(storagePath, file, {
      cacheControl: "3600",
      contentType,
      upsert: true,
    });
    const timeoutPromise = new Promise<never>((_, reject) => {
      timerId = window.setTimeout(() => {
        reject(new Error("Quá thời gian tải tệp lên máy chủ. Hãy kiểm tra mạng rồi thử lại."));
      }, STANDARD_UPLOAD_TIMEOUT_MS);
    });
    const result = await Promise.race([uploadPromise, timeoutPromise]);
    uploadError = result.error;
  } catch (error) {
    uploadError = error;
  } finally {
    if (timerId !== null) window.clearTimeout(timerId);
  }

  if (uploadError) {
    const errorMessage =
      typeof uploadError === "object" && uploadError !== null && "message" in uploadError
        ? String((uploadError as { message?: unknown }).message).toLowerCase()
        : "";
    const isDuplicate =
      errorMessage.includes("already exists") || errorMessage.includes("duplicate");
    if (!isDuplicate) throw uploadError;

    const existingObject = await client.storage.from(bucket).info(storagePath);
    if (existingObject.error || !existingObject.data) throw uploadError;
  }

  onProgress?.(100);
}

/** Uploads an attachment using chunked TUS resumable transfers for larger files with a standard fallback. */
export async function uploadChatAttachmentWithProgress({
  client,
  bucket,
  storagePath,
  file,
  contentType,
  onProgress,
}: {
  client: SupabaseBrowserClient;
  bucket: string;
  storagePath: string;
  file: Blob;
  contentType: string;
  onProgress?: (percent: number) => void;
}) {
  onProgress?.(0);

  if (file.size >= RESUMABLE_THRESHOLD_BYTES) {
    const config = getSupabaseConfig();
    const { data: sessionData } = await client.auth.getSession();
    const accessToken = sessionData.session?.access_token;

    if (config && accessToken) {
      try {
        await uploadViaTus({
          accessToken,
          supabaseUrl: config.url,
          publishableKey: config.publishableKey,
          bucket,
          storagePath,
          file,
          contentType,
          onProgress,
        });
        return;
      } catch {
        // Fall back to standard single-request upload when TUS endpoint rejects or is unavailable.
      }
    }
  }

  await uploadViaStandardStorage({
    client,
    bucket,
    storagePath,
    file,
    contentType,
    onProgress,
  });
}
