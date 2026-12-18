import { withTenant } from '@/src/server/tenant/route';
import { query } from '@/src/server/db';
import { ensureDefaultClasses } from '@/src/server/classes';
import { canManageClassStructure } from '@/src/server/access';
import { requireTenantContext } from '@/src/server/tenant/context';
import { mediaDescriptorFromMeta } from '@/src/server/upload';
import {
  canReadClass,
  getAccessContext,
  getAuthUser,
  jsonResponse,
  serverError,
  unauthorized,
} from '@/src/server/middleware';

type DirectoryRow = {
  id: string;
  name: string;
  grade: string;
  description: string | null;
  hasImage: boolean;
  imageUrl: string | null;
  imageVersion: string | null;
  isActive: boolean;
  sortOrder: number;
};

/**
 * Church-wide class directory for the classes page.
 *
 * Every authenticated member of the church may see the name and grade of every
 * class so they can find their own class. Everything else (children, servant
 * lists, counts, descriptions, images) is only returned for classes the user
 * is actually allowed to open. This deliberately does not broaden
 * `readScopeClassIds`/`hasBroadClassRead`, so attendance, reports, problems,
 * library and care data stay scoped.
 */
async function GETHandler(req: Request) {
  try {
    const user = await getAuthUser(req);
    if (!user) return unauthorized();
    const access = await getAccessContext(user);
    await ensureDefaultClasses();

    const { searchParams } = new URL(req.url);
    const includeInactive =
      canManageClassStructure(access) && searchParams.get('includeInactive') === 'true';
    const tenantId = requireTenantContext().churchId;

    const rows = await query<DirectoryRow>(
      `SELECT "id", "name", "grade", "description",
              ("image" IS NOT NULL AND "image" <> '') AS "hasImage",
              CASE WHEN "image" IS NOT NULL AND "image" <> '' AND "image" NOT LIKE 'data:%'
                THEN "image" ELSE NULL END AS "imageUrl",
              FLOOR(EXTRACT(EPOCH FROM "updatedAt"))::bigint::text AS "imageVersion",
              "isActive", "sortOrder"
       FROM "classes"
       WHERE "churchId" = $1
         AND "deletedAt" IS NULL
         AND ($2::boolean OR "isActive" = true)
       ORDER BY "sortOrder" ASC, "createdAt" ASC, "id" ASC`,
      [tenantId, includeInactive],
    );

    const data = rows.map((row) => {
      if (!canReadClass(access, row.id)) {
        return {
          id: row.id,
          name: row.name,
          grade: row.grade,
          canEnter: false as const,
        };
      }
      const media = mediaDescriptorFromMeta(
        { hasMedia: row.hasImage, externalUrl: row.imageUrl, version: row.imageVersion },
        `/api/classes/${row.id}/image`,
      );
      return {
        id: row.id,
        name: row.name,
        grade: row.grade,
        description: row.description,
        image: media.url,
        hasImage: media.hasMedia,
        imageVersion: media.version,
        isActive: row.isActive,
        sortOrder: row.sortOrder,
        canEnter: true as const,
      };
    });

    return jsonResponse({ data });
  } catch (error: unknown) {
    console.error('Get class directory error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل جلب قائمة الفصول');
  }
}

export const GET = withTenant(GETHandler);
