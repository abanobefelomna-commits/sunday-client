import { NextResponse } from 'next/server';
import { requireSuperAdmin, applySuperAdminRefreshCookies } from '@/src/server/super-admin/guard';
import { listRoleRequests, type RoleRequestStatus } from '@/src/server/platform/role-requests';
import { decideRoleRequest } from '@/src/server/super-admin/role-request-decisions';
import { getRequestIp, requireSameOrigin } from '@/src/server/security';

const NO_STORE = { 'Cache-Control': 'no-store, private, max-age=0', Pragma: 'no-cache' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUSES = new Set(['pending', 'approved', 'rejected', 'all']);

/** Role requests from every church, pending first. Names and roles only. */
export async function GET(req: Request) {
  const { errorResponse, auth } = await requireSuperAdmin(req);
  if (errorResponse) return errorResponse;

  try {
    const { searchParams } = new URL(req.url);
    const statusParam = searchParams.get('status') || 'pending';
    if (!STATUSES.has(statusParam)) {
      return NextResponse.json({ code: 'INVALID_STATUS' }, { status: 400, headers: NO_STORE });
    }
    const limit = Number(searchParams.get('limit') || 50);
    const result = await listRoleRequests({
      status: statusParam as RoleRequestStatus | 'all',
      limit: Number.isFinite(limit) ? limit : 50,
    });
    return applySuperAdminRefreshCookies(
      NextResponse.json(result, { headers: NO_STORE }),
      auth.newTokens,
    );
  } catch (error: unknown) {
    console.error('Super Admin role requests failed:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json({ code: 'ROLE_REQUESTS_UNAVAILABLE' }, { status: 503, headers: NO_STORE });
  }
}

/** Approve or reject one request: { id, decision: 'approve' | 'reject' }. */
export async function POST(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  const { errorResponse, auth } = await requireSuperAdmin(req);
  if (errorResponse) return errorResponse;

  const body = (await req.json().catch(() => null)) as { id?: unknown; decision?: unknown } | null;
  const id = body && typeof body.id === 'string' ? body.id.trim() : '';
  const decision =
    body?.decision === 'approve' ? 'approved' : body?.decision === 'reject' ? 'rejected' : null;
  if (!UUID.test(id) || !decision) {
    return NextResponse.json({ code: 'INVALID_REQUEST' }, { status: 400, headers: NO_STORE });
  }

  try {
    const result = await decideRoleRequest({
      requestId: id,
      decision,
      actorId: auth.user?.sub ?? null,
      ip: getRequestIp(req),
    });
    if (!result.ok) {
      const status =
        result.code === 'ALREADY_DECIDED' ? 409 : result.code === 'UNAVAILABLE' ? 503 : 422;
      return applySuperAdminRefreshCookies(
        NextResponse.json({ code: result.code }, { status, headers: NO_STORE }),
        auth.newTokens,
      );
    }
    return applySuperAdminRefreshCookies(
      NextResponse.json({ success: true, status: result.status }, { headers: NO_STORE }),
      auth.newTokens,
    );
  } catch (error: unknown) {
    console.error('Super Admin role decision failed:', error instanceof Error ? error.name : 'UnknownError');
    return NextResponse.json({ code: 'ROLE_REQUESTS_UNAVAILABLE' }, { status: 503, headers: NO_STORE });
  }
}
