import { NextResponse, type NextRequest } from "next/server";
import { ROLE_COOKIE, SESSION_COOKIE } from "./app/lib/session";

/**
 * Routes that render the public experience. `/` is special: authenticated
 * visitors skip the landing page and go straight to the dashboard.
 */
const AUTH_ENTRY_PATHS = new Set(["/", "/login", "/register"]);

/**
 * Routes that require a session. The proxy is the first line of defence; every
 * API behind these pages still validates the signed access token server-side.
 */
const PROTECTED_PREFIXES = [
  "/select-role",
  "/dashboard",
  "/analytics",
  "/attendance",
  "/children",
  "/classes",
  "/class-problems",
  "/follow-ups",
  "/friday-prep",
  "/news",
  "/notifications",
  "/profile",
  "/promotion",
  "/servants",
  "/join-service",
  "/app",
  "/assistant",
  "/activities",
];

/**
 * Signed-in pages that may be opened before a role is chosen: the role screen
 * itself, and the screens an account with no active role needs in order to
 * request one.
 */
const ROLE_EXEMPT_PREFIXES = ["/select-role", "/join-service", "/profile"];

function isRoleExemptPath(pathname: string): boolean {
  return ROLE_EXEMPT_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const hasSession = Boolean(request.cookies.get(SESSION_COOKIE)?.value);

  // Dedicated Super Admin route protection (independent of tenant sessions)
  if (pathname === "/super-admin/dashboard" || pathname.startsWith("/super-admin/dashboard/")) {
    const hasSuperAdmin = Boolean(
      request.cookies.get("super_admin_session")?.value ||
      request.cookies.get("super_admin_access_token")?.value,
    );
    if (!hasSuperAdmin) {
      return NextResponse.redirect(new URL("/super-admin/access", request.url));
    }
  }

  // Exact /app-shell is a static zero-PII shell served offline by the SW.
  if (pathname === "/app-shell" || pathname === "/offline") {
    return NextResponse.next();
  }

  // Sign-in order is fixed: Login -> Role -> Service (when needed) -> Dashboard.
  const hasRole = Boolean(request.cookies.get(ROLE_COOKIE)?.value);

  if (hasSession && AUTH_ENTRY_PATHS.has(pathname)) {
    return NextResponse.redirect(
      new URL(hasRole ? "/dashboard" : "/select-role", request.url),
    );
  }

  if (hasSession && !hasRole && isProtectedPath(pathname) && !isRoleExemptPath(pathname)) {
    const roleUrl = new URL("/select-role", request.url);
    roleUrl.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(roleUrl);
  }

  if (!hasSession && isProtectedPath(pathname)) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!api|_next/static|_next/image|favicon.ico|.*\\..*).*)",
  ],
};
