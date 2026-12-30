import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const dashboard = readFileSync(new URL('../../app/dashboard/page.tsx', import.meta.url), 'utf8');
const i18n = readFileSync(new URL('../../app/lib/app-i18n.ts', import.meta.url), 'utf8');
const { dashboardGreetingKey, formatDashboardDate } = await import(
  '../../app/lib/dashboard-header.ts'
);

test('dashboard greeting maps local hours to time-of-day keys', () => {
  assert.equal(dashboardGreetingKey(0), 'dashboard.greetingMorning');
  assert.equal(dashboardGreetingKey(11), 'dashboard.greetingMorning');
  assert.equal(dashboardGreetingKey(12), 'dashboard.greetingAfternoon');
  assert.equal(dashboardGreetingKey(17), 'dashboard.greetingAfternoon');
  assert.equal(dashboardGreetingKey(18), 'dashboard.greetingEvening');
  assert.equal(dashboardGreetingKey(23), 'dashboard.greetingEvening');
  // Normalize out-of-range hours safely even if a caller passes a wrapped value.
  assert.equal(dashboardGreetingKey(-1), 'dashboard.greetingEvening');
  assert.equal(dashboardGreetingKey(24), 'dashboard.greetingMorning');
});

test('dashboard date formats deterministically for the active locale', () => {
  const date = new Date(2026, 0, 15, 12);
  assert.equal(formatDashboardDate(date, 'en'), 'Thursday, January 15');
  assert.match(formatDashboardDate(date, 'ar'), /الخميس/);
  assert.match(formatDashboardDate(date, 'ar'), /يناير/);
});

test('dashboard header never computes local time during server/hydration render', () => {
  assert.doesNotMatch(dashboard, /new Date\(\)\.getHours\(\)/);
  assert.doesNotMatch(dashboard, /new Intl\.DateTimeFormat\([^)]*\)\.format\(new Date\(\)\)/);
  assert.match(dashboard, /useState<Date \| null>\(null\)/);
  assert.match(dashboard, /setClientNow\(new Date\(\)\)/);
  assert.match(dashboard, /dashboardGreetingKey\(clientNow\.getHours\(\)\)/);
  assert.match(dashboard, /formatDashboardDate\(clientNow, locale\)/);
  assert.match(dashboard, /t\("dashboard\.greetingWelcome"\)/);
  assert.match(i18n, /"dashboard\.greetingWelcome": "أهلاً"/);
  assert.match(i18n, /"dashboard\.greetingWelcome": "Welcome"/);
});
