/**
 * Service-place rules shared by the servant APIs and the UI.
 *
 * A servant's service places are stored in the existing `servants_classes`
 * join table. The general service ("الفكرة العامة") is the church class whose
 * `grade` is `general`; primary classes are every other class that already
 * exists in the church database. This module never invents classes or grades.
 *
 * The functions here are pure so the membership rules can be unit-tested and
 * reused by the server routes without touching the database.
 */

export const GENERAL_SERVICE_GRADE = 'general';

/**
 * Grades seeded by the project; only these are offered as primary classes.
 * The preparatory and secondary services reuse the same membership and
 * attendance machinery, so their grades are primary classes too.
 */
export const PRIMARY_SERVICE_GRADES = [
  'nursery',
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'prep_first',
  'prep_second',
  'prep_third',
  'secondary_first',
  'secondary_second',
  'secondary_third',
] as const;

export type ServiceClass = {
  id: string;
  name: string;
  grade: string;
  isActive?: boolean;
};

export type ServiceRoleCode =
  | 'servant'
  | 'general_servant'
  | 'class_leader'
  | 'admin'
  | 'priest';

export function isGeneralServiceGrade(grade: unknown): boolean {
  return typeof grade === 'string' && grade.trim().toLowerCase() === GENERAL_SERVICE_GRADE;
}

export function isPrimaryServiceGrade(grade: unknown): boolean {
  if (typeof grade !== 'string') return false;
  return (PRIMARY_SERVICE_GRADES as readonly string[]).includes(grade.trim().toLowerCase());
}

export function partitionServiceClasses(classes: ServiceClass[]): {
  primary: ServiceClass[];
  general: ServiceClass | null;
} {
  const primary: ServiceClass[] = [];
  let general: ServiceClass | null = null;
  for (const item of classes) {
    if (isGeneralServiceGrade(item.grade)) {
      general = general ?? item;
    } else if (isPrimaryServiceGrade(item.grade)) {
      primary.push(item);
    }
  }
  primary.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  return { primary, general };
}

/** Human label for a service place: the general class is never a normal class. */
export function servicePlaceLabel(item: { name: string; grade: string }): string {
  return isGeneralServiceGrade(item.grade) ? 'الفكرة العامة' : item.name;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type ParsedServiceSelection = {
  /** `null` when the caller did not ask to change class memberships. */
  classIds: string[] | null;
  /** `null` when the caller did not ask to change the general membership. */
  generalService: boolean | null;
  /** Rejected entries that were not valid UUIDs. */
  invalid: string[];
};

/**
 * Normalise an API payload. Deduplicates without dropping any valid selection
 * and reports malformed ids instead of silently discarding them.
 */
export function parseServiceSelection(input: {
  classIds?: unknown;
  generalService?: unknown;
}): ParsedServiceSelection {
  let classIds: string[] | null = null;
  const invalid: string[] = [];

  if (Array.isArray(input.classIds)) {
    const seen = new Set<string>();
    classIds = [];
    for (const value of input.classIds) {
      if (typeof value !== 'string' || !UUID_RE.test(value)) {
        invalid.push(String(value));
        continue;
      }
      const id = value.toLowerCase();
      if (seen.has(id)) continue;
      seen.add(id);
      classIds.push(id);
    }
  }

  let generalService: boolean | null = null;
  if (typeof input.generalService === 'boolean') {
    generalService = input.generalService;
  }

  return { classIds, generalService, invalid };
}

export type ServiceSelectionError =
  | 'invalid_class_ids'
  | 'empty_selection'
  | 'unknown_class'
  | 'inactive_class'
  | 'general_not_allowed'
  | 'leader_requires_single_class'
  | 'leader_scope';

export type ServiceSelectionResult =
  | { ok: true; classIds: string[]; generalService: boolean; generalClassId: string | null }
  | { ok: false; error: ServiceSelectionError };

/**
 * Validate the requested service places against the church's real classes and
 * the actor's role.
 *
 * `allowedClassIds` narrows what a non-broad actor (a class leader) may add.
 */
export function resolveServiceSelection(input: {
  classes: ServiceClass[];
  requestedClassIds: string[] | null;
  generalService: boolean | null;
  roleCode: ServiceRoleCode;
  allowedClassIds?: string[] | null;
}): ServiceSelectionResult {
  const { primary, general } = partitionServiceClasses(input.classes);
  const primaryById = new Map(primary.map((item) => [item.id.toLowerCase(), item]));
  const requested = input.requestedClassIds ?? [];

  for (const classId of requested) {
    const match = primaryById.get(classId);
    if (!match) return { ok: false, error: 'unknown_class' };
    if (match.isActive === false) return { ok: false, error: 'inactive_class' };
  }

  // A class leader leads exactly one primary class and never the general
  // service; the other roles keep their existing shape.
  if (input.roleCode === 'class_leader') {
    if (input.generalService === true) return { ok: false, error: 'general_not_allowed' };
    if (requested.length !== 1) return { ok: false, error: 'leader_requires_single_class' };
    if (input.allowedClassIds && !input.allowedClassIds.includes(requested[0])) {
      return { ok: false, error: 'leader_scope' };
    }
    return {
      ok: true,
      classIds: requested,
      generalService: false,
      generalClassId: null,
    };
  }

  if (input.roleCode === 'general_servant') {
    if (!general) return { ok: false, error: 'unknown_class' };
    if (input.allowedClassIds) {
      for (const classId of requested) {
        if (!input.allowedClassIds.includes(classId)) return { ok: false, error: 'leader_scope' };
      }
    }
    return {
      ok: true,
      classIds: requested,
      generalService: true,
      generalClassId: general.id,
    };
  }

  if (input.roleCode === 'admin' || input.roleCode === 'priest') {
    return { ok: true, classIds: [], generalService: false, generalClassId: null };
  }

  const wantsGeneral = input.generalService === true;
  if (wantsGeneral && !general) return { ok: false, error: 'unknown_class' };
  if (requested.length === 0 && !wantsGeneral) {
    return { ok: false, error: 'empty_selection' };
  }

  if (input.allowedClassIds) {
    for (const classId of requested) {
      if (!input.allowedClassIds.includes(classId)) return { ok: false, error: 'leader_scope' };
    }
  }

  return {
    ok: true,
    classIds: requested,
    generalService: wantsGeneral,
    generalClassId: general?.id ?? null,
  };
}

/** Targeted membership update so unrelated classes are never deleted. */
export function membershipDelta(
  existingClassIds: string[],
  nextClassIds: string[],
): { add: string[]; remove: string[] } {
  const existing = new Set(existingClassIds);
  const next = new Set(nextClassIds);
  return {
    add: [...next].filter((id) => !existing.has(id)),
    remove: [...existing].filter((id) => !next.has(id)),
  };
}

/**
 * Merge a partial selection (what a class leader may touch) with memberships
 * the actor is not allowed to change.
 */
export function mergeScopedMembership(input: {
  existingClassIds: string[];
  requestedClassIds: string[];
  editableClassIds: string[];
}): string[] {
  const editable = new Set(input.editableClassIds);
  const kept = input.existingClassIds.filter((id) => !editable.has(id));
  const selected = input.requestedClassIds.filter((id) => editable.has(id));
  return [...new Set([...kept, ...selected])];
}

/** Map a stored attendance class to a service type for filters and analytics. */
export function serviceTypeOf(grade: unknown): 'general' | 'class' {
  return isGeneralServiceGrade(grade) ? 'general' : 'class';
}
