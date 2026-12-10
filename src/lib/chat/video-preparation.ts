import { MAX_ATTACHMENT_FILE_SIZE } from "@/lib/chat/chat-utils";

type DetectedMp4Codec = "hevc" | "avc" | "other";

const HEVC_FOURCCS = ["hvc1", "hev1", "dvh1", "dvhe"];
const AVC_FOURCCS = ["avc1", "avc3"];
const STSD_MARKER = [0x73, 0x74, 0x73, 0x64]; // "stsd"
const AUDIO_RESUME_TIMEOUT_MS = 400;
const STALL_TIMEOUT_MS = 8_000;
const RECORDER_MIME_CANDIDATES = [
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  "video/mp4;codecs=avc1",
  "video/mp4",
  "video/webm;codecs=vp8,opus",
  "video/webm;codecs=vp9,opus",
  "video/webm",
];

function createAbortError() {
  return typeof DOMException !== "undefined"
    ? new DOMException("Chuẩn bị video đã bị hủy.", "AbortError")
    : new Error("Chuẩn bị video đã bị hủy.");
}

function containsAsciiAt(bytes: Uint8Array, offset: number, ascii: string): boolean {
  if (offset + ascii.length > bytes.length) return false;
  for (let index = 0; index < ascii.length; index += 1) {
    if (bytes[offset + index] !== ascii.charCodeAt(index)) return false;
  }
  return true;
}

function scanBufferForStsdCodec(bytes: Uint8Array): DetectedMp4Codec | null {
  for (let index = 0; index <= bytes.length - 4; index += 1) {
    if (
      bytes[index] === STSD_MARKER[0] &&
      bytes[index + 1] === STSD_MARKER[1] &&
      bytes[index + 2] === STSD_MARKER[2] &&
      bytes[index + 3] === STSD_MARKER[3]
    ) {
      const windowEnd = Math.min(bytes.length - 4, index + 64);
      for (let cursor = index + 4; cursor <= windowEnd; cursor += 1) {
        if (HEVC_FOURCCS.some((fourcc) => containsAsciiAt(bytes, cursor, fourcc))) {
          return "hevc";
        }
        if (AVC_FOURCCS.some((fourcc) => containsAsciiAt(bytes, cursor, fourcc))) {
          return "avc";
        }
      }
    }
  }
  return null;
}

/** Inspects header and trailer slices of an MP4/MOV file for HEVC vs H.264 sample entries. */
export async function inspectMp4VideoCodec(file: File): Promise<DetectedMp4Codec> {
  const sliceSize = 512 * 1024;
  const head = new Uint8Array(await file.slice(0, Math.min(sliceSize, file.size)).arrayBuffer());
  const headMatch = scanBufferForStsdCodec(head);
  if (headMatch) return headMatch;

  if (file.size > sliceSize) {
    const tailStart = Math.max(0, file.size - sliceSize);
    const tail = new Uint8Array(await file.slice(tailStart, file.size).arrayBuffer());
    const tailMatch = scanBufferForStsdCodec(tail);
    if (tailMatch) return tailMatch;
  }
  return "other";
}

function selectSupportedRecorderMimeType(): string | null {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return null;
  }
  for (const candidate of RECORDER_MIME_CANDIDATES) {
    if (MediaRecorder.isTypeSupported(candidate)) return candidate;
  }
  return null;
}

function computeEvenDimension(value: number): number {
  return Math.max(2, Math.round(value) & ~1);
}

/**
 * Transcodes HEVC or oversized mobile videos into browser-compatible H.264 MP4 or VP8/VP9 WebM
 * when the current browser can decode the source frames cleanly.
 */
export async function prepareVideoAttachmentFile(
  file: File,
  mimeType: string,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal,
): Promise<{ file: File; mimeType: string; prepared: boolean }> {
  if (signal?.aborted) {
    throw createAbortError();
  }

  if (!mimeType.startsWith("video/")) {
    return { file, mimeType, prepared: false };
  }

  const isOversized = file.size > MAX_ATTACHMENT_FILE_SIZE;
  const detectedCodec = await inspectMp4VideoCodec(file);
  if (signal?.aborted) {
    throw createAbortError();
  }

  const isExoticContainer =
    mimeType === "video/hevc" ||
    mimeType === "video/x-msvideo" ||
    mimeType === "video/x-matroska" ||
    mimeType === "video/x-ms-wmv" ||
    mimeType === "video/mp2t";

  const needsConversion = isOversized || detectedCodec === "hevc" || isExoticContainer;
  if (!needsConversion) {
    return { file, mimeType, prepared: false };
  }

  const targetMimeCandidate = selectSupportedRecorderMimeType();
  if (typeof window === "undefined" || !targetMimeCandidate) {
    if (isOversized) {
      throw new Error("Trình duyệt chưa hỗ trợ nén video vượt quá 50 MB.");
    }
    return { file, mimeType, prepared: false };
  }

  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.preload = "auto";
  video.playsInline = true;
  video.muted = false;
  video.crossOrigin = "anonymous";
  video.style.position = "fixed";
  video.style.left = "-9999px";
  video.style.top = "0";
  video.style.width = "2px";
  video.style.height = "2px";
  video.style.opacity = "0.001";
  video.style.pointerEvents = "none";

  let audioCtx: AudioContext | null = null;
  let drawIntervalId: number | null = null;
  let streamTracks: MediaStreamTrack[] = [];

  try {
    document.body.append(video);
    video.src = objectUrl;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let emptyMetadataTimerId: number | null = null;

      const cleanupListeners = () => {
        window.clearTimeout(timerId);
        if (emptyMetadataTimerId !== null) window.clearTimeout(emptyMetadataTimerId);
        signal?.removeEventListener("abort", onAbort);
      };

      const finish = (err?: unknown) => {
        if (settled) return;
        settled = true;
        cleanupListeners();
        if (err) reject(err);
        else resolve();
      };

      const onAbort = () => finish(createAbortError());
      if (signal?.aborted) {
        finish(createAbortError());
        return;
      }
      signal?.addEventListener("abort", onAbort, { once: true });

      const timerId = window.setTimeout(() => {
        finish(new Error("Quá thời gian đọc khung hình video."));
      }, 6000);

      video.onloadedmetadata = () => {
        if (video.videoWidth === 0 || video.videoHeight === 0) {
          emptyMetadataTimerId = window.setTimeout(() => {
            if (video.videoWidth === 0 || video.videoHeight === 0) {
              finish(new Error("Thiết bị không giải mã được luồng hình ảnh của video."));
            }
          }, 1500);
        }
      };
      video.onloadeddata = () => {
        if (video.videoWidth > 0 && video.videoHeight > 0) finish();
        else finish(new Error("Thiết bị không giải mã được luồng hình ảnh của video."));
      };
      video.oncanplay = () => {
        if (video.videoWidth > 0 && video.videoHeight > 0) finish();
      };
      video.onerror = () => finish(new Error("Không đọc được tệp video trên trình duyệt này."));
    });

    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    if (duration > 180) {
      if (isOversized) {
        throw new Error("Video quá dài để nén tự động trên trình duyệt (tối đa 3 phút).");
      }
      return { file, mimeType, prepared: false };
    }

    const maxSide = isOversized ? 960 : 1280;
    const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
    const outWidth = computeEvenDimension(video.videoWidth * scale);
    const outHeight = computeEvenDimension(video.videoHeight * scale);

    const canvas = document.createElement("canvas");
    canvas.width = outWidth;
    canvas.height = outHeight;
    const context = canvas.getContext("2d");
    if (!context) {
      return { file, mimeType, prepared: false };
    }

    const captureCanvas = canvas as HTMLCanvasElement & {
      captureStream(frameRate?: number): MediaStream;
    };
    const videoStream = captureCanvas.captureStream(30);
    const tracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];

    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      try {
        const candidateAudioCtx = new AudioCtx();
        if (candidateAudioCtx.state === "suspended") {
          let resumeTimerId: number | null = null;
          await Promise.race([
            candidateAudioCtx.resume().catch(() => {}),
            new Promise<void>((resolve) => {
              resumeTimerId = window.setTimeout(resolve, AUDIO_RESUME_TIMEOUT_MS);
            }),
          ]);
          if (resumeTimerId !== null) window.clearTimeout(resumeTimerId);
        }
        if (candidateAudioCtx.state === "running") {
          const source = candidateAudioCtx.createMediaElementSource(video);
          const dest = candidateAudioCtx.createMediaStreamDestination();
          source.connect(dest);
          tracks.push(...dest.stream.getAudioTracks());
          audioCtx = candidateAudioCtx;
        } else {
          void candidateAudioCtx.close().catch(() => {});
          video.muted = true;
        }
      } catch {
        video.muted = true;
      }
    } else {
      video.muted = true;
    }

    streamTracks = tracks;
    const combinedStream = new MediaStream(tracks);
    const targetMaxBytes = 36 * 1024 * 1024;
    const audioBitsPerSecond = 96_000;
    const computedVideoBps =
      duration > 0
        ? Math.floor((targetMaxBytes * 8) / duration) - audioBitsPerSecond
        : 2_000_000;
    const videoBitsPerSecond = Math.min(2_400_000, Math.max(550_000, computedVideoBps));

    const recorder = new MediaRecorder(combinedStream, {
      mimeType: targetMimeCandidate,
      videoBitsPerSecond,
      audioBitsPerSecond,
    });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunks.push(event.data);
    };

    const convertedBlob = await new Promise<Blob>((resolve, reject) => {
      let settled = false;
      let lastVideoTime = -1;
      let lastAdvanceAt = Date.now();
      const hardTimeoutMs = Math.max(30_000, Math.round(duration * 1500) + 20_000);

      const cleanupAll = () => {
        if (drawIntervalId !== null) {
          window.clearInterval(drawIntervalId);
          drawIntervalId = null;
        }
        window.clearTimeout(watchdogId);
        signal?.removeEventListener("abort", onAbort);
      };

      const abortConversion = (error: unknown) => {
        if (settled) return;
        settled = true;
        cleanupAll();
        try {
          if (recorder.state !== "inactive") recorder.stop();
        } catch {
          // Ignore recorder stop errors during abort
        }
        reject(error);
      };

      const onAbort = () => abortConversion(createAbortError());
      if (signal?.aborted) {
        abortConversion(createAbortError());
        return;
      }
      signal?.addEventListener("abort", onAbort, { once: true });

      const watchdogId = window.setTimeout(() => {
        abortConversion(new Error("Quá thời gian chuyển đổi video."));
      }, hardTimeoutMs);

      recorder.onerror = () => {
        abortConversion(new Error("Trình duyệt gặp lỗi khi chuyển đổi video."));
      };

      recorder.onstop = () => {
        if (settled) return;
        settled = true;
        cleanupAll();
        const resolvedBaseType = targetMimeCandidate.split(";")[0];
        resolve(new Blob(chunks, { type: resolvedBaseType }));
      };

      context.drawImage(video, 0, 0, outWidth, outHeight);
      onProgress?.(1);
      recorder.start(500);

      drawIntervalId = window.setInterval(() => {
        if (video.readyState >= 2) {
          context.drawImage(video, 0, 0, outWidth, outHeight);
        }
        if (video.currentTime > lastVideoTime) {
          lastVideoTime = video.currentTime;
          lastAdvanceAt = Date.now();
        } else if (Date.now() - lastAdvanceAt > STALL_TIMEOUT_MS) {
          abortConversion(new Error("Quá trình chuyển đổi video bị treo."));
          return;
        }
        if (duration > 0) {
          onProgress?.(Math.min(99, Math.max(1, Math.round((video.currentTime / duration) * 100))));
        }
      }, 33);

      video.onended = () => {
        context.drawImage(video, 0, 0, outWidth, outHeight);
        if (drawIntervalId !== null) {
          window.clearInterval(drawIntervalId);
          drawIntervalId = null;
        }
        if (recorder.state !== "inactive") recorder.stop();
      };

      video.onerror = () => {
        abortConversion(new Error("Không thể phát hết video để chuyển đổi."));
      };

      video.currentTime = 0;
      void video.play().catch(async () => {
        if (settled || signal?.aborted) return;
        // Fallback to muted playback if the browser blocked unmuted autoplay.
        video.muted = true;
        try {
          await video.play();
        } catch (retryError) {
          abortConversion(retryError);
        }
      });
    });

    if (convertedBlob.size <= 0 || convertedBlob.size > MAX_ATTACHMENT_FILE_SIZE) {
      if (isOversized) {
        throw new Error("Video sau khi nén vẫn vượt quá 50 MB.");
      }
      return { file, mimeType, prepared: false };
    }

    const baseMime = targetMimeCandidate.split(";")[0];
    const extension = baseMime === "video/mp4" ? "mp4" : "webm";
    const baseName = file.name.replace(/\.[^.]+$/, "") || "video";
    const preparedFile = new File([convertedBlob], `${baseName}.${extension}`, {
      type: baseMime,
    });
    onProgress?.(100);
    return {
      file: preparedFile,
      mimeType: baseMime,
      prepared: true,
    };
  } catch (error) {
    if (signal?.aborted || isOversized) {
      throw error;
    }
    return { file, mimeType, prepared: false };
  } finally {
    if (drawIntervalId !== null) window.clearInterval(drawIntervalId);
    for (const track of streamTracks) track.stop();
    if (audioCtx) void audioCtx.close().catch(() => {});
    video.pause();
    video.removeAttribute("src");
    video.load();
    video.remove();
    URL.revokeObjectURL(objectUrl);
  }
}
