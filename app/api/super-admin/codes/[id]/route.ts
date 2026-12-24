import { NextResponse } from 'next/server';
import { requireSuperAdmin, applySuperAdminRefreshCookies } from '@/src/server/super-admin/guard';
import {
  getChurchCreationCodeForSuperAdmin,
  revokeChurchCreationCode,
  rotateChurchCreationCode,
} from '@/src/server/super-admin/codes';
import { getRequestIp, requireSameOrigin } from '@/src/server/security';

type RouteContext = { params: Promise<{ id: string }> };
const PRIVATE_HEADERS = {
  'Cache-Control': 'no-store, private, max-age=0, must-revalidate',
  Pragma: 'no-cache',
  Vary: 'Cookie',
};
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function invalidCodeId() {
  return NextResponse.json({ code: 'INVALID_CODE_ID' }, { status: 400, headers: PRIVATE_HEADERS });
}

export async function GET(req: Request, context: RouteContext) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  const { errorResponse, auth } = await requireSuperAdmin(req);
  if (errorResponse) return errorResponse;

  const { id } = await context.params;
  if (!UUID_PATTERN.test(id)) return invalidCodeId();

  try {
    const data = await getChurchCreationCodeForSuperAdmin(id);
    if (!data) {
      return NextResponse.json(
        {
          code: 'CREATION_CODE_NOT_RECOVERABLE',
          message: 'This code is hash-only or is no longer valid. Rotate this code to issue a recoverable replacement.',
        },
        { status: 404, headers: PRIVATE_HEADERS },
      );
    }
    return applySuperAdminRefreshCookies(
      NextResponse.json({ data }, { headers: PRIVATE_HEADERS }),
      auth.newTokens,
    );
  } catch (error: unknown) {
    console.error('Reveal creation code failed:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json({ code: 'REVEAL_CODE_FAILED' }, { status: 503, headers: PRIVATE_HEADERS });
  }
}

export async function DELETE(req: Request, context: RouteContext) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  const { errorResponse, auth } = await requireSuperAdmin(req);
  if (errorResponse) return errorResponse;

  const { id } = await context.params;
  if (!UUID_PATTERN.test(id)) return invalidCodeId();
  const ip = getRequestIp(req);

  try {
    const success = await revokeChurchCreationCode(id, ip, auth.user?.sub ?? null);
    if (!success) {
      return NextResponse.json(
        { message: 'الرمز غير موجود أو ملغي مسبقاً', code: 'CODE_NOT_FOUND' },
        { status: 404, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const res = NextResponse.json(
      { success: true, message: 'تم إلغاء رمز إنشاء الكنيسة بنجاح.' },
      { headers: { 'Cache-Control': 'no-store' } },
    );
    return applySuperAdminRefreshCookies(res, auth.newTokens);
  } catch (error: unknown) {
    console.error('Revoke creation code error:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { message: 'تعذر إلغاء رمز إنشاء الكنيسة', code: 'REVOKE_FAILED' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function PATCH(req: Request, context: RouteContext) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  const { errorResponse, auth } = await requireSuperAdmin(req);
  if (errorResponse) return errorResponse;

  const { id } = await context.params;
  if (!UUID_PATTERN.test(id)) return invalidCodeId();
  const ip = getRequestIp(req);

  let body: { action?: string } | null;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  // Revoking is destructive: it must be asked for explicitly.
  if (body?.action !== 'rotate' && body?.action !== 'revoke') {
    return NextResponse.json(
      { message: 'الإجراء غير صالح', code: 'INVALID_ACTION' },
      { status: 400, headers: PRIVATE_HEADERS },
    );
  }

  try {
    if (body.action === 'rotate') {
      const newCode = await rotateChurchCreationCode(id, ip, auth.user?.sub ?? null);
      if (!newCode) {
        return NextResponse.json(
          { message: 'الرمز المراد تدويره غير موجود', code: 'CODE_NOT_FOUND' },
          { status: 404, headers: { 'Cache-Control': 'no-store' } },
        );
      }

      const res = NextResponse.json(
        {
          success: true,
          code: newCode.code,
          codePrefix: newCode.codePrefix,
          id: newCode.id,
          expiresAt: newCode.expiresAt,
          maxUses: newCode.maxUses,
          note: newCode.note,
          message: 'تم تدوير رمز إنشاء الكنيسة بنجاح وإلغاء الرمز السابق.',
        },
        { headers: { 'Cache-Control': 'no-store' } },
      );
      return applySuperAdminRefreshCookies(res, auth.newTokens);
    }

    const success = await revokeChurchCreationCode(id, ip, auth.user?.sub ?? null);
    const res = NextResponse.json(
      { success, message: success ? 'تم إلغاء الرمز بنجاح.' : 'الرمز غير موجود.' },
      { status: success ? 200 : 404, headers: { 'Cache-Control': 'no-store' } },
    );
    return applySuperAdminRefreshCookies(res, auth.newTokens);
  } catch (error: unknown) {
    console.error('Update creation code error:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { message: 'تعذر تعديل رمز إنشاء الكنيسة', code: 'UPDATE_FAILED' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
