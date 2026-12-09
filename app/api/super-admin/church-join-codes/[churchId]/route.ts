import { NextResponse } from 'next/server';
import { requireSuperAdmin, applySuperAdminRefreshCookies } from '@/src/server/super-admin/guard';
import {
  type ChurchCodePurpose,
  ActiveChurchCodeExistsError,
  ChurchCodeIssueConflictError,
  ChurchCodeMigrationRequiredError,
  issueChurchInvitationCode,
  issueChurchJoinCode,
  revokeChurchJoinCode,
  rotateChurchJoinCode,
} from '@/src/server/super-admin/church-join-codes';
import { getRequestIp, requireSameOrigin } from '@/src/server/security';

type RouteContext = { params: Promise<{ churchId: string }> };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CODE_PURPOSES = new Set<ChurchCodePurpose>(['join', 'admin', 'priest']);

function isChurchCodePurpose(value: unknown): value is ChurchCodePurpose {
  return typeof value === 'string' && CODE_PURPOSES.has(value as ChurchCodePurpose);
}

export async function PATCH(req: Request, context: RouteContext) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  const { errorResponse, auth } = await requireSuperAdmin(req);
  if (errorResponse) return errorResponse;

  const { churchId } = await context.params;
  if (!UUID_PATTERN.test(churchId)) {
    return NextResponse.json(
      { message: 'معرّف الكنيسة غير صالح', code: 'INVALID_CHURCH_ID' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json(
      { message: 'بيانات الطلب غير صالحة', code: 'INVALID_REQUEST' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return NextResponse.json(
      { message: 'بيانات الطلب غير صالحة', code: 'INVALID_REQUEST' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const body = payload as { action?: unknown; purpose?: unknown; expiresInHours?: unknown };
  if ((body.action !== 'rotate' && body.action !== 'issue') || (body.purpose !== undefined && !isChurchCodePurpose(body.purpose))) {
    return NextResponse.json(
      { message: 'الإجراء غير صالح', code: 'INVALID_ACTION' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const action = body.action;
  const purpose = isChurchCodePurpose(body.purpose) ? body.purpose : 'join';
  const expiresInHours = body.expiresInHours === undefined
    ? purpose === 'join' ? 720 : 24
    : Number(body.expiresInHours);
  if (!Number.isFinite(expiresInHours) || expiresInHours < 1 || expiresInHours > 8760) {
    return NextResponse.json(
      { message: 'مدة الصلاحية يجب أن تكون بين ساعة واحدة وسنة', code: 'INVALID_EXPIRY' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  try {
    const code = action === 'issue'
      ? purpose === 'join'
        ? await issueChurchJoinCode(churchId, {
            expiresInHours,
            createdBy: auth.user?.sub ?? null,
          })
        : await issueChurchInvitationCode(churchId, getRequestIp(req), purpose, {
            expiresInHours,
            createdBy: auth.user?.sub ?? null,
          })
      : await rotateChurchJoinCode(churchId, getRequestIp(req), purpose, {
          expiresInHours,
          createdBy: auth.user?.sub ?? null,
        });
    if (!code) {
      return NextResponse.json(
        { message: 'الكنيسة غير موجودة أو مؤرشفة', code: 'CHURCH_NOT_FOUND' },
        { status: 404, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    return applySuperAdminRefreshCookies(
      NextResponse.json({ success: true, code }, { headers: { 'Cache-Control': 'no-store' } }),
      auth.newTokens,
    );
  } catch (error: unknown) {
    console.error('Rotate church code failed:', error instanceof Error ? error.name : 'UnknownError');
    if (error instanceof ChurchCodeMigrationRequiredError) {
      const migrationName = error.migration === '008'
        ? 'Migration 008 (expiry, use limits, and redemption audit)'
        : error.migration === '009'
          ? 'Migration 009 (multiple role invitations)'
          : 'Migration 011 (reusable church membership codes)';
      return NextResponse.json(
        { message: `Required platform schema is missing: ${migrationName}. Code visibility remains available.`, code: error.code, migration: error.migration },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    if (error instanceof ActiveChurchCodeExistsError) {
      return NextResponse.json(
        { message: 'An active membership code already exists for this church.', code: error.code },
        { status: 409, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    if (error instanceof ChurchCodeIssueConflictError) {
      return NextResponse.json(
        { message: 'An active code of this role already exists. No existing code was changed.', code: error.code },
        { status: 409, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    return NextResponse.json(
      { message: 'تعذر تدوير الرمز', code: 'ROTATE_CHURCH_CODE_FAILED' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function DELETE(req: Request, context: RouteContext) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  const { errorResponse, auth } = await requireSuperAdmin(req);
  if (errorResponse) return errorResponse;

  const { churchId } = await context.params;
  if (!UUID_PATTERN.test(churchId)) {
    return NextResponse.json(
      { message: 'معرّف الكنيسة غير صالح', code: 'INVALID_CHURCH_ID' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  try {
    const rawPurpose = new URL(req.url).searchParams.get('purpose');
    if (rawPurpose !== null && !isChurchCodePurpose(rawPurpose)) {
      return NextResponse.json(
        { message: 'نوع الرمز غير صالح', code: 'INVALID_CODE_PURPOSE' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    const purpose = isChurchCodePurpose(rawPurpose) ? rawPurpose : 'join';
    const revoked = await revokeChurchJoinCode(churchId, getRequestIp(req), purpose, auth.user?.sub);
    if (!revoked) {
      return NextResponse.json(
        { message: 'لا يوجد رمز فعّال من هذا النوع لهذه الكنيسة', code: 'CHURCH_CODE_NOT_FOUND' },
        { status: 404, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    return applySuperAdminRefreshCookies(
      NextResponse.json({ success: true }, { headers: { 'Cache-Control': 'no-store' } }),
      auth.newTokens,
    );
  } catch (error: unknown) {
    console.error('Revoke church join code failed:', error instanceof Error ? error.name : 'UnknownError');
    if (error instanceof ChurchCodeMigrationRequiredError) {
      return NextResponse.json(
        { message: 'Migration 008 is required before revoking church codes.', code: error.code, migration: error.migration },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    return NextResponse.json(
      { message: 'تعذر إلغاء الرمز', code: 'REVOKE_CHURCH_CODE_FAILED' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
