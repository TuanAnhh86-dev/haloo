"use client";

import { useEffect } from "react";
import { rememberAuthSession } from "@/lib/auth/account-vault";
import { createClient } from "@/lib/supabase/client";

export function AuthSessionVault() {
  useEffect(() => {
    const client = createClient();
    if (!client) return;

    const { data: authListener } = client.auth.onAuthStateChange((_event, session) => {
      if (session) {
        void rememberAuthSession(session);
      }
    });

    return () => authListener.subscription.unsubscribe();
  }, []);

  return null;
}
