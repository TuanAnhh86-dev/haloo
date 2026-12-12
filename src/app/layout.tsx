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
          {`try { if (window.localStorage.getItem("haloo-theme") === "light") { document.documentElement.dataset.theme = "light"; document.documentElement.style.colorScheme = "light"; } } catch {}`}
        </Script>
        <ThemeProvider>
          <AuthSessionVault />
          {children}
        </ThemeProvider>
      </body>
    </html>
  );
}
