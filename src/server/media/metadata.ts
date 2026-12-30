import { query, queryOne } from '../db.ts';
import { getTenantContext } from '../tenant/context.ts';
import type { MediaCategory } from './keys.ts';

type MediaSchemaCapability = 'media_objects' | 'library_storage';

const SCHEMA_CACHE_TTL_MS = 60_000;

/**
 * Schema probes are cached per verified tenant (never by client-supplied
 * input) with a short TTL so a database that applies migration 029 while the
 * process is running starts using the new schema without a deploy. Probe
 * failures are never cached as a permanent negative.
 */
const schemaCache = new Map<string, { present: boolean; expiresAt: number }>();
const inFlightProbes = new Map<string, Promise<boolean>>();

export type MediaSchemaProbe = (input: {
  capability: MediaSchemaCapability;
  churchId: string | null;
}) => Promise<boolean>;

let schemaProbeOverride: MediaSchemaProbe | null = null;

export function resetMediaSchemaCacheForTests(): void {
  schemaCache.clear();
  inFlightProbes.clear();
  schemaProbeOverride = null;
}

/** Test helper: inject a deterministic schema probe without touching PostgreSQL. */
export function setMediaSchemaProbeForTests(probe: MediaSchemaProbe | null): void {
  schemaProbeOverride = probe;
}

function tenantCacheKey(capability: MediaSchemaCapability, churchId: string): string {
  return `${churchId}:${capability}`;
}

async function probeDefaultSchema(capability: MediaSchemaCapability): Promise<boolean> {
  if (capability === 'media_objects') {
    const row = await queryOne<{ present: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.tables
         WHERE table_schema = current_schema()
           AND table_name = 'media_objects'
       ) AS present`,
    );
    return Boolean(row?.present);
  }
  const row = await queryOne<{ count: number }>(
    `SELECT COUNT(*)::int AS "count"
     FROM information_schema.columns
     WHERE table_schema = current_schema()
       AND table_name = 'class_library_files'
       AND column_name IN ('storageProvider', 'storageKey', 'sha256')`,
  );
  return Number(row?.count) === 3;
}

async function schemaCapabilityPresent(capability: MediaSchemaCapability): Promise<boolean> {
  const churchId = getTenantContext()?.churchId ?? null;
  const cacheKey = churchId ? tenantCacheKey(capability, churchId) : null;

  if (cacheKey) {
    const cached = schemaCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.present;
    const pending = inFlightProbes.get(cacheKey);
    if (pending) return pending;
  }

  const run = async (): Promise<boolean> => {
    try {
      const present = schemaProbeOverride
        ? await schemaProbeOverride({ capability, churchId })
        : await probeDefaultSchema(capability);
      const value = Boolean(present);
      if (cacheKey) {
        schemaCache.set(cacheKey, {
          present: value,
          expiresAt: Date.now() + SCHEMA_CACHE_TTL_MS,
        });
      }
      return value;
    } catch {
      // Never cache a failed probe as a permanent "migration missing" result.
      return false;
    }
  };

  const promise = run();
  if (cacheKey) {
    inFlightProbes.set(cacheKey, promise);
    void promise.finally(() => {
      if (inFlightProbes.get(cacheKey) === promise) inFlightProbes.delete(cacheKey);
    });
  }
  return promise;
}

/**
 * Detect whether migration `029_r2_media_storage` created `media_objects` in
 * the active tenant DB. Cached per verified tenant with a short TTL; safe
 * before the migration runs.
 */
export async function hasMediaObjectsTable(): Promise<boolean> {
  return schemaCapabilityPresent('media_objects');
}

/**
 * Detect whether `class_library_files` has the additive R2 storage columns
 * from migration `029_r2_media_storage`.
 */
export async function hasLibraryStorageColumns(): Promise<boolean> {
  return schemaCapabilityPresent('library_storage');
}

export interface RecordMediaObjectInput {
  churchId: string;
  objectKey: string;
  category: MediaCategory;
  entityType: string;
  entityId?: string | null;
  originalFileName?: string | null;
  mimeType: string;
  sizeBytes: number;
  width?: number | null;
  height?: number | null;
  sha256?: string | null;
  uploadedById?: string | null;
}

/**
 * Best-effort persistence of R2 metadata in Neon (`media_objects`).
 * Safe no-op when migration `029_r2_media_storage` has not been applied yet.
 */
export async function recordMediaObject(input: RecordMediaObjectInput): Promise<void> {
  try {
    if (!(await hasMediaObjectsTable())) return;
    await query(
      `INSERT INTO "media_objects"
         ("id", "churchId", "provider", "objectKey", "category", "entityType", "entityId",
          "originalFileName", "mimeType", "sizeBytes", "width", "height", "sha256",
          "uploadedById", "createdAt", "updatedAt")
       VALUES
         (uuid_generate_v4(), $1, 'r2', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, now(), now())
       ON CONFLICT ("objectKey") DO UPDATE SET
         "entityType" = EXCLUDED."entityType",
         "entityId" = EXCLUDED."entityId",
         "mimeType" = EXCLUDED."mimeType",
         "sizeBytes" = EXCLUDED."sizeBytes",
         "width" = EXCLUDED."width",
         "height" = EXCLUDED."height",
         "sha256" = EXCLUDED."sha256",
         "originalFileName" = EXCLUDED."originalFileName",
         "deletedAt" = NULL,
         "updatedAt" = now()`,
      [
        input.churchId,
        input.objectKey,
        input.category,
        input.entityType,
        input.entityId ?? null,
        input.originalFileName ?? null,
        input.mimeType,
        input.sizeBytes,
        input.width ?? null,
        input.height ?? null,
        input.sha256 ?? null,
        input.uploadedById ?? null,
      ],
    );
  } catch (error) {
    console.warn('[media-metadata] Failed to record metadata:', error instanceof Error ? error.name : 'UnknownError');
  }
}

export async function softDeleteMediaObjectByKey(
  churchId: string,
  objectKey: string,
): Promise<void> {
  try {
    if (!(await hasMediaObjectsTable())) return;
    await query(
      `UPDATE "media_objects"
       SET "deletedAt" = now(), "updatedAt" = now()
       WHERE "churchId" = $1 AND "objectKey" = $2 AND "deletedAt" IS NULL`,
      [churchId, objectKey],
    );
  } catch (error) {
    console.warn('[media-metadata] Failed to mark metadata deleted:', error instanceof Error ? error.name : 'UnknownError');
  }
}
