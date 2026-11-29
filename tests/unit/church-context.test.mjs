import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CHURCH_SLUG_PATTERN,
  churchSlugFromSearch,
  normalizeChurchSlug,
  readStoredChurchSlug,
  rememberChurchSlug,
  resolveChurchSlug,
  withChurchParam,
} from '../../app/lib/church-context.ts';

function withFakeSessionStorage(run) {
  const store = new Map();
  const previous = globalThis.window;
  globalThis.window = {
    sessionStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
      removeItem: (key) => store.delete(key),
    },
  };
  try {
    run(store);
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
}

test('church slug validation only accepts lowercase slugs of 2-63 characters', () => {
  assert.equal(normalizeChurchSlug('sunday-school'), 'sunday-school');
  assert.equal(normalizeChurchSlug('  Sunday-School  '), 'sunday-school');
  assert.equal(normalizeChurchSlug('ab'), 'ab');
  assert.equal(normalizeChurchSlug('a'), null);
  assert.equal(normalizeChurchSlug('has space'), null);
  assert.equal(normalizeChurchSlug('bad_slug'), null);
  assert.equal(normalizeChurchSlug('x'.repeat(64)), null);
  assert.equal(normalizeChurchSlug(null), null);
  assert.equal(normalizeChurchSlug(undefined), null);
  assert.equal(CHURCH_SLUG_PATTERN.test('x'.repeat(63)), true);
});

test('the church parameter is read and normalised from the query string', () => {
  assert.equal(churchSlugFromSearch('?church=sunday-school'), 'sunday-school');
  assert.equal(churchSlugFromSearch('?church=%41BC'), 'abc');
  assert.equal(churchSlugFromSearch('?church=BAD_SLUG'), null);
  assert.equal(churchSlugFromSearch('?next=/dashboard'), null);
  assert.equal(churchSlugFromSearch(''), null);
});

test('the URL parameter wins over a remembered church', () => {
  withFakeSessionStorage(() => {
    rememberChurchSlug('old-church');
    assert.equal(readStoredChurchSlug(), 'old-church');
    assert.equal(resolveChurchSlug('?church=new-church'), 'new-church');
    assert.equal(resolveChurchSlug(''), 'old-church');
  });
});

test('remembering a church stores it in sessionStorage and can clear it', () => {
  withFakeSessionStorage((store) => {
    rememberChurchSlug('church-one');
    assert.equal(store.get('ss_church_slug'), 'church-one');

    rememberChurchSlug('INVALID SLUG');
    assert.equal(store.has('ss_church_slug'), false);
  });
});

test('church storage is a no-op outside the browser and never throws', () => {
  assert.equal(readStoredChurchSlug(), null);
  assert.doesNotThrow(() => rememberChurchSlug('sunday-school'));
});

test('withChurchParam preserves other parameters and replaces the church', () => {
  assert.equal(withChurchParam('/login', 'sunday-school'), '/login?church=sunday-school');
  assert.equal(withChurchParam('/login', null), '/login');
  assert.equal(withChurchParam('/login?church=old', 'new-church'), '/login?church=new-church');
  assert.equal(
    withChurchParam('/reset-password?email=a%40b.c', 'sunday-school'),
    '/reset-password?email=a%40b.c&church=sunday-school',
  );
  assert.equal(
    withChurchParam('/login?next=%2Fdashboard&church=old', 'sunday-school'),
    '/login?next=%2Fdashboard&church=sunday-school',
  );
  assert.equal(withChurchParam('/login?church=old#frag', 'sunday-school'), '/login?church=sunday-school#frag');
});
