import { withTenant } from '@/src/server/tenant/route';
import { requireTenantContext } from '@/src/server/tenant/context';
import {
  getAuthUser,
  getAccessContext,
  canReadClass,
  jsonResponse,
  badRequest,
  forbidden,
  notFound,
  unauthorized,
  serverError,
} from '@/src/server/middleware';
import { isUuid } from '@/src/server/validation';
import { getClassLibraryFile, getClassLibrarySignedDownload } from '@/src/server/class-library';
import { isMediaStorageError } from '@/src/server/media';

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
    const searchParams = new URL(req.url).searchParams;

    if (searchParams.get('signed') === '1') {
      const signed = await getClassLibrarySignedDownload({
        churchId,
        classId: id,
        fileId,
        inline: searchParams.get('inline') === '1',
      });
      if (!signed) {
        return notFound('الرابط المؤقت غير متاح لهذا الملف');
      }
      return jsonResponse({
        url: signed.url,
        expiresInSeconds: signed.expiresInSeconds,
        fileName: signed.file.fileName,
        mimeType: signed.file.mimeType,
        sizeBytes: signed.file.sizeBytes,
      });
    }

    const result = await getClassLibraryFile({ churchId, classId: id, fileId });
    if (!result) return notFound('الملف غير موجود');

    const { file, content, storageProvider } = result;
    const canInline =
      file.mimeType === 'application/pdf' ||
      file.mimeType === 'image/jpeg' ||
      file.mimeType === 'image/png' ||
      file.mimeType === 'image/webp';
    const inline = canInline && searchParams.get('inline') === '1';
    return new Response(new Uint8Array(content), {
      status: 200,
      headers: {
        'Content-Type': file.mimeType,
        'Content-Length': String(content.length),
        'Content-Disposition': contentDisposition(file.fileName, inline),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "sandbox",
        'X-Storage-Provider': storageProvider,
      },
    });
  } catch (error: unknown) {
    if (isMediaStorageError(error)) {
      return jsonResponse({ code: error.code, message: error.message }, error.status);
    }
    console.error('Download class library file error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل تحميل الملف');
  }
}

export const GET = withTenant(GETHandler);
