import { withTenant } from '@/src/server/tenant/route';
import { requireTenantContext } from '@/src/server/tenant/context';
import {
  getAuthUser,
  getAccessContext,
  canReadClass,
  badRequest,
  forbidden,
  notFound,
  unauthorized,
  serverError,
} from '@/src/server/middleware';
import { isUuid } from '@/src/server/validation';
import { getClassLibraryFile } from '@/src/server/class-library';

function contentDisposition(fileName: string, inline: boolean): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

async function GETHandler(req: Request, { params }: { params: Promise<{ id: string; fileId: string }> }) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const { id, fileId } = await params;
    if (!isUuid(id) || !isUuid(fileId)) return badRequest('معرّف غير صالح');

    const access = await getAccessContext(auth);
    if (!canReadClass(access, id)) return forbidden('ملف الفصل متاح لخدام الفصل فقط');

    const { churchId } = requireTenantContext();
    const result = await getClassLibraryFile({ churchId, classId: id, fileId });
    if (!result) return notFound('الملف غير موجود');

    const { file, content } = result;
    const canInline =
      file.mimeType === 'application/pdf' ||
      file.mimeType === 'image/jpeg' ||
      file.mimeType === 'image/png' ||
      file.mimeType === 'image/webp';
    const inline = canInline && new URL(req.url).searchParams.get('inline') === '1';
    return new Response(new Uint8Array(content), {
      status: 200,
      headers: {
        'Content-Type': file.mimeType,
        'Content-Length': String(file.sizeBytes),
        'Content-Disposition': contentDisposition(file.fileName, inline),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "sandbox",
      },
    });
  } catch (error: unknown) {
    console.error('Download class library file error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل تحميل الملف');
  }
}

export const GET = withTenant(GETHandler);
