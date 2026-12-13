"use client";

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

function normalizeStoredPhoneNumber(value: string) {
  let digits = value.replace(/\D/g, "");
  if (value.trimStart().startsWith("+") && digits.startsWith("84") && digits.length === 11) {
    digits = `0${digits.slice(2)}`;
  }
  return digits;
}

function formatVietnamesePhoneNumber(value: string) {
  const digits = value.replace(/\D/g, "").slice(0, 10);
  if (digits.length <= 4) return digits;
  if (digits.length <= 7) return `${digits.slice(0, 4)} ${digits.slice(4)}`;
  return `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
}

function isValidPhoneNumber(value: string) {
  if (!value.trim()) return true;
  return /^0\d{9}$/.test(value.replace(/\D/g, ""));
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
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);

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
        setDetails((current) => ({
          ...current,
          ...data,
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
    if (!extension || file.size > 5 * 1024 * 1024) {
      setError("Chọn ảnh JPG, PNG hoặc WebP nhỏ hơn 5 MB.");
      return;
    }
    const client = createClient();
    if (!client) { setError("Chưa kết nối được Supabase."); return; }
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
    const nextName = nameDraft.trim().replace(/\s+/g, " ");
    if (nextName.length < 2 || nextName.length > 40) { setError("Tên cần có từ 2 đến 40 ký tự."); return; }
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
    if (!isValidPhoneNumber(details.phone_number)) {
      setPhoneError("Số điện thoại phải bắt đầu bằng 0 và gồm đúng 10 chữ số, ví dụ 0912 345 678.");
      return;
    }
    setPhoneError(null);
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
      <section aria-labelledby="profile-dialog-heading" aria-modal="true" className="account-profile-dialog flex h-[min(92dvh,900px)] w-full max-w-[680px] flex-col overflow-hidden rounded-[24px] border border-[var(--border-subtle)] bg-[var(--background)] text-[var(--foreground)] shadow-2xl" data-motion-closing={isClosing || undefined} role="dialog">
        <header className="account-profile-dialog-header flex h-16 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] px-5 sm:h-[72px] sm:px-7">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--accent)]">Hồ sơ Haloo</p>
            <h2 className="mt-0.5 text-lg font-semibold sm:text-xl" id="profile-dialog-heading">Thông tin cá nhân</h2>
          </div>
          <button aria-label="Đóng thông tin tài khoản" className="grid size-10 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" onClick={closeWithAnimation} type="button"><span aria-hidden="true" className="text-4xl font-light leading-none">×</span></button>
        </header>

        <div className="account-profile-dialog-scroll min-h-0 flex-1 overflow-y-auto bg-[var(--background)]">
          <div className="account-profile-dialog-cover group relative h-36 overflow-hidden bg-cover bg-center sm:h-48" role="img" aria-label="Ảnh bìa hồ sơ" style={{ backgroundImage: `linear-gradient(115deg, rgba(31,41,55,.08), rgba(59,130,246,.3)), url('${details.cover_url || "/account-cover.svg"}')` }}>
            <input accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(event) => { const file = event.currentTarget.files?.[0]; if (file) void uploadCover(file); }} ref={coverInputRef} type="file" />
            <button aria-label="Đổi ảnh bìa" className="absolute bottom-3 right-3 inline-flex min-h-10 items-center gap-2 rounded-xl border border-white/15 bg-black/65 px-3.5 text-sm font-medium text-white shadow-lg transition hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" disabled={busy} onClick={() => coverInputRef.current?.click()} type="button">
              <Icon className="size-4" name="image" />{busy ? "Đang lưu…" : "Đổi ảnh bìa"}
            </button>
          </div>

          <section className="account-profile-dialog-identity mx-4 -mt-5 flex min-h-[128px] items-center gap-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-4 pb-4 shadow-sm sm:mx-6 sm:min-h-[154px] sm:gap-6 sm:px-6">
            {profile ? <ProfilePhotoEditor onFeedback={(feedback) => { setError(feedback.error ?? null); setNotice(feedback.notice ?? null); }} profile={{ ...profile, display_name: displayName }} /> : <div className="-mt-14 size-24 rounded-full bg-[var(--surface-panel)] sm:size-32" />}
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2">
              <h3 className="break-words text-xl font-semibold tracking-tight sm:text-[27px]">{displayName || "Người dùng"}</h3>
              <button aria-label="Đổi tên hiển thị" className="grid size-9 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" onClick={() => { setNameDraft(displayName); setIsEditingName((value) => !value); setError(null); }} type="button"><Icon className="size-5" name="compose" /></button>
              {presence && presence.status !== "unknown" ? (
                <PresenceLabel
                  className="w-full text-sm text-[var(--text-secondary)]"
                  presence={presence}
                  showTitle
                />
              ) : null}
              <div className="mt-1 flex w-full items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                <span className="truncate">{profile?.username ? `@${profile.username}` : profile?.id ?? ""}</span>
                {profile ? <button aria-label="Sao chép tên người dùng hoặc ID" className="grid size-7 shrink-0 place-items-center rounded-full hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" onClick={() => void copyProfileHandle()} title="Sao chép" type="button"><Icon className="size-3.5" name="copy" /></button> : null}
              </div>
              {isEditingName ? <form className="mt-2 flex w-full gap-2" onSubmit={(event) => void saveName(event)}><input aria-label="Tên hiển thị" autoFocus className="min-h-10 min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3 outline-none focus:border-[var(--focus-ring)]" maxLength={40} minLength={2} onChange={(event) => setNameDraft(event.target.value)} value={nameDraft} /><button className="rounded-lg bg-[var(--accent-strong)] px-3 text-sm font-medium text-white disabled:opacity-50" disabled={busy} type="submit">Lưu tên</button></form> : null}
            </div>
          </section>

            <section aria-busy={isLoadingDetails} className="account-profile-dialog-content mx-4 mb-5 mt-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4 sm:mx-6 sm:mb-7 sm:mt-5 sm:p-6">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--text-secondary)]">Hồ sơ của bạn</p>
                <h3 className="mt-1 text-lg font-semibold sm:text-xl">Thông tin cá nhân</h3>
              </div>
              {presence && presence.status !== "unknown" ? <span className="hidden rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs sm:inline-flex"><PresenceLabel className="text-[var(--text-secondary)]" presence={presence} showTitle /></span> : null}
            </div>
            {isEditing ? (
              <form className="mt-5 grid gap-4 sm:grid-cols-2" noValidate onSubmit={(event) => void saveDetails(event)}>
                <label className="block text-sm font-medium sm:col-span-2">Tiểu sử<textarea className="mt-1.5 min-h-24 w-full resize-y rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3.5 py-3 text-sm font-normal outline-none transition focus:border-[var(--focus-ring)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" maxLength={280} onChange={(event) => setDetails((value) => ({ ...value, bio: event.target.value }))} placeholder="Một vài dòng về bạn…" value={details.bio} /></label>
                <label className="block text-sm font-medium">Giới tính<select className="mt-1.5 min-h-11 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3 text-sm font-normal outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" onChange={(event) => setDetails((value) => ({ ...value, gender: event.target.value }))} value={details.gender}><option value="">Chưa cập nhật</option><option>Nam</option><option>Nữ</option><option>Khác</option><option>Không muốn tiết lộ</option></select></label>
                <label className="block text-sm font-medium">Ngày sinh<input className="mt-1.5 min-h-11 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3 text-sm font-normal outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" onChange={(event) => setDetails((value) => ({ ...value, birth_date: event.target.value }))} type="date" value={details.birth_date} /></label>
                <label className="block text-sm font-medium sm:col-span-2">Điện thoại<input aria-describedby={phoneError ? "profile-phone-error" : undefined} aria-invalid={Boolean(phoneError)} autoComplete="tel" className="mt-1.5 min-h-11 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3 text-sm font-normal outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] aria-[invalid=true]:border-[var(--status-error)]" inputMode="numeric" maxLength={12} onBlur={(event) => setDetails((value) => ({ ...value, phone_number: formatVietnamesePhoneNumber(event.target.value) }))} onChange={(event) => { const digits = event.target.value.replace(/\D/g, "").slice(0, 10); setDetails((value) => ({ ...value, phone_number: digits })); setPhoneError(digits && !digits.startsWith("0") ? "Số điện thoại phải bắt đầu bằng số 0." : null); }} pattern="0[0-9]{9}" placeholder="0912 345 678" value={details.phone_number} /></label>
                {phoneError ? <p className="-mt-2 text-sm text-[var(--status-error)]" id="profile-phone-error" role="alert">{phoneError}</p> : null}
                <div className="flex justify-end gap-2 border-t border-[var(--border-subtle)] pt-4 sm:col-span-2"><button className="min-h-10 rounded-xl px-4 text-sm text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)]" onClick={() => setIsEditing(false)} type="button">Hủy</button><button className="min-h-10 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-white shadow-sm transition hover:opacity-90 disabled:opacity-50" disabled={busy} type="submit">{busy ? "Đang lưu…" : "Lưu thay đổi"}</button></div>
              </form>
            ) : (
              <dl className="mt-5 grid gap-2 sm:grid-cols-2">
                <Detail label="Tiểu sử" value={details.bio || loadingLabel} />
                <Detail label="Ngày tham gia" value={profile?.created_at ? new Intl.DateTimeFormat("vi-VN", { day: "numeric", month: "long", year: "numeric" }).format(new Date(profile.created_at)) : loadingLabel} />
                <Detail label="Email" value={email || loadingLabel} />
                <Detail label="Trạng thái hoạt động" value={presence ? presence.status === "online" ? "Đang hoạt động" : presence.status === "recent" ? "Hoạt động gần đây" : "Không hoạt động" : "Chưa có dữ liệu"} />
                <Detail label="Giới tính" value={details.gender || loadingLabel} />
                <Detail label="Ngày sinh" value={dateLabel} />
                <Detail label="Điện thoại" value={details.phone_number || loadingLabel} />
              </dl>
            )}
            <p className="mt-4 text-xs leading-5 text-[var(--text-secondary)]">Thông tin cá nhân hiển thị theo quyền riêng tư và chính sách tài khoản của bạn.</p>
            {!isEditing ? <div className="mt-5 border-t border-[var(--border-subtle)] pt-4"><button className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[var(--active-surface)] text-sm font-semibold transition hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:cursor-wait disabled:opacity-60" disabled={isLoadingDetails} onClick={() => { setIsEditing(true); setError(null); setNotice(null); }} type="button"><Icon className="size-4" name="compose" />{isLoadingDetails ? "Đang tải…" : "Chỉnh sửa thông tin"}</button></div> : null}
          </section>
        </div>
      </section>
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-5"><dt className="text-[var(--text-secondary)]">{label}</dt><dd className="min-w-0 break-words">{value}</dd></div>;
}
