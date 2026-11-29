import { randomBytes } from 'node:crypto';
import { getFirebaseAdminAuth } from './admin';

const IDENTITY_TOOLKIT_URL =
  'https://identitytoolkit.googleapis.com/v1/accounts';

export class FirebaseAuthEmailError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'FirebaseAuthEmailError';
    this.code = code;
  }
}

function firebaseApiKey(): string {
  return process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim() || '';
}

async function postFirebaseAuth<T>(
  method: 'sendOobCode' | 'resetPassword' | 'signInWithPassword',
  body: Record<string, unknown>,
): Promise<T> {
  const apiKey = firebaseApiKey();
  if (!apiKey) {
    throw new FirebaseAuthEmailError(
      'FIREBASE_API_KEY_MISSING',
      'Firebase Auth email actions are not configured.',
    );
  }

  const response = await fetch(`${IDENTITY_TOOLKIT_URL}:${method}?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  const result = (await response.json().catch(() => ({}))) as {
    error?: { message?: string };
  } & T;

  if (!response.ok) {
    const code =
      result.error?.message?.split(':', 1)[0]?.trim() ||
      `HTTP_${response.status}`;
    throw new FirebaseAuthEmailError(code, 'Firebase Auth email action failed.');
  }

  return result;
}

async function ensureFirebaseUser(email: string): Promise<void> {
  const auth = getFirebaseAdminAuth();
  try {
    await auth.getUserByEmail(email);
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code !== 'auth/user-not-found') throw error;

    try {
      await auth.createUser({
        email,
        password: randomBytes(32).toString('base64url'),
        emailVerified: false,
        disabled: false,
      });
    } catch (createError) {
      if ((createError as { code?: string })?.code !== 'auth/email-already-exists') {
        throw createError;
      }
      await auth.getUserByEmail(email);
    }
  }
}

export async function sendFirebasePasswordResetEmail(input: {
  email: string;
  continueUrl: string;
}): Promise<void> {
  await ensureFirebaseUser(input.email);
  const payload = {
    requestType: 'PASSWORD_RESET',
    email: input.email,
    continueUrl: input.continueUrl,
    canHandleCodeInApp: false,
  };

  try {
    await postFirebaseAuth('sendOobCode', payload);
  } catch (error) {
    if (!(error instanceof FirebaseAuthEmailError) || error.code !== 'EMAIL_NOT_FOUND') {
      throw error;
    }
    await ensureFirebaseUser(input.email);
    await postFirebaseAuth('sendOobCode', payload);
  }
}

export async function completeFirebasePasswordReset(input: {
  oobCode: string;
  newPassword: string;
}): Promise<{ email: string }> {
  const result = await postFirebaseAuth<{ email?: string }>('resetPassword', {
    oobCode: input.oobCode,
    newPassword: input.newPassword,
  });
  if (!result.email) {
    throw new FirebaseAuthEmailError(
      'EMAIL_MISSING',
      'Firebase did not return the reset account email.',
    );
  }
  return { email: result.email };
}

export async function verifyFirebasePassword(input: {
  email: string;
  password: string;
}): Promise<{ email: string }> {
  // This proves the Firebase reset completed; the returned token is discarded
  // and is never used to create an application session.
  const result = await postFirebaseAuth<{
    email?: string;
    idToken?: string;
    refreshToken?: string;
  }>('signInWithPassword', {
    email: input.email,
    password: input.password,
    returnSecureToken: true,
  });
  if (!result.email) {
    throw new FirebaseAuthEmailError(
      'EMAIL_MISSING',
      'Firebase did not return the authenticated account email.',
    );
  }
  return { email: result.email };
}
