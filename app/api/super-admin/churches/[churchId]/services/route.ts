import { NextResponse } from 'next/server';
import { requireSuperAdmin, applySuperAdminRefreshCookies } from '@/src/server/super-admin/guard';
import { platformQueryOne } from '@/src/server/platform/db';
import { recordPlatformAudit } from '@/src/server/platform/audit';
import { getTenantBySlug } from '@/src/server/tenant/resolve';
import { runWithTenant } from '@/src/server/tenant/context';
import { queryOne } from '@/src/server/db';
import {
  hasServicesSchema,
  invalidateServicesSchemaCache,
  type ServiceKey,
} from '@/src/server/services';
import { ensureServiceDefaultClasses } from '@/src/server/classes';
import { getRequestIp, requireSameOrigin } from '@/src/server/security';
import { invalidateAccessContextCache } from '@/src/server/middleware';

type RouteContext = { params: Promise<{ churchId: string }> };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Only prepared services that have a seeded row are toggled here. Sunday
// school is always active for legacy compatibility and is never disabled.
const TOGGLEABLE_SERVICES = new Set<ServiceKey>(['preparatory', 'secondary']);

function json(data: unknown, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

/**
 * Activate or pause one optional service for a church.
 *
 * The service registry and membership tables live in the tenant database, so
 * the platform dashboard resolves the church connection and runs the update
 * inside that tenant's own async context. No tenant class or child data is
 * touched here; Phase C seeds the preparatory classes on activation.
 */
export async function POST(req: Request, context: RouteContext) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  const { errorResponse, auth } = await requireSuperAdmin(req);
  if (errorResponse) return errorResponse;

  const { churchId } = await context.params;
  if (!UUID_PATTERN.test(churchId)) {
    return json({ message: 'معرّف الكنيسة غير صالح', code: 'INVALID_CHURCH_ID' }, 400);
  }

  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return json({ message: 'بيانات الطلب غير صالحة', code: 'INVALID_REQUEST' }, 400);
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return json({ message: 'بيانات الطلب غير صالحة', code: 'INVALID_REQUEST' }, 400);
  }
  const body = payload as { key?: unknown; isActive?: unknown };
  if (typeof body.key !== 'string' || !TOGGLEABLE_SERVICES.has(body.key as ServiceKey)) {
    return json({ message: 'الخدمة غير قابلة للتفعيل من هنا', code: 'INVALID_SERVICE_KEY' }, 400);
  }
  if (typeof body.isActive !== 'boolean') {
    return json({ message: 'حالة الخدمة غير صالحة', code: 'INVALID_SERVICE_STATE' }, 400);
  }
  const key = body.key as ServiceKey;
  const isActive = body.isActive;

  try {
    const church = await platformQueryOne<{ slug: string }>(
      `SELECT "slug" FROM "churches"
       WHERE "id" = $1 AND "status" <> 'archived'
       LIMIT 1`,
      [churchId],
    );
    if (!church) {
      return json({ message: 'الكنيسة غير موجودة', code: 'CHURCH_NOT_FOUND' }, 404);
    }

    const tenant = await getTenantBySlug(church.slug);
    if (!tenant) {
      return json(
        { message: 'قاعدة بيانات الكنيسة غير جاهزة بعد', code: 'CHURCH_NOT_PROVISIONED' },
        409,
      );
    }

    const outcome = await runWithTenant(tenant, async () => {
      if (!(await hasServicesSchema())) {
        return { kind: 'migration_required' as const };
      }
      const updated = await queryOne<{
        id: string;
        key: ServiceKey;
        name: string;
        isActive: boolean;
        sortOrder: number;
      }>(
        `UPDATE "services"
         SET "isActive" = $2
         WHERE "key" = $1
         RETURNING "id", "key", "name", "isActive", "sortOrder"`,
        [key, isActive],
      );
      if (!updated) return { kind: 'missing' as const };
      // Activating a service seeds its default classes exactly once. A failure
      // to seed must not roll back the activation itself.
      let seededClasses = 0;
      if (isActive) {
        try {
          seededClasses = await ensureServiceDefaultClasses(key);
        } catch (seedError) {
          console.error(
            '[church-service] default class seeding failed:',
            seedError instanceof Error ? seedError.name : 'UnknownError',
          );
        }
      }
      return { kind: 'ok' as const, service: updated, seededClasses };
    });

    invalidateServicesSchemaCache(churchId);
    invalidateAccessContextCache();

    if (outcome.kind === 'migration_required') {
      return json(
        {
          message: 'Migration 023 (tenant services foundation) is required before activating a service.',
          code: 'TENANT_SERVICES_MIGRATION_REQUIRED',
        },
        409,
      );
    }
    if (outcome.kind === 'missing') {
      return json(
        {
          message: 'خدمة غير متوفرة في قاعدة بيانات الكنيسة. طبّق Migration 023 (و024 للثانوي) أولًا.',
          code: 'SERVICE_NOT_SEEDED',
        },
        409,
      );
    }

    await recordPlatformAudit({
      actorId: auth.user?.sub ?? null,
      actorType: 'platform_admin',
      action: isActive ? 'church_service.activated' : 'church_service.paused',
      entityType: 'church',
      entityId: churchId,
      ip: getRequestIp(req),
      after: { serviceKey: key, isActive },
    }).catch((error: unknown) => {
      console.error(
        '[church-service] audit write failed:',
        error instanceof Error ? error.name : 'UnknownError',
      );
    });

    return applySuperAdminRefreshCookies(
      json({ success: true, service: outcome.service, seededClasses: outcome.seededClasses }),
      auth.newTokens,
    );
  } catch (error: unknown) {
    console.error(
      'Toggle church service failed:',
      error instanceof Error ? error.name : 'UnknownError',
    );
    return json({ message: 'تعذر تحديث حالة الخدمة', code: 'CHURCH_SERVICE_UPDATE_FAILED' }, 500);
  }
}
