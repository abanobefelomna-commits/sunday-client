import { NextResponse } from 'next/server';
import { query } from '@/src/server/db';
import { withResolvedTenant } from '@/src/server/tenant/route';
import { hasServicesSchema, listActiveServices } from '@/src/server/services';

type PublicClassRow = { id: string; name: string; grade: string; serviceId?: string | null };

/**
 * Public class directory for the registration screen.
 *
 * Registration happens before an account exists, so this endpoint exposes only
 * the class identity (id, name, grade) of the resolved church. It never returns
 * children, servants, attendance, or any other tenant data. In a multi-service
 * church it also returns the active services so the applicant can choose the
 * service before the role and class.
 */
async function handler() {
  const schemaPresent = await hasServicesSchema();
  const services = schemaPresent ? await listActiveServices() : [];
  const activeServiceIds = services.map((service) => service.id);
  // Migration 023 documents a missing `serviceId` as Sunday school, so classes
  // created before the service picker existed stay visible in that service.
  const sundayServiceId =
    services.find((service) => service.key === 'sunday_school')?.id ?? null;

  const classes = schemaPresent
    ? activeServiceIds.length > 0
      ? await query<PublicClassRow>(
          `SELECT "id", "name", "grade"::text AS "grade", "serviceId"
           FROM "classes"
           WHERE "deletedAt" IS NULL AND "isActive" = true
             AND ("serviceId" = ANY($1::uuid[])
                  OR ("serviceId" IS NULL AND $2::uuid IS NOT NULL))
           ORDER BY "sortOrder" ASC, "createdAt" ASC, "id" ASC`,
          [activeServiceIds, sundayServiceId],
        )
      : []
    : await query<PublicClassRow>(
        `SELECT "id", "name", "grade"::text AS "grade"
         FROM "classes"
         WHERE "deletedAt" IS NULL AND "isActive" = true
         ORDER BY "createdAt" ASC, "id" ASC`,
      );

  const serviceById = new Map(services.map((service) => [service.id, service.key]));
  const data = classes.map((item) => ({
    ...item,
    serviceKey: item.serviceId
      ? serviceById.get(item.serviceId) ?? null
      : sundayServiceId
        ? 'sunday_school'
        : null,
  }));

  return NextResponse.json(
    {
      data,
      services: services.map((service) => ({
        id: service.id,
        key: service.key,
        name: service.name,
      })),
    },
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
