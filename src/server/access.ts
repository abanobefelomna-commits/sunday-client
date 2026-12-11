/**
 * Pure access-control helpers.
 *
 * Kept free of database and framework imports so authorization rules can be
 * unit-tested directly and reused by route handlers without side effects.
 */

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
};

/**
 * Parse the stored `access.readAllClasses` setting. jsonb normally arrives as
 * a boolean, but older hand-edited rows may contain a string.
 */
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
  },
): string[] | null {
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
  },
): boolean {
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
  if (access.privileged) return true;
  if (!classId) return false;
  if (hasBroadClassRead(access)) return true;
  return effectiveClassIds(access).includes(classId);
}

/** True when the user may change care/attendance data for this class. */
export function canWriteClass(access: AccessContext, classId: string | null | undefined): boolean {
  if (access.privileged) return true;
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
  access: Pick<AccessContext, 'privileged' | 'permissions' | 'servantRole' | 'ledClassIds'>,
): boolean {
  if (isClassLeaderAccess(access)) return false;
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
  access: Pick<AccessContext, 'privileged' | 'servantRole' | 'ledClassIds' | 'permissions'>,
  classId: string | null | undefined,
): boolean {
  if (access.privileged) return true;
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
    'privileged' | 'servantRole' | 'ledClassIds' | 'permissions' | 'servantId'
  >,
  record: { id: string; role: string | null; classIds: string[] },
): boolean {
  if (access.privileged) return true;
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
