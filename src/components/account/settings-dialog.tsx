"use client";

import { useEffect, useState } from "react";
import { Icon, type IconName } from "@/components/chat/shared/chat-icons";
import { useAppTheme } from "@/components/theme/theme-provider";
import { useAnimatedClose } from "@/hooks/use-animated-close";
import { SettingsReactions } from "@/components/account/settings-reactions";

const sections: { id: string; label: string; icon: IconName }[] = [
  { id: "appearance", label: "Giao diện", icon: "appearance" },
  { id: "reactions", label: "Biểu cảm nhanh", icon: "smile" },
  { id: "general", label: "Cài đặt chung", icon: "settings" },
  { id: "account", label: "Tài khoản và bảo mật", icon: "shield" },
  { id: "privacy", label: "Quyền riêng tư", icon: "lock" },
  { id: "sync", label: "Đồng bộ và sao lưu", icon: "sync" },
  { id: "data", label: "Quản lý dữ liệu", icon: "database" },
  { id: "notifications", label: "Thông báo", icon: "bell" },
  { id: "calls", label: "Cài đặt cuộc gọi", icon: "phone" },
];

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const [activeSection, setActiveSection] = useState("appearance");
  const { theme, setTheme } = useAppTheme();
  const { isClosing, closeWithAnimation } = useAnimatedClose(onClose);
  const active = sections.find((section) => section.id === activeSection) ?? sections[0];

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") closeWithAnimation();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeWithAnimation]);

  return (
    <div className="motion-overlay fixed inset-0 z-[100] flex items-center justify-center bg-black/65 p-2 sm:p-5" data-motion-closing={isClosing || undefined} onMouseDown={(event) => { if (event.target === event.currentTarget) closeWithAnimation(); }}>
      <section aria-labelledby="settings-dialog-heading" aria-modal="true" className="flex h-[min(92dvh,900px)] w-full max-w-[1050px] flex-col overflow-hidden rounded-lg border border-white/5 bg-[var(--background)] text-[var(--foreground)] shadow-2xl md:flex-row" data-motion-closing={isClosing || undefined} role="dialog">
        <aside className="flex max-h-[12rem] w-full shrink-0 flex-col bg-[var(--surface-panel)] p-2 md:max-h-none md:w-[230px] md:p-4">
          <h2 className="px-3 py-2 text-lg font-semibold md:py-3 md:text-xl" id="settings-dialog-heading">Cài đặt</h2>
          <nav aria-label="Các mục cài đặt" className="mt-1 flex min-h-0 gap-1 overflow-x-auto overflow-y-hidden md:mt-2 md:flex-1 md:flex-col md:gap-1 md:overflow-x-hidden md:overflow-y-auto">
            {sections.map((section) => (
              <button aria-current={activeSection === section.id ? "page" : undefined} className={`flex min-h-10 w-auto shrink-0 items-center gap-2 rounded-lg px-2 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] md:min-h-11 md:w-full md:gap-3 md:px-3 md:text-sm ${activeSection === section.id ? "bg-[var(--active-surface)] font-medium" : "text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"}`} key={section.id} onClick={() => setActiveSection(section.id)} type="button">
                <Icon className="size-4 shrink-0 md:size-5" name={section.icon} />
                <span>{section.label}</span>
              </button>
            ))}
          </nav>
        </aside>

        <main className="relative min-h-0 min-w-0 flex-1 overflow-y-auto px-4 pb-6 pt-14 sm:px-8 sm:pt-16">
          <button aria-label="Đóng cài đặt" className="absolute right-4 top-3 grid size-10 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] sm:right-5 sm:top-4" onClick={closeWithAnimation} type="button"><span aria-hidden="true" className="text-4xl font-light leading-none">×</span></button>
          <div className="motion-content-enter" key={activeSection}>
            <h3 className="mb-5 text-xl font-semibold sm:text-2xl">{active.label}</h3>
            {activeSection === "appearance" ? (
            <section aria-label="Tùy chọn giao diện" className="motion-card rounded-xl bg-[var(--surface-elevated)] p-4 sm:p-5">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h4 className="font-medium">Giao diện sáng/tối</h4>
                  <p className="mt-1 text-sm text-[var(--text-secondary)]">{theme === "dark" ? "Đang dùng giao diện tối" : "Đang dùng giao diện sáng"}</p>
                </div>
                <button aria-checked={theme === "light"} aria-label={theme === "light" ? "Bật giao diện tối" : "Bật giao diện sáng"} className={`relative h-7 w-12 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-elevated)] ${theme === "light" ? "bg-[var(--accent)]" : "bg-[var(--text-muted)]"}`} onClick={() => setTheme(theme === "dark" ? "light" : "dark")} role="switch" type="button">
                  <span className={`absolute left-1 top-1 size-5 rounded-full bg-white shadow-sm transition-transform ${theme === "light" ? "translate-x-5" : "translate-x-0"}`} />
                </button>
              </div>
            </section>
            ) : activeSection === "reactions" ? (
              <SettingsReactions />
            ) : (
              <p className="rounded-xl bg-[var(--surface-elevated)] p-5 text-sm text-[var(--text-secondary)]">Mục này hiện chưa có tùy chọn.</p>
            )}
          </div>
        </main>
      </section>
    </div>
  );
}
