# Cloudflare R2 Media Storage

This document describes the Cloudflare R2 object storage integration for the Sunday School application while preserving Neon PostgreSQL as the primary database, multi-tenant database-per-church isolation, offline-first caching, and Vercel compatibility.

## Required Environment Variables

Set these **server-only** environment variables in `.env.local` (development) or Vercel Project Settings (production). Never prefix them with `NEXT_PUBLIC_`, never commit them, and never expose them to client code.

| Variable | Required | Purpose |
| --- | --- | --- |
| `R2_ACCOUNT_ID` | Yes | Cloudflare account ID (used to derive the S3 endpoint if `R2_ENDPOINT` is omitted). |
| `R2_ACCESS_KEY_ID` | Yes | R2 S3-compatible API token Access Key ID (scoped to the target bucket only). |
| `R2_SECRET_ACCESS_KEY` | Yes | R2 S3-compatible API token Secret Access Key. |
| `R2_BUCKET_NAME` | Yes | Private Cloudflare R2 bucket name. |
| `R2_ENDPOINT` | Optional | Explicit S3 endpoint URL (defaults to `https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com`). Must use HTTPS in production. |
| `R2_REGION` | Optional | S3 signing region (defaults to `auto`). |
| `R2_SIGNED_URL_TTL_SECONDS` | Optional | Signed URL lifetime in seconds (default `300`, clamped to `60–3600`). |
| `R2_REQUEST_TIMEOUT_MS` | Optional | Per-attempt S3 request timeout in ms (default `15000`, clamped to `2000–60000`). |
| `R2_MAX_RETRIES` | Optional | Retries for transient errors on idempotent ops (default `2`, clamped to `0–5`). |

## Architecture & Security

- **Private bucket by default**: Never enable public bucket access (`r2.dev` or unrestricted custom domains). All private images and documents remain non-public.
- **Same-origin authenticated delivery**: Images and library files continue to be served via the existing resource-specific API routes:
  - `GET /api/users/[id]/avatar?v=...`
  - `GET /api/servants/[id]/avatar?v=...`
  - `GET /api/children/[id]/avatar?v=...` (strictly requires auth + service scope + `canReadClass`)
  - `GET /api/classes/[id]/image?v=...`
  - `GET /api/news/[id]/image?v=...`
  - `GET /api/classes/[id]/library/[fileId]/download` (supports optional `?signed=1` for R2-backed files)
- **Tenant isolation**: Every object key follows `uploads/{churchId}/{category}/{objectId}.{ext}` where `churchId` is resolved strictly from the verified tenant context (`requireTenantContext()`), never from client input. `assertKeyBelongsToChurch()` rejects any malformed, traversal, or cross-tenant key before any R2 operation.
- **No signed-URL expiration breakage in offline cache**: Because `public/sw.js` caches same-origin `/api/(servants|users|children)/.../avatar` and `/api/classes/.../image` in its private bounded `AVATAR_CACHE` (wiped on logout / `CLEAR_DATA`), serving R2 images through those authenticated routes keeps the service worker, IndexedDB cache, CSP (`img-src`), and ETag/`304` caching fully intact without exposing expiring signed URLs in client state.
- **Presigned direct-to-R2 uploads**: `POST /api/media/upload-url` issues short-lived presigned PUT URLs (default 300s) for videos and large PDFs/documents that exceed Vercel's ~4.5 MB serverless request-body limit, after verifying auth, rate limits, category permissions, MIME allowlist, and size limits.
  - Category authorization is explicit per category (`authorizeMediaCategory`): class-scoped categories (`classes`, `children`, `lessons`, `documents`) require a UUID class ID the user can write to and verify the class exists, belongs to the active tenant, and is not deleted (`authorizeMediaUpload`); `news`/`videos` require privileged access or `news.write`; `avatars` require privileged access or `users.write`/`servants.write`.
  - The S3 client sets `requestChecksumCalculation: 'WHEN_REQUIRED'` and `responseChecksumValidation: 'WHEN_REQUIRED'`, so presigned PUT URLs do not include an empty-body CRC32 checksum (`x-amz-checksum-crc32=AAAAAA==`). `CacheControl` is intentionally omitted from presigned PUT commands (it is not required to be sent by the browser, and only signed headers/query params are cryptographically bound). The URL binds `content-length` and `host` as signed headers and carries tenant/category metadata (`x-amz-meta-church-id`, `x-amz-meta-media-category`); `Content-Type` is sent as the browser `Content-Type` header but is not a signed header.
  - The upload URL response includes a signed `uploadToken` (HMAC-SHA256 using the server-only R2 secret, valid for the URL TTL plus a 15-minute grace window) and `finalizeUrl: '/api/media/finalize'`. The token binds the verified tenant, uploader, category, object key, expected byte size, content type, optional SHA-256, and class scope.
  - `POST /api/media/finalize` re-checks auth, rate limits, tenant/user/token binding, and category/class authorization, then verifies the uploaded object server-side: key format/tenant/category, `HeadObject` existence, size and content type, and a single `GetObject` byte check of size, SHA-256 (when supplied), and magic-byte signature before attaching anything to PostgreSQL/Neon. Arbitrary or foreign object keys are rejected and cannot be committed.
  - For `documents`/`lessons` (class library), finalization requires `libraryCategory` (`lesson` maps to `lessons`; all other library categories map to `documents`) plus `title`/optional `description`, and inserts a `class_library_files` row with `content NULL`, `storageProvider = 'r2'`, `storageKey`, and `sha256`, then records `media_objects` metadata. Re-finalizing the same token/key is idempotent for the same class and rejects reuse for another class.
  - Other categories return a verified descriptor only (`verified: true, attached: false`); wiring that descriptor into the news/avatar/class resource APIs and their upload UIs is a separate pending UI integration, not yet automatic.
  - These presign/finalization checks are covered by local unit tests and local signing verification only; they do **not** claim live Cloudflare R2 upload compatibility from this environment.
- **Backward compatibility**:
  - When R2 env vars are unset, image uploads fall back to legacy Base64 data URLs and class library uploads fall back to legacy `bytea` so local dev and unconfigured environments keep working.
  - Existing Base64 `data:` URLs and `bytea` library rows continue to serve seamlessly alongside new `r2:` objects.
  - When R2 **is** configured and temporarily unavailable, uploads return HTTP `503` (`R2_UNAVAILABLE` / `R2_UPLOAD_FAILED`) instead of silently writing blobs back to Neon.
- **Legacy column safety**: `users.avatar`, `servants.avatar`, `children.avatar`, `classes.image`, and `news.image` are `varchar(500)`. Storing `r2:uploads/{churchId}/{category}/{uuid}.{ext}` (~75–90 chars) fits safely. All list/detail SQL queries exclude `NOT LIKE 'r2:%'` so raw object keys are never leaked as `<img src="r2:...">`.

## Database Migration (`db/tenant/029_r2_media_storage.sql`)

Additive and idempotent migration (do **not** apply without taking a Neon backup/branch first):

1. Creates `media_objects` metadata table (object key, provider, MIME type, byte size, original filename, optional image dimensions `width`/`height`, SHA-256 checksum, church ownership, category, entity linkage, soft-delete timestamp).
2. Adds nullable `storageProvider`, `storageKey`, and `sha256` columns to `class_library_files` and drops `NOT NULL` on `content` so new R2 files store `NULL` instead of `bytea` bytes while preserving all existing rows.
3. Registers `'029_r2_media_storage'` in `tenant_migrations`.

The runtime checks table/column presence (`hasMediaObjectsTable()`, `hasLibraryStorageColumns()`) with a short-TTL (60s) cache keyed by the verified tenant `churchId` from tenant context (never a client-supplied church ID), plus per-tenant in-flight probe dedupe. A failed probe is treated as "not present" for that request but is never cached as a permanent negative. Churches that have not yet run migration `029` continue working without errors, and a tenant that applies `029` while the process is running picks it up after the TTL (or immediately via `resetMediaSchemaCacheForTests()` in tests). The news video column probe (`supportsNewsVideo()`) follows the same per-tenant TTL cache rules.

`src/server/media/delivery.ts` serves R2 images with `HEAD` first: when the object has a safe image content type and a metadata SHA-256, a matching `If-None-Match` returns `304 Not Modified` from metadata alone without downloading the full object. Otherwise it falls back to `GET` and magic-byte sniffing.

## Existing-Tenant Migration Runner (`029_r2_media_storage`)

`scripts/migrate-tenant.mjs` now includes `029_r2_media_storage` as a supported target after `028_role_decision_notifications`. Discovery/validation is shared with `scripts/lib/tenant-migration-targets.mjs`:

- The runner verifies that `db/tenant` contains a SQL file for every supported target, has no untracked migration numbered `>= 018`, and lists targets in ascending numeric order before opening the database.
- Read-only inspection for `029_r2_media_storage` checks `media_objects`, its 17 required columns, the three required constraints, the two `media_objects` indexes, the three `class_library_files` R2 columns, nullable `content`, and the unique `IDX_class_library_files_storage_key` index.
- The runner still requires `--url` (or `TENANT_DATABASE_URL`), `--church-id`, `--slug`, verified `tenant_identity`, and for `--apply` both `--confirm-tenant-migration` and `--backup-reference`. It does not auto-apply migrations. This change was not run against a live tenant database.

## Safe Migration Strategy (Manual Only)

Do **not** run a bulk migration automatically. Always take a Neon branch/backup first.

1. **Dry-run audit** (the default; also accepts an explicit `--dry-run`):
   ```bash
   DATABASE_URL="postgres://..." node scripts/migrate-media-to-r2.mjs --dry-run --church-id=<church-uuid>
   ```
2. **Controlled small sample** (e.g., 3 news images):
   ```bash
   DATABASE_URL="postgres://..." R2_ACCOUNT_ID=... R2_ACCESS_KEY_ID=... \
   R2_SECRET_ACCESS_KEY=... R2_BUCKET_NAME=... \
   node scripts/migrate-media-to-r2.mjs --apply --confirm --backup-reference=<verified-backup-or-branch> \
     --church-id=<church-uuid> --table=news --limit=3
   ```
   `--apply` without both `--confirm` and `--backup-reference` is rejected before any database/network access. `--church-id` is required and must match `tenant_identity`, and the runner refuses a `DATABASE_URL` that resolves to the same database as `PLATFORM_DATABASE_URL`.
3. **Verify integrity**:
   - The script automatically performs exact `HeadObject` verification (byte size + exact SHA-256 metadata + `church-id` metadata) **before** updating any Neon reference, and reuses an already verified existing object instead of re-uploading.
   - Verify the migrated images load correctly in the authenticated app UI.
   - For `class_library_files`, the original `content` `bytea` column is **preserved** during migration (`storageProvider`, `storageKey`, and `sha256` are set alongside it).
   - Synchronized servant avatars that are safely identifiable reuse the linked user's verified R2 avatar object (or the deterministic user-based key for identical Base64 data), avoiding duplicate uploads.
4. **Retries**:
   - Object keys are deterministic (`uploads/{churchId}/{category}/{rowId}.{ext}`), so re-running after a partial failure skips already-migrated rows and reuses/overwrites the exact same key without creating duplicates.
   - Updates use compare-and-set predicates on the previous value so concurrent edits are not overwritten.
5. **Manifest**:
   - Every `--apply` run writes a gitignored manifest to `backups/r2-migration-<timestamp>.json` immediately at start, then after each processed result, including backup reference and rollback notes. Interrupted runs remain traceable.

## Rollback Procedure

- **Library files (`class_library_files`)**: Because the original `content` `bytea` bytes remain untouched, roll back a tenant or individual row by running:
  ```sql
  UPDATE "class_library_files"
  SET "storageProvider" = NULL, "storageKey" = NULL, "updatedAt" = now()
  WHERE "storageProvider" = 'r2' AND "content" IS NOT NULL;
  ```
- **Images (`users`, `servants`, `children`, `classes`, `news`)**: The manifest records the `backupReference` and each row/key touched. Restore from the Neon backup/branch taken before `--apply` (or restore individual rows from the pre-migration branch). Do not delete R2 objects until rollback is no longer needed.
- **Disabling R2 temporarily**: Remove the `R2_*` variables in Vercel and redeploy; new uploads revert to legacy Neon storage while already-migrated `r2:` refs will return `503` until R2 variables are restored.

## Cloudflare Bucket CORS (for direct presigned uploads)

If you use `POST /api/media/upload-url` from the browser (e.g., for videos or large lessons/PDFs), configure a strict CORS policy on your **private** R2 bucket allowing only your app origin(s), method `PUT`, and header `Content-Type`. Do **not** use wildcard `*` origins in production. After the browser `PUT` succeeds, call `POST /api/media/finalize` with the returned `uploadToken` (plus `libraryCategory`, `title`, and optional `description` for class-library `documents`/`lessons` uploads) so the server verifies the object before it is attached to a database record.

## Verification Status

Local validation covers unit/static tests, TypeScript, lint, and the Next.js build. Live Cloudflare R2 credentials were not exercised end-to-end here; only local SDK URL signing/layout checks were performed for the checksum/Cache-Control fix. Treat this as ready for controlled single-tenant testing, not production rollout.
