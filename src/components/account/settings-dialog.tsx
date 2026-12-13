"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Icon, type IconName } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { useAppTheme } from "@/components/theme/theme-provider";
import { useAppSettings } from "@/hooks/use-app-settings";
import { useAnimatedClose } from "@/hooks/use-animated-close";
import { loadBlockedUsers, unblockUserAccount, type BlockRecord } from "@/lib/chat/block-service";
import { describeSupabaseError } from "@/lib/chat/chat-utils";
import { updateAppSettings, type MessageFontSize } from "@/lib/chat/app-settings";
import { createClient } from "@/lib/supabase/client";
import { SettingsReactions } from "@/components/account/settings-reactions";
import type { UserProfile } from "@/types/chat";

const sections: { id: string; label: string; icon: IconName }[] = [
  { id: "appearance", label: "Giao diện & hiển thị", icon: "appearance" },
  { id: "reactions", label: "Biểu cảm nhanh", icon: "smile" },
  { id: "general", label: "Trò chuyện", icon: "settings" },
  { id: "notifications", label: "Thông báo", icon: "bell" },
  { id: "privacy", label: "Quyền riêng tư", icon: "lock" },
  { id: "account", label: "Tài khoản & bảo mật", icon: "shield" },
];

type BlockedProfile = { record: BlockRecord; profile: UserProfile | null };

function SettingSwitch({
  checked,
  disabled = false,
  label,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      aria-checked={checked}
      aria-label={label}
      className={`relative h-7 w-12 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-elevated)] disabled:cursor-not-allowed disabled:opacity-50 ${checked ? "bg-[var(--accent)]" : "bg-[var(--text-muted)]"}`}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      role="switch"
      type="button"
    >
      <span className={`absolute left-1 top-1 size-5 rounded-full bg-white shadow-sm transition-transform ${checked ? "translate-x-5" : "translate-x-0"}`} />
    </button>
  );
}

function SettingRow({
  children,
  description,
  title,
}: {
  children: React.ReactNode;
  description: string;
  title: string;
}) {
  return (
    <div className="flex items-center justify-between gap-5 border-b border-[var(--border-subtle)] py-4 last:border-b-0 last:pb-0 first:pt-0">
      <div className="min-w-0">
        <h4 className="text-sm font-medium text-[var(--foreground)]">{title}</h4>
        <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">{description}</p>
      </div>
      {children}
    </div>
  );
}

function SettingCard({ children }: { children: React.ReactNode }) {
  return <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4 sm:p-5">{children}</section>;
}

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const [activeSection, setActiveSection] = useState("appearance");
  const { theme, setTheme } = useAppTheme();
  const settings = useAppSettings();
  const { isClosing, closeWithAnimation } = useAnimatedClose(onClose);
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermission | "unsupported">(() =>
    typeof window === "undefined" ? "default" : "Notification" in window ? Notification.permission : "unsupported",
  );
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [showActivityStatus, setShowActivityStatus] = useState<boolean | null>(null);
  const [blockedProfiles, setBlockedProfiles] = useState<BlockedProfile[]>([]);
  const [isLoadingPrivacy, setIsLoadingPrivacy] = useState(true);
  const [privacyError, setPrivacyError] = useState<string | null>(null);
  const [unblockingId, setUnblockingId] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isSavingPassword, setIsSavingPassword] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [settingsFeedback, setSettingsFeedback] = useState<string | null>(null);
  const active = sections.find((section) => section.id === activeSection) ?? sections[0];

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") closeWithAnimation();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeWithAnimation]);

  useEffect(() => {
    const client = createClient();
    if (!client) {
      const timeout = window.setTimeout(() => {
        setPrivacyError("Chưa kết nối được Supabase.");
        setIsLoadingPrivacy(false);
      }, 0);
      return () => window.clearTimeout(timeout);
    }

    let activeRequest = true;
    void (async () => {
      const { data: authData, error: authError } = await client.auth.getUser();
      if (authError || !authData.user) {
        if (activeRequest) {
          setPrivacyError("Không xác định được tài khoản hiện tại.");
          setIsLoadingPrivacy(false);
        }
        return;
      }
      const userId = authData.user.id;
      if (activeRequest) setCurrentUserId(userId);

      const [profileResult, blockedResult] = await Promise.all([
        client.from("profiles").select("show_activity_status").eq("id", userId).maybeSingle(),
        loadBlockedUsers(client, userId),
      ]);
      if (!activeRequest) return;

      if (profileResult.error) {
        setPrivacyError(profileResult.error.code === "PGRST204" || profileResult.error.code === "42703"
          ? "Cần áp dụng migration 20261213000100_activity_status_privacy.sql để chỉnh quyền riêng tư trạng thái hoạt động."
          : describeSupabaseError(profileResult.error));
      } else {
        setShowActivityStatus((profileResult.data as { show_activity_status?: boolean } | null)?.show_activity_status !== false);
      }

      if (blockedResult.error) {
        setPrivacyError((current) => current ?? blockedResult.error);
      } else {
        const ownRecords = blockedResult.records.filter((record) => record.blocker_id === userId);
        if (ownRecords.length === 0) {
          setBlockedProfiles([]);
        } else {
          const { data: profiles, error: profilesError } = await client
            .from("profiles")
            .select("id, username, display_name, avatar_url")
            .in("id", ownRecords.map((record) => record.blocked_id));
          if (!activeRequest) return;
          if (profilesError) setPrivacyError((current) => current ?? describeSupabaseError(profilesError));
          const byId = new Map(((profiles ?? []) as UserProfile[]).map((profile) => [profile.id, profile]));
          setBlockedProfiles(ownRecords.map((record) => ({ record, profile: byId.get(record.blocked_id) ?? null })));
        }
      }
      setIsLoadingPrivacy(false);
    })();

    return () => { activeRequest = false; };
  }, []);

  async function toggleBrowserNotifications(checked: boolean) {
    setSettingsFeedback(null);
    if (!checked) {
      updateAppSettings({ browserNotificationsEnabled: false });
      return;
    }
    if (!("Notification" in window)) {
      setNotificationPermission("unsupported");
      setSettingsFeedback("Trình duyệt này không hỗ trợ thông báo.");
      updateAppSettings({ browserNotificationsEnabled: false });
      return;
    }

    const permission = Notification.permission === "default"
      ? await Notification.requestPermission()
      : Notification.permission;
    setNotificationPermission(permission);
    if (permission !== "granted") {
      updateAppSettings({ browserNotificationsEnabled: false });
      setSettingsFeedback(permission === "denied"
        ? "Thông báo đang bị chặn trong cài đặt của trình duyệt."
        : "Chưa cấp quyền thông báo cho Haloo.");
      return;
    }
    updateAppSettings({ browserNotificationsEnabled: true });
  }

  async function toggleActivityStatus(checked: boolean) {
    if (!currentUserId) return;
    const client = createClient();
    if (!client) return;
    setPrivacyError(null);
    setShowActivityStatus(checked);
    const { data, error } = await client
      .from("profiles")
      .update({ show_activity_status: checked })
      .eq("id", currentUserId)
      .select("id")
      .maybeSingle();
    if (error || !data) {
      setShowActivityStatus(!checked);
      setPrivacyError(error ? describeSupabaseError(error) : "Không lưu được trạng thái hoạt động.");
      return;
    }
    window.dispatchEvent(new CustomEvent("haloo:profile-updated", { detail: { show_activity_status: checked } }));
  }

  async function unblock(profile: UserProfile | null, record: BlockRecord) {
    if (!currentUserId || unblockingId) return;
    const client = createClient();
    if (!client) return;
    setUnblockingId(record.blocked_id);
    setPrivacyError(null);
    const result = await unblockUserAccount(client, currentUserId, record.blocked_id);
    if (result.error) {
      setPrivacyError(result.error);
    } else {
      setBlockedProfiles((current) => current.filter((item) => item.record.id !== record.id));
    }
    setUnblockingId(null);
    if (profile && !result.error) setSettingsFeedback(`Đã bỏ chặn ${profile.display_name}.`);
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPasswordFeedback(null);
    if (password.length < 8) {
      setPasswordFeedback({ kind: "error", text: "Mật khẩu mới cần có ít nhất 8 ký tự." });
      return;
    }
    if (password !== confirmPassword) {
      setPasswordFeedback({ kind: "error", text: "Hai mật khẩu chưa khớp." });
      return;
    }
    const client = createClient();
    if (!client) {
      setPasswordFeedback({ kind: "error", text: "Chưa kết nối được Supabase." });
      return;
    }
    setIsSavingPassword(true);
    const { error } = await client.auth.updateUser({ password });
    setIsSavingPassword(false);
    if (error) {
      setPasswordFeedback({ kind: "error", text: describeSupabaseError(error) });
      return;
    }
    setPassword("");
    setConfirmPassword("");
    setPasswordFeedback({ kind: "success", text: "Đã cập nhật mật khẩu." });
  }

  const sectionContent = activeSection === "appearance" ? (
    <SettingCard>
      <SettingRow description="Chọn giao diện cho các trang của Haloo." title="Giao diện">
        <div aria-label="Giao diện ứng dụng" className="flex shrink-0 rounded-xl bg-[var(--surface-panel)] p-1" role="group">
          {(["dark", "light"] as const).map((value) => (
            <button
              aria-pressed={theme === value}
              className={`min-h-9 rounded-lg px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${theme === value ? "bg-[var(--active-surface)] text-[var(--foreground)]" : "text-[var(--text-secondary)] hover:text-[var(--foreground)]"}`}
              key={value}
              onClick={() => setTheme(value)}
              type="button"
            >
              {value === "dark" ? "Tối" : "Sáng"}
            </button>
          ))}
        </div>
      </SettingRow>
      <div className="pt-4">
        <h4 className="text-sm font-medium text-[var(--foreground)]">Cỡ chữ tin nhắn</h4>
        <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">Thay đổi ngay trong lịch sử trò chuyện.</p>
        <div aria-label="Cỡ chữ tin nhắn" className="mt-3 grid grid-cols-3 gap-2" role="group">
          {(["small", "medium", "large"] as const).map((size) => (
            <button
              aria-pressed={settings.messageFontSize === size}
              className={`min-h-10 rounded-xl border px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${settings.messageFontSize === size ? "border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--foreground)]" : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"}`}
              key={size}
              onClick={() => updateAppSettings({ messageFontSize: size as MessageFontSize })}
              type="button"
            >
              <span className={size === "small" ? "text-xs" : size === "large" ? "text-base" : "text-sm"}>{size === "small" ? "Nhỏ" : size === "large" ? "Lớn" : "Vừa"}</span>
            </button>
          ))}
        </div>
      </div>
    </SettingCard>
  ) : activeSection === "reactions" ? (
    <SettingsReactions />
  ) : activeSection === "general" ? (
    <SettingCard>
      <SettingRow description="Bật: Enter gửi, Shift + Enter xuống dòng. Tắt: Enter xuống dòng, Shift + Enter gửi." title="Phím gửi tin nhắn">
        <SettingSwitch checked={settings.sendOnEnter} label="Gửi tin nhắn bằng phím Enter" onChange={(checked) => updateAppSettings({ sendOnEnter: checked })} />
      </SettingRow>
    </SettingCard>
  ) : activeSection === "notifications" ? (
    <>
      <SettingCard>
        <SettingRow description="Phát âm báo khi có tin nhắn mới ở cuộc trò chuyện khác." title="Âm thanh tin nhắn mới">
          <SettingSwitch checked={settings.messageSoundEnabled} label="Bật âm thanh tin nhắn mới" onChange={(checked) => updateAppSettings({ messageSoundEnabled: checked })} />
        </SettingRow>
        <SettingRow description="Cho phép Haloo gửi thông báo của trình duyệt khi bạn đang ở tab khác." title="Thông báo trình duyệt">
          <SettingSwitch checked={settings.browserNotificationsEnabled} disabled={notificationPermission === "unsupported"} label="Bật thông báo trình duyệt" onChange={(checked) => void toggleBrowserNotifications(checked)} />
        </SettingRow>
        <p className="mt-3 text-xs text-[var(--text-secondary)]" role="status">
          {notificationPermission === "unsupported" ? "Trình duyệt không hỗ trợ thông báo." : notificationPermission === "denied" ? "Quyền thông báo đã bị chặn trong trình duyệt." : settings.browserNotificationsEnabled && notificationPermission === "granted" ? "Thông báo trình duyệt đã được bật." : "Thông báo trình duyệt đang tắt."}
        </p>
      </SettingCard>
      <SettingCard>
        <SettingRow description="Tắt để chỉ hiện tên người gửi, không đưa nội dung riêng tư vào thông báo." title="Hiện nội dung xem trước">
          <SettingSwitch checked={settings.showNotificationPreview} label="Hiện nội dung tin nhắn trong thông báo" onChange={(checked) => updateAppSettings({ showNotificationPreview: checked })} />
        </SettingRow>
      </SettingCard>
      {settingsFeedback ? <p className="text-sm text-[var(--text-secondary)]" role="status">{settingsFeedback}</p> : null}
    </>
  ) : activeSection === "privacy" ? (
    <>
      <SettingCard>
        <SettingRow description="Cho phép bạn bè thấy khi bạn đang hoạt động hoặc lần gần nhất bạn hoạt động." title="Trạng thái hoạt động">
          <SettingSwitch checked={showActivityStatus ?? true} disabled={isLoadingPrivacy || showActivityStatus === null} label="Hiển thị trạng thái hoạt động" onChange={(checked) => void toggleActivityStatus(checked)} />
        </SettingRow>
      </SettingCard>
      <SettingCard>
        <div className="mb-3 flex items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-medium text-[var(--foreground)]">Tài khoản đã chặn</h4>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">Bỏ chặn để người này có thể liên hệ lại với bạn.</p>
          </div>
          {!isLoadingPrivacy ? <span className="text-xs tabular-nums text-[var(--text-muted)]">{blockedProfiles.length}</span> : null}
        </div>
        {isLoadingPrivacy ? <p className="py-4 text-sm text-[var(--text-secondary)]">Đang tải danh sách…</p> : blockedProfiles.length ? (
          <div className="divide-y divide-[var(--border-subtle)]">
            {blockedProfiles.map(({ record, profile }) => (
              <div className="flex min-w-0 items-center gap-3 py-3 first:pt-1 last:pb-0" key={record.id}>
                {profile ? <ProfileAvatar className="size-9 shrink-0 text-xs" profile={profile} /> : <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--surface-panel)]"><Icon className="size-4" name="account" /></span>}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-[var(--foreground)]">{profile?.display_name ?? "Tài khoản không còn tồn tại"}</p>
                  {profile?.username ? <p className="truncate text-xs text-[var(--text-secondary)]">@{profile.username}</p> : null}
                </div>
                <button className="min-h-9 shrink-0 rounded-lg px-3 text-xs font-medium text-[var(--accent)] transition-colors hover:bg-[var(--accent)]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50" disabled={unblockingId !== null} onClick={() => void unblock(profile, record)} type="button">
                  {unblockingId === record.blocked_id ? "Đang bỏ…" : "Bỏ chặn"}
                </button>
              </div>
            ))}
          </div>
        ) : <p className="py-3 text-sm text-[var(--text-secondary)]">Bạn chưa chặn tài khoản nào.</p>}
      </SettingCard>
      {privacyError ? <p className="text-sm text-[var(--status-error)]" role="alert">{privacyError}</p> : null}
      {settingsFeedback ? <p className="text-sm text-[var(--status-success)]" role="status">{settingsFeedback}</p> : null}
    </>
  ) : (
    <SettingCard>
      <form className="space-y-4" onSubmit={(event) => void changePassword(event)}>
        <div>
          <label className="block text-sm font-medium text-[var(--foreground)]" htmlFor="settings-new-password">Mật khẩu mới</label>
          <input autoComplete="new-password" className="mt-2 min-h-11 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3 text-sm text-[var(--foreground)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" id="settings-new-password" minLength={8} onChange={(event) => setPassword(event.target.value)} required type="password" value={password} />
        </div>
        <div>
          <label className="block text-sm font-medium text-[var(--foreground)]" htmlFor="settings-confirm-password">Nhập lại mật khẩu</label>
          <input autoComplete="new-password" className="mt-2 min-h-11 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3 text-sm text-[var(--foreground)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" id="settings-confirm-password" minLength={8} onChange={(event) => setConfirmPassword(event.target.value)} required type="password" value={confirmPassword} />
        </div>
        <button className="min-h-10 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-white transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:cursor-wait disabled:opacity-50" disabled={isSavingPassword} type="submit">
          {isSavingPassword ? "Đang lưu…" : "Cập nhật mật khẩu"}
        </button>
        {passwordFeedback ? <p className={`text-sm ${passwordFeedback.kind === "error" ? "text-[var(--status-error)]" : "text-[var(--status-success)]"}`} role={passwordFeedback.kind === "error" ? "alert" : "status"}>{passwordFeedback.text}</p> : null}
        <p className="text-xs leading-5 text-[var(--text-secondary)]">Mật khẩu được cập nhật qua Supabase Auth cho tài khoản đang đăng nhập.</p>
      </form>
    </SettingCard>
  );

  return (
    <div className="motion-overlay fixed inset-0 z-[100] flex items-center justify-center bg-black/65 p-2 sm:p-5" data-motion-closing={isClosing || undefined} onMouseDown={(event) => { if (event.target === event.currentTarget) closeWithAnimation(); }}>
      <section aria-labelledby="settings-dialog-heading" aria-modal="true" className="flex h-[min(92dvh,900px)] w-full max-w-[1050px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[var(--background)] text-[var(--foreground)] shadow-2xl md:flex-row" data-motion-closing={isClosing || undefined} role="dialog">
        <aside className="flex max-h-[11rem] w-full shrink-0 flex-col border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] p-2 md:max-h-none md:w-[240px] md:border-b-0 md:border-r md:p-4">
          <div className="flex shrink-0 items-center justify-between px-3 py-2 md:py-3">
            <h2 className="text-lg font-semibold md:text-xl" id="settings-dialog-heading">Cài đặt</h2>
            <button aria-label="Đóng cài đặt" className="grid size-9 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] md:hidden" onClick={closeWithAnimation} type="button"><Icon className="size-5" name="close" /></button>
          </div>
          <nav aria-label="Các mục cài đặt" className="mt-1 flex min-h-0 gap-1 overflow-x-auto overflow-y-hidden md:mt-2 md:flex-1 md:flex-col md:overflow-x-hidden md:overflow-y-auto">
            {sections.map((section) => (
              <button aria-current={activeSection === section.id ? "page" : undefined} className={`flex min-h-10 w-auto shrink-0 items-center gap-2 rounded-lg px-3 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] md:min-h-11 md:w-full md:gap-3 md:text-sm ${activeSection === section.id ? "bg-[var(--active-surface)] font-medium text-[var(--foreground)]" : "text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"}`} key={section.id} onClick={() => { setActiveSection(section.id); setSettingsFeedback(null); }} type="button">
                <Icon className="size-4 shrink-0 md:size-5" name={section.icon} />
                <span>{section.label}</span>
              </button>
            ))}
          </nav>
        </aside>

        <main className="relative min-h-0 min-w-0 flex-1 overflow-y-auto px-4 pb-6 pt-5 sm:px-8 sm:pt-7">
          <button aria-label="Đóng cài đặt" className="absolute right-4 top-3 hidden size-10 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] md:grid" onClick={closeWithAnimation} type="button"><Icon className="size-5" name="close" /></button>
          <div className="motion-content-enter mx-auto max-w-2xl" key={activeSection}>
            <h3 className="mb-5 pr-12 text-xl font-semibold sm:text-2xl">{active.label}</h3>
            <div className="space-y-3">{sectionContent}</div>
          </div>
        </main>
      </section>
    </div>
  );
}
