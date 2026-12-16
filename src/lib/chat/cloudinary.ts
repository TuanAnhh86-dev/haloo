const CLOUDINARY_CHUNK_THRESHOLD_BYTES = 20 * 1024 * 1024;
const CLOUDINARY_CHUNK_SIZE_BYTES = 10 * 1024 * 1024;
const STALL_TIMEOUT_MS = 30_000;
const MAX_CHUNK_RETRIES = 3;
const STALL_TIMEOUT_ERROR_MESSAGE =
  "Quá thời gian tải tệp lên máy chủ. Hãy kiểm tra mạng rồi thử lại.";

const CLOUDINARY_VIDEO_URL_PATTERN = /^https:\/\/res\.cloudinary\.com\/[^/\s]+\/video\/upload\//i;
const VIDEO_FILE_EXTENSION_PATTERN = /\.(mp4|mov|webm|mkv|m4v|avi|wmv|3gp|ts|mts|mpeg|mpg)$/i;

export type CloudinarySignaturePayload = {
  signature: string;
  timestamp: number;
  cloudName: string;
  apiKey: string;
  folder: string;
};

export type CloudinaryVideoUrls = {
  isCloudinary: boolean;
  playUrl: string;
  posterUrl?: string;
  downloadUrl: string;
};

class CloudinaryUploadError extends Error {
  retryable: boolean;

  constructor(message: string, retryable = false) {
    super(message);
    this.name = "CloudinaryUploadError";
    this.retryable = retryable;
  }
}

function createAbortError() {
  return typeof DOMException !== "undefined"
    ? new DOMException("Tải video đã bị hủy.", "AbortError")
    : new Error("Tải video đã bị hủy.");
}

function delayWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      window.clearTimeout(timerId);
      reject(createAbortError());
    };
    const timerId = window.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function isVideoUploadFile(file: Pick<File, "name" | "type">): boolean {
  const normalizedName = file.name.trim().toLowerCase();
  const mime = (file.type || "").split(";")[0].trim().toLowerCase();
  if (mime.startsWith("audio/") || normalizedName.startsWith("tin-nhan-thoai-")) {
    return false;
  }
  if (mime.startsWith("video/")) return true;
  return (
    (!mime || mime === "application/octet-stream") &&
    VIDEO_FILE_EXTENSION_PATTERN.test(normalizedName)
  );
}

export function isCloudinaryVideoUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) return false;
  return CLOUDINARY_VIDEO_URL_PATTERN.test(rawUrl.trim());
}

function insertCloudinaryTransformation(
  rawUrl: string,
  transformation: string,
  targetExtension?: string,
): string {
  const cleanUrl = rawUrl.trim().split("#")[0];
  const queryIndex = cleanUrl.indexOf("?");
  const basePath = queryIndex >= 0 ? cleanUrl.slice(0, queryIndex) : cleanUrl;
  const query = queryIndex >= 0 ? cleanUrl.slice(queryIndex) : "";

  const marker = "/video/upload/";
  const markerIndex = basePath.toLowerCase().indexOf(marker);
  if (markerIndex < 0) return cleanUrl;

  const prefix = basePath.slice(0, markerIndex + marker.length);
  const rest = basePath.slice(markerIndex + marker.length);
  const nextRest = rest.startsWith(`${transformation}/`)
    ? rest
    : `${transformation}/${rest}`;

  if (!targetExtension) {
    return `${prefix}${nextRest}${query}`;
  }

  const slashIndex = nextRest.lastIndexOf("/");
  const dirPart = slashIndex >= 0 ? nextRest.slice(0, slashIndex + 1) : "";
  const filePart = slashIndex >= 0 ? nextRest.slice(slashIndex + 1) : nextRest;
  const updatedFilePart = /\.[^./]+$/.test(filePart)
    ? filePart.replace(/\.[^./]+$/, `.${targetExtension}`)
    : `${filePart}.${targetExtension}`;

  return `${prefix}${dirPart}${updatedFilePart}${query}`;
}

export function getCloudinaryVideoUrls(rawUrl: string): CloudinaryVideoUrls {
  if (!isCloudinaryVideoUrl(rawUrl)) {
    return {
      isCloudinary: false,
      playUrl: rawUrl,
      posterUrl: undefined,
      downloadUrl: rawUrl,
    };
  }

  const cleanUrl = rawUrl.trim().split("#")[0];
  return {
    isCloudinary: true,
    playUrl: insertCloudinaryTransformation(
      cleanUrl,
      "f_mp4,vc_h264,ac_aac,c_limit,w_1280,q_auto",
      "mp4",
    ),
    posterUrl: insertCloudinaryTransformation(cleanUrl, "so_0,f_jpg,q_auto", "jpg"),
    downloadUrl: insertCloudinaryTransformation(cleanUrl, "fl_attachment"),
  };
}

async function fetchCloudinarySignature(
  conversationId?: string,
  signal?: AbortSignal,
): Promise<CloudinarySignaturePayload> {
  const response = await fetch("/api/upload/cloudinary-signature", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(conversationId ? { conversationId } : {}),
    signal,
  });

  const data = (await response.json().catch(() => null)) as
    | (Partial<CloudinarySignaturePayload> & { error?: unknown })
    | null;
  if (!response.ok) {
    const message =
      typeof data?.error === "string" && data.error.trim()
        ? data.error.trim()
        : `Không lấy được chữ ký tải video (${response.status}).`;
    if (process.env.NODE_ENV === "development") {
      console.error("[Haloo][Cloudinary] Signature request failed:", response.status, message);
    }
    throw new CloudinaryUploadError(message, response.status >= 500 || response.status === 429);
  }

  if (
    !data ||
    typeof data.signature !== "string" ||
    typeof data.timestamp !== "number" ||
    typeof data.cloudName !== "string" ||
    typeof data.apiKey !== "string" ||
    typeof data.folder !== "string"
  ) {
    throw new CloudinaryUploadError("Phản hồi chữ ký Cloudinary không hợp lệ.");
  }

  return {
    signature: data.signature,
    timestamp: data.timestamp,
    cloudName: data.cloudName,
    apiKey: data.apiKey,
    folder: data.folder,
  };
}

function sendCloudinaryXhr({
  endpoint,
  formData,
  headers,
  onLoadedBytes,
  signal,
}: {
  endpoint: string;
  formData: FormData;
  headers?: Record<string, string>;
  onLoadedBytes: (loaded: number) => void;
  signal?: AbortSignal;
}): Promise<{ secure_url?: unknown }> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let settled = false;
    let lastLoaded = 0;
    let stallTimer: number | null = null;

    const clearStallTimer = () => {
      if (stallTimer !== null) {
        window.clearTimeout(stallTimer);
        stallTimer = null;
      }
    };

    const cleanup = () => {
      clearStallTimer();
      signal?.removeEventListener("abort", handleAbort);
    };

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };

    const resetStallTimer = () => {
      clearStallTimer();
      stallTimer = window.setTimeout(() => {
        if (settled) return;
        xhr.abort();
        fail(new CloudinaryUploadError(STALL_TIMEOUT_ERROR_MESSAGE, true));
      }, STALL_TIMEOUT_MS);
    };

    const handleAbort = () => {
      xhr.abort();
      fail(createAbortError());
    };

    xhr.open("POST", endpoint, true);
    if (headers) {
      for (const [key, value] of Object.entries(headers)) {
        xhr.setRequestHeader(key, value);
      }
    }

    xhr.upload.onloadstart = () => {
      resetStallTimer();
    };

    xhr.upload.onprogress = (event) => {
      if (event.loaded > lastLoaded) {
        lastLoaded = event.loaded;
        resetStallTimer();
      }
      if (event.lengthComputable) {
        onLoadedBytes(event.loaded);
      }
    };

    xhr.onerror = () => {
      fail(
        new CloudinaryUploadError(
          "Không thể kết nối tới Cloudinary khi tải video. Hãy kiểm tra mạng rồi thử lại.",
          true,
        ),
      );
    };

    xhr.ontimeout = () => {
      fail(new CloudinaryUploadError(STALL_TIMEOUT_ERROR_MESSAGE, true));
    };

    xhr.onabort = () => {
      if (settled) return;
      fail(
        signal?.aborted
          ? createAbortError()
          : new CloudinaryUploadError("Tải video lên đã bị gián đoạn.", true),
      );
    };

    xhr.onload = () => {
      let parsed: Record<string, unknown> | null = null;
      try {
        parsed = xhr.responseText ? (JSON.parse(xhr.responseText) as Record<string, unknown>) : null;
      } catch {
        parsed = null;
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        settled = true;
        cleanup();
        resolve((parsed ?? {}) as { secure_url?: unknown });
        return;
      }

      const cloudError = parsed?.error as { message?: unknown } | undefined;
      const rawMessage =
        typeof cloudError?.message === "string" && cloudError.message.trim()
          ? cloudError.message.trim()
          : `Tải video lên Cloudinary thất bại (mã ${xhr.status}).`;
      if (process.env.NODE_ENV === "development") {
        console.error("[Haloo][Cloudinary] Direct upload failed:", xhr.status, rawMessage);
      }
      const retryable = xhr.status === 408 || xhr.status === 429 || xhr.status >= 500;
      fail(new CloudinaryUploadError(rawMessage, retryable));
    };

    signal?.addEventListener("abort", handleAbort, { once: true });
    resetStallTimer();
    xhr.send(formData);
  });
}

function buildCloudinaryUploadFormData(
  blob: Blob,
  fileName: string,
  auth: CloudinarySignaturePayload,
): FormData {
  const formData = new FormData();
  formData.append("file", blob, fileName);
  formData.append("api_key", auth.apiKey);
  formData.append("timestamp", String(auth.timestamp));
  formData.append("signature", auth.signature);
  formData.append("folder", auth.folder);
  return formData;
}

export async function uploadVideoToCloudinaryWithProgress({
  file,
  conversationId,
  onProgress,
  signal,
}: {
  file: File;
  conversationId?: string;
  onProgress: (percent: number) => void;
  signal?: AbortSignal;
}): Promise<string> {
  if (signal?.aborted) {
    throw createAbortError();
  }

  onProgress(0);
  let auth = await fetchCloudinarySignature(conversationId, signal);
  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(auth.cloudName)}/video/upload`;

  if (file.size <= CLOUDINARY_CHUNK_THRESHOLD_BYTES) {
    for (let attempt = 0; attempt < MAX_CHUNK_RETRIES; attempt += 1) {
      try {
        const formData = buildCloudinaryUploadFormData(file, file.name, auth);
        const result = await sendCloudinaryXhr({
          endpoint,
          formData,
          onLoadedBytes: (loaded) => {
            const pct = Math.min(99, Math.round((loaded / Math.max(1, file.size)) * 100));
            onProgress(pct);
          },
          signal,
        });
        if (typeof result.secure_url !== "string" || !isCloudinaryVideoUrl(result.secure_url)) {
          throw new CloudinaryUploadError("Cloudinary không trả về URL video hợp lệ.");
        }
        onProgress(100);
        return result.secure_url;
      } catch (error) {
        if (signal?.aborted || !(error instanceof CloudinaryUploadError) || !error.retryable) {
          throw error;
        }
        if (attempt >= MAX_CHUNK_RETRIES - 1) {
          throw error;
        }
        await delayWithSignal(800 * (2 ** attempt), signal);
      }
    }
    throw new CloudinaryUploadError(STALL_TIMEOUT_ERROR_MESSAGE);
  }

  const uniqueUploadId =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `haloo-${Date.now()}-${Math.random().toString(36).slice(2)}`;

  let secureUrl: string | null = null;
  for (let start = 0; start < file.size; start += CLOUDINARY_CHUNK_SIZE_BYTES) {
    // Refresh Cloudinary upload signature if slow upload exceeds 45 minutes (Cloudinary expiry = 60m).
    if (Math.floor(Date.now() / 1000) - auth.timestamp > 45 * 60) {
      auth = await fetchCloudinarySignature(conversationId, signal);
    }
    const end = Math.min(start + CLOUDINARY_CHUNK_SIZE_BYTES, file.size);
    const chunkBlob = file.slice(start, end, file.type || "video/mp4");
    const contentRange = `bytes ${start}-${end - 1}/${file.size}`;

    let chunkUploaded = false;
    let lastChunkError: unknown = null;
    for (let attempt = 0; attempt < MAX_CHUNK_RETRIES; attempt += 1) {
      try {
        const formData = buildCloudinaryUploadFormData(chunkBlob, file.name, auth);
        const result = await sendCloudinaryXhr({
          endpoint,
          formData,
          headers: {
            "X-Unique-Upload-Id": uniqueUploadId,
            "Content-Range": contentRange,
          },
          onLoadedBytes: (loaded) => {
            const overall = start + Math.min(loaded, end - start);
            const pct = Math.min(99, Math.round((overall / Math.max(1, file.size)) * 100));
            onProgress(pct);
          },
          signal,
        });
        if (typeof result.secure_url === "string" && isCloudinaryVideoUrl(result.secure_url)) {
          secureUrl = result.secure_url;
        }
        chunkUploaded = true;
        break;
      } catch (error) {
        lastChunkError = error;
        if (signal?.aborted || !(error instanceof CloudinaryUploadError) || !error.retryable) {
          throw error;
        }
        if (attempt < MAX_CHUNK_RETRIES - 1) {
          await delayWithSignal(800 * (2 ** attempt), signal);
        }
      }
    }

    if (!chunkUploaded) {
      throw lastChunkError ?? new CloudinaryUploadError(STALL_TIMEOUT_ERROR_MESSAGE);
    }
  }

  if (!secureUrl) {
    throw new CloudinaryUploadError("Cloudinary không trả về URL video sau khi ghép chunk.");
  }

  onProgress(100);
  return secureUrl;
}
