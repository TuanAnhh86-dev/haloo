"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import { SUPABASE_CONFIG_ERROR } from "@/lib/supabase/config";
import { BrandMark } from "@/components/brand/brand-mark";
import { forgetAuthAccount, rememberAuthSession } from "@/lib/auth/account-vault";
import { LocalizedText } from "@/components/common/localized-text";
import { translateCurrentUiText } from "@/lib/i18n/ui-translations";
import { useAppSettings } from "@/hooks/use-app-settings";

type AuthFormProps = {
  mode: "login" | "signup";
  initialError?: string | null;
  initialNotice?: string | null;
  prefillPendingEmail?: boolean;
  addAccount?: boolean;
};

const pendingSignupEmailKey = "haloo.pending-signup-email";
const pendingSignupEmailMaxAge = 7 * 24 * 60 * 60 * 1000;

function rememberSignupEmail(email: string) {
  try {
    localStorage.setItem(
      pendingSignupEmailKey,
      JSON.stringify({ email, savedAt: Date.now() }),
    );
  } catch {
    // Prefilling is optional when browser storage is unavailable.
  }
}

function getAuthErrorMessage(error: unknown, mode: AuthFormProps["mode"]) {
  const details =
    typeof error === "object" && error !== null
      ? (error as { code?: unknown; message?: unknown })
      : {};
  const code = typeof details.code === "string" ? details.code.toLowerCase() : "";
  const message = typeof details.message === "string" ? details.message.toLowerCase() : "";

  if (code === "email_address_not_authorized" || message.includes("email address not authorized")) {
    return "Supabase SMTP mặc định chỉ gửi tới email thuộc tổ chức. Hãy thêm email vào team hoặc cấu hình SMTP riêng trong Authentication → Emails.";
  }

  if (
    code === "over_email_send_rate_limit" ||
    code === "over_request_rate_limit" ||
    message.includes("email rate limit") ||
    message.includes("rate limit exceeded") ||
    message.includes("for security purposes")
  ) {
    return "Supabase đang giới hạn số email xác nhận. Chờ rồi thử lại, hoặc cấu hình SMTP riêng trong Authentication → Emails.";
  }

  if (message.includes("error sending confirmation email")) {
    return "Supabase Auth chưa gửi được email xác nhận. Kiểm tra Email Logs và SMTP trong Authentication → Emails trước khi thử lại.";
  }

  if (code === "email_not_confirmed") {
    return "Email chưa được xác nhận. Mở email xác nhận Haloo rồi đăng nhập lại.";
  }

  if (message.includes("provider is not enabled") || message.includes("unsupported provider")) {
    return "Đăng nhập Google chưa được bật trên Supabase. Hãy bật Google Provider trong Authentication → Sign In / Providers.";
  }

  if (code === "user_already_exists" || message.includes("user already registered")) {
    return "Email này đã có tài khoản. Hãy đăng nhập hoặc dùng chức năng đặt lại mật khẩu.";
  }

  if (code === "weak_password" || message.includes("password should be at least")) {
    return "Mật khẩu chưa đủ mạnh. Hãy chọn mật khẩu dài và khó đoán hơn.";
  }

  return mode === "signup"
    ? "Chưa tạo được tài khoản. Kiểm tra email và cấu hình Auth trong Supabase rồi thử lại."
    : "Chưa đăng nhập được. Kiểm tra email và mật khẩu rồi thử lại.";
}

export function AuthForm({
  mode,
  initialError = null,
  initialNotice = null,
  prefillPendingEmail = false,
  addAccount = false,
}: AuthFormProps) {
  useAppSettings();
  const router = useRouter();
  const isSignup = mode === "signup";
  const isLogin = mode === "login";
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(initialError);
  const [notice, setNotice] = useState<string | null>(initialNotice);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isGoogleSubmitting, setIsGoogleSubmitting] = useState(false);
  const [pendingConfirmationEmail, setPendingConfirmationEmail] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [isResending, setIsResending] = useState(false);
  const isBusy = isSubmitting || isGoogleSubmitting || isResending;

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timerId = window.setInterval(() => {
      setResendCooldown((seconds) => (seconds <= 1 ? 0 : seconds - 1));
    }, 1000);
    return () => window.clearInterval(timerId);
  }, [resendCooldown]);

  useEffect(() => {
    if (mode !== "login" || !prefillPendingEmail) return;

    const timeoutId = window.setTimeout(() => {
      try {
        const storedValue = localStorage.getItem(pendingSignupEmailKey);
        localStorage.removeItem(pendingSignupEmailKey);
        if (!storedValue) return;

        const pending = JSON.parse(storedValue) as { email?: unknown; savedAt?: unknown };
        if (
          typeof pending.email === "string" &&
          typeof pending.savedAt === "number" &&
          Date.now() - pending.savedAt <= pendingSignupEmailMaxAge
        ) {
          setEmail(pending.email);
          setPassword("");
        }
      } catch {
        localStorage.removeItem(pendingSignupEmailKey);
      }
    }, 0);

    return () => window.clearTimeout(timeoutId);
  }, [mode, prefillPendingEmail]);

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
      if (!supabase) {
        setError(SUPABASE_CONFIG_ERROR);
        return;
      }

      if (isSignup) {
        const currentSession = addAccount ? (await supabase.auth.getSession()).data.session : null;
        if (currentSession) await rememberAuthSession(currentSession);
        const normalizedEmail = email.trim();
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: normalizedEmail,
          password,
          options: {
            data: { display_name: normalizedDisplayName },
            emailRedirectTo: window.location.origin,
          },
        });

        if (signUpError) throw signUpError;

        if (data.user && !data.session && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          setError("Email này đã có tài khoản. Hãy đăng nhập hoặc dùng chức năng đặt lại mật khẩu.");
          return;
        }

        rememberSignupEmail(normalizedEmail);

        if (data.session) {
          await rememberAuthSession(data.session);
          if (addAccount) {
            if (currentSession) {
              const { error: restoreError } = await supabase.auth.setSession({
                access_token: currentSession.access_token,
                refresh_token: currentSession.refresh_token,
              });
              if (restoreError) {
                setNotice("Tài khoản mới đã tạo. Phiên cũ vẫn được lưu trong danh sách chuyển đổi tài khoản.");
              }
            }
            router.replace("/");
          } else {
            await supabase.auth.signOut({ scope: "local" });
            forgetAuthAccount(data.session.user.id);
            router.replace("/login?registered=1");
          }
          router.refresh();
        } else if (data.user) {
          setPendingConfirmationEmail(normalizedEmail);
          setResendCooldown(60);
          setNotice(null);
        } else {
          setNotice(addAccount
            ? "Mở email xác nhận Haloo để hoàn tất thêm tài khoản. Tài khoản hiện tại vẫn được lưu trên thiết bị."
            : "Mở email xác nhận Haloo. Sau khi xác nhận, bạn sẽ quay lại đăng nhập.");
        }
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });

        if (signInError) throw signInError;

        const { data: signedInSession } = await supabase.auth.getSession();
        if (signedInSession.session) await rememberAuthSession(signedInSession.session);

        router.replace("/");
        router.refresh();
      }
    } catch (caughtError) {
      setError(getAuthErrorMessage(caughtError, mode));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleResendConfirmation() {
    if (!pendingConfirmationEmail || isResending || resendCooldown > 0) return;
    setError(null);
    setNotice(null);
    setIsResending(true);

    try {
      const supabase = createClient();
      if (!supabase) {
        setError(SUPABASE_CONFIG_ERROR);
        return;
      }

      const { error: resendError } = await supabase.auth.resend({
        type: "signup",
        email: pendingConfirmationEmail,
        options: {
          emailRedirectTo: window.location.origin,
        },
      });

      if (resendError) throw resendError;

      setResendCooldown(60);
      setNotice("Đã gửi lại email xác nhận. Vui lòng kiểm tra Gmail (Hộp thư đến hoặc Thư rác).");
    } catch (caughtError) {
      setError(getAuthErrorMessage(caughtError, "signup"));
    } finally {
      setIsResending(false);
    }
  }

  async function handleGoogleLogin() {
    setError(null);
    setNotice(null);
    setIsGoogleSubmitting(true);

    try {
      const supabase = createClient();
      if (!supabase) {
        setError(SUPABASE_CONFIG_ERROR);
        setIsGoogleSubmitting(false);
        return;
      }

      if (addAccount) {
        const { data: currentData } = await supabase.auth.getSession();
        if (currentData.session) {
          await rememberAuthSession(currentData.session);
        }
      }

      const callbackUrl = new URL("/auth/callback", window.location.origin);
      callbackUrl.searchParams.set("next", "/");

      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: callbackUrl.toString(),
        },
      });

      if (oauthError) {
        setError(getAuthErrorMessage(oauthError, mode));
        setIsGoogleSubmitting(false);
      }
    } catch (caughtError) {
      setError(getAuthErrorMessage(caughtError, mode));
      setIsGoogleSubmitting(false);
    }
  }

  if (isSignup && pendingConfirmationEmail) {
    return (
      <main className="chat-canvas-surface flex h-full w-full items-center justify-center overflow-y-auto px-4 py-6">
        <section className="motion-auth-panel motion-card login-auth-panel w-full max-w-md rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-7 shadow-[var(--shadow-soft)] sm:p-8">
          <div className="flex flex-col items-center text-center">
            <Link aria-label="Haloo - trang chủ" className="inline-block shrink-0" href="/">
              <BrandMark className="size-14" />
            </Link>
            <h1 className="font-editorial mt-4 text-[1.75rem] font-semibold leading-tight tracking-tight text-[var(--foreground)]">
              <LocalizedText text={"Xác nhận email của bạn"} />
            </h1>
            <p className="mt-2 break-all text-sm font-medium text-[var(--accent)]">
              {pendingConfirmationEmail}
            </p>
          </div>

          <div className="mt-6 space-y-4">
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-input)]/65 p-4 text-sm leading-6 text-[var(--foreground)]">
              <p>
                <LocalizedText text={"Vui lòng mở Gmail và kiểm tra cả mục Hộp thư đến hoặc Thư rác để bấm vào liên kết kích hoạt tài khoản."} />
              </p>
              {addAccount ? (
                <p className="mt-2 text-xs text-[var(--text-secondary)]">
                  <LocalizedText text={"Tài khoản hiện tại vẫn được lưu trên thiết bị này."} />
                </p>
              ) : null}
            </div>

            {error ? (
              <p className="rounded-lg bg-[var(--status-error-surface)] px-4 py-3 text-sm text-[var(--status-error)]" role="alert">
                <LocalizedText text={error} />
              </p>
            ) : null}
            {notice ? (
              <p className="rounded-lg bg-[var(--status-success-surface)] px-4 py-3 text-sm text-[var(--status-success)]" role="status">
                <LocalizedText text={notice} />
              </p>
            ) : null}

            <button
              className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-[var(--message-outgoing)] px-5 font-medium text-[var(--bubble-sent-text)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
              disabled={isResending || resendCooldown > 0}
              onClick={() => void handleResendConfirmation()}
              type="button"
            >
              {isResending
                ? translateCurrentUiText("Đang gửi…")
                : resendCooldown > 0
                  ? `${translateCurrentUiText("Gửi lại email xác nhận")} (${resendCooldown}s)`
                  : translateCurrentUiText("Gửi lại email xác nhận")}
            </button>
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 text-sm text-[var(--text-secondary)]">
            <button
              className="font-medium text-[var(--foreground)] underline-offset-4 hover:underline"
              onClick={() => {
                setPendingConfirmationEmail(null);
                setResendCooldown(0);
                setError(null);
                setNotice(null);
              }}
              type="button"
            >
              <LocalizedText text={"Dùng email khác"} />
            </button>
            <Link
              className="font-medium text-[var(--accent)] underline-offset-4 hover:underline"
              href={addAccount ? "/login?add-account=1" : "/login"}
            >
              <LocalizedText text={"Quay lại đăng nhập"} />
            </Link>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="chat-canvas-surface flex h-full w-full items-center justify-center overflow-y-auto px-4 py-5">
      <section className={`motion-auth-panel motion-card login-auth-panel w-full max-w-md rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] shadow-[var(--shadow-soft)] ${isSignup ? "p-6 sm:p-7" : "p-7 sm:p-9"}`}>
        <div className="flex flex-col items-center text-center">
          <Link aria-label="Haloo - trang chủ" className="inline-block shrink-0" href="/">
            <BrandMark className={isSignup ? "size-12" : "size-14"} />
          </Link>
          <h1 className={`font-editorial text-[1.75rem] font-semibold leading-tight tracking-tight text-[var(--foreground)] ${isSignup ? "mt-3" : "mt-4"}`}>
            {isSignup ? translateCurrentUiText("Tạo tài khoản") : addAccount ? translateCurrentUiText("Thêm tài khoản") : translateCurrentUiText("Đăng nhập")}
          </h1>
          {addAccount && isLogin ? (
            <p className="mt-1.5 max-w-xs text-sm leading-6 text-[var(--text-secondary)]">
              <LocalizedText text={"Tài khoản hiện tại vẫn được lưu trên thiết bị này."} />
            </p>
          ) : null}
        </div>

        <form className={isSignup ? "mt-4 space-y-3" : "mt-6 space-y-4"} onSubmit={handleSubmit}>
          {isSignup ? (
            <label className="block space-y-1 text-sm font-medium text-[var(--foreground)]">
              <LocalizedText text={"Tên tài khoản"} />
              <input
                autoComplete="nickname"
                className="min-h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3.5 font-normal text-[var(--foreground)] outline-none transition placeholder:text-[var(--text-muted)] focus:border-[var(--focus-ring)] focus:ring-2 focus:ring-[var(--focus-ring)]/20"
                maxLength={40}
                minLength={2}
                onChange={(event) => setDisplayName(event.target.value)}
                required
                type="text"
                value={displayName}
              />
            </label>
          ) : null}
          <label className={`block text-sm font-medium text-[var(--foreground)] ${isSignup ? "space-y-1" : "space-y-2"}`}>
            <LocalizedText text={"Email"} />
            <input
              autoComplete={isSignup ? "email" : "username"}
              className={`w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] font-normal text-[var(--foreground)] outline-none transition placeholder:text-[var(--text-muted)] focus:border-[var(--focus-ring)] focus:ring-2 focus:ring-[var(--focus-ring)]/20 ${isSignup ? "min-h-10 px-3.5" : "min-h-11 px-4"}`}
              onChange={(event) => setEmail(event.target.value)}
              required
              type="email"
              value={email}
            />
          </label>
          <label className={`block text-sm font-medium text-[var(--foreground)] ${isSignup ? "space-y-1" : "space-y-2"}`}>
            <LocalizedText text={"Mật khẩu"} />
            <input
              autoComplete={isSignup || prefillPendingEmail ? "new-password" : "current-password"}
              className={`w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] font-normal text-[var(--foreground)] outline-none transition placeholder:text-[var(--text-muted)] focus:border-[var(--focus-ring)] focus:ring-2 focus:ring-[var(--focus-ring)]/20 ${isSignup ? "min-h-10 px-3.5" : "min-h-11 px-4"}`}
              minLength={6}
              onChange={(event) => setPassword(event.target.value)}
              required
              type="password"
              value={password}
            />
          </label>
          {!isSignup ? (
            <div className="-mt-1 text-right">
              <Link
                className="text-sm font-medium text-[var(--accent)] underline-offset-4 hover:underline"
                href="/forgot-password"
              >
                <LocalizedText text={"Quên mật khẩu?"} />
              </Link>
            </div>
          ) : null}

          {error ? (
            <p className="rounded-lg bg-[var(--status-error-surface)] px-4 py-2.5 text-sm text-[var(--status-error)]" role="alert">
              <LocalizedText text={error} />
            </p>
          ) : null}
          {notice ? (
            <p className="rounded-lg bg-[var(--status-success-surface)] px-4 py-2.5 text-sm text-[var(--status-success)]" role="status">
              <LocalizedText text={notice} />
            </p>
          ) : null}

          <button
            className={`inline-flex w-full items-center justify-center rounded-xl bg-[var(--message-outgoing)] px-5 font-medium text-[var(--bubble-sent-text)] transition hover:brightness-110 disabled:cursor-wait disabled:opacity-60 ${isSignup ? "mt-1 min-h-10" : "min-h-11"}`}
            disabled={isBusy}
            type="submit"
          >
            {isSubmitting ? translateCurrentUiText("Đang xử lý…") : isSignup ? translateCurrentUiText("Tạo tài khoản") : translateCurrentUiText("Đăng nhập")}
          </button>
        </form>

        <div className={`flex items-center gap-3 ${isSignup ? "my-3.5" : "my-5"}`} role="separator">
          <span className="h-px flex-1 bg-[var(--border-subtle)]" />
          <span className="text-xs font-medium text-[var(--text-muted)]">
            <LocalizedText text={"Hoặc"} />
          </span>
          <span className="h-px flex-1 bg-[var(--border-subtle)]" />
        </div>

        <button
          className={`inline-flex w-full items-center justify-center gap-2.5 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-input)] px-5 text-sm font-medium text-[var(--foreground)] transition hover:bg-[var(--surface-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:cursor-wait disabled:opacity-60 ${isSignup ? "min-h-10" : "min-h-11"}`}
          disabled={isBusy}
          onClick={() => void handleGoogleLogin()}
          type="button"
        >
          <svg aria-hidden="true" className="size-4.5 shrink-0" viewBox="0 0 24 24">
            <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
            <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
            <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
            <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
          </svg>
          <span>
            {isGoogleSubmitting
              ? translateCurrentUiText("Đang chuyển hướng…")
              : translateCurrentUiText(isSignup ? "Tiếp tục với Google" : "Đăng nhập bằng Google")}
          </span>
        </button>

        <p className={`text-center text-sm text-[var(--text-secondary)] ${isSignup ? "mt-4" : "mt-6"}`}>
          {isSignup ? translateCurrentUiText("Đã có tài khoản? ") : translateCurrentUiText("Chưa có tài khoản? ")}
          <Link
            className="font-medium text-[var(--accent)] underline-offset-4 hover:underline"
            href={isSignup ? (addAccount ? "/login?add-account=1" : "/login") : (addAccount ? "/signup?add-account=1" : "/signup")}
          >
            {isSignup ? translateCurrentUiText("Đăng nhập") : translateCurrentUiText("Đăng ký")}
          </Link>
        </p>
      </section>
    </main>
  );
}
