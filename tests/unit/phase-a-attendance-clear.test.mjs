import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  latestByChildSession,
  prepareBatchOperations,
  validateSyncOperation,
} from '../../src/server/attendance-sync.ts';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

const migration022 = read('db/tenant/022_attendance_clear.sql');
const attendanceRoute = read('app/api/attendance/route.ts');
const attendanceSyncRoute = read('app/api/attendance/sync/route.ts');
const attendancePage = read('app/attendance/page.tsx');
const offlineDb = read('app/lib/offline-db.ts');
const syncEngine = read('app/lib/sync-engine.ts');

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';
const CLASS_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CHILD_1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

test('sync validation accepts a clear operation without a status', () => {
  const cleared = validateSyncOperation(
    {
      operationId: UUID_1,
      classId: CLASS_A,
      date: '2026-11-20',
      childId: CHILD_1,
      action: 'clear',
    },
    0,
    '2026-11-28',
  );
  assert.equal(cleared.ok, true);
  if (cleared.ok) {
    assert.equal(cleared.op.action, 'clear');
    assert.equal(cleared.op.status, null);
  }

  const clearWithStatus = validateSyncOperation(
    {
      operationId: UUID_2,
      classId: CLASS_A,
      date: '2026-11-20',
      childId: CHILD_1,
      action: 'clear',
      status: 'present',
    },
    1,
    '2026-11-28',
  );
  assert.equal(clearWithStatus.ok, false);
  if (!clearWithStatus.ok) assert.equal(clearWithStatus.code, 'INVALID_STATUS');

  const badAction = validateSyncOperation(
    {
      operationId: UUID_2,
      classId: CLASS_A,
      date: '2026-11-20',
      childId: CHILD_1,
      action: 'erase',
    },
    1,
    '2026-11-28',
  );
  assert.equal(badAction.ok, false);
  if (!badAction.ok) assert.equal(badAction.code, 'INVALID_ACTION');
});

test('legacy queued rows without an action still mark attendance', () => {
  const legacy = validateSyncOperation(
    {
      operationId: UUID_1,
      classId: CLASS_A,
      date: '2026-11-20',
      childId: CHILD_1,
      status: 'late',
    },
    0,
    '2026-11-28',
  );
  assert.equal(legacy.ok, true);
  if (legacy.ok) {
    assert.equal(legacy.op.action, 'mark');
    assert.equal(legacy.op.status, 'late');
  }
});

test('a queued clear supersedes an earlier mark for the same child', () => {
  const mark = validateSyncOperation(
    {
      operationId: UUID_1,
      classId: CLASS_A,
      date: '2026-11-20',
      childId: CHILD_1,
      status: 'present',
      queuedAt: 1000,
    },
    0,
    '2026-11-28',
  );
  const clear = validateSyncOperation(
    {
      operationId: UUID_2,
      classId: CLASS_A,
      date: '2026-11-20',
      childId: CHILD_1,
      action: 'clear',
      queuedAt: 2000,
    },
    1,
    '2026-11-28',
  );
  assert.equal(mark.ok, true);
  assert.equal(clear.ok, true);
  if (!mark.ok || !clear.ok) return;

  const { unique } = prepareBatchOperations([clear.op, mark.op]);
  const latest = latestByChildSession(unique);
  assert.equal(latest.length, 1);
  assert.equal(latest[0].action, 'clear');
  assert.equal(latest[0].status, null);
});

test('clear endpoint and offline queue share write authorization and idempotency', () => {
  assert.match(attendanceRoute, /export const DELETE = withTenant\(DELETEHandler\)/);
  assert.match(attendanceRoute, /if \(!canWriteClass\(access, classId\)\) return forbidden\(\)/);
  assert.match(attendanceRoute, /action: 'attendance\.clear'/);
  assert.match(attendanceRoute, /DELETE FROM "attendance"/);
  assert.match(attendanceSyncRoute, /rawOps\.length > 500/);
  assert.match(attendanceSyncRoute, /canWriteClass\(access, op\.classId\)/);
  assert.match(attendanceSyncRoute, /\$10::text\[\]/);
  assert.match(offlineDb, /action\?: "mark" \| "clear"/);
  assert.match(syncEngine, /action: op\.action \?\? "mark"/);
  assert.match(attendancePage, /if \(previous === status\) \{\s*await handleClear\(child\)/);
  assert.match(attendancePage, /aria-pressed=\{status === item\.value\}/);
  assert.match(attendancePage, /attendance\.clearHint/);
  assert.match(attendancePage, /handleMarkAllPresent/);
  assert.doesNotMatch(migration022, /\b(DROP\s+(TABLE|COLUMN|CONSTRAINT|INDEX)|TRUNCATE)\b/i);
  assert.match(migration022, /ADD COLUMN IF NOT EXISTS "action"/);
});
