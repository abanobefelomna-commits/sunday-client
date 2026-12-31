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

test('today API keeps legacy fields and adds tenant-scoped servant attendance', () => {
  const route = read('app/api/today/route.ts');
  assert.match(route, /readScopeClassIds\(access\)/);
  assert.match(route, /servantAttendanceClassScope\(access\)/);
  assert.match(route, /canReadServantAttendance\(access, null\)/);
  assert.match(route, /ensureServantAttendanceSchema\(churchId\)/);
  assert.match(route, /getTenantContext\(\)/);
  assert.match(route, /timeZone: tenant\?\.timezone \|\| 'Africa\/Cairo'/);
  assert.match(route, /تعذر تحميل شاشة النهارده/);
  assert.match(route, /servantAttendanceSummary/);
  assert.match(route, /todayAbsentServants/);

  const server = read('src/server/today.ts');
  assert.match(server, /COUNT\(DISTINCT a\."childId"\)/);
  assert.match(server, /GROUP BY "servantId"/);
  assert.match(server, /bool_or\("status" IN \('present', 'late'\)\)/);
  assert.match(server, /a\."churchId" = \$1/);
  assert.match(server, /c\."churchId" = \$1/);
  assert.match(server, /DISTINCT ON \(tr\."servantId"\)/);
  assert.match(server, /a\."date" = \$2::date/);
});

test('today page exposes separate children/servant sections and reduced-motion CSS', () => {
  const page = read('app/today/page.tsx');
  assert.match(page, /الأطفال الغائبون اليوم/);
  assert.match(page, /الخدام الغائبون اليوم/);
  assert.match(page, /today-children-present-count/);
  assert.match(page, /today-children-absent-count/);
  assert.match(page, /today-servants-present-count/);
  assert.match(page, /today-servants-absent-count/);
  assert.match(page, /today-all-clear/);
  assert.doesNotMatch(page, /new Date\(\)\.toISOString/);

  const css = read('app/today/today.module.css');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /@media \(min-width: 900px\)/);
  assert.match(css, /\.panelChildren/);
  assert.match(css, /\.panelServants/);
});

test('Turbopack CSS rule never turns CSS Modules into global CSS', () => {
  // Regression: `rules["*.css"]` with `as: "*.css"` also matched
  // today.module.css, so class names were not hashed and `styles.x` was empty
  // (the /today page rendered as plain HTML).
  const config = read('next.config.ts');
  assert.match(config, /condition:\s*\{\s*not:\s*\{\s*path:\s*\/\\\.module\\\.css\$\/\s*\}\s*\}/);

  const css = read('app/today/today.module.css');
  assert.match(css, /@keyframes auroraA/);
  assert.match(css, /\.heroTitle/);
});
