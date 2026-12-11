import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { canViewServantContact } from '../../src/server/access.ts';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

const servantsRoute = read('app/api/servants/route.ts');
const servantRoute = read('app/api/servants/[id]/route.ts');
const servantsRosterRoute = read('app/api/servants/attendance/roster/route.ts');
const usersRoute = read('app/api/users/[id]/route.ts');
const servantsPage = read('app/servants/page.tsx');

const baseAccess = {
  privileged: false,
  classIds: ['class-a'],
  userId: 'user-1',
  role: 'servant',
  servantId: 'servant-1',
  servantRole: 'خادم',
};

test('servant contact is limited to administration and servant managers', () => {
  assert.equal(canViewServantContact(baseAccess), false);
  assert.equal(
    canViewServantContact({ ...baseAccess, permissions: ['servants.write'] }),
    true,
  );
  assert.equal(
    canViewServantContact({ ...baseAccess, privileged: true }),
    true,
  );

  const leader = { ...baseAccess, servantRole: 'قائد فصل', ledClassIds: ['class-a'] };
  assert.equal(canViewServantContact(leader), false);
  assert.equal(
    canViewServantContact({ ...leader, permissions: ['servants.write'] }),
    false,
  );
  // A privileged administrator who also leads a class keeps contact access.
  assert.equal(canViewServantContact({ ...leader, privileged: true }), true);
});

test('the servant directory is church-wide but strips contact fields', () => {
  assert.doesNotMatch(servantsRoute, /readScopeClassIds\(access\)/);
  assert.match(servantsRoute, /const canViewContact = canViewServantContact\(access\)/);
  assert.match(servantsRoute, /canViewContact \? searchParams\.get\('phone'\) \|\| null : null/);
  assert.match(servantsRoute, /\.\.\.\(canViewContact \? \{ phone, email \} : \{\}\)/);
});

test('servant detail, user detail, and roster never leak contacts to readers', () => {
  assert.match(servantRoute, /\.\.\.\(canViewContact \? \{ phone, email \} : \{\}\)/);
  assert.match(usersRoute, /canViewContact = canViewServantContact\(access\)/);
  assert.match(usersRoute, /phone: null, email: null/);
  assert.doesNotMatch(servantsRosterRoute, /s\."phone"/);
});

test('class leaders cannot write contact fields through the servant editor', () => {
  assert.match(servantRoute, /if \(!canViewContact && \(phone !== undefined \|\| email !== undefined\)\)/);
  assert.match(servantRoute, /تعديل بيانات التواصل متاح للمسؤول والكاهن فقط/);
  assert.match(servantRoute, /\.\.\.\(canViewContact \? \{ phone: updatedPhone, email: updatedEmail \} : \{\}\)/);
});

test('the servant UI hides contact fields and omits them from the edit payload', () => {
  assert.match(servantsPage, /canViewServantContactUI/);
  assert.match(servantsPage, /const contactEditable = !editingServant \|\| canViewContact/);
  assert.match(servantsPage, /\.\.\.\(canViewContact \? \{ phone: phone\.trim\(\), email: email\.trim\(\) \|\| null \} : \{\}\)/);
  assert.match(servantsPage, /\{\(!editingServant \|\| canViewContact\) && \(/);
});
