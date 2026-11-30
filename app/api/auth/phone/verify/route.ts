import { NextResponse } from 'next/server';
import { isFirebaseAuthEnabled } from '@/src/lib/firebase/config';
import { verifyFirebaseIdToken } from '@/src/server/firebase/verify';
import {
  badRequest,
  getAuthUser,
  jsonResponse,
  unauthorized,
} from '@/src/server/middleware';
import { withTenant } from '@/src/server/tenant/route';
import {
  rateLimit,
  rateLimitedResponse,
  requireSameOrigin,
} from '@/src/server/security';
import { markPhoneVerified } from '@/src/server/phone-verification';
import { claimPendingClassLeadership } from '@/src/server/class-leader';

/**
 * Prove ownership of the phone number already stored on the account.
 *
 * The caller must hold an app session: the number is never used to find the
 * account, so a verified phone can never be used to sign in, to attach another
 * credential, or to reach a different church. The endpoint only flips
 * `phoneVerified` after Firebase proves the number and it matches the stored one.
 * It issues no cookie and no token.
 */
async function POSTHandler(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  // The endpoint exists only where Firebase identity is switched on. Enabling
  // the phone provider stays a deliberate console decision.
  if (!isFirebaseAuthEnabled()) {
    return NextResponse.json(
      {
        error: 'phone_verification_disabled',
        message: 'تحقق الهاتف غير مفعّل في هذا النشر.',
      },
      { status: 404 },
    );
  }

  const auth = await getAuthUser(req);
  if (!auth) return unauthorized();

  const limit = rateLimit(`phone-verify:${auth.sub}`, 5, 15 * 60);
  if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);

  let body: { idToken?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return badRequest('بيانات غير صالحة');
  }

  const idToken = typeof body.idToken === 'string' ? body.idToken.trim() : '';
  if (!idToken) return badRequest('رمز Firebase مطلوب');

  let firebaseUser: Awaited<ReturnType<typeof verifyFirebaseIdToken>>;
  try {
    firebaseUser = await verifyFirebaseIdToken(idToken);
  } catch {
    return unauthorized('انتهت صلاحية جلسة Firebase. أعد المحاولة.');
  }

  // Only a token minted by the phone provider proves a number. An email or
  // anonymous token must never be accepted here.
  if (firebaseUser.signInProvider !== 'phone' || !firebaseUser.phoneNumber) {
    return badRequest('تحقق من رقم الهاتف برمز الرسالة أولًا.');
  }

  try {
    const outcome = await markPhoneVerified({
      userId: auth.sub,
      firebaseUid: firebaseUser.uid,
      verifiedE164: firebaseUser.phoneNumber,
    });

    if (outcome === 'mismatch') {
      return badRequest('الرقم الذي تم التحقق منه لا يطابق الرقم المسجل في هذا الحساب.');
    }

    // Verification stands even if the class slot is no longer free.
    await claimPendingClassLeadership(auth.sub).catch((error) => {
      console.warn(
        '[phone-verify] leadership claim skipped:',
        error instanceof Error ? error.name : 'UnknownError',
      );
    });

    return jsonResponse({ phoneVerified: true, alreadyVerified: outcome === 'already' });
  } catch (error) {
    // A unique-index collision means this Firebase phone identity already
    // verified another account. Never reveal which one.
    console.error(
      '[phone-verify] failed:',
      error instanceof Error ? error.name : 'UnknownError',
    );
    return NextResponse.json(
      {
        error: 'phone_verification_conflict',
        message: 'تعذر ربط هذا الرقم بالحساب. تواصل مع مسؤول الكنيسة.',
      },
      { status: 409 },
    );
  }
}

export const POST = withTenant(POSTHandler);
