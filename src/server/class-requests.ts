/**
 * Class requests share one table because both flows are managed from the same
 * approval queue. A membership request is a plain servant asking to join a
 * class; a leadership request asks to lead it. The table has no dedicated type
 * column, so membership requests carry a private marker in `decisionNote`.
 *
 * The marker is internal only: it is never rendered to users, and a row without
 * it keeps the original class-leader semantics.
 */
export const CLASS_MEMBERSHIP_REQUEST_NOTE = 'request_type=class_membership';

export type ClassRequestKind = 'membership' | 'leadership';

export function classRequestKind(decisionNote: unknown): ClassRequestKind {
  return typeof decisionNote === 'string' && decisionNote.trim() === CLASS_MEMBERSHIP_REQUEST_NOTE
    ? 'membership'
    : 'leadership';
}
