import { platformQuery, platformQueryOne } from './db.ts';
import { recordPlatformAudit } from './audit.ts';

/**
 * Recoverable church archive ("delete" in the Super Admin dashboard).
 *
 * Archiving only changes `churches.status` to `archived`. That status is
 * already honoured everywhere: tenant sign-in is refused, the church is hidden
 * from lists, registration codes stop resolving, and the slug stays reserved.
 * The tenant database, its connection reference and every code row are left
 * untouched so the church can be restored.
 *
 * Permanent deletion of tenant data is deliberately NOT implemented here. It
 * requires a documented backup and a separate explicit approval.
 */

export class ChurchArchiveError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 400, code = 'CHURCH_ARCHIVE_INVALID') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Trim, Unicode-normalise and collapse whitespace before comparing names. */
export function normalizeConfirmationName(value: string): string {
  return value.normalize('NFC').replace(/\s+/g, ' ').trim();
}

/**
 * The operator must type the church name exactly (ignoring only surrounding
 * and repeated whitespace). Case is preserved: this is a deliberate friction.
 */
export function confirmationMatches(input: unknown, churchName: string): boolean {
  if (typeof input !== 'string') return false;
  const typed = normalizeConfirmationName(input);
  const expected = normalizeConfirmationName(churchName);
  return typed.length > 0 && typed === expected;
}

let archiveSchemaPromise: Promise<boolean> | null = null;

export function resetChurchArchiveSchemaForTests(): void {
  archiveSchemaPromise = null;
}

/** True once platform migration 020 has added the archive bookkeeping columns. */
export function churchArchiveSchemaReady(): Promise<boolean> {
  if (!archiveSchemaPromise) {
    archiveSchemaPromise = platformQueryOne<{ ready: boolean }>(
      `SELECT (
         SELECT COUNT(*) FROM information_schema.columns
         WHERE table_schema = current_schema()
           AND table_name = 'churches'
           AND column_name IN ('archivedAt', 'archivedBy', 'archiveReason', 'statusBeforeArchive')
       ) = 4 AS "ready"`,
    )
      .then((row) => Boolean(row?.ready))
      .catch(() => false);
  }
  return archiveSchemaPromise;
}

export interface ChurchArchiveImpact {
  church: { id: string; name: string; slug: string; status: string };
  /** Reasons that currently prevent archiving. Empty means it is allowed. */
  blockers: Array<{ code: string; message: string }>;
  canArchive: boolean;
  /** What the operator is told will change. Counts come from the platform DB only. */
  impact: {
    activeCodes: number;
    loginAccounts: number;
    tenantDataRetained: true;
    recoverable: true;
  };
}

interface ChurchRow {
  id: string;
  name: string;
  slug: string;
  status: string;
}

async function loadChurch(churchId: string): Promise<ChurchRow | null> {
  return platformQueryOne<ChurchRow>(
    `SELECT "id", "name", "slug", "status" FROM "churches" WHERE "id" = $1 LIMIT 1`,
    [churchId],
  );
}

async function sensitiveOperationRunning(churchId: string, status: string): Promise<boolean> {
  if (status === 'provisioning') return true;
  const job = await platformQueryOne<{ id: string }>(
    `SELECT "id" FROM "provisioning_jobs"
     WHERE "churchId" = $1 AND "status" IN ('queued', 'running')
     LIMIT 1`,
    [churchId],
  );
  return Boolean(job);
}

export async function describeChurchArchiveImpact(churchId: string): Promise<ChurchArchiveImpact> {
  const church = await loadChurch(churchId);
  if (!church) throw new ChurchArchiveError('الكنيسة غير موجودة.', 404, 'CHURCH_NOT_FOUND');

  const blockers: ChurchArchiveImpact['blockers'] = [];
  if (church.status === 'archived') {
    blockers.push({ code: 'ALREADY_ARCHIVED', message: 'الكنيسة محذوفة بالفعل.' });
  }
  if (await sensitiveOperationRunning(church.id, church.status)) {
    blockers.push({
      code: 'CHURCH_BUSY',
      message: 'هناك عملية تجهيز جارية لهذه الكنيسة. انتظر حتى تنتهي ثم أعد المحاولة.',
    });
  }

  const [codes, accounts] = await Promise.all([
    platformQueryOne<{ count: number }>(
      `SELECT COUNT(*)::int AS "count" FROM "church_codes"
       WHERE "churchId" = $1 AND "revoked" = false
         AND ("expiresAt" IS NULL OR "expiresAt" > now())`,
      [church.id],
    ),
    platformQueryOne<{ count: number }>(
      `SELECT COUNT(*)::int AS "count" FROM "user_memberships"
       WHERE "churchId" = $1 AND "isActive" = true`,
      [church.id],
    ).catch(() => null),
  ]);

  return {
    church,
    blockers,
    canArchive: blockers.length === 0,
    impact: {
      activeCodes: codes?.count ?? 0,
      loginAccounts: accounts?.count ?? 0,
      tenantDataRetained: true,
      recoverable: true,
    },
  };
}

function cleanReason(reason: unknown): string | null {
  if (typeof reason !== 'string') return null;
  const trimmed = reason.replace(/\s+/g, ' ').trim().slice(0, 500);
  return trimmed || null;
}

export async function archiveChurch(input: {
  churchId: string;
  confirmName: unknown;
  reason?: unknown;
  actorId: string | null;
  ip?: string | null;
}): Promise<{ churchId: string; slug: string; status: 'archived' }> {
  if (!(await churchArchiveSchemaReady())) {
    throw new ChurchArchiveError(
      'يجب تطبيق Platform Migration 020 قبل حذف الكنائس.',
      409,
      'CHURCH_ARCHIVE_MIGRATION_REQUIRED',
    );
  }

  const church = await loadChurch(input.churchId);
  if (!church) throw new ChurchArchiveError('الكنيسة غير موجودة.', 404, 'CHURCH_NOT_FOUND');
  if (church.status === 'archived') {
    throw new ChurchArchiveError('الكنيسة محذوفة بالفعل.', 409, 'ALREADY_ARCHIVED');
  }
  if (!confirmationMatches(input.confirmName, church.name)) {
    throw new ChurchArchiveError(
      'اسم الكنيسة المكتوب لا يطابق الاسم المسجّل.',
      400,
      'CONFIRMATION_MISMATCH',
    );
  }
  if (await sensitiveOperationRunning(church.id, church.status)) {
    throw new ChurchArchiveError(
      'هناك عملية تجهيز جارية لهذه الكنيسة، لا يمكن حذفها الآن.',
      409,
      'CHURCH_BUSY',
    );
  }

  const reason = cleanReason(input.reason);
  const updated = await platformQueryOne<{ id: string }>(
    `UPDATE "churches"
     SET "statusBeforeArchive" = "status",
         "status" = 'archived',
         "archivedAt" = now(),
         "archivedBy" = $2,
         "archiveReason" = $3,
         "updatedAt" = now()
     WHERE "id" = $1 AND "status" NOT IN ('archived', 'provisioning')
     RETURNING "id"`,
    [church.id, input.actorId, reason],
  );
  if (!updated) {
    throw new ChurchArchiveError(
      'تغيّرت حالة الكنيسة أثناء الطلب. حدّث الصفحة وحاول مرة أخرى.',
      409,
      'CHURCH_STATE_CHANGED',
    );
  }

  const { invalidateTenantCache } = await import('../tenant/resolve');
  invalidateTenantCache(church.id);
  const { invalidateEntitlementCache } = await import('./entitlements.ts');
  invalidateEntitlementCache(church.id);

  await recordPlatformAudit({
    actorId: input.actorId,
    actorType: 'platform_admin',
    action: 'church.archived',
    entityType: 'church',
    entityId: church.id,
    ip: input.ip ?? null,
    before: { status: church.status },
    after: { status: 'archived', slug: church.slug, reason, tenantDataRetained: true },
  });

  return { churchId: church.id, slug: church.slug, status: 'archived' };
}

export async function restoreArchivedChurch(input: {
  churchId: string;
  actorId: string | null;
  ip?: string | null;
}): Promise<{ churchId: string; status: 'active' | 'suspended' }> {
  if (!(await churchArchiveSchemaReady())) {
    throw new ChurchArchiveError(
      'يجب تطبيق Platform Migration 020 قبل استعادة الكنائس.',
      409,
      'CHURCH_ARCHIVE_MIGRATION_REQUIRED',
    );
  }

  const church = await platformQueryOne<ChurchRow & { statusBeforeArchive: string | null }>(
    `SELECT "id", "name", "slug", "status", "statusBeforeArchive"
     FROM "churches" WHERE "id" = $1 LIMIT 1`,
    [input.churchId],
  );
  if (!church) throw new ChurchArchiveError('الكنيسة غير موجودة.', 404, 'CHURCH_NOT_FOUND');
  if (church.status !== 'archived') {
    throw new ChurchArchiveError('الكنيسة ليست محذوفة.', 409, 'NOT_ARCHIVED');
  }

  // Only a church that was fully working returns to `active`. Anything else
  // comes back suspended so a Super Admin reviews it before it serves users.
  const restoredStatus: 'active' | 'suspended' =
    church.statusBeforeArchive === 'active' ? 'active' : 'suspended';

  let updated: { id: string } | null;
  try {
    updated = await platformQueryOne<{ id: string }>(
      `UPDATE "churches"
       SET "status" = $2,
           "suspendedAt" = CASE WHEN $2 = 'suspended' THEN COALESCE("suspendedAt", now()) ELSE NULL END,
           "archivedAt" = NULL,
           "archivedBy" = NULL,
           "archiveReason" = NULL,
           "statusBeforeArchive" = NULL,
           "updatedAt" = now()
       WHERE "id" = $1 AND "status" = 'archived'
       RETURNING "id"`,
      [church.id, restoredStatus],
    );
  } catch (error) {
    // Another church may have taken the name, contact email or domain while
    // this one was archived (those unique indexes ignore archived rows).
    if ((error as { code?: string } | null)?.code === '23505') {
      throw new ChurchArchiveError(
        'تعذرت الاستعادة لأن كنيسة أخرى تستخدم نفس الاسم أو البريد أو النطاق.',
        409,
        'RESTORE_CONFLICT',
      );
    }
    throw error;
  }
  if (!updated) {
    throw new ChurchArchiveError(
      'تغيّرت حالة الكنيسة أثناء الطلب. حدّث الصفحة وحاول مرة أخرى.',
      409,
      'CHURCH_STATE_CHANGED',
    );
  }

  const { invalidateTenantCache } = await import('../tenant/resolve');
  invalidateTenantCache(church.id);
  const { invalidateEntitlementCache } = await import('./entitlements.ts');
  invalidateEntitlementCache(church.id);

  await recordPlatformAudit({
    actorId: input.actorId,
    actorType: 'platform_admin',
    action: 'church.restored',
    entityType: 'church',
    entityId: church.id,
    ip: input.ip ?? null,
    before: { status: 'archived' },
    after: { status: restoredStatus, slug: church.slug },
  });

  return { churchId: church.id, status: restoredStatus };
}

export interface ArchivedChurchRow {
  id: string;
  name: string;
  slug: string;
  archivedAt: Date | null;
  archiveReason: string | null;
  statusBeforeArchive: string | null;
}

/** Archived churches for the restore list (never exposes connection data). */
export async function listArchivedChurches(): Promise<ArchivedChurchRow[]> {
  if (!(await churchArchiveSchemaReady())) return [];
  return platformQuery<ArchivedChurchRow>(
    `SELECT "id", "name", "slug", "archivedAt", "archiveReason", "statusBeforeArchive"
     FROM "churches"
     WHERE "status" = 'archived'
     ORDER BY "archivedAt" DESC NULLS LAST, "updatedAt" DESC
     LIMIT 200`,
  );
}
