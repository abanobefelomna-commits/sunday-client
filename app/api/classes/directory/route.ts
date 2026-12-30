import { withTenant } from '@/src/server/tenant/route';
import { query } from '@/src/server/db';
import { ensureDefaultClasses } from '@/src/server/classes';
import { canManageClassStructure } from '@/src/server/access';
import { requireTenantContext } from '@/src/server/tenant/context';
import { mediaDescriptorFromMeta } from '@/src/server/upload';
import {
  canOpenClassDetails,
  classSummaryServiceIds,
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
 * Class summary list for the classes page (`canViewClassSummary`).
 *
 * Every active member of the current service sees the name, grade, cover
 * thumbnail and description of every class of that service, so they can find
 * their own class. In a multi-service church the list is limited to the
 * service the account is viewing (decided on the server, never by a client
 * `serviceId`). `canEnter` is `canOpenClassDetails`: the only per-class
 * decision, and it never exposes children, servants, counts, attendance,
 * visitations or reports. Those stay behind the class detail routes.
 */
async function GETHandler(req: Request) {
  try {
    const user = await getAuthUser(req);
    if (!user) return unauthorized();
    const access = await getAccessContext(user);
    await ensureDefaultClasses();

    const serviceIds = classSummaryServiceIds(access);
    if (serviceIds !== null && serviceIds.length === 0) {
      // Pending / rejected / membership-less account: no class summaries.
      return jsonResponse({ data: [] });
    }

    const { searchParams } = new URL(req.url);
    const includeInactive =
      canManageClassStructure(access) && searchParams.get('includeInactive') === 'true';
    const tenantId = requireTenantContext().churchId;

    // The service column is only referenced when scoping applies, which can
    // only happen once the services schema exists (legacy tenants stay valid).
    const serviceFilter =
      serviceIds === null
        ? ''
        : `AND COALESCE("serviceId",
             (SELECT s."id" FROM "services" s WHERE s."key" = 'sunday_school' LIMIT 1))
             = ANY($3::uuid[])`;
    const params: unknown[] = [tenantId, includeInactive];
    if (serviceIds !== null) params.push(serviceIds);

    const rows = await query<DirectoryRow>(
      `SELECT "id", "name", "grade", "description",
              ("image" IS NOT NULL AND "image" <> '') AS "hasImage",
              CASE WHEN "image" IS NOT NULL AND "image" <> '' AND "image" NOT LIKE 'data:%' AND "image" NOT LIKE 'r2:%'
                THEN "image" ELSE NULL END AS "imageUrl",
              FLOOR(EXTRACT(EPOCH FROM "updatedAt"))::bigint::text AS "imageVersion",
              "isActive", "sortOrder"
       FROM "classes"
       WHERE "churchId" = $1
         AND "deletedAt" IS NULL
         AND ($2::boolean OR "isActive" = true)
         ${serviceFilter}
       ORDER BY "sortOrder" ASC, "createdAt" ASC, "id" ASC
       LIMIT 200`,
      params,
    );

    const data = rows.map((row) => {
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
        canEnter: canOpenClassDetails(access, row.id),
      };
    });

    return jsonResponse({ data });
  } catch (error: unknown) {
    console.error('Get class directory error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل جلب قائمة الفصول');
  }
}

export const GET = withTenant(GETHandler);
