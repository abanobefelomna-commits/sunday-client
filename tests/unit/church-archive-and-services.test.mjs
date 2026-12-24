import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  confirmationMatches,
  normalizeConfirmationName,
} from '../../src/server/platform/church-archive.ts';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

test('church delete requires the exact church name', () => {
  const name = 'كنيسة العذراء مريم';

  assert.equal(confirmationMatches(name, name), true);
  assert.equal(confirmationMatches('  كنيسة   العذراء مريم ', name), true);
  assert.equal(confirmationMatches('كنيسة العذراء', name), false);
  assert.equal(confirmationMatches('', name), false);
  assert.equal(confirmationMatches(undefined, name), false);
  assert.equal(confirmationMatches('st mary', 'St Mary'), false);
  assert.equal(normalizeConfirmationName(' a \n b '), 'a b');
});

test('church delete is a recoverable archive, never a hard delete', () => {
  const source = read('src/server/platform/church-archive.ts');

  assert.match(source, /"status" = 'archived'/);
  assert.match(source, /church\.archived/);
  assert.match(source, /church\.restored/);
  assert.doesNotMatch(source, /DELETE\s+FROM|DROP\s+(TABLE|DATABASE)|TRUNCATE/i);
});

test('archive and restore routes check origin and Super Admin before acting', () => {
  for (const action of ['archive', 'restore']) {
    const source = read(`app/api/super-admin/churches/[churchId]/${action}/route.ts`);
    const post = source.slice(source.indexOf('export async function POST'));

    assert.match(post, /requireSameOrigin\(req\)/);
    assert.match(post, /requireSuperAdmin\(req\)/);
  }
});

test('revoking a creation code by PATCH must be explicit', () => {
  const source = read('app/api/super-admin/codes/[id]/route.ts');

  assert.match(source, /body\?\.action !== 'rotate' && body\?\.action !== 'revoke'/);
  assert.match(source, /INVALID_ACTION/);
});

test('migration 026 activates all services without deleting or moving anyone', () => {
  const sql = read('db/tenant/026_services_always_active.sql');

  assert.match(sql, /'sunday_school'/);
  assert.match(sql, /'preparatory'/);
  assert.match(sql, /'secondary'/);
  assert.match(sql, /ON CONFLICT \("userId", "serviceId"\) DO NOTHING/);
  assert.doesNotMatch(sql, /\b(DROP|TRUNCATE)\b|DELETE\s+FROM/i);
  assert.match(read('src/server/tenant/schema.generated.ts'), /026_services_always_active/);
});
