"use client";

import { createContext, useCallback, useContext, useLayoutEffect, useSyncExternalStore } from "react";

export type AppTheme = "dark" | "light";

const ThemeContext = createContext<{ theme: AppTheme; setTheme: (theme: AppTheme) => void } | null>(null);
const THEME_STORAGE_KEY = "haloo-theme";
const SERVER_THEME_SNAPSHOT = "pending:dark";
const themeSubscribers = new Set<() => void>();
let sessionTheme: AppTheme | null = null;

function applyTheme(theme: AppTheme) {
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
}

function getThemeSnapshot() {
  try {
    const storedTheme = sessionTheme ?? (window.localStorage.getItem(THEME_STORAGE_KEY) === "light" ? "light" : "dark");
    return `ready:${storedTheme}`;
  } catch {
    return `ready:${sessionTheme ?? "dark"}`;
  }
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
  return () => {
    themeSubscribers.delete(listener);
    window.removeEventListener("storage", handleStorage);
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
  const theme: AppTheme = themeSnapshot.endsWith(":light") ? "light" : "dark";

  useLayoutEffect(() => {
    if (!isInitialized) return;
    applyTheme(theme);
  }, [isInitialized, theme]);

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

  return <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>;
}

export function useAppTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("useAppTheme must be used within ThemeProvider");
  return context;
}
