import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { neon } from '@neondatabase/serverless';

import { databaseUrl, loadEnv } from '../helpers/env.mjs';
import {
  createServiceMembershipRequest,
  hasServicesSchema,
  invalidateServicesSchemaCache,
  loadServiceAccess,
  upsertServiceMembership,
} from '../../src/server/services.ts';
import { runWithTenant } from '../../src/server/tenant/context.ts';

/**
 * Phase 2 integration tests: per-service memberships on a TEST database.
 *
 * Opt-in only (RUN_INTEGRATION=1) and refused for production-looking URLs by
 * tests/helpers/env.mjs. Every row created here uses a unique e-mail prefix and
 * is removed in `after`; memberships disappear with their user (ON DELETE
 * CASCADE). No existing user, class or membership is read back or modified.
 */

loadEnv();

const url = databaseUrl();
const skip = url ? false : 'DATABASE_URL is not configured (set RUN_INTEGRATION=1 for a test database)';
const sql = url ? neon(url) : null;

const RUN = randomUUID().slice(0, 8);
const EMAIL_PREFIX = `phase2-${RUN}-`;
const CHURCH_ID = 'c0000000-0000-4000-8000-000000000001';

const tenantContext = () => ({
  churchId: CHURCH_ID,
  slug: 'sunday-school',
  name: 'Phase 2 test church',
  status: 'active',
  verificationStatus: 'verified',
  isLifetimeFree: true,
  connectionString: url,
  databaseName: null,
  databaseHost: null,
  timezone: 'Africa/Cairo',
});

const inTenant = (fn) => runWithTenant(tenantContext(), fn);

const users = {};
const serviceIds = {};
let ready = false;

async function createUser(label, role, servantRole) {
  const phone = `0${Math.floor(1000000000 + Math.random() * 8999999999)}`;
  const rows = await sql.query(
    `INSERT INTO "users"
       ("id", "name", "email", "emailVerified", "isActive", "phone", "password",
        "role", "servantRole", "grades", "createdAt", "updatedAt")
     VALUES (uuid_generate_v4(), $1, $2, false, true, $3, 'not-a-real-hash',
             $4, $5, '{}'::users_grades_enum[], now(), now())
     RETURNING "id"`,
    [`Phase2 ${label}`, `${EMAIL_PREFIX}${label}@example.invalid`, phone, role, servantRole],
  );
  return rows[0].id;
}

async function membershipOf(userId, serviceKey) {
  const rows = await sql.query(
    `SELECT m."role", m."status"
     FROM "user_service_memberships" m
     JOIN "services" s ON s."id" = m."serviceId"
     WHERE m."userId" = $1 AND s."key" = $2`,
    [userId, serviceKey],
  );
  return rows[0] ?? null;
}

async function membershipCount(userId) {
  const rows = await sql.query(
    `SELECT COUNT(*)::int AS c FROM "user_service_memberships" WHERE "userId" = $1`,
    [userId],
  );
  return rows[0].c;
}

before(async () => {
  if (skip) return;
  invalidateServicesSchemaCache();

  const present = await inTenant(() => hasServicesSchema());
  if (!present) return;

  const services = await sql.query(`SELECT "id", "key", "isActive" FROM "services"`);
  for (const row of services) {
    if (row.isActive) serviceIds[row.key] = row.id;
  }
  if (!serviceIds.sunday_school || !serviceIds.preparatory || !serviceIds.secondary) return;

  users.servant = await createUser('servant', 'servant', 'servant');
  users.leader = await createUser('leader', 'servant', 'servant');
  users.admin = await createUser('admin', 'admin', 'admin');
  users.priest = await createUser('priest', 'priest', 'priest');
  ready = true;
});

after(async () => {
  if (skip) return;
  await sql.query(`DELETE FROM "users" WHERE "email" LIKE $1`, [`${EMAIL_PREFIX}%`]);
});

const guard = (t) => {
  if (!ready) {
    t.skip('test database needs services 023-026 applied with all three services active');
    return false;
  }
  return true;
};

test('the database refuses a second membership for the same account and service', { skip }, async (t) => {
  if (!guard(t)) return;

  await sql.query(
    `INSERT INTO "user_service_memberships" ("userId", "serviceId", "role", "status")
     VALUES ($1, $2, 'servant', 'pending')`,
    [users.servant, serviceIds.preparatory],
  );
  await assert.rejects(
    () =>
      sql.query(
        `INSERT INTO "user_service_memberships" ("userId", "serviceId", "role", "status")
         VALUES ($1, $2, 'admin', 'active')`,
        [users.servant, serviceIds.preparatory],
      ),
    /duplicate key|UQ_user_service_memberships_user_service/,
  );
  assert.deepEqual(await membershipOf(users.servant, 'preparatory'), {
    role: 'servant',
    status: 'pending',
  });

  await sql.query(`DELETE FROM "user_service_memberships" WHERE "userId" = $1`, [users.servant]);
});

test('the database refuses unknown roles and statuses', { skip }, async (t) => {
  if (!guard(t)) return;

  await assert.rejects(
    () =>
      sql.query(
        `INSERT INTO "user_service_memberships" ("userId", "serviceId", "role", "status")
         VALUES ($1, $2, 'priest', 'active')`,
        [users.servant, serviceIds.secondary],
      ),
    /CHK_user_service_memberships_role|check constraint/i,
  );
  await assert.rejects(
    () =>
      sql.query(
        `INSERT INTO "user_service_memberships" ("userId", "serviceId", "role", "status")
         VALUES ($1, $2, 'servant', 'approved')`,
        [users.servant, serviceIds.secondary],
      ),
    /CHK_user_service_memberships_status|check constraint/i,
  );
  assert.equal(await membershipCount(users.servant), 0);
});

test('a new account has no membership until one is requested', { skip }, async (t) => {
  if (!guard(t)) return;
  for (const label of ['servant', 'leader', 'admin', 'priest']) {
    assert.equal(await membershipCount(users[label]), 0, `${label} must start with no membership`);
  }
});

test('insert-only upsert never rewrites an existing membership', { skip }, async (t) => {
  if (!guard(t)) return;

  const created = await inTenant(() =>
    upsertServiceMembership({
      userId: users.servant,
      serviceKey: 'sunday_school',
      role: 'servant',
      status: 'pending',
      overwrite: false,
    }),
  );
  assert.equal(created, true);

  const second = await inTenant(() =>
    upsertServiceMembership({
      userId: users.servant,
      serviceKey: 'sunday_school',
      role: 'admin',
      status: 'active',
      overwrite: false,
    }),
  );
  assert.equal(second, false, 'an existing membership must not be reported as granted');
  assert.deepEqual(await membershipOf(users.servant, 'sunday_school'), {
    role: 'servant',
    status: 'pending',
  });
});

test('servant joins a second service with the same account; duplicates are refused', { skip }, async (t) => {
  if (!guard(t)) return;

  // Same account, second service: a pending membership of its own.
  const first = await inTenant(() =>
    createServiceMembershipRequest({
      userId: users.servant,
      serviceKey: 'preparatory',
      role: 'servant',
      status: 'pending',
    }),
  );
  assert.equal(first.ok, true);
  assert.equal(first.status, 'pending');

  // Pending: nothing granted yet, in either service.
  let snapshot = await inTenant(() => loadServiceAccess(users.servant, { priest: false }));
  assert.deepEqual(snapshot.serviceIds, []);
  assert.deepEqual(snapshot.adminServiceIds, []);

  // A repeated request is a conflict, never a second row.
  const repeat = await inTenant(() =>
    createServiceMembershipRequest({
      userId: users.servant,
      serviceKey: 'preparatory',
      role: 'servant',
      status: 'pending',
    }),
  );
  assert.deepEqual(repeat, { ok: false, code: 'ALREADY_MEMBER' });

  // Concurrent duplicates still yield exactly one row.
  const burst = await Promise.all(
    Array.from({ length: 4 }, () =>
      inTenant(() =>
        createServiceMembershipRequest({
          userId: users.servant,
          serviceKey: 'secondary',
          role: 'servant',
          status: 'pending',
        }),
      ),
    ),
  );
  assert.equal(burst.filter((outcome) => outcome.ok).length, 1);
  const rows = await sql.query(
    `SELECT COUNT(*)::int AS c FROM "user_service_memberships" m
     JOIN "services" s ON s."id" = m."serviceId"
     WHERE m."userId" = $1 AND s."key" = 'secondary'`,
    [users.servant],
  );
  assert.equal(rows[0].c, 1);

  // Approval by a manager activates exactly that service.
  await sql.query(
    `UPDATE "user_service_memberships" SET "status" = 'active', "decidedBy" = $2, "decidedAt" = now()
     WHERE "userId" = $1 AND "serviceId" = $3`,
    [users.servant, users.admin, serviceIds.preparatory],
  );
  snapshot = await inTenant(() => loadServiceAccess(users.servant, { priest: false }));
  assert.deepEqual(snapshot.serviceIds, [serviceIds.preparatory]);
  assert.deepEqual(snapshot.adminServiceIds, []);
  assert.equal(snapshot.allServices, false);
});

test('a rejected request can be re-opened, an active membership cannot be overwritten', { skip }, async (t) => {
  if (!guard(t)) return;

  await sql.query(
    `UPDATE "user_service_memberships" SET "status" = 'rejected'
     WHERE "userId" = $1 AND "serviceId" = $2`,
    [users.servant, serviceIds.secondary],
  );
  const reopened = await inTenant(() =>
    createServiceMembershipRequest({
      userId: users.servant,
      serviceKey: 'secondary',
      role: 'servant',
      status: 'pending',
    }),
  );
  assert.equal(reopened.ok, true);
  assert.equal(reopened.status, 'pending');

  // The active preparatory membership is untouched by another request.
  const again = await inTenant(() =>
    createServiceMembershipRequest({
      userId: users.servant,
      serviceKey: 'preparatory',
      role: 'servant',
      status: 'pending',
    }),
  );
  assert.deepEqual(again, { ok: false, code: 'ALREADY_MEMBER' });
  assert.deepEqual(await membershipOf(users.servant, 'preparatory'), {
    role: 'servant',
    status: 'active',
  });
});

test('class leader membership stays pending until a manager approves it', { skip }, async (t) => {
  if (!guard(t)) return;

  const requested = await inTenant(() =>
    createServiceMembershipRequest({
      userId: users.leader,
      serviceKey: 'secondary',
      role: 'class_leader',
      status: 'pending',
    }),
  );
  assert.equal(requested.ok, true);
  assert.equal(requested.status, 'pending');

  let snapshot = await inTenant(() => loadServiceAccess(users.leader, { priest: false }));
  assert.deepEqual(snapshot.serviceIds, [], 'pending leadership grants no service');

  await sql.query(
    `UPDATE "user_service_memberships" SET "status" = 'active', "decidedBy" = $2, "decidedAt" = now()
     WHERE "userId" = $1 AND "serviceId" = $3`,
    [users.leader, users.admin, serviceIds.secondary],
  );
  snapshot = await inTenant(() => loadServiceAccess(users.leader, { priest: false }));
  assert.deepEqual(snapshot.serviceIds, [serviceIds.secondary]);
  assert.deepEqual(snapshot.adminServiceIds, [], 'a class leader administers nothing');
  assert.equal(snapshot.memberships[0].role, 'class_leader');
});

test('administrator of one service is not an administrator of another', { skip }, async (t) => {
  if (!guard(t)) return;

  assert.equal(
    await inTenant(() =>
      upsertServiceMembership({
        userId: users.admin,
        serviceKey: 'sunday_school',
        role: 'admin',
        status: 'active',
        overwrite: false,
      }),
    ),
    true,
  );
  // Plain membership (not admin) in a second service.
  assert.equal(
    await inTenant(() =>
      upsertServiceMembership({
        userId: users.admin,
        serviceKey: 'preparatory',
        role: 'servant',
        status: 'active',
        overwrite: false,
      }),
    ),
    true,
  );

  const snapshot = await inTenant(() => loadServiceAccess(users.admin, { priest: false }));
  assert.deepEqual(snapshot.adminServiceIds, [serviceIds.sunday_school]);
  assert.deepEqual(
    [...snapshot.serviceIds].sort(),
    [serviceIds.sunday_school, serviceIds.preparatory].sort(),
  );
  assert.ok(!snapshot.adminServiceIds.includes(serviceIds.preparatory));
  assert.ok(!snapshot.adminServiceIds.includes(serviceIds.secondary));
});

test('a priest reaches every active service with no membership rows', { skip }, async (t) => {
  if (!guard(t)) return;

  const snapshot = await inTenant(() => loadServiceAccess(users.priest, { priest: true }));
  assert.equal(snapshot.allServices, true);
  for (const id of [serviceIds.sunday_school, serviceIds.preparatory, serviceIds.secondary]) {
    assert.ok(snapshot.serviceIds.includes(id), 'priest sees every active service');
    assert.ok(snapshot.adminServiceIds.includes(id), 'priest administers every service');
  }
  assert.equal(await membershipCount(users.priest), 0, 'a priest never needs membership rows');
});

test('an unknown account sees no service at all', { skip }, async (t) => {
  if (!guard(t)) return;

  const snapshot = await inTenant(() => loadServiceAccess(randomUUID(), { priest: false }));
  assert.deepEqual(snapshot.serviceIds, []);
  assert.deepEqual(snapshot.adminServiceIds, []);
  assert.equal(snapshot.allServices, false);
});

test('deleting an account removes only that account memberships', { skip }, async (t) => {
  if (!guard(t)) return;

  const throwaway = await createUser('throwaway', 'servant', 'servant');
  await sql.query(
    `INSERT INTO "user_service_memberships" ("userId", "serviceId", "role", "status")
     VALUES ($1, $2, 'servant', 'active')`,
    [throwaway, serviceIds.sunday_school],
  );
  const adminCountBefore = await membershipCount(users.admin);
  await sql.query(`DELETE FROM "users" WHERE "id" = $1`, [throwaway]);
  assert.equal(await membershipCount(throwaway), 0);
  assert.equal(await membershipCount(users.admin), adminCountBefore, 'other accounts are unaffected');
});
