"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import { BrandMark } from "@/components/brand/brand-mark";

type AuthFormProps = {
  mode: "login" | "signup";
  initialError?: string | null;
  initialNotice?: string | null;
};

export function AuthForm({
  mode,
  initialError = null,
  initialNotice = null,
}: AuthFormProps) {
  const router = useRouter();
  const isSignup = mode === "signup";
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(initialError);
  const [notice, setNotice] = useState<string | null>(initialNotice);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);

    const normalizedDisplayName = displayName.trim().replace(/\s+/g, " ");
    if (isSignup && (normalizedDisplayName.length < 2 || normalizedDisplayName.length > 40)) {
      setError("Tên tài khoản cần từ 2 đến 40 ký tự.");
      return;
    }

    setIsSubmitting(true);

    try {
      const supabase = createClient();

      if (isSignup) {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: { display_name: normalizedDisplayName },
            emailRedirectTo: (() => {
              const callbackUrl = new URL("/auth/callback", window.location.origin);
              callbackUrl.searchParams.set("next", "/login?confirmed=1");
              return callbackUrl.toString();
            })(),
          },
        });

        if (signUpError) throw signUpError;

        if (data.session) {
          await supabase.auth.signOut({ scope: "local" });
          router.replace("/login?registered=1");
          router.refresh();
        } else {
          setNotice("Mở email xác nhận Haloo. Sau khi xác nhận, bạn sẽ quay lại đăng nhập.");
        }
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email,
          password,
        });

        if (signInError) throw signInError;

        router.replace("/");
        router.refresh();
      }
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "Đã xảy ra lỗi. Vui lòng thử lại.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="flex flex-1 items-center justify-center px-6 py-16">
      <section className="w-full max-w-md rounded-3xl border border-[#24212e] bg-[#0b0b0e] p-8 shadow-[0_24px_90px_rgba(45,29,95,0.16)] sm:p-10">
        <Link aria-label="Haloo - trang chủ" className="inline-block" href="/">
          <BrandMark className="mb-2 size-[72px] object-contain" />
        </Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white">
          {isSignup ? "Tạo tài khoản" : "Đăng nhập"}
        </h1>
        <p className="mt-2 text-sm leading-6 text-[#aaa6b5]">
          {isSignup
            ? "Dùng email và mật khẩu để đăng ký."
            : "Nhập thông tin tài khoản của bạn."}
        </p>

        <form className="mt-8 space-y-5" onSubmit={handleSubmit}>
          {isSignup ? (
            <label className="block space-y-2 text-sm font-medium text-[#d6d2df]">
              Tên tài khoản
              <input
                autoComplete="nickname"
                className="min-h-12 w-full rounded-xl border border-[#35313f] bg-[#08080b] px-4 font-normal text-white outline-none transition placeholder:text-[#777382] focus:border-indigo-500 focus:ring-4 focus:ring-[#211b32]"
                maxLength={40}
                minLength={2}
                onChange={(event) => setDisplayName(event.target.value)}
                required
                type="text"
                value={displayName}
              />
              
            </label>
          ) : null}
          <label className="block space-y-2 text-sm font-medium text-[#d6d2df]">
            Email
            <input
              autoComplete="email"
              className="min-h-12 w-full rounded-xl border border-[#35313f] bg-[#08080b] px-4 font-normal text-white outline-none transition placeholder:text-[#777382] focus:border-indigo-500 focus:ring-4 focus:ring-[#211b32]"
              onChange={(event) => setEmail(event.target.value)}
              required
              type="email"
              value={email}
            />
          </label>
          <label className="block space-y-2 text-sm font-medium text-[#d6d2df]">
            Mật khẩu
            <input
              autoComplete={isSignup ? "new-password" : "current-password"}
              className="min-h-12 w-full rounded-xl border border-[#35313f] bg-[#08080b] px-4 font-normal text-white outline-none transition placeholder:text-[#777382] focus:border-indigo-500 focus:ring-4 focus:ring-[#211b32]"
              minLength={6}
              onChange={(event) => setPassword(event.target.value)}
              required
              type="password"
              value={password}
            />
          </label>
          {!isSignup ? (
            <div className="-mt-2 text-right">
              <Link
                className="text-sm font-medium text-[#b9a8ff] underline-offset-4 hover:underline"
                href="/forgot-password"
              >
                Quên mật khẩu?
              </Link>
            </div>
          ) : null}

          {error ? (
            <p className="rounded-xl bg-[#351c24] px-4 py-3 text-sm text-[#ffc7d0]" role="alert">
              {error}
            </p>
          ) : null}
          {notice ? (
            <p className="rounded-xl bg-[#142921] px-4 py-3 text-sm text-[#b5efd0]" role="status">
              {notice}
            </p>
          ) : null}

          <button
            className="inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-indigo-600 px-5 font-medium text-white transition hover:bg-indigo-500 disabled:cursor-wait disabled:opacity-60"
            disabled={isSubmitting}
            type="submit"
          >
            {isSubmitting ? "Đang xử lý…" : isSignup ? "Tạo tài khoản" : "Đăng nhập"}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-[#aaa6b5]">
          {isSignup ? "Đã có tài khoản? " : "Chưa có tài khoản? "}
          <Link
            className="font-medium text-[#b9a8ff] underline-offset-4 hover:underline"
            href={isSignup ? "/login" : "/signup"}
          >
            {isSignup ? "Đăng nhập" : "Đăng ký"}
          </Link>
        </p>
      </section>
    </main>
  );
}
