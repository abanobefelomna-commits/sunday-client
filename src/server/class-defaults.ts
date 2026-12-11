export const DEFAULT_CLASSES = [
  { grade: 'nursery', name: 'Nursery', sortOrder: 1 },
  { grade: 'first', name: 'Class 1', sortOrder: 2 },
  { grade: 'second', name: 'Class 2', sortOrder: 3 },
  { grade: 'third', name: 'Class 3', sortOrder: 4 },
  { grade: 'fourth', name: 'Class 4', sortOrder: 5 },
  { grade: 'fifth', name: 'Class 5', sortOrder: 6 },
  { grade: 'sixth', name: 'Class 6', sortOrder: 7 },
  { grade: 'general', name: 'General Group', sortOrder: 8 },
] as const;

/** Default grades in promotion order; `general` is the last stop. */
export const DEFAULT_GRADE_ORDER = DEFAULT_CLASSES.map((item) => item.grade);

/**
 * The grade a child normally moves to at the end of the year.
 *
 * Used only to pre-select a sensible destination on the promotion screen;
 * operators remain free to choose any class. `general` and unknown grades
 * have no automatic next step.
 */
export function nextDefaultGrade(grade: string | null | undefined): string | null {
  if (typeof grade !== 'string') return null;
  const normalized = grade.trim().toLowerCase();
  const index = DEFAULT_GRADE_ORDER.indexOf(normalized as (typeof DEFAULT_GRADE_ORDER)[number]);
  if (index < 0 || index === DEFAULT_GRADE_ORDER.length - 1) return null;
  return DEFAULT_GRADE_ORDER[index + 1];
}
