import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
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
        className="w-full max-w-xl rounded-3xl border border-zinc-200 bg-white p-8 shadow-sm sm:p-12"
      >
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-indigo-600">
          Haloo
        </p>
        <h1 className="mt-4 text-3xl font-semibold tracking-tight text-zinc-950">
          Tài khoản của bạn
        </h1>
        <p className="mt-4 text-zinc-600">Đang tải tài khoản…</p>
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
      <section className="w-full max-w-xl rounded-3xl border border-zinc-200 bg-white p-8 shadow-sm sm:p-12">
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-indigo-600">
          Haloo
        </p>
        <h1 className="mt-4 text-3xl font-semibold tracking-tight text-zinc-950">
          Tài khoản của bạn
        </h1>
        <p className="mt-4 text-zinc-600">Đang đăng nhập bằng:</p>
        <p className="mt-1 break-all font-medium text-zinc-950">{user.email}</p>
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
            className="inline-flex min-h-12 items-center justify-center rounded-xl border border-zinc-300 px-5 font-medium text-zinc-800 transition hover:bg-zinc-50"
            href="/"
          >
            Về trang chủ
          </Link>
        </div>
      </section>
    </main>
  );
}
