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
    message.includes("email rate limit") ||
    message.includes("rate limit exceeded")
  ) {
    return "Supabase đang giới hạn số email xác nhận. Chờ rồi thử lại, hoặc cấu hình SMTP riêng trong Authentication → Emails.";
  }

  if (message.includes("error sending confirmation email")) {
    return "Supabase Auth chưa gửi được email xác nhận. Kiểm tra Email Logs và SMTP trong Authentication → Emails trước khi thử lại.";
  }

  if (code === "email_not_confirmed") {
    return "Email chưa được xác nhận. Mở email xác nhận Haloo rồi đăng nhập lại.";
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
            emailRedirectTo: (() => {
              const callbackUrl = new URL("/auth/callback", window.location.origin);
              callbackUrl.searchParams.set("next", "/login?confirmed=1");
              return callbackUrl.toString();
            })(),
          },
        });

        if (signUpError) throw signUpError;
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

  return (
    <main className={`chat-canvas-surface flex items-center justify-center ${isLogin ? "min-h-dvh w-full px-4 py-6" : "flex-1 px-6 py-16"}`}>
      <section className={`motion-auth-panel motion-card w-full max-w-md rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-8 shadow-[var(--shadow-soft)] sm:p-10 ${isLogin ? "login-auth-panel" : ""}`}>
        <div className="flex items-center gap-3.5">
          <Link aria-label="Haloo - trang chủ" className="inline-block shrink-0" href="/">
            <BrandMark className="size-14" />
          </Link>
          <span className="text-xs font-medium tracking-wide text-[var(--text-muted)]">
            <LocalizedText text={"Hộp thư tĩnh lặng. Trò chuyện rõ ràng."} />
          </span>
        </div>
        <h1 className="font-editorial mt-5 text-[1.75rem] font-semibold tracking-tight text-[var(--foreground)]">
          {isSignup ? translateCurrentUiText("Tạo tài khoản") : addAccount ? translateCurrentUiText("Thêm tài khoản") : translateCurrentUiText("Đăng nhập")}
        </h1>
        <p className="mt-1.5 text-sm leading-6 text-[var(--text-secondary)]">
          {isSignup
            ? translateCurrentUiText("Dùng email và mật khẩu để đăng ký.")
            : addAccount
              ? translateCurrentUiText("Đăng nhập hoặc tạo tài khoản khác. Tài khoản hiện tại vẫn được lưu trên thiết bị này.")
              : translateCurrentUiText("Nhập thông tin tài khoản của bạn.")}
        </p>

        <form className="mt-8 space-y-5" onSubmit={handleSubmit}>
          {isSignup ? (
            <label className="block space-y-2 text-sm font-medium text-[var(--foreground)]">
              <LocalizedText text={"Tên tài khoản"} /><input
                autoComplete="nickname"
                className="min-h-11 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] px-4 font-normal text-[var(--foreground)] outline-none transition placeholder:text-[var(--text-muted)] focus:border-[var(--focus-ring)] focus:ring-2 focus:ring-[var(--focus-ring)]/20"
                maxLength={40}
                minLength={2}
                onChange={(event) => setDisplayName(event.target.value)}
                required
                type="text"
                value={displayName}
              />
              
            </label>
          ) : null}
          <label className="block space-y-2 text-sm font-medium text-[var(--foreground)]">
            Email
            <input
              autoComplete={isSignup ? "email" : "username"}
              className="min-h-11 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] px-4 font-normal text-[var(--foreground)] outline-none transition placeholder:text-[var(--text-muted)] focus:border-[var(--focus-ring)] focus:ring-2 focus:ring-[var(--focus-ring)]/20"
              onChange={(event) => setEmail(event.target.value)}
              required
              type="email"
              value={email}
            />
          </label>
          <label className="block space-y-2 text-sm font-medium text-[var(--foreground)]">
            Mật khẩu
            <input
              autoComplete={isSignup || prefillPendingEmail ? "new-password" : "current-password"}
              className="min-h-11 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] px-4 font-normal text-[var(--foreground)] outline-none transition placeholder:text-[var(--text-muted)] focus:border-[var(--focus-ring)] focus:ring-2 focus:ring-[var(--focus-ring)]/20"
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
                className="text-sm font-medium text-[var(--accent)] underline-offset-4 hover:underline"
                href="/forgot-password"
              >
                <LocalizedText text={"Quên mật khẩu?"} /></Link>
            </div>
          ) : null}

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
            className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-[var(--message-outgoing)] px-5 font-medium text-[var(--bubble-sent-text)] transition hover:brightness-110 disabled:cursor-wait disabled:opacity-60"
            disabled={isSubmitting}
            type="submit"
          >
            {isSubmitting ? translateCurrentUiText("Đang xử lý…") : isSignup ? translateCurrentUiText("Tạo tài khoản") : translateCurrentUiText("Đăng nhập")}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-[var(--text-secondary)]">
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
