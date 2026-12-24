import { randomBytes, randomUUID } from 'node:crypto';
import { platformQuery, platformQueryOne } from '../platform/db.ts';
import { safeEqual, sha256Hex } from '../platform/crypto.ts';
import { recordPlatformAudit } from '../platform/audit.ts';
import { decryptChurchCreationCode, encryptChurchCreationCode } from './code-crypto.ts';

export interface CreationCodeRecord {
  id: string;
  codePrefix: string;
  note: string | null;
  maxUses: number;
  usedCount: number;
  status: 'active' | 'used' | 'revoked' | 'expired' | 'depleted';
  expiresAt: Date | null;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  churchNames: string[];
  hasRecoverableCode: boolean;
}

export interface GeneratedCreationCode {
  id: string;
  code: string;
  codePrefix: string;
  expiresAt: Date | null;
  maxUses: number;
  note: string | null;
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

async function recordAuditBestEffort(input: Parameters<typeof recordPlatformAudit>[0]): Promise<void> {
  try {
    await recordPlatformAudit(input);
  } catch (error: unknown) {
    console.error(
      '[church-creation-code] audit write failed:',
      error instanceof Error ? error.name : 'UnknownError',
    );
  }
}

/** Generate a 130-bit church creation code. The raw code is shown only once. */
export function generateRawCreationCode(): string {
  const bytes = randomBytes(26);
  let result = '';
  for (let i = 0; i < 26; i += 1) {
    result += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return `CC-${result.slice(0, 4)}-${result.slice(4, 8)}-${result.slice(8, 12)}-${result.slice(12, 16)}-${result.slice(16, 20)}-${result.slice(20, 24)}-${result.slice(24)}`;
}

export function normalizeCreationCode(code: string): string {
  return code.trim().toUpperCase().replace(/\s+/g, '');
}

export function hashCreationCode(code: string): string {
  return sha256Hex(normalizeCreationCode(code));
}

/**
 * Generate a new church creation code.
 * The code keeps its SHA-256 verification hash and an authenticated encrypted
 * copy for authorized Super Admin retrieval.
 */
export async function createChurchCreationCode(options: {
  note?: string | null;
  maxUses?: number;
  expiresInDays?: number | null;
  expiresInHours?: number | null;
  createdBy?: string | null;
  ip?: string | null;
}): Promise<GeneratedCreationCode> {
  const rawCode = generateRawCreationCode();
  const codeHash = hashCreationCode(rawCode);
  const encryptedCode = encryptChurchCreationCode(rawCode);
  const codePrefix = rawCode.slice(0, 7); // e.g. "CC-7X9K"
  const maxUses = Math.max(1, Math.min(100, Number(options.maxUses || 1)));
  const note = options.note ? options.note.trim().slice(0, 255) : null;

  const durationHours = options.expiresInHours !== undefined
    ? Number(options.expiresInHours)
    : options.expiresInDays !== undefined && options.expiresInDays !== null
      ? Number(options.expiresInDays) * 24
      : 30 * 24;
  if (!Number.isFinite(durationHours) || durationHours < 1 || durationHours > 8760) {
    throw new RangeError('Church creation code expiry must be from 1 to 8760 hours.');
  }
  const expiresInHours = Math.floor(durationHours);

  const id = randomUUID();

  const inserted = await platformQueryOne<{ expiresAt: Date }>(
    `INSERT INTO "church_creation_codes"
       ("id", "codeHash", "encryptedCode", "codePrefix", "note", "maxUses", "usedCount", "status", "expiresAt", "createdBy", "createdAt", "updatedAt")
     VALUES ($1, $2, $3, $4, $5, $6, 0, 'active', now() + ($7 || ' hours')::interval, COALESCE($8, 'super_admin'), now(), now())
     RETURNING "expiresAt"`,
    [id, codeHash, encryptedCode, codePrefix, note, maxUses, String(expiresInHours), options.createdBy ?? null],
  );
  if (!inserted) throw new Error('CREATION_CODE_INSERT_FAILED');

  await recordAuditBestEffort({
    actorId: options.createdBy ?? null,
    actorType: 'platform_admin',
    action: 'church_creation_code.created',
    entityType: 'church_creation_code',
    entityId: id,
    ip: options.ip ?? null,
    after: { codePrefix, maxUses, note, expiresAt: inserted.expiresAt, expiresInHours },
  });

  return {
    id,
    code: rawCode,
    codePrefix,
    expiresAt: inserted.expiresAt,
    maxUses,
    note,
  };
}

/**
 * List existing creation codes.
 * NEVER returns the verification hash, ciphertext, or full plaintext code.
 */
export async function listChurchCreationCodes(): Promise<CreationCodeRecord[]> {
  const expired = await platformQuery<{ id: string; codePrefix: string }>(
    `UPDATE "church_creation_codes"
     SET "status" = 'expired', "updatedAt" = now()
     WHERE "status" = 'active' AND "expiresAt" IS NOT NULL AND "expiresAt" <= now()
     RETURNING "id", "codePrefix"`,
  );
  for (const row of expired) {
    await recordPlatformAudit({
      actorType: 'system',
      action: 'church_creation_code.expired',
      entityType: 'church_creation_code',
      entityId: row.id,
      after: { codePrefix: row.codePrefix },
    });
  }

  const rows = await platformQuery<CreationCodeRecord>(
    `SELECT cc."id", cc."codePrefix", cc."note", cc."maxUses", cc."usedCount", cc."status",
            cc."expiresAt", cc."revokedAt", cc."lastUsedAt", cc."createdAt", cc."updatedAt",
            (cc."encryptedCode" IS NOT NULL) AS "hasRecoverableCode",
            COALESCE((
              SELECT array_agg(c."name" ORDER BY c."createdAt", c."id")
              FROM "churches" c
              WHERE c."creationCodeId" = cc."id" AND c."status" <> 'archived'
            ), ARRAY[]::text[]) AS "churchNames"
     FROM "church_creation_codes" cc
     ORDER BY cc."createdAt" DESC`,
  );

  return rows.map((row) => row.status === 'depleted' ? { ...row, status: 'used' } : row);
}

/** Return one currently valid code to the authenticated Super Admin only. */
export async function getChurchCreationCodeForSuperAdmin(codeId: string): Promise<{
  id: string;
  code: string;
} | null> {
  const row = await platformQueryOne<{
    id: string;
    codeHash: string;
    encryptedCode: string | null;
  }>(
    `SELECT "id", "codeHash", "encryptedCode"
     FROM "church_creation_codes"
     WHERE "id" = $1 AND "status" = 'active' AND "revokedAt" IS NULL
       AND ("expiresAt" IS NULL OR "expiresAt" > now())
       AND "usedCount" < "maxUses"
     LIMIT 1`,
    [codeId],
  );
  if (!row?.encryptedCode) return null;

  const code = decryptChurchCreationCode(row.encryptedCode);
  if (!safeEqual(hashCreationCode(code), row.codeHash)) {
    throw new Error('Church creation code ciphertext does not match its verification hash.');
  }
  return { id: row.id, code };
}

/**
 * Revoke a church creation code immediately.
 */
export async function revokeChurchCreationCode(
  codeId: string,
  ip?: string | null,
  actorId?: string | null,
): Promise<boolean> {
  const updated = await platformQueryOne<{ id: string }>(
    `UPDATE "church_creation_codes"
     SET "status" = 'revoked', "revokedAt" = now(), "updatedAt" = now()
     WHERE "id" = $1 AND "status" <> 'revoked'
     RETURNING "id"`,
    [codeId],
  );

  if (updated) {
    await recordPlatformAudit({
      actorId: actorId ?? null,
      actorType: 'platform_admin',
      action: 'church_creation_code.revoked',
      entityType: 'church_creation_code',
      entityId: codeId,
      ip: ip ?? null,
    });
    return true;
  }
  return false;
}

/**
 * Rotate a church creation code:
 * Revokes the old code and generates a replacement with identical note & maxUses.
 */
export async function rotateChurchCreationCode(
  codeId: string,
  ip?: string | null,
  createdBy?: string | null,
): Promise<GeneratedCreationCode | null> {
  const rawCode = generateRawCreationCode();
  const encryptedCode = encryptChurchCreationCode(rawCode);
  const rotated = await platformQueryOne<{
    id: string;
    expiresAt: Date | null;
    note: string | null;
    maxUses: number;
    oldCodePrefix: string;
  }>(
    `WITH target AS (
       SELECT "id", "note", "maxUses", "usedCount", "expiresAt", "createdBy", "codePrefix"
       FROM "church_creation_codes"
       WHERE "id" = $1 AND "status" = 'active' AND "revokedAt" IS NULL
         AND ("expiresAt" IS NULL OR "expiresAt" > now())
         AND "usedCount" < "maxUses"
       FOR UPDATE
     ), revoked AS (
       UPDATE "church_creation_codes" current
       SET "status" = 'revoked', "revokedAt" = now(), "updatedAt" = now()
       FROM target
       WHERE current."id" = target."id" AND current."status" = 'active'
       RETURNING target."note", target."maxUses", target."usedCount", target."expiresAt",
                 target."createdBy", target."codePrefix" AS "oldCodePrefix"
     ), inserted AS (
       INSERT INTO "church_creation_codes"
         ("id", "codeHash", "encryptedCode", "codePrefix", "note", "maxUses", "usedCount", "status", "expiresAt", "createdBy", "createdAt", "updatedAt")
       SELECT $2, $3, $4, $5, revoked."note", revoked."maxUses", revoked."usedCount", 'active',
              revoked."expiresAt", COALESCE($6, revoked."createdBy"), now(), now()
       FROM revoked
       RETURNING "id", "expiresAt"
     )
     SELECT inserted."id", inserted."expiresAt", revoked."note", revoked."maxUses", revoked."oldCodePrefix"
     FROM inserted CROSS JOIN revoked`,
    [codeId, randomUUID(), hashCreationCode(rawCode), encryptedCode, rawCode.slice(0, 7), createdBy ?? null],
  );

  if (!rotated) return null;

  await recordAuditBestEffort({
    actorId: createdBy ?? null,
    actorType: 'platform_admin',
    action: 'church_creation_code.rotated',
    entityType: 'church_creation_code',
    entityId: rotated.id,
    ip: ip ?? null,
    before: { oldCodeId: codeId, oldPrefix: rotated.oldCodePrefix },
    after: { newCodeId: rotated.id, newPrefix: rawCode.slice(0, 7) },
  });

  return {
    id: rotated.id,
    code: rawCode,
    codePrefix: rawCode.slice(0, 7),
    expiresAt: rotated.expiresAt,
    maxUses: rotated.maxUses,
    note: rotated.note,
  };
}

/**
 * Validate and consume a church creation code during church registration.
 * Atomically checks validity and increments used count.
 */
export async function validateAndConsumeCreationCode(
  rawCode: string,
  churchId: string,
  creator: { name: string; email: string },
): Promise<{ codeId: string }> {
  const codeHash = hashCreationCode(rawCode);

  // Atomic conditional update to prevent race conditions
  const result = await platformQueryOne<{ id: string; usedCount: number; maxUses: number }>(
    `UPDATE "church_creation_codes"
     SET "usedCount" = "usedCount" + 1,
         "lastUsedAt" = now(),
         "status" = CASE WHEN "usedCount" + 1 >= "maxUses" THEN 'depleted' ELSE 'active' END,
         "updatedAt" = now()
     WHERE "codeHash" = $1
       AND "status" = 'active'
       AND "revokedAt" IS NULL
       AND ("expiresAt" IS NULL OR "expiresAt" > now())
       AND "usedCount" < "maxUses"
     RETURNING "id", "usedCount", "maxUses"`,
    [codeHash],
  );

  if (!result) {
    const error = new Error('رمز إنشاء الكنيسة غير صالح أو منتهي الصلاحية أو تم استنفاذ مرات استخدامه.');
    (error as Error & { status: number; code: string }).status = 403;
    (error as Error & { status: number; code: string }).code = 'INVALID_CREATION_CODE';
    throw error;
  }

  await recordPlatformAudit({
    actorType: 'public',
    action: 'church_creation_code.used',
    entityType: 'church_creation_code',
    entityId: result.id,
    after: { useNumber: result.usedCount, maxUses: result.maxUses, churchId },
  });

  // Associate church with code and creator
  await platformQuery(
    `UPDATE "churches"
     SET "creationCodeId" = $1,
         "creatorName" = $2,
         "creatorEmail" = $3,
         "updatedAt" = now()
     WHERE "id" = $4`,
    [result.id, creator.name, creator.email.toLowerCase(), churchId],
  );

  return { codeId: result.id };
}
