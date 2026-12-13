"use client";

import { useEffect, useState } from "react";
import { Icon, type IconName } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { useAppTheme, type AppTheme } from "@/components/theme/theme-provider";
import { useAppSettings } from "@/hooks/use-app-settings";
import { useAnimatedClose } from "@/hooks/use-animated-close";
import { loadBlockedUsers, unblockUserAccount, type BlockRecord } from "@/lib/chat/block-service";
import { describeSupabaseError } from "@/lib/chat/chat-utils";
import { updateAppSettings } from "@/lib/chat/app-settings";
import {
  DEFAULT_USER_PRIVACY_SETTINGS,
  loadUserPrivacySettings,
  saveUserPrivacySettings,
  type UserPrivacySettings,
} from "@/lib/chat/privacy-settings";
import { createClient } from "@/lib/supabase/client";
import type { UserProfile } from "@/types/chat";

type SectionId = "general" | "privacy" | "appearance" | "notifications";
const sections: { id: SectionId; label: string; icon: IconName }[] = [
  { id: "general", label: "Cài đặt chung", icon: "settings" },
  { id: "privacy", label: "Quyền riêng tư", icon: "lock" },
  { id: "appearance", label: "Giao diện", icon: "appearance" },
  { id: "notifications", label: "Thông báo", icon: "bell" },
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

function SettingCard({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4 sm:p-5 ${className}`}>{children}</section>;
}

function SettingRow({
  children,
  description,
  title,
}: {
  children: React.ReactNode;
  description?: string;
  title: string;
}) {
  return (
    <div className="flex items-center justify-between gap-5 border-b border-[var(--border-subtle)] py-4 first:pt-0 last:border-b-0 last:pb-0">
      <div className="min-w-0">
        <h4 className="text-sm font-medium text-[var(--foreground)]">{title}</h4>
        {description ? <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">{description}</p> : null}
      </div>
      {children}
    </div>
  );
}

function SelectControl({
  label,
  value,
  disabled,
  options,
  onChange,
}: {
  label: string;
  value: string;
  disabled?: boolean;
  options: { label: string; value: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <select
      aria-label={label}
      className="min-h-10 w-[min(13rem,48vw)] shrink-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3 text-sm text-[var(--foreground)] outline-none transition focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60"
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
      value={value}
    >
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  );
}

function ThemePreview({ theme }: { theme: AppTheme }) {
  return (
    <div aria-hidden="true" className={`relative h-[76px] overflow-hidden rounded-xl border p-2 ${theme === "dark" ? "border-[#34383f] bg-[#171a1e]" : theme === "light" ? "border-[#dce1e8] bg-[#eef2f8]" : "border-[#cfd5de] bg-gradient-to-r from-[#eef2f8] from-50% to-[#171a1e] to-50%"}`}>
      <span className={`absolute left-2 top-2 size-3 rounded-full ${theme === "dark" ? "bg-[#6ca8ff]" : "bg-[#a5c9ff]"}`} />
      <span className={`absolute left-7 top-2 h-5 w-12 rounded ${theme === "dark" ? "bg-[#41464c]" : "bg-white"}`} />
      <span className="absolute bottom-2 right-2 h-5 w-10 rounded bg-[#4b91e8]" />
    </div>
  );
}

function NotificationPreview({ enabled }: { enabled: boolean }) {
  return (
    <div aria-hidden="true" className="relative mx-auto h-[78px] w-[112px] pt-1">
      <div className={`relative h-[60px] rounded-t-lg border-2 ${enabled ? "border-[var(--accent)] bg-[var(--surface-elevated)]" : "border-[var(--border-subtle)] bg-[var(--surface-elevated)]/70"}`}>
        {enabled ? (
          <span className="absolute right-1.5 top-1.5 flex w-[72px] items-start gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-1.5 shadow-sm">
            <span className="mt-0.5 size-2 shrink-0 rounded-full bg-[var(--accent)]" />
            <span className="min-w-0 flex-1"><span className="block h-1.5 w-10 rounded bg-[var(--text-secondary)]" /><span className="mt-1 block h-1 w-full rounded bg-[var(--border-subtle)]" /></span>
          </span>
        ) : null}
      </div>
      <div className={`mx-[-6px] h-2.5 rounded-b-md border-2 ${enabled ? "border-[var(--accent)] bg-[var(--accent)]/15" : "border-[var(--border-subtle)] bg-[var(--surface-elevated)]"}`} />
    </div>
  );
}

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const [activeSection, setActiveSection] = useState<SectionId>("general");
  const [privacy, setPrivacy] = useState<UserPrivacySettings>(DEFAULT_USER_PRIVACY_SETTINGS);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [blockedProfiles, setBlockedProfiles] = useState<BlockedProfile[]>([]);
  const [isLoadingPrivacy, setIsLoadingPrivacy] = useState(true);
  const [showBlockedList, setShowBlockedList] = useState(false);
  const [busySetting, setBusySetting] = useState<keyof UserPrivacySettings | null>(null);
  const [unblockingId, setUnblockingId] = useState<string | null>(null);
  const [privacyError, setPrivacyError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const { theme, setTheme } = useAppTheme();
  const settings = useAppSettings();
  const { isClosing, closeWithAnimation } = useAnimatedClose(onClose);
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermission | "unsupported">(() =>
    typeof window === "undefined" ? "default" : "Notification" in window ? Notification.permission : "unsupported",
  );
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
      const { data, error } = await client.auth.getUser();
      if (error || !data.user) {
        if (activeRequest) {
          setPrivacyError("Không xác định được tài khoản hiện tại.");
          setIsLoadingPrivacy(false);
        }
        return;
      }
      const userId = data.user.id;
      if (activeRequest) setCurrentUserId(userId);
      const [privacyResult, blockedResult] = await Promise.all([
        loadUserPrivacySettings(client, userId),
        loadBlockedUsers(client, userId),
      ]);
      if (!activeRequest) return;
      if (privacyResult.error) {
        const error = privacyResult.error as { code?: string };
        setPrivacyError(error.code === "PGRST205" || error.code === "PGRST204" || error.code === "42P01"
          ? "Cần áp dụng migration 20261213000200_user_privacy_preferences.sql để bật các tùy chọn riêng tư."
          : describeSupabaseError(privacyResult.error));
      } else {
        setPrivacy(privacyResult.settings);
        updateAppSettings({ showReadReceipts: privacyResult.settings.show_read_receipts });
      }
      if (blockedResult.error) {
        setPrivacyError((current) => current ?? blockedResult.error);
      } else {
        const ownRecords = blockedResult.records.filter((record) => record.blocker_id === userId);
        if (ownRecords.length) {
          const { data: profiles, error: profilesError } = await client
            .from("profiles")
            .select("id, username, display_name, avatar_url")
            .in("id", ownRecords.map((record) => record.blocked_id));
          if (!activeRequest) return;
          if (profilesError) setPrivacyError((current) => current ?? describeSupabaseError(profilesError));
          const byId = new Map(((profiles ?? []) as UserProfile[]).map((profile) => [profile.id, profile]));
          setBlockedProfiles(ownRecords.map((record) => ({ record, profile: byId.get(record.blocked_id) ?? null })));
        } else {
          setBlockedProfiles([]);
        }
      }
      setIsLoadingPrivacy(false);
    })();
    return () => { activeRequest = false; };
  }, []);

  async function savePrivacy<K extends keyof UserPrivacySettings>(key: K, value: UserPrivacySettings[K]) {
    if (!currentUserId || busySetting) return;
    const client = createClient();
    if (!client) return;
    const previous = privacy;
    setPrivacy((current) => ({ ...current, [key]: value }));
    setPrivacyError(null);
    setFeedback(null);
    if (key === "show_read_receipts") updateAppSettings({ showReadReceipts: value as boolean });
    setBusySetting(key);
    const result = await saveUserPrivacySettings(client, currentUserId, { [key]: value });
    if (!result.saved) {
      setPrivacy(previous);
      if (key === "show_read_receipts") updateAppSettings({ showReadReceipts: previous.show_read_receipts });
      setPrivacyError(result.error ? describeSupabaseError(result.error) : "Không lưu được cài đặt riêng tư.");
    } else {
      setFeedback("Đã lưu cài đặt riêng tư.");
    }
    setBusySetting(null);
  }

  async function toggleBrowserNotifications(enabled: boolean) {
    setFeedback(null);
    if (!enabled) {
      updateAppSettings({ browserNotificationsEnabled: false });
      return;
    }
    if (!("Notification" in window)) {
      setNotificationPermission("unsupported");
      setFeedback("Trình duyệt này không hỗ trợ thông báo.");
      updateAppSettings({ browserNotificationsEnabled: false });
      return;
    }
    const permission = Notification.permission === "default"
      ? await Notification.requestPermission()
      : Notification.permission;
    setNotificationPermission(permission);
    if (permission !== "granted") {
      updateAppSettings({ browserNotificationsEnabled: false });
      setFeedback(permission === "denied" ? "Thông báo đang bị chặn trong cài đặt của trình duyệt." : "Chưa cấp quyền thông báo cho Haloo.");
      return;
    }
    updateAppSettings({ browserNotificationsEnabled: true });
    setFeedback("Đã bật thông báo trên trình duyệt.");
  }

  async function unblock(profile: UserProfile | null, record: BlockRecord) {
    if (!currentUserId || unblockingId) return;
    const client = createClient();
    if (!client) return;
    setUnblockingId(record.blocked_id);
    setPrivacyError(null);
    const result = await unblockUserAccount(client, currentUserId, record.blocked_id);
    if (result.error) setPrivacyError(result.error);
    else {
      setBlockedProfiles((current) => current.filter((item) => item.record.id !== record.id));
      setFeedback(profile ? `Đã bỏ chặn ${profile.display_name}.` : "Đã bỏ chặn tài khoản.");
    }
    setUnblockingId(null);
  }

  const sectionContent = activeSection === "general" ? (
    <>
      <div>
        <h4 className="mb-3 text-base font-semibold">Ngôn ngữ</h4>
        <SettingCard>
          <SettingRow description="Chọn ngôn ngữ ưu tiên cho tài khoản này trên thiết bị." title="Thay đổi ngôn ngữ">
            <SelectControl
              label="Ngôn ngữ"
              onChange={(value) => updateAppSettings({ language: value === "en" ? "en" : "vi" })}
              options={[{ value: "vi", label: "Tiếng Việt" }, { value: "en", label: "English" }]}
              value={settings.language}
            />
          </SettingRow>
        </SettingCard>
      </div>
      <p className="text-xs leading-5 text-[var(--text-secondary)]">Ngôn ngữ được lưu trên thiết bị này và đồng bộ thuộc tính ngôn ngữ của trang.</p>
    </>
  ) : activeSection === "privacy" ? (
    <>
      <div>
        <h4 className="mb-3 text-base font-semibold">Tin nhắn và cuộc gọi</h4>
        <SettingCard>
          <SettingRow description="Bật để gửi và hiển thị trạng thái đã xem trong đoạn chat." title={'Hiện trạng thái "Đã xem"'}>
            <SettingSwitch checked={privacy.show_read_receipts} disabled={isLoadingPrivacy || busySetting !== null} label={'Hiện trạng thái "Đã xem"'} onChange={(checked) => void savePrivacy("show_read_receipts", checked)} />
          </SettingRow>
          <SettingRow description="Ai được nhắn tin cho bạn" title="Cho phép nhắn tin">
            <SelectControl disabled={isLoadingPrivacy || busySetting !== null} label="Cho phép nhắn tin" onChange={(value) => void savePrivacy("direct_message_policy", value as UserPrivacySettings["direct_message_policy"])} options={[{ value: "everyone", label: "Tất cả mọi người" }, { value: "known", label: "Bạn bè hoặc người đã nhắn" }]} value={privacy.direct_message_policy} />
          </SettingRow>
          <SettingRow description="Ai được gọi điện cho bạn" title="Cho phép gọi điện">
            <SelectControl disabled={isLoadingPrivacy || busySetting !== null} label="Cho phép gọi điện" onChange={(value) => void savePrivacy("call_policy", value as UserPrivacySettings["call_policy"])} options={[{ value: "everyone", label: "Tất cả mọi người" }, { value: "nobody", label: "Không ai" }]} value={privacy.call_policy} />
          </SettingRow>
        </SettingCard>
      </div>

      <div>
        <h4 className="mb-3 text-base font-semibold">Chặn tin nhắn</h4>
        <SettingCard className="!p-2">
          <button aria-expanded={showBlockedList} className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-sm transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" onClick={() => setShowBlockedList((value) => !value)} type="button">
            <span className="min-w-0 flex-1 font-medium">Danh sách chặn</span>
            <span className="text-xs tabular-nums text-[var(--text-secondary)]">{blockedProfiles.length}</span>
            <Icon className={`size-4 text-[var(--text-secondary)] transition-transform ${showBlockedList ? "rotate-90" : ""}`} name="chevron" />
          </button>
          {showBlockedList ? (
            <div className="border-t border-[var(--border-subtle)] px-2 py-2">
              {isLoadingPrivacy ? <p className="px-2 py-4 text-sm text-[var(--text-secondary)]">Đang tải danh sách…</p> : blockedProfiles.length ? (
                <div className="divide-y divide-[var(--border-subtle)]">
                  {blockedProfiles.map(({ record, profile }) => (
                    <div className="flex min-w-0 items-center gap-3 py-3" key={record.id}>
                      {profile ? <ProfileAvatar className="size-9 shrink-0 text-xs" profile={profile} /> : <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)]"><Icon className="size-4" name="account" /></span>}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{profile?.display_name ?? "Tài khoản không còn tồn tại"}</p>
                        {profile?.username ? <p className="truncate text-xs text-[var(--text-secondary)]">@{profile.username}</p> : null}
                      </div>
                      <button className="min-h-9 shrink-0 rounded-lg px-3 text-xs font-semibold text-[var(--accent)] transition-colors hover:bg-[var(--accent)]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50" disabled={unblockingId !== null} onClick={() => void unblock(profile, record)} type="button">{unblockingId === record.blocked_id ? "Đang bỏ…" : "Bỏ chặn"}</button>
                    </div>
                  ))}
                </div>
              ) : <p className="px-2 py-4 text-sm text-[var(--text-secondary)]">Bạn chưa chặn tài khoản nào.</p>}
            </div>
          ) : null}
        </SettingCard>
      </div>

      <div>
        <h4 className="mb-3 text-base font-semibold">Nguồn tìm kiếm</h4>
        <SettingCard>
          <SettingRow description="Người khác có thể tìm bạn bằng username hoặc email đã xác minh." title="Cho phép người lạ tìm thấy và kết bạn">
            <SettingSwitch checked={privacy.discoverable} disabled={isLoadingPrivacy || busySetting !== null} label="Cho phép người lạ tìm thấy và kết bạn" onChange={(checked) => void savePrivacy("discoverable", checked)} />
          </SettingRow>
        </SettingCard>
      </div>
    </>
  ) : activeSection === "appearance" ? (
    <>
      <div>
        <h4 className="mb-3 text-base font-semibold">Cài đặt giao diện</h4>
        <SettingCard>
          <fieldset>
            <legend className="sr-only">Chọn giao diện</legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {([
                ["light", "Sáng"], ["dark", "Tối"], ["system", "Hệ thống"],
              ] as [AppTheme, string][]).map(([value, label]) => (
                <label className={`cursor-pointer rounded-2xl border p-2.5 transition-colors focus-within:ring-2 focus-within:ring-[var(--focus-ring)] ${theme === value ? "border-[var(--accent)] bg-[var(--accent)]/5" : "border-[var(--border-subtle)] hover:bg-[var(--surface-elevated)]"}`} key={value}>
                  <input checked={theme === value} className="sr-only" name="app-theme" onChange={() => setTheme(value)} type="radio" value={value} />
                  <ThemePreview theme={value} />
                  <span className="mt-3 flex items-center justify-center gap-2 text-sm font-medium">
                    <span aria-hidden="true" className={`grid size-[18px] place-items-center rounded-full border ${theme === value ? "border-[var(--accent)]" : "border-[var(--text-muted)]"}`}>{theme === value ? <span className="size-2.5 rounded-full bg-[var(--accent)]" /> : null}</span>
                    {label}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        </SettingCard>
      </div>
      <div>
        <h4 className="mb-3 text-base font-semibold">Hình nền chat</h4>
        <SettingCard>
          <SettingRow description="Làm mờ ảnh đại diện người đối thoại phía sau lịch sử tin nhắn." title="Sử dụng Avatar làm hình nền">
            <SettingSwitch checked={settings.useAvatarChatBackground} label="Sử dụng Avatar làm hình nền" onChange={(checked) => updateAppSettings({ useAvatarChatBackground: checked })} />
          </SettingRow>
        </SettingCard>
      </div>
    </>
  ) : (
    <>
      <div>
        <h4 className="mb-1 text-base font-semibold">Cài đặt thông báo</h4>
        <p className="mb-3 text-sm text-[var(--text-secondary)]">Nhận được thông báo mỗi khi có tin nhắn mới</p>
        <SettingCard>
          <fieldset>
            <legend className="sr-only">Thông báo trên trình duyệt</legend>
            <div className="grid grid-cols-2 gap-3">
              {([true, false] as const).map((enabled) => (
                <button aria-pressed={settings.browserNotificationsEnabled === enabled} className={`rounded-2xl border p-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${settings.browserNotificationsEnabled === enabled ? "border-[var(--accent)] bg-[var(--accent)]/5" : "border-[var(--border-subtle)] hover:bg-[var(--surface-elevated)]"}`} key={String(enabled)} onClick={() => void toggleBrowserNotifications(enabled)} type="button">
                  <NotificationPreview enabled={enabled} />
                  <span className="mt-1 flex items-center justify-center gap-2 text-sm font-medium">
                    <span aria-hidden="true" className={`grid size-[18px] place-items-center rounded-full border ${settings.browserNotificationsEnabled === enabled ? "border-[var(--accent)]" : "border-[var(--text-muted)]"}`}>{settings.browserNotificationsEnabled === enabled ? <span className="size-2.5 rounded-full bg-[var(--accent)]" /> : null}</span>
                    {enabled ? "Bật" : "Tắt"}
                  </span>
                </button>
              ))}
            </div>
          </fieldset>
          <p className="mt-4 text-xs leading-5 text-[var(--text-secondary)]" role="status">
            {notificationPermission === "unsupported" ? "Trình duyệt không hỗ trợ thông báo." : notificationPermission === "denied" ? "Quyền thông báo đã bị chặn trong trình duyệt." : settings.browserNotificationsEnabled && notificationPermission === "granted" ? "Thông báo trình duyệt đang bật." : "Chọn Bật để cấp quyền thông báo cho Haloo."}
          </p>
        </SettingCard>
      </div>
      <div>
        <h4 className="mb-3 text-base font-semibold">Âm thanh thông báo</h4>
        <SettingCard>
          <SettingRow description="Phát âm thanh khi có tin nhắn và thông báo mới ở cuộc trò chuyện khác." title="Phát âm thanh khi có tin nhắn & thông báo mới">
            <SettingSwitch checked={settings.messageSoundEnabled} label="Phát âm thanh khi có tin nhắn và thông báo mới" onChange={(checked) => updateAppSettings({ messageSoundEnabled: checked })} />
          </SettingRow>
        </SettingCard>
      </div>
    </>
  );

  return (
    <div className="motion-overlay fixed inset-0 z-[100] flex items-center justify-center bg-black/65 p-2 sm:p-5" data-motion-closing={isClosing || undefined} onMouseDown={(event) => { if (event.target === event.currentTarget) closeWithAnimation(); }}>
      <section aria-labelledby="settings-dialog-heading" aria-modal="true" className="relative flex h-[min(92dvh,900px)] w-full max-w-[1050px] flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--background)] text-[var(--foreground)] shadow-2xl md:flex-row" data-motion-closing={isClosing || undefined} role="dialog">
        <aside className="flex max-h-[10rem] w-full shrink-0 flex-col border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] p-2 md:max-h-none md:w-[230px] md:border-b-0 md:border-r md:p-4">
          <div className="flex shrink-0 items-center justify-between px-3 py-2 md:py-3">
            <h2 className="text-lg font-semibold md:text-xl" id="settings-dialog-heading">Cài đặt</h2>
            <button aria-label="Đóng cài đặt" className="grid size-9 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] md:hidden" onClick={closeWithAnimation} type="button"><Icon className="size-5" name="close" /></button>
          </div>
          <nav aria-label="Các mục cài đặt" className="mt-1 flex min-h-0 gap-1 overflow-x-auto overflow-y-hidden md:mt-2 md:flex-1 md:flex-col md:overflow-x-hidden md:overflow-y-auto">
            {sections.map((section) => (
              <button aria-current={activeSection === section.id ? "page" : undefined} className={`flex min-h-10 w-auto shrink-0 items-center gap-2 rounded-xl px-3 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] md:min-h-11 md:w-full md:gap-3 md:text-sm ${activeSection === section.id ? "bg-[var(--active-surface)] font-medium text-[var(--foreground)]" : "text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"}`} key={section.id} onClick={() => { setActiveSection(section.id); setFeedback(null); }} type="button">
                <Icon className="size-4 shrink-0 md:size-5" name={section.icon} />
                <span>{section.label}</span>
              </button>
            ))}
          </nav>
        </aside>

        <main className="relative min-h-0 min-w-0 flex-1 overflow-y-auto px-4 pb-6 pt-5 sm:px-8 sm:pt-7">
          <button aria-label="Đóng cài đặt" className="absolute right-4 top-3 z-10 hidden size-10 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] md:grid" onClick={closeWithAnimation} type="button"><Icon className="size-5" name="close" /></button>
          <div className="motion-content-enter mx-auto max-w-2xl" key={activeSection}>
            <h3 className="mb-5 pr-12 text-xl font-semibold sm:text-2xl">{active.label}</h3>
            <div className="space-y-6">{sectionContent}</div>
            {privacyError ? <p className="mt-4 text-sm text-[var(--status-error)]" role="alert">{privacyError}</p> : null}
            {feedback ? <p className="mt-4 text-sm text-[var(--status-success)]" role="status">{feedback}</p> : null}
          </div>
        </main>
      </section>
    </div>
  );
}
