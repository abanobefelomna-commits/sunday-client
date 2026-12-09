import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  buildCacheKey,
  cachePolicyFor,
  CACHE_KEY_VERSION,
  clearMemoryEntries,
  createCacheEntry,
  deleteMemoryEntries,
  isEntryFresh,
  matchesInvalidation,
  permissionFingerprint,
  readMemoryEntry,
  resolveCacheScope,
  stableStringify,
  writeMemoryEntry,
} from "../../app/lib/data-cache-core.ts";

const USER_A = { id: "user-a", role: "servant", permissions: ["children.read"] };
const USER_B = { id: "user-b", role: "servant", permissions: ["children.read"] };
const CHURCH_A = "church-a";
const CHURCH_B = "church-b";

const scopeFor = (user, tenantId) => resolveCacheScope(user, tenantId);

test("cache keys are identical for identical scope/params and differ across accounts and churches", () => {
  const key = (user, tenantId, params = { page: 1, search: "mary" }) =>
    buildCacheKey({
      type: "children",
      params,
      scope: scopeFor(user, tenantId),
    });

  const baseline = key(USER_A, CHURCH_A);
  assert.equal(key(USER_A, CHURCH_A), baseline);
  assert.equal(
    key(USER_A, CHURCH_A, { search: "mary", page: 1 }),
    baseline,
    "param order must not change the key",
  );

  assert.notEqual(key(USER_B, CHURCH_A), baseline, "users must never share entries");
  assert.notEqual(key(USER_A, CHURCH_B), baseline, "churches must never share entries");
  assert.notEqual(key(USER_A, null), baseline);
  assert.match(baseline, new RegExp(`^${CACHE_KEY_VERSION}:`));
});

test("permission and class-scope changes produce a different fingerprint", () => {
  const base = permissionFingerprint(USER_A);
  assert.equal(
    permissionFingerprint({ ...USER_A, permissions: ["children.read"] }),
    base,
  );
  assert.equal(
    permissionFingerprint({ ...USER_A, permissions: ["children.read", "children.read"] }),
    base,
    "duplicate permissions should be stable",
  );

  assert.notEqual(
    permissionFingerprint({ ...USER_A, permissions: ["children.read", "children.write"] }),
    base,
  );
  assert.notEqual(permissionFingerprint({ ...USER_A, classIds: ["class-1"] }), base);
  assert.notEqual(permissionFingerprint({ ...USER_A, ledClassIds: ["class-1"] }), base);
  assert.notEqual(permissionFingerprint({ ...USER_A, role: "admin" }), base);
  assert.notEqual(permissionFingerprint({ ...USER_A, servantId: "srv-1" }), base);
});

test("stableStringify ignores object key order and undefined values", () => {
  assert.equal(
    stableStringify({ b: 2, a: 1, skip: undefined }),
    stableStringify({ a: 1, b: 2 }),
  );
  assert.equal(stableStringify([{ b: 1, a: 2 }]), '[{"a":2,"b":1}]');
});

test("entry freshness follows the configured TTL and can be checked deterministically", () => {
  const now = 1_700_000_000_000;
  const entry = createCacheEntry({
    type: "classes",
    data: [{ id: "class-1" }],
    scope: scopeFor(USER_A, CHURCH_A),
    now,
  });
  assert.equal(entry.expiresAt, now + cachePolicyFor("classes").ttlMs);
  assert.equal(entry.tenantId, CHURCH_A);
  assert.equal(entry.userId, USER_A.id);
  assert.equal(isEntryFresh(entry, now + 1), true);
  assert.equal(isEntryFresh(entry, entry.expiresAt), false);
  assert.ok(entry.purgeAfter > entry.expiresAt, "expired entries remain for offline fallback");

  const shortLived = createCacheEntry({
    type: "news",
    data: [],
    scope: scopeFor(USER_A, CHURCH_A),
    now,
  });
  assert.ok(shortLived.expiresAt < entry.expiresAt);
  assert.equal(shortLived.purgeAfter, now + cachePolicyFor("news").retentionMs);
});

test("invalidation is scoped by tenant/user/type/tag and never wipes on an empty selector", () => {
  const entry = {
    type: "news.latest",
    tags: ["news", "dashboard"],
    tenantId: CHURCH_A,
    userId: USER_A.id,
  };

  assert.equal(matchesInvalidation(entry, {}), false);
  assert.equal(matchesInvalidation(entry, { types: [] }), false);
  assert.equal(matchesInvalidation(entry, { types: ["news"] }), false);
  assert.equal(matchesInvalidation(entry, { types: ["news*"] }), true);
  assert.equal(matchesInvalidation(entry, { types: ["classes"] }), false);
  assert.equal(matchesInvalidation(entry, { tags: ["dashboard"] }), true);
  assert.equal(matchesInvalidation(entry, { tags: ["attendance"] }), false);

  assert.equal(
    matchesInvalidation(entry, { tenantId: CHURCH_A, userId: USER_A.id, types: ["news*"] }),
    true,
  );
  assert.equal(
    matchesInvalidation(entry, { tenantId: CHURCH_B, types: ["news"] }),
    false,
    "another church's invalidation must not touch this entry",
  );
  assert.equal(
    matchesInvalidation(entry, { userId: USER_B.id, types: ["news"] }),
    false,
    "another account's invalidation must not touch this entry",
  );
  assert.equal(matchesInvalidation(entry, { all: true }), true);
});

test("memory entries are reused per scope and invalidated only inside that scope", () => {
  clearMemoryEntries();
  const params = { page: 1 };
  const make = (user, tenantId, value) =>
    createCacheEntry({
      type: "children",
      params,
      data: value,
      scope: scopeFor(user, tenantId),
    });

  writeMemoryEntry(make(USER_A, CHURCH_A, "a"));
  writeMemoryEntry(make(USER_B, CHURCH_B, "b"));

  const keyA = buildCacheKey({
    type: "children",
    params,
    scope: scopeFor(USER_A, CHURCH_A),
  });
  const keyB = buildCacheKey({
    type: "children",
    params,
    scope: scopeFor(USER_B, CHURCH_B),
  });

  assert.equal(readMemoryEntry(keyA).data, "a");
  assert.equal(readMemoryEntry(keyB).data, "b");

  assert.equal(
    deleteMemoryEntries({
      types: ["children"],
      tenantId: CHURCH_A,
      userId: USER_A.id,
    }),
    1,
  );
  assert.equal(readMemoryEntry(keyA), undefined);
  assert.equal(readMemoryEntry(keyB).data, "b");

  clearMemoryEntries();
  assert.equal(readMemoryEntry(keyB), undefined);
});

test("offline storage scopes every store by tenant and never uses localStorage", () => {
  const idbSrc = readFileSync(resolve(process.cwd(), "app/lib/offline-db.ts"), "utf8");
  assert.match(idbSrc, /query_cache/);
  assert.match(idbSrc, /tenantId_userId/);
  assert.match(idbSrc, /schemaVersion/);
  assert.match(idbSrc, /purgeAfter/);
  assert.doesNotMatch(idbSrc, /row\.expiresAt\s*<=\s*now/);
  assert.match(idbSrc, /tenantMatches/);
  assert.match(idbSrc, /queueTenantMatches/);
  assert.match(idbSrc, /clearUserOfflineData/);
  assert.doesNotMatch(idbSrc, /localStorage/);
});

test("logout and account switching purge cached queries and the tenant scope", () => {
  const apiSrc = readFileSync(resolve(process.cwd(), "app/lib/api.ts"), "utf8");
  assert.match(apiSrc, /clearStoredAuthAsync/);
  assert.match(apiSrc, /clearDataCache/);
  assert.match(apiSrc, /clearTenantScope/);
  assert.match(apiSrc, /clearUserOfflineData/);

  const tenantSrc = readFileSync(resolve(process.cwd(), "app/lib/tenant-scope.ts"), "utf8");
  assert.match(tenantSrc, /adoptTenantSlug/);
  assert.match(tenantSrc, /clearOfflineData/);
  assert.match(tenantSrc, /ss_cache_tenant/);
});

test("the service worker keeps push listeners while bypassing API/auth caches", () => {
  const swSrc = readFileSync(resolve(process.cwd(), "public/sw.js"), "utf8");
  assert.match(swSrc, /addEventListener\("push"/);
  assert.match(swSrc, /addEventListener\("notificationclick"/);
  assert.match(swSrc, /showNotification/);
  assert.match(swSrc, /url\.pathname\.startsWith\("\/api\/"\)/);
  // Authenticated documents and RSC payloads are never served from a page cache.
  assert.match(swSrc, /cache: "no-store"/);
  assert.match(swSrc, /request\.headers\.has\("RSC"\)/);
  assert.doesNotMatch(swSrc, /const PAGES_CACHE/);

  // Regression: offlineResponse must be cloned before cache.put() consumes its body.
  const cloneIdx = swSrc.indexOf("offlineResponse.clone().text()");
  const putIdx = swSrc.indexOf("cache.put(OFFLINE_URL, offlineResponse)");
  assert.ok(cloneIdx !== -1 && putIdx !== -1 && cloneIdx < putIdx, "offlineResponse must clone before cache.put");

  // Regression: /sw.js headers must follow /:path* so no-cache is not overwritten.
  const nextConfig = readFileSync(resolve(process.cwd(), "next.config.ts"), "utf8");
  const catchAllIdx = nextConfig.indexOf('source: "/:path*"');
  const swRuleIdx = nextConfig.indexOf('source: "/sw.js"');
  assert.ok(catchAllIdx !== -1 && swRuleIdx !== -1 && swRuleIdx > catchAllIdx, "/sw.js header rule must override /:path*");
});
