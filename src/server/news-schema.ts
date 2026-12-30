import { queryOne } from './db';
import { getTenantContext } from './tenant/context';

/**
 * News video metadata columns arrive with migration 018. Probe the column
 * shape once per verified tenant (short cache) so churches that have not run
 * the migration keep publishing text/image posts instead of failing on an
 * unknown column. Probe failures are never cached as a permanent negative.
 */
const SCHEMA_CACHE_TTL_MS = 60_000;
const schemaCache = new Map<string, { present: boolean; expiresAt: number }>();
const inFlightProbes = new Map<string, Promise<boolean>>();

type NewsVideoSchemaProbe = (churchId: string | null) => Promise<boolean>;

let schemaProbeOverride: NewsVideoSchemaProbe | null = null;

export function resetNewsVideoSchemaCacheForTests(): void {
  schemaCache.clear();
  inFlightProbes.clear();
  schemaProbeOverride = null;
}

/** Test helper: inject a deterministic schema probe without touching PostgreSQL. */
export function setNewsVideoSchemaProbeForTests(probe: NewsVideoSchemaProbe | null): void {
  schemaProbeOverride = probe;
}

export function invalidateNewsVideoSchemaCache(churchId?: string): void {
  if (!churchId) {
    schemaCache.clear();
    return;
  }
  schemaCache.delete(churchId);
}

async function probeNewsVideoColumns(): Promise<boolean> {
  const row = await queryOne<{ present: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = current_schema()
         AND table_name = 'news'
         AND column_name = 'videoUrl'
     ) AS present`,
  );
  return Boolean(row?.present);
}

export async function supportsNewsVideo(): Promise<boolean> {
  const churchId = getTenantContext()?.churchId ?? null;
  if (churchId) {
    const cached = schemaCache.get(churchId);
    if (cached && cached.expiresAt > Date.now()) return cached.present;
    const pending = inFlightProbes.get(churchId);
    if (pending) return pending;
  }

  const run = async (): Promise<boolean> => {
    try {
      const present = schemaProbeOverride
        ? await schemaProbeOverride(churchId)
        : await probeNewsVideoColumns();
      const value = Boolean(present);
      if (churchId) {
        schemaCache.set(churchId, {
          present: value,
          expiresAt: Date.now() + SCHEMA_CACHE_TTL_MS,
        });
      }
      return value;
    } catch {
      // Do not cache transient failures.
      return false;
    }
  };

  const promise = run();
  if (churchId) {
    inFlightProbes.set(churchId, promise);
    void promise.finally(() => {
      if (inFlightProbes.get(churchId) === promise) inFlightProbes.delete(churchId);
    });
  }
  return promise;
}
