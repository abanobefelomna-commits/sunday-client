import test from 'node:test';
import assert from 'node:assert/strict';
import { neon } from '@neondatabase/serverless';

import { databaseUrl, platformDatabaseUrl, loadEnv } from '../helpers/env.mjs';

loadEnv();

const tenantUrl = databaseUrl();
const platformUrl = platformDatabaseUrl();
const skipTenant = tenantUrl ? false : 'DATABASE_URL is not configured';
const skipPlatform = platformUrl ? false : 'PLATFORM_DATABASE_URL is not configured';

const tenant = tenantUrl ? neon(tenantUrl) : null;
const platform = platformUrl ? neon(platformUrl) : null;

const EXISTING_CHURCH_ID = 'c0000000-0000-4000-8000-000000000001';

test('class leader column exists and every legacy leader role has an assignment', { skip: skipTenant }, async () => {
  const columns = await tenant.query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'classes' AND column_name = 'leadServantId'`,
  );
  assert.equal(columns.length, 1, 'classes.leadServantId must exist');

  const [legacy] = await tenant.query(
    `SELECT count(*)::int AS c
     FROM "classes" c
     WHERE c."leadServantId" IS NULL
       AND EXISTS (
         SELECT 1
         FROM "servants" s
         JOIN "servants_classes" sc ON sc."servantsId" = s."id"
         WHERE sc."classesId" = c."id" AND s."role" = 'قائد فصل'
       )`,
  );
  assert.equal(legacy.c, 0, 'legacy class leaders must be preserved through leadServantId');

  const [counts] = await tenant.query(
    `SELECT
       (SELECT count(*)::int FROM "servants") AS servants,
       (SELECT count(*)::int FROM "children") AS children,
       (SELECT count(*)::int FROM "users") AS users`,
  );
  assert.ok(counts.servants >= 12, 'existing servants must remain');
  assert.ok(counts.children >= 39, 'existing children must remain');
  assert.ok(counts.users >= 25, 'existing users must remain');
});

test('auth schema required by registration and email verification is applied', { skip: skipTenant }, async () => {
  const columns = await tenant.query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'servantRole'`,
  );
  assert.equal(columns.length, 1, 'users.servantRole must exist for registration and verification');

  const [migration] = await tenant.query(
    `SELECT count(*)::int AS c FROM "tenant_migrations" WHERE "name" = '005_security_hardening'`,
  );
  assert.equal(migration.c, 1, 'security-hardening migration must be recorded');

  const [unlinked] = await tenant.query(
    `SELECT count(*)::int AS c
     FROM "servants" s
     WHERE s."userId" IS NULL
       AND EXISTS (
         SELECT 1 FROM "users" u
         WHERE (
           (NULLIF(btrim(s."email"), '') IS NOT NULL AND lower(btrim(s."email")) = lower(btrim(u."email")))
           OR (NULLIF(btrim(s."phone"), '') IS NOT NULL AND btrim(s."phone") = btrim(u."phone"))
         )
         AND NOT EXISTS (SELECT 1 FROM "servants" linked WHERE linked."userId" = u."id")
       )`,
  );
  assert.equal(unlinked.c, 0, 'unambiguous servant/user matches must be linked');
});

test('servant attendance is unique per meeting and servant, not per date', { skip: skipTenant }, async () => {
  const [table] = await tenant.query(`SELECT to_regclass('public.servant_attendance') AS name`);
  assert.equal(table.name, 'servant_attendance');

  const [sessions] = await tenant.query(
    `SELECT to_regclass('public.servant_attendance_sessions') AS name`,
  );
  assert.equal(sessions.name, 'servant_attendance_sessions', 'meeting sessions table must exist');

  const indexes = await tenant.query(
    `SELECT indexname FROM pg_indexes
     WHERE schemaname = 'public'
       AND tablename IN ('servant_attendance', 'servant_attendance_sessions')`,
  );
  const indexNames = new Set(indexes.map((row) => row.indexname));
  assert.equal(
    indexNames.has('UQ_servant_attendance_session_servant'),
    true,
    'one attendance row per (session, servant) index must exist',
  );
  assert.equal(
    indexNames.has('UQ_servant_attendance_legacy_servant_date'),
    true,
    'legacy rows without a session keep one-per-day protection',
  );
  assert.equal(
    indexNames.has('UQ_servant_attendance_sessions_class_date_meeting'),
    true,
    'one session per (class, date, meeting) must be enforced',
  );

  const constraints = await tenant.query(
    `SELECT conname FROM pg_constraint
     WHERE conrelid = 'servant_attendance'::regclass AND contype = 'u'`,
  );
  assert.equal(
    constraints.some((row) => row.conname === 'UQ_servant_attendance_servant_date'),
    false,
    'the old servant/date constraint must be replaced so meetings can repeat per day',
  );

  const columns = await tenant.query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'servant_attendance'`,
  );
  const names = new Set(columns.map((row) => row.column_name));
  for (const required of [
    'servantId',
    'classId',
    'date',
    'status',
    'recordedBy',
    'churchId',
    'sessionId',
    'updatedBy',
  ]) {
    assert.equal(names.has(required), true, `servant_attendance.${required} must exist`);
  }

  const sessionColumns = await tenant.query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'servant_attendance_sessions'`,
  );
  const sessionNames = new Set(sessionColumns.map((row) => row.column_name));
  for (const required of ['churchId', 'classId', 'date', 'meetingKey', 'createdBy', 'updatedBy']) {
    assert.equal(
      sessionNames.has(required),
      true,
      `servant_attendance_sessions.${required} must exist`,
    );
  }
});

test('promotion history table exists and preserves source and destination classes', { skip: skipTenant }, async () => {
  const [table] = await tenant.query(`SELECT to_regclass('public.class_promotions') AS name`);
  assert.equal(table.name, 'class_promotions');

  const columns = await tenant.query(
    `SELECT column_name, is_nullable FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'class_promotions'`,
  );
  const byName = new Map(columns.map((row) => [row.column_name, row.is_nullable]));
  for (const required of ['childId', 'fromClassId', 'toClassId', 'academicYear', 'promotedBy', 'promotedAt']) {
    assert.equal(byName.has(required), true, `class_promotions.${required} must exist`);
  }
  assert.equal(byName.get('childId'), 'NO');
  assert.equal(byName.get('fromClassId'), 'YES', 'deleted source classes must not erase history');
});

test('the Virgin Mary church and its data survive with an active invitation code', { skip: skipPlatform }, async () => {
  const [church] = await platform.query(
    `SELECT "name", "status", "isLifetimeFree"
     FROM "churches" WHERE "id" = $1`,
    [EXISTING_CHURCH_ID],
  );
  assert.ok(church, 'existing church must remain');
  assert.equal(church.name, 'كنيسة السيدة العذراء مريم');
  assert.equal(church.status, 'active');
  assert.equal(church.isLifetimeFree, true);

  // Platform migration 009 deliberately allows several concurrent single-use
  // administrator and priest invitation codes per church (and 016 binds an
  // administrator code to a service). Only the shared join code is a
  // one-per-church code, so that is the only purpose with a uniqueness rule.
  const [joinCodes] = await platform.query(
    `SELECT count(*)::int AS c FROM "church_codes"
     WHERE "churchId" = $1 AND "purpose" = 'join' AND "revoked" = false`,
    [EXISTING_CHURCH_ID],
  );
  assert.equal(joinCodes.c, 1, 'the church must have exactly one active shared join code');

  const duplicates = await platform.query(
    `SELECT "churchId" FROM "church_codes"
     WHERE "revoked" = false AND "purpose" = 'join'
     GROUP BY "churchId" HAVING count(*) > 1`,
  );
  assert.equal(duplicates.length, 0, 'no church may have two active shared join codes');
});
