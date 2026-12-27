import { NextResponse, after } from 'next/server';
import { withResolvedTenant } from '@/src/server/tenant/route';
import { runWithTenant } from '@/src/server/tenant/context';
import { queryOne } from '@/src/server/db';
import { createOtp } from '@/src/server/otp';
import { isEmailDeliveryActive, sendOtpEmail } from '@/src/server/email';
import { jsonResponse } from '@/src/server/middleware';
import { getRequestIp, rateLimitedResponse, requireSameOrigin } from '@/src/server/security';
import { rateLimitDurable } from '@/src/server/rate-limit';
import { normalizeEmail } from '@/src/server/auth';
import { normalizePhone } from '@/app/lib/phone';

/**
 * Request a password-reset code.
 *
 * The church slug may travel in the body because the request can arrive on the
 * central domain. `withResolvedTenant` still lets the Host header win and
 * rejects a slug that contradicts it, so a client cannot reset a password in a
 * church it is not addressing.
 */
export async function POST(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  if (!isEmailDeliveryActive()) {
    return NextResponse.json(
      {
        code: 'EMAIL_DELIVERY_UNAVAILABLE',
        message: 'Password reset by email is unavailable until the official sender domain is configured.',
      },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const limit = await rateLimitDurable(`forgot:${getRequestIp(req)}`, 5, 15 * 60);
  if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);

  let body: {
    email?: unknown;
    phone?: unknown;
    church?: unknown;
    churchSlug?: unknown;
  } = {};
  try {
    body = await req.json();
  } catch {
    // Invalid JSON gets the same generic response as an unknown account.
  }

  const rawChurch =
    typeof body.church === 'string'
      ? body.church
      : typeof body.churchSlug === 'string'
        ? body.churchSlug
        : '';
  const explicitSlug = rawChurch.trim().toLowerCase() || null;

  return withResolvedTenant(req, explicitSlug, async (_req, tenant) => {
    try {
      const rawIdentifier = String(body.email || body.phone || '').trim();
      const identifier = rawIdentifier.includes('@')
        ? normalizeEmail(rawIdentifier)
        : normalizePhone(rawIdentifier) ?? rawIdentifier;

      if (identifier) {
        // Per-account durable cap across IPs: stops mail-bombing a victim inbox.
        const accountLimit = await rateLimitDurable(`forgot-account:${identifier}`, 3, 60 * 60);
        if (accountLimit.allowed) {
          const isEmail = identifier.includes('@');
          // Look up the account and send the code after the response is sent so
          // response timing cannot reveal whether the account exists.
          after(async () => {
            try {
              await runWithTenant(tenant, async () => {
                const user = await queryOne<{ id: string; email: string; name: string }>(
                  isEmail
                    ? `SELECT "id", "email", "name" FROM "users" WHERE lower("email") = $1 AND "isActive" = true LIMIT 1`
                    : `SELECT "id", "email", "name" FROM "users" WHERE "phone" IN ($1, $2) AND "isActive" = true ORDER BY ("phone" = $1) DESC LIMIT 1`,
                  isEmail ? [identifier] : [identifier, rawIdentifier],
                );

                if (user) {
                  const { code } = await createOtp(user.id, 'password_reset');
                  await sendOtpEmail(user.email, code);
                }
              });
            } catch (error) {
              console.warn(
                '[ForgotPassword] Process error:',
                error instanceof Error ? error.name : 'UnknownError',
              );
            }
          });
        }
      }
    } catch (error) {
      console.warn(
        '[ForgotPassword] Process error:',
        error instanceof Error ? error.name : 'UnknownError',
      );
    }

    return jsonResponse({
      message: 'إذا كان الحساب مسجلًا، فسيُرسل الرمز عند توفر خدمة البريد الإلكتروني.',
    });
  });
}
