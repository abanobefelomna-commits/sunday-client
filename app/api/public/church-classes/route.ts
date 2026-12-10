import { NextResponse } from 'next/server';
import { query } from '@/src/server/db';
import { withResolvedTenant } from '@/src/server/tenant/route';

/**
 * Public class directory for the registration screen.
 *
 * Registration happens before an account exists, so this endpoint exposes only
 * the class identity (id, name, grade) of the resolved church. It never returns
 * children, servants, attendance, or any other tenant data.
 */
async function handler() {
  const classes = await query<{ id: string; name: string; grade: string }>(
    `SELECT "id", "name", "grade"::text AS "grade"
     FROM "classes"
     WHERE "deletedAt" IS NULL AND "isActive" = true
     ORDER BY "createdAt" ASC, "id" ASC`,
  );

  return NextResponse.json(
    { data: classes },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function GET(req: Request) {
  const requestedSlug = new URL(req.url).searchParams.get('church');
  const slug = requestedSlug && /^[a-z0-9-]{2,63}$/.test(requestedSlug.trim().toLowerCase())
    ? requestedSlug.trim().toLowerCase()
    : null;

  return withResolvedTenant(req, slug, handler);
}
