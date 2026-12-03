#!/usr/bin/env node
/**
 * Idempotent, non-destructive backfill of central `user_memberships` from all
 * active church tenant databases.
 *
 * Reads only `(id, email, phone, isActive)` from each active tenant's `users`
 * table and upserts into `user_memberships` on `PLATFORM_DATABASE_URL`.
 * Never modifies tenant user rows or prints credentials/PII.
 */
import { createDecipheriv, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { neon } from '@neondatabase/serverless';

function loadEnv(file = '.env') {
  let source;
  try {
    source = readFileSync(resolve(process.cwd(), file), 'utf8');
  } catch {
    return;
  }
  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    const [, key, rawValue] = match;
    if (process.env[key] !== undefined) continue;
    process.env[key] =
      (rawValue.startsWith('"') && rawValue.endsWith('"')) ||
      (rawValue.startsWith("'") && rawValue.endsWith("'"))
        ? rawValue.slice(1, -1)
        : rawValue;
  }
}
loadEnv();

function tenantEncryptionKey() {
  const configured = (process.env.TENANT_SECRET_KEY || '').trim();
  if (/^[0-9a-f]{64}$/i.test(configured)) return Buffer.from(configured, 'hex');
  const decoded = Buffer.from(configured, 'base64');
  if (decoded.length === 32) return decoded;
  if (configured.length >= 32) return createHash('sha256').update(configured).digest();
  throw new Error('TENANT_SECRET_KEY is missing or invalid.');
}

function decryptTenantUrl(encoded, key) {
  const parts = String(encoded || '').split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Unsupported tenant secret format');
  }
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(parts[1], 'base64'));
  decipher.setAuthTag(Buffer.from(parts[2], 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(parts[3], 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

const platformUrl = process.env.PLATFORM_DATABASE_URL?.trim();
if (!platformUrl) {
  console.error('PLATFORM_DATABASE_URL is required.');
  process.exit(1);
}

const key = tenantEncryptionKey();
const platformSql = neon(platformUrl);

const churches = await platformSql.query(
  `SELECT c."id", c."slug", tc."encryptedUrl"
   FROM "churches" c
   JOIN "tenant_connections" tc ON tc."churchId" = c."id"
   WHERE c."status" = 'active'
   ORDER BY c."createdAt" ASC`,
);

let totalSynced = 0;
for (const church of churches) {
  const tenantUrl = decryptTenantUrl(church.encryptedUrl, key);
  const tenantSql = neon(tenantUrl);
  const users = await tenantSql.query(
    `SELECT "id", "email", "phone", "isActive" FROM "users"`,
  );

  for (const user of users) {
    const email = String(user.email || '').trim().toLowerCase();
    if (!email) continue;
    const phone = user.phone ? String(user.phone).trim() : null;
    const isActive = user.isActive !== false;

    await platformSql.query(
      `INSERT INTO "user_memberships"
         ("id", "churchId", "userId", "email", "phone", "isActive", "createdAt", "updatedAt")
       VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5, now(), now())
       ON CONFLICT ("churchId", "userId") DO UPDATE
       SET "email" = EXCLUDED."email",
           "phone" = EXCLUDED."phone",
           "isActive" = EXCLUDED."isActive",
           "updatedAt" = now()`,
      [church.id, user.id, email, phone, isActive],
    );
    totalSynced += 1;
  }
  console.log(`Synced ${users.length} memberships for church "${church.slug}"`);
}

console.log(`Backfill complete. Total memberships synced: ${totalSynced}`);
