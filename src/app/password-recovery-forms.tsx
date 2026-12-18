"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { createClient } from "@/lib/supabase/client";
import { SUPABASE_CONFIG_ERROR } from "@/lib/supabase/config";
import { BrandMark } from "@/components/brand/brand-mark";
import { PasswordInput } from "@/components/auth/password-input";
import {
  getPasswordResetRequestErrorMessage,
  getPasswordUpdateErrorMessage,
} from "@/lib/auth/password-errors";
import { LocalizedText } from "@/components/common/localized-text";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import { useAppSettings } from "@/hooks/use-app-settings";
import { notifyOtherSessionsOfPasswordChange } from "@/lib/auth/session-invalidation";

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
    <main className="chat-canvas-surface flex h-full w-full items-center justify-center overflow-y-auto px-6 py-10">
      <section className="motion-auth-panel motion-card w-full max-w-md rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-8 shadow-[var(--shadow-soft)] sm:p-10">
        <div className="flex flex-col items-center text-center">
          <Link aria-label="Haloo - trang chủ" className="inline-block shrink-0" href="/">
            <BrandMark className="size-14" />
          </Link>
        </div>
        <h1 className="font-editorial mt-4 text-center text-[1.75rem] font-semibold tracking-tight text-[var(--foreground)]">{title}</h1>
        {description ? <p className="mt-1.5 text-center text-sm leading-6 text-[var(--text-secondary)]">{description}</p> : null}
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
  const appSettings = useAppSettings();
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(initialError);
  const [notice, setNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);

    const normalizedEmail = email.trim();
    if (!normalizedEmail) {
      setError("Vui lòng nhập email đã đăng ký.");
      return;
    }

    setIsSubmitting(true);

    try {
      const supabase = createClient();
      if (!supabase) {
        setError(SUPABASE_CONFIG_ERROR);
        return;
      }

      const { error: resetError } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
        redirectTo: `${window.location.origin}/reset-password`,
      });

      if (resetError) throw resetError;

      setNotice("Đã gửi liên kết đặt lại mật khẩu tới email của bạn. Vui lòng kiểm tra Hộp thư đến hoặc Thư rác.");
    } catch (caughtError) {
      setError(getPasswordResetRequestErrorMessage(caughtError, appSettings.language));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <FormFrame
      title={translateCurrentUiText("Quên mật khẩu")}
      description={translateCurrentUiText("Nhập email đã đăng ký.")}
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
  const appSettings = useAppSettings();
  const router = useRouter();
  const redirectTimerRef = useRef<number | null>(null);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isCheckingSession, setIsCheckingSession] = useState(true);
  const [hasSession, setHasSession] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current !== null) {
        window.clearTimeout(redirectTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let isMounted = true;
    const supabase = createClient();
    if (!supabase) {
      const timeout = window.setTimeout(() => {
        if (!isMounted) return;
        setError(SUPABASE_CONFIG_ERROR);
        setIsCheckingSession(false);
      }, 0);
      return () => {
        isMounted = false;
        window.clearTimeout(timeout);
      };
    }

    let recovered = false;
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!isMounted) return;
      if (
        event === "PASSWORD_RECOVERY" ||
        ((event === "SIGNED_IN" || event === "INITIAL_SESSION") && Boolean(session?.user))
      ) {
        recovered = true;
        setError(null);
        setHasSession(true);
        setIsCheckingSession(false);
      }
    });

    async function verifyRecoverySession() {
      if (!supabase) return;
      try {
        const searchParams = new URLSearchParams(window.location.search);
        const hashString = window.location.hash.startsWith("#")
          ? window.location.hash.slice(1)
          : window.location.hash;
        const hashParams = new URLSearchParams(hashString);

        if (
          searchParams.has("error") ||
          searchParams.has("error_description") ||
          hashParams.has("error") ||
          hashParams.has("error_description")
        ) {
          window.history.replaceState({}, "", "/reset-password");
          if (isMounted) {
            setError("Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn. Hãy yêu cầu liên kết mới.");
            setIsCheckingSession(false);
          }
          return;
        }

        const code = searchParams.get("code");
        const tokenHash = searchParams.get("token_hash");
        const linkType = searchParams.get("type");
        const accessToken = hashParams.get("access_token");
        const refreshToken = hashParams.get("refresh_token");

        if (code) {
          await supabase.auth.exchangeCodeForSession(code);
          window.history.replaceState({}, "", "/reset-password");
        } else if (tokenHash && linkType === "recovery") {
          await supabase.auth.verifyOtp({ token_hash: tokenHash, type: "recovery" });
          window.history.replaceState({}, "", "/reset-password");
        } else if (accessToken && refreshToken) {
          await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          });
          window.history.replaceState({}, "", "/reset-password");
        }

        const { data, error: sessionError } = await supabase.auth.getUser();
        if (!isMounted) return;

        if (!sessionError && data.user) {
          recovered = true;
          setError(null);
          setHasSession(true);
        } else if (!recovered) {
          setError("Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn. Hãy yêu cầu liên kết mới.");
        }
      } catch {
        if (!isMounted || recovered) return;
        setError("Không thể xác thực liên kết đặt lại mật khẩu. Hãy yêu cầu liên kết mới.");
      } finally {
        if (isMounted) setIsCheckingSession(false);
      }
    }

    void verifyRecoverySession();

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);

    if (password.length < 6) {
      setError("Mật khẩu mới cần có ít nhất 6 ký tự.");
      return;
    }

    if (password !== confirmPassword) {
      setError("Xác nhận mật khẩu mới không khớp.");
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
      const { data: currentUserResult } = await supabase.auth.getUser();
      if (currentUserResult.user) {
        await supabase.auth.signOut({ scope: "others" });
        await notifyOtherSessionsOfPasswordChange(supabase, currentUserResult.user.id);
      }
      setPassword("");
      setConfirmPassword("");
      setNotice("Mật khẩu đã được cập nhật thành công. Đang chuyển hướng…");
      redirectTimerRef.current = window.setTimeout(() => {
        router.replace("/");
        router.refresh();
      }, 1400);
    } catch (caughtError) {
      setError(getPasswordUpdateErrorMessage(caughtError, appSettings.language));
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
      description=""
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
          <PasswordInput
            autoComplete="new-password"
            disabled={isSubmitting}
            id="reset-new-password"
            inputClassName={`${inputClassName} pr-11`}
            label={translateCurrentUiText("Mật khẩu mới")}
            minLength={6}
            onChange={(value) => {
              setPassword(value);
              if (error) setError(null);
            }}
            placeholder={translateCurrentUiText("Tối thiểu 6 ký tự")}
            required
            value={password}
          />
          <PasswordInput
            autoComplete="new-password"
            disabled={isSubmitting}
            id="reset-confirm-password"
            inputClassName={`${inputClassName} pr-11`}
            label={translateCurrentUiText("Xác nhận mật khẩu mới")}
            minLength={6}
            onChange={(value) => {
              setConfirmPassword(value);
              if (error) setError(null);
            }}
            placeholder={translateCurrentUiText("Nhập lại mật khẩu mới")}
            required
            value={confirmPassword}
          />
          <button
            className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-[var(--message-outgoing)] px-5 font-medium text-[var(--bubble-sent-text)] transition hover:brightness-110 disabled:cursor-wait disabled:opacity-60"
            disabled={isSubmitting}
            type="submit"
          >
            {isSubmitting ? translateCurrentUiText("Đang cập nhật…") : translateCurrentUiText("Cập nhật mật khẩu")}
          </button>
        </form>
      ) : null}
      {notice ? (
        <button
          className="mt-5 inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-[var(--border-subtle)] px-5 font-medium text-[var(--foreground)] transition hover:bg-[var(--surface-elevated)]"
          onClick={() => {
            if (redirectTimerRef.current !== null) {
              window.clearTimeout(redirectTimerRef.current);
              redirectTimerRef.current = null;
            }
            router.replace("/");
            router.refresh();
          }}
          type="button"
        >
          <LocalizedText text={"Về trang chủ Haloo"} />
        </button>
      ) : null}
      {error && !notice ? (
        <p className="mt-6 text-sm text-[var(--text-secondary)]">
          <Link className="font-medium text-[var(--accent)] hover:underline" href="/forgot-password">
            <LocalizedText text={"Yêu cầu liên kết mới"} />
          </Link>
        </p>
      ) : null}
    </FormFrame>
  );
}
