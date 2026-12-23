import { platformQuery, platformQueryOne } from '../platform/db';
import { decryptSecret } from '../platform/crypto';
import {
  getPlatformRootDomain,
  isProduction,
} from '../platform/config';
import { safeDecodeURIComponent } from '../security';
import { isMissingRelationError } from '../access';
import type { TenantContext } from './context';

interface ChurchConnectionRow {
  id: string;
  slug: string;
  name: string;
  status: TenantContext['status'];
  verificationStatus: string;
  isLifetimeFree: boolean;
  primaryDomain: string | null;
  customDomain: string | null;
  settings: Record<string, unknown> | null;
  encryptedUrl: string;
  databaseName: string | null;
  databaseHost: string | null;
}

export type TenantResolution =
  | { ok: true; tenant: TenantContext }
  | { ok: false; status: number; code: string; message: string };

export const TENANT_CACHE_TTL_MS = 3 * 60_000;
const cache = new Map<string, { tenant: TenantContext; expiresAt: number }>();
const inflightLookups = new Map<string, Promise<TenantContext | null>>();

export function invalidateTenantCache(churchId?: string): void {
  if (!churchId) {
    cache.clear();
    inflightLookups.clear();
    return;
  }
  for (const [key, value] of cache.entries()) {
    if (key.includes(churchId) || value.tenant.churchId === churchId) cache.delete(key);
  }
  inflightLookups.clear();
}

function normalizeHost(raw: string | null): string | null {
  if (!raw) return null;
  let host = raw.split(',')[0]?.trim().toLowerCase() || '';
  host = host.replace(/:\d+$/, '').replace(/\.$/, '');
  if (!host || host.includes('/') || host.includes(' ') || host.length > 253) return null;
  return host;
}

function readCookie(request: Request, name: string): string | null {
  const cookie = request.headers.get('cookie');
  if (!cookie) return null;
  for (const part of cookie.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return safeDecodeURIComponent(rest.join('='));
  }
  return null;
}

function timezoneFromSettings(settings: Record<string, unknown> | null): string {
  const value = settings?.timezone;
  return typeof value === 'string' && value.length <= 60 ? value : 'Africa/Cairo';
}

function toTenant(row: ChurchConnectionRow): TenantContext {
  return {
    churchId: row.id,
    slug: row.slug,
    name: row.name,
    status: row.status,
    verificationStatus: row.verificationStatus,
    isLifetimeFree: row.isLifetimeFree,
    connectionString: decryptSecret(row.encryptedUrl),
    databaseName: row.databaseName,
    databaseHost: row.databaseHost,
    timezone: timezoneFromSettings(row.settings),
  };
}

const SELECT_COLUMNS = `
  c."id", c."slug", c."name", c."status", c."verificationStatus",
  c."isLifetimeFree", c."primaryDomain", c."customDomain", c."settings",
  tc."encryptedUrl", tc."databaseName", tc."databaseHost"
`;

async function verifyTenantIdentity(tenant: TenantContext): Promise<void> {
  let identity: { churchId: string } | null;
  try {
    const { queryOne } = await import('../db');
    identity = await queryOne<{ churchId: string }>(
      'SELECT "churchId" FROM "tenant_identity" LIMIT 1',
    );
  } catch (error) {
    // Only a missing `tenant_identity` table (a legacy tenant that has not run
    // the identity migration yet) is tolerated. Any other failure (network,
    // permission, timeout) proves nothing about which church this database
    // belongs to, so it must fail closed instead of letting an unverified
    // connection be cached and served.
    if (isMissingRelationError(error)) return;
    throw error;
  }
  if (identity && identity.churchId !== tenant.churchId) {
    throw new Error('TENANT_IDENTITY_MISMATCH');
  }
}

async function loadBySlug(slug: string): Promise<TenantContext | null> {
  const key = `slug:${slug}`;
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.tenant;

  const existing = inflightLookups.get(key);
  if (existing) return existing;

  const lookup = (async () => {
    const row = await platformQueryOne<ChurchConnectionRow>(
      `SELECT ${SELECT_COLUMNS}
       FROM "churches" c
       JOIN "tenant_connections" tc ON tc."churchId" = c."id"
       WHERE c."slug" = $1 AND c."status" <> 'archived'
       LIMIT 1`,
      [slug],
    );
    if (!row) return null;

    const tenant = toTenant(row);
    // Run the identity check inside the tenant's own async context.
    const { runWithTenant } = await import('./context');
    await runWithTenant(tenant, () => verifyTenantIdentity(tenant));
    cache.set(key, { tenant, expiresAt: Date.now() + TENANT_CACHE_TTL_MS });
    return tenant;
  })();

  inflightLookups.set(key, lookup);
  try {
    return await lookup;
  } finally {
    if (inflightLookups.get(key) === lookup) inflightLookups.delete(key);
  }
}

async function loadByHost(host: string): Promise<TenantContext | null> {
  const key = `host:${host}`;
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.tenant;

  const existing = inflightLookups.get(key);
  if (existing) return existing;

  const lookup = (async () => {
    const row = await platformQueryOne<ChurchConnectionRow>(
      `SELECT ${SELECT_COLUMNS}
       FROM "churches" c
       JOIN "tenant_connections" tc ON tc."churchId" = c."id"
       WHERE (lower(c."primaryDomain") = $1 OR lower(c."customDomain") = $1)
         AND c."status" <> 'archived'
       LIMIT 1`,
      [host],
    );
    if (!row) return null;
    const tenant = toTenant(row);
    const { runWithTenant } = await import('./context');
    await runWithTenant(tenant, () => verifyTenantIdentity(tenant));
    cache.set(key, { tenant, expiresAt: Date.now() + TENANT_CACHE_TTL_MS });
    return tenant;
  })();

  inflightLookups.set(key, lookup);
  try {
    return await lookup;
  } finally {
    if (inflightLookups.get(key) === lookup) inflightLookups.delete(key);
  }
}

function hostToTenantSlug(host: string): string | null {
  const root = getPlatformRootDomain();
  if (!root) return null;
  if (host === root || host === `www.${root}`) return null;
  if (!host.endsWith(`.${root}`)) return null;
  const prefix = host.slice(0, -(root.length + 1));
  if (!prefix || prefix.includes('.')) return null;
  return prefix;
}

/**
 * Resolve a tenant exclusively from trusted connection metadata (Host header /
 * cookie hint / explicit login selector), never from a client-supplied body
 * `church_id`. The resolved connection is verified against the tenant's own
 * identity table and cached briefly.
 */
/**
 * Every active church with a usable tenant connection, for platform-level
 * scheduled work (weekly reminders, maintenance). Archived, pending and failed
 * churches are excluded; the caller must run tenant queries inside
 * `runWithTenant` so each church reads only its own database.
 */
export async function listActiveTenants(): Promise<TenantContext[]> {
  const rows = await platformQuery<ChurchConnectionRow>(
    `SELECT ${SELECT_COLUMNS}
     FROM "churches" c
     JOIN "tenant_connections" tc ON tc."churchId" = c."id"
     WHERE c."status" = 'active'
     ORDER BY c."createdAt" ASC`,
  );
  return rows.map(toTenant);
}

export async function resolveTenantRequest(
  request: Request,
  explicitSlug?: string | null,
  options: { ignoreCookie?: boolean } = {},
): Promise<TenantResolution> {
  const host =
    normalizeHost(request.headers.get('x-forwarded-host')) ||
    normalizeHost(request.headers.get('host'));

  const hostSlug = host ? hostToTenantSlug(host) : null;
  const hostTenant = host ? await loadByHost(host) : null;
  const subdomainTenant = !hostTenant && hostSlug ? await loadBySlug(hostSlug) : null;
  const resolvedFromHost = hostTenant || subdomainTenant;

  if (explicitSlug && resolvedFromHost && explicitSlug !== resolvedFromHost.slug) {
    return {
      ok: false,
      status: 403,
      code: 'TENANT_MISMATCH',
      message: 'The selected church does not match this address.',
    };
  }

  if (resolvedFromHost) return { ok: true, tenant: resolvedFromHost };

  if (!options.ignoreCookie) {
    const cookieSlug = readCookie(request, 'tenant_slug');
    if (cookieSlug && /^[a-z0-9-]{2,63}$/.test(cookieSlug)) {
      const tenant = await loadBySlug(cookieSlug);
      // The cookie is only a hint. A church the user explicitly selected (or
      // entered a code for) always wins over a stale cookie from an earlier
      // session; the Host check above still rejects a conflicting selection.
      if (tenant && (!explicitSlug || explicitSlug === tenant.slug)) {
        return { ok: true, tenant };
      }
    }
  }

  if (explicitSlug) {
    const tenant = await loadBySlug(explicitSlug);
    if (tenant) return { ok: true, tenant };
    return {
      ok: false,
      status: 404,
      code: 'TENANT_NOT_FOUND',
      message: 'This church is not registered or is not active.',
    };
  }

  const allowDefault =
    !isProduction() && process.env.ALLOW_DEFAULT_TENANT === 'true';
  const defaultSlug = process.env.DEFAULT_TENANT_SLUG;
  if (allowDefault && defaultSlug) {
    const tenant = await loadBySlug(defaultSlug);
    if (tenant) return { ok: true, tenant };
  }

  return {
    ok: false,
    status: 404,
    code: 'TENANT_REQUIRED',
    message: 'Choose a church to continue.',
  };
}

/**
 * True only when the request Host itself identifies an active church (custom
 * domain or subdomain). Cookies, body slugs and the default tenant do not
 * count, so it is safe to use for "no invitation code needed" decisions.
 */
export async function hostIdentifiesTenant(request: Request): Promise<boolean> {
  const host =
    normalizeHost(request.headers.get('x-forwarded-host')) ||
    normalizeHost(request.headers.get('host'));
  if (!host) return false;
  const hostSlug = hostToTenantSlug(host);
  const tenant = (await loadByHost(host)) || (hostSlug ? await loadBySlug(hostSlug) : null);
  return Boolean(tenant);
}

export async function getTenantBySlug(slug: string): Promise<TenantContext | null> {
  return loadBySlug(slug);
}

export function tenantCookieOptions(secure: boolean): {
  httpOnly: boolean;
  secure: boolean;
  sameSite: 'lax' | 'strict';
  path: string;
  maxAge: number;
} {
  return {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
  };
}
