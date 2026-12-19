const TARGET_SAMPLE_RATE = 16_000;
const MODEL_LOAD_TIMEOUT_MS = 150_000;
const TRANSCRIBE_RUN_TIMEOUT_MS = 75_000;
const SPEECH_SILENCE_THRESHOLD = 0.008;
const SPEECH_PADDING_SAMPLES = Math.round(TARGET_SAMPLE_RATE * 0.16);
const MIN_AUDIO_RMS = 0.0015;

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
    return preprocessAudioForWhisper(new Float32Array(rendered.getChannelData(0)));
  }

  const rawMono = (() => {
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
  })();

  return preprocessAudioForWhisper(rawMono);
}

function preprocessAudioForWhisper(samples: Float32Array): Float32Array {
  if (samples.length === 0) return samples;

  // Remove DC offset
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) {
    sum += samples[i];
  }
  const mean = sum / samples.length;

  let peak = 0;
  let sumSq = 0;
  const centered = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    const v = samples[i] - mean;
    centered[i] = v;
    const abs = Math.abs(v);
    if (abs > peak) peak = abs;
    sumSq += v * v;
  }

  const rms = Math.sqrt(sumSq / samples.length);
  if (rms < MIN_AUDIO_RMS || peak < 0.004) {
    return new Float32Array(0);
  }

  // Normalize amplitude gently so quiet mobile recordings keep clear consonants/tones
  const targetPeak = 0.78;
  const gain = Math.min(12, Math.max(1, targetPeak / peak));
  for (let i = 0; i < centered.length; i += 1) {
    centered[i] = Math.max(-1, Math.min(1, centered[i] * gain));
  }

  // Trim leading and trailing silence to stop Whisper hallucinations on room hiss
  let start = 0;
  while (start < centered.length && Math.abs(centered[start]) < SPEECH_SILENCE_THRESHOLD) {
    start += 1;
  }
  let end = centered.length - 1;
  while (end > start && Math.abs(centered[end]) < SPEECH_SILENCE_THRESHOLD) {
    end -= 1;
  }

  if (end <= start) return new Float32Array(0);

  const paddedStart = Math.max(0, start - SPEECH_PADDING_SAMPLES);
  const paddedEnd = Math.min(centered.length, end + 1 + SPEECH_PADDING_SAMPLES);
  return centered.slice(paddedStart, paddedEnd);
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
  if (pcmAudio.length === 0) {
    return "";
  }

  const worker = getOrCreateWorker();
  const requestId = nextRequestId;
  nextRequestId += 1;

  return new Promise<string>((resolve, reject) => {
    let timeoutId = window.setTimeout(() => {
      pendingRequests.delete(requestId);
      reject(new Error("Whisper model load timed out"));
    }, MODEL_LOAD_TIMEOUT_MS);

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
      onProgress: (state) => {
        if (state.stage === "transcribing") {
          window.clearTimeout(timeoutId);
          timeoutId = window.setTimeout(() => {
            pendingRequests.delete(requestId);
            reject(new Error("Whisper transcription timed out"));
          }, TRANSCRIBE_RUN_TIMEOUT_MS);
        }
        onProgress?.(state);
      },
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
