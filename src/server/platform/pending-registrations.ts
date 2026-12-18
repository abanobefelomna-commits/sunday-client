import { platformQuery, platformQueryOne } from './db.ts';
import { hashIp, randomToken, sha256Hex } from './crypto.ts';
import { getAppBaseUrl } from './config.ts';
import { recordPlatformAudit } from './audit.ts';
import { hashPassword } from '../auth.ts';
import { isEmailDeliveryActive, sendChurchRegistrationVerificationEmail } from '../email.ts';
import { rateLimitDurable } from '../rate-limit.ts';
import {
  RegistrationError,
  completeValidatedChurchRegistration,
  validateChurchRegistration,
  type ChurchRegistrationInput,
  type RegisteredChurch,
  type ValidatedChurchRegistration,
} from './churches.ts';

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,200}$/;

/** Verification link lifetime in minutes (clamped to a safe 15–240 window). */
export function getVerificationTtlMinutes(): number {
  const configured = Number(process.env.CHURCH_VERIFICATION_TTL_MINUTES || 60);
  if (!Number.isFinite(configured)) return 60;
  return Math.max(15, Math.min(240, Math.floor(configured)));
}

export interface PreparedChurchRegistration {
  pendingId: string;
  expiresAt: string;
  emailSent: boolean;
}

interface PendingRegistrationRow {
  id: string;
  slug: string;
  churchName: string;
  normalizedName: string;
  legalName: string | null;
  country: string | null;
  city: string | null;
  contactName: string;
  contactEmail: string | null;
  contactPhone: string | null;
  adminName: string;
  adminEmail: string;
  adminPhone: string;
  adminPasswordHash: string;
  creationCodeId: string;
  timezone: string;
  expiresAt: string | Date;
  verifiedAt: string | Date | null;
  consumedAt: string | Date | null;
}

const PENDING_COLUMNS = `"id", "slug", "churchName", "normalizedName", "legalName", "country",
  "city", "contactName", "contactEmail", "contactPhone", "adminName", "adminEmail",
  "adminPhone", "adminPasswordHash", "creationCodeId", "timezone", "expiresAt",
  "verifiedAt", "consumedAt"`;

function toIso(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : new Date().toISOString();
}

async function enforceRegistrationCaps(input: {
  adminEmail: string;
  adminPhone: string;
}): Promise<void> {
  const emailLimit = await rateLimitDurable(
    `church-registration-email:${input.adminEmail}`,
    3,
    24 * 60 * 60,
  );
  if (!emailLimit.allowed) {
    throw new RegistrationError(
      'تم تجاوز عدد محاولات التسجيل المسموح بها لهذا البريد. حاول مرة أخرى لاحقًا.',
      429,
      'REGISTRATION_RATE_LIMITED',
    );
  }
  const phoneLimit = await rateLimitDurable(
    `church-registration-phone:${input.adminPhone}`,
    5,
    24 * 60 * 60,
  );
  if (!phoneLimit.allowed) {
    throw new RegistrationError(
      'تم تجاوز عدد محاولات التسجيل المسموح بها لهذا الرقم. حاول مرة أخرى لاحقًا.',
      429,
      'REGISTRATION_RATE_LIMITED',
    );
  }
}

/**
 * Validate the public registration form and store it as a pending registration,
 * sending a single-use verification link to the administrator's email.
 *
 * The church, provisioning job and creation-code consumption are NOT created
 * here: ownership of the admin email must be proven first. The raw creation
 * code and raw verification token are never persisted.
 */
export async function prepareChurchRegistration(
  input: ChurchRegistrationInput,
): Promise<PreparedChurchRegistration> {
  const validated = await validateChurchRegistration(input);

  if (!isEmailDeliveryActive()) {
    throw new RegistrationError(
      'تعذر إرسال رسالة التحقق الآن. التسجيل غير متاح مؤقتًا.',
      503,
      'EMAIL_DELIVERY_UNAVAILABLE',
    );
  }
  const appBaseUrl = getAppBaseUrl();
  if (!appBaseUrl) {
    throw new RegistrationError(
      'تعذر إرسال رسالة التحقق الآن. التسجيل غير متاح مؤقتًا.',
      503,
      'APP_URL_NOT_CONFIGURED',
    );
  }

  await enforceRegistrationCaps({
    adminEmail: validated.adminEmail,
    adminPhone: validated.adminPhone,
  });

  const adminPasswordHash = await hashPassword(input.adminPassword);
  const token = randomToken(32);
  const tokenHash = sha256Hex(token);
  const ttlMinutes = getVerificationTtlMinutes();

  const pending = await platformQueryOne<{ id: string; expiresAt: string | Date }>(
    `INSERT INTO "pending_church_registrations"
       ("id", "tokenHash", "slug", "churchName", "normalizedName", "legalName", "country",
        "city", "contactName", "contactEmail", "contactPhone", "adminName", "adminEmail",
        "adminPhone", "adminPasswordHash", "creationCodeId", "timezone",
        "registrationIpHash", "expiresAt", "createdAt", "updatedAt")
     VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
             $15, $16, $17, now() + make_interval(secs => $18), now(), now())
     RETURNING "id", "expiresAt"`,
    [
      tokenHash,
      validated.slug,
      validated.churchName,
      validated.normalizedName,
      validated.legalName,
      validated.country,
      validated.city,
      validated.contactName,
      validated.contactEmail,
      validated.contactPhone,
      validated.adminName,
      validated.adminEmail,
      validated.adminPhone,
      adminPasswordHash,
      validated.creationCodeId,
      validated.timezone,
      hashIp(input.ip ?? null),
      ttlMinutes * 60,
    ],
  );
  if (!pending) throw new RegistrationError('تعذر حفظ طلب التسجيل. حاول مرة أخرى.', 503);

  const verificationLink = `${appBaseUrl}/register/church/verify?token=${encodeURIComponent(token)}`;
  const emailSent = await sendChurchRegistrationVerificationEmail({
    toEmail: validated.adminEmail,
    churchName: validated.churchName,
    verificationLink,
    ttlMinutes,
  });
  if (!emailSent) {
    // Do not leave an unreachable pending row behind.
    await platformQuery(
      `DELETE FROM "pending_church_registrations" WHERE "id" = $1 AND "consumedAt" IS NULL`,
      [pending.id],
    ).catch(() => undefined);
    throw new RegistrationError(
      'تعذر إرسال رسالة التحقق إلى بريدك الإلكتروني. حاول مرة أخرى بعد قليل.',
      503,
      'EMAIL_DELIVERY_FAILED',
    );
  }

  await recordPlatformAudit({
    actorType: 'public',
    action: 'church_registration.pending_created',
    entityType: 'pending_church_registration',
    entityId: pending.id,
    ip: input.ip ?? null,
    after: { slug: validated.slug, city: validated.city },
  });

  // Opportunistic cleanup of long-expired rows (they hold a password hash).
  if (Math.random() < 0.05) {
    void platformQuery(
      `DELETE FROM "pending_church_registrations"
       WHERE "expiresAt" < now() - interval '7 days'`,
    ).catch(() => undefined);
  }

  return {
    pendingId: pending.id,
    expiresAt: toIso(pending.expiresAt),
    emailSent: true,
  };
}

/**
 * Consume a verification token and, only then, create the church and its
 * provisioning job. The token is single-use and expiring.
 */
export async function verifyChurchRegistration(input: {
  token: string;
  ip?: string | null;
}): Promise<RegisteredChurch> {
  const token = typeof input.token === 'string' ? input.token.trim() : '';
  if (!TOKEN_PATTERN.test(token)) {
    throw new RegistrationError(
      'رابط التحقق غير صالح. اطلب رسالة تحقق جديدة.',
      400,
      'INVALID_VERIFICATION_TOKEN',
    );
  }

  const tokenHash = sha256Hex(token);
  const lookup = async (): Promise<PendingRegistrationRow | null> =>
    platformQueryOne<PendingRegistrationRow>(
      `SELECT ${PENDING_COLUMNS} FROM "pending_church_registrations"
       WHERE "tokenHash" = $1 LIMIT 1`,
      [tokenHash],
    );

  const row = await lookup();
  if (!row) {
    throw new RegistrationError(
      'رابط التحقق غير صالح. اطلب رسالة تحقق جديدة.',
      400,
      'INVALID_VERIFICATION_TOKEN',
    );
  }
  if (row.consumedAt) {
    throw new RegistrationError(
      'تم استخدام رابط التحقق هذا بالفعل.',
      409,
      'VERIFICATION_ALREADY_USED',
    );
  }
  if (new Date(row.expiresAt).getTime() <= Date.now()) {
    throw new RegistrationError(
      'انتهت صلاحية رابط التحقق. يرجى إعادة التسجيل لطلب رابط جديد.',
      410,
      'VERIFICATION_EXPIRED',
    );
  }

  // Claim the token atomically so concurrent clicks cannot create two churches.
  const claimed = await platformQueryOne<{ id: string }>(
    `UPDATE "pending_church_registrations"
     SET "verifiedAt" = now(), "updatedAt" = now()
     WHERE "id" = $1 AND "consumedAt" IS NULL AND "verifiedAt" IS NULL AND "expiresAt" > now()
     RETURNING "id"`,
    [row.id],
  );
  if (!claimed) {
    throw new RegistrationError(
      'جارٍ التحقق من هذا الرابط بالفعل. حاول مرة أخرى بعد قليل.',
      409,
      'VERIFICATION_IN_PROGRESS',
    );
  }

  const validated: ValidatedChurchRegistration = {
    slug: row.slug,
    churchName: row.churchName,
    normalizedName: row.normalizedName,
    legalName: row.legalName,
    country: row.country,
    city: row.city,
    contactName: row.contactName,
    contactEmail: row.contactEmail,
    contactPhone: row.contactPhone,
    timezone: row.timezone,
    adminName: row.adminName,
    adminEmail: row.adminEmail,
    adminPhone: row.adminPhone,
    creationCodeId: row.creationCodeId,
  };

  let result: RegisteredChurch;
  try {
    result = await completeValidatedChurchRegistration(validated, {
      adminPasswordHash: row.adminPasswordHash,
      ip: input.ip ?? null,
    });
  } catch (error) {
    // Release the claim so a retry is possible while the link is still valid
    // (e.g. the creation code was replenished or the DB blipped).
    await platformQuery(
      `UPDATE "pending_church_registrations"
       SET "verifiedAt" = NULL, "updatedAt" = now()
       WHERE "id" = $1 AND "consumedAt" IS NULL`,
      [row.id],
    ).catch(() => undefined);
    throw error;
  }

  await platformQuery(
    `UPDATE "pending_church_registrations"
     SET "consumedAt" = now(), "churchId" = $2, "jobId" = $3, "updatedAt" = now()
     WHERE "id" = $1`,
    [row.id, result.churchId, result.jobId],
  );

  await recordPlatformAudit({
    actorType: 'public',
    action: 'church_registration.verified',
    entityType: 'pending_church_registration',
    entityId: row.id,
    ip: input.ip ?? null,
    after: { churchId: result.churchId, jobId: result.jobId },
  });

  return result;
}
