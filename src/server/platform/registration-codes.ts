import { platformQueryOne } from './db.ts';
import { churchCodeUsageAvailable } from './church-code-redemption.ts';

/**
 * A single public "join" screen accepts one registration code. The server, not
 * the client, decides which church and which role that code authorizes:
 *
 *   join         -> servant (reusable, church-scoped)
 *   class_leader -> class leader (single use, class-scoped)
 *   admin        -> administrator (single use)
 *   priest       -> priest (single use)
 *
 * Unknown, revoked, expired, exhausted, cross-tenant or inactive-church codes
 * all resolve to `null` so callers can return one indistinguishable error.
 */
export type RegistrationCodePurpose = 'join' | 'admin' | 'priest' | 'class_leader';
export type RegistrationRole = 'servant' | 'class_leader' | 'admin' | 'priest';

export const REGISTRATION_ROLE_BY_PURPOSE: Record<RegistrationCodePurpose, RegistrationRole> = {
  join: 'servant',
  class_leader: 'class_leader',
  admin: 'admin',
  priest: 'priest',
};

export interface ResolvedRegistrationCode {
  codeId: string;
  churchId: string;
  churchSlug: string;
  churchName: string;
  purpose: RegistrationCodePurpose;
  role: RegistrationRole;
  classId: string | null;
  className: string | null;
  /** Administrator code bound to one service; null keeps the legacy default. */
  serviceKey: string | null;
  maxUses: number | null;
  usedCount: number;
}

interface ClassLeaderCodeSupport {
  classLeaderCodes: boolean;
  serviceKeyColumn: boolean;
}

let supportPromise: Promise<ClassLeaderCodeSupport> | null = null;

export function resetRegistrationCodeSupportForTests(): void {
  supportPromise = null;
}

async function detectSupport(): Promise<ClassLeaderCodeSupport> {
  try {
    const row = await platformQueryOne<{
      classIdColumn: boolean;
      classNameColumn: boolean;
      purposeCheck: boolean;
      classScopeCheck: boolean;
      serviceKeyColumn: boolean;
    }>(
      `SELECT
         EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = current_schema()
             AND table_name = 'church_codes'
             AND column_name = 'classId'
         ) AS "classIdColumn",
         EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = current_schema()
             AND table_name = 'church_codes'
             AND column_name = 'className'
         ) AS "classNameColumn",
         EXISTS (
           SELECT 1 FROM pg_constraint
           WHERE conrelid = to_regclass('church_codes')
             AND conname = 'CHK_church_codes_purpose'
             AND pg_get_constraintdef(oid) LIKE '%class_leader%'
         ) AS "purposeCheck",
         EXISTS (
           SELECT 1 FROM pg_constraint
           WHERE conrelid = to_regclass('church_codes')
             AND conname = 'CHK_church_codes_class_scope'
         ) AS "classScopeCheck",
         EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = current_schema()
             AND table_name = 'church_codes'
             AND column_name = 'serviceKey'
         ) AS "serviceKeyColumn"`,
    );
    return {
      classLeaderCodes: Boolean(
        row?.classIdColumn && row.classNameColumn && row.purposeCheck && row.classScopeCheck,
      ),
      serviceKeyColumn: Boolean(row?.serviceKeyColumn),
    };
  } catch {
    return { classLeaderCodes: false, serviceKeyColumn: false };
  }
}

export function registrationCodeSchemaReadiness(): Promise<ClassLeaderCodeSupport> {
  if (!supportPromise) supportPromise = detectSupport();
  return supportPromise;
}

export async function classLeaderInvitationCodesAvailable(): Promise<boolean> {
  const [schema, usage] = await Promise.all([
    registrationCodeSchemaReadiness(),
    churchCodeUsageAvailable(),
  ]);
  return schema.classLeaderCodes && usage;
}

/**
 * Resolve a code without consuming it. Consumption remains a separate atomic
 * step so a registration that fails later can release the reservation.
 */
export async function resolveRegistrationCode(
  rawCode: string,
): Promise<ResolvedRegistrationCode | null> {
  const code = rawCode.trim();
  if (!code || code.length > 64) return null;

  const [support, usage] = await Promise.all([
    registrationCodeSchemaReadiness(),
    churchCodeUsageAvailable(),
  ]);
  const purposes: RegistrationCodePurpose[] = support.classLeaderCodes
    ? ['join', 'admin', 'priest', 'class_leader']
    : ['join', 'admin', 'priest'];

  const row = await platformQueryOne<{
    codeId: string;
    churchId: string;
    churchSlug: string;
    churchName: string;
    purpose: RegistrationCodePurpose;
    classId: string | null;
    className: string | null;
    serviceKey: string | null;
    maxUses: number | null;
    usedCount: number;
  }>(
    `SELECT cc."id" AS "codeId", cc."churchId",
            c."slug" AS "churchSlug", c."name" AS "churchName",
            cc."purpose" AS "purpose",
            ${support.classLeaderCodes ? 'cc."classId", cc."className"' : 'NULL::uuid AS "classId", NULL::text AS "className"'},
            ${support.serviceKeyColumn ? 'cc."serviceKey"' : 'NULL::text AS "serviceKey"'},
            ${usage ? 'cc."maxUses", cc."usedCount"' : 'NULL::integer AS "maxUses", 0::integer AS "usedCount"'}
     FROM "church_codes" cc
     JOIN "churches" c ON c."id" = cc."churchId"
     WHERE upper(cc."code") = upper($1)
       AND cc."purpose" = ANY($2::text[])
       AND cc."revoked" = false
       AND (cc."expiresAt" IS NULL OR cc."expiresAt" > now())
       ${usage ? 'AND (cc."maxUses" IS NULL OR cc."usedCount" < cc."maxUses")' : ''}
       AND (cc."purpose" = 'join' OR cc."expiresAt" IS NOT NULL)
       ${usage ? 'AND (cc."purpose" = \'join\' OR cc."maxUses" = 1)' : ''}
       ${support.classLeaderCodes ? 'AND (cc."purpose" <> \'class_leader\' OR cc."classId" IS NOT NULL)' : ''}
       AND c."status" = 'active'
     LIMIT 1`,
    [code, purposes],
  );

  if (!row) return null;

  const purpose = row.purpose;
  const role = REGISTRATION_ROLE_BY_PURPOSE[purpose];
  if (!role) return null;
  // A class-scoped invitation is unusable without its class.
  if (purpose === 'class_leader' && !row.classId) return null;

  return {
    codeId: row.codeId,
    churchId: row.churchId,
    churchSlug: row.churchSlug,
    churchName: row.churchName,
    purpose,
    role,
    classId: row.classId ?? null,
    className: row.className ?? null,
    serviceKey: row.serviceKey ?? null,
    maxUses: row.maxUses ?? null,
    usedCount: row.usedCount ?? 0,
  };
}

export function isRegistrationCodePurpose(value: unknown): value is RegistrationCodePurpose {
  return value === 'join' || value === 'admin' || value === 'priest' || value === 'class_leader';
}
