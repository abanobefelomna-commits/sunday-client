#!/usr/bin/env node
/**
 * Verify an existing church database and, only when explicitly requested,
 * apply the pending tenant migrations 018 through 030 in order after
 * confirming the target identity, migration history, and backup.
 * New tenant databases are provisioned through the generated schema bundle.
 *
 * Read-only:
 *   node scripts/migrate-tenant.mjs --url <connection> --church-id <uuid> --slug <slug>
 * Apply all pending 018-030:
 *   node scripts/migrate-tenant.mjs --url <connection> --church-id <uuid> --slug <slug> \
 *     --apply --backup-reference <snapshot-id> --confirm-tenant-migration
 * Apply one migration:
 *   node scripts/migrate-tenant.mjs ... --migration 019_upgrade_v2 --apply ...
 *
 * The connection URL is never loaded from local .env files or printed.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { neon } from '@neondatabase/serverless';
import { isSamePostgresDatabase } from './lib/postgres-url.mjs';
import { splitStatements } from './lib/sql-split.mjs';
import {
  discoverTenantMigrationFiles,
  normalizeRequestedMigrations,
  validateRequestedMigrations,
} from './lib/tenant-migration-targets.mjs';

function fail(message) {
  console.error(message);
  process.exit(1);
}

const option = (name) => {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
};
const optionAll = (name) => {
  const values = [];
  for (let index = 0; index < process.argv.length; index += 1) {
    if (process.argv[index] === name) values.push(process.argv[index + 1]);
  }
  return values;
};

const url = option('--url')?.trim() || process.env.TENANT_DATABASE_URL?.trim();
const expectedChurchId = option('--church-id')?.trim();
const expectedSlug = option('--slug')?.trim().toLowerCase();
const apply = process.argv.includes('--apply');
const confirm = process.argv.includes('--confirm-tenant-migration');
const backupReference = option('--backup-reference')?.trim();

// Oldest first: each migration is additive and idempotent, but order matters.
const TARGETS = [
  '018_branding_news_synaxarium',
  '019_upgrade_v2',
  '020_class_leader_approval',
  '021_nursery_class',
  '022_attendance_clear',
  '023_services_foundation',
  '024_secondary_service',
  '025_media_metadata',
  '026_services_always_active',
  '027_news_engagement',
  '028_role_decision_notifications',
  '029_r2_media_storage',
  '030_news_service',
];

const requested = normalizeRequestedMigrations(optionAll('--migration'));

if (!url) fail('Provide an explicit --url or TENANT_DATABASE_URL. No local .env fallback is permitted.');
if (!expectedChurchId || !/^[0-9a-f-]{36}$/i.test(expectedChurchId)) {
  fail('--church-id must match the church UUID from the platform registry.');
}
if (!expectedSlug || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(expectedSlug)) {
  fail('--slug must match the church slug from the platform registry.');
}
try {
  validateRequestedMigrations(requested, TARGETS);
} catch (error) {
  fail(error instanceof Error ? error.message : 'Unsupported existing-tenant migration.');
}
if (apply && (!confirm || !backupReference)) {
  fail('Apply requires --confirm-tenant-migration and a verified --backup-reference.');
}
if (!apply && !process.argv.includes('--check')) {
  console.log('Read-only mode. Pass --apply only after confirming the tenant backup and target.');
}

let parsedUrl;
try {
  parsedUrl = new URL(url);
  if (!['postgres:', 'postgresql:'].includes(parsedUrl.protocol) || !parsedUrl.pathname || parsedUrl.pathname === '/') {
    throw new Error('invalid');
  }
} catch {
  fail('The tenant target must be a PostgreSQL connection URL.');
}

const platformUrl = process.env.PLATFORM_DATABASE_URL?.trim();
if (platformUrl && isSamePostgresDatabase(url, platformUrl)) {
  fail('The tenant URL resolves to the platform database. Refusing tenant migration.');
}

const sql = neon(url);
const dir = resolve(process.cwd(), 'db/tenant');
const files = readdirSync(dir).filter((name) => name.endsWith('.sql')).sort();
const discovery = discoverTenantMigrationFiles(TARGETS, files);
if (!discovery.ok) {
  const reasons = [
    discovery.missingTargets.length > 0
      ? `missing SQL files: ${discovery.missingTargets.join(', ')}`
      : null,
    discovery.untrackedMigrations.length > 0
      ? `untracked migrations: ${discovery.untrackedMigrations.join(', ')}`
      : null,
    !discovery.orderedTargets ? 'targets are not in ascending version order' : null,
  ].filter(Boolean);
  fail(`Tenant migration targets are out of sync with db/tenant (${reasons.join('; ')}).`);
}
const nameWithoutExtension = (name) => name.replace(/\.sql$/i, '');
const priorFiles = files.filter((name) => {
  const version = Number(name.slice(0, 3));
  return version >= 3 && version <= 17;
});

/** Verify the key schema objects each migration is responsible for. */
async function inspectTarget(name) {
  if (name === '028_role_decision_notifications') {
    const rows = await sql.query(
      `SELECT pg_get_constraintdef(oid) AS "definition"
       FROM pg_constraint
       WHERE conrelid = to_regclass('public.notifications')
         AND conname = 'notifications_type_check'`,
    );
    const ok = String(rows[0]?.definition ?? '').includes('role_decision');
    return {
      ok,
      detail: ok ? 'role_decision notification type allowed' : 'role_decision notification type missing',
    };
  }
  if (name === '018_branding_news_synaxarium') {
    const rows = await sql.query(
      `SELECT table_name, column_name
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND ((table_name = 'users' AND column_name = 'locale')
           OR (table_name = 'news' AND column_name = 'videoUrl'))`,
    );
    const present = new Set(rows.map((row) => `${row.table_name}.${row.column_name}`));
    const missing = ['users.locale', 'news.videoUrl'].filter((key) => !present.has(key));
    return { ok: missing.length === 0, detail: missing.length === 0 ? 'users.locale and news.videoUrl present' : `missing ${missing.join(', ')}` };
  }
  if (name === '019_upgrade_v2') {
    const [table] = await sql.query(
      `SELECT to_regclass('public.class_leaders') IS NOT NULL AS "present"`,
    );
    const indexes = await sql.query(
      `SELECT indexname FROM pg_indexes
       WHERE schemaname = 'public'
         AND indexname = ANY($1::text[])`,
      [['IDX_class_leaders_servant', 'IDX_class_leaders_class']],
    );
    const ok = table?.present === true && indexes.length === 2;
    return { ok, detail: ok ? 'class_leaders table and indexes present' : 'class_leaders table or its indexes are incomplete' };
  }
  if (name === '020_class_leader_approval') {
    const [table] = await sql.query(
      `SELECT to_regclass('public.class_leadership_requests') IS NOT NULL AS "present"`,
    );
    const indexes = await sql.query(
      `SELECT indexname FROM pg_indexes
       WHERE schemaname = 'public'
         AND indexname = ANY($1::text[])`,
      [['UQ_class_leadership_requests_pending', 'IDX_class_leadership_requests_queue']],
    );
    const ok = table?.present === true && indexes.length === 2;
    return { ok, detail: ok ? 'class_leadership_requests table and indexes present' : 'class_leadership_requests table or its indexes are incomplete' };
  }
  if (name === '021_nursery_class') {
    const [row] = await sql.query(
      `SELECT EXISTS (
         SELECT 1 FROM "classes"
         WHERE "grade"::text = 'nursery' AND "deletedAt" IS NULL
       ) AS "present"`,
    );
    return {
      ok: row?.present === true,
      detail: row?.present === true ? 'nursery class present' : 'nursery class is missing',
    };
  }
  if (name === '022_attendance_clear') {
    const rows = await sql.query(
      `SELECT column_name, is_nullable
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'attendance_sync_operations'
         AND column_name IN ('status', 'action')`,
    );
    const columns = new Map(rows.map((row) => [row.column_name, row.is_nullable]));
    const ok = columns.get('status') === 'YES' && columns.has('action');
    return {
      ok,
      detail: ok
        ? 'attendance_sync_operations.status is nullable and action exists'
        : 'attendance_sync_operations clear-operation schema is incomplete',
    };
  }
  if (name === '023_services_foundation') {
    const [objects] = await sql.query(
      `SELECT
         to_regclass('public.services') IS NOT NULL AS "servicesTable",
         to_regclass('public.user_service_memberships') IS NOT NULL AS "membershipsTable",
         EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public'
             AND table_name = 'classes'
             AND column_name = 'serviceId'
         ) AS "serviceIdColumn"`,
    );
    // Only inspect the seeded rows once the services table and the class column
    // exist, so the read-only report can safely say "pending" on a legacy tenant
    // instead of failing on a missing relation.
    const [seeded] =
      objects?.servicesTable === true && objects?.serviceIdColumn === true
        ? await sql.query(
            `SELECT
               EXISTS (SELECT 1 FROM "services" WHERE "key" = 'sunday_school' AND "isActive" = true) AS "sundaySchool",
               EXISTS (SELECT 1 FROM "services" WHERE "key" = 'preparatory') AS "preparatory",
               NOT EXISTS (
                 SELECT 1 FROM "classes"
                 WHERE "serviceId" IS NULL AND "deletedAt" IS NULL
               ) AS "classesAttached"`,
          )
        : [{ sundaySchool: false, preparatory: false, classesAttached: false }];
    const ok =
      objects?.servicesTable === true &&
      objects?.membershipsTable === true &&
      objects?.serviceIdColumn === true &&
      seeded?.sundaySchool === true &&
      seeded?.preparatory === true &&
      seeded?.classesAttached === true;
    return {
      ok,
      detail: ok
        ? 'services, classes.serviceId, memberships and seeded services are present'
        : 'services foundation schema is incomplete',
    };
  }
  if (name === '024_secondary_service') {
    const [enums] = await sql.query(
      `SELECT
         EXISTS (
           SELECT 1 FROM pg_enum e
           JOIN pg_type t ON t.oid = e.enumtypid
           WHERE t.typname = 'classes_grade_enum' AND e.enumlabel = 'secondary_third'
         ) AS "classGrades",
         EXISTS (
           SELECT 1 FROM pg_enum e
           JOIN pg_type t ON t.oid = e.enumtypid
           WHERE t.typname = 'users_grades_enum' AND e.enumlabel = 'secondary_third'
         ) AS "userGrades"`,
    );
    // The service row lives in a table created by migration 023, so its probe
    // only runs when that table exists. A missing table keeps the report
    // "pending" instead of failing on a missing relation.
    const [objects] = await sql.query(
      `SELECT to_regclass('public.services') IS NOT NULL AS "servicesTable"`,
    );
    let secondaryService = false;
    if (objects?.servicesTable === true) {
      const [row] = await sql.query(
        `SELECT EXISTS (SELECT 1 FROM "services" WHERE "key" = 'secondary') AS "present"`,
      );
      secondaryService = row?.present === true;
    }
    const ok = enums?.classGrades === true && enums?.userGrades === true && secondaryService;
    return {
      ok,
      detail: ok
        ? 'secondary grades and the service row are present'
        : 'secondary service schema is incomplete',
    };
  }
  if (name === '025_media_metadata') {
    const rows = await sql.query(
      `SELECT table_name, column_name
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND ((table_name = 'servants' AND column_name IN ('avatarVersion', 'avatarBytes'))
           OR (table_name = 'users' AND column_name IN ('avatarVersion', 'avatarBytes'))
           OR (table_name = 'children' AND column_name IN ('avatarVersion', 'avatarBytes'))
           OR (table_name = 'classes' AND column_name IN ('imageVersion', 'imageBytes'))
           OR (table_name = 'news' AND column_name IN ('imageVersion', 'imageBytes')))`,
    );
    const ok = rows.length === 10;
    return {
      ok,
      detail: ok
        ? 'media metadata columns are present'
        : 'media metadata columns are incomplete',
    };
  }
  if (name === '026_services_always_active') {
    // Probe only objects that exist, so a legacy tenant reports "pending"
    // instead of failing on a missing relation.
    const [objects] = await sql.query(
      `SELECT
         to_regclass('public.services') IS NOT NULL AS "servicesTable",
         to_regclass('public.user_service_memberships') IS NOT NULL AS "membershipsTable",
         EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public'
             AND table_name = 'classes'
             AND column_name = 'serviceId'
         ) AS "serviceIdColumn"`,
    );
    if (
      objects?.servicesTable !== true ||
      objects?.membershipsTable !== true ||
      objects?.serviceIdColumn !== true
    ) {
      return { ok: false, detail: 'services foundation (023) is not applied yet' };
    }
    const [state] = await sql.query(
      `SELECT
         (SELECT COUNT(*)::int FROM "services"
          WHERE "key" IN ('sunday_school', 'preparatory', 'secondary')
            AND "isActive" = true) AS "activeServices",
         NOT EXISTS (
           SELECT 1 FROM "classes"
           WHERE "serviceId" IS NULL AND "deletedAt" IS NULL
         ) AS "classesAttached",
         NOT EXISTS (
           SELECT 1 FROM "users" u
           WHERE u."role"::text <> 'priest'
             AND NOT EXISTS (
               SELECT 1 FROM "user_roles" ur
               JOIN "roles" r ON r."id" = ur."roleId"
               WHERE ur."userId" = u."id" AND r."code" = 'PRIEST'
             )
             AND NOT EXISTS (
               SELECT 1 FROM "user_service_memberships" m WHERE m."userId" = u."id"
             )
         ) AS "membersCovered"`,
    );
    const ok =
      state?.activeServices === 3 &&
      state?.classesAttached === true &&
      state?.membersCovered === true;
    return {
      ok,
      detail: ok
        ? 'all three services are active and every account has a membership or is a priest'
        : 'services are not all active, a class has no service, or an account has no membership',
    };
  }
  if (name === '029_r2_media_storage') {
    const [objects] = await sql.query(
      `SELECT
         to_regclass('public.media_objects') IS NOT NULL AS "tablePresent",
         (SELECT COUNT(*)::int
          FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'media_objects'
            AND column_name IN (
              'id', 'churchId', 'provider', 'objectKey', 'category', 'entityType',
              'entityId', 'originalFileName', 'mimeType', 'sizeBytes', 'width',
              'height', 'sha256', 'uploadedById', 'deletedAt', 'createdAt', 'updatedAt'
            )) AS "mediaColumns",
         (SELECT COUNT(*)::int
          FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'class_library_files'
            AND column_name IN ('storageProvider', 'storageKey', 'sha256')) AS "libraryColumns",
         (SELECT is_nullable
          FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'class_library_files'
            AND column_name = 'content'
          LIMIT 1) AS "contentNullable"`,
    );
    const constraints = await sql.query(
      `SELECT conname, contype
       FROM pg_constraint
       WHERE conrelid = to_regclass('public.media_objects')`,
    );
    const constraintMap = new Map(
      constraints.map((row) => [String(row.conname), String(row.contype)]),
    );
    const requiredConstraints = [
      ['media_objects_provider_check', 'c'],
      ['media_objects_category_check', 'c'],
      ['media_objects_object_key_unique', 'u'],
    ];
    const missingConstraints = requiredConstraints
      .filter(([name, type]) => constraintMap.get(name) !== type)
      .map(([name]) => name);

    const indexes = await sql.query(
      `SELECT indexname FROM pg_indexes
       WHERE schemaname = 'public'
         AND indexname = ANY($1::text[])`,
      [['IDX_media_objects_church_category', 'IDX_media_objects_entity']],
    );
    const libraryKeyIndex = await sql.query(
      `SELECT c.relname AS "indexname", i.indisunique AS "isUnique"
       FROM pg_index i
       JOIN pg_class c ON c.oid = i.indexrelid
       JOIN pg_class t ON t.oid = i.indrelid
       JOIN pg_namespace n ON n.oid = t.relnamespace
       WHERE n.nspname = 'public'
         AND t.relname = 'class_library_files'
         AND c.relname = 'IDX_class_library_files_storage_key'
       LIMIT 1`,
    );
    const hasLibraryKeyIndex =
      libraryKeyIndex[0]?.indexname === 'IDX_class_library_files_storage_key' &&
      libraryKeyIndex[0]?.isUnique === true;

    const ok =
      objects?.tablePresent === true &&
      objects?.mediaColumns === 17 &&
      objects?.libraryColumns === 3 &&
      objects?.contentNullable === 'YES' &&
      missingConstraints.length === 0 &&
      indexes.length === 2 &&
      hasLibraryKeyIndex;
    return {
      ok,
      detail: ok
        ? 'media_objects metadata table, class_library_files R2 columns/nullable content, constraints and indexes are present'
        : 'R2 media storage schema is incomplete',
    };
  }
  if (name === '030_news_service') {
    const [column] = await sql.query(
      `SELECT COUNT(*)::int AS "columns"
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'news'
         AND column_name = 'serviceId'`,
    );
    const indexes = await sql.query(
      `SELECT indexname FROM pg_indexes
       WHERE schemaname = 'public'
         AND indexname = 'IDX_news_service_created'`,
    );
    const constraints = await sql.query(
      `SELECT 1
       FROM pg_constraint
       WHERE conrelid = to_regclass('public.news')
         AND conname = 'FK_news_service'`,
    );
    const ok =
      column?.columns === 1 &&
      indexes.length === 1 &&
      constraints.length === 1;
    return {
      ok,
      detail: ok
        ? 'news.serviceId column, foreign key and feed index are present'
        : 'news service column, foreign key or feed index is missing',
    };
  }
  if (name === '027_news_engagement') {
    const [objects] = await sql.query(
      `SELECT
         to_regclass('public.news_likes') IS NOT NULL AS "likesTable",
         to_regclass('public.news_comments') IS NOT NULL AS "commentsTable"`,
    );
    if (objects?.likesTable !== true || objects?.commentsTable !== true) {
      return { ok: false, detail: 'news_likes or news_comments table is missing' };
    }
    const indexes = await sql.query(
      `SELECT indexname FROM pg_indexes
       WHERE schemaname = 'public'
         AND indexname = ANY($1::text[])`,
      [['IDX_news_likes_user', 'IDX_news_comments_post', 'IDX_news_comments_author']],
    );
    const [pk] = await sql.query(
      `SELECT COUNT(*)::int AS "columns"
       FROM information_schema.key_column_usage k
       JOIN information_schema.table_constraints t
         ON t.constraint_name = k.constraint_name AND t.table_schema = k.table_schema
       WHERE k.table_schema = 'public'
         AND k.table_name = 'news_likes'
         AND t.constraint_type = 'PRIMARY KEY'`,
    );
    const columns = await sql.query(
      `SELECT table_name, column_name
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND ((table_name = 'news_likes' AND column_name IN ('postId', 'userId'))
           OR (table_name = 'news_comments' AND column_name IN ('id', 'postId', 'authorId', 'body', 'createdAt', 'updatedAt', 'deletedAt')))`,
    );
    const ok =
      indexes.length === 3 &&
      pk?.columns === 2 &&
      columns.length === 9;
    return {
      ok,
      detail: ok
        ? 'news_likes (unique per member) and news_comments tables with indexes are present'
        : 'news engagement columns, indexes or the like primary key are incomplete',
    };
  }
  return { ok: false, detail: 'unknown migration' };
}

try {
  const tableRows = await sql.query(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name = ANY($1::text[])`,
    [['tenant_identity', 'tenant_migrations', 'users', 'servants', 'classes']],
  );
  const tables = new Set(tableRows.map((row) => row.table_name));
  const missingTables = ['tenant_identity', 'tenant_migrations', 'users', 'servants', 'classes']
    .filter((name) => !tables.has(name));
  if (missingTables.length > 0) {
    fail(`Tenant schema is not ready for migrations 018-030; missing required tables: ${missingTables.join(', ')}.`);
  }

  const identities = await sql.query(
    `SELECT "churchId", "slug" FROM "tenant_identity" LIMIT 2`,
  );
  if (
    identities.length !== 1 ||
    String(identities[0].churchId).toLowerCase() !== expectedChurchId.toLowerCase() ||
    String(identities[0].slug).toLowerCase() !== expectedSlug
  ) {
    fail('Tenant identity does not match the church registry target. Refusing migration.');
  }
  console.log('Tenant identity verified against the supplied church registry values.');

  const historyRows = await sql.query(
    `SELECT "name" FROM "tenant_migrations" ORDER BY "name"`,
  );
  const applied = new Set(historyRows.map((row) => nameWithoutExtension(String(row.name))));
  const missingHistory = priorFiles
    .map(nameWithoutExtension)
    .filter((name) => !applied.has(name));
  if (missingHistory.length > 0) {
    fail(`Tenant migration history is incomplete through 017: ${missingHistory.join(', ')}.`);
  }
  console.log('Tenant migration history through 017 is complete.');

  // ---- Read-only report -----------------------------------------------------
  if (!apply) {
    for (const name of TARGETS) {
      const recorded = applied.has(name);
      const schema = await inspectTarget(name);
      if (recorded && schema.ok) {
        console.log(`${name}: recorded and verified (${schema.detail}).`);
      } else if (recorded || schema.ok) {
        console.error(`${name}: history and schema are inconsistent; manual review is required (${schema.detail}).`);
        process.exitCode = 1;
      } else {
        console.log(`${name}: pending.`);
      }
    }
    process.exit();
  }

  // ---- Apply ---------------------------------------------------------------
  const queue = requested.length
    ? TARGETS.filter((name) => requested.includes(name))
    : TARGETS.filter((name) => !applied.has(name));
  if (queue.includes('030_news_service')) {
    const legacy = await inspectTarget('023_services_foundation');
    if (!legacy.ok) {
      fail('030_news_service requires migration 023_services_foundation to be recorded and verified.');
    }
  }

  if (queue.length === 0) {
    for (const name of TARGETS) {
      const schema = await inspectTarget(name);
      if (!schema.ok) {
        fail(`${name} is recorded but its schema is incomplete; refusing to continue.`);
      }
    }
    console.log('All target migrations 018-030 are already recorded and verified; no changes made.');
    process.exit(0);
  }

  for (const name of TARGETS) {
    if (queue.includes(name) || !applied.has(name)) continue;
    const schema = await inspectTarget(name);
    if (!schema.ok) {
      fail(`${name} is recorded but its schema is incomplete; manual review is required.`);
    }
  }

  for (const name of queue) {
    if (applied.has(name)) {
      const schema = await inspectTarget(name);
      if (!schema.ok) fail(`${name} is recorded but its schema is incomplete; refusing to reapply it.`);
      console.log(`${name} is already recorded and verified; skipping.`);
      continue;
    }

    const fileName = `${name}.sql`;
    const migrationSql = readFileSync(resolve(dir, fileName), 'utf8');
    const statements = splitStatements(migrationSql);
    // `ALTER TYPE ... ADD VALUE` must commit on its own: the new label cannot be
    // used in the same transaction that adds it. Run those statements first
    // (individually and idempotently) and keep the rest transactional.
    const enumStatements = statements.filter((statement) =>
      /\bALTER\s+TYPE\b[\s\S]*?\bADD\s+VALUE\b/i.test(statement),
    );
    const transactional = statements.filter((statement) => !enumStatements.includes(statement));
    console.log(`Applying ${name} (${statements.length} statements)...`);
    for (const statement of enumStatements) {
      await sql.query(statement);
    }
    if (transactional.length > 0) {
      await sql.transaction(transactional.map((statement) => sql.query(statement)));
    }

    const [verifiedHistory] = await sql.query(
      `SELECT EXISTS (
         SELECT 1 FROM "tenant_migrations" WHERE "name" = $1
       ) AS "applied"`,
      [name],
    );
    const schema = await inspectTarget(name);
    if (verifiedHistory?.applied !== true || !schema.ok) {
      fail(`${name} did not pass post-application verification (${schema.detail}). Preserve the database and investigate.`);
    }
    applied.add(name);
    console.log(`${name} applied and verified (${schema.detail}).`);
  }

  console.log('Tenant migrations applied and verified for the registry-matched tenant.');
  console.log('Operator confirmed a recoverable backup before the migration.');
} catch (error) {
  console.error(
    'Tenant migration check or apply failed:',
    error instanceof Error ? error.name : 'UnknownError',
  );
  process.exitCode = 1;
}
