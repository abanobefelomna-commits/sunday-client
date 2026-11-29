import { SignJWT, jwtVerify } from 'jose';
import { createHash, randomUUID } from 'node:crypto';
import { query, queryOne } from './db';
import { getJwtSecret } from './platform/config';
import { normalizeEmail } from './auth';

const VERIFICATION_TOKEN_ISSUER = 'sunday-school-platform';
const VERIFICATION_TOKEN_AUDIENCE = 'sunday-school-email-verify';
const LINK_PURPOSE = 'email_verification_link';

export const EMAIL_VERIFICATION_TTL_MINUTES = Number(
  process.env.EMAIL_VERIFICATION_TTL_MINUTES || 60,
);

export interface EmailVerificationPayload {
  userId: string;
  email: string;
  churchId: string;
  jti: string;
}

export interface EmailVerificationDbAdapter {
  query: typeof query;
  queryOne: typeof queryOne;
}

function hashJti(jti: string): string {
  return createHash('sha256').update(jti).digest('hex');
}

export async function createEmailVerificationToken(
  input: { userId: string; email: string; churchId: string; ttlMinutes?: number },
  db: EmailVerificationDbAdapter = { query, queryOne },
): Promise<{ token: string; expiresAt: Date }> {
  const email = normalizeEmail(input.email);
  const jti = randomUUID();
  const ttlMinutes = Math.max(1, input.ttlMinutes ?? EMAIL_VERIFICATION_TTL_MINUTES);
  const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);

  // Invalidate previous unused verification link tokens for this user
  await db.query(
    `UPDATE "otp_codes" SET "consumedAt" = now()
     WHERE "userId" = $1 AND "purpose" = $2 AND "consumedAt" IS NULL`,
    [input.userId, LINK_PURPOSE],
  );

  await db.query(
    `INSERT INTO "otp_codes" ("id", "userId", "purpose", "codeHash", "expiresAt", "attempts", "createdAt")
     VALUES (uuid_generate_v4(), $1, $2, $3, $4, 0, now())`,
    [input.userId, LINK_PURPOSE, hashJti(jti), expiresAt],
  );

  const token = await new SignJWT({
    email,
    tid: input.churchId,
    purpose: 'email_verification',
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(VERIFICATION_TOKEN_ISSUER)
    .setAudience(VERIFICATION_TOKEN_AUDIENCE)
    .setSubject(input.userId)
    .setJti(jti)
    .setIssuedAt()
    .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
    .sign(getJwtSecret());

  return { token, expiresAt };
}

export async function verifyEmailVerificationToken(
  rawToken: string,
  expectedChurchId: string,
  db: EmailVerificationDbAdapter = { query, queryOne },
): Promise<
  | { valid: true; userId: string; email: string; churchId: string }
  | { valid: false; reason: 'invalid' | 'expired' | 'wrong_tenant' | 'already_used' }
> {
  const token = typeof rawToken === 'string' ? rawToken.trim() : '';
  if (!token || token.length > 2048) {
    return { valid: false, reason: 'invalid' };
  }

  let payload: Record<string, unknown>;
  try {
    const verified = await jwtVerify(token, getJwtSecret(), {
      issuer: VERIFICATION_TOKEN_ISSUER,
      audience: VERIFICATION_TOKEN_AUDIENCE,
    });
    payload = verified.payload as Record<string, unknown>;
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === 'ERR_JWT_EXPIRED') {
      return { valid: false, reason: 'expired' };
    }
    return { valid: false, reason: 'invalid' };
  }

  const userId = typeof payload.sub === 'string' ? payload.sub : '';
  const email = typeof payload.email === 'string' ? normalizeEmail(payload.email) : '';
  const churchId = typeof payload.tid === 'string' ? payload.tid : '';
  const jti = typeof payload.jti === 'string' ? payload.jti : '';

  if (!userId || !email || !churchId || !jti || payload.purpose !== 'email_verification') {
    return { valid: false, reason: 'invalid' };
  }

  if (churchId !== expectedChurchId) {
    return { valid: false, reason: 'wrong_tenant' };
  }

  // Consume single-use token atomically
  const consumed = await db.queryOne<{ id: string }>(
    `UPDATE "otp_codes"
     SET "consumedAt" = now()
     WHERE "userId" = $1
       AND "purpose" = $2
       AND "codeHash" = $3
       AND "consumedAt" IS NULL
       AND "expiresAt" > now()
     RETURNING "id"`,
    [userId, LINK_PURPOSE, hashJti(jti)],
  );

  if (!consumed) {
    return { valid: false, reason: 'already_used' };
  }

  return { valid: true, userId, email, churchId };
}

export function buildVerificationLink(
  origin: string,
  token: string,
  churchSlug?: string | null,
): string {
  const url = new URL('/verify-email', origin);
  url.searchParams.set('token', token);
  if (churchSlug) {
    url.searchParams.set('church', churchSlug);
  }
  return url.toString();
}
