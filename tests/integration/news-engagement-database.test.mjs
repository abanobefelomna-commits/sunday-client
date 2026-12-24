import test from 'node:test';
import assert from 'node:assert/strict';
import { neon } from '@neondatabase/serverless';

import { databaseUrl, loadEnv } from '../helpers/env.mjs';

loadEnv();
const url = databaseUrl();
const skip = url ? false : 'DATABASE_URL is not configured (set RUN_INTEGRATION=1 for a test database)';

let client;
function sql() {
  if (!client) client = neon(url);
  return client;
}

test('news likes and comments tables exist with cascade foreign keys', { skip }, async () => {
  const tables = await sql().query(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name = ANY($1)`,
    [['news_likes', 'news_comments']],
  );
  assert.deepEqual(
    tables.map((row) => row.table_name).sort(),
    ['news_comments', 'news_likes'],
  );

  const foreignKeys = await sql().query(
    `SELECT conrelid::regclass::text AS source,
            confrelid::regclass::text AS target,
            confdeltype
     FROM pg_constraint
     WHERE contype = 'f'
       AND conrelid IN ('news_likes'::regclass, 'news_comments'::regclass)`,
  );
  const pairs = new Set(
    foreignKeys.map((row) => `${row.source}->${row.target}:${row.confdeltype}`),
  );
  for (const pair of [
    'news_likes->news:c',
    'news_likes->users:c',
    'news_comments->news:c',
    'news_comments->users:c',
  ]) {
    assert.equal(pairs.has(pair), true, `missing cascade foreign key ${pair}`);
  }
});

test('news likes are unique per post and member through a two-column primary key', { skip }, async () => {
  const rows = await sql().query(
    `SELECT k.column_name
     FROM information_schema.key_column_usage k
     JOIN information_schema.table_constraints t
       ON t.constraint_name = k.constraint_name
      AND t.table_schema = k.table_schema
     WHERE k.table_schema = 'public'
       AND k.table_name = 'news_likes'
       AND t.constraint_type = 'PRIMARY KEY'
     ORDER BY k.ordinal_position`,
  );
  assert.deepEqual(
    rows.map((row) => row.column_name),
    ['postId', 'userId'],
  );
});

test('news engagement indexes and comment length constraint are installed', { skip }, async () => {
  const expectedIndexes = [
    'IDX_news_likes_user',
    'IDX_news_comments_post',
    'IDX_news_comments_author',
  ];
  const indexes = await sql().query(
    `SELECT indexname FROM pg_indexes
     WHERE schemaname = 'public' AND indexname = ANY($1::text[])`,
    [expectedIndexes],
  );
  assert.deepEqual(indexes.map((row) => row.indexname).sort(), [...expectedIndexes].sort());

  const checks = await sql().query(
    `SELECT pg_get_constraintdef(oid) AS definition
     FROM pg_constraint
     WHERE conname = 'news_comments_body_check'
       AND conrelid = 'news_comments'::regclass
       AND contype = 'c'`,
  );
  assert.equal(checks.length, 1, 'comment body CHECK constraint must exist');
  assert.match(checks[0].definition, /char_length\(TRIM\(BOTH FROM body\)\)/i);
  assert.match(checks[0].definition, /2000/);
});

test('migration 027 is recorded in the tenant ledger', { skip }, async () => {
  const rows = await sql().query(
    `SELECT COUNT(*)::int AS count FROM "tenant_migrations" WHERE "name" = '027_news_engagement'`,
  );
  assert.equal(rows[0].count, 1);
});
