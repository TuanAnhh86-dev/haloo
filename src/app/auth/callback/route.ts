import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get("code");
  const requestedNext = requestUrl.searchParams.get("next");
  let destination = new URL("/account", requestUrl.origin);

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

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);

    if (!error) {
      const response = NextResponse.redirect(destination);
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    }
  }

  const response = NextResponse.redirect(failureDestination);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
