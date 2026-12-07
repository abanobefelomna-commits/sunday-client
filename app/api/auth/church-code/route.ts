import { NextResponse } from 'next/server';
import { platformQueryOne } from '@/src/server/platform/db';
import { churchCodeUsageAvailable } from '@/src/server/platform/church-code-redemption';
import { getRequestIp, rateLimit } from '@/src/server/security';

/**
 * Validate a church invitation code for the public registration flow.
 * Only the church name and slug are returned. The code itself is never
 * echoed back, and no administrative information is exposed.
 */
export async function POST(req: Request) {
  const ip = getRequestIp(req);
  const limit = rateLimit(`church-code-lookup:${ip}`, 20, 60 * 60);
  if (!limit.allowed) {
    return NextResponse.json(
      { message: 'محاولات كثيرة. حاول مرة أخرى بعد قليل.' },
      { status: 429 },
    );
  }

  let body: { code?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ message: 'بيانات غير صالحة' }, { status: 400 });
  }

  const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
  if (!code) {
    return NextResponse.json({ message: 'رمز دعوة الكنيسة مطلوب' }, { status: 400 });
  }

  let row: { id: string; slug: string; name: string } | null;
  try {
    const usage = await churchCodeUsageAvailable();
    row = await platformQueryOne(
      `SELECT c."id", c."slug", c."name"
       FROM "church_codes" cc
       JOIN "churches" c ON c."id" = cc."churchId"
       WHERE upper(cc."code") = upper($1)
         AND cc."purpose" = 'join'
         AND cc."revoked" = false
         AND (cc."expiresAt" IS NULL OR cc."expiresAt" > now())
         ${usage ? 'AND (cc."maxUses" IS NULL OR cc."usedCount" < cc."maxUses")' : ''}
         AND c."status" = 'active'
       LIMIT 1`,
      [code],
    );
  } catch (error) {
    console.error(
      '[ChurchCodeLookup] platform query failed:',
      error instanceof Error ? error.name : 'UnknownError',
    );
    return NextResponse.json(
      { message: 'تعذر التحقق من رمز الكنيسة الآن. حاول مرة أخرى لاحقًا.', code: 'CHURCH_CODE_LOOKUP_UNAVAILABLE' },
      { status: 503 },
    );
  }

  if (!row) {
    return NextResponse.json(
      { message: 'رمز دعوة الكنيسة غير صالح أو منتهي الصلاحية' },
      { status: 404 },
    );
  }

  return NextResponse.json({ church: { id: row.id, slug: row.slug, name: row.name } });
}
