import type { Metadata, Viewport } from "next";
import { Lora, Plus_Jakarta_Sans } from "next/font/google";
import Script from "next/script";
import type { ReactNode } from "react";
import { AuthSessionVault } from "@/components/auth/auth-session-vault";
import { HalooCallProvider } from "@/components/call/call-provider";
import { GlobalMediaDock } from "@/components/chat/shared/global-media-dock";
import { ThemeProvider } from "@/components/theme/theme-provider";
import { GlobalMediaProvider } from "@/lib/media/global-media-context";
import "./globals.css";

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-sans-family",
  display: "swap",
});

const lora = Lora({
  subsets: ["latin", "vietnamese"],
  weight: ["500", "600", "700"],
  variable: "--font-serif-family",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Haloo",
  description: "Trò chuyện cùng Haloo.",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Haloo",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#EFECE3" },
    { media: "(prefers-color-scheme: dark)", color: "#221E1B" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <html
      lang="vi"
      className={`${plusJakartaSans.variable} ${lora.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="h-dvh w-screen overflow-hidden overscroll-none bg-black">
        <Script id="haloo-theme-init" strategy="beforeInteractive">
          {`try {
            var THEMES = {
              "warm-paper": { scheme: "light", color: "#EFECE3" },
              "dot-notebook": { scheme: "light", color: "#F4EFE6" },
              "lined-journal": { scheme: "light", color: "#EFE7D8" },
              "matcha-peach": { scheme: "light", color: "#EDF2E8" },
              "cozy-espresso": { scheme: "dark", color: "#221E1B" },
              "midnight-forest": { scheme: "dark", color: "#1B2320" }
            };
            var PATTERNS = { "plain": 1, "dot-grid": 1, "lined": 1, "grain": 1 };
            var savedTheme = window.localStorage.getItem("haloo-theme");
            var theme = THEMES[savedTheme]
              ? savedTheme
              : savedTheme === "dark"
                ? "cozy-espresso"
                : savedTheme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches
                  ? "cozy-espresso"
                  : "warm-paper";
            var savedPattern = window.localStorage.getItem("haloo-pattern");
            var pattern = PATTERNS[savedPattern] ? savedPattern : "plain";
            var meta = THEMES[theme];
            var root = document.documentElement;
            root.dataset.theme = theme;
            root.dataset.colorScheme = meta.scheme;
            root.dataset.pattern = pattern;
            root.style.colorScheme = meta.scheme;
            var tc = document.querySelector('meta[name="theme-color"]');
            if (tc) tc.setAttribute("content", meta.color);
          } catch {}`}
        </Script>
        <div className="haloo-screen-frame">
          <ThemeProvider>
            <AuthSessionVault />
            <GlobalMediaProvider>
              <HalooCallProvider>{children}</HalooCallProvider>
              <GlobalMediaDock />
            </GlobalMediaProvider>
          </ThemeProvider>
        </div>
      </body>
    </html>
  );
}
