/**
 * Display-only service context for the client.
 *
 * Preparatory and secondary services serve youth, so the pages that list
 * "children" in Sunday school are labelled "youth" there. This only chooses
 * wording and an icon; it never grants or hides data (the server decides that
 * from the account's memberships on every request).
 */

export const YOUTH_SERVICE_KEYS = ["preparatory", "secondary"] as const;

export function isYouthServiceKey(key: string | null | undefined): boolean {
  return !!key && (YOUTH_SERVICE_KEYS as readonly string[]).includes(key);
}

/**
 * The service the account is currently viewing: the switcher cookie when set,
 * otherwise the service the server resolved for this account at sign-in.
 */
export function readCurrentServiceKey(
  user: { selectedServiceKey?: string | null } | null | undefined,
): string | null {
  if (typeof document !== "undefined") {
    try {
      const match = document.cookie.match(/(?:^|;\s*)ss_service=([^;]+)/);
      const fromCookie = match ? decodeURIComponent(match[1]).trim().toLowerCase() : "";
      if (fromCookie) return fromCookie;
    } catch {
      // Cookies may be blocked; fall back to the stored user.
    }
  }
  return user?.selectedServiceKey ?? null;
}
