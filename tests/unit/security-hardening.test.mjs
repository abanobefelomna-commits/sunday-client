import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { escapeLikePattern } from "../../src/server/sql.ts";

const read = (path) => readFileSync(resolve(process.cwd(), path), "utf8");

test("escapeLikePattern escapes LIKE wildcards and the escape character", () => {
  assert.equal(escapeLikePattern("plain text"), "plain text");
  assert.equal(escapeLikePattern("%"), "\\%");
  assert.equal(escapeLikePattern("_"), "\\_");
  assert.equal(escapeLikePattern("\\"), "\\\\");
  assert.equal(escapeLikePattern("100%_test\\value"), "100\\%\\_test\\\\value");
  assert.equal(escapeLikePattern("%_%_"), "\\%\\_\\%\\_");
});

test("all ILIKE search filters use ESCAPE and escape user input", () => {
  const escapedFiles = [
    "app/api/children/route.ts",
    "app/api/classes/route.ts",
    "app/api/friday-prep/route.ts",
    "app/api/news/route.ts",
    "app/api/servants/route.ts",
    "src/server/platform/churches.ts",
    "src/server/class-library.ts",
    "src/server/class-problems.ts",
    "src/server/followups.ts",
  ];

  for (const file of escapedFiles) {
    const source = read(file);
    assert.match(source, /escapeLikePattern/, `${file} must escape search input`);
    assert.match(source, /ESCAPE '\\\\'/, `${file} must declare ESCAPE`);
    assert.doesNotMatch(
      source,
      /ILIKE\s+'%'\s*\|\|\s*\$\d+\s*\|\|\s*'%'(?!\s*ESCAPE)/,
      `${file} has an ILIKE without ESCAPE`,
    );
  }
});

test("withTenant rejects cross-origin mutating requests before resolving the tenant or running the handler", async () => {
  const { enforceSameOriginForMutation } = await import("../../src/server/csrf.ts");
  const source = read("src/server/tenant/route.ts");
  const guardIndex = source.indexOf("enforceSameOriginForMutation(req)");
  const resolveIndex = source.indexOf("resolveTenantRequest(req)");
  const handlerIndex = source.indexOf("handler(req, ...rest)");

  assert.ok(guardIndex >= 0, "withTenant must call the shared CSRF guard");
  assert.ok(resolveIndex >= 0, "withTenant must resolve the tenant");
  assert.ok(handlerIndex >= 0, "withTenant must invoke the handler");
  assert.ok(guardIndex < resolveIndex, "CSRF guard must run before tenant resolution");
  assert.ok(resolveIndex < handlerIndex, "tenant resolution must run before the handler");

  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    const req = new Request("https://app.example.test/api/children", {
      method,
      headers: {
        origin: "https://evil.example",
        "x-forwarded-host": "app.example.test",
        "content-type": "application/json",
      },
    });
    const res = enforceSameOriginForMutation(req);
    assert.ok(res, `${method} must be rejected`);
    assert.equal(res.status, 403, `${method} must be rejected with 403`);
    const body = await res.json();
    assert.equal(body.code, "ORIGIN_MISMATCH");
  }
});

test("central CSRF guard exempts only cron, provisioning, and webhooks", async () => {
  const { enforceSameOriginForMutation, isCsrfExemptPath } = await import(
    "../../src/server/csrf.ts"
  );
  const source = read("src/server/tenant/route.ts");

  assert.match(source, /enforceSameOriginForMutation\(req\)/);
  assert.match(source, /withTenant/);

  const makeReq = (method, path) =>
    new Request(`https://app.example.test${path}`, {
      method,
      headers: {
        origin: "https://evil.example",
        "x-forwarded-host": "app.example.test",
        "content-type": "application/json",
      },
    });

  // Non-mutating requests never trigger the origin check.
  assert.equal(enforceSameOriginForMutation(makeReq("GET", "/api/children")), null);

  // Exempt routes: bearer-secret cron, provisioning, and webhooks.
  assert.equal(isCsrfExemptPath("/api/cron/weekly-reminder"), true);
  assert.equal(isCsrfExemptPath("/api/super-admin/provision"), true);
  assert.equal(isCsrfExemptPath("/api/payments/webhook/stripe"), true);
  assert.equal(isCsrfExemptPath("/api/children"), false);
  assert.equal(enforceSameOriginForMutation(makeReq("POST", "/api/cron/weekly-reminder")), null);
  assert.equal(enforceSameOriginForMutation(makeReq("POST", "/api/super-admin/provision")), null);
  assert.equal(enforceSameOriginForMutation(makeReq("POST", "/api/payments/webhook/stripe")), null);

  // Mutating non-exempt routes are rejected.
  const rejected = enforceSameOriginForMutation(makeReq("PATCH", "/api/children/1"));
  assert.ok(rejected);
  assert.equal(rejected.status, 403);
});

test("durable rate-limit migration is additive and recorded in the platform schema inventory", () => {
  const sql = read("db/platform/017_rate_limits.sql");
  const schema = read("scripts/lib/platform-schema.mjs");
  const limiter = read("src/server/rate-limit.ts");

  assert.match(sql, /CREATE TABLE IF NOT EXISTS "rate_limit_buckets"/);
  assert.match(sql, /"keyHash" varchar\(64\) PRIMARY KEY/);
  assert.match(sql, /CREATE INDEX IF NOT EXISTS "IDX_rate_limit_buckets_resetAt"/);
  assert.doesNotMatch(sql, /\b(DROP|TRUNCATE|DELETE)\b/i);
  assert.match(schema, /rate_limit_buckets/);
  assert.match(limiter, /ON CONFLICT \("keyHash"\) DO UPDATE/);
  assert.match(limiter, /return \{ \.\.\.rateLimit\(key, limit, windowSeconds\), backend: 'memory' \};/);
});

test("every API route uses rateLimitDurable instead of the per-instance limiter", () => {
  const dir = resolve(process.cwd(), "app/api");
  const files = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name === "route.ts")
    .map((entry) => resolve(entry.parentPath, entry.name));

  const withDurable = [];
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    assert.doesNotMatch(
      source,
      /\brateLimit\(/,
      `${file.replaceAll("\\", "/")} still calls the in-memory rateLimit`,
    );
    if (source.includes("rateLimitDurable(")) {
      withDurable.push(file.replaceAll("\\", "/"));
    }
  }
  assert.ok(withDurable.length >= 15, "expected rate-limited API routes");
});

test("rateLimitDurable falls back to the in-memory limiter and logs a warning on every fallback", async () => {
  const { rateLimitDurable, setRateLimitQueryForTests } = await import(
    "../../src/server/rate-limit.ts"
  );
  const { resetRateLimits } = await import("../../src/server/security.ts");

  const previousPlatformUrl = process.env.PLATFORM_DATABASE_URL;
  const previousShared = process.env.ALLOW_SHARED_PLATFORM_DATABASE;
  const originalWarn = console.warn;
  const warnings = [];

  try {
    setRateLimitQueryForTests(null);
    delete process.env.PLATFORM_DATABASE_URL;
    delete process.env.ALLOW_SHARED_PLATFORM_DATABASE;
    resetRateLimits();
    console.warn = (...args) => warnings.push(args.join(" "));

    const key = `durable-fallback-test:${process.hrtime.bigint()}`;
    const first = await rateLimitDurable(key, 2, 60);
    assert.equal(first.backend, "memory");
    assert.equal(first.allowed, true);
    assert.equal(first.remaining, 1);

    const second = await rateLimitDurable(key, 2, 60);
    assert.equal(second.backend, "memory");
    assert.equal(second.allowed, true);
    assert.equal(second.remaining, 0);

    const third = await rateLimitDurable(key, 2, 60);
    assert.equal(third.backend, "memory");
    assert.equal(third.allowed, false);

    assert.equal(warnings.length, 3, "every fallback to memory must emit a warning");
    for (const msg of warnings) {
      assert.match(msg, /\[rate-limit\] Durable limiter unavailable/);
      assert.doesNotMatch(msg, /durable-fallback-test/);
    }
  } finally {
    console.warn = originalWarn;
    resetRateLimits();
    if (previousPlatformUrl === undefined) delete process.env.PLATFORM_DATABASE_URL;
    else process.env.PLATFORM_DATABASE_URL = previousPlatformUrl;
    if (previousShared === undefined) delete process.env.ALLOW_SHARED_PLATFORM_DATABASE;
    else process.env.ALLOW_SHARED_PLATFORM_DATABASE = previousShared;
  }
});

test("rateLimitDurable uses the platform DB backend and SHA-256 key hashes when available", async () => {
  const { rateLimitDurable, setRateLimitQueryForTests } = await import(
    "../../src/server/rate-limit.ts"
  );
  const { sha256Hex } = await import("../../src/server/platform/crypto.ts");

  const store = new Map();
  const originalWarn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args.join(" "));

  try {
    setRateLimitQueryForTests(async (sqlText, params = []) => {
      if (sqlText.includes("DELETE FROM \"rate_limit_buckets\"")) return [];
      const keyHash = String(params[0]);
      const windowSecs = Number(params[1]);
      const now = Date.now();
      const existing = store.get(keyHash);
      if (!existing || existing.resetAt.getTime() <= now) {
        const entry = { count: 1, resetAt: new Date(now + windowSecs * 1000) };
        store.set(keyHash, entry);
        return [entry];
      }
      existing.count += 1;
      return [existing];
    });

    const rawKey = "login:198.51.100.10:user@example.com";
    const r1 = await rateLimitDurable(rawKey, 2, 60);
    const r2 = await rateLimitDurable(rawKey, 2, 60);
    const r3 = await rateLimitDurable(rawKey, 2, 60);

    assert.equal(r1.backend, "platform");
    assert.equal(r1.allowed, true);
    assert.equal(r1.remaining, 1);

    assert.equal(r2.backend, "platform");
    assert.equal(r2.allowed, true);
    assert.equal(r2.remaining, 0);

    assert.equal(r3.backend, "platform");
    assert.equal(r3.allowed, false);
    assert.ok(r3.retryAfterSeconds >= 1);

    assert.ok(store.has(sha256Hex(rawKey)));
    assert.equal(store.has(rawKey), false);
    assert.equal(warnings.length, 0);
  } finally {
    setRateLimitQueryForTests(null);
    console.warn = originalWarn;
  }
});
