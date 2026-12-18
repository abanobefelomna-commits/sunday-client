import { after, NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  clearAccessCookieOptions,
  revokeRefreshToken,
} from "@/src/server/auth";
import { runWithTenant } from "@/src/server/tenant/context";
import { resolveTenantRequest } from "@/src/server/tenant/resolve";
import { safeNextPath } from "../lib/safe-next";
import { SESSION_COOKIE, SESSION_COOKIE_PATH } from "../lib/session";

function appendLegacyCookieExpiry(
  response: NextResponse,
  name: string,
  sameSite: "Strict" | "Lax",
  secure: boolean,
) {
  response.headers.append(
    "Set-Cookie",
    `${name}=; Path=/api/auth; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; HttpOnly; SameSite=${sameSite}${secure ? "; Secure" : ""}`,
  );
}

/**
 * Server-side logout. Clearing the httpOnly cookies here guarantees the proxy
 * stops treating the browser as authenticated even if client code is stale.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const next = safeNextPath(url.searchParams.get("next"), null);

  const cookieStore = await cookies();
  const refreshToken = cookieStore.get(REFRESH_COOKIE)?.value;
  if (refreshToken) {
    // Next's after() keeps this work alive after the redirect response has
    // been sent. Capture only this request's token and resolve its tenant in
    // the callback so a slow platform or tenant database cannot delay logout.
    after(async () => {
      try {
        const tenant = await resolveTenantRequest(request);
        if (tenant.ok) {
          await runWithTenant(tenant.tenant, () => revokeRefreshToken(refreshToken));
        }
      } catch {
        // Cookies are already cleared; revocation remains best effort.
      }
    });
  }

  const destination = next ? `/login?next=${encodeURIComponent(next)}` : "/";
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
  const proto = request.headers.get("x-forwarded-proto") || url.protocol.replace(":", "") || "http";
  const base = host ? `${proto}://${host}` : request.url;
  const response = NextResponse.redirect(new URL(destination, base));
  response.headers.set("Cache-Control", "no-store, max-age=0");
  const secure = process.env.NODE_ENV === "production";

  response.cookies.set("refresh_token", "", {
    httpOnly: true,
    secure,
    sameSite: "strict",
    path: "/",
    expires: new Date(0),
  });
  response.cookies.set(ACCESS_COOKIE, "", clearAccessCookieOptions());
  response.cookies.set("tenant_slug", "", {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    expires: new Date(0),
  });
  response.cookies.set(SESSION_COOKIE, "", {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: SESSION_COOKIE_PATH,
    expires: new Date(0),
  });
  // ResponseCookies keys by name (not name + path), so append legacy path
  // expirations after setting the active root-path cookie values above.
  appendLegacyCookieExpiry(response, REFRESH_COOKIE, "Strict", secure);
  appendLegacyCookieExpiry(response, ACCESS_COOKIE, "Strict", secure);
  appendLegacyCookieExpiry(response, SESSION_COOKIE, "Lax", secure);

  return response;
}
