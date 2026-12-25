export const DEFAULT_CLASSES = [
  { grade: 'nursery', name: 'حضانة', sortOrder: 1 },
  { grade: 'first', name: 'أولى ابتدائي', sortOrder: 2 },
  { grade: 'second', name: 'ثانية ابتدائي', sortOrder: 3 },
  { grade: 'third', name: 'ثالثة ابتدائي', sortOrder: 4 },
  { grade: 'fourth', name: 'رابعة ابتدائي', sortOrder: 5 },
  { grade: 'fifth', name: 'خامسة ابتدائي', sortOrder: 6 },
  { grade: 'sixth', name: 'سادسة ابتدائي', sortOrder: 7 },
  { grade: 'general', name: 'الفقرة العامة', sortOrder: 8 },
] as const;

/**
 * Preparatory service defaults. The third preparatory class either moves on to
 * secondary school when that service exists or finishes the service with the
 * "finished service" label.
 */
export const PREPARATORY_CLASSES = [
  { grade: 'prep_first', name: 'أولى إعدادي', sortOrder: 1 },
  { grade: 'prep_second', name: 'ثانية إعدادي', sortOrder: 2 },
  { grade: 'prep_third', name: 'ثالثة إعدادي', sortOrder: 3 },
] as const;

/** Secondary service defaults; the third class is the end of that service. */
export const SECONDARY_CLASSES = [
  { grade: 'secondary_first', name: 'أولى ثانوي', sortOrder: 1 },
  { grade: 'secondary_second', name: 'ثانية ثانوي', sortOrder: 2 },
  { grade: 'secondary_third', name: 'ثالثة ثانوي', sortOrder: 3 },
] as const;

/**
 * The English names Sunday school classes were first seeded with. A class that
 * still carries one of these exact names was never renamed by an administrator,
 * so it is safe to switch it to the Arabic default.
 */
export const LEGACY_DEFAULT_CLASS_NAMES = [
  { grade: 'nursery', name: 'Nursery' },
  { grade: 'first', name: 'Class 1' },
  { grade: 'second', name: 'Class 2' },
  { grade: 'third', name: 'Class 3' },
  { grade: 'fourth', name: 'Class 4' },
  { grade: 'fifth', name: 'Class 5' },
  { grade: 'sixth', name: 'Class 6' },
  { grade: 'general', name: 'General Group' },
] as const;

export type DefaultClassSeed = {
  readonly grade: string;
  readonly name: string;
  readonly sortOrder: number;
};

export const SERVICE_DEFAULT_ACADEMIC_YEAR = 'غير محدد';

/**
 * Default classes per service key. Keys stay plain strings so this module can
 * be imported by client components without pulling the server service module.
 * Unknown services seed nothing.
 */
export const SERVICE_DEFAULT_CLASSES: Record<string, readonly DefaultClassSeed[]> = {
  sunday_school: DEFAULT_CLASSES,
  preparatory: PREPARATORY_CLASSES,
  secondary: SECONDARY_CLASSES,
};

/** Default grades in promotion order; `general` is the last stop. */
export const DEFAULT_GRADE_ORDER = DEFAULT_CLASSES.map((item) => item.grade);

/** Preparatory grades in promotion order; `prep_third` is the last stop. */
export const PREPARATORY_GRADE_ORDER = PREPARATORY_CLASSES.map((item) => item.grade);

/** Secondary grades in promotion order; `secondary_third` is the last stop. */
export const SECONDARY_GRADE_ORDER = SECONDARY_CLASSES.map((item) => item.grade);

/** True for the final preparatory class, which ends the preparatory stage. */
export function isPreparatoryFinalGrade(grade: string | null | undefined): boolean {
  return typeof grade === 'string' && grade.trim().toLowerCase() === 'prep_third';
}

/**
 * True for the last class of any service. "Finished service" is only valid
 * from these classes: preparatory 3 (when the child does not move to
 * secondary) and secondary 3.
 */
export function isFinalServiceGrade(grade: string | null | undefined): boolean {
  if (typeof grade !== 'string') return false;
  const normalized = grade.trim().toLowerCase();
  return normalized === 'prep_third' || normalized === 'secondary_third';
}

/** True for any preparatory grade. */
export function isPreparatoryGrade(grade: string | null | undefined): boolean {
  if (typeof grade !== 'string') return false;
  return (PREPARATORY_GRADE_ORDER as readonly string[]).includes(
    grade.trim().toLowerCase(),
  );
}

/**
 * The grade a child normally moves to at the end of the year.
 *
 * Used only to pre-select a sensible destination on the promotion screen;
 * operators remain free to choose any class. `general`, `prep_third`,
 * `secondary_third` and unknown grades have no automatic next step. The
 * preparatory final class is either transferred to secondary 1 when that
 * class exists or finished as "منتهي الخدمة".
 */
export function nextDefaultGrade(grade: string | null | undefined): string | null {
  if (typeof grade !== 'string') return null;
  const normalized = grade.trim().toLowerCase();

  const prepIndex = (PREPARATORY_GRADE_ORDER as readonly string[]).indexOf(normalized);
  if (prepIndex >= 0) {
    if (prepIndex >= PREPARATORY_GRADE_ORDER.length - 1) return null;
    return PREPARATORY_GRADE_ORDER[prepIndex + 1];
  }

  const secondaryIndex = (SECONDARY_GRADE_ORDER as readonly string[]).indexOf(normalized);
  if (secondaryIndex >= 0) {
    if (secondaryIndex >= SECONDARY_GRADE_ORDER.length - 1) return null;
    return SECONDARY_GRADE_ORDER[secondaryIndex + 1];
  }

  const index = DEFAULT_GRADE_ORDER.indexOf(normalized as (typeof DEFAULT_GRADE_ORDER)[number]);
  if (index < 0 || index === DEFAULT_GRADE_ORDER.length - 1) return null;
  return DEFAULT_GRADE_ORDER[index + 1];
}
