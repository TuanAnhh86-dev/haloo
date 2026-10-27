import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get("code");
  const requestedNext = requestUrl.searchParams.get("next");
  let destination = new URL("/", requestUrl.origin);

  if (requestedNext) {
    try {
      const candidate = new URL(requestedNext, requestUrl.origin);
      if (candidate.origin === requestUrl.origin) destination = candidate;
    } catch {
      // Keep the default destination when the return URL is malformed.
    }
  }

  const failureDestination =
    destination.pathname === "/reset-password"
      ? new URL("/forgot-password?error=confirmation", requestUrl.origin)
      : new URL("/login?error=confirmation", requestUrl.origin);
  const isSignupConfirmation =
    destination.pathname === "/" ||
    (destination.pathname === "/login" &&
      destination.searchParams.get("confirmed") === "1");

  if (isSignupConfirmation) {
    destination = new URL("/login?confirmed=1", requestUrl.origin);
  }

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);

    if (!error) {
      const authCookieNames = new Set<string>();

      if (isSignupConfirmation) {
        const cookieStore = await cookies();
        for (const cookie of cookieStore.getAll()) {
          if (/^sb-.+-auth-token(?:\.\d+)?$/.test(cookie.name)) {
            authCookieNames.add(cookie.name);
          }
        }

        try {
          await supabase.auth.signOut({ scope: "local" });
        } catch {
          // The confirmation flow must still return to login if remote sign-out fails.
        }

        for (const cookie of cookieStore.getAll()) {
          if (/^sb-.+-auth-token(?:\.\d+)?$/.test(cookie.name)) {
            cookieStore.delete(cookie.name);
            authCookieNames.add(cookie.name);
          }
        }
      }

      const response = NextResponse.redirect(destination);
      for (const name of authCookieNames) {
        response.cookies.set(name, "", { maxAge: 0, path: "/" });
      }
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    }
  }

  const response = NextResponse.redirect(failureDestination);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
