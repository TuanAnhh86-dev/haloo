"use client";

import { createBrowserClient } from "@supabase/ssr";
import { getSupabaseConfig } from "./config";

export function createClient() {
  const config = getSupabaseConfig();
  if (!config) return null;

  const { url, publishableKey } = config;
  return createBrowserClient(url, publishableKey);
}

export type SupabaseBrowserClient = NonNullable<ReturnType<typeof createClient>>;
