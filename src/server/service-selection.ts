/**
 * Request-scoped service selection.
 *
 * A signed-in account that belongs to more than one service can switch the
 * service it is currently viewing. The choice is persisted in a cookie and is
 * also accepted as a query parameter or an `x-service-key` header so a single
 * request can address one service without changing the persisted choice.
 *
 * This module is deliberately dependency-free: the tenant middleware stores
 * the parsed key in the tenant context, and the access layer resolves it
 * against the services the account may actually use.
 */

export const SERVICE_SELECTION_COOKIE = 'ss_service';

export type SelectionServiceKey = 'sunday_school' | 'preparatory' | 'secondary';

function normalize(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const key = value.trim().toLowerCase();
  return key || null;
}

/** Read the `ss_service` cookie from a raw Cookie header. */
export function serviceKeyFromCookieHeader(cookieHeader: string | null): string | null {
  if (!cookieHeader) return null;
  for (const pair of cookieHeader.split(';')) {
    const separator = pair.indexOf('=');
    if (separator < 0 || pair.slice(0, separator).trim() !== SERVICE_SELECTION_COOKIE) continue;
    return normalize(pair.slice(separator + 1).replace(/^"|"$/g, ''));
  }
  return null;
}

/**
 * A service explicitly requested for this request. Query string wins over the
 * header so a link can override a previously persisted choice.
 */
export function explicitServiceKeyFromRequest(req: Request): string | null {
  try {
    const fromQuery = normalize(new URL(req.url).searchParams.get('service'));
    if (fromQuery) return fromQuery;
  } catch {
    // A malformed URL simply has no query string.
  }
  return normalize(req.headers.get('x-service-key'));
}

/** The explicit request choice, falling back to the persisted cookie. */
export function serviceKeyFromRequest(req: Request): string | null {
  return (
    explicitServiceKeyFromRequest(req) ??
    serviceKeyFromCookieHeader(req.headers.get('cookie'))
  );
}
