import { platformQuery, platformQueryOne } from './db';
import { normalizeEmail } from '../auth';

export interface ActiveMembershipMatch {
  churchId: string;
  slug: string;
  name: string;
  userId: string;
}

/**
 * Record or update a user's central church membership in the Platform Database.
 * Keeps `user_memberships` synchronized whenever accounts are provisioned,
 * registered, updated, or removed.
 */
export async function upsertUserMembership(input: {
  churchId: string;
  userId: string;
  email: string;
  phone?: string | null;
  isActive?: boolean;
}): Promise<void> {
  const email = normalizeEmail(input.email);
  const phone = input.phone?.trim() || null;
  const isActive = input.isActive !== false;

  await platformQuery(
    `INSERT INTO "user_memberships"
       ("id", "churchId", "userId", "email", "phone", "isActive", "createdAt", "updatedAt")
     VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5, now(), now())
     ON CONFLICT ("churchId", "userId") DO UPDATE
     SET "email" = EXCLUDED."email",
         "phone" = EXCLUDED."phone",
         "isActive" = EXCLUDED."isActive",
         "updatedAt" = now()`,
    [input.churchId, input.userId, email, phone, isActive],
  );
}

/**
 * Remove a user's central church membership when their tenant account is
 * deleted or rolled back.
 */
export async function removeUserMembership(input: {
  churchId: string;
  userId: string;
}): Promise<void> {
  await platformQuery(
    `DELETE FROM "user_memberships" WHERE "churchId" = $1 AND "userId" = $2`,
    [input.churchId, input.userId],
  );
}

/**
 * Resolve which active church(es) a login identifier (email or phone) belongs
 * to using the central Platform Database only — never probing tenant DBs.
 */
export async function findActiveMembershipsByIdentifier(
  rawIdentifier: string,
): Promise<ActiveMembershipMatch[]> {
  const trimmed = rawIdentifier.trim();
  if (!trimmed) return [];

  const isEmail = trimmed.includes('@');
  const identifier = isEmail ? normalizeEmail(trimmed) : trimmed;

  return platformQuery<ActiveMembershipMatch>(
    `SELECT c."id" AS "churchId", c."slug", c."name", m."userId"
     FROM "user_memberships" m
     JOIN "churches" c ON c."id" = m."churchId"
     JOIN "tenant_connections" tc ON tc."churchId" = c."id"
     WHERE c."status" = 'active'
       AND m."isActive" = true
       AND ${isEmail ? 'lower(m."email") = $1' : 'm."phone" = $1'}
     ORDER BY m."createdAt" ASC`,
    [identifier],
  );
}

/**
 * Enforce global email uniqueness across churches during new registrations so
 * every new account resolves unambiguously to a single church at login.
 */
export async function hasGlobalEmailMembership(email: string): Promise<boolean> {
  const normalized = normalizeEmail(email);
  if (!normalized) return false;
  const row = await platformQueryOne<{ id: string }>(
    `SELECT m."id"
     FROM "user_memberships" m
     JOIN "churches" c ON c."id" = m."churchId"
     WHERE c."status" <> 'archived'
       AND lower(m."email") = $1
     LIMIT 1`,
    [normalized],
  );
  return Boolean(row);
}
