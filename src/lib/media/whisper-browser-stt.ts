const TARGET_SAMPLE_RATE = 16_000;
const TRANSCRIBE_TIMEOUT_MS = 90_000;

export type BrowserWhisperProgress =
  | { stage: "decoding" }
  | { stage: "loading"; progress: number | null }
  | { stage: "transcribing" };

type WorkerMessage =
  | { id: number; type: "status"; stage: "loading" | "transcribing" }
  | { id: number; type: "progress"; progress: number }
  | { id: number; type: "result"; transcript: string }
  | { id: number; type: "error"; error: string };

let sharedWorker: Worker | null = null;
let nextRequestId = 1;

const pendingRequests = new Map<
  number,
  {
    resolve: (transcript: string) => void;
    reject: (error: Error) => void;
    onProgress?: (state: BrowserWhisperProgress) => void;
  }
>();

function getOrCreateWorker(): Worker {
  if (sharedWorker) return sharedWorker;
  const worker = new Worker(
    new URL("../../workers/whisper-transcribe.worker.ts", import.meta.url),
    { type: "module" },
  );
  worker.addEventListener("message", (event: MessageEvent<WorkerMessage>) => {
    const payload = event.data;
    const entry = pendingRequests.get(payload.id);
    if (!entry) return;

    if (payload.type === "status") {
      entry.onProgress?.(
        payload.stage === "loading"
          ? { stage: "loading", progress: null }
          : { stage: "transcribing" },
      );
      return;
    }

    if (payload.type === "progress") {
      entry.onProgress?.({ stage: "loading", progress: payload.progress });
      return;
    }

    pendingRequests.delete(payload.id);
    if (payload.type === "result") {
      entry.resolve(payload.transcript);
    } else {
      entry.reject(new Error(payload.error || "Transcription failed"));
    }
  });
  worker.addEventListener("error", (event) => {
    const err = new Error(event.message || "Whisper worker error");
    for (const [reqId, entry] of pendingRequests) {
      pendingRequests.delete(reqId);
      entry.reject(err);
    }
    if (sharedWorker === worker) {
      sharedWorker.terminate();
      sharedWorker = null;
    }
  });
  sharedWorker = worker;
  return worker;
}

async function decodeToMono16kFloat32(audioBuffer: ArrayBuffer): Promise<Float32Array> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error("AudioContext unavailable");
  }

  const decodeCtx = new AudioCtx();
  let decoded: AudioBuffer;
  try {
    decoded = await decodeCtx.decodeAudioData(audioBuffer.slice(0));
  } finally {
    void decodeCtx.close().catch(() => {});
  }

  const frameCount = Math.max(1, Math.ceil(decoded.duration * TARGET_SAMPLE_RATE));
  if (typeof OfflineAudioContext !== "undefined") {
    const offlineCtx = new OfflineAudioContext(1, frameCount, TARGET_SAMPLE_RATE);
    const source = offlineCtx.createBufferSource();
    source.buffer = decoded;
    source.connect(offlineCtx.destination);
    source.start(0);
    const rendered = await offlineCtx.startRendering();
    return new Float32Array(rendered.getChannelData(0));
  }

  // Fallback linear downmix + resampling if OfflineAudioContext is unavailable
  const channelData = decoded.getChannelData(0);
  if (decoded.sampleRate === TARGET_SAMPLE_RATE) {
    return new Float32Array(channelData);
  }
  const ratio = decoded.sampleRate / TARGET_SAMPLE_RATE;
  const output = new Float32Array(frameCount);
  for (let i = 0; i < frameCount; i += 1) {
    const idx = Math.min(channelData.length - 1, Math.round(i * ratio));
    output[i] = channelData[idx] ?? 0;
  }
  return output;
}

export async function transcribeAudioWithBrowserWhisper(options: {
  audioSourceUrl: string;
  language: "vi" | "en";
  signal?: AbortSignal;
  onProgress?: (state: BrowserWhisperProgress) => void;
}): Promise<string> {
  const { audioSourceUrl, language, signal, onProgress } = options;
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  onProgress?.({ stage: "decoding" });
  const response = await fetch(audioSourceUrl, { signal });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const arrayBuffer = await response.arrayBuffer();
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  const pcmAudio = await decodeToMono16kFloat32(arrayBuffer);
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  const worker = getOrCreateWorker();
  const requestId = nextRequestId;
  nextRequestId += 1;

  return new Promise<string>((resolve, reject) => {
    const timeoutId = window.setTimeout(() => {
      pendingRequests.delete(requestId);
      reject(new Error("Whisper transcription timed out"));
    }, TRANSCRIBE_TIMEOUT_MS);

    const onAbort = () => {
      window.clearTimeout(timeoutId);
      pendingRequests.delete(requestId);
      reject(new DOMException("Aborted", "AbortError"));
    };

    if (signal) {
      if (signal.aborted) {
        window.clearTimeout(timeoutId);
        reject(new DOMException("Aborted", "AbortError"));
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }

    pendingRequests.set(requestId, {
      onProgress,
      resolve: (transcript) => {
        window.clearTimeout(timeoutId);
        signal?.removeEventListener("abort", onAbort);
        resolve(transcript);
      },
      reject: (error) => {
        window.clearTimeout(timeoutId);
        signal?.removeEventListener("abort", onAbort);
        reject(error);
      },
    });

    worker.postMessage(
      {
        id: requestId,
        audio: pcmAudio,
        language,
      },
      [pcmAudio.buffer],
    );
  });
}
