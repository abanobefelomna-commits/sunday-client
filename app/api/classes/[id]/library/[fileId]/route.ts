import { withTenant } from '@/src/server/tenant/route';
import { queryOne } from '@/src/server/db';
import { requireTenantContext } from '@/src/server/tenant/context';
import { recordAudit, requestIp } from '@/src/server/audit';
import {
  getAuthUser,
  getAccessContext,
  canWriteClass,
  jsonResponse,
  badRequest,
  forbidden,
  notFound,
  unauthorized,
  serverError,
} from '@/src/server/middleware';
import { isUuid } from '@/src/server/validation';
import { softDeleteClassLibraryFile } from '@/src/server/class-library';

async function DELETEHandler(req: Request, { params }: { params: Promise<{ id: string; fileId: string }> }) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const { id, fileId } = await params;
    if (!isUuid(id) || !isUuid(fileId)) return badRequest('معرّف غير صالح');

    const access = await getAccessContext(auth);
    if (!canWriteClass(access, id)) return forbidden('حذف الملفات متاح لخادم الفصل المسؤول فقط');
    const { churchId } = requireTenantContext();
    const file = await queryOne<{ id: string; uploadedById: string | null; title: string }>(
      `SELECT "id", "uploadedById", "title" FROM "class_library_files"
       WHERE "id" = $1 AND "churchId" = $2 AND "classId" = $3 AND "deletedAt" IS NULL LIMIT 1`,
      [fileId, churchId, id],
    );
    if (!file) return notFound('الملف غير موجود');

    const canDeleteAny =
      access.privileged || (access.ledClassIds?.includes(id) ?? false);
    const deleted = await softDeleteClassLibraryFile({
      churchId,
      classId: id,
      fileId,
      uploadedById: auth.sub,
      canDeleteAny,
    });
    if (!deleted) return forbidden('يمكنك حذف الملفات التي رفعتها فقط');

    await recordAudit({
      actorId: auth.sub,
      action: 'class.library.delete',
      entityType: 'class_library_file',
      entityId: fileId,
      before: { classId: id, title: file.title },
      ip: requestIp(req),
    });
    return jsonResponse({ message: 'تم حذف الملف من المكتبة' });
  } catch (error: unknown) {
    console.error('Delete class library file error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل حذف الملف');
  }
}

export const DELETE = withTenant(DELETEHandler);
