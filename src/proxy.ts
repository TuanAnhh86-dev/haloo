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
    const { data: claimData } = await supabase.auth.getClaims();
    isAuthenticated = Boolean(claimData?.claims?.sub);
  } catch {
    return supabaseResponse;
  }

  if (pathname === "/" || pathname === "/login" || pathname === "/signup") {
    try {
      const {
        data: { user },
        error,
      } = await supabase.auth.getUser();
      isAuthenticated = Boolean(user && !error);
    } catch {
      isAuthenticated = false;
    }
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

  if (pathname === "/" && !isAuthenticated) {
    return redirectWithAuthCookies(new URL("/login", request.url));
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
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
