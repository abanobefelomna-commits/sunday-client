import { platformQuery, platformQueryOne } from './db.ts';
import { generateChurchCode } from './churches.ts';
import { recordPlatformAudit } from './audit.ts';
import {
  classLeaderInvitationCodesAvailable,
  registrationCodeSchemaReadiness,
} from './registration-codes.ts';

export class ClassLeaderInvitationUnavailableError extends Error {
  readonly code = 'CLASS_LEADER_INVITATION_UNAVAILABLE';
}

export interface ClassLeaderInvitation {
  codeId: string;
  classId: string;
  className: string;
  codePrefix: string;
  expiresAt: Date | null;
  createdAt: Date;
  status: 'active' | 'used' | 'expired' | 'revoked';
  maxUses: number;
  usedCount: number;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validateExpiryHours(raw: number | undefined): number {
  const hours = raw ?? 24;
  if (!Number.isFinite(hours) || hours < 1 || hours > 720) {
    throw new RangeError('Class Leader invitation expiry must be from 1 to 720 hours.');
  }
  return Math.floor(hours);
}

function auditBestEffort(input: Parameters<typeof recordPlatformAudit>[0]): Promise<void> {
  return recordPlatformAudit(input).catch((error: unknown) => {
    console.error(
      '[class-leader-invitation] audit write failed:',
      error instanceof Error ? error.name : 'UnknownError',
    );
  });
}

/** Class-scoped invitation history for one active church. */
export async function listClassLeaderInvitations(
  churchId: string,
): Promise<ClassLeaderInvitation[]> {
  if (!(await classLeaderInvitationCodesAvailable())) return [];
  return platformQuery<ClassLeaderInvitation>(
    `SELECT cc."id" AS "codeId", cc."classId", COALESCE(cc."className", '') AS "className",
            left(cc."code", 5) AS "codePrefix", cc."expiresAt", cc."createdAt",
            cc."maxUses", cc."usedCount",
            CASE
              WHEN cc."maxUses" IS NOT NULL AND cc."usedCount" >= cc."maxUses" THEN 'used'
              WHEN cc."revoked" = true THEN 'revoked'
              WHEN cc."expiresAt" IS NOT NULL AND cc."expiresAt" <= now() THEN 'expired'
              ELSE 'active'
            END AS "status"
     FROM "church_codes" cc
     JOIN "churches" c ON c."id" = cc."churchId"
     WHERE cc."churchId" = $1
       AND cc."purpose" = 'class_leader'
       AND c."status" = 'active'
     ORDER BY cc."createdAt" DESC, cc."id" DESC`,
    [churchId],
  );
}

/** Retrieve one valid, unused code for an authorized church manager. */
export async function getClassLeaderInvitationCode(input: {
  churchId: string;
  codeId: string;
}): Promise<{ codeId: string; className: string; code: string; expiresAt: Date | null } | null> {
  if (!(await classLeaderInvitationCodesAvailable())) return null;
  if (!UUID_PATTERN.test(input.churchId) || !UUID_PATTERN.test(input.codeId)) return null;

  return platformQueryOne(
    `SELECT cc."id" AS "codeId", COALESCE(cc."className", '') AS "className",
            cc."code", cc."expiresAt"
     FROM "church_codes" cc
     JOIN "churches" c ON c."id" = cc."churchId"
     WHERE cc."id" = $1 AND cc."churchId" = $2
       AND cc."purpose" = 'class_leader' AND cc."revoked" = false
       AND (cc."expiresAt" IS NULL OR cc."expiresAt" > now())
       AND (cc."maxUses" IS NULL OR cc."usedCount" < cc."maxUses")
       AND c."status" = 'active'
     LIMIT 1`,
    [input.codeId, input.churchId],
  );
}

/**
 * Issue exactly one single-use invitation for one class. The plaintext code is
 * returned to the authorized caller and stored only in the protected platform
 * code table so managers can retrieve it while valid. It is never written to
 * audit logs, notifications, or application logs.
 */
export async function issueClassLeaderInvitation(input: {
  churchId: string;
  classId: string;
  className: string;
  createdBy?: string | null;
  ip?: string | null;
  expiresInHours?: number;
}): Promise<{ codeId: string; code: string; expiresAt: Date; className: string }> {
  if (!(await classLeaderInvitationCodesAvailable())) {
    throw new ClassLeaderInvitationUnavailableError(
      'Platform migration 013 is required for Class Leader invitations.',
    );
  }
  if (!UUID_PATTERN.test(input.churchId) || !UUID_PATTERN.test(input.classId)) {
    throw new RangeError('Invalid church or class id.');
  }
  const className = input.className.trim().slice(0, 160);
  if (!className) throw new RangeError('A class name is required.');
  const expiresInHours = validateExpiryHours(input.expiresInHours);

  const code = generateChurchCode();
  const inserted = await platformQueryOne<{ id: string; expiresAt: Date }>(
    `INSERT INTO "church_codes"
       ("id", "churchId", "code", "purpose", "revoked", "expiresAt", "maxUses", "usedCount",
        "classId", "className", "createdBy", "createdAt", "updatedAt")
     SELECT uuid_generate_v4(), c."id", $2, 'class_leader', false,
            now() + ($3 || ' hours')::interval, 1, 0, $4, $5, $6, now(), now()
     FROM "churches" c
     WHERE c."id" = $1 AND c."status" = 'active'
     RETURNING "id", "expiresAt"`,
    [input.churchId, code, String(expiresInHours), input.classId, className, input.createdBy ?? null],
  );
  if (!inserted) throw new RangeError('The church is not active.');

  await auditBestEffort({
    // The issuer is a tenant user, not a platform admin, so it is recorded in
    // the payload rather than the platform-admin FK.
    actorId: null,
    actorType: 'system',
    action: 'church_class_leader_code.issued',
    entityType: 'church_code',
    entityId: inserted.id,
    ip: input.ip ?? null,
    after: {
      churchId: input.churchId,
      classId: input.classId,
      issuedByUserId: input.createdBy ?? null,
      maxUses: 1,
      expiresInHours,
    },
  });

  return { codeId: inserted.id, code, expiresAt: inserted.expiresAt, className };
}

/** Revoke one class invitation, scoped to its church. */
export async function revokeClassLeaderInvitation(input: {
  churchId: string;
  codeId: string;
  actorId?: string | null;
  ip?: string | null;
}): Promise<boolean> {
  if (!(await classLeaderInvitationCodesAvailable())) return false;
  if (!UUID_PATTERN.test(input.churchId) || !UUID_PATTERN.test(input.codeId)) return false;

  const revoked = await platformQueryOne<{ id: string; classId: string | null }>(
    `UPDATE "church_codes"
     SET "revoked" = true, "revokedAt" = COALESCE("revokedAt", now()), "updatedAt" = now()
     WHERE "id" = $1 AND "churchId" = $2 AND "purpose" = 'class_leader' AND "revoked" = false
     RETURNING "id", "classId"`,
    [input.codeId, input.churchId],
  );
  if (!revoked) return false;

  await auditBestEffort({
    actorId: null,
    actorType: 'system',
    action: 'church_class_leader_code.revoked',
    entityType: 'church_code',
    entityId: revoked.id,
    ip: input.ip ?? null,
    after: {
      churchId: input.churchId,
      classId: revoked.classId,
      revokedByUserId: input.actorId ?? null,
    },
  });
  return true;
}

export async function classLeaderInvitationSchemaReadiness() {
  return registrationCodeSchemaReadiness();
}
