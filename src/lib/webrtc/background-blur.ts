export interface VideoBackgroundBlurProcessor {
  readonly outputTrack: MediaStreamTrack;
  updateSourceTrack: (nextRawTrack: MediaStreamTrack) => void;
  dispose: () => void;
}

const TARGET_FPS = 24;
const FRAME_INTERVAL_MS = Math.round(1000 / TARGET_FPS);
const DEFAULT_WIDTH = 640;
const DEFAULT_HEIGHT = 480;

export function supportsVideoBackgroundBlur(): boolean {
  if (
    typeof window === "undefined" ||
    typeof document === "undefined" ||
    typeof HTMLCanvasElement === "undefined"
  ) {
    return false;
  }
  return typeof HTMLCanvasElement.prototype.captureStream === "function";
}

function resolveInitialDimensions(track: MediaStreamTrack): { width: number; height: number } {
  const settings = typeof track.getSettings === "function" ? track.getSettings() : {};
  const rawW = typeof settings.width === "number" && settings.width > 0 ? settings.width : DEFAULT_WIDTH;
  const rawH = typeof settings.height === "number" && settings.height > 0 ? settings.height : DEFAULT_HEIGHT;
  // Cap canvas dimensions slightly so real-time 2D blur stays crisp without taxing low-end CPUs
  const maxDimension = 960;
  const longestSide = Math.max(rawW, rawH);
  if (longestSide <= maxDimension) {
    return { width: rawW, height: rawH };
  }
  const scale = maxDimension / longestSide;
  return {
    width: Math.max(2, Math.round((rawW * scale) / 2) * 2),
    height: Math.max(2, Math.round((rawH * scale) / 2) * 2),
  };
}

export function createVideoBackgroundBlurProcessor(
  rawTrack: MediaStreamTrack,
): VideoBackgroundBlurProcessor {
  if (!supportsVideoBackgroundBlur()) {
    throw new Error("Video background blur is not supported in this browser");
  }

  const initialSize = resolveInitialDimensions(rawTrack);
  const outputCanvas = document.createElement("canvas");
  outputCanvas.width = initialSize.width;
  outputCanvas.height = initialSize.height;

  const sharpCanvas = document.createElement("canvas");
  sharpCanvas.width = initialSize.width;
  sharpCanvas.height = initialSize.height;

  const downscaleCanvas = document.createElement("canvas");
  downscaleCanvas.width = Math.max(24, Math.round(initialSize.width / 14));
  downscaleCanvas.height = Math.max(18, Math.round(initialSize.height / 14));

  const outputCtx = outputCanvas.getContext("2d", { alpha: false });
  const sharpCtx = sharpCanvas.getContext("2d");
  const downscaleCtx = downscaleCanvas.getContext("2d", { alpha: false });

  if (!outputCtx || !sharpCtx) {
    throw new Error("Unable to initialize canvas 2D contexts for background blur");
  }

  const supportsCtxFilter =
    typeof CanvasRenderingContext2D !== "undefined" &&
    "filter" in CanvasRenderingContext2D.prototype;

  const sourceVideo = document.createElement("video");
  sourceVideo.muted = true;
  sourceVideo.playsInline = true;
  sourceVideo.autoplay = true;

  let disposed = false;
  let currentRawTrack = rawTrack;
  let timerId: number | null = null;

  const syncCanvasDimensions = () => {
    const videoW = sourceVideo.videoWidth;
    const videoH = sourceVideo.videoHeight;
    if (!videoW || !videoH) return;

    const maxDimension = 960;
    const longestSide = Math.max(videoW, videoH);
    const scale = longestSide > maxDimension ? maxDimension / longestSide : 1;
    const targetW = Math.max(2, Math.round((videoW * scale) / 2) * 2);
    const targetH = Math.max(2, Math.round((videoH * scale) / 2) * 2);

    if (outputCanvas.width !== targetW || outputCanvas.height !== targetH) {
      outputCanvas.width = targetW;
      outputCanvas.height = targetH;
      sharpCanvas.width = targetW;
      sharpCanvas.height = targetH;
      downscaleCanvas.width = Math.max(24, Math.round(targetW / 14));
      downscaleCanvas.height = Math.max(18, Math.round(targetH / 14));
    }
  };

  const renderFrame = () => {
    if (disposed) return;
    if (
      sourceVideo.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
      sourceVideo.videoWidth === 0 ||
      sourceVideo.videoHeight === 0
    ) {
      return;
    }

    syncCanvasDimensions();
    const width = outputCanvas.width;
    const height = outputCanvas.height;

    // 1. Render blurred background layer across the full frame (slight overscan avoids transparent fringe)
    outputCtx.save();
    const overscan = 1.05;
    const drawW = width * overscan;
    const drawH = height * overscan;
    const drawX = (width - drawW) / 2;
    const drawY = (height - drawH) / 2;

    if (supportsCtxFilter) {
      outputCtx.filter = "blur(12px)";
      outputCtx.drawImage(sourceVideo, drawX, drawY, drawW, drawH);
    } else if (downscaleCtx) {
      downscaleCtx.drawImage(sourceVideo, 0, 0, downscaleCanvas.width, downscaleCanvas.height);
      outputCtx.imageSmoothingEnabled = true;
      outputCtx.imageSmoothingQuality = "high";
      outputCtx.drawImage(downscaleCanvas, drawX, drawY, drawW, drawH);
    } else {
      outputCtx.drawImage(sourceVideo, 0, 0, width, height);
    }
    outputCtx.restore();

    // 2. Render crisp centered portrait cutout with soft radial feathered mask
    sharpCtx.save();
    sharpCtx.globalCompositeOperation = "source-over";
    sharpCtx.clearRect(0, 0, width, height);
    sharpCtx.drawImage(sourceVideo, 0, 0, width, height);

    sharpCtx.globalCompositeOperation = "destination-in";
    sharpCtx.translate(width * 0.5, height * 0.48);
    sharpCtx.scale(width * 0.38, height * 0.48);

    const maskGradient = sharpCtx.createRadialGradient(0, 0, 0.28, 0, 0, 1);
    maskGradient.addColorStop(0, "rgba(0, 0, 0, 1)");
    maskGradient.addColorStop(0.55, "rgba(0, 0, 0, 0.98)");
    maskGradient.addColorStop(0.82, "rgba(0, 0, 0, 0.48)");
    maskGradient.addColorStop(1, "rgba(0, 0, 0, 0)");

    sharpCtx.fillStyle = maskGradient;
    sharpCtx.fillRect(-1.5, -1.5, 3, 3);
    sharpCtx.restore();

    // 3. Composite foreground cutout onto blurred background
    outputCtx.drawImage(sharpCanvas, 0, 0, width, height);
  };

  const attachSourceTrack = (nextTrack: MediaStreamTrack) => {
    currentRawTrack = nextTrack;
    sourceVideo.srcObject = new MediaStream([nextTrack]);
    void sourceVideo.play().catch(() => {});
  };

  const handleLoadedMetadata = () => {
    if (disposed) return;
    syncCanvasDimensions();
    renderFrame();
  };

  sourceVideo.addEventListener("loadedmetadata", handleLoadedMetadata);
  attachSourceTrack(currentRawTrack);

  // Paint initial neutral background so captureStream emits an active video track immediately
  outputCtx.fillStyle = "#131314";
  outputCtx.fillRect(0, 0, outputCanvas.width, outputCanvas.height);

  const capturedStream = outputCanvas.captureStream(TARGET_FPS);
  const outputTrack = capturedStream.getVideoTracks()[0];
  if (!outputTrack) {
    sourceVideo.removeEventListener("loadedmetadata", handleLoadedMetadata);
    sourceVideo.srcObject = null;
    throw new Error("Canvas captureStream did not return a video track");
  }

  timerId = window.setInterval(renderFrame, FRAME_INTERVAL_MS);

  return {
    outputTrack,
    updateSourceTrack: (nextRawTrack: MediaStreamTrack) => {
      if (disposed || nextRawTrack === currentRawTrack) return;
      attachSourceTrack(nextRawTrack);
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      if (timerId !== null) {
        window.clearInterval(timerId);
        timerId = null;
      }
      sourceVideo.removeEventListener("loadedmetadata", handleLoadedMetadata);
      try {
        sourceVideo.pause();
      } catch {
        // Ignore pause cleanup errors
      }
      sourceVideo.srcObject = null;
      try {
        outputTrack.stop();
      } catch {
        // Ignore track stop errors
      }
    },
  };
}
