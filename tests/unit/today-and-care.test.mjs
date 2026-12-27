import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const { upcomingBirthdayKeys } = await import('../../app/lib/birthdays.ts');
const { buildWhatsAppUrl } = await import('../../app/lib/christmas-activities.ts');

test('birthday window crosses the year end and remembers 29 February', () => {
  assert.deepEqual(upcomingBirthdayKeys('2026-12-30', 4), ['12-30', '12-31', '01-01', '01-02']);
  assert.ok(upcomingBirthdayKeys('2026-02-27', 3).includes('02-29'));
});

test('WhatsApp works for Egyptian and international parent numbers', () => {
  assert.match(buildWhatsAppUrl('01012345678', 'x'), /wa\.me\/201012345678\?/);
  assert.match(buildWhatsAppUrl('+61 412 345 678', 'x'), /wa\.me\/61412345678\?/);
  assert.equal(buildWhatsAppUrl('0412345678', 'x'), null);
});

test('every attendance write path opens follow-ups for consecutive absences', () => {
  for (const file of ['app/api/attendance/bulk/route.ts', 'app/api/attendance/sync/route.ts', 'app/api/attendance/[id]/route.ts']) {
    assert.match(read(file), /await openFollowUpsForConsecutiveAbsences\(/, file);
  }
});
