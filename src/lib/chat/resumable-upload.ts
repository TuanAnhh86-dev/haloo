import { getSupabaseConfig } from "@/lib/supabase/config";
import type { SupabaseBrowserClient } from "@/lib/supabase/client";

const RESUMABLE_THRESHOLD_BYTES = 6 * 1024 * 1024;
const TUS_CHUNK_SIZE_BYTES = 6 * 1024 * 1024;
const INACTIVITY_TIMEOUT_MS = 35_000;
const CONTROL_REQUEST_TIMEOUT_MS = 20_000;
const MAX_SINGLE_REQUEST_TIMEOUT_MS = 600_000;
const MAX_CHUNK_RETRIES = 3;

class StorageUploadError extends Error {
  status: number | null;
  fallbackToStandard: boolean;

  constructor(
    message: string,
    options?: { status?: number | null; fallbackToStandard?: boolean },
  ) {
    super(message);
    this.name = "StorageUploadError";
    this.status = options?.status ?? null;
    this.fallbackToStandard = options?.fallbackToStandard ?? false;
  }
}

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

function encodeStoragePath(path: string): string {
  return path
    .replace(/^\/+/, "")
    .split("/")
    .map(encodeURIComponent)
    .join("/");
}

function createAbortError() {
  return typeof DOMException !== "undefined"
    ? new DOMException("Tải tệp đã bị hủy.", "AbortError")
    : new Error("Tải tệp đã bị hủy.");
}

function formatHttpUploadError(status: number, bodyText?: string | null): string {
  let serverMessage = "";
  if (bodyText) {
    try {
      const parsed = JSON.parse(bodyText) as { message?: unknown; error?: unknown };
      if (typeof parsed.message === "string" && parsed.message.trim()) {
        serverMessage = parsed.message.trim();
      } else if (typeof parsed.error === "string" && parsed.error.trim()) {
        serverMessage = parsed.error.trim();
      }
    } catch {
      serverMessage = bodyText.trim().slice(0, 180);
    }
  }

  if (status === 413 || /exceeded.*maximum allowed size/i.test(serverMessage)) {
    return "Tệp vượt quá giới hạn dung lượng 50 MB trên máy chủ.";
  }
  if (status === 401) {
    return "Phiên đăng nhập đã hết hạn. Hãy tải lại trang rồi thử lại.";
  }
  if (status === 403) {
    return "Không có quyền tải tệp lên cuộc trò chuyện này.";
  }
  return serverMessage
    ? `Lỗi máy chủ lưu trữ (${status}): ${serverMessage}`
    : `Tải tệp lên thất bại (mã ${status}).`;
}

function isFatalStorageStatus(status: number): boolean {
  return status === 400 || status === 401 || status === 403 || status === 413 || status === 415 || status === 422;
}

async function resolveFreshAccessToken(
  client: SupabaseBrowserClient,
  forceRefresh = false,
): Promise<string | null> {
  const { data: sessionData } = await client.auth.getSession();
  const session = sessionData.session;
  const nowSeconds = Math.floor(Date.now() / 1000);
  const needsRefresh =
    forceRefresh ||
    !session?.access_token ||
    (typeof session.expires_at === "number" && session.expires_at <= nowSeconds + 60);

  if (needsRefresh) {
    const { data: refreshed } = await client.auth.refreshSession().catch(() => ({
      data: { session: null },
    }));
    if (refreshed.session?.access_token) {
      return refreshed.session.access_token;
    }
  }

  return session?.access_token ?? null;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Response> {
  if (signal?.aborted) {
    throw createAbortError();
  }

  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  signal?.addEventListener("abort", onParentAbort, { once: true });
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (signal?.aborted) {
      throw createAbortError();
    }
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error("Quá thời gian phản hồi từ máy chủ lưu trữ.");
    }
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
    signal?.removeEventListener("abort", onParentAbort);
  }
}

function sendXhrUpload({
  method,
  url,
  headers,
  body,
  signal,
  onBytesProgress,
}: {
  method: "POST" | "PATCH";
  url: string;
  headers: Record<string, string>;
  body: XMLHttpRequestBodyInit;
  signal?: AbortSignal;
  onBytesProgress?: (loaded: number, total: number) => void;
}): Promise<{ status: number; responseHeaders: Map<string, string>; responseText: string }> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }

    const xhr = new XMLHttpRequest();
    let settled = false;
    let lastLoaded = -1;
    let inactivityTimerId: number | null = null;
    let maxTimerId: number | null = null;

    const cleanup = () => {
      if (inactivityTimerId !== null) window.clearTimeout(inactivityTimerId);
      if (maxTimerId !== null) window.clearTimeout(maxTimerId);
      signal?.removeEventListener("abort", handleParentAbort);
    };

    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        xhr.abort();
      } catch {
        // Ignore abort cleanup error
      }
      reject(error);
    };

    const resetInactivityTimer = () => {
      if (inactivityTimerId !== null) window.clearTimeout(inactivityTimerId);
      inactivityTimerId = window.setTimeout(() => {
        fail(new Error("Kết nối tải tệp bị gián đoạn quá lâu. Hãy kiểm tra mạng rồi thử lại."));
      }, INACTIVITY_TIMEOUT_MS);
    };

    const handleParentAbort = () => {
      fail(createAbortError());
    };

    signal?.addEventListener("abort", handleParentAbort, { once: true });
    maxTimerId = window.setTimeout(() => {
      fail(new Error("Quá thời gian tải tệp lên máy chủ. Hãy kiểm tra mạng rồi thử lại."));
    }, MAX_SINGLE_REQUEST_TIMEOUT_MS);

    xhr.open(method, url, true);
    for (const [key, value] of Object.entries(headers)) {
      xhr.setRequestHeader(key, value);
    }

    xhr.upload.onprogress = (event) => {
      if (event.loaded > lastLoaded) {
        lastLoaded = event.loaded;
        resetInactivityTimer();
      }
      if (event.lengthComputable && event.total > 0) {
        onBytesProgress?.(event.loaded, event.total);
      }
    };

    xhr.onload = () => {
      if (settled) return;
      settled = true;
      cleanup();
      const responseHeaders = new Map<string, string>();
      const rawHeaders = xhr.getAllResponseHeaders();
      for (const line of rawHeaders.split(/\r?\n/)) {
        const separator = line.indexOf(":");
        if (separator <= 0) continue;
        const name = line.slice(0, separator).trim().toLowerCase();
        const value = line.slice(separator + 1).trim();
        responseHeaders.set(name, value);
      }
      resolve({
        status: xhr.status,
        responseHeaders,
        responseText: xhr.responseText ?? "",
      });
    };

    xhr.onerror = () => {
      fail(new Error("Lỗi kết nối mạng khi tải tệp lên máy chủ."));
    };

    xhr.onabort = () => {
      fail(signal?.aborted ? createAbortError() : new Error("Yêu cầu tải tệp đã bị hủy."));
    };

    resetInactivityTimer();
    xhr.send(body);
  });
}

async function queryTusOffset(
  uploadUrl: string,
  authHeaders: Record<string, string>,
  signal?: AbortSignal,
): Promise<number | null> {
  try {
    const response = await fetchWithTimeout(
      uploadUrl,
      {
        method: "HEAD",
        headers: {
          ...authHeaders,
          "Tus-Resumable": "1.0.0",
        },
      },
      CONTROL_REQUEST_TIMEOUT_MS,
      signal,
    );
    if (!response.ok) return null;
    const rawOffset = response.headers.get("Upload-Offset");
    if (!rawOffset) return null;
    const parsed = Number(rawOffset);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  } catch {
    return null;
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
  signal,
}: {
  accessToken: string;
  supabaseUrl: string;
  publishableKey: string;
  bucket: string;
  storagePath: string;
  file: Blob;
  contentType: string;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}) {
  const endpoint = `${supabaseUrl.replace(/\/+$/, "")}/storage/v1/upload/resumable`;
  const authHeaders = {
    Authorization: `Bearer ${accessToken}`,
    apikey: publishableKey,
  };

  let createResponse: Response;
  try {
    createResponse = await fetchWithTimeout(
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
      CONTROL_REQUEST_TIMEOUT_MS,
      signal,
    );
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new StorageUploadError(
      error instanceof Error ? error.message : "Không thể khởi tạo phiên tải tệp.",
      { fallbackToStandard: true },
    );
  }

  if (!createResponse.ok) {
    const bodyText = await createResponse.text().catch(() => "");
    throw new StorageUploadError(
      formatHttpUploadError(createResponse.status, bodyText),
      {
        status: createResponse.status,
        fallbackToStandard: !isFatalStorageStatus(createResponse.status),
      },
    );
  }

  const locationHeader = createResponse.headers.get("Location");
  if (!locationHeader) {
    throw new StorageUploadError("TUS endpoint did not return an upload Location", {
      fallbackToStandard: true,
    });
  }

  const resolvedUrl = new URL(locationHeader, endpoint);
  if (endpoint.startsWith("https://") && resolvedUrl.protocol === "http:") {
    resolvedUrl.protocol = "https:";
  }
  const uploadUrl = resolvedUrl.toString();
  let offset = 0;

  while (offset < file.size) {
    if (signal?.aborted) {
      throw createAbortError();
    }

    const nextEnd = Math.min(offset + TUS_CHUNK_SIZE_BYTES, file.size);
    const chunk = file.slice(offset, nextEnd);
    let uploadedOffset: number | null = null;
    let lastError: unknown = null;

    for (let attempt = 0; attempt < MAX_CHUNK_RETRIES; attempt += 1) {
      if (attempt > 0) {
        const serverOffset = await queryTusOffset(uploadUrl, authHeaders, signal);
        if (serverOffset !== null && serverOffset > offset) {
          uploadedOffset = serverOffset;
          break;
        }
      }

      try {
        const patchResult = await sendXhrUpload({
          method: "PATCH",
          url: uploadUrl,
          headers: {
            ...authHeaders,
            "Tus-Resumable": "1.0.0",
            "Upload-Offset": String(offset),
            "Content-Type": "application/offset+octet-stream",
          },
          body: chunk,
          signal,
          onBytesProgress: (loaded) => {
            const totalUploaded = Math.min(file.size, offset + loaded);
            onProgress?.(Math.min(99, Math.round((totalUploaded / file.size) * 100)));
          },
        });

        if (patchResult.status < 200 || patchResult.status >= 300) {
          throw new StorageUploadError(
            formatHttpUploadError(patchResult.status, patchResult.responseText),
            { status: patchResult.status, fallbackToStandard: false },
          );
        }

        const rawOffset = patchResult.responseHeaders.get("upload-offset");
        const parsedOffset = rawOffset ? Number(rawOffset) : nextEnd;
        uploadedOffset =
          Number.isFinite(parsedOffset) && parsedOffset > offset ? parsedOffset : nextEnd;
        break;
      } catch (error) {
        lastError = error;
        if (signal?.aborted || (error instanceof StorageUploadError && error.status !== null && isFatalStorageStatus(error.status))) {
          throw error;
        }
        if (attempt < MAX_CHUNK_RETRIES - 1) {
          await new Promise((resolve) => window.setTimeout(resolve, 600 * (attempt + 1)));
        }
      }
    }

    if (uploadedOffset === null) {
      throw lastError ?? new Error("Tải tệp theo từng phần thất bại");
    }

    offset = uploadedOffset;
    onProgress?.(Math.min(100, Math.round((offset / file.size) * 100)));
  }

  onProgress?.(100);
}

async function uploadViaStandardStorage({
  client,
  bucket,
  storagePath,
  file,
  contentType,
  accessToken,
  onProgress,
  signal,
}: {
  client: SupabaseBrowserClient;
  bucket: string;
  storagePath: string;
  file: Blob;
  contentType: string;
  accessToken?: string | null;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}) {
  if (signal?.aborted) {
    throw createAbortError();
  }

  const config = getSupabaseConfig();
  if (config && accessToken) {
    const endpoint = `${config.url.replace(/\/+$/, "")}/storage/v1/object/${encodeURIComponent(bucket)}/${encodeStoragePath(storagePath)}`;
    const formData = new FormData();
    formData.append("cacheControl", "3600");
    if (file instanceof File && file.name) {
      const normalizedFile =
        file.type === contentType
          ? file
          : new File([file.slice(0, file.size, contentType)], file.name, { type: contentType });
      formData.append("", normalizedFile);
    } else {
      const normalizedBlob =
        file.type === contentType ? file : file.slice(0, file.size, contentType);
      formData.append("", normalizedBlob);
    }

    const result = await sendXhrUpload({
      method: "POST",
      url: endpoint,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        apikey: config.publishableKey,
        "x-upsert": "true",
      },
      body: formData,
      signal,
      onBytesProgress: (loaded, total) => {
        onProgress?.(Math.min(99, Math.round((loaded / Math.max(total, 1)) * 100)));
      },
    });

    if (result.status >= 200 && result.status < 300) {
      onProgress?.(100);
      return;
    }

    const errorMessage = formatHttpUploadError(result.status, result.responseText);
    const isDuplicate =
      result.status === 409 ||
      /already exists|duplicate/i.test(result.responseText);
    if (isDuplicate) {
      const existingObject = await client.storage.from(bucket).info(storagePath);
      if (!existingObject.error && existingObject.data) {
        onProgress?.(100);
        return;
      }
    }

    throw new StorageUploadError(errorMessage, { status: result.status });
  }

  let uploadError: unknown = null;
  let timerId: number | null = null;
  let abortReject: ((error: unknown) => void) | null = null;
  const onParentAbort = () => abortReject?.(createAbortError());
  signal?.addEventListener("abort", onParentAbort, { once: true });

  try {
    const uploadPromise = client.storage.from(bucket).upload(storagePath, file, {
      cacheControl: "3600",
      contentType,
      upsert: true,
    });
    const guardPromise = new Promise<never>((_, reject) => {
      abortReject = reject;
      timerId = window.setTimeout(() => {
        reject(new Error("Quá thời gian tải tệp lên máy chủ. Hãy kiểm tra mạng rồi thử lại."));
      }, MAX_SINGLE_REQUEST_TIMEOUT_MS);
    });
    const result = await Promise.race([uploadPromise, guardPromise]);
    uploadError = result.error;
  } catch (error) {
    uploadError = error;
  } finally {
    if (timerId !== null) window.clearTimeout(timerId);
    signal?.removeEventListener("abort", onParentAbort);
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

/** Uploads an attachment using XHR progress tracking and TUS resumable transfers for larger files. */
export async function uploadChatAttachmentWithProgress({
  client,
  bucket,
  storagePath,
  file,
  contentType,
  onProgress,
  signal,
}: {
  client: SupabaseBrowserClient;
  bucket: string;
  storagePath: string;
  file: Blob;
  contentType: string;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}) {
  if (signal?.aborted) {
    throw createAbortError();
  }

  onProgress?.(0);

  const config = getSupabaseConfig();
  let accessToken = config ? await resolveFreshAccessToken(client) : null;

  if (file.size >= RESUMABLE_THRESHOLD_BYTES && config && accessToken) {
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
        signal,
      });
      return;
    } catch (error) {
      if (signal?.aborted) throw error;

      if (error instanceof StorageUploadError && error.status === 401) {
        accessToken = await resolveFreshAccessToken(client, true);
        if (accessToken) {
          await uploadViaTus({
            accessToken,
            supabaseUrl: config.url,
            publishableKey: config.publishableKey,
            bucket,
            storagePath,
            file,
            contentType,
            onProgress,
            signal,
          });
          return;
        }
      }

      if (error instanceof StorageUploadError && !error.fallbackToStandard) {
        throw error;
      }
    }
  }

  try {
    await uploadViaStandardStorage({
      client,
      bucket,
      storagePath,
      file,
      contentType,
      accessToken,
      onProgress,
      signal,
    });
  } catch (error) {
    if (!signal?.aborted && error instanceof StorageUploadError && error.status === 401) {
      const refreshedToken = await resolveFreshAccessToken(client, true);
      if (refreshedToken) {
        await uploadViaStandardStorage({
          client,
          bucket,
          storagePath,
          file,
          contentType,
          accessToken: refreshedToken,
          onProgress,
          signal,
        });
        return;
      }
    }
    throw error;
  }
}
