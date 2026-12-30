#!/usr/bin/env node
/**
 * Safe, repeatable migration helper for moving existing Base64 images and
 * `class_library_files` bytea blobs from a tenant Neon database to Cloudflare R2.
 *
 * SAFETY GUARANTEES:
 *   - Defaults to --dry-run (reads metadata only; zero writes to R2 or Neon).
 *   - Never runs a bulk migration unless --apply, --confirm, and
 *     --backup-reference=<verified-backup> are all explicitly passed.
 *   - Requires --church-id=<uuid> and verifies it against tenant_identity.
 *   - Refuses to run against the platform database (PLATFORM_DATABASE_URL).
 *   - Supports --limit=<n> for controlled small-sample verification.
 *   - Uses deterministic object keys (`uploads/{churchId}/{category}/{id}.{ext}`)
 *     so retrying failed files NEVER creates duplicate R2 objects.
 *   - Verifies upload integrity via HeadObject (size + exact SHA-256 metadata)
 *     BEFORE updating any Neon reference.
 *   - Reuses an already verified linked user avatar for synchronized servants
 *     where safely identifiable, avoiding duplicate uploads.
 *   - For `class_library_files`, preserves original `content` bytea untouched.
 *   - Writes an incremental manifest with backup reference and rollback notes
 *     under `backups/` (gitignored) as soon as --apply starts.
 *   - Never prints secrets, presigned URLs, names, phones, emails, or file bytes.
 *   - Never uses public URLs for private or children's images.
 *
 * Usage:
 *   DATABASE_URL="postgres://..." node scripts/migrate-media-to-r2.mjs \
 *     --dry-run --church-id=<uuid>
 *   DATABASE_URL="postgres://..." R2_ACCOUNT_ID=... R2_ACCESS_KEY_ID=... R2_SECRET_ACCESS_KEY=... R2_BUCKET_NAME=... \
 *     node scripts/migrate-media-to-r2.mjs --apply --confirm --backup-reference=<snapshot-id> \
 *     --church-id=<uuid> --table=news --limit=3
 */

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { neon } from '@neondatabase/serverless';
import { HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { isSamePostgresDatabase } from './lib/postgres-url.mjs';

export const TABLES = [
  { name: 'users', kind: 'image', column: 'avatar', category: 'avatars' },
  { name: 'servants', kind: 'image', column: 'avatar', category: 'avatars' },
  { name: 'children', kind: 'image', column: 'avatar', category: 'children' },
  { name: 'classes', kind: 'image', column: 'image', category: 'classes' },
  { name: 'news', kind: 'image', column: 'image', category: 'news' },
  { name: 'class_library_files', kind: 'library', column: 'content', category: 'documents' },
];

const DATA_URL_RE = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const MIME_TO_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
};

/** Parse and validate CLI flags without touching the database or network. */
export function parseArgs(argv) {
  const args = new Set(argv);
  const valueOf = (name) => {
    const withEquals = argv.find((arg) => arg.startsWith(`${name}=`));
    if (withEquals) return withEquals.slice(name.length + 1);
    const index = argv.indexOf(name);
    if (index >= 0 && index + 1 < argv.length && !argv[index + 1].startsWith('--')) {
      return argv[index + 1];
    }
    return null;
  };

  const apply = args.has('--apply');
  const dryRun = !apply || args.has('--dry-run');
  const confirm = args.has('--confirm');
  const tableArg = valueOf('--table');
  const limitRaw = valueOf('--limit');
  const limit = limitRaw !== null && limitRaw !== '' ? Number.parseInt(limitRaw, 10) : null;
  const manifestArg = valueOf('--manifest');
  const backupReference = valueOf('--backup-reference')?.trim() || null;
  const churchId = valueOf('--church-id')?.trim().toLowerCase() || null;

  if (tableArg !== null && !TABLES.some((t) => t.name === tableArg)) {
    throw new Error(`Unknown --table=${tableArg}. Allowed: ${TABLES.map((t) => t.name).join(', ')}`);
  }
  if (limitRaw !== null && limitRaw !== '' && (!Number.isFinite(limit) || limit <= 0)) {
    throw new Error(`Invalid --limit=${limitRaw}. Expected a positive integer.`);
  }
  if (!churchId || !UUID_RE.test(churchId)) {
    throw new Error('--church-id=<uuid> is required and must be the verified tenant church UUID.');
  }
  if (apply && !dryRun) {
    if (!confirm) {
      throw new Error('--apply requires explicit --confirm after taking a Neon backup/branch.');
    }
    if (!backupReference) {
      throw new Error('--apply requires --backup-reference=<snapshot-or-branch-reference>.');
    }
  }
  return { apply, dryRun, confirm, tableArg, limit, manifestArg, backupReference, churchId };
}

/** Reject missing/unsafe database targets before opening a connection. */
export function validateDatabaseTarget({ dbUrl, platformUrl }) {
  const url = (dbUrl || '').trim();
  if (!url) throw new Error('Missing DATABASE_URL environment variable.');
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('DATABASE_URL is not a valid URL.');
  }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
    throw new Error('DATABASE_URL must be a PostgreSQL connection string.');
  }
  if (platformUrl && platformUrl.trim() && isSamePostgresDatabase(url, platformUrl.trim())) {
    throw new Error('DATABASE_URL resolves to the platform database. Refusing media migration.');
  }
  return url;
}

/** Verify the target tenant identity matches the explicit --church-id flag. */
export function assertTenantIdentity(identityRows, expectedChurchId) {
  if (!Array.isArray(identityRows) || identityRows.length !== 1) {
    throw new Error('Could not uniquely resolve churchId from tenant_identity. Aborting for tenant safety.');
  }
  const actual = String(identityRows[0]?.churchId ?? '').toLowerCase();
  if (!actual || actual !== String(expectedChurchId ?? '').toLowerCase()) {
    throw new Error('tenant_identity does not match --church-id. Refusing media migration.');
  }
  return actual;
}

export function sniffImageMime(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length >= 8 && png.every((b, i) => bytes[i] === b)) return 'image/png';
  const ascii = (start, text) =>
    bytes.length >= start + text.length &&
    [...text].every((ch, i) => bytes[start + i] === ch.charCodeAt(0));
  if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) return 'image/webp';
  return null;
}

export function parseDataUrlImage(raw) {
  if (typeof raw !== 'string') return null;
  const match = DATA_URL_RE.exec(raw.trim());
  if (!match) return null;
  return {
    declaredMime: match[1].toLowerCase(),
    body: Buffer.from(match[2].replace(/\s+/g, ''), 'base64'),
  };
}

export function isIdenticalDataUrl(left, right) {
  return (
    typeof left === 'string' &&
    typeof right === 'string' &&
    left.trim().length > 0 &&
    left.trim() === right.trim()
  );
}

export function isUuidLike(value) {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

export function buildMigrationObjectKey({ churchId, category, objectId, ext }) {
  if (!isUuidLike(churchId)) throw new Error('Invalid churchId for object key.');
  if (!isUuidLike(objectId)) throw new Error('Invalid row id for object key.');
  const safeExt = String(ext || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
  return `uploads/${churchId.toLowerCase()}/${category}/${String(objectId).toLowerCase()}.${safeExt}`;
}

/** A linked user avatar key is only reusable when it is tenant-scoped and image-shaped. */
export function parseLinkedAvatarR2Ref(ref, churchId) {
  if (typeof ref !== 'string' || !ref.startsWith('r2:')) return null;
  const key = ref.slice(3);
  const prefix = `uploads/${String(churchId).toLowerCase()}/avatars/`;
  if (!key.startsWith(prefix)) return null;
  const fileName = key.slice(prefix.length);
  if (!/^[0-9a-f-]{36}\.(?:jpg|jpeg|png|webp)$/i.test(fileName)) return null;
  return key;
}

export function headMatchesExpected({ head, expectedSize, expectedSha256, churchId }) {
  if (!head) return false;
  if (Number(head.ContentLength) !== expectedSize) return false;
  const metadata = head.Metadata ?? {};
  if (String(metadata.sha256 ?? '').toLowerCase() !== String(expectedSha256).toLowerCase()) return false;
  if (String(metadata['church-id'] ?? '').toLowerCase() !== String(churchId).toLowerCase()) return false;
  return true;
}

export function loadR2Client(env = process.env) {
  const accountId = (env.R2_ACCOUNT_ID || '').trim();
  const accessKeyId = (env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (env.R2_SECRET_ACCESS_KEY || '').trim();
  const bucketName = (env.R2_BUCKET_NAME || '').trim();
  const endpoint =
    (env.R2_ENDPOINT || '').trim() ||
    (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '');

  const missing = [];
  if (!accountId) missing.push('R2_ACCOUNT_ID');
  if (!accessKeyId) missing.push('R2_ACCESS_KEY_ID');
  if (!secretAccessKey) missing.push('R2_SECRET_ACCESS_KEY');
  if (!bucketName) missing.push('R2_BUCKET_NAME');
  if (missing.length > 0) {
    throw new Error(`Missing required R2 env vars: ${missing.join(', ')}`);
  }

  const client = new S3Client({
    region: (env.R2_REGION || 'auto').trim() || 'auto',
    endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
    // R2 does not require AWS SDK flexible checksums; WHEN_REQUIRED avoids
    // unexpected CRC32 headers/validation on migrated objects.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    maxAttempts: 2,
  });
  return { client, bucketName };
}

export function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function formatMB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isNotFoundHeadError(error) {
  if (!error || typeof error !== 'object') return false;
  const status = error.$metadata?.httpStatusCode;
  const name = error.name || error.Code || error.code;
  return status === 404 || name === 'NotFound' || name === 'NoSuchKey';
}

async function headObjectOrNull({ client, bucketName, key }) {
  try {
    return await client.send(new HeadObjectCommand({ Bucket: bucketName, Key: key }));
  } catch (error) {
    if (isNotFoundHeadError(error)) return null;
    throw error;
  }
}

async function findVerifiedExistingObject({ client, bucketName, key, body, sha256, churchId }) {
  const head = await headObjectOrNull({ client, bucketName, key });
  if (!head) return false;
  return headMatchesExpected({
    head,
    expectedSize: body.length,
    expectedSha256: sha256,
    churchId,
  });
}

async function uploadAndVerify({
  client,
  bucketName,
  key,
  body,
  contentType,
  churchId,
  category,
  sha256,
}) {
  // Idempotent retry: an already-present byte-identical object is reused.
  if (await findVerifiedExistingObject({ client, bucketName, key, body, sha256, churchId })) {
    return { reused: true };
  }

  await client.send(
    new PutObjectCommand({
      Bucket: bucketName,
      Key: key,
      Body: body,
      ContentType: contentType,
      ContentLength: body.length,
      CacheControl: 'private, no-store',
      Metadata: {
        'church-id': churchId.toLowerCase(),
        'media-category': category,
        sha256,
      },
    }),
  );

  const head = await headObjectOrNull({ client, bucketName, key });
  if (!head) {
    throw new Error('Integrity check failed: uploaded object was not found by HeadObject');
  }
  if (Number(head.ContentLength) !== body.length) {
    throw new Error(`Integrity mismatch: expected ${body.length} bytes, got ${head.ContentLength}`);
  }
  const remoteSha = head.Metadata?.sha256;
  if (String(remoteSha ?? '').toLowerCase() !== sha256) {
    throw new Error('Integrity mismatch: SHA-256 metadata did not match uploaded buffer');
  }
  const remoteChurchId = String(head.Metadata?.['church-id'] ?? '').toLowerCase();
  if (remoteChurchId && remoteChurchId !== churchId.toLowerCase()) {
    throw new Error('Integrity mismatch: church-id metadata did not match tenant');
  }
  return { reused: false };
}

export function createInitialManifest({ mode, churchId, backupReference, tableArg, limit }) {
  const now = new Date().toISOString();
  return {
    schemaVersion: 2,
    mode,
    churchId,
    backupReference: backupReference ?? null,
    table: tableArg ?? null,
    limit: limit ?? null,
    startedAt: now,
    updatedAt: now,
    complete: false,
    exportedAt: null,
    migrated: [],
    skipped: 0,
    failed: 0,
    totalBytes: 0,
    rollback: {
      restoreStrategy: 'restore-neon-backup-or-branch',
      backupReference: backupReference ?? null,
      libraryContentPreserved: true,
      note:
        'Image rows were overwritten with r2: refs; restore from the confirmed Neon backup/branch for rollback. class_library_files.content bytea is preserved untouched; clear storageProvider/storageKey/sha256 to revert individual rows.',
    },
  };
}

function writeManifest(manifestPath, manifest) {
  manifest.updatedAt = new Date().toISOString();
  mkdirSync(resolve(manifestPath, '..'), { recursive: true });
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
}

export async function main() {
  // All argument/target validation happens before opening DB or R2 clients.
  const opts = parseArgs(process.argv.slice(2));
  const dbUrl = validateDatabaseTarget({
    dbUrl: process.env.DATABASE_URL,
    platformUrl: process.env.PLATFORM_DATABASE_URL,
  });

  const sql = neon(dbUrl);
  const targets = TABLES.filter((t) => !opts.tableArg || t.name === opts.tableArg);

  const identityRows = await sql.query(`SELECT "churchId" FROM "tenant_identity" LIMIT 2`);
  const churchId = assertTenantIdentity(identityRows, opts.churchId);

  let r2 = null;
  if (!opts.dryRun) {
    r2 = loadR2Client();
  }

  console.log(`Mode: ${opts.dryRun ? 'DRY RUN (no writes)' : 'APPLY (uploading + updating refs)'}`);
  console.log(`Tenant churchId: ${churchId}`);
  if (opts.limit) console.log(`Sample limit per table: ${opts.limit}`);
  if (!opts.dryRun) console.log(`Backup reference: ${opts.backupReference}`);

  const manifestPath =
    !opts.dryRun
      ? opts.manifestArg ||
        resolve(process.cwd(), 'backups', `r2-migration-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
      : null;
  const summary = createInitialManifest({
    mode: opts.dryRun ? 'dry-run' : 'apply',
    churchId,
    backupReference: opts.apply && !opts.dryRun ? opts.backupReference : null,
    tableArg: opts.tableArg,
    limit: opts.limit,
  });

  // Persist the manifest immediately so even an interrupted run is traceable.
  if (manifestPath) {
    writeManifest(manifestPath, summary);
    console.log(`Manifest initialized at: ${manifestPath}`);
  }

  try {
    for (const target of targets) {
      if (target.kind === 'image') {
        const limitClause = opts.limit ? `LIMIT ${opts.limit}` : '';
        const rows = await sql.query(
          `SELECT "id", LENGTH("${target.column}") AS "charLen"
           FROM "${target.name}"
           WHERE "${target.column}" IS NOT NULL
             AND "${target.column}" LIKE 'data:image/%'
           ORDER BY "id" ASC
           ${limitClause}`,
        );

        console.log(`\n[${target.name}.${target.column}] candidate data-URL rows: ${rows.length}`);
        for (const row of rows) {
          const estimatedBytes = Math.round((Number(row.charLen || 0) * 3) / 4);
          summary.totalBytes += estimatedBytes;

          if (opts.dryRun) {
            summary.migrated.push({
              table: target.name,
              id: row.id,
              estimatedBytes,
              status: 'would-migrate',
            });
            continue;
          }

          try {
            const isServants = target.name === 'servants';
            const [record] = await sql.query(
              isServants
                ? `SELECT "id", "${target.column}" AS "val", "userId" FROM "servants" WHERE "id" = $1 LIMIT 1`
                : `SELECT "id", "${target.column}" AS "val" FROM "${target.name}" WHERE "id" = $1 LIMIT 1`,
              [row.id],
            );
            const raw = record?.val;
            if (!raw || typeof raw !== 'string') {
              summary.skipped += 1;
              continue;
            }
            if (raw.startsWith('r2:')) {
              summary.skipped += 1;
              continue;
            }
            const parsed = parseDataUrlImage(raw);
            if (!parsed) {
              summary.skipped += 1;
              continue;
            }
            const { body } = parsed;
            const mimeType = sniffImageMime(body);
            if (!mimeType) {
              summary.failed += 1;
              console.warn(`  [skip] ${target.name}/${row.id}: unrecognized image magic bytes`);
              continue;
            }
            const ext = MIME_TO_EXT[mimeType] || 'webp';
            const sha256 = sha256Hex(body);
            let objectId = row.id;
            let linkedAvatarRef = null;

            // Synchronized servants share the linked user's avatar. Reuse the
            // verified user object (or the same deterministic user key) to avoid
            // uploading duplicate bytes under a second key.
            if (isServants && isUuidLike(record?.userId)) {
              const [linked] = await sql.query(
                `SELECT "avatar" FROM "users" WHERE "id" = $1 LIMIT 1`,
                [record.userId],
              );
              const linkedRaw = linked?.avatar;
              const linkedKey = parseLinkedAvatarR2Ref(linkedRaw, churchId);
              if (linkedKey) {
                const linkedHead = await headObjectOrNull({
                  client: r2.client,
                  bucketName: r2.bucketName,
                  key: linkedKey,
                });
                if (
                  headMatchesExpected({
                    head: linkedHead,
                    expectedSize: body.length,
                    expectedSha256: sha256,
                    churchId,
                  })
                ) {
                  linkedAvatarRef = linkedRaw;
                }
              } else if (isIdenticalDataUrl(linkedRaw, raw)) {
                objectId = record.userId;
              }
            }

            if (linkedAvatarRef) {
              await sql.query(
                `UPDATE "servants"
                 SET "${target.column}" = $1, "updatedAt" = now()
                 WHERE "id" = $2 AND "churchId" = $3 AND "${target.column}" = $4`,
                [linkedAvatarRef, row.id, churchId, raw],
              );
              summary.migrated.push({
                table: target.name,
                id: row.id,
                key: linkedAvatarRef.slice(3),
                reusedUserAvatar: true,
                mimeType,
                sizeBytes: body.length,
                sha256,
                status: 'deduplicated',
              });
              console.log(`  [ok] ${target.name}/${row.id} -> reused linked user avatar`);
              if (manifestPath) writeManifest(manifestPath, summary);
              continue;
            }

            const key = buildMigrationObjectKey({
              churchId,
              category: target.category,
              objectId,
              ext,
            });
            const upload = await uploadAndVerify({
              ...r2,
              key,
              body,
              contentType: mimeType,
              churchId,
              category: target.category,
              sha256,
            });

            const r2Ref = `r2:${key}`;
            const updated = await sql.query(
              `UPDATE "${target.name}"
               SET "${target.column}" = $1, "updatedAt" = now()
               WHERE "id" = $2 AND "${target.column}" = $3
               RETURNING "id"`,
              [r2Ref, row.id, raw],
            );
            if (!Array.isArray(updated) || updated.length === 0) {
              summary.failed += 1;
              console.error(`  [fail] ${target.name}/${row.id}: row changed concurrently; ref not updated`);
              if (manifestPath) writeManifest(manifestPath, summary);
              continue;
            }

            summary.migrated.push({
              table: target.name,
              id: row.id,
              key,
              objectId,
              reusedExistingObject: upload.reused,
              mimeType,
              sizeBytes: body.length,
              sha256,
              status: upload.reused ? 'reused-existing' : 'migrated',
            });
            console.log(
              `  [${upload.reused ? 'reuse' : 'ok'}] ${target.name}/${row.id} -> ${key} (${body.length} bytes)`,
            );
            if (manifestPath) writeManifest(manifestPath, summary);
          } catch (err) {
            summary.failed += 1;
            console.error(`  [fail] ${target.name}/${row.id}: ${err instanceof Error ? err.message : 'UnknownError'}`);
            if (manifestPath) writeManifest(manifestPath, summary);
          }
        }
      } else if (target.kind === 'library') {
        const colCheck = await sql.query(
          `SELECT EXISTS (
             SELECT 1 FROM information_schema.columns
             WHERE table_schema = current_schema()
               AND table_name = 'class_library_files'
               AND column_name = 'storageKey'
           ) AS "present"`,
        );
        const hasCols = Boolean(colCheck[0]?.present);
        if (!hasCols) {
          console.log('\n[class_library_files] Migration 029_r2_media_storage is not applied yet; skipping.');
          continue;
        }

        const limitClause = opts.limit ? `LIMIT ${opts.limit}` : '';
        const rows = await sql.query(
          `SELECT "id", "category", "mimeType", "sizeBytes"
           FROM "class_library_files"
           WHERE "content" IS NOT NULL
             AND ("storageProvider" IS NULL OR "storageProvider" <> 'r2')
             AND "deletedAt" IS NULL
             AND "churchId" = $1
           ORDER BY "id" ASC
           ${limitClause}`,
          [churchId],
        );

        console.log(`\n[class_library_files] candidate bytea rows: ${rows.length}`);
        for (const row of rows) {
          summary.totalBytes += Number(row.sizeBytes || 0);
          if (opts.dryRun) {
            summary.migrated.push({
              table: 'class_library_files',
              id: row.id,
              sizeBytes: Number(row.sizeBytes || 0),
              status: 'would-migrate',
            });
            continue;
          }

          try {
            const [record] = await sql.query(
              `SELECT "content", "mimeType", "category"
               FROM "class_library_files"
               WHERE "id" = $1 AND "churchId" = $2 AND "deletedAt" IS NULL LIMIT 1`,
              [row.id, churchId],
            );
            if (!record?.content) {
              summary.skipped += 1;
              continue;
            }
            const body = Buffer.isBuffer(record.content)
              ? record.content
              : Buffer.from(record.content);
            const category = record.category === 'lesson' ? 'lessons' : 'documents';
            const ext = MIME_TO_EXT[record.mimeType] || 'bin';
            const sha256 = sha256Hex(body);
            const key = buildMigrationObjectKey({
              churchId,
              category,
              objectId: row.id,
              ext,
            });

            const upload = await uploadAndVerify({
              ...r2,
              key,
              body,
              contentType: record.mimeType || 'application/octet-stream',
              churchId,
              category,
              sha256,
            });

            // Preserve original `content` bytea untouched until independently verified!
            const updated = await sql.query(
              `UPDATE "class_library_files"
               SET "storageProvider" = 'r2',
                   "storageKey" = $1,
                   "sha256" = $2,
                   "updatedAt" = now()
               WHERE "id" = $3 AND "churchId" = $4
                 AND "content" IS NOT NULL
                 AND ("storageProvider" IS NULL OR "storageProvider" <> 'r2')
               RETURNING "id"`,
              [key, sha256, row.id, churchId],
            );
            if (!Array.isArray(updated) || updated.length === 0) {
              summary.failed += 1;
              console.error(`  [fail] class_library_files/${row.id}: row changed concurrently; ref not updated`);
              if (manifestPath) writeManifest(manifestPath, summary);
              continue;
            }

            summary.migrated.push({
              table: 'class_library_files',
              id: row.id,
              key,
              reusedExistingObject: upload.reused,
              mimeType: record.mimeType,
              sizeBytes: body.length,
              sha256,
              originalPreserved: true,
              status: upload.reused ? 'reused-existing' : 'migrated',
            });
            console.log(
              `  [${upload.reused ? 'reuse' : 'ok'}] class_library_files/${row.id} -> ${key} (${body.length} bytes, bytea preserved)`,
            );
            if (manifestPath) writeManifest(manifestPath, summary);
          } catch (err) {
            summary.failed += 1;
            console.error(`  [fail] class_library_files/${row.id}: ${err instanceof Error ? err.message : 'UnknownError'}`);
            if (manifestPath) writeManifest(manifestPath, summary);
          }
        }
      }
    }
  } finally {
    summary.complete = true;
    summary.exportedAt = new Date().toISOString();
    if (manifestPath) writeManifest(manifestPath, summary);
  }

  console.log(`\nSummary: mode=${summary.mode} count=${summary.migrated.length} skipped=${summary.skipped} failed=${summary.failed} approxBytes=${formatMB(summary.totalBytes)}`);

  if (manifestPath) {
    console.log(`Manifest written to: ${manifestPath}`);
  }

  if (summary.failed > 0) process.exitCode = 2;
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  main().catch((err) => {
    console.error('Migration failed:', err instanceof Error ? err.message : 'UnknownError');
    process.exit(1);
  });
}
