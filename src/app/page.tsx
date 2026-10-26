import Link from "next/link";

export default function Home() {
  return (
    <main className="flex flex-1 items-center justify-center px-6 py-16">
      <section className="w-full max-w-xl rounded-3xl border border-zinc-200 bg-white p-8 shadow-sm sm:p-12">
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-indigo-600">
          Haloo
        </p>
        <h1 className="mt-4 text-3xl font-semibold tracking-tight text-zinc-950 sm:text-4xl">
          Chào mừng bạn
        </h1>
        <p className="mt-4 text-base leading-7 text-zinc-600">
          Đăng nhập hoặc tạo tài khoản để bắt đầu.
        </p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <Link
            className="inline-flex min-h-12 items-center justify-center rounded-xl bg-indigo-600 px-5 font-medium text-white transition hover:bg-indigo-500"
            href="/signup"
          >
            Tạo tài khoản
          </Link>
          <Link
            className="inline-flex min-h-12 items-center justify-center rounded-xl border border-zinc-300 px-5 font-medium text-zinc-800 transition hover:bg-zinc-50"
            href="/login"
          >
            Đăng nhập
          </Link>
        </div>
      </section>
    </main>
  );
}
