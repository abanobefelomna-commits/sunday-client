/**
 * Guards the very first Firebase identity link for a local account.
 *
 * Local registration does not require email verification, so an attacker can
 * register an account with someone else's address and a password they know.
 * When the real owner later signs in with a Firebase-verified email, the
 * address match would link the attacker's row to the owner's Firebase UID,
 * leaving the attacker's password valid.
 *
 * Before that first link, when the local email was never verified:
 *   1. revoke every outstanding refresh token for the user, and
 *   2. replace the password hash with a hash of random bytes nobody knows.
 *
 * Both writes run in one transaction. A verified local email, or a user that
 * is already linked, is never touched. The owner keeps access through Firebase
 * or through the password-reset flow.
 *
 * The module has no imports so it can be exercised in unit tests with injected
 * dependencies.
 */

export interface FirstLinkStatement {
  text: string;
  params?: unknown[];
}

export interface FirstLinkInput {
  userId: string;
  churchId: string;
  /** Verification state stored on the local account, not from Firebase. */
  localEmailVerified: boolean;
  /** Verification state asserted by the verified Firebase ID token. */
  firebaseEmailVerified: boolean;
}

export interface FirstLinkDeps {
  transaction: (statements: FirstLinkStatement[]) => Promise<unknown>;
  hashPassword: (plain: string) => Promise<string>;
  /** Cryptographically random, never persisted in plain text. */
  randomSecret: () => string;
}

export interface FirstLinkResult {
  neutralized: boolean;
}

/** Revoke all refresh tokens and poison the password in one transaction. */
export async function secureFirstFirebaseLink(
  input: FirstLinkInput,
  deps: FirstLinkDeps,
): Promise<FirstLinkResult> {
  if (input.localEmailVerified) return { neutralized: false };

  const hash = await deps.hashPassword(deps.randomSecret());

  const statements: FirstLinkStatement[] = [
    {
      text: `UPDATE "refresh_tokens" SET "revokedAt" = now()
             WHERE "userId" = $1 AND "churchId" = $2 AND "revokedAt" IS NULL`,
      params: [input.userId, input.churchId],
    },
    {
      text: `UPDATE "users" SET "password" = $2, "updatedAt" = now()
             WHERE "id" = $1`,
      params: [input.userId, hash],
    },
  ];

  // The verified token is the only source of truth for verification state, so
  // record it in the same transaction that secures the account.
  if (input.firebaseEmailVerified) {
    statements.push({
      text: `UPDATE "users" SET "emailVerified" = true, "updatedAt" = now()
             WHERE "id" = $1`,
      params: [input.userId],
    });
  }

  await deps.transaction(statements);
  return { neutralized: true };
}
