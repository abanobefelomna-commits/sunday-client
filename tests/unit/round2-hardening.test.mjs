import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

function request(headers = {}) {
  return new Request('https://example.test/api', { method: 'POST', headers });
}

test('request IP resolution prefers trusted proxy headers and ignores spoofed first hops', async () => {
  const { getRequestIpOrNull } = await import('../../src/server/security.ts');

  assert.equal(
    getRequestIpOrNull(request({ 'x-forwarded-for': '1.1.1.1, 2.2.2.2, 3.3.3.3' })),
    '3.3.3.3',
  );
  assert.equal(
    getRequestIpOrNull(request({
      'x-forwarded-for': '1.1.1.1, 2.2.2.2',
      'x-real-ip': '4.4.4.4',
    })),
    '4.4.4.4',
  );
  assert.equal(
    getRequestIpOrNull(request({
      'x-forwarded-for': '1.1.1.1',
      'x-real-ip': '4.4.4.4',
      'x-vercel-forwarded-for': '5.5.5.5, 6.6.6.6',
    })),
    '5.5.5.5',
  );
  assert.equal(getRequestIpOrNull(request({})), null);
});

test('safeDecodeURIComponent never throws on malformed cookies', async () => {
  const { safeDecodeURIComponent } = await import('../../src/server/security.ts');
  assert.equal(safeDecodeURIComponent('st-mary%20church'), 'st-mary church');
  assert.equal(safeDecodeURIComponent('%E0%A4%A'), '%E0%A4%A');
  assert.equal(safeDecodeURIComponent('100%'), '100%');
});

test('isSameOrigin rejects cross-site requests even without an Origin header', async () => {
  const { isSameOrigin } = await import('../../src/server/security.ts');
  assert.equal(
    isSameOrigin(request({ host: 'app.example', 'sec-fetch-site': 'cross-site' })),
    false,
  );
  assert.equal(
    isSameOrigin(request({ host: 'app.example', 'sec-fetch-site': 'same-origin' })),
    true,
  );
  assert.equal(
    isSameOrigin(request({ host: 'app.example', origin: 'https://evil.example' })),
    false,
  );
  assert.equal(
    isSameOrigin(request({ host: 'app.example', origin: 'https://app.example' })),
    true,
  );
});

function buildZip(names) {
  const localHeader = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]);
  const padding = Buffer.alloc(26, 0);
  const entries = names.map((name) => {
    const nameBytes = Buffer.from(name, 'utf8');
    const header = Buffer.alloc(46, 0);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(nameBytes.length, 28);
    return Buffer.concat([header, nameBytes]);
  });
  const central = Buffer.concat(entries);
  const eocd = Buffer.alloc(22, 0);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(names.length, 8);
  eocd.writeUInt16LE(names.length, 10);
  eocd.writeUInt32LE(central.length, 12);
  eocd.writeUInt32LE(localHeader.length + padding.length, 16);
  return Buffer.concat([localHeader, padding, central, eocd]);
}

test('ZIP office documents require an intact OOXML package', async () => {
  const { processUploadedDocument, listZipCentralDirectoryNames } = await import('../../src/server/upload.ts');

  const validDocx = buildZip(['[Content_Types].xml', 'word/document.xml']);
  assert.deepEqual(
    listZipCentralDirectoryNames(validDocx),
    ['[Content_Types].xml', 'word/document.xml'],
  );
  const docx = await processUploadedDocument(new File([validDocx], 'lesson.docx'));
  assert.equal(docx.mimeType, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');

  const validPptx = buildZip(['[Content_Types].xml', 'ppt/presentation.xml']);
  const pptx = await processUploadedDocument(new File([validPptx], 'slides.pptx'));
  assert.equal(pptx.mimeType, 'application/vnd.openxmlformats-officedocument.presentationml.presentation');

  const missingPart = buildZip(['[Content_Types].xml', 'word/other.xml']);
  await assert.rejects(() => processUploadedDocument(new File([missingPart], 'fake.docx')));

  const traversal = buildZip(['[Content_Types].xml', '../word/document.xml']);
  await assert.rejects(() => processUploadedDocument(new File([traversal], 'evil.docx')));

  const garbage = Buffer.concat([
    Buffer.from([0x50, 0x4b, 0x03, 0x04]),
    Buffer.alloc(64, 0x41),
  ]);
  await assert.rejects(() => processUploadedDocument(new File([garbage], 'blob.docx')));
  await assert.rejects(() => processUploadedDocument(new File([garbage], 'blob.txt')));

  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  await assert.rejects(() => processUploadedDocument(new File([svg], 'lesson.docx')));
});

test('TOTP follows RFC 6238 and tolerates one step of clock skew', async () => {
  const { decodeBase32, generateTotpCode, verifyTotpCode, totpStepForTime } = await import(
    '../../src/server/super-admin/totp.ts'
  );

  // RFC 6238 Appendix B test secret (ASCII "12345678901234567890").
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  const key = decodeBase32(secret);
  assert.ok(key && key.length === 20);
  assert.equal(generateTotpCode(key, 1, 8), '94287082');
  const code = generateTotpCode(key, 100, 6);

  const nowMs = (100 * 30 + 5) * 1000;
  assert.equal(totpStepForTime(nowMs), 100);
  assert.deepEqual(verifyTotpCode({ secret, code, nowMs }), { ok: true, step: 100 });
  // Previous and next steps are accepted within the window.
  assert.equal(verifyTotpCode({ secret, code: generateTotpCode(key, 99, 6), nowMs }).ok, true);
  assert.equal(verifyTotpCode({ secret, code: generateTotpCode(key, 101, 6), nowMs }).ok, true);
  // Too far outside the window is rejected.
  assert.equal(verifyTotpCode({ secret, code: generateTotpCode(key, 104, 6), nowMs }).ok, false);
  // Malformed codes and secrets fail closed.
  assert.equal(verifyTotpCode({ secret, code: 'abcdef', nowMs }).ok, false);
  assert.equal(verifyTotpCode({ secret, code: '', nowMs }).ok, false);
  assert.equal(verifyTotpCode({ secret: 'not-base32!!', code, nowMs }).ok, false);
});

test('pending church registration stores only hashed tokens and finalizes once', async () => {
  const source = read('src/server/platform/pending-registrations.ts');
  assert.match(source, /tokenHash = sha256Hex\(token\)/);
  assert.match(source, /"church_registration\.pending_created"|church_registration\.pending_created/);
  assert.match(source, /"verifiedAt" IS NULL AND "expiresAt" > now\(\)/);
  assert.match(source, /consumedAt.*now\(\)/);
  assert.match(source, /"consumedAt" IS NULL/);
  assert.match(source, /sendChurchRegistrationVerificationEmail/);
  assert.match(source, /REGISTRATION_RATE_LIMITED/);
  assert.doesNotMatch(source, /token\s*[,)]\s*\]/, 'raw token must never be persisted or returned');
  // Raw creation code is never stored in the pending table.
  const migration = read('db/platform/018_pending_church_registrations.sql');
  assert.match(migration, /"creationCodeId" uuid NOT NULL/);
  assert.doesNotMatch(migration, /"creationCode"\s/);

  const { getVerificationTtlMinutes } = await import('../../src/server/platform/pending-registrations.ts');
  const previous = process.env.CHURCH_VERIFICATION_TTL_MINUTES;
  try {
    delete process.env.CHURCH_VERIFICATION_TTL_MINUTES;
    assert.equal(getVerificationTtlMinutes(), 60);
    process.env.CHURCH_VERIFICATION_TTL_MINUTES = '1';
    assert.equal(getVerificationTtlMinutes(), 15);
    process.env.CHURCH_VERIFICATION_TTL_MINUTES = '9999';
    assert.equal(getVerificationTtlMinutes(), 240);
  } finally {
    if (previous === undefined) delete process.env.CHURCH_VERIFICATION_TTL_MINUTES;
    else process.env.CHURCH_VERIFICATION_TTL_MINUTES = previous;
  }
});

test('public response sanitizer handles pending registration and verification responses', async () => {
  const { sanitizePublicSuccess } = await import('../../src/server/public-response.ts');

  const pending = sanitizePublicSuccess('POST', 'church-registrations', {
    pending: true,
    emailSent: true,
    expiresAt: '2026-12-18T12:00:00.000Z',
    token: 'must-not-leak',
    adminPasswordHash: 'must-not-leak',
  });
  assert.deepEqual(pending, {
    pending: true,
    emailSent: true,
    expiresAt: '2026-12-18T12:00:00.000Z',
  });

  const verified = sanitizePublicSuccess('POST', 'church-registrations/verify', {
    jobId: '17d5aa93-434f-4c5e-911c-2724d1d04a97',
    provisioningToken: 'a'.repeat(48),
    secret: 'leak',
  });
  assert.deepEqual(verified, {
    jobId: '17d5aa93-434f-4c5e-911c-2724d1d04a97',
    provisioningToken: 'a'.repeat(48),
  });
  assert.equal(
    sanitizePublicSuccess('POST', 'church-registrations/verify', { jobId: 'bad', provisioningToken: 'short' }),
    null,
  );
});

test('registration verification is wired through captcha, durable limits, and email gate', async () => {
  const route = read('app/api/public/[...segments]/route.ts');
  const flow = read('app/register/church/register-church-flow.tsx');
  const verify = read('app/register/church/verify/verify-flow.tsx');

  assert.match(route, /verifyTurnstileToken\(\{ token: payload\.captchaToken, ip \}\)/);
  assert.match(route, /rateLimitDurable\("church-registrations:global"/);
  assert.match(route, /prepareChurchRegistration\(\{/);
  assert.match(route, /verifyChurchRegistration\(\{ token, ip \}\)/);
  assert.match(route, /church-registration-verify:\$\{ip\}/);
  assert.match(route, /path === "church-registrations\/verify"/);
  assert.match(flow, /NEXT_PUBLIC_TURNSTILE_SITE_KEY/);
  assert.match(flow, /captchaToken/);
  assert.match(verify, /\/api\/public\/church-registrations\/verify/);
  assert.match(verify, /sessionStorage\.setItem/);

  const turnstile = read('src/server/turnstile.ts');
  assert.match(turnstile, /TURNSTILE_SECRET_KEY/);
  assert.match(turnstile, /siteverify/);
  const church = read('src/server/platform/churches.ts');
  assert.match(church, /completeValidatedChurchRegistration/);
  assert.match(church, /validateChurchRegistration/);
});

test('setChurchVerification blocks verification before the tenant database exists', () => {
  const source = read('src/server/platform/churches.ts');
  assert.match(source, /if \(input\.verificationStatus === 'verified'\)/);
  assert.match(source, /tenant_connections/);
  assert.match(source, /CHURCH_NOT_PROVISIONED/);
  assert.match(source, /if \(!state\.provisionedAt \|\| !state\.hasConnection\)/);
});

test('forgot-password sends codes after the response and caps per account', () => {
  const route = read('app/api/auth/forgot-password/route.ts');
  assert.match(route, /after\(async \(\) => \{/);
  assert.match(route, /runWithTenant\(tenant, async \(\) => \{/);
  assert.match(route, /rateLimitDurable\(`forgot-account:\$\{identifier\}`, 3, 60 \* 60\)/);
  const afterIndex = route.indexOf('after(async () =>');
  const otpIndex = route.indexOf("createOtp(user.id, 'password_reset')");
  assert.ok(afterIndex > -1 && otpIndex > afterIndex);
});

test('super admin login enforces TOTP with replay protection and email alerts', () => {
  const login = read('app/api/super-admin/login/route.ts');
  const auth = read('src/server/super-admin/auth.ts');
  const status = read('app/api/super-admin/status/route.ts');
  const page = read('app/super-admin/access/page.tsx');
  const migration = read('db/platform/019_super_admin_totp.sql');

  assert.match(login, /getSuperAdminTotpSecret\(\)/);
  assert.match(login, /verifyTotpCode\(\{ secret: totpSecret, code: body\.totpCode \}\)/);
  assert.match(login, /consumeSuperAdminTotpStep\(totp\.step\)/);
  assert.match(login, /TOTP_NOT_CONFIGURED/);
  assert.match(login, /INVALID_TOTP/);
  assert.match(login, /sendSuperAdminLoginAlert\(\{ ip \}\)/);
  assert.match(auth, /UPDATE "super_admin_credentials"[\s\S]*"totpLastUsedStep" < \$1/);
  assert.match(status, /totpRequired/);
  assert.match(page, /totpRequired/);
  assert.match(page, /one-time-code/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS "totpLastUsedStep" bigint/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS "totpEnabledAt" timestamptz/);
});

test('security headers add COOP/CORP and allow Cloudflare Turnstile without relaxing CSP', () => {
  const config = read('next.config.ts');
  assert.match(config, /Cross-Origin-Opener-Policy/);
  assert.match(config, /Cross-Origin-Resource-Policy/);
  assert.match(config, /Permissions-Policy/);
  assert.match(config, /challenges\.cloudflare\.com/);
  assert.match(config, /frame-src 'self' https:\/\/challenges\.cloudflare\.com/);
});

test('documented ops baseline and CI exist and package is renamed', () => {
  assert.equal(existsSync(resolve(process.cwd(), 'docs/ops/BACKUP_RESTORE.md')), true);
  assert.equal(existsSync(resolve(process.cwd(), '.github/workflows/ci.yml')), true);
  assert.equal(existsSync(resolve(process.cwd(), '.github/dependabot.yml')), true);
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.name, 'sunday-client');
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /npm run test:unit/);
  assert.match(ci, /npx tsc --noEmit/);
  assert.match(ci, /npm run build/);
});

test('integration helpers refuse production targets unless explicitly enabled', async () => {
  const { databaseUrl, platformDatabaseUrl, isProductionDatabaseUrl } = await import(
    '../helpers/env.mjs'
  );

  assert.equal(isProductionDatabaseUrl('postgresql://u:p@ep-cool-1.us-east-2.aws.neon.tech/app'), false);
  assert.equal(isProductionDatabaseUrl('postgresql://u:p@ep-prod-1.us-east-2.aws.neon.tech/app'), true);
  assert.equal(isProductionDatabaseUrl('postgresql://u:p@host/production_db'), true);
  assert.equal(isProductionDatabaseUrl('not a url'), true);

  const saved = {
    RUN_INTEGRATION: process.env.RUN_INTEGRATION,
    DATABASE_URL: process.env.DATABASE_URL,
    DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED,
    PLATFORM_DATABASE_URL: process.env.PLATFORM_DATABASE_URL,
    VERCEL_ENV: process.env.VERCEL_ENV,
  };
  try {
    delete process.env.RUN_INTEGRATION;
    process.env.DATABASE_URL = 'postgresql://u:p@test-branch.neon.tech/app';
    process.env.PLATFORM_DATABASE_URL = 'postgresql://u:p@test-branch.neon.tech/platform';
    assert.equal(databaseUrl(), null);
    assert.equal(platformDatabaseUrl(), null);

    process.env.RUN_INTEGRATION = '1';
    assert.equal(databaseUrl(), 'postgresql://u:p@test-branch.neon.tech/app');

    process.env.DATABASE_URL = 'postgresql://u:p@ep-production-1.neon.tech/app';
    assert.throws(() => databaseUrl(), /production/i);
    process.env.DATABASE_URL = 'postgresql://u:p@test-branch.neon.tech/app';
    process.env.VERCEL_ENV = 'production';
    assert.throws(() => databaseUrl(), /production/i);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
