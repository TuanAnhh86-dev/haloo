import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabaseConfig } from "./lib/supabase/config";

export async function proxy(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });
  const { url, publishableKey } = getSupabaseConfig();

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

  const { data: claimData } = await supabase.auth.getClaims();
  const pathname = request.nextUrl.pathname;
  let isAuthenticated = Boolean(claimData?.claims?.sub);

  if (pathname === "/" || pathname === "/login" || pathname === "/signup") {
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();
    isAuthenticated = Boolean(user && !error);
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

  if ((pathname === "/login" || pathname === "/signup") && isAuthenticated) {
    return redirectWithAuthCookies(new URL("/", request.url));
  }

  return supabaseResponse;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
