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
  getVaultRefreshToken,
  rememberAuthSession,
  type StoredAuthAccount,
} from "@/lib/auth/account-vault";
import { createClient } from "@/lib/supabase/client";
import { unsubscribeBrowserPushSubscription } from "@/lib/push/push-client";
import type { UserPresence } from "@/lib/chat/presence";
import type { UserProfile } from "@/types/chat";
import { LocalizedText } from "@/components/common/localized-text";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import { useAppSettings } from "@/hooks/use-app-settings";

export function AccountMenu({
  profile,
  presence = null,
  compact = false,
}: {
  profile: UserProfile | null;
  presence?: UserPresence | null;
  compact?: boolean;
}) {
  useAppSettings();
  const [isOpen, setIsOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isSwitchListOpen, setIsSwitchListOpen] = useState(false);
  const [accounts, setAccounts] = useState<StoredAuthAccount[]>([]);
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    const refreshAccounts = () => setAccounts(getStoredAuthAccounts());
    refreshAccounts();
    const client = createClient();
    if (client) {
      void client.auth.getSession().then(({ data }) => {
        if (active) setAccountEmail(data.session?.user.email ?? null);
      });
    }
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
      active = false;
      window.removeEventListener(ACCOUNT_VAULT_UPDATED_EVENT, refreshAccounts);
      window.removeEventListener("storage", refreshAccounts);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [isOpen]);

  async function refreshCurrentSession() {
    const client = createClient();
    if (!client) return;
    const { data } = await client.auth.getSession();
    if (data.session) await rememberAuthSession(data.session);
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
      const refreshToken = await getVaultRefreshToken(account.userId);
      if (!refreshToken) {
        throw new Error("Phiên của tài khoản này không còn khả dụng. Hãy đăng nhập lại tài khoản đó.");
      }
      const { data: current } = await client.auth.getSession();
      if (current.session) await rememberAuthSession(current.session);
      await Promise.race([
        unsubscribeBrowserPushSubscription().catch(() => {}),
        new Promise((resolve) => window.setTimeout(resolve, 1000)),
      ]);
      const { error: switchError } = await client.auth.refreshSession({
        refresh_token: refreshToken,
      });
      if (switchError) throw switchError;
      const { data: confirmed, error: confirmError } = await client.auth.getUser();
      if (confirmError || confirmed.user?.id !== account.userId) {
        throw confirmError ?? new Error("Không xác nhận được tài khoản đã chọn.");
      }
      const { data: activeSession } = await client.auth.getSession();
      if (activeSession.session) await rememberAuthSession(activeSession.session);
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
        await Promise.race([
          unsubscribeBrowserPushSubscription().catch(() => {}),
          new Promise((resolve) => window.setTimeout(resolve, 1000)),
        ]);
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
      aria-label={translateCurrentUiText("Mở menu tài khoản")}
      className="grid size-10 place-items-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-xs font-semibold text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
      onClick={() => { setIsOpen((open) => !open); setError(null); }}
      type="button"
    >
      {profile ? <ProfileAvatar className="size-10 text-xs" profile={profile} /> : "H"}
    </button>
  ) : (
    <button
      aria-expanded={isOpen}
      aria-label={translateCurrentUiText("Mở menu tài khoản")}
      className="flex min-w-0 w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
      onClick={() => { setIsOpen((open) => !open); setError(null); }}
      type="button"
    >
      {profile ? <ProfileAvatar className="size-8 text-[10px]" profile={profile} /> : <span aria-hidden="true" className="size-8 rounded-full bg-[var(--surface-elevated)]" />}
      <span className="flex min-w-0 flex-1 items-center">
        <span className="block truncate text-sm font-medium text-[var(--foreground)]">{profile?.display_name ?? translateCurrentUiText("Tài khoản")}</span>
      </span>
      <Icon className="size-4 shrink-0 text-[var(--text-muted)]" name="more" />
    </button>
  );

  return (
    <div className="relative">
      {trigger}
      {isOpen ? (
        <>
          <button aria-label={translateCurrentUiText("Đóng menu hồ sơ")} className="fixed inset-0 z-40 cursor-default" onClick={() => { setIsOpen(false); setIsSwitchListOpen(false); }} tabIndex={-1} type="button" />
          <div
            aria-label={translateCurrentUiText("Menu tài khoản")}
            className="account-menu-popover absolute bottom-[calc(100%+0.5rem)] left-0 z-50 w-[min(23rem,calc(100vw-1rem))] rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2 shadow-2xl"
            role="menu"
          >
            <div className="mb-1 flex min-w-0 items-center gap-3 border-b border-[var(--border-subtle)] px-3 py-3">
              <span className="relative shrink-0">
                {profile ? <ProfileAvatar className="size-11 text-sm" profile={profile} /> : <span aria-hidden="true" className="block size-11 rounded-full bg-[var(--surface-panel)]" />}
                {profile?.show_activity_status !== false && presence?.status === "online" ? <span aria-label={translateCurrentUiText("Đang hoạt động")} className="absolute bottom-0 right-0 size-3.5 rounded-full border-2 border-[var(--surface-elevated)] bg-[var(--status-success)]" /> : null}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-[var(--foreground)]">{profile?.display_name ?? translateCurrentUiText("Tài khoản")}</span>
                <span className="mt-0.5 block truncate text-xs text-[var(--text-secondary)]">{profile?.username ? `@${profile.username}` : accountEmail ?? profile?.id ?? ""}</span>
              </span>
            </div>
            <button
              aria-expanded={isSwitchListOpen}
              aria-controls="account-switcher-list"
              className="flex min-h-16 w-full items-center gap-3 rounded-xl px-3 text-left text-sm text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={() => {
                const nextOpen = !isSwitchListOpen;
                setIsSwitchListOpen(nextOpen);
                setError(null);
                if (nextOpen) void refreshCurrentSession();
              }}
              role="menuitem"
              type="button"
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--surface-panel)] text-[var(--text-secondary)]">
                <Icon className="size-5" name="switch-account" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium"><LocalizedText text={"Chuyển đổi tài khoản"} /></span>
                <span className="mt-0.5 block text-xs text-[var(--text-secondary)]">
                  {accounts.length} <LocalizedText text={"tài khoản đã lưu trên thiết bị"} /></span>
              </span>
              <Icon className={`size-4 shrink-0 text-[var(--text-secondary)] transition-transform ${isSwitchListOpen ? "rotate-180" : ""}`} name="down" />
            </button>
            <div
              id="account-switcher-list"
              aria-hidden={!isSwitchListOpen}
              className={`motion-accordion ${isSwitchListOpen ? "is-open" : ""}`}
              inert={!isSwitchListOpen}
            >
              <div className="motion-accordion-inner">
                <div className="mx-2 mb-2 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)]">
                  <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-3 py-2.5">
                    <span className="text-xs font-semibold text-[var(--text-secondary)]"><LocalizedText text={"Tài khoản trên thiết bị này"} /></span>
                    <span className="rounded-full bg-[var(--surface-elevated)] px-2 py-0.5 text-[10px] tabular-nums text-[var(--text-secondary)]">{accounts.length}</span>
                  </div>
                  <div className="chat-scrollbar max-h-64 space-y-1 overflow-y-auto p-1.5">
                    {accounts.map((account) => {
                      const isCurrent = account.userId === profile?.id;
                      const isSwitching = busyUserId === account.userId;
                      return (
                        <button
                          aria-current={isCurrent ? "true" : undefined}
                          aria-label={isCurrent ? `${account.displayName}, tài khoản hiện tại` : `Chuyển sang tài khoản ${account.displayName}`}
                          className={`flex min-h-14 w-full min-w-0 items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)] disabled:cursor-default disabled:opacity-75 ${isCurrent ? "bg-[var(--active-surface)]" : "hover:bg-[var(--surface-elevated)]"}`}
                          disabled={isCurrent || busyUserId !== null}
                          key={account.userId}
                          onClick={() => void switchAccount(account)}
                          type="button"
                        >
                          <span className="grid size-10 shrink-0 place-items-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-sm font-semibold text-[var(--foreground)]">
                            {account.displayName.trim().charAt(0).toLocaleUpperCase("vi") || "H"}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-[var(--foreground)]">{account.displayName}</span>
                            <span className="mt-0.5 block truncate text-xs text-[var(--text-secondary)]">{account.email ?? translateCurrentUiText("Email chưa cập nhật")}</span>
                          </span>
                          {isSwitching ? (
                            <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                              <span aria-hidden="true" className="size-3 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none" />
                              <span className="sr-only"><LocalizedText text={"Đang chuyển"} /></span>
                            </span>
                          ) : isCurrent ? (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-2 py-1 text-[10px] font-medium text-[var(--text-secondary)]">
                              <Icon className="size-3" name="check" /><LocalizedText text={"Hiện tại"} />
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                    {accounts.length === 0 ? (
                      <p className="px-3 py-4 text-center text-xs text-[var(--text-secondary)]"><LocalizedText text={"Chưa có tài khoản nào được lưu trên thiết bị này."} /></p>
                    ) : null}
                  </div>
                  <Link
                    className="flex min-h-12 items-center gap-2.5 border-t border-[var(--border-subtle)] px-3 text-sm font-medium text-[var(--accent)] transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]"
                    href="/login?add-account=1"
                    onClick={() => setIsOpen(false)}
                  >
                    <span className="grid size-7 place-items-center rounded-full bg-[var(--surface-elevated)]"><Icon className="size-4" name="plus" /></span>
                    <LocalizedText text={"Thêm tài khoản khác"} /></Link>
                </div>
              </div>
            </div>

            <button
              className="flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-sm text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={() => { setIsOpen(false); setIsProfileOpen(true); }}
              role="menuitem"
              type="button"
            >
              <Icon className="size-5 text-[var(--text-secondary)]" name="account" />
              <span><LocalizedText text={"Thông tin cá nhân"} /></span>
            </button>
            <button
              className="flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-sm text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={() => { setIsOpen(false); setIsSettingsOpen(true); }}
              role="menuitem"
              type="button"
            >
              <Icon className="size-5 text-[var(--text-secondary)]" name="settings" />
              <span><LocalizedText text={"Cài đặt"} /></span>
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
              <span>{isSigningOut ? translateCurrentUiText("Đang đăng xuất…") : translateCurrentUiText("Đăng xuất")}</span>
            </button>
            {error ? <p className="mx-2 mt-1 px-1 text-xs text-[var(--status-error)]" role="alert"><LocalizedText text={error} /></p> : null}
          </div>
        </>
      ) : null}
      {isProfileOpen ? <AccountProfileDialog onClose={() => setIsProfileOpen(false)} profile={profile} /> : null}
      {isSettingsOpen ? <SettingsDialog onClose={() => setIsSettingsOpen(false)} /> : null}
    </div>
  );
}
