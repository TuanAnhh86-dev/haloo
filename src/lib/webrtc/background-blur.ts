export interface VideoBackgroundBlurProcessor {
  readonly outputTrack: MediaStreamTrack;
  readonly ready: Promise<void>;
  updateSourceTrack: (nextRawTrack: MediaStreamTrack) => void;
  dispose: () => void;
}

type SelfieSegmentationResults = {
  image: CanvasImageSource;
  segmentationMask: CanvasImageSource;
};

type SelfieSegmentationModel = {
  initialize: () => Promise<void>;
  setOptions: (options: { modelSelection: number; selfieMode: boolean }) => void;
  onResults: (callback: (results: SelfieSegmentationResults) => void) => void;
  send: (input: { image: HTMLVideoElement }) => Promise<void>;
  close: () => Promise<void>;
};

type MediaPipeWindow = Window & {
  SelfieSegmentation?: new (config: { locateFile: (file: string) => string }) => SelfieSegmentationModel;
  __halooSelfieSegmentationLoader?: Promise<void>;
};

const TARGET_FPS = 24;
const DEFAULT_WIDTH = 640;
const DEFAULT_HEIGHT = 480;
const ASSET_BASE = "/mediapipe/selfie_segmentation/";

function loadSelfieSegmentationScript(): Promise<void> {
  const mediaPipeWindow = window as MediaPipeWindow;
  if (mediaPipeWindow.SelfieSegmentation) return Promise.resolve();
  if (mediaPipeWindow.__halooSelfieSegmentationLoader) {
    return mediaPipeWindow.__halooSelfieSegmentationLoader;
  }

  mediaPipeWindow.__halooSelfieSegmentationLoader = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = `${ASSET_BASE}selfie_segmentation.js`;
    script.async = true;
    script.onload = () => mediaPipeWindow.SelfieSegmentation
      ? resolve()
      : reject(new Error("Không tải được mô hình làm mờ nền."));
    script.onerror = () => reject(new Error("Không tải được mô hình làm mờ nền."));
    document.head.append(script);
  });
  return mediaPipeWindow.__halooSelfieSegmentationLoader;
}

export function supportsVideoBackgroundBlur(): boolean {
  return typeof window !== "undefined" &&
    typeof document !== "undefined" &&
    typeof HTMLCanvasElement !== "undefined" &&
    typeof HTMLCanvasElement.prototype.captureStream === "function";
}

function resolveInitialDimensions(track: MediaStreamTrack): { width: number; height: number } {
  const settings = typeof track.getSettings === "function" ? track.getSettings() : {};
  const rawW = typeof settings.width === "number" && settings.width > 0 ? settings.width : DEFAULT_WIDTH;
  const rawH = typeof settings.height === "number" && settings.height > 0 ? settings.height : DEFAULT_HEIGHT;
  const maxDimension = 1280;
  const longestSide = Math.max(rawW, rawH);
  if (longestSide <= maxDimension) return { width: rawW, height: rawH };
  const scale = maxDimension / longestSide;
  return {
    width: Math.max(2, Math.round((rawW * scale) / 2) * 2),
    height: Math.max(2, Math.round((rawH * scale) / 2) * 2),
  };
}

export function createVideoBackgroundBlurProcessor(
  rawTrack: MediaStreamTrack,
): VideoBackgroundBlurProcessor {
  if (!supportsVideoBackgroundBlur()) throw new Error("Làm mờ nền không được trình duyệt này hỗ trợ.");

  const initialSize = resolveInitialDimensions(rawTrack);
  const outputCanvas = document.createElement("canvas");
  outputCanvas.width = initialSize.width;
  outputCanvas.height = initialSize.height;
  const foregroundCanvas = document.createElement("canvas");
  foregroundCanvas.width = initialSize.width;
  foregroundCanvas.height = initialSize.height;
  const maskCanvas = document.createElement("canvas");
  maskCanvas.width = initialSize.width;
  maskCanvas.height = initialSize.height;

  const outputCtx = outputCanvas.getContext("2d", { alpha: false });
  const foregroundCtx = foregroundCanvas.getContext("2d");
  const maskCtx = maskCanvas.getContext("2d");
  if (!outputCtx || !foregroundCtx || !maskCtx) {
    throw new Error("Không khởi tạo được xử lý hình ảnh cho chế độ làm mờ nền.");
  }

  const sourceVideo = document.createElement("video");
  sourceVideo.muted = true;
  sourceVideo.playsInline = true;
  sourceVideo.autoplay = true;

  let disposed = false;
  let currentRawTrack = rawTrack;
  let model: SelfieSegmentationModel | null = null;
  let frameRequestId: number | null = null;
  let isProcessingFrame = false;
  let lastFrameAt = 0;

  const syncCanvasDimensions = () => {
    const videoW = sourceVideo.videoWidth;
    const videoH = sourceVideo.videoHeight;
    if (!videoW || !videoH) return;
    const longestSide = Math.max(videoW, videoH);
    const scale = longestSide > 1280 ? 1280 / longestSide : 1;
    const width = Math.max(2, Math.round((videoW * scale) / 2) * 2);
    const height = Math.max(2, Math.round((videoH * scale) / 2) * 2);
    for (const canvas of [outputCanvas, foregroundCanvas, maskCanvas]) {
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
    }
  };

  const renderSegmentedFrame = (results: SelfieSegmentationResults) => {
    if (disposed || !sourceVideo.videoWidth || !sourceVideo.videoHeight) return;
    syncCanvasDimensions();
    const width = outputCanvas.width;
    const height = outputCanvas.height;

    outputCtx.save();
    outputCtx.filter = "blur(20px)";
    outputCtx.drawImage(sourceVideo, -12, -12, width + 24, height + 24);
    outputCtx.restore();

    maskCtx.save();
    maskCtx.clearRect(0, 0, width, height);
    maskCtx.filter = "blur(2px)";
    maskCtx.drawImage(results.segmentationMask, 0, 0, width, height);
    maskCtx.restore();

    foregroundCtx.save();
    foregroundCtx.clearRect(0, 0, width, height);
    foregroundCtx.drawImage(results.image, 0, 0, width, height);
    foregroundCtx.globalCompositeOperation = "destination-in";
    foregroundCtx.drawImage(maskCanvas, 0, 0, width, height);
    foregroundCtx.restore();

    outputCtx.drawImage(foregroundCanvas, 0, 0, width, height);
  };

  const attachSourceTrack = (nextTrack: MediaStreamTrack) => {
    currentRawTrack = nextTrack;
    sourceVideo.srcObject = new MediaStream([nextTrack]);
    void sourceVideo.play().catch(() => {});
  };

  attachSourceTrack(rawTrack);
  outputCtx.fillStyle = "#131314";
  outputCtx.fillRect(0, 0, outputCanvas.width, outputCanvas.height);
  const outputTrack = outputCanvas.captureStream(TARGET_FPS).getVideoTracks()[0];
  if (!outputTrack) throw new Error("Không tạo được video đã xử lý.");

  const ready = (async () => {
    await loadSelfieSegmentationScript();
    if (disposed) throw new Error("Đã hủy khởi tạo làm mờ nền.");
    const MediaPipeSelfieSegmentation = (window as MediaPipeWindow).SelfieSegmentation;
    if (!MediaPipeSelfieSegmentation) throw new Error("Không tải được mô hình làm mờ nền.");
    const instance = new MediaPipeSelfieSegmentation({ locateFile: (file) => `${ASSET_BASE}${file}` });
    instance.setOptions({ modelSelection: 1, selfieMode: false });
    instance.onResults(renderSegmentedFrame);
    await instance.initialize();
    if (disposed) {
      await instance.close();
      throw new Error("Đã hủy khởi tạo làm mờ nền.");
    }
    model = instance;

    const processFrames = (timestamp: number) => {
      if (disposed) return;
      frameRequestId = window.requestAnimationFrame(processFrames);
      if (
        isProcessingFrame ||
        timestamp - lastFrameAt < 1000 / TARGET_FPS ||
        sourceVideo.readyState < HTMLMediaElement.HAVE_CURRENT_DATA
      ) return;
      isProcessingFrame = true;
      lastFrameAt = timestamp;
      void instance.send({ image: sourceVideo }).catch(() => {}).finally(() => {
        isProcessingFrame = false;
      });
    };
    frameRequestId = window.requestAnimationFrame(processFrames);
  })();

  return {
    outputTrack,
    ready,
    updateSourceTrack: (nextRawTrack) => {
      if (!disposed && nextRawTrack !== currentRawTrack) attachSourceTrack(nextRawTrack);
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      if (frameRequestId !== null) window.cancelAnimationFrame(frameRequestId);
      sourceVideo.pause();
      sourceVideo.srcObject = null;
      void model?.close().catch(() => {});
      outputTrack.stop();
    },
  };
}
