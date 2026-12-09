import { NextResponse } from 'next/server';
import { requireSuperAdmin, applySuperAdminRefreshCookies } from '@/src/server/super-admin/guard';
import {
  ClassLeaderCodeManagementError,
  ChurchCodeMigrationRequiredError,
  ChurchCodeIssueConflictError,
  getChurchCodeForSuperAdmin,
  revokeChurchCodeById,
  rotateChurchCodeById,
} from '@/src/server/super-admin/church-join-codes';
import { getRequestIp, requireSameOrigin } from '@/src/server/security';

type RouteContext = { params: Promise<{ codeId: string }> };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PRIVATE_HEADERS = {
  'Cache-Control': 'no-store, private, max-age=0',
  Pragma: 'no-cache',
  Vary: 'Cookie',
};

function migrationMessage(error: ChurchCodeMigrationRequiredError): string {
  if (error.migration === '008') return 'Migration 008 is required before changing this code.';
  if (error.migration === '009') return 'Migration 009 is required before issuing another role invitation.';
  return 'Migration 011 is required before changing the reusable membership code.';
}

async function authorizedCodeId(context: RouteContext): Promise<string | NextResponse> {
  const { codeId } = await context.params;
  if (!UUID_PATTERN.test(codeId)) {
    return NextResponse.json(
      { code: 'INVALID_CODE_ID' },
      { status: 400, headers: PRIVATE_HEADERS },
    );
  }
  return codeId;
}

export async function GET(req: Request, context: RouteContext) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  const { errorResponse, auth } = await requireSuperAdmin(req);
  if (errorResponse) return errorResponse;

  const codeId = await authorizedCodeId(context);
  if (codeId instanceof NextResponse) return codeId;

  try {
    const record = await getChurchCodeForSuperAdmin(codeId);
    if (!record) {
      return NextResponse.json(
        { code: 'ACTIVE_CODE_NOT_FOUND' },
        { status: 404, headers: PRIVATE_HEADERS },
      );
    }

    return applySuperAdminRefreshCookies(
      NextResponse.json({ data: record }, { headers: PRIVATE_HEADERS }),
      auth.newTokens,
    );
  } catch (error: unknown) {
    console.error('Reveal church code failed:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json(
      { code: 'REVEAL_CODE_FAILED' },
      { status: 500, headers: PRIVATE_HEADERS },
    );
  }
}

export async function PATCH(req: Request, context: RouteContext) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  const { errorResponse, auth } = await requireSuperAdmin(req);
  if (errorResponse) return errorResponse;

  const codeId = await authorizedCodeId(context);
  if (codeId instanceof NextResponse) return codeId;

  try {
    const rotated = await rotateChurchCodeById(codeId, getRequestIp(req), {
      createdBy: auth.user?.sub ?? null,
    });
    if (!rotated) {
      return NextResponse.json(
        { code: 'ACTIVE_CODE_NOT_FOUND' },
        { status: 409, headers: PRIVATE_HEADERS },
      );
    }
    return applySuperAdminRefreshCookies(
      NextResponse.json({ success: true, data: rotated }, { headers: PRIVATE_HEADERS }),
      auth.newTokens,
    );
  } catch (error: unknown) {
    console.error('Rotate church code failed:', error instanceof Error ? error.name : 'UnknownError');
    if (error instanceof ClassLeaderCodeManagementError) {
      return NextResponse.json(
        { code: error.code, message: 'Class Leader invitations must be managed by an authorized church Administrator or Priest.' },
        { status: 403, headers: PRIVATE_HEADERS },
      );
    }
    if (error instanceof ChurchCodeMigrationRequiredError) {
      return NextResponse.json(
        { code: error.code, migration: error.migration, message: migrationMessage(error) },
        { status: 503, headers: PRIVATE_HEADERS },
      );
    }
    if (error instanceof ChurchCodeIssueConflictError) {
      return NextResponse.json(
        { code: error.code, message: 'A code with this role is already active.' },
        { status: 409, headers: PRIVATE_HEADERS },
      );
    }
    return NextResponse.json(
      { code: 'ROTATE_CODE_FAILED' },
      { status: 500, headers: PRIVATE_HEADERS },
    );
  }
}

export async function DELETE(req: Request, context: RouteContext) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  const { errorResponse, auth } = await requireSuperAdmin(req);
  if (errorResponse) return errorResponse;

  const codeId = await authorizedCodeId(context);
  if (codeId instanceof NextResponse) return codeId;

  try {
    const revoked = await revokeChurchCodeById(codeId, getRequestIp(req), auth.user?.sub ?? null);
    if (!revoked) {
      return NextResponse.json(
        { code: 'ACTIVE_CODE_NOT_FOUND' },
        { status: 404, headers: PRIVATE_HEADERS },
      );
    }
    return applySuperAdminRefreshCookies(
      NextResponse.json({ success: true }, { headers: PRIVATE_HEADERS }),
      auth.newTokens,
    );
  } catch (error: unknown) {
    console.error('Revoke church code failed:', error instanceof Error ? error.name : 'UnknownError');
    if (error instanceof ChurchCodeMigrationRequiredError) {
      return NextResponse.json(
        { code: error.code, migration: error.migration, message: migrationMessage(error) },
        { status: 503, headers: PRIVATE_HEADERS },
      );
    }
    return NextResponse.json(
      { code: 'REVOKE_CODE_FAILED' },
      { status: 500, headers: PRIVATE_HEADERS },
    );
  }
}
