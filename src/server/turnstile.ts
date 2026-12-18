/**
 * Server-side Cloudflare Turnstile CAPTCHA verification.
 *
 * CAPTCHA is enforced whenever `TURNSTILE_SECRET_KEY` is configured. When it
 * is not configured the check is skipped (public registration still has
 * durable rate limits and mandatory email verification) instead of making the
 * registration endpoint unavailable. A configured-but-rejected token always
 * fails closed.
 */

const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export type TurnstileResult =
  | { ok: true; skipped?: boolean }
  | {
      ok: false;
      code: 'CAPTCHA_REQUIRED' | 'CAPTCHA_FAILED' | 'CAPTCHA_UNAVAILABLE';
      status: 400 | 403 | 503;
      message: string;
    };

export function isTurnstileConfigured(): boolean {
  return Boolean(process.env.TURNSTILE_SECRET_KEY?.trim());
}

export async function verifyTurnstileToken(input: {
  token: unknown;
  ip?: string | null;
}): Promise<TurnstileResult> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) {
    return { ok: true, skipped: true };
  }

  const token = typeof input.token === 'string' ? input.token.trim() : '';
  if (!token || token.length > 4096) {
    return {
      ok: false,
      code: 'CAPTCHA_REQUIRED',
      status: 400,
      message: 'يرجى إكمال التحقق الأمني (CAPTCHA) أولًا.',
    };
  }

  try {
    const form = new URLSearchParams();
    form.set('secret', secret);
    form.set('response', token);
    if (input.ip && input.ip !== 'unknown') {
      form.set('remoteip', input.ip);
    }

    const res = await fetch(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      return {
        ok: false,
        code: 'CAPTCHA_UNAVAILABLE',
        status: 503,
        message: 'تعذر التحقق الأمني الآن. حاول مرة أخرى بعد قليل.',
      };
    }

    const payload = (await res.json()) as { success?: unknown };
    if (payload?.success === true) {
      return { ok: true };
    }

    return {
      ok: false,
      code: 'CAPTCHA_FAILED',
      status: 403,
      message: 'فشل التحقق الأمني. يرجى إعادة المحاولة.',
    };
  } catch (error) {
    console.warn(
      '[Turnstile] verification failed:',
      error instanceof Error ? error.name : 'UnknownError',
    );
    return {
      ok: false,
      code: 'CAPTCHA_UNAVAILABLE',
      status: 503,
      message: 'تعذر التحقق الأمني الآن. حاول مرة أخرى بعد قليل.',
    };
  }
}
