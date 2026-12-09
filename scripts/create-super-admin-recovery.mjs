#!/usr/bin/env node
import { createHash, randomBytes } from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import { isSamePostgresDatabase } from './lib/postgres-url.mjs';

function fail(message) {
  console.error(message);
  process.exit(1);
}

const databaseUrl = process.env.PLATFORM_DATABASE_URL?.trim();
if (!databaseUrl) {
  fail('PLATFORM_DATABASE_URL is required; no database fallback is permitted.');
}
const environment = process.env.SUPER_ADMIN_RECOVERY_ENVIRONMENT?.trim();
if (!['test', 'production'].includes(environment)) {
  fail('SUPER_ADMIN_RECOVERY_ENVIRONMENT must explicitly be test or production.');
}
if (!process.argv.includes('--confirm-authorized-database-recovery')) {
  fail('Pass --confirm-authorized-database-recovery only after verifying authorization and target.');
}
if (
  environment === 'production' &&
  process.env.SUPER_ADMIN_RECOVERY_APPROVAL !== 'ISSUE_PRODUCTION_SUPER_ADMIN_RECOVERY_LINK'
) {
  fail('Production requires SUPER_ADMIN_RECOVERY_APPROVAL=ISSUE_PRODUCTION_SUPER_ADMIN_RECOVERY_LINK.');
}

let target;
try {
  target = new URL(databaseUrl);
  if (!['postgres:', 'postgresql:'].includes(target.protocol) || !target.pathname || target.pathname === '/') {
    throw new Error();
  }
} catch {
  fail('PLATFORM_DATABASE_URL must be a PostgreSQL connection URL.');
}

const databaseName = decodeURIComponent(target.pathname.replace(/^\/+/, ''));
if (process.env.SUPER_ADMIN_RECOVERY_TARGET_DATABASE !== databaseName) {
  fail('SUPER_ADMIN_RECOVERY_TARGET_DATABASE must exactly match the verified target database name.');
}

const tenantUrl =
  process.env.DATABASE_URL?.trim() || process.env.DATABASE_URL_UNPOOLED?.trim() || '';
if (tenantUrl && isSamePostgresDatabase(databaseUrl, tenantUrl)) {
  fail('The platform URL resolves to the tenant database. Refusing recovery.');
}

const appOrigin = process.env.APP_BASE_URL?.trim() || process.env.NEXT_PUBLIC_APP_URL?.trim();
if (!appOrigin) fail('APP_BASE_URL must identify the account owner’s trusted application origin.');

let appUrl;
try {
  appUrl = new URL(appOrigin);
  if (
    !['https:', 'http:'].includes(appUrl.protocol) ||
    (appUrl.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(appUrl.hostname)) ||
    appUrl.username ||
    appUrl.password
  ) {
    throw new Error();
  }
} catch {
  fail('APP_BASE_URL must be a trusted HTTPS origin (HTTP is allowed only for localhost).');
}

const configuredTtl = process.env.SUPER_ADMIN_RECOVERY_TTL_MINUTES;
const ttlMinutes = configuredTtl === undefined ? 20 : Number(configuredTtl);
if (!Number.isInteger(ttlMinutes) || ttlMinutes < 15 || ttlMinutes > 30) {
  fail('SUPER_ADMIN_RECOVERY_TTL_MINUTES must be an integer between 15 and 30.');
}

console.log(`Recovery target environment: ${environment}`);
console.log(`Recovery target database: ${databaseName}`);

const sql = neon(databaseUrl);
const rows = await sql.query(
  `SELECT "id" FROM "super_admin_credentials" WHERE "isSingleton" = true`,
);
if (rows.length !== 1 || typeof rows[0].id !== 'string') {
  fail('Expected exactly one existing Super Admin singleton; no credential was issued.');
}

const token = randomBytes(32).toString('base64url');
const tokenHash = createHash('sha256').update(token).digest('hex');
const credentialId = rows[0].id;
const recoveryUrl = new URL('/super-admin/setup', appUrl.origin);
recoveryUrl.hash = token;
await sql.transaction([
  sql.query(
    `INSERT INTO "super_admin_recovery_tokens"
       ("credentialId", "tokenHash", "createdAt", "expiresAt", "consumedAt")
     VALUES ($1, $2, now(), now() + make_interval(mins => $3), NULL)
     ON CONFLICT ("credentialId") DO UPDATE
     SET "tokenHash" = EXCLUDED."tokenHash",
         "createdAt" = EXCLUDED."createdAt",
         "expiresAt" = EXCLUDED."expiresAt",
         "consumedAt" = NULL`,
    [credentialId, tokenHash, ttlMinutes],
  ),
  sql.query(
    `INSERT INTO "platform_audit_logs"
       ("id", "actorId", "actorType", "action", "entityType", "entityId", "ipHash", "before", "after", "createdAt")
     VALUES (uuid_generate_v4(), NULL, 'system', 'super_admin.recovery_credential_issued',
       'super_admin', $1, NULL, NULL, $2::jsonb, now())`,
    [credentialId, JSON.stringify({ source: 'trusted_runtime', ttlMinutes })],
  ),
]);

console.log(`Issued a single-use Super Admin recovery credential for ${ttlMinutes} minutes.`);
console.log('Deliver this one-time recovery link only to the independently verified owner:');
console.log(recoveryUrl.toString());
console.log('Treat this terminal output as a secret; the token is not written to the database or application logs.');
