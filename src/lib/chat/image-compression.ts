const MAX_IMAGE_DIMENSION = 1920;
const IMAGE_COMPRESSION_QUALITY = 0.82;
const MIN_COMPRESSIBLE_IMAGE_BYTES = 200 * 1024;
const MAX_CONCURRENT_COMPRESSIONS = 2;

const SKIPPED_IMAGE_MIME_TYPES = new Set([
  "image/gif",
  "image/svg+xml",
  "image/heic",
]);

function createAbortError() {
  return typeof DOMException !== "undefined"
    ? new DOMException("Nén ảnh đã bị hủy.", "AbortError")
    : new Error("Nén ảnh đã bị hủy.");
}

function replaceFileExtension(fileName: string, targetMimeType: string): string {
  const extension =
    targetMimeType === "image/webp"
      ? "webp"
      : targetMimeType === "image/jpeg"
        ? "jpg"
        : "png";
  const baseName = fileName.replace(/\.[^.]+$/, "") || "image";
  return `${baseName}.${extension}`;
}

function bufferHasTransparency(data: Uint8ClampedArray): boolean {
  for (let index = 3; index < data.length; index += 4) {
    if (data[index] < 255) return true;
  }
  return false;
}

const IMAGE_WORKER_SOURCE = `
self.onmessage = async (event) => {
  const { file, mimeType, maxDimension, quality } = event.data;
  let bitmap = null;
  try {
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      bitmap = await createImageBitmap(file);
    }
    const width = bitmap.width || 0;
    const height = bitmap.height || 0;
    if (width <= 0 || height <= 0) {
      self.postMessage({ compressed: false });
      return;
    }

    const scale = Math.min(1, maxDimension / Math.max(width, height));
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));
    const canvas = new OffscreenCanvas(targetWidth, targetHeight);
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      self.postMessage({ compressed: false });
      return;
    }

    ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);

    let hasAlpha = false;
    if (mimeType === "image/png" || mimeType === "image/webp" || mimeType === "image/avif") {
      try {
        const pixels = ctx.getImageData(0, 0, targetWidth, targetHeight).data;
        for (let i = 3; i < pixels.length; i += 4) {
          if (pixels[i] < 255) {
            hasAlpha = true;
            break;
          }
        }
      } catch {
        hasAlpha = mimeType === "image/png";
      }
    }

    const candidates = hasAlpha
      ? ["image/png"]
      : ["image/webp", "image/jpeg"];

    let bestBlob = null;
    let bestMime = null;
    for (const candidateMime of candidates) {
      try {
        const blob = await canvas.convertToBlob({
          type: candidateMime,
          quality: candidateMime === "image/png" ? undefined : quality,
        });
        if (blob && blob.size > 0 && (!bestBlob || blob.size < bestBlob.size)) {
          bestBlob = blob;
          bestMime = blob.type || candidateMime;
        }
      } catch {
        // Try next output format
      }
    }

    if (bestBlob && bestBlob.size < file.size && bestMime) {
      self.postMessage({ compressed: true, blob: bestBlob, mimeType: bestMime });
      return;
    }

    self.postMessage({ compressed: false });
  } catch {
    self.postMessage({ compressed: false });
  } finally {
    if (bitmap && typeof bitmap.close === "function") {
      try { bitmap.close(); } catch {}
    }
  }
};
`;

async function compressWithWorker(
  file: File,
  mimeType: string,
  signal?: AbortSignal,
): Promise<{ blob: Blob; mimeType: string } | null> {
  if (
    typeof window === "undefined" ||
    typeof Worker === "undefined" ||
    typeof OffscreenCanvas === "undefined" ||
    typeof createImageBitmap !== "function"
  ) {
    return null;
  }

  let workerUrl: string | null = null;
  let worker: Worker | null = null;

  try {
    workerUrl = URL.createObjectURL(
      new Blob([IMAGE_WORKER_SOURCE], { type: "application/javascript" }),
    );
    worker = new Worker(workerUrl);

    return await new Promise<{ blob: Blob; mimeType: string } | null>((resolve, reject) => {
      if (signal?.aborted) {
        reject(createAbortError());
        return;
      }

      const activeWorker = worker!;
      let settled = false;

      const cleanup = () => {
        signal?.removeEventListener("abort", onAbort);
        activeWorker.terminate();
      };

      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(createAbortError());
      };

      signal?.addEventListener("abort", onAbort, { once: true });

      activeWorker.onmessage = (event) => {
        if (settled) return;
        settled = true;
        cleanup();
        const result = event.data as { compressed?: boolean; blob?: Blob; mimeType?: string } | null;
        if (result?.compressed && result.blob && result.mimeType) {
          resolve({ blob: result.blob, mimeType: result.mimeType });
        } else {
          resolve(null);
        }
      };

      activeWorker.onerror = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(null);
      };

      activeWorker.postMessage({
        file,
        mimeType,
        maxDimension: MAX_IMAGE_DIMENSION,
        quality: IMAGE_COMPRESSION_QUALITY,
      });
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    return null;
  } finally {
    if (worker) worker.terminate();
    if (workerUrl) URL.revokeObjectURL(workerUrl);
  }
}

async function compressWithMainThreadCanvas(
  file: File,
  mimeType: string,
  signal?: AbortSignal,
): Promise<{ blob: Blob; mimeType: string } | null> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return null;
  }
  if (signal?.aborted) throw createAbortError();

  let objectUrl: string | null = null;
  let bitmap: ImageBitmap | null = null;

  try {
    let sourceWidth = 0;
    let sourceHeight = 0;
    let drawSource: CanvasImageSource;

    if (typeof createImageBitmap === "function") {
      try {
        bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      } catch {
        bitmap = await createImageBitmap(file);
      }
      sourceWidth = bitmap.width;
      sourceHeight = bitmap.height;
      drawSource = bitmap;
    } else {
      objectUrl = URL.createObjectURL(file);
      const url = objectUrl;
      const imageElement = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        const onAbort = () => {
          img.src = "";
          reject(createAbortError());
        };
        if (signal?.aborted) {
          onAbort();
          return;
        }
        signal?.addEventListener("abort", onAbort, { once: true });
        img.onload = () => {
          signal?.removeEventListener("abort", onAbort);
          resolve(img);
        };
        img.onerror = () => {
          signal?.removeEventListener("abort", onAbort);
          reject(new Error("Không đọc được ảnh để nén."));
        };
        img.src = url;
      });
      sourceWidth = imageElement.naturalWidth;
      sourceHeight = imageElement.naturalHeight;
      drawSource = imageElement;
    }

    if (signal?.aborted) throw createAbortError();
    if (sourceWidth <= 0 || sourceHeight <= 0) return null;

    const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(sourceWidth, sourceHeight));
    const targetWidth = Math.max(1, Math.round(sourceWidth * scale));
    const targetHeight = Math.max(1, Math.round(sourceHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const context = canvas.getContext("2d");
    if (!context) return null;

    context.drawImage(drawSource, 0, 0, targetWidth, targetHeight);

    let hasAlpha = false;
    if (mimeType === "image/png" || mimeType === "image/webp" || mimeType === "image/avif") {
      try {
        const imageData = context.getImageData(0, 0, targetWidth, targetHeight);
        hasAlpha = bufferHasTransparency(imageData.data);
      } catch {
        hasAlpha = mimeType === "image/png";
      }
    }

    const candidates = hasAlpha ? ["image/png"] : ["image/webp", "image/jpeg"];
    let bestResult: { blob: Blob; mimeType: string } | null = null;

    for (const candidateMime of candidates) {
      if (signal?.aborted) throw createAbortError();
      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(
          (encoded) => resolve(encoded),
          candidateMime,
          candidateMime === "image/png" ? undefined : IMAGE_COMPRESSION_QUALITY,
        );
      });
      if (blob && blob.size > 0 && (!bestResult || blob.size < bestResult.blob.size)) {
        bestResult = { blob, mimeType: blob.type || candidateMime };
      }
    }

    if (bestResult && bestResult.blob.size < file.size) {
      return bestResult;
    }
    return null;
  } finally {
    if (bitmap && typeof bitmap.close === "function") {
      try {
        bitmap.close();
      } catch {
        // Ignore close cleanup errors
      }
    }
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

let activeCompressionCount = 0;
const compressionWaiters: Array<() => void> = [];

async function withCompressionSlot<T>(
  work: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) throw createAbortError();
  if (activeCompressionCount >= MAX_CONCURRENT_COMPRESSIONS) {
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        const index = compressionWaiters.indexOf(grant);
        if (index >= 0) compressionWaiters.splice(index, 1);
        reject(createAbortError());
      };
      const grant = () => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      compressionWaiters.push(grant);
    });
  }
  activeCompressionCount += 1;
  try {
    return await work();
  } finally {
    activeCompressionCount = Math.max(0, activeCompressionCount - 1);
    const next = compressionWaiters.shift();
    if (next) next();
  }
}

/**
 * Compresses large non-GIF images on the client (Web Worker / OffscreenCanvas with main-thread
 * fallback) using max 1920px longest edge and ~82% quality while preserving PNG transparency.
 */
export async function compressImageAttachmentFile(
  file: File,
  mimeType: string,
  signal?: AbortSignal,
): Promise<{ file: File; mimeType: string; compressed: boolean }> {
  if (signal?.aborted) throw createAbortError();
  if (
    !mimeType.startsWith("image/") ||
    SKIPPED_IMAGE_MIME_TYPES.has(mimeType) ||
    /\.gif$/i.test(file.name) ||
    file.size < MIN_COMPRESSIBLE_IMAGE_BYTES
  ) {
    return { file, mimeType, compressed: false };
  }

  return withCompressionSlot(async () => {
    try {
      let result = await compressWithWorker(file, mimeType, signal);
      if (!result && !signal?.aborted) {
        result = await compressWithMainThreadCanvas(file, mimeType, signal);
      }

      if (result && result.blob.size > 0 && result.blob.size < file.size) {
        const nextFileName = replaceFileExtension(file.name, result.mimeType);
        const compressedFile = new File([result.blob], nextFileName, {
          type: result.mimeType,
          lastModified: file.lastModified,
        });
        return {
          file: compressedFile,
          mimeType: result.mimeType,
          compressed: true,
        };
      }
    } catch (error) {
      if (signal?.aborted) throw error;
    }
    return { file, mimeType, compressed: false };
  }, signal);
}
