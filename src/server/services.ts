import { isMissingRelationError } from './access';
import { query, queryOne } from './db';
import { getTenantContext, TenantContextMissingError } from './tenant/context';
import {
  explicitServiceKeyFromRequest,
  serviceKeyFromRequest,
} from './service-selection';

/**
 * Service foundation (Sunday school / preparatory / later secondary).
 *
 * The application is deployed before the tenant migration that introduces
 * these tables. Every helper in this module therefore degrades to the legacy
 * single-service behaviour when the schema is absent. The schema probe is
 * cached per tenant so a request never repeats it for every query.
 *
 * Client input (`?service=`) is display-only. `resolveRequestedServiceId`
 * only reports whether the signed-in account may address that service; routes
 * still guard every class through `canReadClass` / `canWriteClass`.
 */

export const SERVICE_KEYS = ['sunday_school', 'preparatory', 'secondary'] as const;
export type ServiceKey = (typeof SERVICE_KEYS)[number];
export const DEFAULT_SERVICE_KEY: ServiceKey = 'sunday_school';
export const PREPARATORY_SERVICE_KEY: ServiceKey = 'preparatory';

export type ServiceMembershipRole = 'admin' | 'servant' | 'class_leader';
export type ServiceMembershipStatus = 'pending' | 'active' | 'rejected';

export const SERVICE_MEMBERSHIP_ROLES: readonly ServiceMembershipRole[] = [
  'admin',
  'servant',
  'class_leader',
];

export function isServiceMembershipRole(value: unknown): value is ServiceMembershipRole {
  return (
    typeof value === 'string' &&
    (SERVICE_MEMBERSHIP_ROLES as readonly string[]).includes(value)
  );
}

/**
 * Deterministic service an account views when it has not chosen one: the first
 * of its own services by `sortOrder`. A multi-service account therefore always
 * sees exactly one service at a time and never a mixed view, and its
 * administrator privilege is evaluated against that one service.
 */
export function pickDefaultServiceId(input: {
  activeServices: ReadonlyArray<{ id: string; sortOrder: number }>;
  serviceIds: readonly string[];
}): string | null {
  const allowed = new Set(input.serviceIds);
  const ordered = [...input.activeServices].sort((a, b) => a.sortOrder - b.sortOrder);
  return ordered.find((service) => allowed.has(service.id))?.id ?? null;
}

export function isServiceKey(value: unknown): value is ServiceKey {
  return typeof value === 'string' && (SERVICE_KEYS as readonly string[]).includes(value);
}

/**
 * Normalise a requested service key. `null`/empty means "legacy default",
 * which is Sunday school when the schema exists and no service is selected.
 */
export function normalizeServiceKey(value: unknown): ServiceKey | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return null;
  const key = value.trim().toLowerCase();
  if (!key) return null;
  return isServiceKey(key) ? key : null;
}

export interface ServiceRecord {
  id: string;
  key: ServiceKey;
  name: string;
  isActive: boolean;
  sortOrder: number;
}

export interface ServiceMembershipRecord {
  serviceId: string;
  serviceKey: ServiceKey;
  role: ServiceMembershipRole;
  status: ServiceMembershipStatus;
}

export interface ServiceAccessSnapshot {
  schemaPresent: boolean;
  activeServices: ServiceRecord[];
  memberships: ServiceMembershipRecord[];
  /** Active services the account may read. Priests receive every active service. */
  serviceIds: string[];
  /** Active services the account administers. */
  adminServiceIds: string[];
  /** Priests, and only priests, keep church-wide visibility across services. */
  allServices: boolean;
  /** True when more than one service is active, so service scoping is enforced. */
  serviceScoped: boolean;
  /** Active service id -> key map used to validate the client's display choice. */
  serviceKeyById: Record<string, ServiceKey>;
}

const SCHEMA_CACHE_TTL_MS = 60_000;
const schemaCache = new Map<string, { present: boolean; expiresAt: number }>();

export function invalidateServicesSchemaCache(churchId?: string): void {
  if (!churchId) {
    schemaCache.clear();
    return;
  }
  schemaCache.delete(churchId);
}

function tenantCacheKey(): string | null {
  try {
    return getTenantContext()?.churchId ?? null;
  } catch (error) {
    if (error instanceof TenantContextMissingError) return null;
    throw error;
  }
}

/**
 * True only when this tenant has both the `services` table and the nullable
 * `classes.serviceId` column. A missing schema keeps every legacy path intact.
 */
export async function hasServicesSchema(): Promise<boolean> {
  try {
    return await checkServicesSchema();
  } catch {
    // A transient read failure must not take the site down: non-permission
    // callers fall back to legacy single-service behaviour. Permission
    // decisions use `checkServicesSchema`, which does not swallow errors.
    return false;
  }
}

async function checkServicesSchema(): Promise<boolean> {
  const key = tenantCacheKey();
  if (!key) return false;

  const cached = schemaCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.present;

  {
    const row = await queryOne<{ servicesTable: boolean; serviceIdColumn: boolean }>(
      `SELECT
         to_regclass('public.services') IS NOT NULL AS "servicesTable",
         EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = current_schema()
             AND table_name = 'classes'
             AND column_name = 'serviceId'
         ) AS "serviceIdColumn"`,
    );
    const present = Boolean(row?.servicesTable && row.serviceIdColumn);
    schemaCache.set(key, { present, expiresAt: Date.now() + SCHEMA_CACHE_TTL_MS });
    return present;
  }
}

export async function listActiveServices(): Promise<ServiceRecord[]> {
  if (!(await hasServicesSchema())) return [];
  const rows = await query<ServiceRecord>(
    `SELECT "id", "key", "name", "isActive", "sortOrder"
     FROM "services"
     ORDER BY "sortOrder" ASC, "key" ASC`,
  );
  return rows.filter((row) => row.isActive);
}

/**
 * Load the active memberships and administrative services for one account.
 * A priest is not required to have membership rows and always sees every
 * active service. Pending or rejected memberships grant nothing.
 */
export async function loadServiceAccess(
  userId: string,
  options: { priest: boolean },
): Promise<ServiceAccessSnapshot> {
  const empty: ServiceAccessSnapshot = {
    schemaPresent: false,
    activeServices: [],
    memberships: [],
    serviceIds: [],
    adminServiceIds: [],
    allServices: options.priest,
    serviceScoped: false,
    serviceKeyById: {},
  };

  if (!(await checkServicesSchema())) return empty;

  try {
    const [services, memberships] = await Promise.all([
      query<ServiceRecord>(
        `SELECT "id", "key", "name", "isActive", "sortOrder"
         FROM "services"
         ORDER BY "sortOrder" ASC, "key" ASC`,
      ),
      query<ServiceMembershipRecord>(
        `SELECT m."serviceId", s."key" AS "serviceKey", m."role", m."status"
         FROM "user_service_memberships" m
         JOIN "services" s ON s."id" = m."serviceId"
         WHERE m."userId" = $1 AND m."status" = 'active'`,
        [userId],
      ),
    ]);

    const activeServices = services.filter((service) => service.isActive);
    const activeIds = new Set(activeServices.map((service) => service.id));
    const activeMemberships = memberships.filter((membership) =>
      activeIds.has(membership.serviceId),
    );
    const serviceKeyById: Record<string, ServiceKey> = {};
    for (const service of activeServices) serviceKeyById[service.id] = service.key;

    const serviceIds = options.priest
      ? activeServices.map((service) => service.id)
      : [...new Set(activeMemberships.map((membership) => membership.serviceId))];
    const adminServiceIds = options.priest
      ? activeServices.map((service) => service.id)
      : [
          ...new Set(
            activeMemberships
              .filter((membership) => membership.role === 'admin')
              .map((membership) => membership.serviceId),
          ),
        ];

    return {
      schemaPresent: true,
      activeServices,
      memberships: activeMemberships,
      serviceIds,
      adminServiceIds,
      allServices: options.priest,
      serviceScoped: activeServices.length > 1,
      serviceKeyById,
    };
  } catch (error) {
    // Only a genuinely missing table keeps the legacy snapshot. Any other
    // failure must not widen access, so the request fails closed.
    if (isMissingRelationError(error)) return empty;
    throw error;
  }
}

/**
 * Class ids belonging to the given services. Used to scope administrators.
 *
 * Migration 023 leaves `classes."serviceId"` nullable and documents a missing
 * value as Sunday school, so legacy and custom Sunday-school classes are
 * included only when Sunday school is part of the requested services.
 */
export async function loadServiceClassIds(serviceIds: string[]): Promise<string[]> {
  if (serviceIds.length === 0) return [];
  if (!(await hasServicesSchema())) return [];
  const rows = await query<{ id: string }>(
    `SELECT "id" FROM "classes"
     WHERE "deletedAt" IS NULL
       AND ("serviceId" = ANY($1::uuid[])
            OR ("serviceId" IS NULL AND EXISTS (
              SELECT 1 FROM "services" s
              WHERE s."key" = 'sunday_school' AND s."id" = ANY($1::uuid[])
            )))`,
    [serviceIds],
  );
  return rows.map((row) => row.id);
}

/**
 * Insert or update an explicit service membership. Used by admin-code
 * redemption and (from Phase C) pending servant registration.
 */
export async function upsertServiceMembership(input: {
  userId: string;
  serviceKey: ServiceKey;
  role: ServiceMembershipRole;
  status: ServiceMembershipStatus;
  decidedBy?: string | null;
  /**
   * Default true (legacy behaviour: an existing row is overwritten). Pass
   * false to create the membership only when none exists for this
   * (user, service): an existing row is never changed, and the call returns
   * false. Registration uses this so no path can silently rewrite a role or
   * status that already exists.
   */
  overwrite?: boolean;
}): Promise<boolean> {
  if (!(await hasServicesSchema())) return false;
  const service = await queryOne<{ id: string }>(
    `SELECT "id" FROM "services" WHERE "key" = $1 LIMIT 1`,
    [input.serviceKey],
  );
  if (!service) return false;

  if (input.overwrite === false) {
    const inserted = await query<{ id: string }>(
      `INSERT INTO "user_service_memberships"
         ("id", "userId", "serviceId", "role", "status", "decidedBy", "decidedAt", "createdAt")
       VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5,
               CASE WHEN $4 = 'pending' THEN NULL ELSE now() END, now())
       ON CONFLICT ("userId", "serviceId") DO NOTHING
       RETURNING "id"`,
      [input.userId, service.id, input.role, input.status, input.decidedBy ?? null],
    );
    return inserted.length > 0;
  }

  await query(
    `INSERT INTO "user_service_memberships"
       ("id", "userId", "serviceId", "role", "status", "decidedBy", "decidedAt", "createdAt")
     VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5,
             CASE WHEN $4 = 'pending' THEN NULL ELSE now() END, now())
     ON CONFLICT ("userId", "serviceId") DO UPDATE
       SET "role" = EXCLUDED."role",
           "status" = EXCLUDED."status",
           "decidedBy" = EXCLUDED."decidedBy",
           "decidedAt" = EXCLUDED."decidedAt"`,
    [
      input.userId,
      service.id,
      input.role,
      input.status,
      input.decidedBy ?? null,
    ],
  );
  return true;
}

/**
 * A church with exactly one active service keeps the legacy behaviour: the
 * account belongs to that service automatically. Once a second service is
 * activated the Phase C registration flow chooses the service explicitly.
 */
export async function grantSingleActiveServiceMembership(
  userId: string,
  role: ServiceMembershipRole = 'servant',
): Promise<boolean> {
  if (!(await hasServicesSchema())) return false;
  const active = await listActiveServices();
  if (active.length !== 1) return false;
  return upsertServiceMembership({
    userId,
    serviceKey: active[0].key,
    role,
    status: 'active',
  });
}

export interface UserServiceStatus {
  serviceId: string;
  key: ServiceKey;
  name: string;
  sortOrder: number;
  membership: { role: ServiceMembershipRole; status: ServiceMembershipStatus } | null;
}

/**
 * Every active service with this account's own membership in it (if any).
 * Used by the "join another service" screen; it reveals nothing about other
 * accounts.
 */
export async function loadUserServiceStatuses(userId: string): Promise<UserServiceStatus[]> {
  if (!(await hasServicesSchema())) return [];
  const rows = await query<{
    serviceId: string;
    key: ServiceKey;
    name: string;
    sortOrder: number;
    role: ServiceMembershipRole | null;
    status: ServiceMembershipStatus | null;
  }>(
    `SELECT s."id" AS "serviceId", s."key", s."name", s."sortOrder",
            m."role", m."status"
     FROM "services" s
     LEFT JOIN "user_service_memberships" m
       ON m."serviceId" = s."id" AND m."userId" = $1
     WHERE s."isActive" = true
     ORDER BY s."sortOrder" ASC, s."key" ASC`,
    [userId],
  );
  return rows.map((row) => ({
    serviceId: row.serviceId,
    key: row.key,
    name: row.name,
    sortOrder: row.sortOrder,
    membership:
      row.role && row.status ? { role: row.role, status: row.status } : null,
  }));
}

export type ServiceJoinOutcome =
  | { ok: true; membershipId: string; status: ServiceMembershipStatus; classRequested: boolean }
  | { ok: false; code: 'SERVICE_UNAVAILABLE' | 'ALREADY_MEMBER' };

/**
 * Add (or, after a rejection, re-open) one service membership for an existing
 * account. The membership row and its optional class request are written by a
 * single SQL statement, so a failure can never leave a membership without its
 * class request or the reverse.
 *
 * Uniqueness is enforced by `UQ_user_service_memberships_user_service`: a
 * pending or active membership is never overwritten, which makes concurrent
 * duplicate submissions harmless. The only allowed changes to an existing row
 * are a re-application after a rejection and an upgrade to administrator
 * through a valid service-bound administrator code (`status = 'active'`).
 */
export async function createServiceMembershipRequest(input: {
  userId: string;
  serviceKey: ServiceKey;
  role: ServiceMembershipRole;
  status: Extract<ServiceMembershipStatus, 'pending' | 'active'>;
  servantId?: string | null;
  classId?: string | null;
  classRequestNote?: string | null;
}): Promise<ServiceJoinOutcome> {
  if (!(await hasServicesSchema())) return { ok: false, code: 'SERVICE_UNAVAILABLE' };

  const rows = await query<{ id: string; status: ServiceMembershipStatus; requests: number }>(
    `WITH membership AS (
       INSERT INTO "user_service_memberships" AS m
         ("id", "userId", "serviceId", "role", "status", "decidedAt", "createdAt")
       SELECT uuid_generate_v4(), $1, s."id", $3, $4,
              CASE WHEN $4 = 'pending' THEN NULL ELSE now() END, now()
       FROM "services" s
       WHERE s."key" = $2 AND s."isActive" = true
       ON CONFLICT ("userId", "serviceId") DO UPDATE
         SET "role" = EXCLUDED."role",
             "status" = EXCLUDED."status",
             "decidedBy" = NULL,
             "decidedAt" = EXCLUDED."decidedAt",
             "createdAt" = now()
         WHERE m."status" = 'rejected'
            OR (EXCLUDED."role" = 'admin' AND EXCLUDED."status" = 'active' AND m."role" <> 'admin')
       RETURNING m."id", m."status"
     ), class_request AS (
       INSERT INTO "class_leadership_requests"
         ("id", "userId", "servantId", "classId", "status", "requestedAt", "decisionNote")
       SELECT uuid_generate_v4(), $1, $5::uuid, $6::uuid, 'pending', now(), $7
       FROM membership
       WHERE $5::uuid IS NOT NULL AND $6::uuid IS NOT NULL
       ON CONFLICT ("userId", "classId") WHERE "status" = 'pending' DO NOTHING
       RETURNING "id"
     )
     SELECT membership."id", membership."status",
            (SELECT COUNT(*)::int FROM class_request) AS "requests"
     FROM membership`,
    [
      input.userId,
      input.serviceKey,
      input.role,
      input.status,
      input.servantId ?? null,
      input.classId ?? null,
      input.classRequestNote ?? null,
    ],
  );

  const row = rows[0];
  if (!row) {
    const service = await queryOne<{ id: string }>(
      `SELECT "id" FROM "services" WHERE "key" = $1 AND "isActive" = true LIMIT 1`,
      [input.serviceKey],
    );
    return { ok: false, code: service ? 'ALREADY_MEMBER' : 'SERVICE_UNAVAILABLE' };
  }
  return {
    ok: true,
    membershipId: row.id,
    status: row.status,
    classRequested: (row.requests ?? 0) > 0,
  };
}

export interface ServiceSelectionAccess {
  serviceScoped?: boolean;
  allServices?: boolean;
  serviceIds?: string[];
  serviceKeyById?: Record<string, ServiceKey>;
}

export type ServiceSelectionResult =
  | { ok: true; serviceId: string | null }
  | { ok: false; code: 'SERVICE_NOT_ALLOWED' | 'SERVICE_UNKNOWN' };

/** Read the selected service, including the persisted switcher cookie. */
export function readRequestedServiceKey(req: Request): string | null {
  return serviceKeyFromRequest(req);
}

/**
 * Read only an explicit per-request choice (query string or header). A
 * persisted cookie is a preference, not an authorization demand: a stale
 * cookie must not turn every request into a 403.
 */
export function readExplicitServiceKey(req: Request): string | null {
  return explicitServiceKeyFromRequest(req);
}

/**
 * Validate the client's service choice. The server never trusts the value:
 * a service is accepted only when it is active and the account holds an active
 * membership in it. Priests may address every active service.
 */
export function resolveRequestedServiceId(
  access: ServiceSelectionAccess,
  requestedKey: string | null | undefined,
): ServiceSelectionResult {
  if (!access.serviceScoped) {
    // Legacy or single-service church: the selector is display-only and the
    // legacy scope already determines what the account can see.
    return { ok: true, serviceId: null };
  }
  if (!requestedKey) return { ok: true, serviceId: null };

  const key = requestedKey.trim().toLowerCase();
  if (!isServiceKey(key)) return { ok: false, code: 'SERVICE_UNKNOWN' };

  const entry = Object.entries(access.serviceKeyById ?? {}).find(([, value]) => value === key);
  if (!entry) return { ok: false, code: 'SERVICE_UNKNOWN' };
  const serviceId = entry[0];

  if (access.allServices) return { ok: true, serviceId };
  if ((access.serviceIds ?? []).includes(serviceId)) return { ok: true, serviceId };
  return { ok: false, code: 'SERVICE_NOT_ALLOWED' };
}

/** True when a servant record belongs to at least one of the given services. */
export async function servantBelongsToServices(
  servantId: string,
  serviceIds: string[],
): Promise<boolean> {
  if (serviceIds.length === 0) return false;
  if (!(await hasServicesSchema())) return true;
  const row = await queryOne<{ present: boolean }>(
    `SELECT EXISTS (
       SELECT 1
       FROM "servants_classes" sc
       JOIN "classes" c ON c."id" = sc."classesId"
       WHERE sc."servantsId" = $1 AND c."serviceId" = ANY($2::uuid[])
     ) OR EXISTS (
       SELECT 1
       FROM "servants" s
       JOIN "user_service_memberships" m ON m."userId" = s."userId"
       WHERE s."id" = $1 AND m."serviceId" = ANY($2::uuid[])
         AND m."status" = 'active'
     ) AS "present"`,
    [servantId, serviceIds],
  );
  return row?.present === true;
}
