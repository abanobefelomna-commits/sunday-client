import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setRateLimitQueryForTests } from '../../src/server/rate-limit.ts';
import { resetRateLimits } from '../../src/server/security.ts';
import { hashPassword, verifyDummyPassword, verifyPassword } from '../../src/server/auth.ts';
import {
  LOGIN_ACCOUNT_LIMIT,
  LOGIN_CHURCH_CODE_LIMIT,
  LOGIN_IP_ACCOUNT_LIMIT,
  LOGIN_IP_LIMIT,
  applyProgressiveLoginDelay,
  checkLoginIdentityLimits,
  checkLoginIpLimit,
  progressiveLoginDelayMs,
} from '../../src/server/login-hardening.ts';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

function withInMemoryDurableStore(fn) {
  const store = new Map();
  let nowOffsetMs = 0;

  setRateLimitQueryForTests(async (sqlText, params = []) => {
    if (sqlText.includes('DELETE FROM "rate_limit_buckets"')) return [];
    const keyHash = String(params[0]);
    const windowSeconds = Number(params[1]);
    const now = Date.now() + nowOffsetMs;
    const existing = store.get(keyHash);
    if (!existing || existing.resetAt.getTime() <= now) {
      const entry = { count: 1, resetAt: new Date(now + windowSeconds * 1000) };
      store.set(keyHash, entry);
      return [entry];
    }
    existing.count += 1;
    return [existing];
  });

  return Promise.resolve()
    .then(() =>
      fn({
        advanceMs(ms) {
          nowOffsetMs += ms;
        },
      }),
    )
    .finally(() => {
      setRateLimitQueryForTests(null);
      resetRateLimits();
    });
}

test('verifyDummyPassword uses Argon2id and matches real password verification failure behavior', async () => {
  const realHash = await hashPassword('StrongPass123!');
  assert.equal(realHash.startsWith('$argon2id$'), true);
  assert.equal(await verifyPassword(realHash, 'WrongPassword99!'), false);
  assert.equal(await verifyDummyPassword('WrongPassword99!'), false);
});

test('progressiveLoginDelayMs escalates cleanly and caps at 1500ms', async () => {
  assert.equal(progressiveLoginDelayMs(1), 0);
  assert.equal(progressiveLoginDelayMs(2), 0);
  assert.equal(progressiveLoginDelayMs(3), 250);
  assert.equal(progressiveLoginDelayMs(4), 500);
  assert.equal(progressiveLoginDelayMs(5), 1000);
  assert.equal(progressiveLoginDelayMs(6), 1500);
  assert.equal(progressiveLoginDelayMs(20), 1500);

  const slept = [];
  await applyProgressiveLoginDelay(4, async (ms) => {
    slept.push(ms);
  });
  assert.deepEqual(slept, [500]);
});

test('login rate limiting enforces per-IP, IP+account, per-account across IPs, and church-code limits temporarily', async () => {
  await withInMemoryDurableStore(async ({ advanceMs }) => {
    // 1. Per-account across distinct IPs
    for (let i = 1; i <= LOGIN_ACCOUNT_LIMIT; i += 1) {
      const outcome = await checkLoginIdentityLimits({
        ip: `198.51.100.${i}`,
        identifier: 'Member@Example.com',
        hasChurchCode: false,
      });
      assert.equal(outcome.allowed, true, `attempt ${i} across distinct IPs should be allowed`);
    }
    const acctBlocked = await checkLoginIdentityLimits({
      ip: '198.51.100.250',
      identifier: 'member@example.com',
      hasChurchCode: false,
    });
    assert.equal(acctBlocked.allowed, false);
    assert.equal(acctBlocked.response.status, 429);
    assert.ok(acctBlocked.retryAfterSeconds >= 1);

    // 2. Temporary throttle expires after window (never permanent lockout)
    advanceMs(16 * 60 * 1000);
    const afterCooldown = await checkLoginIdentityLimits({
      ip: '198.51.100.250',
      identifier: 'member@example.com',
      hasChurchCode: false,
    });
    assert.equal(afterCooldown.allowed, true);

    // 3. IP+account limit
    for (let i = 1; i <= LOGIN_IP_ACCOUNT_LIMIT; i += 1) {
      const res = await checkLoginIdentityLimits({
        ip: '203.0.113.5',
        identifier: 'single-target@example.com',
        hasChurchCode: false,
      });
      assert.equal(res.allowed, true);
    }
    const ipAcctBlocked = await checkLoginIdentityLimits({
      ip: '203.0.113.5',
      identifier: 'single-target@example.com',
      hasChurchCode: false,
    });
    assert.equal(ipAcctBlocked.allowed, false);
    assert.equal(ipAcctBlocked.response.status, 429);

    // 4. Church code limit
    for (let i = 1; i <= LOGIN_CHURCH_CODE_LIMIT; i += 1) {
      const res = await checkLoginIdentityLimits({
        ip: '203.0.113.77',
        identifier: `probe-${i}@example.com`,
        hasChurchCode: true,
      });
      assert.equal(res.allowed, true);
    }
    const codeBlocked = await checkLoginIdentityLimits({
      ip: '203.0.113.77',
      identifier: 'probe-11@example.com',
      hasChurchCode: true,
    });
    assert.equal(codeBlocked.allowed, false);
    assert.equal(codeBlocked.response.status, 429);

    // 5. Per-IP limit
    for (let i = 1; i <= LOGIN_IP_LIMIT; i += 1) {
      const res = await checkLoginIpLimit('203.0.113.99');
      assert.equal(res.allowed, true);
    }
    const ipBlocked = await checkLoginIpLimit('203.0.113.99');
    assert.equal(ipBlocked.allowed, false);
    assert.equal(ipBlocked.response.status, 429);
  });
});

test('login route applies rate limits before resolveJoinCode, equalizes missing-user timing, and gates AMBIGUOUS_CHURCH_MEMBERSHIP on password check', () => {
  const source = read('app/api/auth/login/route.ts');

  const ipLimitIdx = source.indexOf('checkLoginIpLimit(');
  const identityLimitIdx = source.indexOf('checkLoginIdentityLimits(');
  const resolveJoinIdx = source.indexOf('resolveJoinCode(');
  assert.ok(ipLimitIdx > -1 && identityLimitIdx > -1 && resolveJoinIdx > -1);
  assert.ok(ipLimitIdx < resolveJoinIdx, 'IP rate limit must run before resolveJoinCode');
  assert.ok(identityLimitIdx < resolveJoinIdx, 'Identity/code rate limits must run before resolveJoinCode');

  assert.match(source, /verifyDummyPassword\(password\)/);
  assert.match(source, /applyProgressiveLoginDelay\(/);

  // Ensure AMBIGUOUS_CHURCH_MEMBERSHIP is only returned after verifying password in candidate tenants
  const multiChurchIdx = source.indexOf('memberships.length > 1');
  const verifyInMultiIdx = source.indexOf('verifyPassword(candidateUser.password, password)', multiChurchIdx);
  const ambiguousIdx = source.indexOf('AMBIGUOUS_CHURCH_MEMBERSHIP', multiChurchIdx);
  assert.ok(multiChurchIdx > -1 && verifyInMultiIdx > multiChurchIdx);
  assert.ok(verifyInMultiIdx < ambiguousIdx, 'password verification must precede 409 AMBIGUOUS_CHURCH_MEMBERSHIP');
});
