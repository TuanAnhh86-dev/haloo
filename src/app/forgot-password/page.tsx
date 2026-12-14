import { Suspense } from "react";
import { PasswordResetRequestForm } from "@/app/password-recovery-forms";
import { LocalizedText } from "@/components/common/localized-text";

type ForgotPasswordPageProps = {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
};

export default function ForgotPasswordPage({ searchParams }: ForgotPasswordPageProps) {
  return (
    <Suspense
      fallback={
        <main
          aria-busy="true"
          className="flex min-h-dvh items-center justify-center bg-[var(--background)] text-sm text-[var(--text-secondary)]"
        >
          <LocalizedText text={"Đang tải…"} /></main>
      }
    >
      <ResetRequestForm searchParams={searchParams} />
    </Suspense>
  );
}

async function ResetRequestForm({
  searchParams,
}: ForgotPasswordPageProps) {
  const { error } = await searchParams;

  return (
    <PasswordResetRequestForm
      initialError={
        error === "confirmation"
          ? "Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn. Hãy yêu cầu liên kết mới."
          : error === "supabase-config"
            ? "Supabase chưa được cấu hình. Hãy đặt NEXT_PUBLIC_SUPABASE_URL và NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY rồi tải lại trang."
          : null
      }
    />
  );
}
