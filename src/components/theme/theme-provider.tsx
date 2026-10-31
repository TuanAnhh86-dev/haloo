"use client";

import { createContext, useCallback, useContext, useLayoutEffect, useState } from "react";

export type AppTheme = "dark" | "light";

const ThemeContext = createContext<{ theme: AppTheme; setTheme: (theme: AppTheme) => void } | null>(null);

function applyTheme(theme: AppTheme) {
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<AppTheme>(() =>
    typeof window !== "undefined" && window.localStorage.getItem("haloo-theme") === "light"
      ? "light"
      : "dark",
  );

  useLayoutEffect(() => {
    applyTheme(theme);
    window.localStorage.setItem("haloo-theme", theme);
  }, [theme]);

  const setTheme = useCallback((nextTheme: AppTheme) => {
    applyTheme(nextTheme);
    window.localStorage.setItem("haloo-theme", nextTheme);
    setThemeState(nextTheme);
  }, []);

  return <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>;
}

export function useAppTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("useAppTheme must be used within ThemeProvider");
  return context;
}
