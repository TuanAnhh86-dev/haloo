export type MessageFontSize = "small" | "medium" | "large";

export type AppSettings = {
  messageSoundEnabled: boolean;
  browserNotificationsEnabled: boolean;
  showNotificationPreview: boolean;
  sendOnEnter: boolean;
  messageFontSize: MessageFontSize;
};

export const DEFAULT_APP_SETTINGS: AppSettings = {
  messageSoundEnabled: true,
  browserNotificationsEnabled: false,
  showNotificationPreview: true,
  sendOnEnter: true,
  messageFontSize: "medium",
};

const STORAGE_KEY = "haloo.app-settings.v1";
const subscribers = new Set<() => void>();
let cachedSettings = DEFAULT_APP_SETTINGS;
let hasLoadedStorage = false;

function normalizeSettings(value: unknown): AppSettings {
  if (!value || typeof value !== "object") return DEFAULT_APP_SETTINGS;
  const candidate = value as Partial<AppSettings>;
  return {
    messageSoundEnabled: typeof candidate.messageSoundEnabled === "boolean"
      ? candidate.messageSoundEnabled
      : DEFAULT_APP_SETTINGS.messageSoundEnabled,
    browserNotificationsEnabled: typeof candidate.browserNotificationsEnabled === "boolean"
      ? candidate.browserNotificationsEnabled
      : DEFAULT_APP_SETTINGS.browserNotificationsEnabled,
    showNotificationPreview: typeof candidate.showNotificationPreview === "boolean"
      ? candidate.showNotificationPreview
      : DEFAULT_APP_SETTINGS.showNotificationPreview,
    sendOnEnter: typeof candidate.sendOnEnter === "boolean"
      ? candidate.sendOnEnter
      : DEFAULT_APP_SETTINGS.sendOnEnter,
    messageFontSize: candidate.messageFontSize === "small" || candidate.messageFontSize === "large"
      ? candidate.messageFontSize
      : "medium",
  };
}

function loadStoredSettings() {
  if (hasLoadedStorage || typeof window === "undefined") return cachedSettings;
  hasLoadedStorage = true;
  try {
    const storedValue = window.localStorage.getItem(STORAGE_KEY);
    if (storedValue) cachedSettings = normalizeSettings(JSON.parse(storedValue));
  } catch {
    // Keep the in-memory defaults when browser storage is unavailable or invalid.
  }
  return cachedSettings;
}

export function getAppSettingsSnapshot() {
  return loadStoredSettings();
}

export function getAppSettingsServerSnapshot() {
  return DEFAULT_APP_SETTINGS;
}

function notifySubscribers() {
  for (const subscriber of subscribers) subscriber();
}

function subscribeToAppSettings(subscriber: () => void) {
  subscribers.add(subscriber);
  const handleStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    hasLoadedStorage = false;
    loadStoredSettings();
    notifySubscribers();
  };
  window.addEventListener("storage", handleStorage);
  return () => {
    subscribers.delete(subscriber);
    window.removeEventListener("storage", handleStorage);
  };
}

export function subscribeToAppSettingsStore(subscriber: () => void) {
  return subscribeToAppSettings(subscriber);
}

export function updateAppSettings(patch: Partial<AppSettings>) {
  const nextSettings = normalizeSettings({ ...loadStoredSettings(), ...patch });
  cachedSettings = nextSettings;
  hasLoadedStorage = true;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(nextSettings));
  } catch {
    // Keep the setting active for this tab when browser storage is unavailable.
  }
  notifySubscribers();
  return nextSettings;
}
