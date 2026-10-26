"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { createClient } from "@/lib/supabase/client";

const inputClassName =
  "min-h-12 w-full rounded-xl border border-zinc-300 px-4 font-normal outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100";

function FormFrame({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <main className="flex flex-1 items-center justify-center px-6 py-16">
      <section className="w-full max-w-md rounded-3xl border border-zinc-200 bg-white p-8 shadow-sm sm:p-10">
        <Link
          className="text-sm font-semibold uppercase tracking-[0.2em] text-indigo-600"
          href="/"
        >
          Haloo
        </Link>
        <h1 className="mt-5 text-2xl font-semibold tracking-tight text-zinc-950">{title}</h1>
        <p className="mt-2 text-sm leading-6 text-zinc-600">{description}</p>
        {children}
      </section>
    </main>
  );
}

export function PasswordResetRequestForm() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("error") === "confirmation") {
      setError("Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn. Hãy yêu cầu liên kết mới.");
    }
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setIsSubmitting(true);

    try {
      const supabase = createClient();
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/auth/callback?next=/reset-password`,
      });

      if (resetError) throw resetError;

      setNotice("Nếu email này có tài khoản, hướng dẫn đặt lại mật khẩu sẽ được gửi đến hộp thư.");
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "Không thể gửi yêu cầu. Vui lòng thử lại.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <FormFrame
      title="Quên mật khẩu"
      description="Nhập email đã đăng ký để nhận liên kết đặt lại mật khẩu."
    >
      <form className="mt-8 space-y-5" onSubmit={handleSubmit}>
        <label className="block space-y-2 text-sm font-medium text-zinc-800">
          Email
          <input
            autoComplete="email"
            className={inputClassName}
            onChange={(event) => setEmail(event.target.value)}
            required
            type="email"
            value={email}
          />
        </label>
        {error ? (
          <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">
            {notice}
          </p>
        ) : null}
        <button
          className="inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-indigo-600 px-5 font-medium text-white transition hover:bg-indigo-500 disabled:cursor-wait disabled:opacity-60"
          disabled={isSubmitting}
          type="submit"
        >
          {isSubmitting ? "Đang gửi…" : "Gửi liên kết đặt lại"}
        </button>
      </form>
      <p className="mt-6 text-center text-sm text-zinc-600">
        <Link className="font-medium text-indigo-700 hover:underline" href="/login">
          Quay lại đăng nhập
        </Link>
      </p>
    </FormFrame>
  );
}

export function NewPasswordForm() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isCheckingSession, setIsCheckingSession] = useState(true);
  const [hasSession, setHasSession] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    let isMounted = true;
    const supabase = createClient();

    supabase.auth.getUser().then(({ data, error: sessionError }) => {
      if (!isMounted) return;

      if (sessionError || !data.user) {
        setError("Liên kết không hợp lệ hoặc đã hết hạn. Hãy yêu cầu liên kết mới.");
      } else {
        setHasSession(true);
      }
      setIsCheckingSession(false);
    }).catch(() => {
      if (!isMounted) return;
      setError("Không thể xác thực liên kết. Hãy yêu cầu liên kết mới.");
      setIsCheckingSession(false);
    });

    return () => {
      isMounted = false;
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);

    if (password !== confirmPassword) {
      setError("Hai mật khẩu không khớp.");
      return;
    }

    setIsSubmitting(true);

    try {
      const supabase = createClient();
      const { error: updateError } = await supabase.auth.updateUser({ password });

      if (updateError) throw updateError;
      setNotice("Mật khẩu đã được cập nhật.");
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "Không thể cập nhật mật khẩu. Vui lòng thử lại.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  if (isCheckingSession) {
    return (
      <FormFrame title="Đặt mật khẩu mới" description="Đang xác thực liên kết đặt lại mật khẩu…">
        <div aria-hidden="true" className="mt-8 h-12 animate-pulse rounded-xl bg-zinc-100" />
      </FormFrame>
    );
  }

  return (
    <FormFrame
      title="Đặt mật khẩu mới"
      description="Chọn mật khẩu mới cho tài khoản của bạn."
    >
      {error ? (
        <p className="mt-6 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="mt-6 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">
          {notice}
        </p>
      ) : null}
      {hasSession && !notice ? (
        <form className="mt-8 space-y-5" onSubmit={handleSubmit}>
          <label className="block space-y-2 text-sm font-medium text-zinc-800">
            Mật khẩu mới
            <input
              autoComplete="new-password"
              className={inputClassName}
              minLength={6}
              onChange={(event) => setPassword(event.target.value)}
              required
              type="password"
              value={password}
            />
          </label>
          <label className="block space-y-2 text-sm font-medium text-zinc-800">
            Nhập lại mật khẩu mới
            <input
              autoComplete="new-password"
              className={inputClassName}
              minLength={6}
              onChange={(event) => setConfirmPassword(event.target.value)}
              required
              type="password"
              value={confirmPassword}
            />
          </label>
          <button
            className="inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-indigo-600 px-5 font-medium text-white transition hover:bg-indigo-500 disabled:cursor-wait disabled:opacity-60"
            disabled={isSubmitting}
            type="submit"
          >
            {isSubmitting ? "Đang cập nhật…" : "Cập nhật mật khẩu"}
          </button>
        </form>
      ) : null}
      {notice ? (
        <button
          className="mt-5 inline-flex min-h-12 w-full items-center justify-center rounded-xl border border-zinc-300 px-5 font-medium text-zinc-800 transition hover:bg-zinc-50"
          onClick={() => {
            router.replace("/account");
            router.refresh();
          }}
          type="button"
        >
          Vào tài khoản
        </button>
      ) : null}
      {error && !notice ? (
        <p className="mt-6 text-sm text-zinc-600">
          <Link className="font-medium text-indigo-700 hover:underline" href="/forgot-password">
            Yêu cầu liên kết mới
          </Link>
        </p>
      ) : null}
    </FormFrame>
  );
}
