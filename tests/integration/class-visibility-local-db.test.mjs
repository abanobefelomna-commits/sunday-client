import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Runs the exact SQL of `/api/classes/directory` against a LOCAL throwaway
 * PostgreSQL with synthetic data (two tenant databases, two services).
 *
 * Opt-in: set PGHOST/PGPORT/PGUSER of a disposable server and
 * `CLASS_VISIBILITY_LOCAL_DB=1`. It refuses any production-looking host and
 * only creates/drops the databases `cv_tenant_a` and `cv_tenant_b`.
 */
const enabled = process.env.CLASS_VISIBILITY_LOCAL_DB === '1';
const host = process.env.PGHOST ?? '';
const skip = !enabled
  ? 'set CLASS_VISIBILITY_LOCAL_DB=1 and PGHOST/PGPORT/PGUSER for a disposable Postgres'
  : /prod|live/i.test(host)
    ? 'refusing a production-looking PGHOST'
    : false;

const psql = (db, sql) =>
  execFileSync('psql', ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-d', db, '-c', sql], {
    encoding: 'utf8',
  }).trim();

const route = readFileSync(resolve(process.cwd(), 'app/api/classes/directory/route.ts'), 'utf8');
const body = route.match(/query<DirectoryRow>\(\s*`([\s\S]*?)`,\s*params/)[1];
const serviceFilter = route.match(/: `(AND COALESCE\("serviceId",[\s\S]*?ANY\(\$3::uuid\[\]\))`/)[1];

function directorySql({ church, includeInactive, serviceIds }) {
  // Same text as the route; parameters are inlined as literals.
  const filter = serviceIds === null ? '' : serviceFilter.replace('$3::uuid[]', `ARRAY[${serviceIds.map((id) => `'${id}'`).join(',') || 'NULL'}]::uuid[]`);
  return body
    .replace('${serviceFilter}', filter)
    .replace('$1', `'${church}'`)
    .replace('$2::boolean', `${includeInactive}::boolean`);
}

const CHURCH_A = '00000000-0000-4000-8000-0000000000a1';
const CHURCH_B = '00000000-0000-4000-8000-0000000000b1';
const SUNDAY = '10000000-0000-4000-8000-000000000001';
const PREP = '10000000-0000-4000-8000-000000000002';

const schema = (church, extra) => `
  CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
  CREATE TABLE services (id uuid PRIMARY KEY, key text UNIQUE NOT NULL);
  CREATE TABLE classes (
    id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), "churchId" uuid, name text, grade text,
    description text, image text, "isActive" boolean DEFAULT true, "sortOrder" int DEFAULT 0,
    "createdAt" timestamptz DEFAULT now(), "updatedAt" timestamptz DEFAULT now(),
    "deletedAt" timestamptz, "serviceId" uuid);
  CREATE TABLE children (id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), "classId" uuid, name text);
  INSERT INTO services VALUES ('${SUNDAY}','sunday_school'),('${PREP}','preparatory');
  ${extra}`;

test('directory SQL respects service scope, soft delete, inactive and tenant', { skip }, () => {
  for (const db of ['cv_tenant_a', 'cv_tenant_b']) {
    psql('postgres', `DROP DATABASE IF EXISTS ${db}`);
    psql('postgres', `CREATE DATABASE ${db}`);
  }
  psql('cv_tenant_a', schema(CHURCH_A, `
    INSERT INTO classes ("churchId", name, grade, "serviceId", "sortOrder") VALUES
      ('${CHURCH_A}', 'S1', 'first', '${SUNDAY}', 1),
      ('${CHURCH_A}', 'S2', 'second', '${SUNDAY}', 2),
      ('${CHURCH_A}', 'LEGACY', 'third', NULL, 3),
      ('${CHURCH_A}', 'P1', 'prep_first', '${PREP}', 4);
    INSERT INTO classes ("churchId", name, grade, "serviceId", "isActive") VALUES
      ('${CHURCH_A}', 'S-INACTIVE', 'fourth', '${SUNDAY}', false);
    INSERT INTO classes ("churchId", name, grade, "serviceId", "deletedAt") VALUES
      ('${CHURCH_A}', 'S-DELETED', 'fifth', '${SUNDAY}', now());
    INSERT INTO children ("classId", name) SELECT id, 'synthetic child' FROM classes;`));
  psql('cv_tenant_b', schema(CHURCH_B, `
    INSERT INTO classes ("churchId", name, grade, "serviceId") VALUES
      ('${CHURCH_B}', 'B1', 'first', '${SUNDAY}');`));

  const names = (db, opts) =>
    psql(db, directorySql(opts)).split('\n').filter(Boolean).map((line) => line.split('|')[1]);

  // Member of Sunday school: own service only, legacy (no serviceId) counts as Sunday.
  assert.deepEqual(names('cv_tenant_a', { church: CHURCH_A, includeInactive: false, serviceIds: [SUNDAY] }), ['S1', 'S2', 'LEGACY']);
  // Preparatory member never sees Sunday-school classes.
  assert.deepEqual(names('cv_tenant_a', { church: CHURCH_A, includeInactive: false, serviceIds: [PREP] }), ['P1']);
  // No membership resolves to an empty array: nothing returned.
  assert.deepEqual(names('cv_tenant_a', { church: CHURCH_A, includeInactive: false, serviceIds: [] }), []);
  // Priest without a service choice: whole church, still no deleted/inactive.
  assert.deepEqual(names('cv_tenant_a', { church: CHURCH_A, includeInactive: false, serviceIds: null }), ['S1', 'S2', 'LEGACY', 'P1']);
  // A manager may opt in to inactive classes of its own service only.
  assert.deepEqual(names('cv_tenant_a', { church: CHURCH_A, includeInactive: true, serviceIds: [SUNDAY] }).sort(), ['LEGACY', 'S-INACTIVE', 'S1', 'S2']);
  // Tenant isolation: church A's id against church B's database, and the reverse.
  assert.deepEqual(names('cv_tenant_b', { church: CHURCH_A, includeInactive: true, serviceIds: null }), []);
  assert.deepEqual(names('cv_tenant_a', { church: CHURCH_B, includeInactive: true, serviceIds: null }), []);
  assert.deepEqual(names('cv_tenant_b', { church: CHURCH_B, includeInactive: false, serviceIds: [SUNDAY] }), ['B1']);

  // The summary query exposes no child, attendance or contact columns.
  const columns = psql('cv_tenant_a', `${directorySql({ church: CHURCH_A, includeInactive: false, serviceIds: [SUNDAY] }).replace(/LIMIT 200/, 'LIMIT 0')}`);
  assert.equal(columns, '');
  assert.doesNotMatch(body, /children|attendance|visitation|servants|phone|email/i);

  for (const db of ['cv_tenant_a', 'cv_tenant_b']) psql('postgres', `DROP DATABASE ${db}`);
});
