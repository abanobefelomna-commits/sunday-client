import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  canReadAttendanceAudit,
  canReadServantAttendance,
  canWriteServantAttendance,
  isChurchWideAttendanceManager,
  servantAttendanceClassScope,
} from '../../src/server/access.ts';
import {
  DEFAULT_MEETING_KEY,
  attendanceRate,
  normalizeMeetingKey,
} from '../../src/server/servant-attendance.ts';

const base = {
  privileged: false,
  classIds: ['class-a'],
  userId: 'user-1',
  role: 'servant',
  servantId: 'servant-1',
  servantRole: 'خادم',
  permissions: [],
};

const leader = {
  ...base,
  servantRole: 'قائد فصل',
  ledClassIds: ['class-a'],
  permissions: ['attendance.read', 'attendance.write', 'servants.read'],
};

const otherLeader = {
  ...base,
  servantRole: 'قائد فصل',
  ledClassIds: ['class-b'],
};

const supervisor = {
  ...base,
  servantRole: 'مسؤول',
  classIds: [],
  permissions: ['classes.read', 'classes.write', 'servants.read', 'servants.write', 'attendance.read'],
};

const priest = {
  ...base,
  privileged: true,
  role: 'priest',
  servantRole: 'أب كاهن',
  classIds: [],
};

const ordinaryServant = {
  ...base,
  permissions: ['attendance.read', 'attendance.write', 'servants.read'],
};

test('church-wide managers are privileged accounts and the classes+servants write pair', () => {
  assert.equal(isChurchWideAttendanceManager(priest), true);
  assert.equal(isChurchWideAttendanceManager(supervisor), true);
  assert.equal(isChurchWideAttendanceManager(leader), false);
  assert.equal(isChurchWideAttendanceManager(ordinaryServant), false);
});

test('a class leader is never promoted to church-wide by extra permissions', () => {
  const overGrantedLeader = {
    ...leader,
    permissions: ['classes.write', 'servants.write', 'attendance.write', 'audit.read'],
  };
  assert.equal(isChurchWideAttendanceManager(overGrantedLeader), false);
  assert.deepEqual(servantAttendanceClassScope(overGrantedLeader), ['class-a']);
});

test('class leaders read and write only their led classes', () => {
  assert.equal(canReadServantAttendance(leader, 'class-a'), true);
  assert.equal(canReadServantAttendance(leader, 'class-b'), false);
  assert.equal(canWriteServantAttendance(leader, 'class-a'), true);
  // Even an explicit request for another class is rejected server-side.
  assert.equal(canWriteServantAttendance(leader, 'class-b'), false);
  assert.equal(canWriteServantAttendance(otherLeader, 'class-a'), false);
});

test('ordinary servants cannot record servant attendance', () => {
  assert.equal(canReadServantAttendance(ordinaryServant, 'class-a'), true);
  assert.equal(canWriteServantAttendance(ordinaryServant, 'class-a'), false);
});

test('admins, priests and supervisors act church-wide', () => {
  for (const account of [priest, supervisor]) {
    assert.equal(servantAttendanceClassScope(account), null);
    assert.equal(canReadServantAttendance(account, 'any-class'), true);
    assert.equal(canWriteServantAttendance(account, 'any-class'), true);
  }
  assert.equal(canWriteServantAttendance(supervisor, null), true);
  assert.equal(canWriteServantAttendance(leader, null), false);
});

test('class leaders do not receive the church audit feed', () => {
  assert.equal(canReadAttendanceAudit(leader), false);
  assert.equal(canReadAttendanceAudit(priest), true);
  assert.equal(canReadAttendanceAudit(supervisor), true);
  assert.equal(
    canReadAttendanceAudit({ ...ordinaryServant, permissions: ['audit.read'] }),
    true,
  );
});

test('meeting keys are URL-safe and default to the main meeting', () => {
  assert.equal(normalizeMeetingKey(undefined), DEFAULT_MEETING_KEY);
  assert.equal(normalizeMeetingKey(''), DEFAULT_MEETING_KEY);
  assert.equal(normalizeMeetingKey('default'), 'default');
  assert.equal(normalizeMeetingKey('  Evening_Service '), 'evening_service');
  assert.equal(normalizeMeetingKey('m123abc'), 'm123abc');
  assert.equal(normalizeMeetingKey('has space'), null);
  assert.equal(normalizeMeetingKey('خداع'), null);
  assert.equal(normalizeMeetingKey('a'.repeat(41)), null);
  assert.equal(normalizeMeetingKey(42), null);
});

test('attendance rate counts late servants as attending and handles empty data', () => {
  assert.equal(attendanceRate(0, 0, 0), null);
  assert.equal(attendanceRate(3, 1, 4), 100);
  assert.equal(attendanceRate(1, 0, 3), 33.3);
});

function routeSource(relativePath) {
  return readFileSync(new URL(`../../${relativePath}`, import.meta.url), 'utf8');
}

test('attendance routes enforce access server-side and never trust client roles', () => {
  const readRoute = routeSource('app/api/servants/attendance/route.ts');
  assert.match(readRoute, /getAccessContext/);
  assert.match(readRoute, /canReadServantAttendance/);
  assert.match(readRoute, /canWriteServantAttendance/);
  assert.match(readRoute, /servantAttendanceClassScope/);
  assert.doesNotMatch(readRoute, /body\.(role|privileged)/);
  assert.doesNotMatch(readRoute, /searchParams\.get\(['"]role['"]\)/);

  const bulkRoute = routeSource('app/api/servants/attendance/bulk/route.ts');
  assert.match(bulkRoute, /canWriteServantAttendance/);
  assert.match(bulkRoute, /transaction</);
  assert.match(bulkRoute, /recordAudit/);
  assert.match(bulkRoute, /servants_classes/);

  const statsRoute = routeSource('app/api/servants/attendance/stats/route.ts');
  assert.match(statsRoute, /servantAttendanceClassScope/);
  assert.match(statsRoute, /canReadServantAttendance/);

  const auditRoute = routeSource('app/api/servants/attendance/audit/route.ts');
  assert.match(auditRoute, /canReadAttendanceAudit/);
});

test('attendance supports any weekday and stores the meeting key', () => {
  const route = routeSource('app/api/servants/attendance/route.ts');
  // No weekday restriction in the API, and the date is a plain ISO date.
  assert.doesNotMatch(route, /getDay\(|getUTCDay\(|Friday|friday/);
  assert.match(route, /meetingKey/);
  assert.match(route, /servant_attendance_sessions/);

  const page = routeSource('app/servants/attendance/page.tsx');
  assert.match(page, /type="date"/);
  assert.match(page, /meetingKey/);
  assert.doesNotMatch(page, /Friday|friday/);
});

test('migration 016 is additive and keeps legacy attendance rows', () => {
  const migration = routeSource('db/tenant/016_servant_attendance_sessions.sql');
  assert.match(migration, /CREATE TABLE IF NOT EXISTS "servant_attendance_sessions"/);
  assert.match(migration, /UPDATE "servant_attendance"[\s\S]*"sessionId"/);
  assert.match(migration, /DROP CONSTRAINT IF EXISTS "UQ_servant_attendance_servant_date"/);
  assert.match(migration, /UQ_servant_attendance_session_servant/);
  assert.match(migration, /UQ_servant_attendance_legacy_servant_date/);
  assert.doesNotMatch(migration, /DROP TABLE|DELETE FROM "servant_attendance"/);
  // Postgres has no MIN(uuid) aggregate; the backfill must cast before MIN.
  assert.doesNotMatch(migration, /MIN\(a\."recordedBy"\)/);
  assert.match(migration, /MIN\(a\."recordedBy"::text\)::uuid/);
});
