import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabaseConfig } from "./lib/supabase/config";

export async function proxy(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });
  const config = getSupabaseConfig();
  if (!config) return supabaseResponse;

  const { url, publishableKey } = config;

  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });

        supabaseResponse = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => {
          supabaseResponse.cookies.set(name, value, options);
        });
        Object.entries(headers).forEach(([name, value]) => {
          supabaseResponse.headers.set(name, value);
        });
      },
    },
  });

  const pathname = request.nextUrl.pathname;
  let isAuthenticated = false;

  try {
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();
    isAuthenticated = Boolean(user && !error);
  } catch {
    isAuthenticated = false;
  }

  function redirectWithAuthCookies(destination: URL) {
    const response = NextResponse.redirect(destination);

    for (const cookie of supabaseResponse.cookies.getAll()) {
      response.cookies.set(cookie);
    }

    for (const headerName of ["cache-control", "expires", "pragma"]) {
      const value = supabaseResponse.headers.get(headerName);
      if (value) response.headers.set(headerName, value);
    }

    return response;
  }

  if (
    pathname === "/" &&
    (request.nextUrl.searchParams.has("code") ||
      request.nextUrl.searchParams.has("error") ||
      request.nextUrl.searchParams.has("error_description"))
  ) {
    const callbackUrl = new URL("/auth/callback", request.url);
    callbackUrl.search = request.nextUrl.search;
    return redirectWithAuthCookies(callbackUrl);
  }

  if ((pathname === "/" || pathname.startsWith("/call")) && !isAuthenticated) {
    const loginUrl = new URL("/login", request.url);
    if (pathname.startsWith("/call")) {
      loginUrl.searchParams.set("next", pathname + request.nextUrl.search);
    }
    return redirectWithAuthCookies(loginUrl);
  }

  const isAddingAccount =
    (pathname === "/login" || pathname === "/signup") &&
    request.nextUrl.searchParams.get("add-account") === "1";
  if ((pathname === "/login" || pathname === "/signup") && isAuthenticated && !isAddingAccount) {
    return redirectWithAuthCookies(new URL("/", request.url));
  }

  return supabaseResponse;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|sw\\.js|manifest\\.json|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
