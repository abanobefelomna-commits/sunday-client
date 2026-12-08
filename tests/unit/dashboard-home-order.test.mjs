import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const dashboard = readFileSync(new URL('../../app/dashboard/page.tsx', import.meta.url), 'utf8');

test('Home renders all existing dashboard sections before its single News feed', () => {
  const sectionMarkers = [
    '/* 3. Summary & Statistics Cards',
    '/* 4. Attendance, Follow-ups, Care Summary & Classes Sections */',
    '/* 5. Today\'s Synaxarium */',
    '<NewsFeed user={user} variant="home"',
  ];
  const positions = sectionMarkers.map((marker) => dashboard.indexOf(marker));

  assert.ok(positions.every((position) => position >= 0));
  assert.deepEqual(positions, [...positions].sort((left, right) => left - right));
  assert.equal(dashboard.match(/<NewsFeed\b/g)?.length, 1);
});
