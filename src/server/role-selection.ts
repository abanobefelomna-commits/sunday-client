/**
 * Role-first sign-in: pure rules, free of database and framework imports.
 *
 * Order of the sign-in flow:
 *   Login -> Role selection -> Service selection (only when needed) -> Dashboard
 *
 * Trust model
 * -----------
 * The selected role is a *preference* carried by the HttpOnly `ss_role`
 * cookie, exactly like the `ss_service` switcher cookie. It is never an
 * authorization claim. On every request the server rebuilds the list of roles
 * the account really holds (from live database rows) and honours the cookie
 * only when it names one of them. A forged, stale or revoked value is ignored
 * and the account is treated as "no role selected yet".
 *
 * A role never changes the memberships stored in the database; it only narrows
 * what the current session may do, so switching role can never keep the
 * privileges of the previous one.
 */

export const ROLE_SELECTION_COOKIE = 'ss_role';

/** Display order of the role cards. */
export const SELECTABLE_ROLES = ['priest', 'admin', 'class_leader', 'servant'] as const;
export type SelectableRole = (typeof SELECTABLE_ROLES)[number];

export type RoleServiceKey = 'sunday_school' | 'preparatory' | 'secondary';

export interface RoleServiceOption {
  id: string;
  key: RoleServiceKey;
  name: string;
}

export interface AvailableRole {
  role: SelectableRole;
  /**
   * Services the account may enter under this role. Always empty for a priest:
   * a priest works at church scope and never picks a service.
   */
  services: RoleServiceOption[];
  /** True when the service screen must be shown after choosing this role. */
  requiresServiceSelection: boolean;
}

/**
 * The service screen is shown only when there is something to choose between.
 * A role with a single authorised service enters it directly.
 */
export const SERVICE_STEP_MIN_CHOICES = 2;

export function isSelectableRole(value: unknown): value is SelectableRole {
  return (
    typeof value === 'string' && (SELECTABLE_ROLES as readonly string[]).includes(value)
  );
}

export function normalizeSelectableRole(value: unknown): SelectableRole | null {
  if (typeof value !== 'string') return null;
  const role = value.trim().toLowerCase();
  return isSelectableRole(role) ? role : null;
}

/** Read the `ss_role` cookie from a raw Cookie header. */
export function roleFromCookieHeader(cookieHeader: string | null): string | null {
  if (!cookieHeader) return null;
  for (const pair of cookieHeader.split(';')) {
    const separator = pair.indexOf('=');
    if (separator < 0 || pair.slice(0, separator).trim() !== ROLE_SELECTION_COOKIE) continue;
    const value = pair
      .slice(separator + 1)
      .replace(/^"|"$/g, '')
      .trim();
    return value || null;
  }
  return null;
}

export type MembershipRoleKey = 'admin' | 'servant' | 'class_leader';

export interface RoleResolutionInput {
  /** Trusted: derived from `users.role` / the servant roster, never the JWT. */
  priest: boolean;
  /**
   * Administrative privilege that does NOT come from being a priest: account
   * role admin, servant role مسؤول, or the `settings.write` permission.
   */
  accountAdminPrivileged: boolean;
  /** Legacy account-level servant status (no membership rows needed). */
  isServantAccount: boolean;
  /** Carries the class-leader role or leads at least one class. */
  isClassLeader: boolean;
  schemaPresent: boolean;
  serviceScoped: boolean;
  /** Active services, already ordered by `sortOrder`. */
  activeServices: RoleServiceOption[];
  /** Active memberships only; pending and rejected rows must not be passed. */
  memberships: Array<{ serviceId: string; role: MembershipRoleKey }>;
}

/**
 * Every role the account really holds, with the services reachable under it.
 *
 * Multi-service churches: a non-priest role needs an active membership of that
 * role. Legacy and single-service churches keep their account-level behaviour
 * so no existing account is locked out; an account that would otherwise have no
 * role at all falls back to the least privileged one (servant).
 */
export function resolveAvailableRoles(input: RoleResolutionInput): AvailableRole[] {
  const scoped = input.schemaPresent && input.serviceScoped;
  const order = new Map(input.activeServices.map((service, index) => [service.id, index]));
  const byId = new Map(input.activeServices.map((service) => [service.id, service]));
  const activeMemberships = input.memberships.filter((membership) => byId.has(membership.serviceId));
  const hasAnyMembership = activeMemberships.length > 0;

  const membershipServices = (role: MembershipRoleKey): RoleServiceOption[] => {
    const ids = [
      ...new Set(
        activeMemberships.filter((membership) => membership.role === role).map((m) => m.serviceId),
      ),
    ];
    return ids
      .sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))
      .map((id) => byId.get(id))
      .filter((service): service is RoleServiceOption => Boolean(service));
  };

  // A legacy account reaches the church's only service (or none, when the
  // services schema is absent). It is never offered in a multi-service church.
  const legacyServices = scoped || !input.schemaPresent ? [] : input.activeServices;
  // An account with no membership at all in a multi-service church keeps its
  // account-level privilege (see `resolveServicePrivilege`), but has no service.
  const legacyAccountFallback = !scoped || (!hasAnyMembership && !input.priest);

  const roles: AvailableRole[] = [];
  const push = (role: SelectableRole, services: RoleServiceOption[]) => {
    roles.push({
      role,
      services: role === 'priest' ? [] : services,
      requiresServiceSelection:
        role !== 'priest' && services.length >= SERVICE_STEP_MIN_CHOICES,
    });
  };

  if (input.priest) push('priest', []);

  const adminServices = membershipServices('admin');
  if (
    adminServices.length > 0 ||
    (legacyAccountFallback && input.accountAdminPrivileged && !input.priest)
  ) {
    push('admin', adminServices.length > 0 ? adminServices : legacyServices);
  }

  const leaderServices = membershipServices('class_leader');
  if (
    leaderServices.length > 0 ||
    (legacyAccountFallback && input.isClassLeader && !input.priest)
  ) {
    push('class_leader', leaderServices.length > 0 ? leaderServices : legacyServices);
  }

  const servantServices = membershipServices('servant');
  if (
    servantServices.length > 0 ||
    (legacyAccountFallback && input.isServantAccount && !input.priest)
  ) {
    push('servant', servantServices.length > 0 ? servantServices : legacyServices);
  }

  if (roles.length === 0 && !scoped && !input.priest) {
    push('servant', legacyServices);
  }

  return roles.sort(
    (a, b) => SELECTABLE_ROLES.indexOf(a.role) - SELECTABLE_ROLES.indexOf(b.role),
  );
}

export type RoleSelectionFailure =
  | 'ROLE_UNKNOWN'
  | 'ROLE_NOT_ALLOWED'
  | 'SERVICE_REQUIRED'
  | 'SERVICE_NOT_ALLOWED'
  | 'SERVICE_NOT_APPLICABLE';

export type RoleSelectionResult =
  | { ok: true; role: SelectableRole; service: RoleServiceOption | null }
  | { ok: false; code: RoleSelectionFailure };

/**
 * Validate a role (and, when needed, service) chosen by the client against the
 * roles the account really holds. Nothing from the request is trusted.
 *
 * - priest: church scope. A service must not be sent, and none is recorded.
 * - any other role: the service must belong to that role. With exactly one
 *   authorised service it is selected automatically; with several, the client
 *   must choose one.
 */
export function resolveRoleSelection(
  available: readonly AvailableRole[],
  requested: { role: unknown; serviceKey?: unknown },
): RoleSelectionResult {
  const role = normalizeSelectableRole(requested.role);
  if (!role) return { ok: false, code: 'ROLE_UNKNOWN' };

  const entry = available.find((item) => item.role === role);
  if (!entry) return { ok: false, code: 'ROLE_NOT_ALLOWED' };

  const rawKey =
    typeof requested.serviceKey === 'string' ? requested.serviceKey.trim().toLowerCase() : '';
  const hasKey = rawKey.length > 0;

  if (role === 'priest') {
    return hasKey
      ? { ok: false, code: 'SERVICE_NOT_APPLICABLE' }
      : { ok: true, role, service: null };
  }

  if (entry.services.length === 0) {
    return hasKey
      ? { ok: false, code: 'SERVICE_NOT_ALLOWED' }
      : { ok: true, role, service: null };
  }

  if (!hasKey) {
    return entry.services.length === 1
      ? { ok: true, role, service: entry.services[0] }
      : { ok: false, code: 'SERVICE_REQUIRED' };
  }

  const service = entry.services.find((item) => item.key === rawKey);
  return service
    ? { ok: true, role, service }
    : { ok: false, code: 'SERVICE_NOT_ALLOWED' };
}

/**
 * The identity a session acts under for a non-priest role. These replace the
 * stored account/servant role for the whole request, so a priest or an
 * administrator who chooses "servant" is treated as a servant and nothing else.
 */
export function actingIdentity(
  role: Exclude<SelectableRole, 'priest'>,
): { role: string; servantRole: string } {
  switch (role) {
    case 'admin':
      return { role: 'admin', servantRole: 'مسؤول' };
    case 'class_leader':
      return { role: 'servant', servantRole: 'قائد فصل' };
    case 'servant':
      return { role: 'servant', servantRole: 'خادم' };
  }
}

/**
 * Narrow the loaded service snapshot to the chosen role.
 *
 * Only an actual priest session keeps church-wide `allServices`. In a
 * multi-service church a non-priest role reaches exactly the services of that
 * role, and only an administrator role keeps administrative services.
 * Legacy / single-service churches keep their lists unchanged (apart from
 * dropping church-wide visibility), so their behaviour does not move.
 */
export function narrowServiceAccessForRole(
  snapshot: {
    serviceIds: string[];
    adminServiceIds: string[];
    allServices: boolean;
    scoped: boolean;
  },
  role: SelectableRole,
  available: readonly AvailableRole[],
): { serviceIds: string[]; adminServiceIds: string[]; allServices: boolean } {
  if (role === 'priest') {
    return {
      serviceIds: snapshot.serviceIds,
      adminServiceIds: snapshot.adminServiceIds,
      allServices: snapshot.allServices,
    };
  }
  if (!snapshot.scoped) {
    return {
      serviceIds: snapshot.serviceIds,
      adminServiceIds: role === 'admin' ? snapshot.adminServiceIds : [],
      allServices: false,
    };
  }
  const ids = [
    ...new Set(
      (available.find((item) => item.role === role)?.services ?? []).map((service) => service.id),
    ),
  ];
  return {
    serviceIds: ids,
    adminServiceIds: role === 'admin' ? ids : [],
    allServices: false,
  };
}
