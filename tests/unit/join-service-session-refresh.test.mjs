import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(path, 'utf8');
const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

test('authFetch renews an expired access token and repeats the request once', async () => {
  const { authFetch } = await import('../../app/lib/api.ts');
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (url === '/api/auth/refresh') return json(200, { user: { id: 'u1' } });
    return calls.filter((call) => call === url).length === 1
      ? json(401, { message: 'expired' })
      : json(200, { ok: true });
  };
  try {
    const response = await authFetch('/api/service-memberships/join', { method: 'POST', body: '{}' });
    assert.equal(response.status, 200);
    assert.deepEqual(calls, [
      '/api/service-memberships/join',
      '/api/auth/refresh',
      '/api/service-memberships/join',
    ]);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('signed-in screens never call protected APIs with a bare fetch', () => {
  for (const path of [
    'app/join-service/page.tsx',
    'app/servants/church-membership-tools.tsx',
    'app/today/page.tsx',
  ]) {
    assert.doesNotMatch(read(path), /(?<![A-Za-z.])fetch\(\s*["'`]\/api\//, path);
  }
});
