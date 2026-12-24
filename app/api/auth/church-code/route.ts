import { NextResponse } from 'next/server';
import { resolveRegistrationCode } from '@/src/server/platform/registration-codes';
import { getRequestIp } from '@/src/server/security';
import { rateLimitDurable } from '@/src/server/rate-limit';

const NO_STORE = { 'Cache-Control': 'no-store, private, max-age=0', Pragma: 'no-cache' };

/**
 * Validate one registration code for the public join/registration flow.
 *
 * The server resolves the code's purpose, church, and authorized role. Only the
 * church identity and the role the code grants are returned; the code itself is
 * never echoed, and the client can never request a different role.
 */
export async function POST(req: Request) {
  const ip = getRequestIp(req);
  const limit = await rateLimitDurable(`church-code-lookup:${ip}`, 20, 60 * 60);
  if (!limit.allowed) {
    return NextResponse.json(
      { message: 'محاولات كثيرة. حاول مرة أخرى بعد قليل.' },
      { status: 429, headers: NO_STORE },
    );
  }

  let body: { code?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ message: 'بيانات غير صالحة' }, { status: 400, headers: NO_STORE });
  }

  const code = typeof body.code === 'string' ? body.code.trim() : '';
  if (!code || code.length > 64) {
    return NextResponse.json(
      { message: 'رمز التسجيل مطلوب' },
      { status: 400, headers: NO_STORE },
    );
  }

  let resolved;
  try {
    resolved = await resolveRegistrationCode(code);
  } catch (error) {
    console.error(
      '[ChurchCodeLookup] platform query failed:',
      error instanceof Error ? error.name : 'UnknownError',
    );
    return NextResponse.json(
      {
        message: 'تعذر التحقق من رمز الكنيسة الآن. حاول مرة أخرى لاحقًا.',
        code: 'CHURCH_CODE_LOOKUP_UNAVAILABLE',
      },
      { status: 503, headers: NO_STORE },
    );
  }

  if (!resolved) {
    return NextResponse.json(
      { message: 'رمز التسجيل غير صالح أو منتهي الصلاحية أو تم استخدامه' },
      { status: 404, headers: NO_STORE },
    );
  }

  return NextResponse.json(
    {
      church: { id: resolved.churchId, slug: resolved.churchSlug, name: resolved.churchName },
      registration: {
        purpose: resolved.purpose,
        role: resolved.role,
        className: resolved.purpose === 'class_leader' ? resolved.className : null,
        // An administrator code is bound to one service (legacy codes belong to
        // Sunday school). Priest codes are church-wide, so they carry none.
        serviceKey:
          resolved.purpose === 'admin' ? resolved.serviceKey ?? 'sunday_school' : null,
      },
    },
    { headers: NO_STORE },
  );
}
