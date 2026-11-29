import { createHash, randomUUID } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { query } from '../db';
import { getJwtSecret } from '../platform/config';
import { normalizeEmail } from '../auth';

const TOKEN_ISSUER = 'sunday-school-platform';
const TOKEN_AUDIENCE = 'sunday-school-firebase-password-reset';
const TOKEN_PURPOSE = 'firebase_password_reset';
export const FIREBASE_PASSWORD_RESET_TTL_MINUTES = 60;

export interface FirebasePasswordResetState {
  userId: string;
  email: string;
  churchId: string;
  jti: string;
}

function hashJti(jti: string): string {
  return createHash('sha256').update(jti).digest('hex');
}

export async function createFirebasePasswordResetState(input: {
  userId: string;
  email: string;
  churchId: string;
}): Promise<{ token: string; expiresAt: Date; tokenHash: string }> {
  const jti = randomUUID();
  const expiresAt = new Date(
    Date.now() + FIREBASE_PASSWORD_RESET_TTL_MINUTES * 60 * 1000,
  );

  await query(
    `UPDATE "otp_codes" SET "consumedAt" = now()
     WHERE "userId" = $1 AND "purpose" = $2 AND "consumedAt" IS NULL`,
    [input.userId, TOKEN_PURPOSE],
  );
  await query(
    `INSERT INTO "otp_codes" ("id", "userId", "purpose", "codeHash", "expiresAt", "attempts", "createdAt")
     VALUES (uuid_generate_v4(), $1, $2, $3, $4, 0, now())`,
    [input.userId, TOKEN_PURPOSE, hashJti(jti), expiresAt],
  );

  const token = await new SignJWT({
    email: normalizeEmail(input.email),
    tid: input.churchId,
    purpose: TOKEN_PURPOSE,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(TOKEN_ISSUER)
    .setAudience(TOKEN_AUDIENCE)
    .setSubject(input.userId)
    .setJti(jti)
    .setIssuedAt()
    .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
    .sign(getJwtSecret());

  return { token, expiresAt, tokenHash: hashJti(jti) };
}

export async function verifyFirebasePasswordResetState(
  rawToken: string,
  expectedChurchId: string,
): Promise<
  | { valid: true; state: FirebasePasswordResetState }
  | { valid: false; reason: 'invalid' | 'expired' | 'wrong_tenant' }
> {
  const token = typeof rawToken === 'string' ? rawToken.trim() : '';
  if (!token || token.length > 2048) return { valid: false, reason: 'invalid' };

  let payload: Record<string, unknown>;
  try {
    const verified = await jwtVerify(token, getJwtSecret(), {
      issuer: TOKEN_ISSUER,
      audience: TOKEN_AUDIENCE,
    });
    payload = verified.payload;
  } catch (error) {
    const code = (error as { code?: string })?.code;
    return {
      valid: false,
      reason: code === 'ERR_JWT_EXPIRED' ? 'expired' : 'invalid',
    };
  }

  const state: FirebasePasswordResetState = {
    userId: typeof payload.sub === 'string' ? payload.sub : '',
    email: typeof payload.email === 'string' ? normalizeEmail(payload.email) : '',
    churchId: typeof payload.tid === 'string' ? payload.tid : '',
    jti: typeof payload.jti === 'string' ? payload.jti : '',
  };
  if (
    !state.userId ||
    !state.email ||
    !state.churchId ||
    !state.jti ||
    payload.purpose !== TOKEN_PURPOSE
  ) {
    return { valid: false, reason: 'invalid' };
  }
  if (state.churchId !== expectedChurchId) {
    return { valid: false, reason: 'wrong_tenant' };
  }

  return { valid: true, state };
}

export function firebasePasswordResetStateHash(jti: string): string {
  return hashJti(jti);
}
