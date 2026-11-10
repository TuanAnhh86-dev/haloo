"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { AccountProfileDialog } from "@/components/account/account-profile-dialog";
import { SettingsDialog } from "@/components/account/settings-dialog";
import { Icon } from "@/components/chat/shared/chat-icons";
import {
  ACCOUNT_VAULT_UPDATED_EVENT,
  forgetAuthAccount,
  getStoredAuthAccounts,
  rememberAuthSession,
  type StoredAuthAccount,
} from "@/lib/auth/account-vault";
import { createClient } from "@/lib/supabase/client";
import type { UserPresence } from "@/lib/chat/presence";
import type { UserProfile } from "@/types/chat";

export function AccountMenu({
  profile,
  presence = null,
  compact = false,
}: {
  profile: UserProfile | null;
  presence?: UserPresence | null;
  compact?: boolean;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isSwitchListOpen, setIsSwitchListOpen] = useState(false);
  const [accounts, setAccounts] = useState<StoredAuthAccount[]>([]);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const refreshAccounts = () => setAccounts(getStoredAuthAccounts());
    refreshAccounts();
    window.addEventListener(ACCOUNT_VAULT_UPDATED_EVENT, refreshAccounts);
    window.addEventListener("storage", refreshAccounts);
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsOpen(false);
        setIsSwitchListOpen(false);
      }
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener(ACCOUNT_VAULT_UPDATED_EVENT, refreshAccounts);
      window.removeEventListener("storage", refreshAccounts);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [isOpen]);

  async function refreshCurrentSession() {
    const client = createClient();
    if (!client) return;
    const { data } = await client.auth.getSession();
    if (data.session) rememberAuthSession(data.session);
    setAccounts(getStoredAuthAccounts());
  }

  async function switchAccount(account: StoredAuthAccount) {
    const client = createClient();
    if (!client) {
      setError("Chưa kết nối được Supabase. Tải lại trang rồi thử lại.");
      return;
    }
    setBusyUserId(account.userId);
    setError(null);
    try {
      const { data: current } = await client.auth.getSession();
      if (current.session) rememberAuthSession(current.session);
      const { error: switchError } = await client.auth.setSession({
        access_token: account.accessToken,
        refresh_token: account.refreshToken,
      });
      if (switchError) throw switchError;
      const { data: confirmed, error: confirmError } = await client.auth.getUser();
      if (confirmError || confirmed.user?.id !== account.userId) {
        throw confirmError ?? new Error("Không xác nhận được tài khoản đã chọn.");
      }
      const { data: activeSession } = await client.auth.getSession();
      if (activeSession.session) rememberAuthSession(activeSession.session);
      window.location.reload();
    } catch {
      setError("Phiên của tài khoản này đã hết hạn. Hãy đăng nhập lại tài khoản đó.");
      setBusyUserId(null);
      setAccounts(getStoredAuthAccounts());
    }
  }

  async function signOut() {
    const client = createClient();
    setIsSigningOut(true);
    setError(null);
    try {
      if (client) {
        const { data } = await client.auth.getUser();
        const userId = data.user?.id;
        const { error: signOutError } = await client.auth.signOut({ scope: "local" });
        if (signOutError) throw signOutError;
        if (userId) forgetAuthAccount(userId);
      }
      window.location.reload();
    } catch {
      setError("Chưa đăng xuất được. Hãy thử lại.");
      setIsSigningOut(false);
    }
  }

  const trigger = compact ? (
    <button
      aria-expanded={isOpen}
      aria-label="Mở hồ sơ Haloo"
      className="grid size-10 place-items-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-xs font-semibold text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
      onClick={() => { setIsOpen((open) => !open); setError(null); }}
      title="Hồ sơ Haloo"
      type="button"
    >
      {profile ? <ProfileAvatar className="size-10 text-xs" profile={profile} /> : "H"}
    </button>
  ) : (
    <button
      aria-expanded={isOpen}
      aria-label="Mở hồ sơ Haloo"
      className="flex min-w-0 w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
      onClick={() => { setIsOpen((open) => !open); setError(null); }}
      type="button"
    >
      {profile ? <ProfileAvatar className="size-8 text-[10px]" profile={profile} /> : <span aria-hidden="true" className="size-8 rounded-full bg-[var(--surface-elevated)]" />}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-[var(--foreground)]">{profile?.display_name ?? "Tài khoản"}</span>
        <span className="block truncate text-xs text-[var(--text-muted)]">Hồ sơ Haloo</span>
      </span>
      <Icon className="size-4 shrink-0 text-[var(--text-muted)]" name="more" />
    </button>
  );

  return (
    <div className="relative">
      {trigger}
      {isOpen ? (
        <>
          <button aria-label="Đóng menu hồ sơ" className="fixed inset-0 z-40 cursor-default" onClick={() => { setIsOpen(false); setIsSwitchListOpen(false); }} tabIndex={-1} type="button" />
          <div
            aria-label="Menu hồ sơ Haloo"
            className={`absolute bottom-[calc(100%+0.5rem)] z-50 w-[min(23rem,calc(100vw-1rem))] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2 shadow-xl ${compact ? "left-0" : "left-0"}`}
            role="menu"
          >
            <button
              aria-expanded={isSwitchListOpen}
              className="flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-sm text-[var(--foreground)] transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={() => {
                const nextOpen = !isSwitchListOpen;
                setIsSwitchListOpen(nextOpen);
                setError(null);
                if (nextOpen) void refreshCurrentSession();
              }}
              role="menuitem"
              type="button"
            >
              <Icon className="size-5 text-[var(--text-secondary)]" name="switch-account" />
              <span className="min-w-0 flex-1">Chuyển đổi tài khoản nhanh</span>
              <Icon className={`size-4 text-[var(--text-secondary)] transition-transform ${isSwitchListOpen ? "rotate-180" : ""}`} name="down" />
            </button>
            <div
              aria-hidden={!isSwitchListOpen}
              className={`motion-accordion ${isSwitchListOpen ? "is-open" : ""}`}
              inert={!isSwitchListOpen}
            >
              <div className="motion-accordion-inner">
                <div className="mx-2 mb-2 max-h-56 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-1.5">
                <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">Tài khoản trên thiết bị này</p>
                {accounts.map((account) => {
                  const isCurrent = account.userId === profile?.id;
                  return (
                    <button
                      aria-current={isCurrent ? "true" : undefined}
                      className="flex min-h-11 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left hover:bg-white/5 disabled:cursor-default disabled:opacity-70"
                      disabled={isCurrent || busyUserId !== null}
                      key={account.userId}
                      onClick={() => void switchAccount(account)}
                      type="button"
                    >
                      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[var(--active-surface)] text-xs font-semibold text-[var(--foreground)]">{account.displayName.trim().charAt(0).toLocaleUpperCase("vi") || "H"}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium text-[var(--foreground)]">{account.displayName}</span>
                        <span className="block truncate text-[10px] text-[var(--text-secondary)]">{account.email ?? account.userId}</span>
                      </span>
                      {isCurrent ? <span className="text-[10px] text-[var(--text-secondary)]">Đang dùng</span> : null}
                      {busyUserId === account.userId ? <span className="text-[10px] text-[var(--text-secondary)]">Đang chuyển…</span> : null}
                    </button>
                  );
                })}
                {accounts.filter((account) => account.userId !== profile?.id).length === 0 ? (
                  <p className="px-2 py-2 text-xs text-[var(--text-secondary)]">Chưa có tài khoản khác trên thiết bị này.</p>
                ) : null}
                <Link
                  className="mt-1 flex min-h-10 items-center gap-2 rounded-md border-t border-[var(--border-subtle)] px-2 text-xs font-medium text-[var(--accent)] hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                  href="/login?add-account=1"
                  onClick={() => setIsOpen(false)}
                >
                  <Icon className="size-4" name="plus" /> Thêm tài khoản
                </Link>
                </div>
              </div>
            </div>

            <button
              className="flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-sm text-[var(--foreground)] transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={() => { setIsOpen(false); setIsProfileOpen(true); }}
              role="menuitem"
              type="button"
            >
              <Icon className="size-5 text-[var(--text-secondary)]" name="account" />
              <span>Thông tin cá nhân</span>
            </button>
            <button
              className="flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-sm text-[var(--foreground)] transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={() => { setIsOpen(false); setIsSettingsOpen(true); }}
              role="menuitem"
              type="button"
            >
              <Icon className="size-5 text-[var(--text-secondary)]" name="settings" />
              <span>Cài đặt</span>
            </button>
            <div className="my-1 border-t border-[var(--border-subtle)]" />
            <button
              className="flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-sm text-[var(--status-error)] transition-colors hover:bg-[var(--status-error-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--status-error)] disabled:opacity-60"
              disabled={isSigningOut || busyUserId !== null}
              onClick={() => void signOut()}
              role="menuitem"
              type="button"
            >
              <Icon className="size-5" name="logout" />
              <span>{isSigningOut ? "Đang đăng xuất…" : "Đăng xuất"}</span>
            </button>
            {error ? <p className="mx-2 mt-1 px-1 text-xs text-[var(--status-error)]" role="alert">{error}</p> : null}
          </div>
        </>
      ) : null}
      {isProfileOpen ? <AccountProfileDialog onClose={() => setIsProfileOpen(false)} presence={presence} profile={profile} /> : null}
      {isSettingsOpen ? <SettingsDialog onClose={() => setIsSettingsOpen(false)} /> : null}
    </div>
  );
}
