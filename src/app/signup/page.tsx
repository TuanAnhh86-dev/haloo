import { Suspense } from "react";
import { AuthForm } from "@/components/auth/auth-form";

type SignupPageProps = {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
};

export default function SignupPage({ searchParams }: SignupPageProps) {
  return (
    <Suspense fallback={<main aria-busy="true" className="flex min-h-dvh items-center justify-center bg-[var(--background)] text-sm text-[var(--text-secondary)]">Đang tải…</main>}>
      <SignupForm searchParams={searchParams} />
    </Suspense>
  );
}

async function SignupForm({ searchParams }: SignupPageProps) {
  const { "add-account": addAccount } = await searchParams;
  return <AuthForm mode="signup" addAccount={addAccount === "1"} />;
}
