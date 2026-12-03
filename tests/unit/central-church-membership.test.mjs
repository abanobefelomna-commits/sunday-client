import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

/**
 * Login must resolve the church automatically from the central Platform
 * Database. Tenant databases are never probed to discover where a user lives,
 * and an email that maps to more than one church is refused instead of guessed.
 */

test('the membership index is the only source used to resolve a login church', () => {
  const memberships = read('src/server/platform/memberships.ts');

  assert.match(memberships, /export async function findActiveMembershipsByIdentifier/);
  assert.match(memberships, /FROM "user_memberships" m/);
  assert.match(memberships, /JOIN "churches" c ON c\."id" = m\."churchId"/);
  assert.match(memberships, /JOIN "tenant_connections" tc ON tc\."churchId" = c\."id"/);
  assert.match(memberships, /c\."status" = 'active'/);
  assert.match(memberships, /m\."isActive" = true/);

  // Every read/write goes through the platform helpers only.
  assert.match(memberships, /platformQuery/);
  assert.match(memberships, /platformQueryOne/);
  assert.doesNotMatch(memberships, /from '\.\.\/db'/);
});

test('central login uses the index, refuses ambiguity and never trusts a cookie', () => {
  const login = read('app/api/auth/login/route.ts');

  assert.match(login, /findActiveMembershipsByIdentifier\(identifier\)/);
  assert.match(login, /if \(!hostBound && !explicitSlug\)/);
  assert.match(login, /memberships\.length === 0/);
  assert.match(login, /memberships\.length > 1/);
  assert.match(login, /code: 'AMBIGUOUS_CHURCH_MEMBERSHIP'/);
  assert.match(login, /status: 409/);
  assert.match(login, /explicitSlug = memberships\[0\]\.slug/);
  assert.match(login, /\{ ignoreCookie: true \}/);

  // Tenant hosts keep winning; a membership lookup is skipped there.
  assert.match(login, /hostIdentifiesTenant\(req\)/);

  // The password is always verified inside the resolved church before a
  // session is minted.
  const verify = login.indexOf('verifyPassword(user.password, password)');
  const mint = login.indexOf('signAccessToken(payload)');
  assert.ok(verify > -1 && mint > -1 && verify < mint, 'password verification must precede tokens');
});

test('memberships stay synchronized when accounts are created, updated or deleted', () => {
  const register = read('app/api/auth/register/route.ts');
  assert.match(register, /upsertUserMembership\(/);
  assert.match(register, /removeUserMembership\(/);
  assert.match(register, /hasGlobalEmailMembership\(email\)/);

  const provisioning = read('src/server/platform/provisioning.ts');
  assert.match(provisioning, /upsertUserMembership\(/);

  const users = read('app/api/users/[id]/route.ts');
  assert.match(users, /upsertUserMembership\(/);
  assert.match(users, /isActive: updatedUser\.isActive !== false/);

  const servants = read('app/api/servants/[id]/route.ts');
  assert.match(servants, /removeUserMembership\(/);
});

test('the additive migration and the backfill are idempotent and non-destructive', () => {
  const migrationPath = resolve(process.cwd(), 'db/platform/007_user_memberships.sql');
  assert.equal(existsSync(migrationPath), true);
  const migration = read('db/platform/007_user_memberships.sql');

  assert.match(migration, /CREATE TABLE IF NOT EXISTS "user_memberships"/);
  assert.match(migration, /REFERENCES "churches"\("id"\) ON DELETE CASCADE/);
  assert.match(migration, /UNIQUE \("churchId", "userId"\)/);
  assert.match(migration, /ON "user_memberships" \(lower\("email"\)\)/);
  assert.doesNotMatch(migration, /DROP TABLE|TRUNCATE|DELETE FROM/);

  const backfill = read('scripts/backfill-user-memberships.mjs');
  assert.match(backfill, /ON CONFLICT \("churchId", "userId"\) DO UPDATE/);
  assert.match(backfill, /SELECT "id", "email", "phone", "isActive" FROM "users"/);
  assert.doesNotMatch(backfill, /UPDATE "users"|DELETE FROM "users"/);

  const schema = read('scripts/lib/platform-schema.mjs');
  assert.match(schema, /'user_memberships'/);
});
