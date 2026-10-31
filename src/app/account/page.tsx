import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { BrandMark } from "@/components/brand/brand-mark";
import { createClient } from "@/lib/supabase/server";
import { signOut, updateAccountName } from "./actions";

type AccountPageProps = {
  searchParams: Promise<{ error?: string; updated?: string }>;
};

export default function AccountPage({ searchParams }: AccountPageProps) {
  return (
    <Suspense fallback={<AccountLoading />}>
      <AccountContent searchParams={searchParams} />
    </Suspense>
  );
}

function AccountLoading() {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12 sm:px-6">
      <section
        aria-busy="true"
        className="w-full max-w-xl rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-7 sm:p-9"
      >
        <BrandMark className="size-12 object-contain" />
        <p className="mt-3 text-sm text-[var(--text-secondary)]">Đang tải tài khoản…</p>
      </section>
    </main>
  );
}

async function AccountContent({ searchParams }: AccountPageProps) {
  await connection();
  const { error: formError, updated } = await searchParams;

  const supabase = await createClient();
  if (!supabase) redirect("/login?error=supabase-config");

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("display_name, avatar_url")
    .eq("id", user.id)
    .maybeSingle();

  const metadataName = user.user_metadata?.display_name;
  const accountName =
    profile?.display_name ??
    (typeof metadataName === "string" && metadataName.trim()
      ? metadataName.trim()
      : user.email?.split("@")[0] ?? "Người dùng");
  const accountInitial = accountName.trim().charAt(0).toLocaleUpperCase("vi") || "H";

  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12 sm:px-6">
      <section className="w-full max-w-xl rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-6 sm:p-9">
        <header className="flex items-center gap-4">
          <BrandMark className="size-14 shrink-0 object-contain" />
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-[var(--foreground)]">
              Tài khoản
            </h1>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">Thông tin đăng nhập của bạn</p>
          </div>
        </header>

        <div className="mt-8 flex items-center gap-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-full bg-[var(--surface-elevated)] text-lg font-semibold text-[var(--foreground)]">
            {profile?.avatar_url ? (
              // User avatars may come from Supabase Storage or another host; load them directly.
              // eslint-disable-next-line @next/next/no-img-element
              <img
                alt=""
                className="size-12 rounded-full object-cover"
                referrerPolicy="no-referrer"
                src={profile.avatar_url}
              />
            ) : (
              accountInitial
            )}
          </span>
          <div className="min-w-0">
            <p className="text-sm text-[var(--text-secondary)]">Tên người dùng</p>
            <p className="mt-1 truncate text-lg font-medium text-[var(--foreground)]">
              {accountName}
            </p>
          </div>
        </div>

        <dl className="mt-6 divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)]">
          <div className="flex flex-col gap-1 py-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
            <dt className="shrink-0 text-sm text-[var(--text-secondary)]">Email</dt>
            <dd className="break-all text-sm text-[var(--foreground)] sm:text-right">
              {user.email}
            </dd>
          </div>
        </dl>

        <form action={updateAccountName} className="mt-7">
          <label className="block space-y-2 text-sm font-medium text-[var(--foreground)]">
            Chỉnh sửa tên người dùng
            <input
              autoComplete="nickname"
              className="min-h-11 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] px-4 font-normal text-[var(--foreground)] outline-none transition focus:border-[var(--focus-ring)] focus:ring-2 focus:ring-[var(--focus-ring)]/20"
              defaultValue={accountName}
              maxLength={40}
              minLength={2}
              name="display_name"
              required
              type="text"
            />
          </label>
          <p className="mt-2 text-xs text-[var(--text-muted)]">
            Đây là tên người khác sẽ thấy trên Haloo.
          </p>
          {formError === "invalid-name" ? (
            <p className="mt-2 text-sm text-[var(--status-error)]" role="alert">
              Tên người dùng cần từ 2 đến 40 ký tự.
            </p>
          ) : null}
          {formError === "save-name" ? (
            <p className="mt-2 text-sm text-[var(--status-error)]" role="alert">
              Chưa lưu được tên người dùng. Vui lòng thử lại.
            </p>
          ) : null}
          {updated === "1" ? (
            <p className="mt-2 text-sm text-[var(--status-success)]" role="status">
              Đã cập nhật tên người dùng.
            </p>
          ) : null}
          <button
            className="mt-4 inline-flex min-h-11 items-center justify-center rounded-lg bg-[var(--accent)] px-5 font-medium text-[#101010] transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            type="submit"
          >
            Lưu thay đổi
          </button>
        </form>

        <footer className="mt-8 flex flex-col-reverse gap-3 border-t border-[var(--border-subtle)] pt-5 sm:flex-row sm:justify-between">
          <form action={signOut}>
            <button
              className="inline-flex min-h-10 items-center justify-center rounded-lg px-3 text-sm text-[var(--status-error)] transition hover:bg-white/5"
              type="submit"
            >
              Đăng xuất
            </button>
          </form>
          <Link
            className="inline-flex min-h-10 items-center justify-center rounded-lg border border-[var(--border-subtle)] px-4 text-sm text-[var(--foreground)] transition hover:bg-[var(--surface-elevated)]"
            href="/"
          >
            Về đoạn chat
          </Link>
        </footer>
      </section>
    </main>
  );
}
