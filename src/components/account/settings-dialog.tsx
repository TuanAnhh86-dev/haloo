"use client";

import type { FormEvent } from "react";
import { useEffect, useState } from "react";
import { PasswordInput } from "@/components/auth/password-input";
import { getPasswordUpdateErrorMessage } from "@/lib/auth/password-errors";
import { Icon, type IconName } from "@/components/chat/shared/chat-icons";
import { ProfileAvatar } from "@/components/chat/shared/user-avatar";
import { useAppTheme } from "@/components/theme/theme-provider";
import { APP_THEMES, CHAT_PATTERNS, toRemoteThemePreference, type ChatPatternId, type ThemeOption } from "@/lib/theme/themes";
import { translateUiText } from "@/lib/i18n/ui-translations";
import { useAppSettings } from "@/hooks/use-app-settings";
import { useAnimatedClose } from "@/hooks/use-animated-close";
import { loadBlockedUsers, unblockUserAccount, type BlockRecord } from "@/lib/chat/block-service";
import { describeSupabaseError } from "@/lib/chat/chat-utils";
import { updateAppSettings } from "@/lib/chat/app-settings";
import { playMessageNotificationChime } from "@/lib/chat/mute-and-notification";
import { publishProfileUpdate } from "@/lib/auth/profile-events";
import {
  DEFAULT_USER_PRIVACY_SETTINGS,
  loadUserPrivacySettings,
  saveUserPrivacySettings,
  type UserPrivacySettings,
} from "@/lib/chat/privacy-settings";
import {
  syncBrowserPushSubscription,
  unsubscribeBrowserPushSubscription,
} from "@/lib/push/push-client";
import { createClient } from "@/lib/supabase/client";
import { notifyOtherSessionsOfPasswordChange } from "@/lib/auth/session-invalidation";
import type { UserProfile } from "@/types/chat";
import { LocalizedText } from "@/components/common/localized-text";

type SectionId = "general" | "privacy" | "appearance" | "notifications";
const sections: { id: SectionId; icon: IconName }[] = [
  { id: "general", icon: "settings" },
  { id: "privacy", icon: "lock" },
  { id: "appearance", icon: "appearance" },
  { id: "notifications", icon: "bell" },
];

const settingsTranslations = {
  vi: {
    appTitle: "Cài đặt",
    navGeneral: "Cài đặt chung",
    navPrivacy: "Quyền riêng tư",
    navAppearance: "Giao diện",
    navNotifications: "Thông báo",
    languageTitle: "Ngôn ngữ",
    changeLanguage: "Thay đổi ngôn ngữ",
    languageLabel: "Ngôn ngữ",
    vietnamese: "Tiếng Việt",
    english: "English",
    securityTitle: "Bảo mật",
    backLabel: "Quay lại",
    changePasswordTitle: "Đổi mật khẩu",
    oldPasswordLabel: "Mật khẩu cũ",
    oldPasswordPlaceholder: "Nhập mật khẩu hiện tại",
    optionalOldPasswordPlaceholder: "Để trống nếu đăng nhập bằng Google",
    newPasswordLabel: "Mật khẩu mới",
    newPasswordPlaceholder: "Tối thiểu 6 ký tự",
    confirmPasswordLabel: "Nhập lại mật khẩu mới",
    confirmPasswordPlaceholder: "Nhập lại mật khẩu mới",
    savePassword: "Cập nhật mật khẩu",
    savingPassword: "Đang cập nhật…",
    oldPasswordRequired: "Vui lòng nhập mật khẩu cũ.",
    oldPasswordIncorrect: "Mật khẩu cũ không đúng.",
    passwordTooShort: "Mật khẩu mới cần có ít nhất 6 ký tự.",
    passwordMismatch: "Xác nhận mật khẩu mới không khớp.",
    passwordSameAsOld: "Mật khẩu mới phải khác mật khẩu cũ.",
    passwordUpdated: "Đã cập nhật mật khẩu thành công.",
    messagesCalls: "Tin nhắn và cuộc gọi",
    showProfileDetails: "Cho phép người khác xem hồ sơ cá nhân",
    readReceipts: 'Hiện trạng thái "Đã xem"',
    activityStatus: "Hiển thị trạng thái hoạt động",
    activityOn: "Đang bật",
    activityOff: "Đang tắt",
    allowMessages: "Cho phép nhắn tin",
    everyone: "Tất cả mọi người",
    friends: "Bạn bè",
    allowCalls: "Cho phép gọi điện",
    friendsAndContacted: "Bạn bè và người từng liên hệ",
    nobody: "Không ai",
    allowFriendRequests: "Lời mời kết bạn",
    blockedOnLabel: "Đã chặn ngày ",
    blockedMessages: "Chặn tin nhắn",
    blockedList: "Danh sách chặn",
    loading: "Đang tải…",
    accountUnavailable: "Tài khoản không còn tồn tại",
    unblock: "Bỏ chặn",
    unblocking: "Đang bỏ…",
    noBlockedUsers: "Bạn chưa chặn tài khoản nào.",
    unblockDone: "Đã bỏ chặn tài khoản.",
    discoverySource: "Nguồn tìm kiếm",
    discoverEmail: "Cho phép tìm bằng email và username",
    discoverPhone: "Cho phép tìm kiếm qua số điện thoại",
    discoverPhoneHasNumber: "Số điện thoại: ",
    discoverPhoneNoNumber: "Chưa có số điện thoại.",
    phoneRequired: "Hãy thêm số điện thoại trong Thông tin cá nhân trước khi bật tìm kiếm bằng số.",
    appearanceTitle: "Chủ đề bảng màu",
    chooseAppearance: "Chọn chủ đề giao diện",
    patternTitle: "Họa tiết nền khung chat",
    choosePattern: "Chọn họa tiết nền khung chat",
    lightBadge: "Sáng",
    darkBadge: "Tối",
    light: "Sáng",
    dark: "Tối",
    system: "Hệ thống",
    browserNotificationsTitle: "Cài đặt thông báo",
    browserNotificationsLegend: "Thông báo trên trình duyệt",
    on: "Bật",
    off: "Tắt",
    notificationUnsupported: "Trình duyệt không hỗ trợ thông báo.",
    notificationDenied: "Quyền thông báo đang bị trình duyệt chặn. Hãy bấm biểu tượng ổ khóa cạnh thanh địa chỉ để cho phép.",
    notificationEnabled: "Thông báo trình duyệt đang bật.",
    notificationPrompt: "Chọn Bật để cấp quyền thông báo cho Haloo.",
    soundTitle: "Âm thanh thông báo",
    soundLabel: "Phát âm thanh khi có tin nhắn và thông báo mới",
    messagePreviewTitle: "Hiển thị nội dung tin nhắn",
    messagePreviewLabel: "Xem trước nội dung tin nhắn khi có thông báo đến",
    friendRequestNotifTitle: "Thông báo lời mời kết bạn",
    friendRequestNotifLabel: "Nhận thông báo khi có lời mời hoặc được chấp nhận kết bạn",
    messageRequestNotifTitle: "Thông báo tin nhắn chờ",
    messageRequestNotifLabel: "Nhận thông báo khi người lạ gửi tin nhắn chờ",
    supabaseUnavailable: "Chưa kết nối được Supabase.",
    userUnavailable: "Không xác định được tài khoản hiện tại.",
    privacyMigration: "Cần áp dụng migration quyền riêng tư mới nhất trên Supabase.",
    activityMigration: "Không đọc được profiles.show_activity_status. Hãy chạy 20261213000100_activity_status_privacy.sql; migration 003 không tạo cột này.",
    privacySaveFailed: "Không lưu được cài đặt quyền riêng tư.",
    privacySaved: "Đã lưu cài đặt quyền riêng tư.",
    activitySavedOn: "Đã bật trạng thái hoạt động.",
    activitySavedOff: "Đã tắt trạng thái hoạt động.",
    activitySaveFailed: "Không lưu được trạng thái hoạt động. Vui lòng thử lại.",
    unblockFailed: "Không thể bỏ chặn tài khoản. Vui lòng thử lại.",
    closeSettings: "Đóng cài đặt",
    settingsSections: "Các mục cài đặt",
    close: "Đóng",
    emptySearch: "Không tìm thấy kết quả phù hợp.",
  },
  en: {
    appTitle: "Settings",
    navGeneral: "General",
    navPrivacy: "Privacy",
    navAppearance: "Appearance",
    navNotifications: "Notifications",
    languageTitle: "Language",
    changeLanguage: "Change language",
    languageLabel: "Language",
    vietnamese: "Vietnamese",
    english: "English",
    securityTitle: "Security",
    backLabel: "Back",
    changePasswordTitle: "Change password",
    oldPasswordLabel: "Current password",
    oldPasswordPlaceholder: "Enter current password",
    optionalOldPasswordPlaceholder: "Leave blank if signed in with Google",
    newPasswordLabel: "New password",
    newPasswordPlaceholder: "At least 6 characters",
    confirmPasswordLabel: "Confirm new password",
    confirmPasswordPlaceholder: "Re-enter new password",
    savePassword: "Update password",
    savingPassword: "Updating…",
    oldPasswordRequired: "Please enter your current password.",
    oldPasswordIncorrect: "Current password is incorrect.",
    passwordTooShort: "New password must be at least 6 characters.",
    passwordMismatch: "Passwords do not match.",
    passwordSameAsOld: "New password must be different from your current password.",
    passwordUpdated: "Password updated successfully.",
    messagesCalls: "Messages and calls",
    showProfileDetails: "Allow others to view my profile details",
    readReceipts: "Show read receipts",
    activityStatus: "Show activity status",
    activityOn: "On",
    activityOff: "Off",
    allowMessages: "Allow messages",
    everyone: "Everyone",
    friends: "Friends",
    allowCalls: "Allow calls",
    friendsAndContacted: "Friends and people you have contacted",
    nobody: "No one",
    allowFriendRequests: "Friend requests",
    blockedOnLabel: "Blocked on ",
    blockedMessages: "Message blocking",
    blockedList: "Blocked list",
    loading: "Loading…",
    accountUnavailable: "This account is no longer available",
    unblock: "Unblock",
    unblocking: "Unblocking…",
    noBlockedUsers: "You have not blocked anyone.",
    unblockDone: "Account unblocked.",
    discoverySource: "Search visibility",
    discoverEmail: "Allow search by email and username",
    discoverPhone: "Allow search by phone number",
    discoverPhoneHasNumber: "Phone number: ",
    discoverPhoneNoNumber: "No phone number added.",
    phoneRequired: "Add a phone number in Personal Information before enabling phone search.",
    appearanceTitle: "Color theme",
    chooseAppearance: "Choose color theme",
    patternTitle: "Chat canvas texture",
    choosePattern: "Choose chat canvas texture",
    lightBadge: "Light",
    darkBadge: "Dark",
    light: "Light",
    dark: "Dark",
    system: "System",
    browserNotificationsTitle: "Browser notifications",
    browserNotificationsLegend: "Browser notifications",
    on: "On",
    off: "Off",
    notificationUnsupported: "This browser does not support notifications.",
    notificationDenied: "Notifications are blocked in your browser settings. Click the lock icon next to the address bar to allow notifications.",
    notificationEnabled: "Browser notifications are on.",
    notificationPrompt: "Choose On to allow notifications from Haloo.",
    soundTitle: "Notification sound",
    soundLabel: "Play a sound for new messages and notifications",
    messagePreviewTitle: "Message preview",
    messagePreviewLabel: "Show message content in notifications",
    friendRequestNotifTitle: "Friend request notifications",
    friendRequestNotifLabel: "Notify me about friend requests and acceptances",
    messageRequestNotifTitle: "Message request notifications",
    messageRequestNotifLabel: "Notify me about incoming message requests",
    supabaseUnavailable: "Could not connect to Supabase.",
    userUnavailable: "Could not identify the current account.",
    privacyMigration: "Apply the latest privacy settings migration to Supabase.",
    activityMigration: "Could not read profiles.show_activity_status. Apply 20261213000100_activity_status_privacy.sql; migration 003 does not create this column.",
    privacySaveFailed: "Could not save privacy settings.",
    privacySaved: "Privacy settings saved.",
    activitySavedOn: "Activity status is on.",
    activitySavedOff: "Activity status is off.",
    activitySaveFailed: "Could not save activity status. Please try again.",
    unblockFailed: "Could not unblock this account. Please try again.",
    closeSettings: "Close settings",
    settingsSections: "Settings sections",
    close: "Close",
    emptySearch: "No matching results.",
  },
} as const;

const sectionLabelKeys: Record<SectionId, keyof typeof settingsTranslations.vi> = {
  general: "navGeneral",
  privacy: "navPrivacy",
  appearance: "navAppearance",
  notifications: "navNotifications",
};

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
      className={`relative h-7 w-12 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-elevated)] disabled:cursor-not-allowed disabled:opacity-50 ${checked ? "bg-[var(--message-outgoing)]" : "bg-[var(--text-muted)]"}`}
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
  return <section className={`rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4 shadow-sm sm:p-5 ${className}`}>{children}</section>;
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
    <div className="flex items-center justify-between gap-4 border-b border-[var(--border-subtle)] py-4 first:pt-0 last:border-b-0 last:pb-0 sm:gap-6 sm:py-5">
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
    <div className="relative w-[min(15rem,47vw)] shrink-0">
      <select
        aria-label={label}
        className="min-h-11 w-full appearance-none rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3 pr-10 text-sm text-[var(--foreground)] outline-none transition hover:border-[var(--text-muted)] focus-visible:border-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:cursor-not-allowed disabled:opacity-60"
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        value={value}
      >
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      <Icon className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 rotate-90 text-[var(--text-secondary)]" name="chevron" />
    </div>
  );
}

function ThemePreview({ option }: { option: ThemeOption }) {
  const isDark = option.colorScheme === "dark";
  return (
    <div
      aria-hidden="true"
      className="relative flex h-[76px] overflow-hidden rounded-xl border p-1.5 gap-1.5"
      style={{
        backgroundColor: option.preview.canvas,
        borderColor: isDark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.08)",
      }}
    >
      <div
        className="flex w-7 shrink-0 flex-col justify-between rounded-lg p-1.5"
        style={{ backgroundColor: option.preview.sidebar }}
      >
        <div className="space-y-1">
          <span className="block h-1.5 w-full rounded-full opacity-35" style={{ backgroundColor: option.preview.ink }} />
          <span className="block h-1.5 w-3/4 rounded-full opacity-25" style={{ backgroundColor: option.preview.ink }} />
        </div>
        <span className="size-2.5 rounded-full" style={{ backgroundColor: option.preview.accent }} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-1.5 px-1">
        <span
          className="h-3.5 w-[58%] rounded-full border"
          style={{
            backgroundColor: option.preview.card,
            borderColor: isDark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.07)",
          }}
        />
        <span
          className="h-3.5 w-[66%] self-end rounded-full"
          style={{ backgroundColor: option.preview.sent }}
        />
      </div>
    </div>
  );
}

function PatternPreview({ patternId }: { patternId: ChatPatternId }) {
  return (
    <div
      aria-hidden="true"
      className="chat-canvas-preview relative flex h-[60px] flex-col justify-center gap-1.5 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--chat-canvas)] px-2.5"
      data-preview-pattern={patternId}
    >
      <span className="h-2.5 w-10 rounded-full border border-[var(--border-subtle)] bg-[var(--message-incoming)]" />
      <span className="h-2.5 w-12 self-end rounded-full bg-[var(--message-outgoing)]" />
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
  const [activityStatusEnabled, setActivityStatusEnabled] = useState(true);
  const [isSavingActivityStatus, setIsSavingActivityStatus] = useState(false);
  const [phoneNumber, setPhoneNumber] = useState("");
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [blockedProfiles, setBlockedProfiles] = useState<BlockedProfile[]>([]);
  const [isLoadingPrivacy, setIsLoadingPrivacy] = useState(true);
  const [showBlockedList, setShowBlockedList] = useState(false);
  const [busySetting, setBusySetting] = useState<keyof UserPrivacySettings | null>(null);
  const [unblockingId, setUnblockingId] = useState<string | null>(null);
  const [privacyError, setPrivacyError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [isPasswordViewOpen, setIsPasswordViewOpen] = useState(false);
  const [currentUserEmail, setCurrentUserEmail] = useState("");
  const [hasPasswordIdentity, setHasPasswordIdentity] = useState(true);
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordFormKey, setPasswordFormKey] = useState(0);
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordNotice, setPasswordNotice] = useState<string | null>(null);
  const { theme, pattern, setTheme, setPattern } = useAppTheme();
  const settings = useAppSettings();
  const { isClosing, closeWithAnimation } = useAnimatedClose(onClose);
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermission | "unsupported">(() =>
    typeof window === "undefined" ? "default" : "Notification" in window ? Notification.permission : "unsupported",
  );
  const t = <Key extends keyof typeof settingsTranslations.vi>(key: Key) => settingsTranslations[settings.language][key];
  const active = sections.find((section) => section.id === activeSection) ?? sections[0];
  const activeLabel = t(sectionLabelKeys[active.id]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") closeWithAnimation();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeWithAnimation]);

  useEffect(() => {
    const syncNotificationPermission = () => {
      if (document.visibilityState !== "visible") return;
      const permission = "Notification" in window ? Notification.permission : "unsupported";
      setNotificationPermission(permission);
      if (permission !== "granted" && settings.browserNotificationsEnabled) {
        updateAppSettings({ browserNotificationsEnabled: false });
      }
    };
    window.addEventListener("focus", syncNotificationPermission);
    document.addEventListener("visibilitychange", syncNotificationPermission);
    return () => {
      window.removeEventListener("focus", syncNotificationPermission);
      document.removeEventListener("visibilitychange", syncNotificationPermission);
    };
  }, [settings.browserNotificationsEnabled]);

  useEffect(() => {
    const client = createClient();
    if (!client) {
      const timeout = window.setTimeout(() => {
        setPrivacyError(settingsTranslations[settings.language].supabaseUnavailable);
        setIsLoadingPrivacy(false);
      }, 0);
      return () => window.clearTimeout(timeout);
    }
    let activeRequest = true;
    void (async () => {
      const { data, error } = await client.auth.getUser();
      if (error || !data.user) {
        if (activeRequest) {
          setPrivacyError(settingsTranslations[settings.language].userUnavailable);
          setIsLoadingPrivacy(false);
        }
        return;
      }
      const userId = data.user.id;
      const userEmail = data.user.email?.trim() ?? "";
      const hasEmailProvider = Boolean(
        data.user.identities?.some((identity) => identity.provider === "email") ||
          data.user.app_metadata?.provider === "email",
      );
      if (activeRequest) {
        setCurrentUserId(userId);
        setCurrentUserEmail(userEmail);
        setHasPasswordIdentity(hasEmailProvider);
      }
      const [privacyResult, blockedResult, activityStatusResult, phoneResult] = await Promise.all([
        loadUserPrivacySettings(client, userId),
        loadBlockedUsers(client, userId),
        client.from("profiles").select("show_activity_status").eq("id", userId).maybeSingle(),
        client.from("user_private_profiles").select("phone_number").eq("user_id", userId).maybeSingle(),
      ]);
      if (!activeRequest) return;
      if (privacyResult.error) {
        const error = privacyResult.error as { code?: string };
        setPrivacyError(error.code === "PGRST205" || error.code === "PGRST204" || error.code === "42P01"
          ? settingsTranslations[settings.language].privacyMigration
          : describeSupabaseError(privacyResult.error));
      } else {
        setPrivacy(privacyResult.settings);
        updateAppSettings({
          showReadReceipts: privacyResult.settings.show_read_receipts,
          friendRequestNotificationsEnabled: privacyResult.settings.friend_request_notifications_enabled,
          messageRequestNotificationsEnabled: privacyResult.settings.message_request_notifications_enabled,
          ...(privacyResult.hasExtendedPreferences
            ? { showMessagePreview: privacyResult.settings.show_message_preview }
            : {}),
        });
      }
      if (activityStatusResult.error) {
        const error = activityStatusResult.error as { code?: string };
        setPrivacyError((current) => current ?? (error.code === "PGRST204" || error.code === "PGRST205" || error.code === "42703"
          ? `${settingsTranslations[settings.language].activityMigration} (${error.code})`
          : describeSupabaseError(activityStatusResult.error)));
      } else {
        setActivityStatusEnabled(activityStatusResult.data?.show_activity_status !== false);
      }
      if (phoneResult.error) {
        setPrivacyError((current) => current ?? describeSupabaseError(phoneResult.error));
      } else {
        setPhoneNumber(phoneResult.data?.phone_number?.trim() ?? "");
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
  }, [settings.language]);

  async function savePrivacy<K extends keyof UserPrivacySettings>(key: K, value: UserPrivacySettings[K]) {
    if (!currentUserId || busySetting) return;
    if (key === "discoverable_by_phone" && value === true && !phoneNumber) {
      setPrivacyError(t("phoneRequired"));
      return;
    }
    const client = createClient();
    if (!client) return;
    const previous = privacy;
    setPrivacy((current) => ({ ...current, [key]: value }));
    setPrivacyError(null);
    setFeedback(null);
    if (key === "show_read_receipts") updateAppSettings({ showReadReceipts: value as boolean });
    if (key === "friend_request_notifications_enabled") updateAppSettings({ friendRequestNotificationsEnabled: value as boolean });
    if (key === "message_request_notifications_enabled") updateAppSettings({ messageRequestNotificationsEnabled: value as boolean });
    setBusySetting(key);
    const result = await saveUserPrivacySettings(client, currentUserId, { [key]: value });
    if (!result.saved) {
      setPrivacy(previous);
      if (key === "show_read_receipts") updateAppSettings({ showReadReceipts: previous.show_read_receipts });
      if (key === "friend_request_notifications_enabled") updateAppSettings({ friendRequestNotificationsEnabled: previous.friend_request_notifications_enabled });
      if (key === "message_request_notifications_enabled") updateAppSettings({ messageRequestNotificationsEnabled: previous.message_request_notifications_enabled });
      setPrivacyError(result.error ? describeSupabaseError(result.error) : t("privacySaveFailed"));
    } else {
      setFeedback(t("privacySaved"));
    }
    setBusySetting(null);
  }

  async function saveActivityStatus(enabled: boolean) {
    if (!currentUserId || isSavingActivityStatus) return;
    const client = createClient();
    if (!client) {
      setPrivacyError(t("supabaseUnavailable"));
      return;
    }
    const previous = activityStatusEnabled;
    setActivityStatusEnabled(enabled);
    setIsSavingActivityStatus(true);
    setPrivacyError(null);
    setFeedback(null);
    publishProfileUpdate({ show_activity_status: enabled });

    const { data, error } = await client
      .from("profiles")
      .update({ show_activity_status: enabled })
      .eq("id", currentUserId)
      .select("id")
      .maybeSingle();
    if (error || !data) {
      setActivityStatusEnabled(previous);
      publishProfileUpdate({ show_activity_status: previous });
      setPrivacyError(t("activitySaveFailed"));
    } else {
      setFeedback(enabled ? t("activitySavedOn") : t("activitySavedOff"));
    }
    setIsSavingActivityStatus(false);
  }

  async function syncExtendedPreference<K extends keyof UserPrivacySettings>(
    key: K,
    value: UserPrivacySettings[K],
  ) {
    setPrivacy((current) => ({ ...current, [key]: value }));
    if (!currentUserId) return;
    const client = createClient();
    if (!client) return;
    await saveUserPrivacySettings(client, currentUserId, { [key]: value });
  }

  async function toggleBrowserNotifications(enabled: boolean) {
    setFeedback(null);
    if (!enabled) {
      updateAppSettings({ browserNotificationsEnabled: false });
      void syncExtendedPreference("browser_notifications_enabled", false);
      void unsubscribeBrowserPushSubscription();
      return;
    }
    if (!("Notification" in window)) {
      setNotificationPermission("unsupported");
      setFeedback(t("notificationUnsupported"));
      updateAppSettings({ browserNotificationsEnabled: false });
      void syncExtendedPreference("browser_notifications_enabled", false);
      return;
    }
    let permission: NotificationPermission;
    try {
      permission = Notification.permission === "default"
        ? await Notification.requestPermission()
        : Notification.permission;
    } catch {
      updateAppSettings({ browserNotificationsEnabled: false });
      void syncExtendedPreference("browser_notifications_enabled", false);
      setFeedback(t("notificationDenied"));
      return;
    }
    setNotificationPermission(permission);
    if (permission !== "granted") {
      updateAppSettings({ browserNotificationsEnabled: false });
      void syncExtendedPreference("browser_notifications_enabled", false);
      setFeedback(permission === "denied" ? t("notificationDenied") : t("notificationPrompt"));
      return;
    }
    updateAppSettings({ browserNotificationsEnabled: true });
    void syncExtendedPreference("browser_notifications_enabled", true);
    void syncBrowserPushSubscription();
    setFeedback(t("notificationEnabled"));
  }

  async function unblock(profile: UserProfile | null, record: BlockRecord) {
    if (!currentUserId || unblockingId) return;
    const client = createClient();
    if (!client) return;
    setUnblockingId(record.blocked_id);
    setPrivacyError(null);
    const result = await unblockUserAccount(client, currentUserId, record.blocked_id);
    if (result.error) setPrivacyError(t("unblockFailed"));
    else {
      setBlockedProfiles((current) => current.filter((item) => item.record.id !== record.id));
      setFeedback(profile ? `${t("unblockDone")} ${profile.display_name}` : t("unblockDone"));
    }
    setUnblockingId(null);
  }

  async function handlePasswordSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isUpdatingPassword) return;
    setPasswordError(null);
    setPasswordNotice(null);

    if (hasPasswordIdentity && !oldPassword) {
      setPasswordError(t("oldPasswordRequired"));
      return;
    }

    if (newPassword.length < 6) {
      setPasswordError(t("passwordTooShort"));
      return;
    }

    if (newPassword !== confirmPassword) {
      setPasswordError(t("passwordMismatch"));
      return;
    }

    if (oldPassword && newPassword === oldPassword) {
      setPasswordError(t("passwordSameAsOld"));
      return;
    }

    const client = createClient();
    if (!client) {
      setPasswordError(t("supabaseUnavailable"));
      return;
    }

    setIsUpdatingPassword(true);
    try {
      if (hasPasswordIdentity && currentUserEmail) {
        const { error: verifyError } = await client.auth.signInWithPassword({
          email: currentUserEmail,
          password: oldPassword,
        });
        if (verifyError) {
          const message = verifyError.message?.toLowerCase() ?? "";
          if (
            verifyError.code === "invalid_credentials" ||
            message.includes("invalid login credentials")
          ) {
            setPasswordError(t("oldPasswordIncorrect"));
          } else {
            setPasswordError(getPasswordUpdateErrorMessage(verifyError, settings.language));
          }
          return;
        }
      }

      const { error: updateError } = await client.auth.updateUser({
        password: newPassword,
      });
      if (updateError) {
        setPasswordError(getPasswordUpdateErrorMessage(updateError, settings.language));
        return;
      }
      const { data: currentUserResult } = await client.auth.getUser();
      if (currentUserResult.user) {
        await client.auth.signOut({ scope: "others" });
        await notifyOtherSessionsOfPasswordChange(client, currentUserResult.user.id);
      }
      setHasPasswordIdentity(true);
      setOldPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordFormKey((value) => value + 1);
      setPasswordNotice(t("passwordUpdated"));
    } catch (caughtError) {
      setPasswordError(getPasswordUpdateErrorMessage(caughtError, settings.language));
    } finally {
      setIsUpdatingPassword(false);
    }
  }

  const sectionContent = activeSection === "general" ? (
    isPasswordViewOpen ? (
      <div className="space-y-4">
        <button
          className="inline-flex min-h-9 items-center gap-2 rounded-xl px-2.5 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          onClick={() => {
            setIsPasswordViewOpen(false);
            setPasswordError(null);
            setPasswordNotice(null);
          }}
          type="button"
        >
          <Icon className="size-4" name="back" />
          <span>{t("backLabel")}</span>
        </button>
        <div>
          <h4 className="mb-3 text-base font-semibold">{t("changePasswordTitle")}</h4>
          <SettingCard>
            <form className="space-y-4" key={passwordFormKey} onSubmit={(event) => void handlePasswordSubmit(event)}>
              <PasswordInput
                autoComplete="current-password"
                disabled={isUpdatingPassword}
                id="settings-old-password"
                label={t("oldPasswordLabel")}
                onChange={(value) => {
                  setOldPassword(value);
                  if (passwordError) setPasswordError(null);
                  if (passwordNotice) setPasswordNotice(null);
                }}
                placeholder={hasPasswordIdentity ? t("oldPasswordPlaceholder") : t("optionalOldPasswordPlaceholder")}
                required={hasPasswordIdentity}
                value={oldPassword}
              />
              <PasswordInput
                autoComplete="new-password"
                disabled={isUpdatingPassword}
                id="settings-new-password"
                label={t("newPasswordLabel")}
                minLength={6}
                onChange={(value) => {
                  setNewPassword(value);
                  if (passwordError) setPasswordError(null);
                  if (passwordNotice) setPasswordNotice(null);
                }}
                placeholder={t("newPasswordPlaceholder")}
                required
                value={newPassword}
              />
              <PasswordInput
                autoComplete="new-password"
                disabled={isUpdatingPassword}
                id="settings-confirm-password"
                label={t("confirmPasswordLabel")}
                minLength={6}
                onChange={(value) => {
                  setConfirmPassword(value);
                  if (passwordError) setPasswordError(null);
                  if (passwordNotice) setPasswordNotice(null);
                }}
                placeholder={t("confirmPasswordPlaceholder")}
                required
                value={confirmPassword}
              />
              {passwordError ? (
                <p className="rounded-xl bg-[var(--status-error-surface)] px-3.5 py-2.5 text-sm text-[var(--status-error)]" role="alert">
                  {passwordError}
                </p>
              ) : null}
              {passwordNotice ? (
                <p className="rounded-xl bg-[var(--status-success-surface)] px-3.5 py-2.5 text-sm text-[var(--status-success)]" role="status">
                  {passwordNotice}
                </p>
              ) : null}
              <div className="flex justify-end pt-1">
                <button
                  className="inline-flex min-h-10 items-center justify-center rounded-xl bg-[var(--message-outgoing)] px-4 text-sm font-medium text-[var(--bubble-sent-text)] transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:cursor-wait disabled:opacity-60"
                  disabled={isUpdatingPassword}
                  type="submit"
                >
                  {isUpdatingPassword ? t("savingPassword") : t("savePassword")}
                </button>
              </div>
            </form>
          </SettingCard>
        </div>
      </div>
    ) : (
      <>
        <div>
          <h4 className="mb-3 text-base font-semibold">{t("languageTitle")}</h4>
          <SettingCard>
            <SettingRow title={t("changeLanguage")}>
              <SelectControl
                label={t("languageLabel")}
                onChange={(value) => {
                  const nextLang = value === "en" ? "en" : "vi";
                  updateAppSettings({ language: nextLang });
                  void syncExtendedPreference("language", nextLang);
                }}
                options={[{ value: "vi", label: t("vietnamese") }, { value: "en", label: t("english") }]}
                value={settings.language}
              />
            </SettingRow>
          </SettingCard>
        </div>
        <div>
          <h4 className="mb-3 text-base font-semibold">{t("securityTitle")}</h4>
          <SettingCard className="!p-2">
            <button
              className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-sm transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={() => {
                setIsPasswordViewOpen(true);
                setPasswordError(null);
                setPasswordNotice(null);
              }}
              type="button"
            >
              <Icon className="size-4 shrink-0 text-[var(--text-secondary)]" name="lock" />
              <span className="min-w-0 flex-1 font-medium">{t("changePasswordTitle")}</span>
              <Icon className="size-4 shrink-0 text-[var(--text-secondary)]" name="chevron" />
            </button>
          </SettingCard>
        </div>
      </>
    )
  ) : activeSection === "privacy" ? (
    <>
      <div>
        <h4 className="mb-3 text-base font-semibold">{t("messagesCalls")}</h4>
        <SettingCard>
          <SettingRow title={t("showProfileDetails")}>
            <SettingSwitch
              checked={privacy.show_profile_details}
              disabled={isLoadingPrivacy || busySetting !== null}
              label={t("showProfileDetails")}
              onChange={(checked) => void savePrivacy("show_profile_details", checked)}
            />
          </SettingRow>
          <SettingRow title={t("readReceipts")}>
            <SettingSwitch checked={privacy.show_read_receipts} disabled={isLoadingPrivacy || busySetting !== null} label={t("readReceipts")} onChange={(checked) => void savePrivacy("show_read_receipts", checked)} />
          </SettingRow>
          <SettingRow
            description={activityStatusEnabled ? t("activityOn") : t("activityOff")}
            title={t("activityStatus")}
          >
            <SettingSwitch checked={activityStatusEnabled} disabled={isLoadingPrivacy || isSavingActivityStatus || !currentUserId} label={t("activityStatus")} onChange={(checked) => void saveActivityStatus(checked)} />
          </SettingRow>
          <SettingRow title={t("allowMessages")}>
            <SelectControl disabled={isLoadingPrivacy || busySetting !== null} label={t("allowMessages")} onChange={(value) => void savePrivacy("direct_message_policy", value as UserPrivacySettings["direct_message_policy"])} options={[{ value: "everyone", label: t("everyone") }, { value: "friends", label: t("friends") }]} value={privacy.direct_message_policy} />
          </SettingRow>
          <SettingRow title={t("allowCalls")}>
            <SelectControl disabled={isLoadingPrivacy || busySetting !== null} label={t("allowCalls")} onChange={(value) => void savePrivacy("call_policy", value as UserPrivacySettings["call_policy"])} options={[{ value: "everyone", label: t("everyone") }, { value: "friends", label: t("friends") }, { value: "known", label: t("friendsAndContacted") }, { value: "nobody", label: t("nobody") }]} value={privacy.call_policy} />
          </SettingRow>
          <SettingRow title={t("allowFriendRequests")}>
            <SelectControl disabled={isLoadingPrivacy || busySetting !== null} label={t("allowFriendRequests")} onChange={(value) => void savePrivacy("friend_request_policy", value as UserPrivacySettings["friend_request_policy"])} options={[{ value: "everyone", label: t("everyone") }, { value: "nobody", label: t("nobody") }]} value={privacy.friend_request_policy} />
          </SettingRow>
        </SettingCard>
      </div>

      <div>
        <h4 className="mb-3 text-base font-semibold">{t("blockedMessages")}</h4>
        <SettingCard className="!p-2">
          <button aria-expanded={showBlockedList} className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-sm transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" onClick={() => setShowBlockedList((value) => !value)} type="button">
            <span className="min-w-0 flex-1 font-medium">{t("blockedList")}</span>
            <span className="rounded-full bg-[var(--surface-elevated)] px-2 py-1 text-xs tabular-nums text-[var(--text-secondary)]">{blockedProfiles.length}</span>
            <Icon className={`size-4 text-[var(--text-secondary)] transition-transform ${showBlockedList ? "rotate-90" : ""}`} name="chevron" />
          </button>
          {showBlockedList ? (
            <div className="border-t border-[var(--border-subtle)] px-2 py-2">
              {isLoadingPrivacy ? <p className="px-2 py-4 text-sm text-[var(--text-secondary)]">{t("loading")}</p> : blockedProfiles.length ? (
                <div className="divide-y divide-[var(--border-subtle)]">
                  {blockedProfiles.map(({ record, profile }) => (
                    <div className="flex min-w-0 items-center gap-3 py-3" key={record.id}>
                      {profile ? <ProfileAvatar className="size-9 shrink-0 text-xs" profile={profile} /> : <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)]"><Icon className="size-4" name="account" /></span>}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{profile?.display_name ?? t("accountUnavailable")}</p>
                        <p className="truncate text-xs text-[var(--text-secondary)]">
                          {[
                            profile?.username ? `@${profile.username}` : null,
                            record.created_at
                              ? `${t("blockedOnLabel")}${new Date(record.created_at).toLocaleDateString(settings.language === "en" ? "en-US" : "vi-VN")}`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </div>
                      <button className="min-h-9 shrink-0 rounded-lg px-3 text-xs font-semibold text-[var(--accent)] transition-colors hover:bg-[var(--accent)]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50" disabled={unblockingId !== null} onClick={() => void unblock(profile, record)} type="button">{unblockingId === record.blocked_id ? t("unblocking") : t("unblock")}</button>
                    </div>
                  ))}
                </div>
              ) : <p className="px-2 py-4 text-sm text-[var(--text-secondary)]">{t("noBlockedUsers")}</p>}
            </div>
          ) : null}
        </SettingCard>
      </div>

      <div>
        <h4 className="mb-3 text-base font-semibold">{t("discoverySource")}</h4>
        <SettingCard>
          <SettingRow title={t("discoverEmail")}>
            <SettingSwitch checked={privacy.discoverable} disabled={isLoadingPrivacy || busySetting !== null} label={t("discoverEmail")} onChange={(checked) => void savePrivacy("discoverable", checked)} />
          </SettingRow>
          <SettingRow
            description={phoneNumber ? `${t("discoverPhoneHasNumber")}${phoneNumber}` : t("discoverPhoneNoNumber")}
            title={t("discoverPhone")}
          >
            <SettingSwitch checked={privacy.discoverable_by_phone} disabled={isLoadingPrivacy || busySetting !== null} label={t("discoverPhone")} onChange={(checked) => void savePrivacy("discoverable_by_phone", checked)} />
          </SettingRow>
        </SettingCard>
      </div>
    </>
  ) : activeSection === "appearance" ? (
    <>
      <div>
        <h4 className="mb-3 text-base font-semibold">{t("appearanceTitle")}</h4>
        <SettingCard>
          <fieldset>
            <legend className="sr-only">{t("chooseAppearance")}</legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {APP_THEMES.map((option) => {
                const selected = theme === option.id;
                const label = translateUiText(option.label, settings.language);
                const description = translateUiText(option.description, settings.language);
                return (
                  <label
                    className={`cursor-pointer rounded-2xl border p-2.5 transition-colors focus-within:ring-2 focus-within:ring-[var(--focus-ring)] ${
                      selected
                        ? "border-[var(--accent)] bg-[var(--active-surface)]/55"
                        : "border-[var(--border-subtle)] hover:bg-[var(--surface-elevated)]"
                    }`}
                    key={option.id}
                  >
                    <input
                      checked={selected}
                      className="sr-only"
                      name="app-theme"
                      onChange={() => {
                        setTheme(option.id);
                        if (option.suggestedPattern) {
                          setPattern(option.suggestedPattern);
                        }
                        void syncExtendedPreference("theme_preference", toRemoteThemePreference(option.id));
                      }}
                      type="radio"
                      value={option.id}
                    />
                    <ThemePreview option={option} />
                    <span className="mt-2.5 flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-2 text-sm font-medium text-[var(--foreground)]">
                        <span
                          aria-hidden="true"
                          className={`grid size-[16px] shrink-0 place-items-center rounded-full border ${
                            selected ? "border-[var(--accent)]" : "border-[var(--text-muted)]"
                          }`}
                        >
                          {selected ? <span className="size-2 rounded-full bg-[var(--accent)]" /> : null}
                        </span>
                        <span className="truncate">{label}</span>
                      </span>
                      <span className="shrink-0 rounded-full bg-[var(--surface-elevated)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                        {option.colorScheme === "dark" ? t("darkBadge") : t("lightBadge")}
                      </span>
                    </span>
                    <span className="mt-1 block truncate pl-6 text-[11px] text-[var(--text-secondary)]">
                      {description}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        </SettingCard>
      </div>

      <div>
        <h4 className="mb-3 text-base font-semibold">{t("patternTitle")}</h4>
        <SettingCard>
          <fieldset>
            <legend className="sr-only">{t("choosePattern")}</legend>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {CHAT_PATTERNS.map((item) => {
                const selected = pattern === item.id;
                const label = translateUiText(item.label, settings.language);
                const description = translateUiText(item.description, settings.language);
                return (
                  <label
                    className={`cursor-pointer rounded-2xl border p-2.5 transition-colors focus-within:ring-2 focus-within:ring-[var(--focus-ring)] ${
                      selected
                        ? "border-[var(--accent)] bg-[var(--active-surface)]/55"
                        : "border-[var(--border-subtle)] hover:bg-[var(--surface-elevated)]"
                    }`}
                    key={item.id}
                  >
                    <input
                      checked={selected}
                      className="sr-only"
                      name="chat-pattern"
                      onChange={() => setPattern(item.id)}
                      type="radio"
                      value={item.id}
                    />
                    <PatternPreview patternId={item.id} />
                    <span className="mt-2.5 flex items-center gap-2 text-sm font-medium text-[var(--foreground)]">
                      <span
                        aria-hidden="true"
                        className={`grid size-[16px] shrink-0 place-items-center rounded-full border ${
                          selected ? "border-[var(--accent)]" : "border-[var(--text-muted)]"
                        }`}
                      >
                        {selected ? <span className="size-2 rounded-full bg-[var(--accent)]" /> : null}
                      </span>
                      <span className="truncate">{label}</span>
                    </span>
                    <span className="mt-1 block truncate pl-6 text-[11px] text-[var(--text-secondary)]">
                      {description}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        </SettingCard>
      </div>
    </>
  ) : (
    <>
      <div>
        <h4 className="mb-3 text-base font-semibold">{t("browserNotificationsTitle")}</h4>
        <SettingCard>
          <fieldset>
            <legend className="sr-only">{t("browserNotificationsLegend")}</legend>
            <div className="grid grid-cols-2 gap-3">
              {([true, false] as const).map((enabled) => (
                <button aria-pressed={settings.browserNotificationsEnabled === enabled} className={`rounded-2xl border p-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${settings.browserNotificationsEnabled === enabled ? "border-[var(--accent)] bg-[var(--accent)]/5" : "border-[var(--border-subtle)] hover:bg-[var(--surface-elevated)]"}`} key={String(enabled)} onClick={() => void toggleBrowserNotifications(enabled)} type="button">
                  <NotificationPreview enabled={enabled} />
                  <span className="mt-1 flex items-center justify-center gap-2 text-sm font-medium">
                    <span aria-hidden="true" className={`grid size-[18px] place-items-center rounded-full border ${settings.browserNotificationsEnabled === enabled ? "border-[var(--accent)]" : "border-[var(--text-muted)]"}`}>{settings.browserNotificationsEnabled === enabled ? <span className="size-2.5 rounded-full bg-[var(--accent)]" /> : null}</span>
                    {enabled ? t("on") : t("off")}
                  </span>
                </button>
              ))}
            </div>
          </fieldset>
          <p className="mt-4 text-xs leading-5 text-[var(--text-secondary)]" role="status">
            {notificationPermission === "unsupported" ? t("notificationUnsupported") : notificationPermission === "denied" ? t("notificationDenied") : settings.browserNotificationsEnabled && notificationPermission === "granted" ? t("notificationEnabled") : t("notificationPrompt")}
          </p>
        </SettingCard>
      </div>
      <div>
        <h4 className="mb-3 text-base font-semibold">{t("messagePreviewTitle")}</h4>
        <SettingCard>
          <SettingRow title={t("messagePreviewLabel")}>
            <SettingSwitch
              checked={settings.showMessagePreview}
              label={t("messagePreviewLabel")}
              onChange={(checked) => {
                updateAppSettings({ showMessagePreview: checked });
                void syncExtendedPreference("show_message_preview", checked);
              }}
            />
          </SettingRow>
        </SettingCard>
      </div>
      <div>
        <h4 className="mb-3 text-base font-semibold">{t("soundTitle")}</h4>
        <SettingCard>
          <SettingRow title={t("soundLabel")}>
            <SettingSwitch
              checked={settings.messageSoundEnabled}
              label={t("soundLabel")}
              onChange={(checked) => {
                updateAppSettings({ messageSoundEnabled: checked });
                void syncExtendedPreference("message_sound_enabled", checked);
                if (checked) playMessageNotificationChime();
              }}
            />
          </SettingRow>
        </SettingCard>
      </div>
      <div>
        <h4 className="mb-3 text-base font-semibold">{t("friendRequestNotifTitle")}</h4>
        <SettingCard>
          <SettingRow title={t("friendRequestNotifLabel")}>
            <SettingSwitch
              checked={privacy.friend_request_notifications_enabled}
              disabled={isLoadingPrivacy || busySetting !== null}
              label={t("friendRequestNotifLabel")}
              onChange={(checked) => void savePrivacy("friend_request_notifications_enabled", checked)}
            />
          </SettingRow>
        </SettingCard>
      </div>
      <div>
        <h4 className="mb-3 text-base font-semibold">{t("messageRequestNotifTitle")}</h4>
        <SettingCard>
          <SettingRow title={t("messageRequestNotifLabel")}>
            <SettingSwitch
              checked={privacy.message_request_notifications_enabled}
              disabled={isLoadingPrivacy || busySetting !== null}
              label={t("messageRequestNotifLabel")}
              onChange={(checked) => void savePrivacy("message_request_notifications_enabled", checked)}
            />
          </SettingRow>
        </SettingCard>
      </div>
    </>
  );

  return (
    <div className="motion-overlay fixed inset-0 z-[100] flex items-center justify-center bg-[var(--overlay-backdrop)] p-2 backdrop-blur-sm sm:p-5" data-motion-closing={isClosing || undefined} onMouseDown={(event) => { if (event.target === event.currentTarget) closeWithAnimation(); }}>
      <section aria-labelledby="settings-dialog-heading" aria-modal="true" className="relative flex h-[min(92dvh,900px)] w-full max-w-[1080px] flex-col overflow-hidden rounded-3xl border border-[var(--border-subtle)] bg-[var(--background)] text-[var(--foreground)] shadow-2xl md:flex-row" data-motion-closing={isClosing || undefined} role="dialog">
        <aside className="flex max-h-[10rem] w-full shrink-0 flex-col border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] p-2 md:max-h-none md:w-[250px] md:border-b-0 md:border-r md:p-5">
          <div className="flex shrink-0 items-center justify-between px-3 py-2 md:py-3">
            <h2 className="text-lg font-semibold tracking-tight md:text-xl" id="settings-dialog-heading">{t("appTitle")}</h2>
            <button aria-label={t("closeSettings")} className="grid size-9 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] md:hidden" onClick={closeWithAnimation} type="button"><Icon className="size-5" name="close" /></button>
          </div>
          <nav aria-label={t("settingsSections")} className="mt-1 flex min-h-0 gap-1 overflow-x-auto overflow-y-hidden md:mt-5 md:flex-1 md:flex-col md:overflow-x-hidden md:overflow-y-auto">
            {sections.map((section) => (
              <button aria-current={activeSection === section.id ? "page" : undefined} className={`flex min-h-10 w-auto shrink-0 items-center gap-2 rounded-xl px-3 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] md:min-h-11 md:w-full md:gap-3 md:text-sm ${activeSection === section.id ? "bg-[var(--active-surface)] font-medium text-[var(--foreground)]" : "text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"}`} key={section.id} onClick={() => { setActiveSection(section.id); setIsPasswordViewOpen(false); setFeedback(null); }} type="button">
                <Icon className="size-4 shrink-0 md:size-5" name={section.icon} />
                <span>{t(sectionLabelKeys[section.id])}</span>
              </button>
            ))}
          </nav>
        </aside>

        <main className="relative min-h-0 min-w-0 flex-1 overflow-y-auto px-4 pb-6 pt-5 sm:px-8 sm:pt-8">
          <button aria-label={t("closeSettings")} className="absolute right-4 top-3 z-10 hidden size-10 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] md:grid" onClick={closeWithAnimation} type="button"><Icon className="size-5" name="close" /></button>
          <div className="motion-content-enter mx-auto max-w-3xl" key={activeSection}>
            <h3 className="mb-6 pr-12 text-xl font-semibold tracking-tight sm:text-2xl">{activeLabel}</h3>
            <div className="space-y-6">{sectionContent}</div>
            {privacyError ? <p className="mt-4 text-sm text-[var(--status-error)]" role="alert"><LocalizedText text={privacyError ?? ""} /></p> : null}
            {feedback ? <p className="mt-4 text-sm text-[var(--status-success)]" role="status">{feedback}</p> : null}
          </div>
        </main>
      </section>
    </div>
  );
}
