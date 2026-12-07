import type { Metadata } from "next";
import Script from "next/script";
import type { ReactNode } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import { AuthSessionVault } from "@/components/auth/auth-session-vault";
import { ThemeProvider } from "@/components/theme/theme-provider";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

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
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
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
