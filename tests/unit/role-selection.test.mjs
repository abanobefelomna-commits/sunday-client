import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  ROLE_SELECTION_COOKIE,
  actingIdentity,
  narrowServiceAccessForRole,
  normalizeSelectableRole,
  resolveAvailableRoles,
  resolveRoleSelection,
  roleFromCookieHeader,
} from '../../src/server/role-selection.ts';
import {
  canAccessService,
  canReadClass,
  isPriestAccess,
  isPrivilegedRole,
  readScopeClassIds,
  resolvePrivilegedAccess,
} from '../../src/server/access.ts';
import { ROLE_COOKIE } from '../../app/lib/session.ts';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

const SUN = { id: 'svc-sun', key: 'sunday_school', name: 'مدارس الأحد' };
const PREP = { id: 'svc-prep', key: 'preparatory', name: 'إعدادي' };
const SEC = { id: 'svc-sec', key: 'secondary', name: 'ثانوي' };

function input(overrides = {}) {
  return {
    priest: false,
    accountAdminPrivileged: false,
    isServantAccount: false,
    isClassLeader: false,
    schemaPresent: true,
    serviceScoped: true,
    activeServices: [SUN, PREP, SEC],
    memberships: [],
    ...overrides,
  };
}

const roleNames = (roles) => roles.map((entry) => entry.role);

test('1: a priest-only account sees the role screen and enters church scope without a service', () => {
  const roles = resolveAvailableRoles(input({ priest: true }));
  assert.deepEqual(roleNames(roles), ['priest']);
  assert.deepEqual(roles[0].services, []);
  assert.equal(roles[0].requiresServiceSelection, false);

  assert.deepEqual(resolveRoleSelection(roles, { role: 'priest' }), {
    ok: true,
    role: 'priest',
    service: null,
  });
});

test('1: a priest is never given a default service, and may not send one', () => {
  const roles = resolveAvailableRoles(input({ priest: true }));
  for (const serviceKey of ['sunday_school', 'preparatory', 'secondary']) {
    assert.deepEqual(resolveRoleSelection(roles, { role: 'priest', serviceKey }), {
      ok: false,
      code: 'SERVICE_NOT_APPLICABLE',
    });
  }
});

test('2: an administrator account picks the role, then only the services it administers', () => {
  const roles = resolveAvailableRoles(
    input({
      accountAdminPrivileged: true,
      memberships: [
        { serviceId: SUN.id, role: 'admin' },
        { serviceId: PREP.id, role: 'admin' },
      ],
    }),
  );
  assert.deepEqual(roleNames(roles), ['admin']);
  assert.deepEqual(roles[0].services.map((service) => service.key), [
    'sunday_school',
    'preparatory',
  ]);
  assert.equal(roles[0].requiresServiceSelection, true);

  assert.deepEqual(resolveRoleSelection(roles, { role: 'admin' }), {
    ok: false,
    code: 'SERVICE_REQUIRED',
  });
  // A service the account does not administer is refused, even if it exists.
  assert.deepEqual(resolveRoleSelection(roles, { role: 'admin', serviceKey: 'secondary' }), {
    ok: false,
    code: 'SERVICE_NOT_ALLOWED',
  });
  assert.deepEqual(resolveRoleSelection(roles, { role: 'admin', serviceKey: 'preparatory' }), {
    ok: true,
    role: 'admin',
    service: PREP,
  });
});

test('2: administering one service enters it directly and never lists another', () => {
  const roles = resolveAvailableRoles(
    input({
      accountAdminPrivileged: true,
      memberships: [{ serviceId: SUN.id, role: 'admin' }],
    }),
  );
  assert.deepEqual(roles[0].services.map((service) => service.key), ['sunday_school']);
  assert.equal(roles[0].requiresServiceSelection, false);
  assert.deepEqual(resolveRoleSelection(roles, { role: 'admin' }), {
    ok: true,
    role: 'admin',
    service: SUN,
  });
  assert.deepEqual(resolveRoleSelection(roles, { role: 'admin', serviceKey: 'preparatory' }), {
    ok: false,
    code: 'SERVICE_NOT_ALLOWED',
  });
});

test('3: a servant in two services sees exactly those two', () => {
  const roles = resolveAvailableRoles(
    input({
      isServantAccount: true,
      memberships: [
        { serviceId: SUN.id, role: 'servant' },
        { serviceId: PREP.id, role: 'servant' },
      ],
    }),
  );
  assert.deepEqual(roleNames(roles), ['servant']);
  assert.deepEqual(roles[0].services.map((service) => service.key), [
    'sunday_school',
    'preparatory',
  ]);
  assert.equal(roles[0].requiresServiceSelection, true);
  assert.equal(
    resolveRoleSelection(roles, { role: 'servant', serviceKey: 'secondary' }).ok,
    false,
  );
});

test('4: priest + servant: priest skips the service step, servant must choose', () => {
  const roles = resolveAvailableRoles(
    input({
      priest: true,
      memberships: [
        { serviceId: SUN.id, role: 'servant' },
        { serviceId: PREP.id, role: 'servant' },
      ],
    }),
  );
  assert.deepEqual(roleNames(roles), ['priest', 'servant']);

  const priest = roles.find((entry) => entry.role === 'priest');
  const servant = roles.find((entry) => entry.role === 'servant');
  assert.equal(priest.requiresServiceSelection, false);
  assert.equal(servant.requiresServiceSelection, true);
  assert.equal(resolveRoleSelection(roles, { role: 'priest' }).ok, true);
  assert.deepEqual(resolveRoleSelection(roles, { role: 'servant' }), {
    ok: false,
    code: 'SERVICE_REQUIRED',
  });
});

test('4: a priest account does not gain admin or servant roles it has no membership for', () => {
  const roles = resolveAvailableRoles(input({ priest: true, accountAdminPrivileged: false }));
  assert.deepEqual(roleNames(roles), ['priest']);
});

test('5: role=priest without a priest account is refused by the server rules', () => {
  const roles = resolveAvailableRoles(
    input({
      isServantAccount: true,
      memberships: [{ serviceId: SUN.id, role: 'servant' }],
    }),
  );
  assert.deepEqual(resolveRoleSelection(roles, { role: 'priest' }), {
    ok: false,
    code: 'ROLE_NOT_ALLOWED',
  });
  assert.deepEqual(resolveRoleSelection(roles, { role: 'superuser' }), {
    ok: false,
    code: 'ROLE_UNKNOWN',
  });
  assert.deepEqual(resolveRoleSelection(roles, { role: undefined }), {
    ok: false,
    code: 'ROLE_UNKNOWN',
  });
});

test('5: an account-level admin flag alone never grants the admin role in a multi-service church', () => {
  const roles = resolveAvailableRoles(
    input({
      accountAdminPrivileged: true,
      memberships: [{ serviceId: SUN.id, role: 'servant' }],
    }),
  );
  assert.deepEqual(roleNames(roles), ['servant']);
  assert.equal(resolveRoleSelection(roles, { role: 'admin' }).ok, false);
});

test('7: an administrator of one service cannot reach another by choosing or forging it', () => {
  const roles = resolveAvailableRoles(
    input({
      accountAdminPrivileged: true,
      memberships: [{ serviceId: SUN.id, role: 'admin' }],
    }),
  );
  const narrowed = narrowServiceAccessForRole(
    { serviceIds: [SUN.id], adminServiceIds: [SUN.id], allServices: false, scoped: true },
    'admin',
    roles,
  );
  const access = { serviceScoped: true, ...narrowed };
  assert.equal(canAccessService(access, SUN.id), true);
  assert.equal(canAccessService(access, PREP.id), false);
  assert.equal(canAccessService(access, SEC.id), false);
});

test('10: switching role drops the previous role: a priest acting as servant is not privileged', () => {
  // As priest (all roles combined) the account is privileged...
  assert.equal(
    resolvePrivilegedAccess({
      accountRole: 'priest',
      servantRole: 'أب كاهن',
      permissions: ['settings.write'],
    }),
    true,
  );

  // ...but under the servant role the identity and the permission are replaced.
  const identity = actingIdentity('servant');
  assert.deepEqual(identity, { role: 'servant', servantRole: 'خادم' });
  assert.equal(isPrivilegedRole(identity.role, identity.servantRole), false);
  assert.equal(isPriestAccess({ role: identity.role, servantRole: identity.servantRole }), false);
  assert.equal(
    resolvePrivilegedAccess({
      accountRole: identity.role,
      servantRole: identity.servantRole,
      permissions: ['settings.write'].filter((code) => code !== 'settings.write'),
    }),
    false,
  );

  // The servant's reach is its classes, never an unrestricted scope.
  const CLASS = 'class-1';
  const scope = readScopeClassIds({
    privileged: false,
    role: identity.role,
    servantRole: identity.servantRole,
    classIds: [CLASS],
    serviceScoped: true,
    allServices: false,
  });
  assert.deepEqual(scope, [CLASS]);
});

test('10: every non-priest role loses church-wide visibility and admin services', () => {
  const roles = resolveAvailableRoles(
    input({
      priest: true,
      memberships: [
        { serviceId: SUN.id, role: 'servant' },
        { serviceId: PREP.id, role: 'servant' },
      ],
    }),
  );
  const loaded = {
    serviceIds: [SUN.id, PREP.id, SEC.id],
    adminServiceIds: [SUN.id, PREP.id, SEC.id],
    allServices: true,
    scoped: true,
  };

  assert.deepEqual(narrowServiceAccessForRole(loaded, 'priest', roles), {
    serviceIds: loaded.serviceIds,
    adminServiceIds: loaded.adminServiceIds,
    allServices: true,
  });
  assert.deepEqual(narrowServiceAccessForRole(loaded, 'servant', roles), {
    serviceIds: [SUN.id, PREP.id],
    adminServiceIds: [],
    allServices: false,
  });
  assert.deepEqual(
    narrowServiceAccessForRole({ ...loaded, scoped: false }, 'servant', roles),
    { serviceIds: loaded.serviceIds, adminServiceIds: [], allServices: false },
  );
});

test('10: acting identities are fixed per role and never keep another role', () => {
  assert.deepEqual(actingIdentity('admin'), { role: 'admin', servantRole: 'مسؤول' });
  assert.deepEqual(actingIdentity('class_leader'), { role: 'servant', servantRole: 'قائد فصل' });
  assert.deepEqual(actingIdentity('servant'), { role: 'servant', servantRole: 'خادم' });
  assert.equal(isPrivilegedRole(...Object.values(actingIdentity('admin'))), true);
  assert.equal(isPrivilegedRole(...Object.values(actingIdentity('class_leader'))), false);
});

test('11: a suspended or pending membership grants no role', () => {
  // Only active memberships reach the resolver (see loadServiceAccess).
  const roles = resolveAvailableRoles(input({ isServantAccount: false, memberships: [] }));
  assert.deepEqual(roles, []);
  assert.deepEqual(resolveRoleSelection(roles, { role: 'servant' }), {
    ok: false,
    code: 'ROLE_NOT_ALLOWED',
  });

  // A membership pointing at a deactivated service is ignored as well.
  const staleService = resolveAvailableRoles(
    input({ memberships: [{ serviceId: 'svc-removed', role: 'admin' }] }),
  );
  assert.deepEqual(staleService, []);

  assert.match(read('src/server/services.ts'), /m\."status" = 'active'/);
});

test('11: a pending servant in a multi-service church still sees no data', () => {
  const roles = resolveAvailableRoles(input({ isServantAccount: true, memberships: [] }));
  assert.deepEqual(roleNames(roles), ['servant']);
  assert.deepEqual(roles[0].services, []);

  const narrowed = narrowServiceAccessForRole(
    { serviceIds: [], adminServiceIds: [], allServices: false, scoped: true },
    'servant',
    roles,
  );
  assert.deepEqual(narrowed.serviceIds, []);
  assert.equal(
    canReadClass(
      {
        privileged: false,
        classIds: [],
        userId: 'u',
        role: 'servant',
        servantId: null,
        servantRole: 'خادم',
        serviceScoped: true,
        allServices: false,
      },
      'class-1',
    ),
    false,
  );
});

test('legacy and single-service churches keep working and are never locked out', () => {
  // No services schema at all: roles come from the account.
  assert.deepEqual(
    roleNames(
      resolveAvailableRoles(
        input({ schemaPresent: false, serviceScoped: false, activeServices: [], accountAdminPrivileged: true }),
      ),
    ),
    ['admin'],
  );
  // An account with nothing recognisable still gets the least privileged role.
  const fallback = resolveAvailableRoles(
    input({ schemaPresent: false, serviceScoped: false, activeServices: [] }),
  );
  assert.deepEqual(roleNames(fallback), ['servant']);
  assert.equal(fallback[0].requiresServiceSelection, false);

  // One active service: enters it automatically, no service screen.
  const single = resolveAvailableRoles(
    input({ serviceScoped: false, activeServices: [SUN], isServantAccount: true }),
  );
  assert.deepEqual(single[0].services, [SUN]);
  assert.equal(single[0].requiresServiceSelection, false);
  assert.deepEqual(resolveRoleSelection(single, { role: 'servant' }), {
    ok: true,
    role: 'servant',
    service: SUN,
  });
});

test('roles are ordered priest, admin, class leader, servant', () => {
  const roles = resolveAvailableRoles(
    input({
      priest: true,
      memberships: [
        { serviceId: SUN.id, role: 'servant' },
        { serviceId: SUN.id, role: 'class_leader' },
        { serviceId: PREP.id, role: 'admin' },
      ],
    }),
  );
  assert.deepEqual(roleNames(roles), ['priest', 'admin', 'class_leader', 'servant']);
});

test('the role cookie is parsed strictly and never taken from a query string or header', () => {
  assert.equal(ROLE_SELECTION_COOKIE, 'ss_role');
  assert.equal(ROLE_COOKIE, ROLE_SELECTION_COOKIE);
  assert.equal(roleFromCookieHeader('a=1; ss_role=priest; b=2'), 'priest');
  assert.equal(roleFromCookieHeader('ss_role="servant"'), 'servant');
  assert.equal(roleFromCookieHeader('xss_role=priest'), null);
  assert.equal(roleFromCookieHeader(null), null);

  assert.equal(normalizeSelectableRole(' PRIEST '), 'priest');
  assert.equal(normalizeSelectableRole('root'), null);
  assert.equal(normalizeSelectableRole(5), null);

  const tenantRoute = read('src/server/tenant/route.ts');
  assert.match(tenantRoute, /requestedRole: roleFromCookieHeader\(req\.headers\.get\('cookie'\)\)/);
  assert.doesNotMatch(tenantRoute, /x-role|searchParams\.get\('role'\)/);
});

test('server wiring: the role is revalidated per request and part of the access cache key', () => {
  const middleware = read('src/server/middleware.ts');
  assert.match(middleware, /#\$\{requestedRole \?\? ''\}/);
  assert.match(middleware, /resolveAvailableRoles\(/);
  assert.match(
    middleware,
    /requestedRole && availableRoles\.some\(\(entry\) => entry\.role === requestedRole\)/,
  );
  assert.match(middleware, /narrowServiceAccessForRole\(/);
  // Tokens from another church are rejected before any access context is built.
  assert.match(middleware, /user\.tid !== tenant\.churchId/);
});

test('select-role API validates against live memberships and sets an HttpOnly role cookie', () => {
  const route = read('app/api/auth/select-role/route.ts');
  assert.match(route, /getAuthUser\(req\)/);
  assert.match(route, /resolveRoleSelection\(access\.availableRoles/);
  assert.match(route, /export const POST = withTenant\(POSTHandler\)/);
  assert.match(route, /ROLE_SELECTION_COOKIE, role, \{\s*httpOnly: true/);
  // A priest leaves no service cookie behind: church scope, no default service.
  assert.match(route, /SERVICE_SELECTION_COOKIE, '', \{/);
});

test('sign-in order: login -> role -> dashboard, with stale selections cleared', () => {
  const login = read('app/api/auth/login/route.ts');
  assert.match(login, /requestedRole: null, requestedServiceKey: null/);
  assert.match(login, /res\.cookies\.set\(ROLE_SELECTION_COOKIE, ''/);
  assert.match(login, /activeRole: null/);

  const logout = read('app/api/auth/logout/route.ts');
  assert.match(logout, /res\.cookies\.set\(ROLE_SELECTION_COOKIE, ''/);

  const page = read('app/login/page.tsx');
  assert.match(page, /\/select-role/);
  assert.doesNotMatch(page, /window\.location\.href = dest;/);

  const proxy = read('proxy.ts');
  assert.match(proxy, /hasRole \? "\/dashboard" : "\/select-role"/);
  assert.match(proxy, /hasSession && !hasRole && isProtectedPath\(pathname\) && !isRoleExemptPath\(pathname\)/);
});

test('the role screen goes to the service step only when a role has several services', () => {
  const page = read('app/select-role/page.tsx');
  assert.match(page, /if \(entry\.requiresServiceSelection\)/);
  assert.match(page, /void submit\(entry\.role\)/);
});

test('no database migration is added for role-first sign-in', () => {
  const middleware = read('src/server/middleware.ts');
  const roleSelection = read('src/server/role-selection.ts');
  assert.doesNotMatch(roleSelection, /\b(query|queryOne)\(/);
  assert.doesNotMatch(roleSelection, /^import /m);
  assert.match(middleware, /loadServiceAccess\(user\.sub, \{ priest \}\)/);
});
