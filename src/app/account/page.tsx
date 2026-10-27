import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { BrandMark } from "@/components/brand/brand-mark";
import { createClient } from "@/lib/supabase/server";
import { signOut } from "./actions";

export default function AccountPage() {
  return (
    <Suspense fallback={<AccountLoading />}>
      <AccountContent />
    </Suspense>
  );
}

function AccountLoading() {
  return (
    <main className="flex flex-1 items-center justify-center px-6 py-16">
      <section
        aria-busy="true"
        className="w-full max-w-xl rounded-3xl border border-[#24212e] bg-[#0b0b0e] p-8 shadow-[0_24px_90px_rgba(45,29,95,0.16)] sm:p-12"
      >
        <BrandMark className="size-[88px] object-contain" />
        <h1 className="mt-1 text-3xl font-semibold tracking-tight text-white">
          Tài khoản của bạn
        </h1>
        <p className="mt-4 text-[#aaa6b5]">Đang tải tài khoản…</p>
      </section>
    </main>
  );
}

async function AccountContent() {
  await connection();

  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) redirect("/login");

  return (
    <main className="flex flex-1 items-center justify-center px-6 py-16">
      <section className="w-full max-w-xl rounded-3xl border border-[#24212e] bg-[#0b0b0e] p-8 shadow-[0_24px_90px_rgba(45,29,95,0.16)] sm:p-12">
        <BrandMark className="size-[88px] object-contain" />
        <h1 className="mt-1 text-3xl font-semibold tracking-tight text-white">
          Tài khoản của bạn
        </h1>
        <p className="mt-4 text-[#aaa6b5]">Đang đăng nhập bằng:</p>
        <p className="mt-1 break-all font-medium text-[#f1eff7]">{user.email}</p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <form action={signOut}>
            <button
              className="inline-flex min-h-12 items-center justify-center rounded-xl bg-indigo-600 px-5 font-medium text-white transition hover:bg-indigo-500"
              type="submit"
            >
              Đăng xuất
            </button>
          </form>
          <Link
            className="inline-flex min-h-12 items-center justify-center rounded-xl border border-[#35313f] px-5 font-medium text-[#e5e1ec] transition hover:bg-[#17151c]"
            href="/"
          >
            Về trang chủ
          </Link>
        </div>
      </section>
    </main>
  );
}
