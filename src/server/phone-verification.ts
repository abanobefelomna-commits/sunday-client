import { queryOne } from './db';

/**
 * Phone ownership verification.
 *
 * A verified phone is proof of control of a number only. It never issues a
 * session, never marks the email as verified and never changes the church the
 * account belongs to. The account is always found from the authenticated app
 * session, never from the number itself.
 */

/** Digits only, so formatting (spaces, dashes, "+20") cannot change the match. */
export function phoneDigits(value: string | null | undefined): string {
  return (value || '').replace(/\D/g, '');
}

/**
 * Compare the number stored on the account with the E.164 number Firebase
 * proved. Local numbers are stored with a national trunk zero ("01012345678")
 * while Firebase returns "+201012345678", so a leading trunk digit and a short
 * country prefix are tolerated — nothing more.
 */
export function phonesMatch(
  stored: string | null | undefined,
  verifiedE164: string | null | undefined,
): boolean {
  const local = phoneDigits(stored);
  const remote = phoneDigits(verifiedE164);
  if (local.length < 8 || remote.length < 8) return false;
  if (local === remote) return true;

  const withoutTrunk = local.startsWith('0') ? local.slice(1) : local;
  if (withoutTrunk.length < 8) return false;
  if (remote.endsWith(withoutTrunk) && remote.length - withoutTrunk.length <= 3) return true;

  const withoutIntlPrefix = local.startsWith('00') ? local.slice(2) : local;
  return withoutIntlPrefix === remote;
}

export type PhoneVerificationOutcome = 'verified' | 'already' | 'mismatch';

/**
 * Mark the account's own number as verified. The update only ever touches the
 * phone columns of the authenticated user, and only when the stored number is
 * the one Firebase proved.
 */
export async function markPhoneVerified(input: {
  userId: string;
  firebaseUid: string;
  verifiedE164: string;
}): Promise<PhoneVerificationOutcome> {
  const row = await queryOne<{ phone: string; phoneVerified: boolean }>(
    `SELECT "phone", "phoneVerified" FROM "users" WHERE "id" = $1 LIMIT 1`,
    [input.userId],
  );
  if (!row || !phonesMatch(row.phone, input.verifiedE164)) return 'mismatch';
  if (row.phoneVerified) return 'already';

  const updated = await queryOne<{ id: string }>(
    `UPDATE "users"
     SET "phoneVerified" = true,
         "phoneVerifiedAt" = now(),
         "phoneFirebaseUid" = COALESCE("phoneFirebaseUid", $2),
         "updatedAt" = now()
     WHERE "id" = $1 AND "phone" = $3
     RETURNING "id"`,
    [input.userId, input.firebaseUid, row.phone],
  );

  return updated ? 'verified' : 'mismatch';
}
