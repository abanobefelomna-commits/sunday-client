import { withTenant } from '@/src/server/tenant/route';
import { query, queryOne } from '@/src/server/db';
import { authorizeClass, canViewClassSummary, getAccessContext, getAuthUser, jsonResponse, notFound, badRequest, forbidden, serverError, unauthorized } from '@/src/server/middleware';
import { mediaVersion, processUploadedImage, serveBinaryImage, UploadValidationError } from '@/src/server/upload';
import { requireTenantContext } from '@/src/server/tenant/context';
import { recordAudit, requestIp } from '@/src/server/audit';
import { isUuid } from '@/src/server/validation';
import { hasServicesSchema } from '@/src/server/services';

async function GETHandler(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await getAuthUser(req);
    if (!user) return unauthorized();
    const { id } = await params;
    if (!isUuid(id)) return badRequest('معرّف الفصل غير صالح');
    const access = await getAccessContext(user);
    const tenantId = requireTenantContext().churchId;

    // The cover thumbnail is part of the class summary: any active member of
    // the class's service may read it. Writing it stays class-scoped below.
    const cls = await queryOne<{ image: string | null; updatedAt: Date | null; serviceId: string | null }>(
      `SELECT "image", "updatedAt", ${(await hasServicesSchema())
        ? `COALESCE("serviceId", (SELECT s."id" FROM "services" s WHERE s."key" = 'sunday_school' LIMIT 1))`
        : 'NULL::uuid'} AS "serviceId"
       FROM "classes"
       WHERE "id" = $1 AND "churchId" = $2 AND "deletedAt" IS NULL LIMIT 1`,
      [id, tenantId],
    );
    if (!cls) return notFound('الصورة غير موجودة');
    if (!canViewClassSummary(access, cls.serviceId)) return forbidden();
    if (!cls.image) return notFound('الصورة غير موجودة');

    const response = serveBinaryImage(req, cls.image, mediaVersion(cls.updatedAt));
    if (!response) return notFound('الصورة غير موجودة');
    return response;
  } catch (error: unknown) {
    console.error('Get class image error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل تحميل صورة الفصل');
  }
}

async function PATCHHandler(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await getAuthUser(req);
    if (!user) return unauthorized();
    const { id } = await params;
    if (!(await authorizeClass(user, id))) return forbidden('You can only update the cover image of your assigned class');
    const tenantId = requireTenantContext().churchId;
    const cls = await queryOne<{ id: string; image: string | null }>(
      `SELECT "id", "image" FROM "classes"
       WHERE "id" = $1 AND "churchId" = $2 AND "deletedAt" IS NULL LIMIT 1`,
      [id, tenantId],
    );
    if (!cls) {
      return notFound('الفصل غير موجود');
    }

    const formData = await req.formData();
    const file = formData.get('image') as File | null;
    if (!file) {
      return badRequest('ملف الصورة مطلوب');
    }

    const { url } = await processUploadedImage(file, 'classes');

    await query(
      `UPDATE "classes" SET "image" = $1, "updatedAt" = now() WHERE "id" = $2 AND "churchId" = $3`,
      [url, id, tenantId],
    );
    const version = mediaVersion(Date.now());
    const versionedUrl = `/api/classes/${id}/image?v=${version}`;
    await recordAudit({
      actorId: user.sub,
      action: 'class.image.update',
      entityType: 'class',
      entityId: id,
      before: { hasImage: Boolean(cls.image) },
      after: { hasImage: true, imageVersion: version },
      ip: requestIp(req),
    });

    return jsonResponse({
      message: 'تم رفع الصورة بنجاح',
      image: versionedUrl,
      hasImage: true,
      imageVersion: version,
    });
  } catch (error: unknown) {
    if (error instanceof UploadValidationError) {
      return badRequest(error.message);
    }
    console.error('Upload class image error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل رفع صورة الفصل');
  }
}

async function DELETEHandler(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await getAuthUser(req);
    if (!user) return unauthorized();
    const { id } = await params;
    if (!(await authorizeClass(user, id))) return forbidden('You can only update the cover image of your assigned class');
    const tenantId = requireTenantContext().churchId;
    const cls = await queryOne<{ id: string; image: string | null }>(
      `SELECT "id", "image" FROM "classes"
       WHERE "id" = $1 AND "churchId" = $2 AND "deletedAt" IS NULL LIMIT 1`,
      [id, tenantId],
    );
    if (!cls) {
      return notFound('الفصل غير موجود');
    }

    await query(
      `UPDATE "classes" SET "image" = NULL, "updatedAt" = now() WHERE "id" = $1 AND "churchId" = $2`,
      [id, tenantId],
    );
    await recordAudit({
      actorId: user.sub,
      action: 'class.image.delete',
      entityType: 'class',
      entityId: id,
      before: { image: cls.image },
      after: { image: null },
      ip: requestIp(req),
    });

    return jsonResponse({ message: 'تم حذف الصورة بنجاح' });
  } catch (error: unknown) {
    console.error('Delete class image error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل حذف صورة الفصل');
  }
}

export const GET = withTenant(GETHandler);
export const PATCH = withTenant(PATCHHandler);
export const DELETE = withTenant(DELETEHandler);
