import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  canManageClassPriests,
  canReadClassProblem,
  canSendClassProblem,
  canUpdateClassProblem,
  isClassProblemAdmin,
  isPriestAccess,
} from '../../src/server/access.ts';
import {
  LIBRARY_MAX_FILE_BYTES,
  processUploadedDocument,
} from '../../src/server/upload.ts';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

const servant = {
  privileged: false,
  classIds: ['class-a'],
  userId: 'servant-user',
  role: 'servant',
  servantId: 'servant-1',
  servantRole: 'خادم',
  permissions: [],
};

const otherServant = {
  ...servant,
  classIds: ['class-b'],
  userId: 'servant-2',
};

const priest = {
  ...servant,
  privileged: true,
  classIds: [],
  userId: 'priest-user',
  role: 'priest',
  servantRole: 'أب كاهن',
};

const admin = {
  ...servant,
  privileged: true,
  classIds: [],
  userId: 'admin-user',
  role: 'admin',
  servantRole: 'مسؤول',
  permissions: ['classes.write'],
};

test('only a servant assigned to the class can send an issue; priests never send', () => {
  assert.equal(canSendClassProblem(servant, 'class-a'), true);
  assert.equal(canSendClassProblem(servant, 'class-b'), false);
  assert.equal(canSendClassProblem(priest, 'class-a'), false);
  assert.equal(canSendClassProblem(admin, 'class-a'), true);
  assert.equal(isPriestAccess(priest), true);
  assert.equal(isPriestAccess(admin), false);
});

test('a priest reads and updates only issues snapshotted to them', () => {
  const assigned = { classId: 'class-a', reporterId: 'servant-user', assignedToMe: true };
  const unassigned = { ...assigned, assignedToMe: false };
  assert.equal(canReadClassProblem(priest, assigned), true);
  assert.equal(canReadClassProblem(priest, unassigned), false);
  assert.equal(canUpdateClassProblem(priest, assigned), true);
  assert.equal(canUpdateClassProblem(priest, unassigned), false);
  assert.equal(canReadClassProblem(priest, { ...assigned, assignedToMe: false, classId: 'class-z' }), false);
});

test('a servant follows only their own issue and cannot change its status', () => {
  const own = { classId: 'class-a', reporterId: 'servant-user', assignedToMe: false };
  assert.equal(canReadClassProblem(servant, own), true);
  assert.equal(canReadClassProblem(servant, { ...own, reporterId: 'servant-2' }), false);
  assert.equal(canReadClassProblem(servant, { ...own, classId: 'class-b' }), false);
  assert.equal(canUpdateClassProblem(servant, own), false);
  assert.equal(canReadClassProblem(otherServant, own), false);
});

test('church administrators retain the cross-class inbox but priests do not', () => {
  const issue = { classId: 'class-b', reporterId: 'servant-user', assignedToMe: false };
  assert.equal(isClassProblemAdmin(admin), true);
  assert.equal(isClassProblemAdmin(priest), false);
  assert.equal(canReadClassProblem(admin, issue), true);
  assert.equal(canUpdateClassProblem(admin, issue), true);
  assert.equal(canManageClassPriests(admin), true);
  assert.equal(canManageClassPriests(priest), false);
  assert.equal(canManageClassPriests(servant), false);
});

test('class spaces migration is additive, tenant-scoped and ledger-tracked', () => {
  const migration = read('db/tenant/015_class_spaces.sql');
  for (const table of ['class_priests', 'class_problem_assignees', 'class_problem_replies', 'class_library_files']) {
    assert.match(migration, new RegExp('CREATE TABLE IF NOT EXISTS "' + table + '"'));
  }
  assert.match(migration, /"churchId" uuid NOT NULL/);
  assert.match(migration, /ALTER TABLE "class_problem_reports" ADD COLUMN IF NOT EXISTS "churchId"/);
  assert.match(migration, /ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "link"/);
  assert.match(migration, /classProblems/);
  assert.match(migration, /'user', 'news', 'weekly', 'problem'/);
  assert.match(migration, /INSERT INTO "tenant_migrations" \("name"\) VALUES \('015_class_spaces'\)/);
});

test('class issue service filters by tenant, class scope and assigned priest', () => {
  const service = read('src/server/class-problems.ts');
  assert.match(service, /p\."churchId" = \$8/);
  assert.match(service, /p\."classId" = ANY\(\$5::uuid\[\]\)/);
  assert.match(service, /canReadClassProblem\(access/);
  assert.match(service, /canUpdateClassProblem\(access/);
  assert.match(service, /class_problem_assignees/);
  assert.match(service, /class-problem:\$\{created\.id\}:\$\{userId\}/);
  assert.match(service, /entityType: 'class_problem'/);
  assert.match(service, /title: 'مشكلة جديدة في صندوق الفصل'/);
  assert.doesNotMatch(service, /body:\s*(input|report|title|description)/);
  assert.doesNotMatch(service, /input\.churchId|body\.churchId/);
});

test('library routes require class read/write and scope every file by church', () => {
  const list = read('app/api/classes/[id]/library/route.ts');
  const file = read('app/api/classes/[id]/library/[fileId]/route.ts');
  const download = read('app/api/classes/[id]/library/[fileId]/download/route.ts');
  const service = read('src/server/class-library.ts');
  assert.match(list, /canReadClass\(access, id\)/);
  assert.match(list, /canWriteClass\(access, id\)/);
  assert.match(list, /requireTenantContext\(\)/);
  assert.match(list, /churchId/);
  assert.match(list, /processUploadedDocument/);
  assert.match(list, /audit/);
  assert.match(file, /softDeleteClassLibraryFile/);
  assert.match(download, /Content-Disposition/);
  assert.match(download, /private, no-store/);
  assert.match(download, /X-Content-Type-Options/);
  assert.match(service, /"churchId" = \$2/);
  assert.match(service, /f\."churchId" = \$1 AND f\."classId" = \$2/);
  assert.match(service, /deletedAt" IS NULL/);
});

test('class priest assignment validates active priest accounts and replaces atomically', () => {
  const service = read('src/server/class-priests.ts');
  assert.match(service, /u\."role" = 'priest' OR s\."role" = 'أب كاهن'/);
  assert.match(service, /u\."isActive" = true/);
  assert.match(service, /u\."id" = ANY\(\$1::uuid\[\]\)/);
  assert.match(service, /transaction\(statements\)/);
  assert.match(service, /DELETE FROM "class_priests"/);
  assert.match(service, /invalid_priest/);
});

test('library documents are magic-byte validated and HTML/SVG cannot be renamed', async () => {
  assert.equal(LIBRARY_MAX_FILE_BYTES, 4 * 1024 * 1024);
  const pdf = new File([Buffer.from('%PDF-1.7\n%test')], 'درس.pdf', { type: 'application/pdf' });
  const uploaded = await processUploadedDocument(pdf);
  assert.equal(uploaded.mimeType, 'application/pdf');
  assert.equal(uploaded.filename, 'درس.pdf');

  const html = new File([Buffer.from('<html><script>alert(1)</script>')], 'lesson.pdf', { type: 'application/pdf' });
  await assert.rejects(() => processUploadedDocument(html));

  const svg = new File([Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')], 'lesson.png', { type: 'image/png' });
  await assert.rejects(() => processUploadedDocument(svg));

  const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]);
  const docx = await processUploadedDocument(new File([zip], 'lesson.docx'));
  assert.equal(docx.mimeType, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  await assert.rejects(() => processUploadedDocument(new File([zip], 'lesson.exe')));
});