import { Suspense } from "react";
import { AuthForm } from "@/components/auth/auth-form";
import { LocalizedText } from "@/components/common/localized-text";

type LoginPageProps = {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
};

export default function LoginPage({ searchParams }: LoginPageProps) {
  return (
    <Suspense
      fallback={
        <main
          aria-busy="true"
          className="flex h-full items-center justify-center bg-[var(--background)] text-sm text-[var(--text-secondary)]"
        >
          <LocalizedText text={"Đang tải…"} /></main>
      }
    >
      <LoginForm searchParams={searchParams} />
    </Suspense>
  );
}

async function LoginForm({
  searchParams,
}: LoginPageProps) {
  const { error, confirmed, registered, session, "add-account": addAccount } = await searchParams;

  return (
    <AuthForm
      initialError={
        error === "confirmation"
          ? "Liên kết xác nhận không hợp lệ hoặc đã hết hạn. Hãy đăng nhập lại hoặc đăng ký lại."
          : error === "oauth"
            ? "Đăng nhập Google chưa hoàn tất hoặc đã bị hủy. Hãy thử lại."
            : error === "supabase-config"
              ? "Supabase chưa được cấu hình. Hãy đặt NEXT_PUBLIC_SUPABASE_URL và NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY rồi tải lại trang."
              : null
      }
      initialNotice={
        confirmed === "1"
          ? "Email đã xác nhận thành công. Đăng nhập để vào đoạn chat."
          : registered === "1"
            ? "Tài khoản đã tạo. Đăng nhập để bắt đầu trò chuyện."
            : session === "revoked"
              ? "Mật khẩu tài khoản vừa được đổi. Hãy đăng nhập lại trên thiết bị này."
              : null
      }
      mode="login"
      prefillPendingEmail={confirmed === "1" || registered === "1"}
      addAccount={addAccount === "1"}
    />
  );
}
