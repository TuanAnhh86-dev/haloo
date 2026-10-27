import { Suspense } from "react";
import { PasswordResetRequestForm } from "@/app/password-recovery-forms";

type ForgotPasswordPageProps = {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
};

export default function ForgotPasswordPage({ searchParams }: ForgotPasswordPageProps) {
  return (
    <Suspense
      fallback={
        <main
          aria-busy="true"
          className="flex min-h-dvh items-center justify-center bg-black text-sm text-[#aaa6b5]"
        >
          Đang tải…
        </main>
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
          : null
      }
    />
  );
}
