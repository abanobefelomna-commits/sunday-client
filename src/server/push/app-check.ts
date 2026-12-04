import { isFirebaseAdminConfigured } from '../firebase/admin-config';

/**
 * Opt-in App Check enforcement.
 *
 * App Check proves the request came from *our* app instance; it never proves
 * *who* the user is. Authentication (`getAuthUser`) and access control remain
 * mandatory on every protected route — App Check only adds a device/app
 * attestation layer in front of the selected routes.
 *
 * Rollout is deliberately gradual: with FIREBASE_APP_CHECK_ENFORCED unset the
 * verifier is a no-op, so enabling the client SDK can never lock anyone out.
 * When enabled it fails closed: a missing, malformed or unverifiable token is
 * rejected, and an unconfigured Admin SDK returns 503 instead of allowing the
 * request.
 */
export function isAppCheckEnforced(): boolean {
  return process.env.FIREBASE_APP_CHECK_ENFORCED === 'true';
}

export interface AppCheckResult {
  ok: boolean;
  status?: number;
  code?: string;
}

export type AppCheckVerifier = (token: string) => Promise<unknown>;

function defaultVerifier(): AppCheckVerifier {
  return async (token) => {
    // Lazy: never load the Admin SDK unless App Check enforcement is on.
    const { getFirebaseAdminAppCheck } = await import('../firebase/admin');
    return (await getFirebaseAdminAppCheck()).verifyToken(token);
  };
}

export async function verifyAppCheckRequest(
  req: Request,
  verifyToken?: AppCheckVerifier,
): Promise<AppCheckResult> {
  if (!isAppCheckEnforced()) return { ok: true };

  const token = (req.headers.get('x-firebase-appcheck') || '').trim();
  if (!token || token.length > 4096) {
    return { ok: false, status: 401, code: 'APP_CHECK_REQUIRED' };
  }

  // Fail closed: enforcement without credentials would otherwise silently
  // degrade into no enforcement at all.
  if (!verifyToken && !isFirebaseAdminConfigured()) {
    return { ok: false, status: 503, code: 'APP_CHECK_NOT_CONFIGURED' };
  }

  try {
    await (verifyToken ?? defaultVerifier())(token);
    return { ok: true };
  } catch {
    return { ok: false, status: 401, code: 'APP_CHECK_INVALID' };
  }
}
