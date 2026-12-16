"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { createClient } from "@/lib/supabase/client";
import { SUPABASE_CONFIG_ERROR } from "@/lib/supabase/config";
import { BrandMark } from "@/components/brand/brand-mark";
import { LocalizedText } from "@/components/common/localized-text";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import { useAppSettings } from "@/hooks/use-app-settings";

const inputClassName =
  "min-h-11 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] px-4 font-normal text-[var(--foreground)] outline-none transition placeholder:text-[var(--text-muted)] focus:border-[var(--focus-ring)] focus:ring-2 focus:ring-[var(--focus-ring)]/20";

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
    <main className="chat-canvas-surface flex flex-1 items-center justify-center px-6 py-16">
      <section className="motion-auth-panel motion-card w-full max-w-md rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-8 shadow-[var(--shadow-soft)] sm:p-10">
        <div className="flex items-center gap-3.5">
          <Link aria-label="Haloo - trang chủ" className="inline-block shrink-0" href="/">
            <BrandMark className="size-14" />
          </Link>
          <span className="text-xs font-medium tracking-wide text-[var(--text-muted)]">
            <LocalizedText text={"Hộp thư tĩnh lặng. Trò chuyện rõ ràng."} />
          </span>
        </div>
        <h1 className="font-editorial mt-5 text-[1.75rem] font-semibold tracking-tight text-[var(--foreground)]">{title}</h1>
        <p className="mt-1.5 text-sm leading-6 text-[var(--text-secondary)]">{description}</p>
        {children}
      </section>
    </main>
  );
}

export function PasswordResetRequestForm({
  initialError = null,
}: {
  initialError?: string | null;
}) {
  useAppSettings();
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(initialError);
  const [notice, setNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setIsSubmitting(true);

    try {
      const supabase = createClient();
      if (!supabase) {
        setError(SUPABASE_CONFIG_ERROR);
        return;
      }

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
      title={translateCurrentUiText("Quên mật khẩu")}
      description={translateCurrentUiText("Nhập email đã đăng ký để nhận liên kết đặt lại mật khẩu.")}
    >
      <form className="mt-8 space-y-5" onSubmit={handleSubmit}>
        <label className="block space-y-2 text-sm font-medium text-[var(--foreground)]">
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
          <p className="rounded-lg bg-[var(--status-error-surface)] px-4 py-3 text-sm text-[var(--status-error)]" role="alert">
            <LocalizedText text={error ?? ""} />
          </p>
        ) : null}
        {notice ? (
          <p className="rounded-lg bg-[var(--status-success-surface)] px-4 py-3 text-sm text-[var(--status-success)]" role="status">
            <LocalizedText text={notice ?? ""} />
          </p>
        ) : null}
        <button
          className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-[var(--message-outgoing)] px-5 font-medium text-[var(--bubble-sent-text)] transition hover:brightness-110 disabled:cursor-wait disabled:opacity-60"
          disabled={isSubmitting}
          type="submit"
        >
          {isSubmitting ? translateCurrentUiText("Đang gửi…") : translateCurrentUiText("Gửi liên kết đặt lại")}
        </button>
      </form>
      <p className="mt-6 text-center text-sm text-[var(--text-secondary)]">
        <Link className="font-medium text-[var(--accent)] hover:underline" href="/login">
          <LocalizedText text={"Quay lại đăng nhập"} /></Link>
      </p>
    </FormFrame>
  );
}

export function NewPasswordForm() {
  useAppSettings();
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

    async function checkSession() {
      const supabase = createClient();
      if (!supabase) {
        setError(SUPABASE_CONFIG_ERROR);
        setIsCheckingSession(false);
        return;
      }

      try {
        const { data, error: sessionError } = await supabase.auth.getUser();
        if (!isMounted) return;

        if (sessionError || !data.user) {
          setError("Liên kết không hợp lệ hoặc đã hết hạn. Hãy yêu cầu liên kết mới.");
        } else {
          setHasSession(true);
        }
      } catch {
        if (!isMounted) return;
        setError("Không thể xác thực liên kết. Hãy yêu cầu liên kết mới.");
      } finally {
        if (isMounted) setIsCheckingSession(false);
      }
    }

    void checkSession();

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
      if (!supabase) {
        setError(SUPABASE_CONFIG_ERROR);
        return;
      }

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
      <FormFrame title={translateCurrentUiText("Đặt mật khẩu mới")} description={translateCurrentUiText("Đang xác thực liên kết đặt lại mật khẩu…")}>
      <div aria-hidden="true" className="mt-8 h-11 animate-pulse rounded-lg bg-[var(--surface-elevated)]" />
      </FormFrame>
    );
  }

  return (
    <FormFrame
      title={translateCurrentUiText("Đặt mật khẩu mới")}
      description={translateCurrentUiText("Chọn mật khẩu mới cho tài khoản của bạn.")}
    >
      {error ? (
        <p className="mt-6 rounded-lg bg-[var(--status-error-surface)] px-4 py-3 text-sm text-[var(--status-error)]" role="alert">
          <LocalizedText text={error ?? ""} />
        </p>
      ) : null}
      {notice ? (
        <p className="mt-6 rounded-lg bg-[var(--status-success-surface)] px-4 py-3 text-sm text-[var(--status-success)]" role="status">
          <LocalizedText text={notice ?? ""} />
        </p>
      ) : null}
      {hasSession && !notice ? (
        <form className="mt-8 space-y-5" onSubmit={handleSubmit}>
        <label className="block space-y-2 text-sm font-medium text-[var(--foreground)]">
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
        <label className="block space-y-2 text-sm font-medium text-[var(--foreground)]">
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
            className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-[var(--message-outgoing)] px-5 font-medium text-[var(--bubble-sent-text)] transition hover:brightness-110 disabled:cursor-wait disabled:opacity-60"
            disabled={isSubmitting}
            type="submit"
          >
            {isSubmitting ? translateCurrentUiText("Đang cập nhật…") : "Cập nhật mật khẩu"}
          </button>
        </form>
      ) : null}
      {notice ? (
        <button
          className="mt-5 inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-[var(--border-subtle)] px-5 font-medium text-[var(--foreground)] transition hover:bg-[var(--surface-elevated)]"
          onClick={() => {
            router.replace("/");
            router.refresh();
          }}
          type="button"
        >
          Về trang chủ Haloo
        </button>
      ) : null}
      {error && !notice ? (
        <p className="mt-6 text-sm text-[var(--text-secondary)]">
          <Link className="font-medium text-[var(--accent)] hover:underline" href="/forgot-password">
            <LocalizedText text={"Yêu cầu liên kết mới"} /></Link>
        </p>
      ) : null}
    </FormFrame>
  );
}
