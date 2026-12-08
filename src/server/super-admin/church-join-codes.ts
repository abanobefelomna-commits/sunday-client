import { generateChurchCode } from '../platform/churches.ts';
import { platformQuery, platformTransaction } from '../platform/db.ts';
import { recordPlatformAudit } from '../platform/audit.ts';

export type ChurchCodePurpose = 'join' | 'admin' | 'priest';
export type ManagedChurchCodeStatus = 'active' | 'used' | 'expired' | 'revoked' | 'missing';

export interface ChurchJoinCodeRecord {
  churchId: string;
  churchName: string;
  churchSlug: string;
  churchStatus: string;
  purpose: ChurchCodePurpose;
  /** A short identifying prefix only; the complete secret is returned once on rotation. */
  codePrefix: string | null;
  status: ManagedChurchCodeStatus;
  expiresAt: Date | null;
  createdAt: Date | null;
  lastUsedAt: Date | null;
  maxUses: number | null;
  usedCount: number;
  isExpired: boolean;
  activeCount?: number;
}

export interface RotateChurchCodeOptions {
  /** Invitation codes expire in 24 hours by default; Super Admin may choose longer. */
  expiresInHours?: number;
  /** Join codes default to 100 uses; role codes are always one-use. */
  maxUses?: number;
  createdBy?: string | null;
}

export class ChurchCodeMigrationRequiredError extends Error {
  code = 'CHURCH_CODE_MIGRATION_REQUIRED';
  constructor() {
    super('Platform migration 008 is required for expiring, usage-limited church codes.');
  }
}

let usageColumnsPromise: Promise<boolean> | null = null;

/** Migration 008 adds bounded-use fields and the redemption audit table. */
function hasUsageColumns(): Promise<boolean> {
  if (!usageColumnsPromise) {
    usageColumnsPromise = platformQuery<{ present: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = current_schema()
           AND table_name = 'church_codes' AND column_name = 'maxUses'
       ) AS present`,
    )
      .then((rows) => Boolean(rows[0]?.present))
      .catch(() => false);
  }
  return usageColumnsPromise;
}

export function resetChurchCodeUsageCacheForTests(): void {
  usageColumnsPromise = null;
}

export function churchCodeUsageMigrationApplied(): Promise<boolean> {
  return hasUsageColumns();
}

export async function listChurchJoinCodes(): Promise<ChurchJoinCodeRecord[]> {
  const usage = await hasUsageColumns();

  // Expiration is evaluated and recorded using PostgreSQL's clock. The
  // `revoked` bit remains reserved for an explicit revoke or one-time use.
  const expired = await platformQuery<{ id: string; churchId: string; purpose: string }>(
    `UPDATE "church_codes"
     SET "revokedAt" = COALESCE("revokedAt", now()), "updatedAt" = now()
     WHERE "revoked" = false AND "expiresAt" IS NOT NULL AND "expiresAt" <= now()
       AND "revokedAt" IS NULL
     RETURNING "id", "churchId", "purpose"`,
  ).catch(() => []);
  for (const code of expired) {
    await recordPlatformAudit({
      actorType: 'system',
      action: 'church_code.expired',
      entityType: 'church_code',
      entityId: code.id,
      after: { churchId: code.churchId, purpose: code.purpose },
    });
  }

  const rows = await platformQuery<ChurchJoinCodeRecord>(
    `SELECT c."id" AS "churchId", c."name" AS "churchName",
            c."slug" AS "churchSlug", c."status" AS "churchStatus",
            purposes."purpose",
            CASE WHEN cc."id" IS NULL THEN NULL ELSE left(cc."code", 5) END AS "codePrefix",
            cc."expiresAt", cc."createdAt"${usage ? ', cc."lastUsedAt", cc."maxUses", cc."usedCount"' : ', NULL::timestamptz AS "lastUsedAt", NULL::integer AS "maxUses", 0::integer AS "usedCount"'},
            CASE
              WHEN cc."id" IS NULL THEN 'missing'
              ${usage ? 'WHEN cc."maxUses" IS NOT NULL AND cc."usedCount" >= cc."maxUses" THEN \'used\'' : ''}
              ${usage ? 'WHEN cc."revoked" = true AND cc."usedCount" > 0 THEN \'used\'' : ''}
              WHEN cc."revoked" = true THEN 'revoked'
              WHEN cc."expiresAt" IS NOT NULL AND cc."expiresAt" <= now() THEN 'expired'
              ELSE 'active'
            END AS "status",
            (cc."expiresAt" IS NOT NULL AND cc."expiresAt" <= now()) AS "isExpired",
            COALESCE((
              SELECT COUNT(*)::integer
              FROM "church_codes" ac
              WHERE ac."churchId" = c."id"
                AND ac."purpose" = purposes."purpose"
                AND ac."revoked" = false
                AND (ac."expiresAt" IS NULL OR ac."expiresAt" > now())
                ${usage ? 'AND (ac."maxUses" IS NULL OR ac."usedCount" < ac."maxUses")' : ''}
            ), 0) AS "activeCount"
     FROM "churches" c
     CROSS JOIN (VALUES ('join'), ('admin'), ('priest')) AS purposes("purpose")
     LEFT JOIN LATERAL (
       SELECT "id", "code", "revoked", "expiresAt", "createdAt"${usage ? ', "lastUsedAt", "maxUses", "usedCount"' : ''}
       FROM "church_codes"
       WHERE "churchId" = c."id" AND "purpose" = purposes."purpose"
       ORDER BY "createdAt" DESC, "id" DESC
       LIMIT 1
     ) cc ON true
     WHERE c."status" <> 'archived'
     ORDER BY c."name", c."id", purposes."purpose"`,
  );

  return rows.map((row) => ({
    ...row,
    maxUses: row.maxUses ?? null,
    usedCount: row.usedCount ?? 0,
    isExpired: Boolean(row.isExpired),
  }));
}

export async function rotateChurchJoinCode(
  churchId: string,
  ip?: string | null,
  purpose: ChurchCodePurpose = 'join',
  options: RotateChurchCodeOptions = {},
): Promise<string | null> {
  if (!(await hasUsageColumns())) throw new ChurchCodeMigrationRequiredError();

  const rawHours = options.expiresInHours ?? 24;
  if (!Number.isFinite(rawHours) || rawHours < 1 || rawHours > 8760) {
    throw new RangeError('Church invitation expiry must be from 1 to 8760 hours.');
  }
  const expiresInHours = Math.floor(rawHours);
  const maxUses = purpose === 'join'
    ? Math.max(1, Math.min(10_000, Math.floor(options.maxUses ?? 100)))
    : 1;
  const code = generateChurchCode();

  const [, , insertedRows] = await platformTransaction<{ id: string; code: string }>([
    {
      text: `SELECT "id" FROM "churches"
             WHERE "id" = $1 AND "status" <> 'archived'
             FOR UPDATE`,
      params: [churchId],
    },
    {
      text: `UPDATE "church_codes"
             SET "revoked" = true, "revokedAt" = COALESCE("revokedAt", now()), "updatedAt" = now()
             WHERE "churchId" = $1 AND "purpose" = $2 AND "revoked" = false
               AND EXISTS (
                 SELECT 1 FROM "churches" c
                 WHERE c."id" = $1 AND c."status" <> 'archived'
               )`,
      params: [churchId, purpose],
    },
    {
      text: `INSERT INTO "church_codes"
               ("id", "churchId", "code", "purpose", "revoked", "expiresAt", "maxUses", "usedCount", "createdBy", "createdAt", "updatedAt")
             SELECT uuid_generate_v4(), c."id", $3, $2, false,
                    now() + ($4 || ' hours')::interval, $5, 0, $6, now(), now()
             FROM "churches" c
             WHERE c."id" = $1 AND c."status" <> 'archived'
             RETURNING "id", "code"`,
      params: [churchId, purpose, code, String(expiresInHours), maxUses, options.createdBy ?? null],
    },
  ]);
  const inserted = insertedRows?.[0];
  if (!inserted) return null;

  await recordPlatformAudit({
    actorId: options.createdBy ?? null,
    actorType: 'platform_admin',
    action: purpose === 'join' ? 'church_join_code.rotated' : `church_${purpose}_code.rotated`,
    entityType: 'church',
    entityId: churchId,
    ip,
    after: { purpose, maxUses, expiresInHours },
  });
  return inserted.code;
}

/**
 * Issue an additional active invitation code (e.g., for onboarding multiple
 * administrators or multiple priests concurrently with 24h single-use codes)
 * without revoking other still-valid invitations.
 */
export async function issueChurchInvitationCode(
  churchId: string,
  ip?: string | null,
  purpose: ChurchCodePurpose = 'join',
  options: RotateChurchCodeOptions = {},
): Promise<string | null> {
  if (!(await hasUsageColumns())) throw new ChurchCodeMigrationRequiredError();

  const rawHours = options.expiresInHours ?? 24;
  if (!Number.isFinite(rawHours) || rawHours < 1 || rawHours > 8760) {
    throw new RangeError('Church invitation expiry must be from 1 to 8760 hours.');
  }
  const expiresInHours = Math.floor(rawHours);
  const maxUses = purpose === 'join'
    ? Math.max(1, Math.min(10_000, Math.floor(options.maxUses ?? 100)))
    : 1;
  const code = generateChurchCode();

  let insertedRows: Array<{ id: string; code: string }> | undefined;
  try {
    const [, rows] = await platformTransaction<{ id: string; code: string }>([
      {
        text: `SELECT "id" FROM "churches"
               WHERE "id" = $1 AND "status" <> 'archived'
               FOR UPDATE`,
        params: [churchId],
      },
      {
        text: `INSERT INTO "church_codes"
                 ("id", "churchId", "code", "purpose", "revoked", "expiresAt", "maxUses", "usedCount", "createdBy", "createdAt", "updatedAt")
               SELECT uuid_generate_v4(), c."id", $3, $2, false,
                      now() + ($4 || ' hours')::interval, $5, 0, $6, now(), now()
               FROM "churches" c
               WHERE c."id" = $1 AND c."status" <> 'archived'
               RETURNING "id", "code"`,
        params: [churchId, purpose, code, String(expiresInHours), maxUses, options.createdBy ?? null],
      },
    ]);
    insertedRows = rows;
  } catch (error: unknown) {
    const pgCode = typeof error === 'object' && error !== null && 'code' in error ? String((error as { code?: unknown }).code) : '';
    if (pgCode === '23505') {
      return rotateChurchJoinCode(churchId, ip, purpose, options);
    }
    throw error;
  }

  const inserted = insertedRows?.[0];
  if (!inserted) return null;

  await recordPlatformAudit({
    actorId: options.createdBy ?? null,
    actorType: 'platform_admin',
    action: `church_${purpose}_code.issued`,
    entityType: 'church',
    entityId: churchId,
    ip,
    after: { purpose, maxUses, expiresInHours },
  });
  return inserted.code;
}

export async function revokeChurchJoinCode(
  churchId: string,
  ip?: string | null,
  purpose: ChurchCodePurpose = 'join',
  actorId?: string | null,
): Promise<boolean> {
  const [rows] = await platformQuery<{ id: string }>(
    `UPDATE "church_codes"
     SET "revoked" = true, "revokedAt" = COALESCE("revokedAt", now()), "updatedAt" = now()
     WHERE "churchId" = $1 AND "purpose" = $2 AND "revoked" = false
       AND EXISTS (
         SELECT 1 FROM "churches" c
         WHERE c."id" = $1 AND c."status" <> 'archived'
       )
     RETURNING "id"`,
    [churchId, purpose],
  );
  if (!rows) return false;

  await recordPlatformAudit({
    actorId: actorId ?? null,
    actorType: 'platform_admin',
    action: purpose === 'join' ? 'church_join_code.revoked' : `church_${purpose}_code.revoked`,
    entityType: 'church_code',
    entityId: rows.id,
    ip,
    after: { churchId, purpose },
  });
  return true;
}
