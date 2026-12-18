import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

test('logout navigates without waiting for push or local cache cleanup', () => {
  const header = read('app/components/AppHeader.tsx');
  const start = header.indexOf('const handleLogout = () =>');
  const end = header.indexOf('\n  };', start);
  const handler = header.slice(start, end);

  assert.ok(start >= 0, 'the logout handler exists');
  assert.match(handler, /logoutStarted\.current/);
  assert.match(handler, /abortAllPendingRequests\(\)/);
  assert.match(handler, /schedulePostLogoutCleanup/);
  assert.match(handler, /clearStoredAuthAsync\(\)/);
  assert.match(handler, /\.then\(\(\{ disablePushNotifications \}\) => disablePushNotifications/);
  assert.doesNotMatch(handler, /await\s+(?:clearStoredAuthAsync|disablePushNotifications)/);
  assert.match(handler, /window\.location\.replace\("\/logout"\)/);
});

test('server logout clears auth cookies and schedules tenant scoped revocation after response', () => {
  for (const path of ['app/logout/route.ts', 'app/api/auth/logout/route.ts']) {
    const route = read(path);
    assert.match(route, /after\(async \(\) =>/);
    assert.match(route, /resolveTenantRequest\(/);
    assert.match(route, /runWithTenant\([^\n]+revokeRefreshToken/);
    assert.match(route, /appendLegacyCookieExpiry/);
    assert.match(route, /Path=\/api\/auth/);
    assert.match(route, /SESSION_COOKIE/);
    assert.match(route, /ACCESS_COOKIE/);
    assert.match(route, /REFRESH_COOKIE|refresh_token/);
    assert.doesNotMatch(route, /void\s+revokeRefreshToken/);
  }
});

test('push unregistration can finish after page navigation and clears local ownership first', () => {
  const api = read('app/lib/api.ts');
  const start = api.indexOf('export async function unregisterPushToken');
  const end = api.indexOf('\n}', start);
  assert.match(api.slice(start, end), /keepalive:\s*true/);

  const cleanupStart = api.indexOf('export function beginPushLogoutCleanup');
  const cleanupEnd = api.indexOf('\n}', cleanupStart);
  const cleanup = api.slice(cleanupStart, cleanupEnd);
  assert.match(cleanup, /takeStoredPushTokenForOwner\(userId\)/);
  assert.match(cleanup, /unregisterPushToken\(token\)/);
  assert.match(read('app/components/AppHeader.tsx'), /beginPushLogoutCleanup\(signingOutUserId\)/);

  const messaging = read('src/lib/firebase/messaging.ts');
  const disableStart = messaging.indexOf('async disablePushNotifications');
  const disableEnd = messaging.indexOf('\n    },', disableStart);
  const disable = messaging.slice(disableStart, disableEnd);
  assert.ok(disable.indexOf('clearStoredTokenState()') < disable.indexOf('await Promise.all'));
});
