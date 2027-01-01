/**
 * Pure access-control helpers.
 *
 * Kept free of database and framework imports so authorization rules can be
 * unit-tested directly and reused by route handlers without side effects.
 */

import type { AvailableRole, SelectableRole } from './role-selection';

export const CLASS_LEADER_SERVANT_ROLE = 'قائد فصل';

export type AccessContext = {
  privileged: boolean;
  classIds: string[];
  userId: string;
  role: string;
  servantId: string | null;
  servantRole: string | null;
  /**
   * Classes this user leads as their designated class leader. A class leader
   * is strictly scoped to these classes even when the legacy broad-read
   * setting is enabled.
   */
  ledClassIds?: string[];
  permissions?: string[];
  /**
   * Church-level setting that preserves the legacy broad-read behaviour.
   * New churches default to false; see `access.readAllClasses`.
   */
  readAllClasses?: boolean;
  /** Active services the account may read. Empty when the schema is absent. */
  serviceIds?: string[];
  /** Active services the account administers. */
  adminServiceIds?: string[];
  /** Priests see every active service without membership rows. */
  allServices?: boolean;
  /**
   * True when the church has more than one active service. Service scoping is
   * then enforced even for administrators; a single-service church keeps the
   * exact legacy behaviour.
   */
  serviceScoped?: boolean;
  /** Active service id -> key, used only to validate the client's display choice. */
  serviceKeyById?: Record<string, 'sunday_school' | 'preparatory' | 'secondary'>;
  /** Active services this account may switch to, for the service switcher. */
  availableServices?: Array<{
    id: string;
    key: 'sunday_school' | 'preparatory' | 'secondary';
    name: string;
  }>;
  /** Service the account is currently viewing, when multi-service and scoped. */
  selectedServiceId?: string | null;
  selectedServiceKey?: 'sunday_school' | 'preparatory' | 'secondary' | null;
  /**
   * Set only for an account that sees every service (a priest) and has
   * explicitly chosen one in the service switcher: the classes of that service.
   * Lists then show that service only; reading a class by id stays governed by
   * the priest's church-wide authorization.
   */
  selectedServiceClassIds?: string[];
  /**
   * Role the session acts under, set only when the account chose a role it
   * really holds. Null/absent means no valid selection yet.
   */
  actingRole?: SelectableRole | null;
  /** Every role the account really holds, with the services reachable under each. */
  availableRoles?: AvailableRole[];
};

/**
 * Administrator privilege is evaluated per service.
 *
 * The account-level role (`users.role`, servant role, RBAC) says the person is
 * an administrator somewhere; in a multi-service church it only applies inside
 * a service where that account holds an active administrator membership. An
 * administrator of one service is an ordinary member (or nothing) in another,
 * so membership in a second service never raises or leaks privilege.
 *
 * Unchanged on purpose: legacy / single-service churches, priests (church-wide
 * by design) and accounts that have no service membership at all (their class
 * scope is already empty, so legacy account-level privilege is kept).
 */
export function resolveServicePrivilege(input: {
  accountPrivileged: boolean;
  serviceScoped?: boolean;
  allServices?: boolean;
  serviceIds?: readonly string[];
  adminServiceIds?: readonly string[];
  selectedServiceId?: string | null;
}): boolean {
  if (!input.accountPrivileged) return false;
  if (!input.serviceScoped || input.allServices) return true;
  if ((input.serviceIds?.length ?? 0) === 0) return true;
  return (
    !!input.selectedServiceId &&
    (input.adminServiceIds ?? []).includes(input.selectedServiceId)
  );
}

/**
 * True when the account is restricted to its services. Priests are never
 * restricted; legacy and single-service churches never set the flag.
 */
export function isServiceScopedAccess(
  access: Pick<AccessContext, 'serviceScoped' | 'allServices'>,
): boolean {
  return access.serviceScoped === true && access.allServices !== true;
}

/** True when the account holds an active membership (or is a priest). */
export function canAccessService(
  access: Pick<AccessContext, 'serviceScoped' | 'allServices' | 'serviceIds'>,
  serviceId: string | null | undefined,
): boolean {
  if (!access.serviceScoped) return true;
  if (access.allServices) return true;
  if (!serviceId) return false;
  return (access.serviceIds ?? []).includes(serviceId);
}

/** True when the account administers the given service (priests administer all). */
export function isServiceAdmin(
  access: Pick<AccessContext, 'serviceScoped' | 'allServices' | 'adminServiceIds'>,
  serviceId: string | null | undefined,
): boolean {
  if (!access.serviceScoped) return false;
  if (access.allServices) return true;
  if (!serviceId) return false;
  return (access.adminServiceIds ?? []).includes(serviceId);
}

/**
 * Parse the stored `access.readAllClasses` setting. jsonb normally arrives as
 * a boolean, but older hand-edited rows may contain a string.
 */
/**
 * PostgreSQL `undefined_table` (42P01). Older tenants may not have optional
 * RBAC/settings tables yet; only that missing-relation case may fall back to
 * legacy behaviour. Every other database error must surface instead of
 * silently changing an authorization decision.
 */
export function isMissingRelationError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: unknown }).code;
  if (code === '42P01') return true;
  const cause = (error as { cause?: unknown }).cause;
  return cause !== error && isMissingRelationError(cause);
}

/**
 * Decide privileged access strictly from the database account role, the linked
 * servant role, and explicit RBAC permissions. The JWT's `user.role` is only a
 * stale copy and must never by itself grant privilege after an admin downgrade.
 */
export function resolvePrivilegedAccess(input: {
  accountRole?: string | null;
  servantRole?: string | null;
  permissions?: readonly string[] | null;
}): boolean {
  return (
    isPrivilegedRole(input.accountRole, input.servantRole) ||
    input.permissions?.includes('settings.write') === true
  );
}

/**
 * Resolve the legacy `access.readAllClasses` setting:
 * - an explicit row keeps its parsed boolean value;
 * - a missing row (or a tenant without the optional table) keeps legacy true;
 * - any real database error fails closed to false.
 */
export function resolveReadAllClasses(input: {
  found?: boolean;
  value?: unknown;
  error?: unknown;
}): boolean {
  if (input.error !== undefined) {
    return isMissingRelationError(input.error) ? true : false;
  }
  if (!input.found) return true;
  return readAllClassesEnabled(input.value);
}

export function readAllClassesEnabled(value: unknown): boolean {
  if (value === true) return true;
  if (typeof value === 'string') return value.trim().toLowerCase() === 'true';
  if (value && typeof value === 'object' && 'enabled' in value) {
    return (value as { enabled?: unknown }).enabled === true;
  }
  return false;
}

/**
 * True when the account carries the class-leader role, regardless of whether
 * a class has been assigned yet.
 */
export function isClassLeaderAccess(
  access: { servantRole?: string | null; ledClassIds?: string[] },
): boolean {
  return (
    access.servantRole === CLASS_LEADER_SERVANT_ROLE ||
    (access.ledClassIds?.length ?? 0) > 0
  );
}

function isServantAccount(access: { role?: string | null; servantRole?: string | null }): boolean {
  return (
    access.role === 'servant' ||
    access.role === 'خادم' ||
    access.servantRole === 'خادم' ||
    isClassLeaderAccess(access)
  );
}

/** Unique class ids without relying on Set iteration order assumptions. */
function uniqueIds(ids: string[] | undefined): string[] {
  return [...new Set(ids ?? [])];
}

/**
 * Class memberships define read scope; leadership remains an additional,
 * class-specific capability rather than a church-wide user role.
 */
export function effectiveClassIds(
  access: { classIds: string[]; servantRole?: string | null; ledClassIds?: string[] },
): string[] {
  const led = uniqueIds(access.ledClassIds);
  if (led.length > 0) return led;
  return uniqueIds(access.classIds);
}

/**
 * Class scope for list/report queries: `null` means unrestricted. Class
 * Servants and class leaders never receive an unrestricted scope, even in
 * legacy churches that enabled `access.readAllClasses`.
 */
export function readScopeClassIds(
  access: {
    privileged: boolean;
    role?: string | null;
    classIds: string[];
    servantRole?: string | null;
    ledClassIds?: string[];
    readAllClasses?: boolean;
    serviceScoped?: boolean;
    allServices?: boolean;
    selectedServiceClassIds?: string[];
  },
): string[] | null {
  // A priest who picked one service in the switcher lists that service only.
  if (access.allServices === true && access.selectedServiceClassIds) {
    return uniqueIds(access.selectedServiceClassIds);
  }
  // In a multi-service church nothing may read across service boundaries.
  // `classIds` is already restricted to the services this account may use.
  if (isServiceScopedAccess(access)) return effectiveClassIds(access);
  if (access.privileged) return null;
  if (
    access.readAllClasses === true &&
    !isClassLeaderAccess(access) &&
    !isServantAccount(access)
  ) {
    return null;
  }
  return effectiveClassIds(access);
}

/** True when reads are not limited to the user's assigned classes. */
export function hasBroadClassRead(
  access: {
    privileged: boolean;
    role?: string | null;
    servantRole?: string | null;
    ledClassIds?: string[];
    readAllClasses?: boolean;
    serviceScoped?: boolean;
    allServices?: boolean;
  },
): boolean {
  if (isServiceScopedAccess(access)) return false;
  return (
    access.privileged ||
    (access.readAllClasses === true &&
      !isClassLeaderAccess(access) &&
      !isServantAccount(access))
  );
}

/**
 * True when the user is allowed to read data for this class.
 *
 * Reading child details and care history is limited to servant assignments.
 * Legacy broad-read behavior remains available to non-servant scoped roles.
 * Class leaders are always limited to their led classes.
 * `null` stays privileged-only for unassigned children.
 */
export function canReadClass(access: AccessContext, classId: string | null | undefined): boolean {
  if (access.privileged && !isServiceScopedAccess(access)) return true;
  if (!classId) return false;
  if (hasBroadClassRead(access)) return true;
  return effectiveClassIds(access).includes(classId);
}

/**
 * Services whose class summaries the account may list: `null` means the whole
 * church (legacy and single-service churches, or a priest without a switcher
 * choice). In a multi-service church the list is exactly the one service the
 * account is currently viewing, so a member of one service never sees the
 * classes of another. An account without an active membership gets `[]`.
 */
export function classSummaryServiceIds(
  access: Pick<
    AccessContext,
    'serviceScoped' | 'allServices' | 'selectedServiceId' | 'serviceIds'
  >,
): string[] | null {
  if (!access.serviceScoped) return null;
  if (access.allServices) {
    return access.selectedServiceId ? [access.selectedServiceId] : null;
  }
  const selected = access.selectedServiceId;
  if (selected && (access.serviceIds ?? []).includes(selected)) return [selected];
  return [];
}

/**
 * Permission 1: may the account SEE a class in the class list (name, grade,
 * cover thumbnail, safe description)? Every active member of the class's
 * service qualifies. This never grants access to children, attendance,
 * visitations, assignments or reports.
 *
 * `classServiceId` must already resolve a missing value to Sunday school.
 */
export function canViewClassSummary(
  access: Pick<
    AccessContext,
    'serviceScoped' | 'allServices' | 'selectedServiceId' | 'serviceIds'
  >,
  classServiceId: string | null | undefined,
): boolean {
  const scope = classSummaryServiceIds(access);
  if (scope === null) return true;
  return !!classServiceId && scope.includes(classServiceId);
}

/**
 * Permission 2: may the account OPEN a class (children, attendance, library,
 * reports, ...)? Only for classes inside its own scope: assigned classes for a
 * servant, the led class for a class leader, the administered service for a
 * service administrator. Always independent of `canViewClassSummary`.
 */
export function canOpenClassDetails(
  access: AccessContext,
  classId: string | null | undefined,
): boolean {
  return canReadClass(access, classId) && isClassInServiceScope(access, classId);
}

/** True when the user may change care/attendance data for this class. */
export function canWriteClass(access: AccessContext, classId: string | null | undefined): boolean {
  if (access.privileged && !isServiceScopedAccess(access)) return true;
  return !!classId && effectiveClassIds(access).includes(classId);
}

/**
 * Church-wide servant-attendance manager.
 *
 * `privileged` covers the account roles admin/priest and the roster roles
 * مسؤول / أب كاهن. A supervisor (the seeded SUPERVISOR RBAC role) is not
 * privileged but holds both `classes.write` and `servants.write`; that pair is
 * the explicit signal for the general-administration level, not the broad
 * `attendance.write` permission, because ordinary servants and class leaders
 * also hold `attendance.write` in the RBAC seed.
 *
 * A class leader is never treated as church-wide, even if a legacy RBAC row
 * grants extra permissions.
 */
export function isChurchWideAttendanceManager(
  access: Pick<
    AccessContext,
    'privileged' | 'permissions' | 'servantRole' | 'ledClassIds' | 'serviceScoped' | 'allServices'
  >,
): boolean {
  if (isClassLeaderAccess(access)) return false;
  if (isServiceScopedAccess(access)) return false;
  if (access.privileged) return true;
  return (
    access.permissions?.includes('classes.write') === true &&
    access.permissions?.includes('servants.write') === true
  );
}

/**
 * Classes whose servant attendance the account may read: `null` means the
 * whole church. Class leaders are always limited to their led class(es),
 * regardless of permissions or the legacy broad-read setting.
 */
export function servantAttendanceClassScope(access: AccessContext): string[] | null {
  if (isChurchWideAttendanceManager(access)) return null;
  return effectiveClassIds(access);
}

/** True when the account may read servant attendance for this class. */
export function canReadServantAttendance(
  access: AccessContext,
  classId: string | null | undefined,
): boolean {
  if (isChurchWideAttendanceManager(access)) return true;
  if (!classId) return false;
  if (!effectiveClassIds(access).includes(classId)) return false;
  if (access.privileged) return true;
  // Class leaders get their led class from effectiveClassIds. Other scoped
  // accounts still need the attendance read permission.
  return (
    isClassLeaderAccess(access) ||
    access.permissions?.includes('attendance.read') === true ||
    access.permissions?.includes('servants.read') === true
  );
}

/**
 * True when the account may create/edit/delete servant attendance in this
 * class. Only church-wide managers and the class leader of that class pass;
 * a regular servant assigned to the class cannot record servant attendance.
 */
export function canWriteServantAttendance(
  access: AccessContext,
  classId: string | null | undefined,
): boolean {
  if (isChurchWideAttendanceManager(access)) return true;
  if (!classId) return false;
  if (access.privileged) return effectiveClassIds(access).includes(classId);
  return isClassLeaderAccess(access) && effectiveClassIds(access).includes(classId);
}

/**
 * The audit trail includes who recorded and who edited every attendance row.
 * Only church-wide managers and explicit `audit.read` holders may inspect it;
 * class leaders do not receive the church audit log.
 */
export function canReadAttendanceAudit(
  access: Pick<AccessContext, 'privileged' | 'permissions' | 'servantRole' | 'ledClassIds'>,
): boolean {
  if (isClassLeaderAccess(access)) return false;
  return isChurchWideAttendanceManager(access) || access.permissions?.includes('audit.read') === true;
}

/** The servant role that represents a priest account in the church roster. */
export const PRIEST_SERVANT_ROLE = 'أب كاهن';

/**
 * A priest is privileged for church-wide reading, but the class inbox must not
 * treat every priest as responsible for every class. Priest-specific scoping
 * therefore checks the explicit class_priests assignment.
 */
export function isPriestAccess(
  access: Pick<AccessContext, 'role' | 'servantRole'>,
): boolean {
  return access.role === 'priest' || access.servantRole === PRIEST_SERVANT_ROLE;
}

/**
 * Administrators and مسؤول users keep the church-wide inbox overview. Priests
 * are deliberately excluded because they only see issues assigned to them.
 */
export function isClassProblemAdmin(
  access: Pick<AccessContext, 'privileged' | 'role' | 'servantRole'>,
): boolean {
  return access.privileged && !isPriestAccess(access);
}

/** Only a servant assigned to the class may open an issue; priests never send. */
export function canSendClassProblem(
  access: AccessContext,
  classId: string | null | undefined,
): boolean {
  if (isPriestAccess(access)) return false;
  return canWriteClass(access, classId);
}

/**
 * Read one issue.
 * - Admin: every issue in a class they can read.
 * - Priest: only issues snapshotted to them as a responsible priest.
 * - Servant: only issues they reported, never another servant's issue.
 */
export function canReadClassProblem(
  access: AccessContext,
  input: { classId: string; reporterId: string; assignedToMe: boolean },
): boolean {
  if (isClassProblemAdmin(access)) {
    return canReadClass(access, input.classId);
  }
  if (isPriestAccess(access)) {
    return input.assignedToMe && canReadClass(access, input.classId);
  }
  return input.reporterId === access.userId && canReadClass(access, input.classId);
}

/**
 * Status, priority and replies belong to the responsible priest(s) and church
 * administrators. The reporting servant follows the issue but cannot resolve it
 * on the priest's behalf.
 */
export function canUpdateClassProblem(
  access: AccessContext,
  input: { classId: string; reporterId: string; assignedToMe: boolean },
): boolean {
  if (isClassProblemAdmin(access)) {
    return canReadClass(access, input.classId);
  }
  if (isPriestAccess(access)) {
    return input.assignedToMe && canReadClass(access, input.classId);
  }
  return false;
}

/** Only church administrators assign responsible priests, never the priests. */
export function canManageClassPriests(
  access: Pick<AccessContext, 'privileged' | 'role' | 'servantRole' | 'permissions' | 'ledClassIds'>,
): boolean {
  return canManageClassStructure(access) && !isPriestAccess(access);
}

/**
 * True when the class itself is inside the account's service scope. In a
 * multi-service church `classIds` already holds exactly the classes an account
 * may use (membership services for regular accounts, administered services for
 * scoped administrators). Legacy and single-service churches stay unrestricted.
 */
export function isClassInServiceScope(
  access: Pick<AccessContext, 'serviceScoped' | 'allServices' | 'classIds'>,
  classId: string | null | undefined,
): boolean {
  if (!isServiceScopedAccess(access)) return true;
  return !!classId && uniqueIds(access.classIds).includes(classId);
}

/** Structure editing (rename, description, leader) scoped to the class service. */
export function canManageClassStructureForClass(
  access: AccessContext,
  classId: string | null | undefined,
): boolean {
  return canManageClassStructure(access) && isClassInServiceScope(access, classId);
}

/** Responsible-priest assignment scoped to the class service. */
export function canManageClassPriestsForClass(
  access: AccessContext,
  classId: string | null | undefined,
): boolean {
  return canManageClassPriests(access) && isClassInServiceScope(access, classId);
}

export function canViewPrivateNotes(access: AccessContext, authorId: string | null): boolean {
  return access.privileged || (!!authorId && access.userId === authorId);
}

/** Privileged roles are the only roles allowed to manage servants and rules. */
export function isPrivilegedRole(role: string | null | undefined, servantRole: string | null | undefined): boolean {
  return (
    ['admin', 'priest'].includes(role || '') ||
    ['مسؤول', 'أب كاهن'].includes(servantRole || '')
  );
}

/**
 * Who may review membership / class requests.
 *
 * The account-level role (`users.role = 'admin'`) is global to the account, so
 * on its own it must never be enough inside a multi-service church: an account
 * that administers service A and is only a servant in service B would
 * otherwise approve requests in B. In a service-scoped church the *selected*
 * service must also be one the account administers (`access.privileged` is
 * already resolved per selected service by `resolveServicePrivilege`).
 * Priests are church-wide; legacy / single-service churches are unchanged.
 */
export function canReviewMembershipRequests(
  access: Pick<AccessContext, 'role' | 'servantRole' | 'privileged' | 'serviceScoped' | 'allServices'>,
): boolean {
  if (!isPrivilegedRole(access.role, access.servantRole)) return false;
  if (!isServiceScopedAccess(access)) return true;
  return access.privileged === true;
}

/**
 * Decision on one pending service membership.
 * - nobody decides their own membership (no self-approval);
 * - a service administrator decides only memberships of services they
 *   administer, and never an `admin` membership (only a priest grants that);
 * - priests decide any service of the church.
 */
export function canDecideServiceMembership(
  access: Pick<
    AccessContext,
    'userId' | 'serviceScoped' | 'allServices' | 'adminServiceIds'
  >,
  candidate: { userId: string; serviceId: string; role: string },
): boolean {
  if (candidate.userId === access.userId) return false;
  if (!access.serviceScoped || access.allServices) return true;
  if (candidate.role === 'admin') return false;
  return (access.adminServiceIds ?? []).includes(candidate.serviceId);
}

/**
 * Creating, promoting, editing or removing a privileged servant (admin/priest)
 * must not be possible for a user who merely holds `servants.write`, otherwise
 * a supervisor could grant themselves full control.
 */
export function canManagePrivilegedServants(
  access: Pick<AccessContext, 'privileged' | 'permissions'>,
): boolean {
  return access.privileged || access.permissions?.includes('roles.manage') === true;
}

export function canManageClassStructure(
  access: {
    privileged: boolean;
    permissions?: string[];
    servantRole?: string | null;
    ledClassIds?: string[];
  },
): boolean {
  // Class leaders never manage class structure or global settings, even if a
  // legacy RBAC row happens to grant classes.write.
  if (isClassLeaderAccess(access)) return false;
  return access.privileged || access.permissions?.includes('classes.write') === true;
}

/**
 * Annual promotion is restricted to privileged roles (administrators and
 * priests) and responsible users explicitly granted class-structure control.
 */
export function canManagePromotions(
  access: {
    privileged: boolean;
    permissions?: string[];
    servantRole?: string | null;
    ledClassIds?: string[];
  },
): boolean {
  if (isClassLeaderAccess(access)) return false;
  return access.privileged || access.permissions?.includes('classes.write') === true;
}

/**
 * True when the account may see a servant's phone number and email address.
 *
 * Contact details are private to church administration (admin/priest) and to
 * accounts that currently hold servant-management permission. A class leader
 * without one of those does not receive contact details through the directory,
 * even if a legacy RBAC row grants extra permissions. Privilege is checked
 * first so an administrator or priest who also leads a class keeps access.
 */
export function canViewServantContact(
  access: Pick<AccessContext, 'privileged' | 'permissions' | 'servantRole' | 'ledClassIds'>,
): boolean {
  if (access.privileged) return true;
  if (isClassLeaderAccess(access)) return false;
  return access.permissions?.includes('servants.write') === true;
}

/**
 * True when the user may manage (create, edit, delete) servants in a class.
 *
 * Class leaders are limited to the classes they lead. Users with the
 * `servants.write` permission keep the existing church-wide ability.
 */
export function canManageServantsInClass(
  access: Pick<
    AccessContext,
    | 'privileged'
    | 'servantRole'
    | 'ledClassIds'
    | 'permissions'
    | 'classIds'
    | 'serviceScoped'
    | 'allServices'
  >,
  classId: string | null | undefined,
): boolean {
  if (access.privileged) {
    // A service-scoped administrator manages servants in the classes of the
    // services they administer, never in another service.
    if (isServiceScopedAccess(access)) {
      return !!classId && uniqueIds(access.classIds).includes(classId);
    }
    return true;
  }
  if (isClassLeaderAccess(access)) {
    return !!classId && uniqueIds(access.ledClassIds).includes(classId);
  }
  return access.permissions?.includes('servants.write') === true;
}

/**
 * True when the user may modify this servant record. A class leader may only
 * touch regular `خادم` records that belong to one of the classes they lead.
 */
export function canManageServantRecord(
  access: Pick<
    AccessContext,
    | 'privileged'
    | 'servantRole'
    | 'ledClassIds'
    | 'permissions'
    | 'servantId'
    | 'classIds'
    | 'serviceScoped'
    | 'allServices'
  >,
  record: { id: string; role: string | null; classIds: string[] },
): boolean {
  if (access.privileged) {
    if (isServiceScopedAccess(access)) {
      const allowed = new Set(uniqueIds(access.classIds));
      return record.classIds.some((id) => allowed.has(id));
    }
    return true;
  }
  if (isClassLeaderAccess(access)) {
    if (record.role !== 'خادم') return false;
    const led = uniqueIds(access.ledClassIds);
    return led.length > 0 && record.classIds.some((id) => led.includes(id));
  }
  return access.permissions?.includes('servants.write') === true;
}

/**
 * Class leaders may only create regular servants. Privileged users and
 * explicit servant managers keep the existing role-assignment ability.
 */
export function canAssignServantRole(
  access: Pick<AccessContext, 'privileged' | 'servantRole' | 'ledClassIds' | 'permissions'>,
  role: string | null | undefined,
): boolean {
  if (access.privileged) return true;
  if (isClassLeaderAccess(access)) return (role || 'خادم') === 'خادم';
  return access.permissions?.includes('servants.write') === true;
}
