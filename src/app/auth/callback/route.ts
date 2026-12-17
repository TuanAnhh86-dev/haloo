import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

const authTokenCookiePattern = /^sb-.+-auth-token(?:\.\d+)?$/;

function redirectWithoutCaching(destination: URL) {
  const response = NextResponse.redirect(destination);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

function clearAuthCookies(response: NextResponse, cookieNames: Iterable<string>) {
  const names = new Set(cookieNames);
  for (const cookie of response.cookies.getAll()) names.add(cookie.name);

  for (const name of names) {
    if (!authTokenCookiePattern.test(name)) continue;
    response.cookies.set(name, "", { maxAge: 0, path: "/" });
  }
}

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

  const hasOAuthErrorParam =
    requestUrl.searchParams.has("error") || requestUrl.searchParams.has("error_description");
  const failureDestination =
    destination.pathname === "/reset-password"
      ? new URL("/forgot-password?error=confirmation", requestUrl.origin)
      : hasOAuthErrorParam
        ? new URL("/login?error=oauth", requestUrl.origin)
        : new URL("/login?error=confirmation", requestUrl.origin);
  const isSignupConfirmation =
    requestUrl.searchParams.get("type") === "signup" ||
    (destination.pathname === "/login" &&
      destination.searchParams.get("confirmed") === "1") ||
    (typeof requestedNext === "string" && requestedNext.includes("confirmed=1"));

  if (isSignupConfirmation) {
    destination = new URL("/login?confirmed=1", requestUrl.origin);
  }

  if (!code) return redirectWithoutCaching(failureDestination);

  const response = redirectWithoutCaching(destination);
  const supabase = await createClient(response);
  if (!supabase) return redirectWithoutCaching(failureDestination);

  try {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) return redirectWithoutCaching(failureDestination);
  } catch {
    return redirectWithoutCaching(failureDestination);
  }

  if (isSignupConfirmation) {
    const existingAuthCookieNames = request.cookies
      .getAll()
      .map((cookie) => cookie.name)
      .filter((name) => authTokenCookiePattern.test(name));

    try {
      await supabase.auth.signOut({ scope: "local" });
    } catch {
      // The confirmation flow must still return to login if remote sign-out fails.
    }

    clearAuthCookies(response, existingAuthCookieNames);
  }

  return response;
}
