import test from 'node:test';
import assert from 'node:assert/strict';
import {
  copticDateFor,
  formatCopticDate,
  localDateKey,
  localHour,
} from '../../app/lib/coptic-date.ts';
import {
  orthodoxEasterGregorian,
  seasonalThemeForDateKey,
  resolveSeasonalTheme,
  isSeasonalThemeId,
} from '../../app/lib/seasonal-theme.ts';
import {
  clampHour,
  DEFAULT_QUIET_HOURS,
  evaluateQuietHours,
  isHourInQuietRange,
} from '../../app/lib/quiet-hours.ts';

test('Coptic conversion returns the correct new-year date', () => {
  const coptic = copticDateFor(new Date('2025-09-11T12:00:00Z'), 'Africa/Cairo');
  assert.equal(coptic.year, 1742);
  assert.equal(coptic.month, 1);
  assert.equal(coptic.day, 1);
  assert.equal(coptic.monthNameAr, 'توت');
  assert.equal(coptic.monthNameEn, 'Thout');
  assert.equal(coptic.key, '1742-1-1');
});

test('Coptic date respects the church timezone, not the device timezone', () => {
  // 23:30 UTC on 10 Sep is already 11 Sep in Cairo (UTC+2/+3) and still
  // 10 Sep (5 Nasie 1741) in New York.
  const instant = new Date('2025-09-10T23:30:00Z');
  const cairo = copticDateFor(instant, 'Africa/Cairo');
  assert.equal(cairo.month, 1);
  assert.equal(cairo.day, 1);
  const newYork = copticDateFor(instant, 'America/New_York');
  assert.equal(newYork.year, 1741);
  assert.equal(newYork.month, 13);
  assert.equal(newYork.day, 5);
});

test('invalid timezones fall back safely instead of throwing', () => {
  const coptic = copticDateFor(new Date('2025-09-11T12:00:00Z'), 'Not/AZone');
  assert.equal(coptic.year, 1742);
});

test('localDateKey and localHour use the requested IANA zone', () => {
  const instant = new Date('2026-01-01T00:30:00Z');
  assert.equal(localDateKey(instant, 'Africa/Cairo'), '2026-01-01');
  assert.equal(localDateKey(instant, 'America/New_York'), '2025-12-31');
  assert.equal(localHour(instant, 'Africa/Cairo'), 2);
});

test('formatCopticDate renders Arabic and English labels', () => {
  const coptic = copticDateFor(new Date('2025-09-11T12:00:00Z'), 'Africa/Cairo');
  assert.equal(formatCopticDate(coptic, 'ar'), '1 توت 1742 للشهداء');
  assert.equal(formatCopticDate(coptic, 'en'), '1 Thout 1742 AM');
});

test('orthodox Easter matches known Gregorian dates', () => {
  assert.equal(orthodoxEasterGregorian(2026), '2026-04-12');
  assert.equal(orthodoxEasterGregorian(2025), '2025-04-20');
  assert.equal(orthodoxEasterGregorian(2024), '2024-05-05');
});

test('seasonal themes resolve fixed and movable feasts', () => {
  assert.equal(seasonalThemeForDateKey('2026-04-08'), 'holy_week');
  assert.equal(seasonalThemeForDateKey('2026-04-12'), 'resurrection');
  assert.equal(seasonalThemeForDateKey('2026-05-31'), 'pentecost');
  assert.equal(seasonalThemeForDateKey('2026-01-07'), 'nativity');
  assert.equal(seasonalThemeForDateKey('2026-01-18'), 'epiphany');
  assert.equal(seasonalThemeForDateKey('2026-03-01'), 'default');
});

test('resolveSeasonalTheme supports explicit previews and validates ids', () => {
  const preview = resolveSeasonalTheme(new Date('2026-03-01T12:00:00Z'), 'Africa/Cairo', 'nativity');
  assert.equal(preview.id, 'nativity');
  assert.equal(isSeasonalThemeId('pentecost'), true);
  assert.equal(isSeasonalThemeId('made-up'), false);
  assert.equal(isSeasonalThemeId(null), false);
});

test('quiet hours handle midnight wrap and boundaries', () => {
  assert.equal(isHourInQuietRange(23, 22, 7), true);
  assert.equal(isHourInQuietRange(0, 22, 7), true);
  assert.equal(isHourInQuietRange(6, 22, 7), true);
  assert.equal(isHourInQuietRange(7, 22, 7), false);
  assert.equal(isHourInQuietRange(12, 22, 7), false);
  assert.equal(isHourInQuietRange(13, 13, 13), false);
  assert.equal(isHourInQuietRange(9, 8, 17), true);
  assert.equal(isHourInQuietRange(17, 8, 17), false);
});

test('clampHour bounds values to 0–23', () => {
  assert.equal(clampHour(-5, 22), 0);
  assert.equal(clampHour(99, 22), 23);
  assert.equal(clampHour('not-a-number', 22), 22);
  assert.equal(clampHour(8.9, 22), 8);
});

test('evaluateQuietHours stays quiet only when enabled and inside the window', () => {
  const night = new Date('2026-01-01T22:30:00Z'); // 00:30 Cairo
  const noon = new Date('2026-01-01T10:00:00Z'); // 12:00 Cairo

  const disabled = evaluateQuietHours(night, 'Africa/Cairo', { ...DEFAULT_QUIET_HOURS, enabled: false });
  assert.equal(disabled.quiet, false);

  const enabledNight = evaluateQuietHours(night, 'Africa/Cairo', { enabled: true, startHour: 22, endHour: 7 });
  assert.equal(enabledNight.quiet, true);
  assert.equal(enabledNight.localHour, 0);

  const enabledNoon = evaluateQuietHours(noon, 'Africa/Cairo', { enabled: true, startHour: 22, endHour: 7 });
  assert.equal(enabledNoon.quiet, false);
});
