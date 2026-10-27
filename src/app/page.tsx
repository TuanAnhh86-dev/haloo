import Link from "next/link";
import { BrandMark } from "@/components/brand/brand-mark";

export default function Home() {
  return (
    <main className="flex flex-1 items-center justify-center bg-black px-6 py-16 text-white">
      <section className="w-full max-w-xl rounded-3xl border border-[#24212e] bg-[#0b0b0e] p-8 shadow-[0_24px_90px_rgba(45,29,95,0.16)] sm:p-12">
        <BrandMark className="mx-auto size-24 object-contain" />
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
          Trang chủ
        </h1>
        <p className="mt-4 text-base leading-7 text-[#aaa6b5]">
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
            className="inline-flex min-h-12 items-center justify-center rounded-xl border border-[#35313f] px-5 font-medium text-[#e5e1ec] transition hover:bg-[#17151c]"
            href="/login"
          >
            Đăng nhập
          </Link>
        </div>
      </section>
    </main>
  );
}
