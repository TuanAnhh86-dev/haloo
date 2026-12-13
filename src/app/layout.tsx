import type { Metadata } from "next";
import Script from "next/script";
import type { ReactNode } from "react";
import { AuthSessionVault } from "@/components/auth/auth-session-vault";
import { ThemeProvider } from "@/components/theme/theme-provider";
import "./globals.css";

export const metadata: Metadata = {
  title: "Haloo",
  description: "Trò chuyện cùng Haloo.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <html
      lang="vi"
      className="h-full antialiased"
      suppressHydrationWarning
    >
      <body className="min-h-full flex flex-col">
        <Script id="haloo-theme-init" strategy="beforeInteractive">
          {`try {
            const savedTheme = window.localStorage.getItem("haloo-theme");
            const preference = savedTheme === "light" || savedTheme === "dark" || savedTheme === "system" ? savedTheme : "system";
            const resolved = preference === "system" ? (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark") : preference;
            document.documentElement.dataset.theme = resolved;
            document.documentElement.dataset.themePreference = preference;
            document.documentElement.style.colorScheme = resolved;
          } catch {}`}
        </Script>
        <ThemeProvider>
          <AuthSessionVault />
          {children}
        </ThemeProvider>
      </body>
    </html>
  );
}
