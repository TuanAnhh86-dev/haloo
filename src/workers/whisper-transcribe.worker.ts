import {
  env,
  pipeline,
  type AutomaticSpeechRecognitionPipeline,
  type ProgressInfo,
} from "@huggingface/transformers";

const WHISPER_WEBGPU_MODEL_ID = "onnx-community/whisper-small";
const WHISPER_WASM_MODEL_ID = "Xenova/whisper-small";
const SINGLE_PASS_MAX_SAMPLES = 28 * 16_000;

env.allowRemoteModels = true;
env.allowLocalModels = false;
env.useBrowserCache = true;
env.useWasmCache = true;

type AsrCallable = AutomaticSpeechRecognitionPipeline &
  ((
    audio: Float32Array,
    options?: Record<string, unknown>,
  ) => Promise<{ text?: string } | Array<{ text?: string }>>);

let pipelinePromise: Promise<AsrCallable> | null = null;

type WorkerTranscribeRequest = {
  id: number;
  audio: Float32Array;
  language: "vi" | "en";
};

function reportProgress(id: number, info: ProgressInfo) {
  if (info.status === "progress_total" && typeof info.progress === "number") {
    self.postMessage({
      id,
      type: "progress",
      progress: Math.max(0, Math.min(100, Math.round(info.progress))),
    });
  } else if (
    info.status === "progress" &&
    typeof info.progress === "number" &&
    info.file?.includes("decoder")
  ) {
    self.postMessage({
      id,
      type: "progress",
      progress: Math.max(0, Math.min(100, Math.round(info.progress))),
    });
  } else if (info.status === "ready") {
    self.postMessage({ id, type: "status", stage: "transcribing" });
  }
}

let activeProgressListener: ((info: ProgressInfo) => void) | null = null;

async function detectWebGpuCapabilities(): Promise<{ supported: boolean; hasShaderF16: boolean }> {
  const nav = self.navigator as Navigator & {
    gpu?: { requestAdapter?: () => Promise<{ features?: Set<string> } | null> };
  };
  if (!nav?.gpu || typeof nav.gpu.requestAdapter !== "function") {
    return { supported: false, hasShaderF16: false };
  }
  try {
    const adapter = await nav.gpu.requestAdapter();
    if (!adapter) return { supported: false, hasShaderF16: false };
    return {
      supported: true,
      hasShaderF16: Boolean(adapter.features?.has("shader-f16")),
    };
  } catch {
    return { supported: false, hasShaderF16: false };
  }
}

function cleanWhisperArtifacts(text: string): string {
  return text
    .replace(/\[(?:BLANK_AUDIO|Music|Noise|Silence|Inaudible|Laughter|Applause)\]/gi, " ")
    .replace(/\((?:Music|Inaudible|Background noise)\)/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function getTranscriber(id: number): Promise<AsrCallable> {
  if (!pipelinePromise) {
    const createPipeline = pipeline as unknown as (
      task: "automatic-speech-recognition",
      model: string,
      options: Record<string, unknown>,
    ) => Promise<AsrCallable>;

    pipelinePromise = (async () => {
      const progress_callback = (info: ProgressInfo) => {
        activeProgressListener?.(info);
      };
      const gpuCaps = await detectWebGpuCapabilities();
      if (gpuCaps.supported) {
        try {
          return await createPipeline("automatic-speech-recognition", WHISPER_WEBGPU_MODEL_ID, {
            dtype: {
              encoder_model: gpuCaps.hasShaderF16 ? "fp16" : "q4",
              decoder_model_merged: "q4",
            },
            device: "webgpu",
            progress_callback,
          });
        } catch {
          // Fall back seamlessly to quantized WASM if WebGPU backend/shader fails on device.
        }
      }
      return await createPipeline("automatic-speech-recognition", WHISPER_WASM_MODEL_ID, {
        dtype: "q8",
        device: "wasm",
        progress_callback,
      });
    })().catch((err) => {
      pipelinePromise = null;
      throw err;
    });
  }
  activeProgressListener = (info) => reportProgress(id, info);
  return pipelinePromise;
}

self.addEventListener("message", async (event: MessageEvent<WorkerTranscribeRequest>) => {
  const { id, audio, language } = event.data;
  try {
    if (!audio || audio.length === 0) {
      self.postMessage({ id, type: "result", transcript: "" });
      return;
    }

    self.postMessage({ id, type: "status", stage: "loading" });
    const transcriber = await getTranscriber(id);
    self.postMessage({ id, type: "status", stage: "transcribing" });

    const useChunking = audio.length > SINGLE_PASS_MAX_SAMPLES;
    const output = await transcriber(audio, {
      language: language === "en" ? "english" : "vietnamese",
      task: "transcribe",
      return_timestamps: false,
      condition_on_previous_text: false,
      no_repeat_ngram_size: 3,
      repetition_penalty: 1.15,
      ...(useChunking ? { chunk_length_s: 28, stride_length_s: 4 } : {}),
    });

    const rawText = Array.isArray(output)
      ? output.map((item) => item?.text ?? "").join(" ")
      : output?.text ?? "";

    self.postMessage({
      id,
      type: "result",
      transcript: cleanWhisperArtifacts(rawText),
    });
  } catch (err) {
    self.postMessage({
      id,
      type: "error",
      error: err instanceof Error ? err.message : String(err),
    });
  }
});
