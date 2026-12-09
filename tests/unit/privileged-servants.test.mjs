import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { canManagePrivilegedServants } from '../../src/server/access.ts';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

test('privileged users can manage privileged servants', () => {
  assert.equal(canManagePrivilegedServants({ privileged: true, permissions: [] }), true);
});

test('a supervisor with servants.write cannot manage privileged servants', () => {
  assert.equal(
    canManagePrivilegedServants({ privileged: false, permissions: ['servants.write'] }),
    false,
  );
});

test('roles.manage grants privileged servant management', () => {
  assert.equal(
    canManagePrivilegedServants({ privileged: false, permissions: ['roles.manage'] }),
    true,
  );
});

test('missing permissions are denied', () => {
  assert.equal(canManagePrivilegedServants({ privileged: false }), false);
});

test('servant create, update, and delete routes guard privileged records', () => {
  const create = read('app/api/servants/route.ts');
  const detail = read('app/api/servants/[id]/route.ts');

  assert.match(create, /canManagePrivilegedServants/);
  assert.match(detail, /isPrivilegedServantRole\(record\.role\) && !canManagePrivilegedServants\(access\)/);
  assert.match(detail, /async function DELETEHandler[\s\S]*?isPrivilegedServantRole\(record\.role\) && !canManagePrivilegedServants\(access\)/);
});
