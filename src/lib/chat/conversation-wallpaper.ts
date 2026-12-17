export const MAX_WALLPAPER_SOURCE_BYTES = 20 * 1024 * 1024;
const MAX_WALLPAPER_EXPORT_LONG_EDGE = 1920;
const WALLPAPER_FALLBACK_STORAGE_KEY = "haloo.conversation-wallpapers.v1";

export type NormalizedCropRect = {
  x: number;
  y: number;
  w: number;
  h: number;
};

type LocalWallpaperStore = Record<string, string | null>;

function readLocalWallpaperStore(): LocalWallpaperStore {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(WALLPAPER_FALLBACK_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as LocalWallpaperStore;
  } catch {
    return {};
  }
}

function makeWallpaperStoreKey(userId: string, conversationId: string): string {
  return `${userId}:${conversationId}`;
}

export function getLocalConversationWallpaperPath(
  userId: string,
  conversationId: string,
): string | null | undefined {
  const store = readLocalWallpaperStore();
  const key = makeWallpaperStoreKey(userId, conversationId);
  if (!Object.prototype.hasOwnProperty.call(store, key)) return undefined;
  const val = store[key];
  return typeof val === "string" && val.length > 0 ? val : null;
}

export function setLocalConversationWallpaperPath(
  userId: string,
  conversationId: string,
  wallpaperPath: string | null,
) {
  if (typeof window === "undefined") return;
  try {
    const store = readLocalWallpaperStore();
    const key = makeWallpaperStoreKey(userId, conversationId);
    if (wallpaperPath === null) {
      delete store[key];
    } else {
      store[key] = wallpaperPath;
    }
    window.localStorage.setItem(WALLPAPER_FALLBACK_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota / privacy mode failures.
  }
}

export function computeInitialWallpaperCrop(
  naturalWidth: number,
  naturalHeight: number,
  targetAspectRatio: number,
): NormalizedCropRect {
  const safeRatio = Math.min(2.4, Math.max(0.4, targetAspectRatio || 1.4));
  const imageRatio = naturalWidth / Math.max(1, naturalHeight);

  let w = 1;
  let h = 1;
  if (imageRatio > safeRatio) {
    // Image is wider than the conversation container
    h = 1;
    w = safeRatio / imageRatio;
  } else if (imageRatio < safeRatio) {
    // Image is taller than the conversation container
    w = 1;
    h = imageRatio / safeRatio;
  }

  w = Math.min(1, Math.max(0.2, w));
  h = Math.min(1, Math.max(0.2, h));

  return {
    x: (1 - w) / 2,
    y: (1 - h) / 2,
    w,
    h,
  };
}

export async function exportCroppedWallpaperFile(
  image: HTMLImageElement,
  crop: NormalizedCropRect,
  originalName: string,
): Promise<File> {
  const natW = Math.max(1, image.naturalWidth);
  const natH = Math.max(1, image.naturalHeight);
  const sx = Math.max(0, Math.min(natW - 1, Math.round(crop.x * natW)));
  const sy = Math.max(0, Math.min(natH - 1, Math.round(crop.y * natH)));
  const sw = Math.max(1, Math.min(natW - sx, Math.round(crop.w * natW)));
  const sh = Math.max(1, Math.min(natH - sy, Math.round(crop.h * natH)));

  const scale = Math.min(1, MAX_WALLPAPER_EXPORT_LONG_EDGE / Math.max(sw, sh));
  const targetWidth = Math.max(1, Math.round(sw * scale));
  const targetHeight = Math.max(1, Math.round(sh * scale));

  const canvas = document.createElement("canvas");
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Trình duyệt không hỗ trợ xử lý ảnh.");
  }

  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, sx, sy, sw, sh, 0, 0, targetWidth, targetHeight);

  const exportMimeCandidates = ["image/webp", "image/jpeg"] as const;
  let blob: Blob | null = null;
  let mimeType = "image/jpeg";

  for (const candidate of exportMimeCandidates) {
    const encoded = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((result) => resolve(result), candidate, 0.88);
    });
    if (encoded && encoded.size > 0) {
      blob = encoded;
      mimeType = encoded.type || candidate;
      break;
    }
  }

  if (!blob) {
    throw new Error("Không thể xuất ảnh nền đã chọn.");
  }

  const baseName = originalName.replace(/\.[^/.]+$/, "") || "wallpaper";
  const ext = mimeType === "image/webp" ? "webp" : "jpg";
  return new File([blob], `${baseName}-wallpaper.${ext}`, { type: mimeType });
}
