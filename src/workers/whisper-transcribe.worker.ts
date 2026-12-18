import {
  env,
  pipeline,
  type AutomaticSpeechRecognitionPipeline,
  type ProgressInfo,
} from "@huggingface/transformers";

const WHISPER_MODEL_ID = "Xenova/whisper-base";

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

async function getTranscriber(id: number): Promise<AsrCallable> {
  if (!pipelinePromise) {
    pipelinePromise = (
      pipeline as unknown as (
        task: "automatic-speech-recognition",
        model: string,
        options: Record<string, unknown>,
      ) => Promise<AsrCallable>
    )("automatic-speech-recognition", WHISPER_MODEL_ID, {
      dtype: "q8",
      device: "wasm",
      progress_callback: (info: ProgressInfo) => {
        activeProgressListener?.(info);
      },
    }).catch((err) => {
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
    self.postMessage({ id, type: "status", stage: "loading" });
    const transcriber = await getTranscriber(id);
    self.postMessage({ id, type: "status", stage: "transcribing" });

    const output = await transcriber(audio, {
      language: language === "en" ? "english" : "vietnamese",
      task: "transcribe",
      chunk_length_s: 30,
      stride_length_s: 5,
      return_timestamps: false,
    });

    const rawText = Array.isArray(output)
      ? output.map((item) => item?.text ?? "").join(" ")
      : output?.text ?? "";

    self.postMessage({
      id,
      type: "result",
      transcript: rawText.trim(),
    });
  } catch (err) {
    self.postMessage({
      id,
      type: "error",
      error: err instanceof Error ? err.message : String(err),
    });
  }
});
