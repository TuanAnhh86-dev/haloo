"use server";

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";

export async function signOut() {
  const cookieStore = await cookies();
  const supabase = await createClient();

  try {
    await supabase?.auth.signOut({ scope: "local" });
  } catch {
    // Always clear this browser's session cookies, even if Supabase is unavailable.
  }

  for (const cookie of cookieStore.getAll()) {
    if (/^sb-.+-auth-token(?:\.\d+)?$/.test(cookie.name)) {
      cookieStore.delete(cookie.name);
    }
  }

  redirect("/login");
}

export async function updateAccountName(formData: FormData) {
  const displayName = String(formData.get("display_name") ?? "")
    .trim()
    .replace(/\s+/g, " ");

  if (displayName.length < 2 || displayName.length > 40) {
    redirect("/account?error=invalid-name");
  }

  const supabase = await createClient();
  if (!supabase) redirect("/login?error=supabase-config");

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) redirect("/login");

  const { data: updatedProfile, error: profileError } = await supabase
    .from("profiles")
    .update({ display_name: displayName })
    .eq("id", user.id)
    .select("id")
    .maybeSingle();

  if (profileError || !updatedProfile) redirect("/account?error=save-name");

  // Keep Auth metadata as a fallback; profiles is the directory's source of truth.
  await supabase.auth.updateUser({ data: { display_name: displayName } });
  redirect("/account?updated=1");
}
