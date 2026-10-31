"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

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

export async function updatePersonalDetails(formData: FormData) {
  const bio = String(formData.get("bio") ?? "").trim().slice(0, 280);
  const gender = String(formData.get("gender") ?? "");
  const birthDate = String(formData.get("birth_date") ?? "");
  const phoneNumber = String(formData.get("phone_number") ?? "").trim();
  const validGenders = new Set(["", "Nam", "Nữ", "Khác", "Không muốn tiết lộ"]);
  const validDate = !birthDate || /^\d{4}-\d{2}-\d{2}$/.test(birthDate);
  const validPhone = !phoneNumber || /^[+0-9() -]{7,24}$/.test(phoneNumber);

  if (!validGenders.has(gender) || !validDate || !validPhone) {
    redirect("/account?error=invalid-details");
  }

  const supabase = await createClient();
  if (!supabase) redirect("/login?error=supabase-config");

  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) redirect("/login");

  const { error } = await supabase.from("user_private_profiles").upsert(
    {
      user_id: user.id,
      bio,
      gender,
      birth_date: birthDate || null,
      phone_number: phoneNumber,
    },
    { onConflict: "user_id" },
  );
  if (error) redirect("/account?error=save-details");

  redirect("/account?updated=details");
}
