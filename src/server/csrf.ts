import { requireSameOrigin } from './security';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Central CSRF exemption list. Only bearer-authenticated cron triggers,
 * provisioning, and webhook endpoints may skip the same-origin check.
 */
export function isCsrfExemptPath(pathname: string): boolean {
  if (pathname.startsWith('/api/cron/')) return true;
  if (pathname === '/api/super-admin/provision') return true;
  if (pathname.includes('/webhook')) return true;
  return false;
}

function pathnameFromRequest(req: Request): string {
  try {
    return new URL(req.url).pathname;
  } catch {
    return '';
  }
}

/**
 * Central CSRF guard for state-changing API requests: when a browser sends an
 * Origin header it must match the request host. Called from `withTenant` and
 * safe to call from public routes that do not use tenant resolution.
 */
export function enforceSameOriginForMutation(req: Request): Response | null {
  if (!MUTATING_METHODS.has(req.method.toUpperCase())) return null;
  const pathname = pathnameFromRequest(req);
  if (isCsrfExemptPath(pathname)) return null;
  return requireSameOrigin(req);
}
