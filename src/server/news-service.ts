import { query, queryOne } from './db';
import { getTenantContext } from './tenant/context';
import { isServiceAdmin, type AccessContext } from './access';
import {
  isServiceKey,
  readExplicitServiceKey,
  resolveRequestedServiceId,
  type ServiceKey,
} from './services';

/**
 * Service scope of the unified Community Feed.
 *
 * The feed is ONE list for everybody; what differs is only which posts reach
 * an account. That is decided here, on the server, from the account's trusted
 * access context (memberships and role), never from a service or church id the
 * browser sends:
 *
 *  - Priests (`allServices`) read the posts of every service of their church.
 *  - Everybody else reads only the services they hold an active membership in.
 *  - Legacy and single-service churches keep their exact behaviour: no filter.
 *  - A post without a service belongs to Sunday school (legacy rows).
 *
 * Tenant isolation is unchanged: every query runs on the church's own tenant
 * database, so another church's posts are not even reachable from here.
 */

const SCHEMA_CACHE_TTL_MS = 60_000;
const schemaCache = new Map<string, { present: boolean; expiresAt: number }>();

type NewsServiceSchemaProbe = (churchId: string | null) => Promise<boolean>;
let schemaProbeOverride: NewsServiceSchemaProbe | null = null;

export function resetNewsServiceSchemaCacheForTests(): void {
  schemaCache.clear();
  schemaProbeOverride = null;
}

/** Test helper: inject a deterministic schema probe without touching PostgreSQL. */
export function setNewsServiceSchemaProbeForTests(probe: NewsServiceSchemaProbe | null): void {
  schemaProbeOverride = probe;
}

async function probeNewsServiceColumn(): Promise<boolean> {
  const row = await queryOne<{ present: boolean }>(
    `SELECT (
       EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = current_schema()
           AND table_name = 'news' AND column_name = 'serviceId'
       )
       AND to_regclass('services') IS NOT NULL
     ) AS present`,
  );
  return Boolean(row?.present);
}

/**
 * True once migration 030 has run for this church. Churches that have not run
 * it keep today's behaviour (church-wide feed, no badge) instead of failing.
 * Probe failures are never cached as a permanent negative.
 */
export async function supportsNewsService(): Promise<boolean> {
  const churchId = getTenantContext()?.churchId ?? null;
  if (churchId) {
    const cached = schemaCache.get(churchId);
    if (cached && cached.expiresAt > Date.now()) return cached.present;
  }
  try {
    const present = Boolean(
      schemaProbeOverride ? await schemaProbeOverride(churchId) : await probeNewsServiceColumn(),
    );
    if (churchId) {
      schemaCache.set(churchId, { present, expiresAt: Date.now() + SCHEMA_CACHE_TTL_MS });
    }
    return present;
  } catch {
    return false;
  }
}

export type NewsAudience =
  | { restricted: false }
  | { restricted: true; serviceIds: string[] };

type AudienceAccess = Pick<AccessContext, 'serviceScoped' | 'allServices' | 'serviceIds'>;

/**
 * Pure rule: which services' posts may this account read?
 * Unrestricted for legacy/single-service churches and for priests.
 */
export function newsAudienceFromAccess(access: AudienceAccess): NewsAudience {
  if (!access.serviceScoped || access.allServices === true) return { restricted: false };
  return { restricted: true, serviceIds: Array.from(new Set(access.serviceIds ?? [])) };
}

export async function resolveNewsAudience(access: AudienceAccess): Promise<NewsAudience> {
  if (!(await supportsNewsService())) return { restricted: false };
  return newsAudienceFromAccess(access);
}

/** `null` means "no service filter" in SQL: `($n::uuid[] IS NULL OR ... = ANY($n))`. */
export function audienceServiceIds(audience: NewsAudience): string[] | null {
  return audience.restricted ? audience.serviceIds : null;
}

/**
 * Pure visibility rule shared by the feed query and every per-post route:
 * an unrestricted audience reads every post of its church; a restricted one
 * reads only posts owned by one of its active services. A legacy row without
 * a service counts as Sunday school (resolved before this check).
 */
export function canReadServicePost(
  audience: NewsAudience,
  postServiceId: string | null | undefined,
): boolean {
  if (!audience.restricted) return true;
  return Boolean(postServiceId) && audience.serviceIds.includes(postServiceId!);
}

/** Joins the owning service of each post (missing => Sunday school). */
export const NEWS_SERVICE_JOIN = `LEFT JOIN "services" ns
         ON ns."id" = COALESCE(
              n."serviceId",
              (SELECT "id" FROM "services" WHERE "key" = 'sunday_school' LIMIT 1)
            )`;

export type NewsServiceBadge = { id: string; key: ServiceKey; name: string } | null;

export function toServiceBadge(
  id: string | null | undefined,
  key: string | null | undefined,
  name: string | null | undefined,
): NewsServiceBadge {
  if (!id || !isServiceKey(key)) return null;
  return { id, key, name: name ?? key };
}

export interface NewsPostScope {
  /** The post exists and the account may read it. */
  visible: boolean;
  /** The service that owns the post (Sunday school for legacy rows). */
  serviceId: string | null;
}

/**
 * Direct-access guard used by every per-post route (details, image, likes,
 * comments, edit, delete). A post of a service the account cannot read is
 * reported exactly like a missing post.
 */
export async function checkNewsPostScope(
  access: AudienceAccess,
  postId: string,
): Promise<NewsPostScope> {
  if (!(await supportsNewsService())) {
    return { visible: true, serviceId: null };
  }
  const row = await queryOne<{ serviceId: string | null }>(
    `SELECT COALESCE(n."serviceId", (SELECT "id" FROM "services" WHERE "key" = 'sunday_school' LIMIT 1)) AS "serviceId"
     FROM "news" n WHERE n."id" = $1 LIMIT 1`,
    [postId],
  );
  if (!row) return { visible: false, serviceId: null };
  const audience = newsAudienceFromAccess(access);
  return {
    visible: canReadServicePost(audience, row.serviceId),
    serviceId: row.serviceId,
  };
}

/**
 * Editing or deleting somebody else's post needs authority over the post's own
 * service: being an administrator of another service grants nothing here.
 */
export function canManageNewsPostService(
  access: Pick<AccessContext, 'serviceScoped' | 'allServices' | 'adminServiceIds'>,
  serviceId: string | null,
): boolean {
  if (!access.serviceScoped || access.allServices === true) return true;
  if (!serviceId) return false;
  return isServiceAdmin(access, serviceId);
}

export type PublishServiceResult =
  | { ok: true; serviceId: string | null }
  | { ok: false; status: 400 | 403; message: string };

type PublishAccess = Pick<
  AccessContext,
  | 'serviceScoped'
  | 'allServices'
  | 'serviceIds'
  | 'adminServiceIds'
  | 'serviceKeyById'
  | 'selectedServiceId'
  | 'permissions'
>;

/**
 * Which service does a new post belong to? The client may only SAY which one;
 * the server accepts it when the account may publish there:
 *   - a priest: any service of the church;
 *   - a service administrator: the services it administers;
 *   - a member holding `news.write`: the services it belongs to.
 * With no explicit choice the account's current service is used; when that is
 * still ambiguous the request is rejected instead of guessing.
 */
export async function resolveNewsPublishService(
  access: PublishAccess,
  req: Request,
  bodyServiceKey?: unknown,
): Promise<PublishServiceResult> {
  if (!(await supportsNewsService())) return { ok: true, serviceId: null };

  if (!access.serviceScoped) {
    // Single-service church: every post is Sunday school's.
    const only = await queryOne<{ id: string }>(
      `SELECT "id" FROM "services" WHERE "key" = 'sunday_school' LIMIT 1`,
    );
    return { ok: true, serviceId: only?.id ?? null };
  }

  const requestedKey =
    typeof bodyServiceKey === 'string' && bodyServiceKey.trim()
      ? bodyServiceKey.trim().toLowerCase()
      : readExplicitServiceKey(req);

  let serviceId: string | null = null;
  if (requestedKey) {
    const resolved = resolveRequestedServiceId(access, requestedKey);
    if (!resolved.ok) {
      return { ok: false, status: 403, message: 'لا تملك صلاحية النشر في هذه الخدمة' };
    }
    serviceId = resolved.serviceId;
  } else if (access.selectedServiceId) {
    serviceId = access.selectedServiceId;
  } else if (access.allServices !== true && (access.serviceIds?.length ?? 0) === 1) {
    serviceId = access.serviceIds![0];
  }

  if (!serviceId) {
    return { ok: false, status: 400, message: 'اختر الخدمة التي سيُنشر الخبر باسمها' };
  }

  const mayPublish =
    access.allServices === true ||
    isServiceAdmin(access, serviceId) ||
    ((access.permissions ?? []).includes('news.write') &&
      (access.serviceIds ?? []).includes(serviceId));
  if (!mayPublish) {
    return { ok: false, status: 403, message: 'لا تملك صلاحية النشر في هذه الخدمة' };
  }
  return { ok: true, serviceId };
}

/** Services this account may publish to, for the composer's service chooser. */
export function publishableServices(
  access: Pick<
    AccessContext,
    'serviceScoped' | 'allServices' | 'serviceIds' | 'adminServiceIds' | 'availableServices' | 'permissions'
  >,
): Array<{ id: string; key: ServiceKey; name: string }> {
  if (!access.serviceScoped) return [];
  const all = access.availableServices ?? [];
  if (access.allServices === true) return all;
  return all.filter(
    (service) =>
      isServiceAdmin(access, service.id) ||
      ((access.permissions ?? []).includes('news.write') &&
        (access.serviceIds ?? []).includes(service.id)),
  );
}

/** Service ids that may receive a notification about a post of `serviceId`. */
export async function loadNewsRecipientIds(serviceId: string | null): Promise<string[] | null> {
  if (!serviceId || !(await supportsNewsService())) return null;
  const rows = await query<{ id: string }>(
    `SELECT u."id"
     FROM "users" u
     WHERE u."isActive" = true
       AND (
         u."role"::text = 'priest'
         OR EXISTS (
           SELECT 1 FROM "user_service_memberships" m
           WHERE m."userId" = u."id" AND m."serviceId" = $1 AND m."status" = 'active'
         )
       )`,
    [serviceId],
  );
  return rows.map((row) => row.id);
}
