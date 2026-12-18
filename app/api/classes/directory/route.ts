import { withTenant } from '@/src/server/tenant/route';
import { query } from '@/src/server/db';
import { ensureDefaultClasses } from '@/src/server/classes';
import { canManageClassStructure } from '@/src/server/access';
import { requireTenantContext } from '@/src/server/tenant/context';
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
  image: string | null;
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
      `SELECT "id", "name", "grade", "description", "image", "isActive", "sortOrder"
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
      return {
        ...row,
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
