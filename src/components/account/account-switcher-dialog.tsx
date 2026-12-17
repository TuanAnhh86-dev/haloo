"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { LocalizedText } from "@/components/common/localized-text";
import { useAnimatedClose } from "@/hooks/use-animated-close";
import { useAppSettings } from "@/hooks/use-app-settings";
import { syncStoredAccountProfile, type StoredAuthAccount } from "@/lib/auth/account-vault";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import { createClient } from "@/lib/supabase/client";
import type { UserProfile } from "@/types/chat";

export function AccountSwitcherDialog({
  profile,
  accounts,
  busyUserId,
  error,
  onSelectAccount,
  onClose,
}: {
  profile: UserProfile | null;
  accounts: StoredAuthAccount[];
  busyUserId: string | null;
  error: string | null;
  onSelectAccount: (account: StoredAuthAccount) => void | Promise<void>;
  onClose: () => void;
}) {
  useAppSettings();
  const { isClosing, closeWithAnimation } = useAnimatedClose(onClose);
  const isBusy = busyUserId !== null;
  const [hydratedProfiles, setHydratedProfiles] = useState<
    Record<string, { displayName?: string; avatarUrl: string | null }>
  >({});

  useEffect(() => {
    const missingIds = accounts
      .map((item) => item.userId)
      .filter((id) => id && id !== profile?.id);
    if (missingIds.length === 0) return;
    const client = createClient();
    if (!client) return;
    let active = true;
    void client
      .from("profiles")
      .select("id, display_name, avatar_url")
      .in("id", missingIds)
      .then(({ data }) => {
        if (!active || !data) return;
        const updates: Record<string, { displayName?: string; avatarUrl: string | null }> = {};
        for (const row of data as Array<{ id: string; display_name?: string | null; avatar_url?: string | null }>) {
          updates[row.id] = {
            displayName: row.display_name ?? undefined,
            avatarUrl: row.avatar_url ?? null,
          };
          syncStoredAccountProfile(row);
        }
        setHydratedProfiles(updates);
      });
    return () => {
      active = false;
    };
  }, [accounts, profile?.id]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !isBusy) {
        closeWithAnimation();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [closeWithAnimation, isBusy]);

  const modal = (
    <div
      className="motion-overlay fixed inset-0 z-[105] flex items-center justify-center bg-[var(--overlay-backdrop)] p-3 backdrop-blur-sm sm:p-5"
      data-motion-closing={isClosing || undefined}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isBusy) {
          closeWithAnimation();
        }
      }}
      role="presentation"
    >
      <section
        aria-labelledby="account-switcher-dialog-title"
        aria-modal="true"
        className="motion-card flex max-h-[86dvh] w-full max-w-[420px] flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--foreground)] shadow-2xl"
        data-motion-closing={isClosing || undefined}
        role="dialog"
      >
        <header className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <h2 className="truncate text-base font-semibold tracking-tight sm:text-lg" id="account-switcher-dialog-title">
              <LocalizedText text={"Chuyển đổi tài khoản"} />
            </h2>
            <span className="rounded-full bg-[var(--surface-elevated)] px-2 py-0.5 text-xs font-medium tabular-nums text-[var(--text-secondary)]">
              {accounts.length}
            </span>
          </div>
          <button
            aria-label={translateCurrentUiText("Đóng")}
            className="grid size-8 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50"
            disabled={isBusy}
            onClick={closeWithAnimation}
            type="button"
          >
            <Icon className="size-4" name="close" />
          </button>
        </header>

        <div className="chat-scrollbar min-h-0 flex-1 space-y-1.5 overflow-y-auto p-3 sm:p-4">
          {accounts.map((account) => {
            const isCurrent = account.userId === profile?.id;
            const isSwitching = busyUserId === account.userId;
            const hydrated = hydratedProfiles[account.userId];
            const resolvedDisplayName =
              (isCurrent ? profile?.display_name : hydrated?.displayName) || account.displayName;
            const resolvedAvatarUrl =
              (isCurrent ? profile?.avatar_url : hydrated?.avatarUrl) ?? account.avatarUrl ?? null;
            return (
              <button
                aria-current={isCurrent ? "true" : undefined}
                aria-label={
                  isCurrent
                    ? `${resolvedDisplayName}, tài khoản hiện tại`
                    : `Chuyển sang tài khoản ${resolvedDisplayName}`
                }
                className={`flex min-h-14 w-full min-w-0 items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)] disabled:cursor-default disabled:opacity-75 ${
                  isCurrent
                    ? "bg-[var(--active-surface)]"
                    : "hover:bg-[var(--surface-elevated)]"
                }`}
                disabled={isCurrent || isBusy}
                key={account.userId}
                onClick={() => void onSelectAccount(account)}
                type="button"
              >
                <ProfileAvatar
                  className="size-10 shrink-0 text-sm"
                  profile={{
                    id: account.userId,
                    username: isCurrent ? (profile?.username ?? null) : null,
                    display_name: resolvedDisplayName,
                    avatar_url: resolvedAvatarUrl,
                  }}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-[var(--foreground)]">
                    {resolvedDisplayName}
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-[var(--text-secondary)]">
                    {account.email ?? translateCurrentUiText("Email chưa cập nhật")}
                  </span>
                </span>
                {isSwitching ? (
                  <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                    <span
                      aria-hidden="true"
                      className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none"
                    />
                    <span className="sr-only">
                      <LocalizedText text={"Đang chuyển"} />
                    </span>
                  </span>
                ) : isCurrent ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)]">
                    <Icon className="size-3" name="check" />
                    <LocalizedText text={"Hiện tại"} />
                  </span>
                ) : null}
              </button>
            );
          })}

          {accounts.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-[var(--text-secondary)]">
              <LocalizedText text={"Chưa có tài khoản nào được lưu trên thiết bị này."} />
            </p>
          ) : null}
        </div>

        {error ? (
          <p
            className="mx-4 mb-3 rounded-xl bg-[var(--status-error-surface)] px-3.5 py-2.5 text-xs text-[var(--status-error)]"
            role="alert"
          >
            <LocalizedText text={error} />
          </p>
        ) : null}

        <footer className="border-t border-[var(--border-subtle)] p-2.5 sm:px-3">
          <Link
            className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-sm font-medium text-[var(--accent)] transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]"
            href="/login?add-account=1"
            onClick={closeWithAnimation}
          >
            <span className="grid size-8 place-items-center rounded-full bg-[var(--surface-elevated)]">
              <Icon className="size-4" name="plus" />
            </span>
            <LocalizedText text={"Thêm tài khoản khác"} />
          </Link>
        </footer>
      </section>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modal, document.body) : modal;
}
