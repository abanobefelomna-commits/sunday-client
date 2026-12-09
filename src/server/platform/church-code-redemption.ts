import { platformQuery, platformQueryOne } from './db.ts';
import { hashIp, sha256Hex } from './crypto.ts';

/**
 * Redemption of church invitation / role codes.
 *
 * Rules enforced here, in one place:
 *   - The code must belong to the given church (never cross-church).
 *   - Expiry is evaluated by the database clock (`now()`), not the client's.
 *   - Consumption is atomic: a single UPDATE ... WHERE "revoked" = false
 *     (and, when migration 008 is applied, usedCount < maxUses) means two
 *     concurrent registrations can never both redeem a single-use code.
 *   - Every attempt is written to `church_code_redemptions` when that table
 *     exists. Only hashes of the actor's email/IP are stored, never the code.
 *
 * Migration 008 is optional at runtime: environments that have not applied it
 * keep the previous revoke-on-use behaviour and simply skip the usage columns
 * and the audit table. Nothing is silently dropped on an upgraded database.
 */

export type CodePurpose = 'join' | 'admin' | 'priest' | 'class_leader';

export type RedemptionOutcome =
  | { ok: true; codeId: string }
  | { ok: false; reason: 'invalid' | 'exhausted' | 'race' };

interface CodeCapabilities {
  usage: boolean;
  audit: boolean;
}

let capabilitiesPromise: Promise<CodeCapabilities> | null = null;

export function resetChurchCodeCapabilitiesForTests(): void {
  capabilitiesPromise = null;
}

async function detectCapabilities(): Promise<CodeCapabilities> {
  try {
    const row = await platformQueryOne<{ usage: boolean; audit: boolean }>(
      `SELECT
         EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = current_schema()
             AND table_name = 'church_codes' AND column_name = 'maxUses'
         ) AS usage,
         to_regclass('church_code_redemptions') IS NOT NULL AS audit`,
    );
    return { usage: Boolean(row?.usage), audit: Boolean(row?.audit) };
  } catch {
    return { usage: false, audit: false };
  }
}

function capabilities(): Promise<CodeCapabilities> {
  if (!capabilitiesPromise) capabilitiesPromise = detectCapabilities();
  return capabilitiesPromise;
}

export async function churchCodeUsageAvailable(): Promise<boolean> {
  return (await capabilities()).usage;
}

async function recordRedemption(input: {
  codeId: string;
  churchId: string;
  purpose: CodePurpose;
  email?: string | null;
  ip?: string | null;
  outcome: 'accepted' | 'rejected';
}): Promise<void> {
  const caps = await capabilities();
  if (!caps.audit) return;
  try {
    await platformQuery(
      `INSERT INTO "church_code_redemptions"
         ("codeId", "churchId", "purpose", "actorEmailHash", "ipHash", "outcome")
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        input.codeId,
        input.churchId,
        input.purpose,
        input.email ? sha256Hex(input.email.trim().toLowerCase()) : null,
        hashIp(input.ip ?? null),
        input.outcome,
      ],
    );
  } catch (error) {
    // Audit is valuable but must not turn a valid registration into a failure.
    console.error(
      '[church-code] redemption audit skipped:',
      error instanceof Error ? error.name : 'UnknownError',
    );
  }
}

/**
 * Consume a role code (admin/priest) atomically.
 *
 * Returns false when the code no longer matches an active, unexpired code for
 * this church, which includes the case where another request consumed it first.
 */
export async function consumeChurchRoleCode(input: {
  codeId: string;
  churchId: string;
  purpose: Exclude<CodePurpose, 'join'>;
  email?: string | null;
  ip?: string | null;
}): Promise<boolean> {
  const caps = await capabilities();

  const where = caps.usage
    ? `"id" = $1 AND "churchId" = $2 AND "purpose" = $3
       AND "revoked" = false
       AND ("expiresAt" IS NULL OR "expiresAt" > now())
       AND ("maxUses" IS NULL OR "usedCount" < "maxUses")`
    : `"id" = $1 AND "churchId" = $2 AND "purpose" = $3
       AND "revoked" = false
       AND ("expiresAt" IS NULL OR "expiresAt" > now())`;

  const setClause = caps.usage
    ? `"usedCount" = "usedCount" + 1,
       "lastUsedAt" = now(),
       "revoked" = true,
       "revokedAt" = now(),
       "updatedAt" = now()`
    : `"revoked" = true, "updatedAt" = now()`;

  const consumed = await platformQueryOne<{ id: string }>(
    `UPDATE "church_codes" SET ${setClause}
     WHERE ${where}
     RETURNING "id"`,
    [input.codeId, input.churchId, input.purpose],
  );

  if (!consumed) {
    await recordRedemption({
      codeId: input.codeId,
      churchId: input.churchId,
      purpose: input.purpose,
      email: input.email,
      ip: input.ip,
      outcome: 'rejected',
    });
    return false;
  }

  await recordRedemption({
    codeId: input.codeId,
    churchId: input.churchId,
    purpose: input.purpose,
    email: input.email,
    ip: input.ip,
    outcome: 'accepted',
  });
  return true;
}

/**
 * Atomically consume one available servant invitation use. `churchId` is part
 * of the predicate so a valid code can never be redeemed against another
 * tenant. Legacy schemas still validate expiry with PostgreSQL's clock.
 */
export async function consumeChurchJoinCode(input: {
  codeId: string;
  churchId: string;
  email?: string | null;
  ip?: string | null;
}): Promise<boolean> {
  const caps = await capabilities();
  const update = caps.usage
    ? `UPDATE "church_codes"
       SET "usedCount" = "usedCount" + 1, "lastUsedAt" = now(), "updatedAt" = now()
       WHERE "id" = $1 AND "churchId" = $2 AND "purpose" = 'join'
         AND "revoked" = false
         AND ("expiresAt" IS NULL OR "expiresAt" > now())
         AND ("maxUses" IS NULL OR "usedCount" < "maxUses")
       RETURNING "id"`
    : `UPDATE "church_codes"
       SET "updatedAt" = "updatedAt"
       WHERE "id" = $1 AND "churchId" = $2 AND "purpose" = 'join'
         AND "revoked" = false
         AND ("expiresAt" IS NULL OR "expiresAt" > now())
       RETURNING "id"`;
  const consumed = await platformQueryOne<{ id: string }>(update, [input.codeId, input.churchId]);
  if (!consumed) {
    await recordRedemption({
      codeId: input.codeId,
      churchId: input.churchId,
      purpose: 'join',
      email: input.email,
      ip: input.ip,
      outcome: 'rejected',
    });
    return false;
  }
  await recordRedemption({
    codeId: input.codeId,
    churchId: input.churchId,
    purpose: 'join',
    email: input.email,
    ip: input.ip,
    outcome: 'accepted',
  });
  return true;
}

/** Return one reserved join-code use if a later tenant registration step rolls back. */
export async function releaseChurchJoinCode(input: {
  codeId: string;
  churchId: string;
}): Promise<void> {
  if (!(await capabilities()).usage) return;
  try {
    await platformQuery(
      `UPDATE "church_codes"
       SET "usedCount" = GREATEST("usedCount" - 1, 0), "updatedAt" = now()
       WHERE "id" = $1 AND "churchId" = $2 AND "purpose" = 'join' AND "usedCount" > 0`,
      [input.codeId, input.churchId],
    );
  } catch (error) {
    console.error('[church-code] join release failed:', error instanceof Error ? error.name : 'UnknownError');
  }
}

/**
 * Release a role code after a later step failed.
 *
 * Only used when the account could not be created at all. It restores the
 * previous state so the same single-use code can be retried; an accepted audit
 * row remains, which is accurate (the code was consumed and then released).
 */
export async function releaseChurchRoleCode(input: {
  codeId: string;
  churchId: string;
  purpose: Exclude<CodePurpose, 'join'>;
}): Promise<void> {
  const caps = await capabilities();
  try {
    if (caps.usage) {
      await platformQuery(
        `UPDATE "church_codes"
         SET "revoked" = false,
             "usedCount" = GREATEST("usedCount" - 1, 0),
             "revokedAt" = NULL,
             "updatedAt" = now()
         WHERE "id" = $1 AND "churchId" = $2 AND "purpose" = $3`,
        [input.codeId, input.churchId, input.purpose],
      );
    } else {
      await platformQuery(
        `UPDATE "church_codes" SET "revoked" = false, "updatedAt" = now()
         WHERE "id" = $1 AND "churchId" = $2 AND "purpose" = $3`,
        [input.codeId, input.churchId, input.purpose],
      );
    }
  } catch (error) {
    console.error(
      '[church-code] release failed:',
      error instanceof Error ? error.name : 'UnknownError',
    );
  }
}

export function isCodePurpose(value: unknown): value is CodePurpose {
  return value === 'join' || value === 'admin' || value === 'priest' || value === 'class_leader';
}

export type { RedemptionOutcome as ChurchCodeRedemptionOutcome };
