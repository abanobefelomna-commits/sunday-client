import test from 'node:test';
import assert from 'node:assert/strict';

import {
  membershipDelta,
  mergeScopedMembership,
  parseServiceSelection,
  partitionServiceClasses,
  resolveServiceSelection,
  servicePlaceLabel,
  serviceTypeOf,
} from '../../src/server/service-places.ts';
import { progressRingColor } from '../../app/lib/progress.ts';

const CLASS_1 = '11111111-1111-4111-8111-111111111111';
const CLASS_2 = '22222222-2222-4222-8222-222222222222';
const CLASS_GENERAL = '99999999-9999-4999-8999-999999999999';

const CHURCH_CLASSES = [
  { id: CLASS_1, name: 'أولى ابتدائي', grade: 'first', isActive: true },
  { id: CLASS_2, name: 'تانية ابتدائي', grade: 'second', isActive: true },
  { id: CLASS_GENERAL, name: 'الفقرة العامة', grade: 'general', isActive: true },
];

test('partitionServiceClasses separates primary classes from general service', () => {
  const { primary, general } = partitionServiceClasses(CHURCH_CLASSES);
  assert.equal(primary.length, 2);
  assert.equal(general?.id, CLASS_GENERAL);
  assert.equal(servicePlaceLabel(general), 'الفكرة العامة');
  assert.equal(serviceTypeOf(general.grade), 'general');
  assert.equal(serviceTypeOf('first'), 'class');
});

test('resolveServiceSelection allows single class, multiple classes, general alone, and general + classes', () => {
  const single = resolveServiceSelection({
    classes: CHURCH_CLASSES,
    requestedClassIds: [CLASS_1],
    generalService: false,
    roleCode: 'servant',
  });
  assert.deepEqual(single, {
    ok: true,
    classIds: [CLASS_1],
    generalService: false,
    generalClassId: CLASS_GENERAL,
  });

  const multi = resolveServiceSelection({
    classes: CHURCH_CLASSES,
    requestedClassIds: [CLASS_1, CLASS_2],
    generalService: false,
    roleCode: 'servant',
  });
  assert.deepEqual(multi, {
    ok: true,
    classIds: [CLASS_1, CLASS_2],
    generalService: false,
    generalClassId: CLASS_GENERAL,
  });

  const generalOnly = resolveServiceSelection({
    classes: CHURCH_CLASSES,
    requestedClassIds: [],
    generalService: true,
    roleCode: 'servant',
  });
  assert.deepEqual(generalOnly, {
    ok: true,
    classIds: [],
    generalService: true,
    generalClassId: CLASS_GENERAL,
  });

  const combined = resolveServiceSelection({
    classes: CHURCH_CLASSES,
    requestedClassIds: [CLASS_1, CLASS_2],
    generalService: true,
    roleCode: 'servant',
  });
  assert.deepEqual(combined, {
    ok: true,
    classIds: [CLASS_1, CLASS_2],
    generalService: true,
    generalClassId: CLASS_GENERAL,
  });
});

test('resolveServiceSelection rejects empty selection and restricts class leaders', () => {
  const empty = resolveServiceSelection({
    classes: CHURCH_CLASSES,
    requestedClassIds: [],
    generalService: false,
    roleCode: 'servant',
  });
  assert.deepEqual(empty, { ok: false, error: 'empty_selection' });

  const leaderGeneral = resolveServiceSelection({
    classes: CHURCH_CLASSES,
    requestedClassIds: [CLASS_1],
    generalService: true,
    roleCode: 'class_leader',
  });
  assert.deepEqual(leaderGeneral, { ok: false, error: 'general_not_allowed' });

  const leaderMulti = resolveServiceSelection({
    classes: CHURCH_CLASSES,
    requestedClassIds: [CLASS_1, CLASS_2],
    generalService: false,
    roleCode: 'class_leader',
  });
  assert.deepEqual(leaderMulti, { ok: false, error: 'leader_requires_single_class' });
});

test('parseServiceSelection deduplicates UUIDs and flags invalid entries', () => {
  const parsed = parseServiceSelection({
    classIds: [CLASS_1.toUpperCase(), CLASS_1, 'not-a-uuid'],
    generalService: true,
  });
  assert.deepEqual(parsed.classIds, [CLASS_1]);
  assert.equal(parsed.generalService, true);
  assert.deepEqual(parsed.invalid, ['not-a-uuid']);
});

test('membershipDelta and mergeScopedMembership preserve unrelated memberships', () => {
  const delta = membershipDelta([CLASS_1, CLASS_GENERAL], [CLASS_1, CLASS_2, CLASS_GENERAL]);
  assert.deepEqual(delta, { add: [CLASS_2], remove: [] });

  const merged = mergeScopedMembership({
    existingClassIds: [CLASS_1, CLASS_2],
    requestedClassIds: [],
    editableClassIds: [CLASS_1],
  });
  assert.deepEqual(merged, [CLASS_2]);
});

test('progressRingColor maps percentage thresholds to green, yellow, and red', () => {
  assert.equal(progressRingColor(95), 'var(--ok)');
  assert.equal(progressRingColor(80), 'var(--ok)');
  assert.equal(progressRingColor(79.9), 'var(--warn)');
  assert.equal(progressRingColor(50), 'var(--warn)');
  assert.equal(progressRingColor(49.9), 'var(--danger)');
  assert.equal(progressRingColor(0), 'var(--danger)');
  assert.equal(progressRingColor(null), 'var(--mute)');
});
