"use client";

import { createContext, useCallback, useContext, useLayoutEffect, useSyncExternalStore } from "react";

export type AppTheme = "dark" | "light" | "system";

const ThemeContext = createContext<{ theme: AppTheme; resolvedTheme: "dark" | "light"; setTheme: (theme: AppTheme) => void } | null>(null);
const THEME_STORAGE_KEY = "haloo-theme";
const SERVER_THEME_SNAPSHOT = "pending:dark";
const themeSubscribers = new Set<() => void>();
let sessionTheme: AppTheme | null = null;

function readTheme(value: string | null): AppTheme {
  return value === "light" || value === "dark" || value === "system" ? value : "system";
}

function getStoredTheme() {
  try {
    return sessionTheme ?? readTheme(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return sessionTheme ?? "system";
  }
}

function resolveTheme(theme: AppTheme): "dark" | "light" {
  if (theme !== "system") return theme;
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

function applyTheme(theme: AppTheme) {
  const resolvedTheme = resolveTheme(theme);
  document.documentElement.dataset.theme = resolvedTheme;
  document.documentElement.dataset.themePreference = theme;
  document.documentElement.style.colorScheme = resolvedTheme;
}

function getThemeSnapshot() {
  const storedTheme = getStoredTheme();
  return `ready:${storedTheme}:${resolveTheme(storedTheme)}`;
}

function subscribeToTheme(listener: () => void) {
  themeSubscribers.add(listener);
  const handleStorage = (event: StorageEvent) => {
    if (event.key === THEME_STORAGE_KEY || event.key === null) {
      sessionTheme = null;
      listener();
    }
  };
  window.addEventListener("storage", handleStorage);
  const media = window.matchMedia("(prefers-color-scheme: light)");
  const handleSystemTheme = () => {
    if (getStoredTheme() === "system") listener();
  };
  media.addEventListener("change", handleSystemTheme);
  return () => {
    themeSubscribers.delete(listener);
    window.removeEventListener("storage", handleStorage);
    media.removeEventListener("change", handleSystemTheme);
  };
}

function notifyThemeSubscribers() {
  themeSubscribers.forEach((listener) => listener());
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const themeSnapshot = useSyncExternalStore(
    subscribeToTheme,
    getThemeSnapshot,
    () => SERVER_THEME_SNAPSHOT,
  );
  const isInitialized = themeSnapshot.startsWith("ready:");
  const [, storedTheme, resolvedValue] = themeSnapshot.split(":");
  const theme = isInitialized ? readTheme(storedTheme) : "system";
  const resolvedTheme: "dark" | "light" = resolvedValue === "light" ? "light" : "dark";

  useLayoutEffect(() => {
    if (!isInitialized) return;
    applyTheme(theme);
  }, [isInitialized, resolvedTheme, theme]);

  const setTheme = useCallback((nextTheme: AppTheme) => {
    sessionTheme = nextTheme;
    applyTheme(nextTheme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
    } catch {
      // Keep the selected theme for this session when storage is unavailable.
    }
    notifyThemeSubscribers();
  }, []);

  return <ThemeContext.Provider value={{ theme, resolvedTheme, setTheme }}>{children}</ThemeContext.Provider>;
}

export function syncAppThemeFromRemote(nextTheme: AppTheme) {
  if (typeof window === "undefined") return;
  sessionTheme = nextTheme;
  applyTheme(nextTheme);
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
  } catch {
    // Ignore storage errors in private mode.
  }
  for (const subscriber of themeSubscribers) subscriber();
}

export function useAppTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("useAppTheme must be used within ThemeProvider");
  return context;
}
