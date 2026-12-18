import { NextResponse } from 'next/server';
import { requireSuperAdmin, applySuperAdminRefreshCookies } from '@/src/server/super-admin/guard';
import {
  listChurchCreationCodes,
  createChurchCreationCode,
} from '@/src/server/super-admin/codes';
import { getRequestIp, requireSameOrigin } from '@/src/server/security';

export async function GET(req: Request) {
  const { errorResponse, auth } = await requireSuperAdmin(req);
  if (errorResponse) return errorResponse;

  try {
    const codes = await listChurchCreationCodes();
    const res = NextResponse.json(
      { data: codes },
      { headers: { 'Cache-Control': 'no-store' } },
    );
    return applySuperAdminRefreshCookies(res, auth.newTokens);
  } catch (error: unknown) {
    console.error('List creation codes error:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { message: 'فشل جلب رموز إنشاء الكنائس', code: 'LIST_CODES_FAILED' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function POST(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  const { errorResponse, auth } = await requireSuperAdmin(req);
  if (errorResponse) return errorResponse;

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json(
      { message: 'بيانات إنشاء الرمز غير صالحة', code: 'INVALID_REQUEST' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return NextResponse.json(
      { message: 'بيانات إنشاء الرمز غير صالحة', code: 'INVALID_REQUEST' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const body = rawBody as { note?: unknown; maxUses?: unknown; expiresInDays?: unknown };
  const maxUses = body.maxUses === undefined ? 1 : Number(body.maxUses);
  const expiresInDays = body.expiresInDays === undefined ? 30 : Number(body.expiresInDays);
  if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 100) {
    return NextResponse.json(
      { message: 'عدد مرات الاستخدام يجب أن يكون بين 1 و100', code: 'INVALID_MAX_USES' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  if (!Number.isFinite(expiresInDays) || expiresInDays < 1 || expiresInDays > 365) {
    return NextResponse.json(
      { message: 'مدة الصلاحية يجب أن تكون بين يوم واحد وسنة', code: 'INVALID_EXPIRY' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  if (body.note !== undefined && typeof body.note !== 'string') {
    return NextResponse.json(
      { message: 'وصف الرمز غير صالح', code: 'INVALID_NOTE' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const ip = getRequestIp(req);

  try {
    const code = await createChurchCreationCode({
      note: body.note as string | undefined,
      maxUses,
      expiresInDays,
      createdBy: auth.user?.sub ?? null,
      ip,
    });

    const res = NextResponse.json(
      {
        success: true,
        code: code.code, // Returned only this one time
        codePrefix: code.codePrefix,
        id: code.id,
        expiresAt: code.expiresAt,
        maxUses: code.maxUses,
        note: code.note,
        message: 'تم توليد رمز إنشاء الكنيسة بنجاح. احفظ هذا الرمز الآن.',
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );

    return applySuperAdminRefreshCookies(res, auth.newTokens);
  } catch (error: unknown) {
    console.error('Create creation code error:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { message: 'تعذر توليد رمز إنشاء الكنيسة', code: 'CREATE_CODE_FAILED' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
