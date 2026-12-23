import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

test('tenant identity verification fails closed on anything except a missing table', () => {
  const source = read('src/server/tenant/resolve.ts');
  const start = source.indexOf('async function verifyTenantIdentity');
  assert.ok(start >= 0, 'verifyTenantIdentity must exist');
  const end = source.indexOf('async function loadBySlug', start);
  const body = source.slice(start, end);

  // Only the PostgreSQL undefined_table case may be tolerated.
  assert.match(source, /import \{ isMissingRelationError \} from '\.\.\/access'/);
  assert.match(body, /if \(isMissingRelationError\(error\)\) return;/);
  // Every other failure is rethrown instead of being swallowed.
  assert.match(body, /throw error;/);
  // A mismatching identity is still rejected.
  assert.match(body, /identity\.churchId !== tenant\.churchId/);
  assert.match(body, /TENANT_IDENTITY_MISMATCH/);
  // The old catch-all that ignored every non-mismatch error must be gone.
  assert.doesNotMatch(body, /error\.message === 'TENANT_IDENTITY_MISMATCH'/);
});

test('verified tenants are cached only after the identity check passes', () => {
  const source = read('src/server/tenant/resolve.ts');
  for (const loader of ['loadBySlug', 'loadByHost']) {
    const start = source.indexOf(`async function ${loader}`);
    assert.ok(start >= 0, `${loader} must exist`);
    const body = source.slice(start, source.indexOf('\n}\n', start));
    const verifyIndex = body.indexOf('verifyTenantIdentity(tenant)');
    const cacheIndex = body.indexOf('cache.set(');
    assert.ok(verifyIndex >= 0, `${loader} must verify tenant identity`);
    assert.ok(cacheIndex > verifyIndex, `${loader} must cache only after verification`);
  }
});

test('cookie-authenticated provisioning calls must be same-origin', () => {
  const route = read('app/api/super-admin/provision/route.ts');
  const adminBranch = route.slice(route.indexOf('getSuperAdminAuth(req)'));

  assert.match(route, /import \{[^}]*requireSameOrigin[^}]*\} from '@\/src\/server\/security'/);
  assert.match(adminBranch, /requireSameOrigin\(req\)/);
  // The bearer-secret (cron) path stays free of the browser Origin check.
  const bearerIndex = route.indexOf('safeEqual(token, secret)');
  const originIndex = route.indexOf('requireSameOrigin(req)');
  assert.ok(bearerIndex >= 0 && originIndex > bearerIndex);
});

test('integration tests do not embed a deployment JWT secret', () => {
  const source = read('tests/integration/tenant-preservation.test.mjs');
  assert.doesNotMatch(source, /[0-9a-f]{64}/i, 'no 64-hex secret may be committed in tests');
});
