import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveServicePrivilege,
  canReviewMembershipRequests,
  canDecideServiceMembership,
  isClassInServiceScope,
} from '../../src/server/access.ts';

// Run with: node --experimental-strip-types --test tests/unit/service-membership-rules.test.mjs

const A = 'svc-a', B = 'svc-b', C = 'svc-c';
// Account is "admin" globally, admin membership only in A, servant in B.
const adminOfA = (selected) => {
  const base = { accountPrivileged: true, serviceScoped: true, serviceIds: [A, B], adminServiceIds: [A], selectedServiceId: selected };
  return {
    userId: 'u1', role: 'admin', servantRole: 'مسؤول', serviceScoped: true, serviceIds: [A, B], adminServiceIds: [A],
    privileged: resolveServicePrivilege(base), classIds: selected === A ? ['ca'] : ['cb'],
  };
};

test('admin of service A is privileged in A only, never in B', () => {
  assert.equal(adminOfA(A).privileged, true);
  assert.equal(adminOfA(B).privileged, false);
});

test('admin of A cannot review membership/class requests while viewing B', () => {
  assert.equal(canReviewMembershipRequests(adminOfA(A)), true);
  assert.equal(canReviewMembershipRequests(adminOfA(B)), false);
});

test('admin of A decides memberships of A only, not B or C, and never an admin membership', () => {
  const me = adminOfA(A);
  assert.equal(canDecideServiceMembership(me, { userId: 'x', serviceId: A, role: 'servant' }), true);
  assert.equal(canDecideServiceMembership(me, { userId: 'x', serviceId: A, role: 'class_leader' }), true);
  assert.equal(canDecideServiceMembership(me, { userId: 'x', serviceId: B, role: 'servant' }), false);
  assert.equal(canDecideServiceMembership(me, { userId: 'x', serviceId: C, role: 'servant' }), false);
  assert.equal(canDecideServiceMembership(me, { userId: 'x', serviceId: A, role: 'admin' }), false);
});

test('nobody decides their own membership', () => {
  assert.equal(canDecideServiceMembership(adminOfA(A), { userId: 'u1', serviceId: A, role: 'servant' }), false);
  const priest = { userId: 'p', role: 'priest', serviceScoped: true, allServices: true };
  assert.equal(canDecideServiceMembership(priest, { userId: 'p', serviceId: A, role: 'servant' }), false);
});

test('priest decides any service, including an admin membership; priest can review', () => {
  const priest = { userId: 'p', role: 'priest', servantRole: 'أب كاهن', serviceScoped: true, allServices: true, privileged: true };
  assert.equal(canReviewMembershipRequests(priest), true);
  for (const s of [A, B, C]) assert.equal(canDecideServiceMembership(priest, { userId: 'x', serviceId: s, role: 'admin' }), true);
});

test('servant / class leader (non-privileged account) can never review', () => {
  const servant = { userId: 's', role: 'servant', servantRole: 'خادم', serviceScoped: true, privileged: false, adminServiceIds: [] };
  const leader = { userId: 'l', role: 'servant', servantRole: 'قائد فصل', serviceScoped: true, privileged: false, adminServiceIds: [] };
  assert.equal(canReviewMembershipRequests(servant), false);
  assert.equal(canReviewMembershipRequests(leader), false);
  assert.equal(canDecideServiceMembership(servant, { userId: 'x', serviceId: A, role: 'servant' }), false);
});

test('legacy / single-service church keeps the previous behaviour', () => {
  const legacyAdmin = { userId: 'a', role: 'admin', servantRole: null, serviceScoped: false, privileged: true };
  assert.equal(canReviewMembershipRequests(legacyAdmin), true);
  assert.equal(canDecideServiceMembership(legacyAdmin, { userId: 'x', serviceId: A, role: 'servant' }), true);
});

test('class scope: a requested class outside the account service is rejected', () => {
  assert.equal(isClassInServiceScope(adminOfA(A), 'ca'), true);
  assert.equal(isClassInServiceScope(adminOfA(A), 'cb'), false);
  assert.equal(isClassInServiceScope(adminOfA(B), 'ca'), false);
});

test('account-level admin with no memberships keeps legacy privilege (compat)', () => {
  assert.equal(resolveServicePrivilege({ accountPrivileged: true, serviceScoped: true, serviceIds: [], adminServiceIds: [] }), true);
  assert.equal(resolveServicePrivilege({ accountPrivileged: false, serviceScoped: true, serviceIds: [A], adminServiceIds: [A], selectedServiceId: A }), false);
});
