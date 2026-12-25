import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  canAccessService,
  canDecideServiceMembership,
  canReadClass,
  canReviewMembershipRequests,
  isServiceAdmin,
  isServiceScopedAccess,
  readScopeClassIds,
  resolveServicePrivilege,
} from '../../src/server/access.ts';
import {
  isServiceKey,
  isServiceMembershipRole,
  normalizeServiceKey,
  pickDefaultServiceId,
  resolveRequestedServiceId,
} from '../../src/server/services.ts';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

const SUNDAY = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const PREP = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const SECONDARY = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const SUNDAY_CLASS = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PREP_CLASS = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const keyById = {
  [SUNDAY]: 'sunday_school',
  [PREP]: 'preparatory',
  [SECONDARY]: 'secondary',
};

function access(overrides = {}) {
  return {
    privileged: false,
    classIds: [],
    ledClassIds: [],
    userId: 'user-1',
    role: 'servant',
    servantId: 'servant-1',
    servantRole: 'خادم',
    serviceScoped: true,
    allServices: false,
    serviceIds: [],
    adminServiceIds: [],
    serviceKeyById: keyById,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Priest: one registration, all three services, no membership rows needed
// ---------------------------------------------------------------------------

test('priest reaches all three services without memberships', () => {
  const priest = access({
    userId: 'priest-1',
    role: 'priest',
    servantRole: 'أب كاهن',
    privileged: true,
    allServices: true,
    serviceIds: [SUNDAY, PREP, SECONDARY],
    adminServiceIds: [SUNDAY, PREP, SECONDARY],
  });

  assert.equal(isServiceScopedAccess(priest), false);
  for (const key of ['sunday_school', 'preparatory', 'secondary']) {
    assert.equal(resolveRequestedServiceId(priest, key).ok, true, `priest must address ${key}`);
  }
  for (const id of [SUNDAY, PREP, SECONDARY]) {
    assert.equal(canAccessService(priest, id), true);
    assert.equal(isServiceAdmin(priest, id), true);
    assert.equal(
      resolveServicePrivilege({
        accountPrivileged: true,
        serviceScoped: true,
        allServices: true,
        serviceIds: [SUNDAY, PREP, SECONDARY],
        adminServiceIds: [SUNDAY, PREP, SECONDARY],
        selectedServiceId: id,
      }),
      true,
    );
  }
  assert.equal(canReviewMembershipRequests(priest), true);
  assert.equal(
    canDecideServiceMembership(priest, { userId: 'someone', serviceId: PREP, role: 'admin' }),
    true,
    'only a priest may decide an administrator membership',
  );
  assert.equal(
    canDecideServiceMembership(priest, { userId: 'priest-1', serviceId: PREP, role: 'servant' }),
    false,
    'nobody decides their own membership',
  );
});

// ---------------------------------------------------------------------------
// Servant: separate membership per service, same account
// ---------------------------------------------------------------------------

test('servant gains a second service only through a second active membership', () => {
  const inSundayOnly = access({ serviceIds: [SUNDAY], classIds: [SUNDAY_CLASS] });

  assert.deepEqual(resolveRequestedServiceId(inSundayOnly, 'sunday_school'), {
    ok: true,
    serviceId: SUNDAY,
  });
  assert.deepEqual(resolveRequestedServiceId(inSundayOnly, 'preparatory'), {
    ok: false,
    code: 'SERVICE_NOT_ALLOWED',
  });
  assert.equal(canAccessService(inSundayOnly, PREP), false);
  assert.equal(canReadClass(inSundayOnly, PREP_CLASS), false);
  assert.deepEqual(readScopeClassIds(inSundayOnly), [SUNDAY_CLASS]);

  // After a manager approves the second membership the same account sees both.
  const inBoth = access({ serviceIds: [SUNDAY, PREP], classIds: [SUNDAY_CLASS, PREP_CLASS] });
  assert.deepEqual(resolveRequestedServiceId(inBoth, 'preparatory'), {
    ok: true,
    serviceId: PREP,
  });
  assert.equal(canAccessService(inBoth, PREP), true);
  assert.equal(canReadClass(inBoth, PREP_CLASS), true);

  // Neither membership makes the servant an administrator anywhere.
  assert.equal(isServiceAdmin(inBoth, SUNDAY), false);
  assert.equal(isServiceAdmin(inBoth, PREP), false);
  assert.equal(
    resolveServicePrivilege({
      accountPrivileged: false,
      serviceScoped: true,
      allServices: false,
      serviceIds: [SUNDAY, PREP],
      adminServiceIds: [],
      selectedServiceId: PREP,
    }),
    false,
  );
});

test('a pending or missing membership grants no service and no class', () => {
  const pending = access({ serviceIds: [], classIds: [] });
  assert.equal(canAccessService(pending, SUNDAY), false);
  assert.equal(canReadClass(pending, SUNDAY_CLASS), false);
  assert.deepEqual(readScopeClassIds(pending), []);
  assert.deepEqual(resolveRequestedServiceId(pending, 'sunday_school'), {
    ok: false,
    code: 'SERVICE_NOT_ALLOWED',
  });
});

// ---------------------------------------------------------------------------
// Class leader: per-service approval, class-bound powers
// ---------------------------------------------------------------------------

test('a class leader cannot review requests; a service administrator can, only for their service', () => {
  const leader = {
    role: 'servant',
    servantRole: 'قائد فصل',
    privileged: false,
    serviceScoped: true,
    allServices: false,
  };
  assert.equal(canReviewMembershipRequests(leader), false);

  const adminOfSelectedService = {
    role: 'admin',
    servantRole: 'مسؤول',
    privileged: true,
    serviceScoped: true,
    allServices: false,
  };
  assert.equal(canReviewMembershipRequests(adminOfSelectedService), true);

  // The account role is admin, but in the selected service it is only a
  // servant: privilege was resolved to false, so it cannot review there.
  const adminElsewhere = { ...adminOfSelectedService, privileged: false };
  assert.equal(canReviewMembershipRequests(adminElsewhere), false);

  // Legacy / single-service churches keep the account-level rule.
  assert.equal(canReviewMembershipRequests({ ...adminElsewhere, serviceScoped: false }), true);
});

test('a service administrator decides only memberships of services they administer', () => {
  const adminOfSunday = {
    userId: 'admin-1',
    serviceScoped: true,
    allServices: false,
    adminServiceIds: [SUNDAY],
  };

  assert.equal(
    canDecideServiceMembership(adminOfSunday, { userId: 'u2', serviceId: SUNDAY, role: 'servant' }),
    true,
  );
  assert.equal(
    canDecideServiceMembership(adminOfSunday, { userId: 'u2', serviceId: SUNDAY, role: 'class_leader' }),
    true,
  );
  assert.equal(
    canDecideServiceMembership(adminOfSunday, { userId: 'u2', serviceId: PREP, role: 'servant' }),
    false,
    'no cross-service decisions',
  );
  assert.equal(
    canDecideServiceMembership(adminOfSunday, { userId: 'u2', serviceId: SUNDAY, role: 'admin' }),
    false,
    'a service administrator cannot mint another administrator',
  );
  assert.equal(
    canDecideServiceMembership(adminOfSunday, { userId: 'admin-1', serviceId: SUNDAY, role: 'servant' }),
    false,
    'no self-approval',
  );
});

// ---------------------------------------------------------------------------
// Admin: per service, never inherited
// ---------------------------------------------------------------------------

test('administrator privilege never carries from one service to another', () => {
  const base = {
    accountPrivileged: true,
    serviceScoped: true,
    allServices: false,
    serviceIds: [SUNDAY, PREP],
    adminServiceIds: [SUNDAY],
  };

  assert.equal(resolveServicePrivilege({ ...base, selectedServiceId: SUNDAY }), true);
  assert.equal(
    resolveServicePrivilege({ ...base, selectedServiceId: PREP }),
    false,
    'member of preparatory but administrator only of Sunday school',
  );
  assert.equal(resolveServicePrivilege({ ...base, selectedServiceId: SECONDARY }), false);
  assert.equal(resolveServicePrivilege({ ...base, selectedServiceId: null }), false);

  // A non-privileged account never becomes privileged through a membership.
  assert.equal(
    resolveServicePrivilege({
      ...base,
      accountPrivileged: false,
      adminServiceIds: [SUNDAY, PREP],
      selectedServiceId: SUNDAY,
    }),
    false,
  );

  const adminOfSunday = access({
    role: 'admin',
    servantRole: 'مسؤول',
    privileged: true,
    serviceIds: [SUNDAY, PREP],
    adminServiceIds: [SUNDAY],
    classIds: [SUNDAY_CLASS],
  });
  assert.equal(isServiceAdmin(adminOfSunday, SUNDAY), true);
  assert.equal(isServiceAdmin(adminOfSunday, PREP), false);
  assert.equal(isServiceAdmin(adminOfSunday, SECONDARY), false);
});

test('default service is deterministic and never one the account does not belong to', () => {
  const services = [
    { id: SUNDAY, sortOrder: 1 },
    { id: PREP, sortOrder: 2 },
    { id: SECONDARY, sortOrder: 3 },
  ];
  assert.equal(pickDefaultServiceId({ activeServices: services, serviceIds: [PREP, SECONDARY] }), PREP);
  assert.equal(pickDefaultServiceId({ activeServices: services, serviceIds: [SUNDAY, SECONDARY] }), SUNDAY);
  assert.equal(pickDefaultServiceId({ activeServices: services, serviceIds: [] }), null);
});

// ---------------------------------------------------------------------------
// Input validation: the browser never decides role or service
// ---------------------------------------------------------------------------

test('service keys and roles are validated against fixed allow-lists', () => {
  assert.equal(isServiceKey('preparatory'), true);
  assert.equal(isServiceKey('PREPARATORY'), false);
  assert.equal(isServiceKey('hacker'), false);
  assert.equal(normalizeServiceKey('  Secondary '), 'secondary');
  assert.equal(normalizeServiceKey('x'), null);
  assert.equal(normalizeServiceKey(42), null);

  assert.equal(isServiceMembershipRole('admin'), true);
  assert.equal(isServiceMembershipRole('servant'), true);
  assert.equal(isServiceMembershipRole('class_leader'), true);
  assert.equal(isServiceMembershipRole('priest'), false);
  assert.equal(isServiceMembershipRole('superuser'), false);
  assert.equal(isServiceMembershipRole(undefined), false);
});

test('a spoofed service key is rejected and a stale one is not trusted', () => {
  const sundayOnly = access({ serviceIds: [SUNDAY] });
  assert.deepEqual(resolveRequestedServiceId(sundayOnly, 'secondary'), {
    ok: false,
    code: 'SERVICE_NOT_ALLOWED',
  });
  assert.deepEqual(resolveRequestedServiceId(sundayOnly, 'not_a_service'), {
    ok: false,
    code: 'SERVICE_UNKNOWN',
  });
  assert.deepEqual(resolveRequestedServiceId(sundayOnly, null), { ok: true, serviceId: null });
});

// ---------------------------------------------------------------------------
// Static guarantees on the granting endpoints
// ---------------------------------------------------------------------------

test('join-service endpoint ignores browser claims and re-validates everything', () => {
  const join = read('app/api/service-memberships/join/route.ts');

  // Priests never join: they already reach every service.
  assert.match(join, /access\.allServices === true[\s\S]*?badRequest/);
  // Service and role come from allow-lists.
  assert.match(join, /isServiceKey\(serviceKey\)/);
  assert.match(join, /isServiceMembershipRole\(body\.role\)/);
  // Existing memberships are reported, never silently overwritten.
  assert.match(join, /أنت عضو بالفعل في هذه الخدمة/);
  assert.match(join, /لديك طلب انضمام قيد المراجعة في هذه الخدمة/);
  assert.match(join, /أنت مسؤول بالفعل في هذه الخدمة/);
  // An administrator membership needs a valid code bound to this very service.
  assert.match(join, /resolved\.purpose !== 'admin'/);
  assert.match(join, /resolved\.churchId !== churchId/);
  assert.match(join, /codeService !== serviceKey/);
  // Servants and class leaders are always pending; only admin codes go active.
  assert.match(join, /status: role === 'admin' \? 'active' : 'pending'/);
  // The class must belong to the chosen service and this church.
  assert.match(join, /c\."churchId" = \$2/);
  assert.match(join, /الفصل المختار لا يتبع هذه الخدمة/);
});

test('registration never trusts a client role and never auto-joins Sunday school', () => {
  const register = read('app/api/auth/register/route.ts');

  assert.doesNotMatch(register, /body\.role\b/, 'the client role field must stay ignored');
  // Priests register once for the whole church; any service value is dropped.
  assert.match(
    register,
    /authorizedRole === 'priest' \|\| roleRequest === 'priest'\s*\?\s*\[\]\s*:\s*await listActiveServices\(\)/,
  );
  // Multi-service registration: explicit service, pending membership.
  assert.match(register, /serviceScopedRegistration && requestedServiceKey/);
  assert.match(register, /status: 'pending',\s*overwrite: false/);
  // Administrator membership: exactly the service of the code, no fallback.
  assert.match(
    register,
    /serviceKey: adminCodeService,\s*role: 'admin',\s*status: 'active',\s*overwrite: false/,
  );
  assert.match(register, /رمز المسؤول مخصص لخدمة أخرى غير التي اخترتها/);
  // A failed membership rolls the new account back instead of leaving it open.
  assert.match(register, /Service membership was not recorded\./);
  assert.match(register, /Administrator service membership was not recorded\./);
});

test('single-service shortcut only applies when exactly one service is active', () => {
  const services = read('src/server/services.ts');
  assert.match(services, /if \(active\.length !== 1\) return false;/);
  // The insert-only path used by registration never rewrites an existing row.
  assert.match(services, /input\.overwrite === false/);
  assert.match(services, /ON CONFLICT \("userId", "serviceId"\) DO NOTHING/);
  // Re-opening is limited to a previously rejected membership (or a valid
  // administrator-code upgrade).
  assert.match(services, /WHERE m\."status" = 'rejected'/);
  assert.match(
    services,
    /EXCLUDED\."role" = 'admin' AND EXCLUDED\."status" = 'active' AND m\."role" <> 'admin'/,
  );
});

test('service membership decisions are guarded on the server', () => {
  const route = read('app/api/service-memberships/route.ts');

  assert.match(route, /canReviewMembershipRequests/);
  assert.match(route, /canDecideServiceMembership\(access, candidate\)/);
  assert.match(route, /candidate\.userId === access\.userId/);
  assert.match(route, /WHERE "id" = \$1 AND "status" = 'pending'/);
  assert.match(route, /invalidateAccessContextCache\(updated\.userId\)/);
  // Listing is limited to the services the reviewer administers.
  assert.match(route, /access\.adminServiceIds/);
});

test('class requests cannot bypass service approval', () => {
  const route = read('app/api/class-leader-requests/route.ts');

  assert.match(route, /SERVICE_MEMBERSHIP_REQUIRED/);
  assert.match(route, /m\."status" = 'active'/);
  assert.match(route, /classScope !== null && !classScope\.includes\(candidate\.classId\)/);
  assert.match(route, /candidate\.userId === access\.userId/);
});

test('schema keeps one membership per account and service', () => {
  const migration = read('db/tenant/023_services_foundation.sql');

  assert.match(
    migration,
    /CREATE UNIQUE INDEX IF NOT EXISTS "UQ_user_service_memberships_user_service"\s+ON "user_service_memberships" \("userId", "serviceId"\)/,
  );
  assert.match(migration, /CHECK \("role" IN \('admin', 'servant', 'class_leader'\)\)/);
  assert.match(migration, /CHECK \("status" IN \('pending', 'active', 'rejected'\)\)/);
  assert.match(migration, /"userId" uuid NOT NULL REFERENCES "users"\("id"\) ON DELETE CASCADE/);
  assert.match(migration, /"serviceId" uuid NOT NULL REFERENCES "services"\("id"\) ON DELETE CASCADE/);

  // No membership code path may insert without a conflict target.
  const services = read('src/server/services.ts');
  const inserts = services.match(/INSERT INTO "user_service_memberships"/g) ?? [];
  const conflicts = services.match(/ON CONFLICT \("userId", "serviceId"\)/g) ?? [];
  assert.equal(inserts.length, conflicts.length, 'every membership INSERT must name the unique key');
});

test('migration 026 never deletes, never promotes and leaves priests alone', () => {
  const migration = read('db/tenant/026_services_always_active.sql');
  assert.doesNotMatch(migration, /\b(DELETE\s+FROM|DROP\s+(TABLE|COLUMN)|TRUNCATE)\b/i);
  // Backfill only for accounts that have no membership at all.
  assert.match(migration, /SELECT 1 FROM "user_service_memberships" m WHERE m\."userId" = u\."id"/);
  assert.match(migration, /ON CONFLICT \("userId", "serviceId"\) DO NOTHING/);
  assert.match(migration, /'PRIEST'/);
});
