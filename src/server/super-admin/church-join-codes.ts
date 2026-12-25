import { generateChurchCode } from '../platform/churches.ts';
import { platformQuery, platformQueryOne } from '../platform/db.ts';
import { recordPlatformAudit } from '../platform/audit.ts';

export type ChurchCodePurpose = 'join' | 'admin' | 'priest' | 'class_leader';
export type ManagedChurchCodeStatus = 'active' | 'used' | 'expired' | 'revoked' | 'missing';

export interface ChurchJoinCodeRecord {
  codeId: string | null;
  churchId: string;
  churchName: string;
  churchSlug: string;
  churchStatus: string;
  purpose: ChurchCodePurpose;
  classId: string | null;
  className: string | null;
  serviceKey: string | null;
  codePrefix: string | null;
  status: ManagedChurchCodeStatus;
  expiresAt: Date | null;
  createdAt: Date | null;
  lastUsedAt: Date | null;
  maxUses: number | null;
  usedCount: number;
  isExpired: boolean;
}

export interface ChurchCodeSchemaReadiness {
  usageFieldsPresent: boolean;
  redemptionAuditPresent: boolean;
  expiryIndexPresent: boolean;
  reusableMembershipCodes: boolean;
  migration008Applied: boolean;
  migration009Applied: boolean;
  migration011Applied: boolean;
  classLeaderCodesPresent: boolean;
  migration013Applied: boolean;
  serviceKeyPresent: boolean;
  migration016Applied: boolean;
}

export interface RotateChurchCodeOptions {
  expiresInHours?: number;
  createdBy?: string | null;
  /** Optional service binding for administrator codes. */
  serviceKey?: string | null;
}

export class ChurchCodeMigrationRequiredError extends Error {
  readonly code = 'CHURCH_CODE_MIGRATION_REQUIRED';

  constructor(readonly migration: '008' | '009' | '011' | '016') {
    super(`Platform migration ${migration} is required for this church-code operation.`);
  }
}

export class ActiveChurchCodeExistsError extends Error {
  readonly code = 'CHURCH_CODE_ALREADY_ACTIVE';

  constructor() {
    super('An active membership code already exists for this church.');
  }
}

export class ChurchCodeIssueConflictError extends Error {
  readonly code = 'CHURCH_CODE_ISSUE_CONFLICT';

  constructor() {
    super('A code with this purpose is already active for the church.');
  }
}

export class ClassLeaderCodeManagementError extends Error {
  readonly code = 'CLASS_LEADER_CODE_MANAGED_BY_CHURCH';

  constructor() {
    super('Class Leader invitations must be issued and managed by an authorized church Administrator or Priest.');
  }
}

let readinessPromise: Promise<ChurchCodeSchemaReadiness> | null = null;
let readinessCheckedAt = 0;
/**
 * The schema check is cached only briefly: a migration applied while the
 * server is running (or a one-off failed check) must not stay cached until the
 * next restart, otherwise the dashboard keeps reporting a migration as missing.
 */
const READINESS_TTL_MS = 30_000;

const MIGRATION_NAMES = [
  '008_church_code_expiry_audit',
  '008_church_code_expiry_audit.sql',
  '009_multi_role_codes',
  '009_multi_role_codes.sql',
  '011_reusable_church_membership_codes',
  '011_reusable_church_membership_codes.sql',
  '013_class_leader_invitation_codes',
  '013_class_leader_invitation_codes.sql',
  '016_church_codes_service_key',
  '016_church_codes_service_key.sql',
];

async function detectChurchCodeSchemaReadiness(): Promise<ChurchCodeSchemaReadiness> {
  try {
    const [columns, objects, migrationTable] = await Promise.all([
      platformQuery<{ columnName: string }>(
        `SELECT column_name AS "columnName"
         FROM information_schema.columns
         WHERE table_schema = current_schema()
           AND table_name = 'church_codes'
           AND column_name = ANY($1::text[])`,
        [['maxUses', 'usedCount', 'lastUsedAt', 'revokedAt', 'createdBy', 'classId', 'className', 'serviceKey']],
      ),
      platformQueryOne<{
        auditTable: boolean;
        auditIndexes: boolean;
        usageConstraint: boolean;
        expiryIndex: boolean;
        activePurposeIndex: boolean;
        legacyUniqueIndex: boolean;
        classLeaderPurposeCheck: boolean;
        classLeaderScopeCheck: boolean;
      }>(
        `SELECT
           to_regclass('church_code_redemptions') IS NOT NULL AS "auditTable",
           EXISTS (
             SELECT 1 FROM pg_indexes
             WHERE schemaname = current_schema()
               AND indexname IN ('IDX_church_code_redemptions_church', 'IDX_church_code_redemptions_code')
             GROUP BY schemaname
             HAVING COUNT(DISTINCT indexname) = 2
           ) AS "auditIndexes",
           EXISTS (
             SELECT 1 FROM pg_constraint
             WHERE conrelid = to_regclass('church_codes')
               AND conname = 'CHK_church_codes_usage'
           ) AS "usageConstraint",
           EXISTS (
             SELECT 1 FROM pg_indexes
             WHERE schemaname = current_schema()
               AND indexname = 'IDX_church_codes_expiry'
           ) AS "expiryIndex",
           EXISTS (
             SELECT 1 FROM pg_indexes
             WHERE schemaname = current_schema()
               AND indexname = 'IDX_church_codes_active_purpose'
           ) AS "activePurposeIndex",
           EXISTS (
             SELECT 1 FROM pg_indexes
             WHERE schemaname = current_schema()
               AND indexname = 'UQ_church_codes_active_purpose'
           ) AS "legacyUniqueIndex",
           EXISTS (
             SELECT 1 FROM pg_constraint
             WHERE conrelid = to_regclass('church_codes')
               AND conname = 'CHK_church_codes_purpose'
               AND pg_get_constraintdef(oid) LIKE '%class_leader%'
           ) AS "classLeaderPurposeCheck",
           EXISTS (
             SELECT 1 FROM pg_constraint
             WHERE conrelid = to_regclass('church_codes')
               AND conname = 'CHK_church_codes_class_scope'
           ) AS "classLeaderScopeCheck"`,
      ),
      platformQueryOne<{ present: boolean }>(
        `SELECT to_regclass('platform_migrations') IS NOT NULL AS present`,
      ),
    ]);

    const usageFieldsPresent = [
      'maxUses',
      'usedCount',
      'lastUsedAt',
      'revokedAt',
      'createdBy',
    ].every((column) => columns.some((row) => row.columnName === column));
    const classLeaderColumnsPresent = ['classId', 'className'].every((column) =>
      columns.some((row) => row.columnName === column),
    );
    const serviceKeyPresent = columns.some((row) => row.columnName === 'serviceKey');
    const redemptionAuditPresent = Boolean(objects?.auditTable && objects.auditIndexes);
    const migrationRows = migrationTable?.present
      ? await platformQuery<{ name: string }>(
          `SELECT "name" FROM "platform_migrations" WHERE "name" = ANY($1::text[])`,
          [MIGRATION_NAMES],
        )
      : [];
    const migrations = new Set(migrationRows.map((row) => row.name.replace(/\.sql$/i, '')));
    const reusableMembershipCodes = usageFieldsPresent
      ? Boolean((await platformQueryOne<{ ready: boolean }>(
          `SELECT NOT EXISTS (
             SELECT 1 FROM "church_codes"
             WHERE "purpose" = 'join' AND "maxUses" IS NOT NULL
           ) AS "ready"`,
        ))?.ready)
      : false;

    return {
      usageFieldsPresent,
      redemptionAuditPresent,
      expiryIndexPresent: Boolean(objects?.expiryIndex),
      reusableMembershipCodes,
      migration008Applied:
        migrations.has('008_church_code_expiry_audit') &&
        usageFieldsPresent &&
        redemptionAuditPresent &&
        Boolean(objects?.expiryIndex) &&
        Boolean(objects?.usageConstraint),
      migration009Applied:
        migrations.has('009_multi_role_codes') &&
        Boolean(objects?.activePurposeIndex) &&
        !objects?.legacyUniqueIndex,
      migration011Applied:
        migrations.has('011_reusable_church_membership_codes') && reusableMembershipCodes,
      classLeaderCodesPresent:
        classLeaderColumnsPresent &&
        Boolean(objects?.classLeaderPurposeCheck) &&
        Boolean(objects?.classLeaderScopeCheck),
      migration013Applied:
        migrations.has('013_class_leader_invitation_codes') &&
        classLeaderColumnsPresent &&
        Boolean(objects?.classLeaderPurposeCheck) &&
        Boolean(objects?.classLeaderScopeCheck),
      serviceKeyPresent,
      migration016Applied:
        migrations.has('016_church_codes_service_key') && serviceKeyPresent,
    };
  } catch {
    return {
      usageFieldsPresent: false,
      redemptionAuditPresent: false,
      expiryIndexPresent: false,
      reusableMembershipCodes: false,
      migration008Applied: false,
      migration009Applied: false,
      migration011Applied: false,
      classLeaderCodesPresent: false,
      migration013Applied: false,
      serviceKeyPresent: false,
      migration016Applied: false,
    };
  }
}

export function churchCodeSchemaReadiness(): Promise<ChurchCodeSchemaReadiness> {
  const now = Date.now();
  if (!readinessPromise || now - readinessCheckedAt > READINESS_TTL_MS) {
    readinessCheckedAt = now;
    readinessPromise = detectChurchCodeSchemaReadiness();
  }
  return readinessPromise;
}

export async function churchCodeUsageMigrationApplied(): Promise<boolean> {
  return (await churchCodeSchemaReadiness()).migration008Applied;
}

export function resetChurchCodeUsageCacheForTests(): void {
  readinessPromise = null;
}

function requireMigration(
  ready: boolean,
  migration: '008' | '009' | '011' | '016',
): void {
  if (!ready) throw new ChurchCodeMigrationRequiredError(migration);
}

const CODE_SERVICE_KEYS = new Set(['sunday_school', 'preparatory', 'secondary']);

/**
 * Normalise the administrator-code service binding. A missing value keeps the
 * legacy meaning (Sunday school). Before migration 016 the column is absent,
 * so requesting the default Sunday-school binding is safely ignored while an
 * explicit non-default service requires the migration.
 */
function normalizeCodeServiceKey(
  raw: string | null | undefined,
  readiness: ChurchCodeSchemaReadiness,
): string | null {
  if (raw === null || raw === undefined) return null;
  const key = String(raw).trim().toLowerCase();
  if (!key) return null;
  if (!CODE_SERVICE_KEYS.has(key)) {
    throw new RangeError('Unsupported church-code service key.');
  }
  if (!readiness.serviceKeyPresent) {
    if (key === 'sunday_school') return null;
    throw new ChurchCodeMigrationRequiredError('016');
  }
  return key;
}

function validateExpiryHours(rawHours: number, defaultHours: number): number {
  const hours = rawHours ?? defaultHours;
  if (!Number.isFinite(hours) || hours < 1 || hours > 8760) {
    throw new RangeError('Church invitation expiry must be from 1 to 8760 hours.');
  }
  return Math.floor(hours);
}

function recordAuditBestEffort(input: Parameters<typeof recordPlatformAudit>[0]): Promise<void> {
  return recordPlatformAudit(input).catch((error: unknown) => {
    // Audit metadata contains IDs and prefixes only. A logging failure must not
    // hide a newly generated plaintext code from the authorized operator.
    console.error(
      '[church-code] audit write failed:',
      error instanceof Error ? error.name : 'UnknownError',
    );
  });
}

/**
 * Lists the role-bound invitation codes still issued by the platform.
 *
 * Servant and class-leader registration is open and needs no code, so the
 * retired `join` and `class_leader` rows are intentionally not listed or
 * rotated here. They remain in the database untouched for audit history.
 */
export async function listChurchJoinCodes(): Promise<ChurchJoinCodeRecord[]> {
  const readiness = await churchCodeSchemaReadiness();
  const usage = readiness.usageFieldsPresent;

  const rows = await platformQuery<ChurchJoinCodeRecord>(
    `SELECT c."id" AS "churchId", c."name" AS "churchName",
            c."slug" AS "churchSlug", c."status" AS "churchStatus",
            cc."id" AS "codeId", purposes."purpose",
            NULL::uuid AS "classId", NULL::text AS "className",
            ${readiness.serviceKeyPresent ? 'cc."serviceKey"' : 'NULL::text AS "serviceKey"'},
            CASE WHEN cc."id" IS NULL THEN NULL ELSE left(cc."code", 5) END AS "codePrefix",
            cc."expiresAt", cc."createdAt"${usage ? ', cc."lastUsedAt", cc."maxUses", cc."usedCount"' : ', NULL::timestamptz AS "lastUsedAt", NULL::integer AS "maxUses", 0::integer AS "usedCount"'},
            CASE
              WHEN cc."id" IS NULL THEN 'missing'
              ${usage ? 'WHEN cc."maxUses" IS NOT NULL AND cc."usedCount" >= cc."maxUses" THEN \'used\'' : ''}
              ${usage ? 'WHEN cc."revoked" = true AND cc."expiresAt" IS NOT NULL AND cc."expiresAt" <= now() AND cc."revokedAt" IS NOT NULL AND cc."revokedAt" >= cc."expiresAt" THEN \'expired\'' : ''}
              WHEN cc."revoked" = true THEN 'revoked'
              WHEN cc."expiresAt" IS NOT NULL AND cc."expiresAt" <= now() THEN 'expired'
              ELSE 'active'
            END AS "status"
     FROM "churches" c
     CROSS JOIN (VALUES ('admin'), ('priest')) AS purposes("purpose")
     LEFT JOIN "church_codes" cc
       ON cc."churchId" = c."id" AND cc."purpose" = purposes."purpose"
     WHERE c."status" <> 'archived'
     ORDER BY "churchName", "churchId", "purpose", "createdAt" DESC NULLS LAST, "codeId" DESC`,
  );

  return rows.map((row) => ({
    ...row,
    codeId: row.codeId ?? null,
    maxUses: row.maxUses ?? null,
    usedCount: row.usedCount ?? 0,
    isExpired: row.status === 'expired',
  }));
}

export async function getChurchCodeForSuperAdmin(codeId: string): Promise<{
  codeId: string;
  churchId: string;
  churchName: string;
  purpose: ChurchCodePurpose;
  classId: string | null;
  className: string | null;
  serviceKey: string | null;
  code: string;
  expiresAt: Date | null;
  maxUses: number | null;
  usedCount: number;
} | null> {
  const readiness = await churchCodeSchemaReadiness();
  const usage = readiness.usageFieldsPresent;
  return platformQueryOne<{
    codeId: string;
    churchId: string;
    churchName: string;
    purpose: ChurchCodePurpose;
    classId: string | null;
    className: string | null;
    serviceKey: string | null;
    code: string;
    expiresAt: Date | null;
    maxUses: number | null;
    usedCount: number;
  }>(
    `SELECT cc."id" AS "codeId", cc."churchId", c."name" AS "churchName",
            cc."purpose", ${readiness.classLeaderCodesPresent ? 'cc."classId", cc."className"' : 'NULL::uuid AS "classId", NULL::text AS "className"'},
            ${readiness.serviceKeyPresent ? 'cc."serviceKey"' : 'NULL::text AS "serviceKey"'},
            cc."code", cc."expiresAt"${usage ? ', cc."maxUses", cc."usedCount"' : ', NULL::integer AS "maxUses", 0::integer AS "usedCount"'}
     FROM "church_codes" cc
     JOIN "churches" c ON c."id" = cc."churchId"
     WHERE cc."id" = $1
       AND c."status" <> 'archived'
       AND cc."revoked" = false
       AND (cc."expiresAt" IS NULL OR cc."expiresAt" > now())
       ${usage ? 'AND (cc."maxUses" IS NULL OR cc."usedCount" < cc."maxUses")' : ''}
     LIMIT 1`,
    [codeId],
  );
}

export async function issueChurchJoinCode(
  churchId: string,
  options: RotateChurchCodeOptions = {},
): Promise<string | null> {
  const readiness = await churchCodeSchemaReadiness();
  requireMigration(readiness.migration008Applied, '008');
  requireMigration(readiness.migration011Applied, '011');

  const expiresInHours = validateExpiryHours(options.expiresInHours ?? 720, 720);
  const code = generateChurchCode();
  const inserted = await platformQueryOne<{ id: string; expiresAt: Date }>(
    `INSERT INTO "church_codes"
       ("id", "churchId", "code", "purpose", "revoked", "expiresAt", "maxUses", "usedCount", "createdBy", "createdAt", "updatedAt")
     SELECT uuid_generate_v4(), c."id", $2, 'join', false,
            now() + ($3 || ' hours')::interval, NULL, 0, $4, now(), now()
     FROM "churches" c
     WHERE c."id" = $1 AND c."status" <> 'archived'
       AND NOT EXISTS (
         SELECT 1 FROM "church_codes" active
         WHERE active."churchId" = c."id" AND active."purpose" = 'join'
           AND active."revoked" = false
           AND (active."expiresAt" IS NULL OR active."expiresAt" > now())
           AND (active."maxUses" IS NULL OR active."usedCount" < active."maxUses")
       )
     RETURNING "id", "expiresAt"`,
    [churchId, code, String(expiresInHours), options.createdBy ?? null],
  );

  if (!inserted) {
    const activeChurch = await platformQueryOne<{ churchId: string }>(
      `SELECT c."id" AS "churchId" FROM "churches" c
       WHERE c."id" = $1 AND c."status" <> 'archived'`,
      [churchId],
    );
    if (activeChurch) throw new ActiveChurchCodeExistsError();
    return null;
  }

  await recordAuditBestEffort({
    actorId: options.createdBy ?? null,
    actorType: 'platform_admin',
    action: 'church_join_code.issued',
    entityType: 'church',
    entityId: churchId,
    after: { purpose: 'join', expiresInHours, reusable: true },
  });
  return code;
}

/** Issue an additional, single-use administrator or priest invitation. */
export async function issueChurchInvitationCode(
  churchId: string,
  ip?: string | null,
  purpose: Exclude<ChurchCodePurpose, 'join'> = 'admin',
  options: RotateChurchCodeOptions = {},
): Promise<string | null> {
  if (purpose === 'class_leader') throw new ClassLeaderCodeManagementError();
  const readiness = await churchCodeSchemaReadiness();
  requireMigration(readiness.migration008Applied, '008');
  requireMigration(readiness.migration009Applied, '009');

  const expiresInHours = validateExpiryHours(options.expiresInHours ?? 24, 24);
  const code = generateChurchCode();
  const serviceKey = purpose === 'admin'
    ? normalizeCodeServiceKey(options.serviceKey, readiness)
    : null;
  const hasServiceColumn = readiness.serviceKeyPresent;
  let inserted: { id: string } | null = null;
  try {
    inserted = await platformQueryOne<{ id: string }>(
      `INSERT INTO "church_codes"
         ("id", "churchId", "code", "purpose", "revoked", "expiresAt", "maxUses", "usedCount", "createdBy"${hasServiceColumn ? ', "serviceKey"' : ''}, "createdAt", "updatedAt")
       SELECT uuid_generate_v4(), c."id", $3, $2, false,
              now() + ($4 || ' hours')::interval, 1, 0, $5${hasServiceColumn ? ', $6' : ''}, now(), now()
       FROM "churches" c
       WHERE c."id" = $1 AND c."status" <> 'archived'
       RETURNING "id"`,
      hasServiceColumn
        ? [churchId, purpose, code, String(expiresInHours), options.createdBy ?? null, serviceKey]
        : [churchId, purpose, code, String(expiresInHours), options.createdBy ?? null],
    );
  } catch (error: unknown) {
    // Never turn a duplicate-key failure into a rotation: that could revoke a
    // different invitation that is already being shared.
    if ((error as { code?: string } | null)?.code === '23505') {
      throw new ChurchCodeIssueConflictError();
    }
    throw error;
  }

  if (!inserted) return null;
  await recordAuditBestEffort({
    actorId: options.createdBy ?? null,
    actorType: 'platform_admin',
    action: `church_${purpose}_code.issued`,
    entityType: 'church',
    entityId: churchId,
    ip,
    after: { purpose, maxUses: 1, expiresInHours, reusable: false, serviceKey },
  });
  return code;
}

/** Upper limit for one bulk request. */
export const MAX_BULK_INVITATION_CODES = 20;

/**
 * Issue several single-use administrator or priest invitations at once. One
 * INSERT creates the whole batch, so it either succeeds completely or not at
 * all, and existing codes are never touched.
 */
export async function issueChurchInvitationCodes(
  churchId: string,
  ip: string | null | undefined,
  purpose: Exclude<ChurchCodePurpose, 'join'>,
  count: number,
  options: RotateChurchCodeOptions = {},
): Promise<string[] | null> {
  if (purpose === 'class_leader') throw new ClassLeaderCodeManagementError();
  if (!Number.isInteger(count) || count < 1 || count > MAX_BULK_INVITATION_CODES) {
    throw new RangeError(`Invitation count must be from 1 to ${MAX_BULK_INVITATION_CODES}.`);
  }
  const readiness = await churchCodeSchemaReadiness();
  requireMigration(readiness.migration008Applied, '008');
  requireMigration(readiness.migration009Applied, '009');

  const expiresInHours = validateExpiryHours(options.expiresInHours ?? 24, 24);
  const codes = Array.from({ length: count }, () => generateChurchCode());
  const serviceKey = purpose === 'admin'
    ? normalizeCodeServiceKey(options.serviceKey, readiness)
    : null;
  const hasServiceColumn = readiness.serviceKeyPresent;
  let inserted: Array<{ id: string }>;
  try {
    inserted = await platformQuery<{ id: string }>(
      `INSERT INTO "church_codes"
         ("id", "churchId", "code", "purpose", "revoked", "expiresAt", "maxUses", "usedCount", "createdBy"${hasServiceColumn ? ', "serviceKey"' : ''}, "createdAt", "updatedAt")
       SELECT uuid_generate_v4(), c."id", batch."code", $2, false,
              now() + ($4 || ' hours')::interval, 1, 0, $5${hasServiceColumn ? ', $6' : ''}, now(), now()
       FROM "churches" c
       CROSS JOIN unnest($3::text[]) AS batch("code")
       WHERE c."id" = $1 AND c."status" <> 'archived'
       RETURNING "id"`,
      hasServiceColumn
        ? [churchId, purpose, codes, String(expiresInHours), options.createdBy ?? null, serviceKey]
        : [churchId, purpose, codes, String(expiresInHours), options.createdBy ?? null],
    );
  } catch (error: unknown) {
    if ((error as { code?: string } | null)?.code === '23505') {
      throw new ChurchCodeIssueConflictError();
    }
    throw error;
  }

  if (inserted.length === 0) return null;
  await recordAuditBestEffort({
    actorId: options.createdBy ?? null,
    actorType: 'platform_admin',
    action: `church_${purpose}_code.bulk_issued`,
    entityType: 'church',
    entityId: churchId,
    ip,
    after: { purpose, count: inserted.length, maxUses: 1, expiresInHours, serviceKey },
  });
  return codes;
}

/**
 * Rotate exactly one active code by its server-side record ID. The old row is
 * revoked and the replacement inserted in one statement/transaction; expiry,
 * purpose, use limit, and accumulated usage are copied without alteration.
 */
export async function rotateChurchCodeById(
  codeId: string,
  ip?: string | null,
  options: RotateChurchCodeOptions = {},
): Promise<{ id: string; code: string; purpose: ChurchCodePurpose; churchName: string; expiresAt: Date | null; maxUses: number | null; usedCount: number } | null> {
  const target = await platformQueryOne<{ purpose: ChurchCodePurpose }>(
    `SELECT "purpose" FROM "church_codes" WHERE "id" = $1 AND "revoked" = false LIMIT 1`,
    [codeId],
  );
  if (!target) return null;
  if (target.purpose === 'class_leader') throw new ClassLeaderCodeManagementError();

  const readiness = await churchCodeSchemaReadiness();
  requireMigration(readiness.migration008Applied, '008');
  if (target.purpose === 'join') requireMigration(readiness.migration011Applied, '011');

  const code = generateChurchCode();
  const serviceColumn = readiness.serviceKeyPresent;
  const rotated = await platformQueryOne<{
    id: string;
    code: string;
    purpose: ChurchCodePurpose;
    churchName: string;
    oldCodePrefix: string;
    expiresAt: Date | null;
    maxUses: number | null;
    usedCount: number;
  }>(
    `WITH target AS (
       SELECT cc."id", cc."churchId", c."name" AS "churchName", cc."purpose",
              cc."expiresAt", cc."maxUses", cc."usedCount", cc."lastUsedAt",
              ${serviceColumn ? 'cc."serviceKey",' : ''}
              left(cc."code", 5) AS "oldCodePrefix"
       FROM "church_codes" cc
       JOIN "churches" c ON c."id" = cc."churchId"
       WHERE cc."id" = $1 AND cc."revoked" = false AND c."status" <> 'archived'
         AND (cc."expiresAt" IS NULL OR cc."expiresAt" > now())
         AND (cc."maxUses" IS NULL OR cc."usedCount" < cc."maxUses")
       FOR UPDATE OF cc
     ), revoked AS (
       UPDATE "church_codes" current
       SET "revoked" = true, "revokedAt" = now(), "updatedAt" = now()
       FROM target
       WHERE current."id" = target."id" AND current."revoked" = false
       RETURNING target."churchId", target."churchName", target."purpose",
                 target."expiresAt", target."maxUses", target."usedCount",
                 target."lastUsedAt", target."oldCodePrefix"
                 ${serviceColumn ? ', target."serviceKey"' : ''}
     ), inserted AS (
       INSERT INTO "church_codes"
         ("id", "churchId", "code", "purpose", "revoked", "expiresAt", "maxUses", "usedCount", "lastUsedAt", "createdBy"${serviceColumn ? ', "serviceKey"' : ''}, "createdAt", "updatedAt")
       SELECT uuid_generate_v4(), revoked."churchId", $2, revoked."purpose", false,
              revoked."expiresAt", revoked."maxUses", revoked."usedCount", revoked."lastUsedAt", $3${serviceColumn ? ', revoked."serviceKey"' : ''}, now(), now()
       FROM revoked
       RETURNING "id", "code", "purpose", "expiresAt", "maxUses", "usedCount"
     )
     SELECT inserted."id", inserted."code", inserted."purpose", revoked."churchName",
            revoked."oldCodePrefix", inserted."expiresAt", inserted."maxUses", inserted."usedCount"
     FROM inserted CROSS JOIN revoked`,
    [codeId, code, options.createdBy ?? null],
  );
  if (!rotated) return null;

  await recordAuditBestEffort({
    actorId: options.createdBy ?? null,
    actorType: 'platform_admin',
    action: rotated.purpose === 'join' ? 'church_join_code.rotated' : `church_${rotated.purpose}_code.rotated`,
    entityType: 'church_code',
    entityId: rotated.id,
    ip,
    before: { codePrefix: rotated.oldCodePrefix },
    after: { purpose: rotated.purpose, codePrefix: code.slice(0, 5), expiresAt: rotated.expiresAt, maxUses: rotated.maxUses, usedCount: rotated.usedCount },
  });
  return rotated;
}

/** Compatibility helper for callers that still address a church/purpose pair. */
export async function rotateChurchJoinCode(
  churchId: string,
  ip?: string | null,
  purpose: ChurchCodePurpose = 'join',
  options: RotateChurchCodeOptions = {},
): Promise<string | null> {
  const readiness = await churchCodeSchemaReadiness();
  requireMigration(readiness.migration008Applied, '008');
  if (purpose === 'join') requireMigration(readiness.migration011Applied, '011');
  else requireMigration(readiness.migration009Applied, '009');

  const active = await platformQueryOne<{ id: string }>(
    `SELECT cc."id" FROM "church_codes" cc
     JOIN "churches" c ON c."id" = cc."churchId"
     WHERE cc."churchId" = $1 AND cc."purpose" = $2 AND cc."revoked" = false
       AND c."status" <> 'archived'
       AND (cc."expiresAt" IS NULL OR cc."expiresAt" > now())
       AND (cc."maxUses" IS NULL OR cc."usedCount" < cc."maxUses")
     ORDER BY cc."createdAt" DESC, cc."id" DESC LIMIT 1`,
    [churchId, purpose],
  );
  if (active) {
    const rotated = await rotateChurchCodeById(active.id, ip, options);
    return rotated?.code ?? null;
  }
  return purpose === 'join'
    ? issueChurchJoinCode(churchId, options)
    : issueChurchInvitationCode(churchId, ip, purpose, options);
}

export async function revokeChurchCodeById(
  codeId: string,
  ip?: string | null,
  actorId?: string | null,
): Promise<boolean> {
  const readiness = await churchCodeSchemaReadiness();
  requireMigration(readiness.migration008Applied, '008');

  const revoked = await platformQueryOne<{
    id: string;
    churchId: string;
    purpose: ChurchCodePurpose;
    codePrefix: string;
  }>(
    `UPDATE "church_codes"
     SET "revoked" = true, "revokedAt" = COALESCE("revokedAt", now()), "updatedAt" = now()
     WHERE "id" = $1 AND "revoked" = false
     RETURNING "id", "churchId", "purpose", left("code", 5) AS "codePrefix"`,
    [codeId],
  );
  if (!revoked) return false;

  await recordAuditBestEffort({
    actorId: actorId ?? null,
    actorType: 'platform_admin',
    action: revoked.purpose === 'join' ? 'church_join_code.revoked' : `church_${revoked.purpose}_code.revoked`,
    entityType: 'church_code',
    entityId: revoked.id,
    ip,
    after: { churchId: revoked.churchId, purpose: revoked.purpose, codePrefix: revoked.codePrefix },
  });
  return true;
}

/** Compatibility helper; revokes one active code, never every code of a role. */
export async function revokeChurchJoinCode(
  churchId: string,
  ip?: string | null,
  purpose: ChurchCodePurpose = 'join',
  actorId?: string | null,
): Promise<boolean> {
  const readiness = await churchCodeSchemaReadiness();
  requireMigration(readiness.migration008Applied, '008');

  const active = await platformQueryOne<{ id: string }>(
    `SELECT cc."id" FROM "church_codes" cc
     JOIN "churches" c ON c."id" = cc."churchId"
     WHERE cc."churchId" = $1 AND cc."purpose" = $2 AND cc."revoked" = false
       AND c."status" <> 'archived'
       AND (cc."expiresAt" IS NULL OR cc."expiresAt" > now())
       AND (cc."maxUses" IS NULL OR cc."usedCount" < cc."maxUses")
     ORDER BY cc."createdAt" DESC, cc."id" DESC LIMIT 1`,
    [churchId, purpose],
  );
  return active ? revokeChurchCodeById(active.id, ip, actorId) : false;
}
