"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/chat/shared/chat-icons";
import { ProfilePhotoEditor } from "@/components/account/profile-photo-editor";
import { useAnimatedClose } from "@/hooks/use-animated-close";
import { createClient } from "@/lib/supabase/client";
import { describeSupabaseError } from "@/lib/chat/chat-utils";
import { PresenceLabel } from "@/components/chat/shared/presence-label";
import { publishProfileUpdate } from "@/lib/auth/profile-events";
import type { UserPresence } from "@/lib/chat/presence";
import type { UserProfile } from "@/types/chat";

type Details = { bio: string; gender: string; birth_date: string; phone_number: string; cover_url: string | null };
const EMPTY_DETAILS: Details = { bio: "", gender: "", birth_date: "", phone_number: "", cover_url: null };
const IMAGE_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const GENDER_OPTIONS = ["Nam", "Nữ", "Khác", "Không muốn tiết lộ"] as const;
const MAX_BIO_LENGTH = 160;
const MAX_PROFILE_IMAGE_SIZE = 5 * 1024 * 1024;

function normalizeStoredPhoneNumber(value: string) {
  let digits = value.replace(/\D/g, "");
  if (value.trimStart().startsWith("+") && digits.startsWith("84") && digits.length === 11) {
    digits = `0${digits.slice(2)}`;
  }
  return digits;
}

function isValidPhoneNumber(value: string) {
  if (!value.trim()) return true;
  return /^(?:0\d{9}|\+84\d{9})$/.test(value.trim());
}

function getDisplayNameError(value: string) {
  const name = value.trim().replace(/\s+/g, " ");
  if (!name) return "Tên hiển thị là bắt buộc.";
  if (name.length < 2 || name.length > 40) return "Tên hiển thị cần có từ 2 đến 40 ký tự.";
  return null;
}

function getBirthDateError(value: string, today: string) {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return "Chọn ngày sinh hợp lệ.";
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    year < 1900 ||
    year > Number(today.slice(0, 4)) ||
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return "Ngày sinh phải nằm trong khoảng từ 01/01/1900 đến hôm nay.";
  }
  if (value > today) return "Ngày sinh không thể ở trong tương lai.";
  return null;
}

function getCurrentLocalDate() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function AccountProfileDialog({
  profile,
  presence,
  onClose,
}: {
  profile: UserProfile | null;
  presence: UserPresence | null;
  onClose: () => void;
}) {
  const { isClosing, closeWithAnimation } = useAnimatedClose(onClose);
  const [details, setDetails] = useState(EMPTY_DETAILS);
  const [isLoadingDetails, setIsLoadingDetails] = useState(Boolean(profile));
  const [isEditing, setIsEditing] = useState(false);
  const [isEditingName, setIsEditingName] = useState(false);
  const [displayName, setDisplayName] = useState(profile?.display_name ?? "");
  const [email, setEmail] = useState("");
  const [nameDraft, setNameDraft] = useState(profile?.display_name ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const today = getCurrentLocalDate();
  const normalizedNameDraft = nameDraft.trim().replace(/\s+/g, " ");
  const nameError = getDisplayNameError(nameDraft);
  const bioError = Array.from(details.bio).length > MAX_BIO_LENGTH
    ? `Tiểu sử không được vượt quá ${MAX_BIO_LENGTH} ký tự.`
    : null;
  const birthDateError = getBirthDateError(details.birth_date, today);
  const phoneError = !isValidPhoneNumber(details.phone_number)
    ? "Nhập 10 số bắt đầu bằng 0 hoặc số dạng +84 theo chuẩn Việt Nam."
    : null;
  const genderError = details.gender && !GENDER_OPTIONS.includes(details.gender as typeof GENDER_OPTIONS[number])
    ? "Chọn một giá trị giới tính trong danh sách."
    : null;
  const detailsHaveErrors = Boolean(bioError || birthDateError || phoneError || genderError);

  useEffect(() => {
    const client = createClient();
    if (!client || !profile) return;
    let alive = true;
    void (async () => {
      const [sessionResult, initialDetailsResult] = await Promise.all([
        client.auth.getSession(),
        client.from("user_private_profiles")
          .select("bio, gender, birth_date, phone_number, cover_url")
          .eq("user_id", profile.id)
          .maybeSingle(),
      ]);
      const detailsResult = initialDetailsResult.error?.code === "PGRST204"
        ? await client.from("user_private_profiles")
          .select("bio, gender, birth_date, phone_number")
          .eq("user_id", profile.id)
          .maybeSingle()
        : initialDetailsResult;
      if (!alive) return;
      setEmail(sessionResult.data.session?.user.email ?? "");
      const { data, error: loadError } = detailsResult;
      if (data) {
        const dataCoverUrl = (data as { cover_url?: unknown }).cover_url;
        const gender = typeof data.gender === "string" &&
          (data.gender === "" || GENDER_OPTIONS.includes(data.gender as typeof GENDER_OPTIONS[number]))
          ? data.gender
          : "";
        setDetails((current) => ({
          ...current,
          ...data,
          gender,
          birth_date: data.birth_date ?? "",
          phone_number: normalizeStoredPhoneNumber(data.phone_number ?? ""),
          cover_url: typeof dataCoverUrl === "string" || dataCoverUrl === null
            ? dataCoverUrl
            : current.cover_url,
        }));
      }
      if (loadError) {
        setError("Không tải được thông tin cá nhân. Hãy kiểm tra migration hồ sơ mới nhất.");
        setIsLoadingDetails(false);
        return;
      }

      setIsLoadingDetails(false);
    })();
    return () => { alive = false; };
  }, [profile]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") closeWithAnimation();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeWithAnimation]);

  useEffect(() => {
    if (!error && !notice) return;
    const timeout = window.setTimeout(() => {
      setError(null);
      setNotice(null);
    }, 4000);
    return () => window.clearTimeout(timeout);
  }, [error, notice]);

  async function uploadCover(file: File) {
    if (!profile) return;
    const extension = IMAGE_TYPES[file.type];
    if (!extension || file.size < 1 || file.size > MAX_PROFILE_IMAGE_SIZE) {
      setError("Ảnh bìa phải là JPEG, PNG hoặc WebP, có dung lượng tối đa 5 MB.");
      if (coverInputRef.current) coverInputRef.current.value = "";
      return;
    }
    const client = createClient();
    if (!client) {
      setError("Chưa kết nối được Supabase.");
      if (coverInputRef.current) coverInputRef.current.value = "";
      return;
    }
    setBusy(true); setError(null); setNotice(null);
    const path = `${profile.id}/covers/${crypto.randomUUID()}.${extension}`;
    try {
      const { error: uploadError } = await client.storage.from("haloo-profile-avatars").upload(path, file, { contentType: file.type, cacheControl: "3600", upsert: false });
      if (uploadError) throw uploadError;
      const { data: { publicUrl } } = client.storage.from("haloo-profile-avatars").getPublicUrl(path);
      const { error: saveError } = await client.from("user_private_profiles").upsert({ user_id: profile.id, cover_url: publicUrl }, { onConflict: "user_id" });
      if (saveError) {
        await client.storage.from("haloo-profile-avatars").remove([path]);
        if (saveError.code === "PGRST204") {
          throw new Error("Database chưa có cột cover_url. Hãy áp dụng migration 20261031000300_private_profile_cover.sql rồi tải lại trang.");
        }
        throw saveError;
      }
      setDetails((value) => ({ ...value, cover_url: publicUrl }));
      setNotice("Đã cập nhật ảnh bìa.");
    } catch (caughtError) { setError(describeSupabaseError(caughtError)); }
    finally { setBusy(false); if (coverInputRef.current) coverInputRef.current.value = ""; }
  }

  async function saveName(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (nameError) return;
    const nextName = normalizedNameDraft;
    const client = createClient();
    if (!client || !profile) { setError("Chưa kết nối được Supabase."); return; }
    setBusy(true); setError(null); setNotice(null);
    const { data, error: saveError } = await client.from("profiles").update({ display_name: nextName }).eq("id", profile.id).select("id").maybeSingle();
    if (saveError || !data) { setError(saveError ? describeSupabaseError(saveError) : "Chưa lưu được tên. Vui lòng thử lại."); setBusy(false); return; }
    await client.auth.updateUser({ data: { display_name: nextName } });
    publishProfileUpdate({ display_name: nextName });
    setDisplayName(nextName); setNameDraft(nextName); setIsEditingName(false); setNotice("Đã cập nhật tên hiển thị."); setBusy(false);
  }

  async function copyProfileHandle() {
    if (!profile) return;
    const value = profile.username ? `@${profile.username}` : profile.id;
    try {
      await navigator.clipboard.writeText(value);
      setNotice("Đã sao chép tên người dùng.");
      setError(null);
    } catch {
      setError("Không thể sao chép. Hãy thử lại trong trình duyệt này.");
    }
  }

  async function saveDetails(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!profile) return;
    if (detailsHaveErrors) return;
    const client = createClient();
    if (!client) { setError("Chưa kết nối được Supabase."); return; }
    setBusy(true); setError(null); setNotice(null);
    const { error: saveError } = await client.from("user_private_profiles").upsert({ user_id: profile.id, bio: details.bio.trim(), gender: details.gender, birth_date: details.birth_date || null, phone_number: details.phone_number.trim(), ...(details.cover_url ? { cover_url: details.cover_url } : {}) }, { onConflict: "user_id" });
    if (saveError) { setError(describeSupabaseError(saveError)); setBusy(false); return; }
    setIsEditing(false); setNotice("Đã cập nhật thông tin cá nhân."); setBusy(false);
  }

  const loadingLabel = isLoadingDetails ? "Đang tải…" : "Chưa cập nhật";
  const dateLabel = details.birth_date
    ? new Intl.DateTimeFormat("vi-VN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${details.birth_date}T00:00:00Z`))
    : loadingLabel;

  return (
    <div className="motion-overlay fixed inset-0 z-[100] flex items-center justify-center bg-black/65 p-2 sm:p-5" data-motion-closing={isClosing || undefined} onMouseDown={(event) => { if (event.target === event.currentTarget) closeWithAnimation(); }}>
      {error || notice ? (
        <div className="pointer-events-none fixed left-1/2 top-4 z-[120] w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2">
          <p aria-live="polite" className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-sm shadow-2xl ${error ? "border-[var(--status-error)]/30 bg-[var(--surface-elevated)] text-[var(--status-error)]" : "border-[var(--status-success)]/30 bg-[var(--surface-elevated)] text-[var(--status-success)]"}`} role={error ? "alert" : "status"}>
            <Icon className="size-4 shrink-0" name={error ? "alert" : "check"} />
            <span className="min-w-0 flex-1">{error ?? notice}</span>
          </p>
        </div>
      ) : null}
      <section aria-labelledby="profile-dialog-heading" aria-modal="true" className="account-profile-dialog chat-scrollbar max-h-[85vh] w-full max-w-[640px] overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--background)] text-[var(--foreground)] shadow-2xl" data-motion-closing={isClosing || undefined} role="dialog">
        <header className="account-profile-dialog-header sticky top-0 z-30 flex min-h-14 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] px-4 sm:px-6">
          <h2 className="text-lg font-semibold" id="profile-dialog-heading">Thông tin cá nhân</h2>
          <button aria-label="Đóng thông tin tài khoản" className="grid size-10 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" onClick={closeWithAnimation} type="button"><span aria-hidden="true" className="text-4xl font-light leading-none">×</span></button>
        </header>

        <div className="min-w-0 bg-[var(--background)]">
          <div className="account-profile-dialog-cover group relative h-32 overflow-hidden sm:h-40">
            <Image
              alt="Ảnh bìa hồ sơ"
              className="object-cover"
              fill
              priority
              sizes="(max-width: 640px) 100vw, 640px"
              src={details.cover_url || "/account-cover.svg"}
              unoptimized
            />
            <input accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(event) => { const file = event.currentTarget.files?.[0]; if (file) void uploadCover(file); }} ref={coverInputRef} type="file" />
            <button aria-label="Đổi ảnh bìa" className="absolute bottom-3 right-3 inline-flex min-h-10 items-center gap-2 rounded-xl border border-white/15 bg-black/65 px-3.5 text-sm font-medium text-white shadow-lg transition hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" disabled={busy} onClick={() => coverInputRef.current?.click()} type="button">
              <Icon className="size-4" name="image" />{busy ? "Đang lưu…" : "Đổi ảnh bìa"}
            </button>
          </div>

          <section className="account-profile-dialog-identity relative z-10 mx-4 -mt-10 flex min-w-0 items-start gap-3 sm:mx-6 sm:gap-4">
            {profile ? <ProfilePhotoEditor onFeedback={(feedback) => { setError(feedback.error ?? null); setNotice(feedback.notice ?? null); }} profile={{ ...profile, display_name: displayName }} /> : <div className="size-20 shrink-0 rounded-full border-4 border-[var(--surface-panel)] bg-[var(--surface-elevated)]" />}
            <div className="min-w-0 flex-1 pt-9">
              <div className="flex min-w-0 items-center gap-1">
                <h3 className="min-w-0 break-words text-xl font-semibold tracking-tight sm:text-2xl">{displayName || "Người dùng"}</h3>
                <button aria-label="Đổi tên hiển thị" className="grid size-8 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" onClick={() => { setNameDraft(displayName); setIsEditingName((value) => !value); setError(null); }} type="button"><Icon className="size-4" name="compose" /></button>
              </div>
              {presence && presence.status !== "unknown" ? (
                <span className="mt-1 inline-flex items-center gap-1.5 text-sm text-[var(--text-secondary)]">
                  <span aria-hidden="true" className={`size-2 rounded-full ${presence.status === "online" ? "bg-[var(--presence-color)]" : presence.status === "recent" ? "bg-[var(--presence-away)]" : "bg-[var(--text-muted)]"}`} />
                  <PresenceLabel presence={presence} showTitle />
                </span>
              ) : null}
              {profile ? (
                <div className="mt-1 flex min-w-0 items-center gap-1.5">
                  <span className="min-w-0 max-w-full truncate rounded-full bg-[var(--surface-elevated)] px-2.5 py-1 text-xs text-[var(--text-secondary)]">
                    {profile.username ? `@${profile.username}` : `ID: ${profile.id.slice(0, 8)}…`}
                  </span>
                  <button aria-label="Sao chép tên người dùng hoặc ID" className="grid size-7 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" onClick={() => void copyProfileHandle()} title="Sao chép" type="button"><Icon className="size-3.5" name="copy" /></button>
                </div>
              ) : null}
              {isEditingName ? (
                <form className="mt-2 flex w-full flex-wrap gap-2" noValidate onSubmit={(event) => void saveName(event)}>
                  <div className="min-w-0 flex-1">
                    <label className="sr-only" htmlFor="profile-display-name">Tên hiển thị</label>
                    <input
                      aria-describedby={nameError ? "profile-name-error" : undefined}
                      aria-invalid={Boolean(nameError)}
                      autoFocus
                      className="min-h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3 text-sm outline-none focus:border-[var(--focus-ring)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] aria-[invalid=true]:border-[var(--status-error)]"
                      id="profile-display-name"
                      onChange={(event) => setNameDraft(event.target.value)}
                      value={nameDraft}
                    />
                    {nameError ? <p className="mt-1 text-xs text-[var(--status-error)]" id="profile-name-error" role="alert">{nameError}</p> : null}
                  </div>
                  <button className="min-h-10 self-start rounded-lg bg-[var(--accent-strong)] px-3 text-sm font-medium text-white disabled:opacity-50" disabled={busy || Boolean(nameError)} type="submit">Lưu tên</button>
                </form>
              ) : null}
            </div>
          </section>

          <section aria-busy={isLoadingDetails} className="account-profile-dialog-content mx-4 mb-5 mt-5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4 sm:mx-6 sm:p-5">
            <h3 className="text-base font-semibold">Chi tiết hồ sơ</h3>
            {isEditing ? (
              <form className="mt-4 space-y-4" noValidate onSubmit={(event) => void saveDetails(event)}>
                <label className="block text-sm font-medium" htmlFor="profile-bio">Tiểu sử
                  <textarea
                    aria-describedby={bioError ? "profile-bio-error" : undefined}
                    aria-invalid={Boolean(bioError)}
                    className="mt-1.5 min-h-24 w-full resize-y break-words rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3.5 py-3 text-sm font-normal outline-none transition focus:border-[var(--focus-ring)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] aria-[invalid=true]:border-[var(--status-error)]"
                    id="profile-bio"
                    onChange={(event) => setDetails((value) => ({ ...value, bio: event.target.value }))}
                    placeholder="Một vài dòng về bạn…"
                    value={details.bio}
                  />
                  <span className="mt-1 flex justify-between gap-3 text-xs font-normal text-[var(--text-secondary)]">
                    {bioError ? <span className="text-[var(--status-error)]" id="profile-bio-error" role="alert">{bioError}</span> : <span>Chia sẻ đôi điều về bạn.</span>}
                    <span className="shrink-0 tabular-nums">{Array.from(details.bio).length}/{MAX_BIO_LENGTH}</span>
                  </span>
                </label>

                <label className="block text-sm font-medium" htmlFor="profile-gender">Giới tính
                  <select
                    aria-describedby={genderError ? "profile-gender-error" : undefined}
                    aria-invalid={Boolean(genderError)}
                    className="mt-1.5 min-h-11 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3 text-sm font-normal outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] aria-[invalid=true]:border-[var(--status-error)]"
                    id="profile-gender"
                    onChange={(event) => setDetails((value) => ({ ...value, gender: event.target.value }))}
                    value={details.gender}
                  >
                    <option value="">Chưa cập nhật</option>
                    {GENDER_OPTIONS.map((gender) => <option key={gender} value={gender}>{gender}</option>)}
                  </select>
                  {genderError ? <span className="mt-1 block text-xs font-normal text-[var(--status-error)]" id="profile-gender-error" role="alert">{genderError}</span> : null}
                </label>

                <label className="block text-sm font-medium" htmlFor="profile-birth-date">Ngày sinh
                  <input
                    aria-describedby={birthDateError ? "profile-birth-date-error" : undefined}
                    aria-invalid={Boolean(birthDateError)}
                    className="mt-1.5 min-h-11 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3 text-sm font-normal outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] aria-[invalid=true]:border-[var(--status-error)]"
                    id="profile-birth-date"
                    max={today}
                    min="1900-01-01"
                    onChange={(event) => setDetails((value) => ({ ...value, birth_date: event.target.value }))}
                    type="date"
                    value={details.birth_date}
                  />
                  {birthDateError ? <span className="mt-1 block text-xs font-normal text-[var(--status-error)]" id="profile-birth-date-error" role="alert">{birthDateError}</span> : null}
                </label>

                <label className="block text-sm font-medium" htmlFor="profile-phone">Điện thoại
                  <input
                    aria-describedby={phoneError ? "profile-phone-error" : undefined}
                    aria-invalid={Boolean(phoneError)}
                    autoComplete="tel"
                    className="mt-1.5 min-h-11 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3 text-sm font-normal outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] aria-[invalid=true]:border-[var(--status-error)]"
                    id="profile-phone"
                    inputMode="tel"
                    onChange={(event) => setDetails((value) => ({ ...value, phone_number: event.target.value }))}
                    pattern="(?:0[0-9]{9}|\+84[0-9]{9})"
                    placeholder="0912345678 hoặc +84912345678"
                    type="tel"
                    value={details.phone_number}
                  />
                  {phoneError ? <span className="mt-1 block text-xs font-normal text-[var(--status-error)]" id="profile-phone-error" role="alert">{phoneError}</span> : null}
                </label>

                <div className="flex justify-end gap-2 border-t border-[var(--border-subtle)] pt-4">
                  <button className="min-h-10 rounded-xl px-4 text-sm text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)]" onClick={() => setIsEditing(false)} type="button">Hủy</button>
                  <button className="min-h-10 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-white shadow-sm transition hover:opacity-90 disabled:opacity-50" disabled={busy || detailsHaveErrors} type="submit">{busy ? "Đang lưu…" : "Lưu thay đổi"}</button>
                </div>
              </form>
            ) : (
              <dl className="mt-2 divide-y divide-[var(--border-subtle)]">
                <Detail label="Tiểu sử" value={details.bio || loadingLabel} />
                <Detail label="Email" value={email || loadingLabel} />
                <Detail label="Giới tính" value={details.gender || loadingLabel} />
                <Detail label="Ngày sinh" value={dateLabel} />
                <Detail label="Điện thoại" value={details.phone_number || loadingLabel} />
                <Detail label="Ngày tham gia" value={profile?.created_at ? new Intl.DateTimeFormat("vi-VN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(profile.created_at)) : loadingLabel} />
              </dl>
            )}
            <p className="mt-4 text-xs leading-5 text-[var(--text-secondary)]">Thông tin cá nhân hiển thị theo quyền riêng tư và chính sách tài khoản của bạn.</p>
            {!isEditing ? <div className="mt-4 border-t border-[var(--border-subtle)] pt-4"><button className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[var(--active-surface)] text-sm font-semibold transition hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:cursor-wait disabled:opacity-60" disabled={isLoadingDetails} onClick={() => { setIsEditing(true); setError(null); setNotice(null); }} type="button"><Icon className="size-4" name="compose" />{isLoadingDetails ? "Đang tải…" : "Chỉnh sửa thông tin"}</button></div> : null}
          </section>
        </div>
      </section>
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-start gap-3 py-3 first:pt-3 last:pb-3 sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-5">
      <dt className="text-sm text-[var(--text-secondary)]">{label}</dt>
      <dd className="min-w-0 break-words whitespace-pre-wrap text-sm text-[var(--foreground)]">{value}</dd>
    </div>
  );
}
