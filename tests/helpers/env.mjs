import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Minimal .env loader for plain Node scripts/tests. Next.js loads .env files
 * itself, but `node --test` and maintenance scripts do not.
 */
export function loadEnv(file = '.env') {
  const path = resolve(process.cwd(), file);
  if (!existsSync(path)) return false;

  for (const rawLine of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    const [, key, rawValue] = match;
    if (process.env[key] !== undefined) continue;
    let value = rawValue;
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
  return true;
}

const PRODUCTION_TARGET = /(^|[._-])(prod|production|live)([._-]|$)/i;

/**
 * Best-effort detection of a production database target from its URL. The
 * integration suite must never point at live church data.
 */
export function isProductionDatabaseUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return true;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return true;
  }
  const host = parsed.hostname || '';
  const database = (parsed.pathname || '').replace(/^\/+/, '');
  return PRODUCTION_TARGET.test(host) || PRODUCTION_TARGET.test(database);
}

/** Integration tests are opt-in via RUN_INTEGRATION=1. */
export function integrationTestsEnabled() {
  return process.env.RUN_INTEGRATION === '1';
}

function guardedUrl(name) {
  if (!integrationTestsEnabled()) return null;
  const url = process.env[name] || null;
  if (!url) return null;
  if (process.env.VERCEL_ENV === 'production' || isProductionDatabaseUrl(url)) {
    throw new Error(
      `Refusing to run integration tests against a production-looking ${name}. ` +
        'Use a dedicated test branch/database with RUN_INTEGRATION=1.',
    );
  }
  return url;
}

export function databaseUrl() {
  return guardedUrl('DATABASE_URL') || guardedUrl('DATABASE_URL_UNPOOLED');
}

export function platformDatabaseUrl() {
  return guardedUrl('PLATFORM_DATABASE_URL');
}
