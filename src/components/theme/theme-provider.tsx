"use client";

import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useSyncExternalStore,
} from "react";
import {
  DEFAULT_APP_THEME,
  DEFAULT_CHAT_PATTERN,
  PATTERN_STORAGE_KEY,
  THEME_STORAGE_KEY,
  getThemeColorScheme,
  getThemeOption,
  normalizeAppTheme,
  normalizeChatPattern,
  type AppThemeId,
  type ChatPatternId,
  type ThemeColorScheme,
} from "@/lib/theme/themes";

type ThemeContextValue = {
  theme: AppThemeId;
  colorScheme: ThemeColorScheme;
  resolvedTheme: ThemeColorScheme;
  pattern: ChatPatternId;
  setTheme: (theme: AppThemeId) => void;
  setPattern: (pattern: ChatPatternId) => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);
const SERVER_SNAPSHOT = `pending:${DEFAULT_APP_THEME}:${DEFAULT_CHAT_PATTERN}:light`;
const themeSubscribers = new Set<() => void>();
let sessionTheme: AppThemeId | null = null;
let sessionPattern: ChatPatternId | null = null;

function prefersDarkMode(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function getStoredTheme(): AppThemeId {
  if (sessionTheme) return sessionTheme;
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    return normalizeAppTheme(raw, prefersDarkMode());
  } catch {
    return DEFAULT_APP_THEME;
  }
}

function getStoredPattern(): ChatPatternId {
  if (sessionPattern) return sessionPattern;
  try {
    const raw = window.localStorage.getItem(PATTERN_STORAGE_KEY);
    return normalizeChatPattern(raw);
  } catch {
    return DEFAULT_CHAT_PATTERN;
  }
}

function applyThemeAndPattern(theme: AppThemeId, pattern: ChatPatternId) {
  const colorScheme = getThemeColorScheme(theme);
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.dataset.colorScheme = colorScheme;
  root.dataset.pattern = pattern;
  root.style.colorScheme = colorScheme;

  const metaThemeColor = document.querySelector('meta[name="theme-color"]');
  if (metaThemeColor) {
    metaThemeColor.setAttribute("content", getThemeOption(theme).preview.sidebar);
  }
}

function getThemeSnapshot() {
  const theme = getStoredTheme();
  const pattern = getStoredPattern();
  const scheme = getThemeColorScheme(theme);
  return `ready:${theme}:${pattern}:${scheme}`;
}

function subscribeToTheme(listener: () => void) {
  themeSubscribers.add(listener);
  const handleStorage = (event: StorageEvent) => {
    if (event.key === THEME_STORAGE_KEY || event.key === PATTERN_STORAGE_KEY || event.key === null) {
      sessionTheme = null;
      sessionPattern = null;
      listener();
    }
  };
  window.addEventListener("storage", handleStorage);
  return () => {
    themeSubscribers.delete(listener);
    window.removeEventListener("storage", handleStorage);
  };
}

function notifyThemeSubscribers() {
  themeSubscribers.forEach((listener) => listener());
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const snapshot = useSyncExternalStore(
    subscribeToTheme,
    getThemeSnapshot,
    () => SERVER_SNAPSHOT,
  );
  const isInitialized = snapshot.startsWith("ready:");
  const [, storedTheme, storedPattern, storedScheme] = snapshot.split(":");
  const theme: AppThemeId = isInitialized ? normalizeAppTheme(storedTheme) : DEFAULT_APP_THEME;
  const pattern: ChatPatternId = isInitialized
    ? normalizeChatPattern(storedPattern)
    : DEFAULT_CHAT_PATTERN;
  const colorScheme: ThemeColorScheme = storedScheme === "dark" ? "dark" : "light";

  useLayoutEffect(() => {
    if (!isInitialized) return;
    applyThemeAndPattern(theme, pattern);
  }, [isInitialized, pattern, theme]);

  const setTheme = useCallback((nextTheme: AppThemeId) => {
    const normalized = normalizeAppTheme(nextTheme);
    sessionTheme = normalized;
    applyThemeAndPattern(normalized, getStoredPattern());
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, normalized);
    } catch {
      // Keep active in session when storage is unavailable.
    }
    notifyThemeSubscribers();
  }, []);

  const setPattern = useCallback((nextPattern: ChatPatternId) => {
    const normalized = normalizeChatPattern(nextPattern);
    sessionPattern = normalized;
    applyThemeAndPattern(getStoredTheme(), normalized);
    try {
      window.localStorage.setItem(PATTERN_STORAGE_KEY, normalized);
    } catch {
      // Keep active in session when storage is unavailable.
    }
    notifyThemeSubscribers();
  }, []);

  return (
    <ThemeContext.Provider
      value={{
        theme,
        colorScheme,
        resolvedTheme: colorScheme,
        pattern,
        setTheme,
        setPattern,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function syncAppThemeFromRemote(remotePreference: "dark" | "light" | "system" | AppThemeId) {
  if (typeof window === "undefined") return;
  const current = getStoredTheme();
  const currentScheme = getThemeColorScheme(current);
  let targetTheme: AppThemeId = current;

  if (remotePreference === "dark") {
    targetTheme = currentScheme === "dark" ? current : "cozy-espresso";
  } else if (remotePreference === "light") {
    targetTheme = currentScheme === "light" ? current : "warm-paper";
  } else if (remotePreference === "system") {
    const rawStored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (!rawStored) {
      targetTheme = prefersDarkMode() ? "cozy-espresso" : "warm-paper";
    }
  } else {
    targetTheme = normalizeAppTheme(remotePreference);
  }

  if (targetTheme === current && sessionTheme === targetTheme) return;
  sessionTheme = targetTheme;
  applyThemeAndPattern(targetTheme, getStoredPattern());
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, targetTheme);
  } catch {
    // Ignore storage errors in private mode.
  }
  notifyThemeSubscribers();
}

export function useAppTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("useAppTheme must be used within ThemeProvider");
  return context;
}
