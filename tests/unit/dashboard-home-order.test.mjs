import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const dashboard = readFileSync(new URL('../../app/dashboard/page.tsx', import.meta.url), 'utf8');

test('Home keeps dashboard summaries before the shared Classes and News section', () => {
  const sectionMarkers = [
    '/* 3. Summary & Statistics Cards',
    '/* 4. Attendance, Follow-ups, Care Summary & Classes Sections */',
    '/* 5. Classes and News */',
    '<NewsFeed user={user} variant="home"',
  ];
  const positions = sectionMarkers.map((marker) => dashboard.indexOf(marker));

  assert.ok(positions.every((position) => position >= 0));
  assert.deepEqual(positions, [...positions].sort((left, right) => left - right));
  assert.equal(dashboard.match(/<NewsFeed\b/g)?.length, 1);
  assert.match(dashboard, /dashboard-bottom-grid/);
  assert.match(dashboard, /isUnassignedServant/);
});
