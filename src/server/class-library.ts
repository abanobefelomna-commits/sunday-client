import { query, queryOne } from './db';
import { optionalText, requiredText, oneOf } from './validation';
import { escapeLikePattern } from './sql';
import { isR2Configured } from './media/config';
import {
  assertKeyBelongsToChurch,
  sanitizeOriginalFilename,
  type MediaCategory,
  type ParsedObjectKey,
} from './media/keys';
import {
  hasLibraryStorageColumns,
  recordMediaObject,
  softDeleteMediaObjectByKey,
} from './media/metadata';
import {
  getMediaObject,
  getSignedDownloadUrl,
  sha256HexBuffer,
  uploadMediaObject,
} from './media/storage';
import { extensionForMimeType } from './media/validation';

export const LIBRARY_CATEGORIES = [
  'lesson',
  'worksheet',
  'activity',
  'exam',
  'reference',
  'other',
] as const;

export interface LibraryFile {
  id: string;
  classId: string;
  title: string;
  description: string | null;
  category: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedById: string | null;
  uploadedByName: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}

const METADATA = `f."id", f."classId", f."title", f."description", f."category",
  f."fileName", f."mimeType", f."sizeBytes", f."uploadedById",
  u."name" AS "uploadedByName", f."createdAt", f."updatedAt"`;

export function mediaCategoryForLibraryCategory(category: string): MediaCategory {
  return category === 'lesson' ? 'lessons' : 'documents';
}

export async function listClassLibrary(
  churchId: string,
  classId: string,
  filters: { search?: string | null; category?: string | null },
): Promise<LibraryFile[]> {
  const rawSearch = filters.search?.trim().slice(0, 100) || null;
  const search = rawSearch ? escapeLikePattern(rawSearch) : null;
  const category = oneOf(filters.category, LIBRARY_CATEGORIES);
  return query<LibraryFile>(
    `SELECT ${METADATA}
     FROM "class_library_files" f
     LEFT JOIN "users" u ON u."id" = f."uploadedById"
     WHERE f."churchId" = $1 AND f."classId" = $2 AND f."deletedAt" IS NULL
       AND ($3::text IS NULL OR f."title" ILIKE '%' || $3 || '%' ESCAPE '\\'
            OR f."description" ILIKE '%' || $3 || '%' ESCAPE '\\'
            OR f."fileName" ILIKE '%' || $3 || '%' ESCAPE '\\')
       AND ($4::text IS NULL OR f."category" = $4)
     ORDER BY f."createdAt" DESC
     LIMIT 300`,
    [churchId, classId, search, category],
  );
}

export async function createClassLibraryFile(input: {
  churchId: string;
  classId: string;
  uploadedById: string;
  title: string;
  description?: string | null;
  category: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  content: Buffer;
}): Promise<{ file: LibraryFile } | { error: 'invalid_title' | 'invalid_description' | 'invalid_category' | 'class_not_found' }> {
  const title = requiredText(input.title, 'عنوان الملف', 180);
  if (!title) return { error: 'invalid_title' };
  const description = optionalText(input.description ?? '', 1000);
  if ((input.description ?? '').trim().length > 1000) return { error: 'invalid_description' };
  const category = oneOf(input.category, LIBRARY_CATEGORIES);
  if (!category) return { error: 'invalid_category' };

  const cls = await queryOne<{ id: string }>(
    `SELECT "id" FROM "classes"
     WHERE "id" = $1 AND "churchId" = $2 AND "deletedAt" IS NULL LIMIT 1`,
    [input.classId, input.churchId],
  );
  if (!cls) return { error: 'class_not_found' };

  const canUseR2 = isR2Configured() && (await hasLibraryStorageColumns());
  if (canUseR2) {
    const mediaCategory = mediaCategoryForLibraryCategory(category);
    const ext = extensionForMimeType(input.mimeType) ?? 'bin';
    const safeName = sanitizeOriginalFilename(input.fileName, 'file');
    const uploaded = await uploadMediaObject({
      churchId: input.churchId,
      category: mediaCategory,
      body: input.content,
      contentType: input.mimeType,
      ext,
      originalFileName: safeName,
      cacheControl: 'private, no-store',
    });

    const row = await queryOne<LibraryFile>(
      `WITH inserted AS (
         INSERT INTO "class_library_files"
           ("id", "churchId", "classId", "uploadedById", "title", "description", "category",
            "fileName", "mimeType", "sizeBytes", "content", "storageProvider", "storageKey", "sha256",
            "createdAt", "updatedAt")
         VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5, $6, $7, $8, $9, NULL, 'r2', $10, $11, now(), now())
         RETURNING *
       )
       SELECT ${METADATA}
       FROM inserted f
       LEFT JOIN "users" u ON u."id" = f."uploadedById"`,
      [
        input.churchId,
        input.classId,
        input.uploadedById,
        title,
        description,
        category,
        safeName,
        input.mimeType,
        input.sizeBytes,
        uploaded.key,
        uploaded.sha256,
      ],
    );
    if (!row) throw new Error('library_insert_failed');

    await recordMediaObject({
      churchId: input.churchId,
      objectKey: uploaded.key,
      category: mediaCategory,
      entityType: 'class_library_file',
      entityId: row.id,
      originalFileName: safeName,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      sha256: uploaded.sha256 || sha256HexBuffer(input.content),
      uploadedById: input.uploadedById,
    });

    return { file: row };
  }

  const row = await queryOne<LibraryFile>(
    `WITH inserted AS (
       INSERT INTO "class_library_files"
         ("id", "churchId", "classId", "uploadedById", "title", "description", "category",
          "fileName", "mimeType", "sizeBytes", "content", "createdAt", "updatedAt")
       VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now(), now())
       RETURNING *
     )
     SELECT ${METADATA}
     FROM inserted f
     LEFT JOIN "users" u ON u."id" = f."uploadedById"`,
    [
      input.churchId,
      input.classId,
      input.uploadedById,
      title,
      description,
      category,
      input.fileName,
      input.mimeType,
      input.sizeBytes,
      input.content,
    ],
  );
  if (!row) throw new Error('library_insert_failed');
  return { file: row };
}

export type AttachUploadedClassLibraryFileError =
  | 'invalid_title'
  | 'invalid_description'
  | 'invalid_category'
  | 'class_not_found'
  | 'storage_schema_missing'
  | 'invalid_object_key'
  | 'key_already_attached';

/**
 * Attach a presigned direct-to-R2 object that has already been verified by the
 * finalization route (existence, size, MIME, magic-byte signature, SHA-256) to
 * a class library row. Validates the object key belongs to the active tenant
 * and the correct media category prefix, is idempotent for retries of the same
 * upload, and refuses to reuse a key already attached to another class.
 */
export async function attachUploadedClassLibraryFile(input: {
  churchId: string;
  classId: string;
  uploadedById: string;
  title: string;
  description?: string | null;
  category: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
  sha256: string;
}): Promise<{ file: LibraryFile; reused: boolean } | { error: AttachUploadedClassLibraryFileError }> {
  let title: string;
  try {
    title = requiredText(input.title, 'عنوان الملف', 180);
  } catch {
    return { error: 'invalid_title' };
  }
  const description = optionalText(input.description ?? '', 1000);
  if (typeof input.description === 'string' && input.description.trim().length > 1000) {
    return { error: 'invalid_description' };
  }
  const category = oneOf(input.category, LIBRARY_CATEGORIES);
  if (!category) return { error: 'invalid_category' };

  const mediaCategory = mediaCategoryForLibraryCategory(category);
  let parsedKey: ParsedObjectKey;
  try {
    parsedKey = assertKeyBelongsToChurch(input.storageKey, input.churchId);
  } catch {
    return { error: 'invalid_object_key' };
  }
  if (parsedKey.category !== mediaCategory) {
    return { error: 'invalid_object_key' };
  }
  if (!(await hasLibraryStorageColumns())) {
    return { error: 'storage_schema_missing' };
  }

  const cls = await queryOne<{ id: string }>(
    `SELECT "id" FROM "classes"
     WHERE "id" = $1 AND "churchId" = $2 AND "deletedAt" IS NULL LIMIT 1`,
    [input.classId, input.churchId],
  );
  if (!cls) return { error: 'class_not_found' };

  const safeName = sanitizeOriginalFilename(input.fileName, 'file');
  const findExisting = async (): Promise<(LibraryFile & { classId: string }) | null> =>
    queryOne<LibraryFile & { classId: string }>(
      `SELECT ${METADATA}
       FROM "class_library_files" f
       LEFT JOIN "users" u ON u."id" = f."uploadedById"
       WHERE f."churchId" = $1 AND f."storageKey" = $2 AND f."deletedAt" IS NULL
       LIMIT 1`,
      [input.churchId, input.storageKey],
    );

  const existing = await findExisting();
  if (existing) {
    if (existing.classId === input.classId) {
      return { file: existing, reused: true };
    }
    return { error: 'key_already_attached' };
  }

  try {
    const row = await queryOne<LibraryFile>(
      `WITH inserted AS (
         INSERT INTO "class_library_files"
           ("id", "churchId", "classId", "uploadedById", "title", "description", "category",
            "fileName", "mimeType", "sizeBytes", "content", "storageProvider", "storageKey", "sha256",
            "createdAt", "updatedAt")
         VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5, $6, $7, $8, $9, NULL, 'r2', $10, $11, now(), now())
         RETURNING *
       )
       SELECT ${METADATA}
       FROM inserted f
       LEFT JOIN "users" u ON u."id" = f."uploadedById"`,
      [
        input.churchId,
        input.classId,
        input.uploadedById,
        title,
        description,
        category,
        safeName,
        input.mimeType,
        input.sizeBytes,
        input.storageKey,
        input.sha256,
      ],
    );
    if (!row) throw new Error('library_insert_failed');

    await recordMediaObject({
      churchId: input.churchId,
      objectKey: input.storageKey,
      category: mediaCategory,
      entityType: 'class_library_file',
      entityId: row.id,
      originalFileName: safeName,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      sha256: input.sha256,
      uploadedById: input.uploadedById,
    });
    return { file: row, reused: false };
  } catch (error) {
    if ((error as { code?: string } | null)?.code === '23505') {
      const raced = await findExisting();
      if (raced && raced.classId === input.classId) {
        return { file: raced, reused: true };
      }
      return { error: 'key_already_attached' };
    }
    throw error;
  }
}

export async function getClassLibraryFile(input: {
  churchId: string;
  classId: string;
  fileId: string;
}): Promise<{ file: LibraryFile; content: Buffer; storageProvider: 'r2' | 'neon' } | null> {
  const hasR2Cols = await hasLibraryStorageColumns();

  if (hasR2Cols) {
    const meta = await queryOne<
      LibraryFile & {
        storageProvider: string | null;
        storageKey: string | null;
      }
    >(
      `SELECT ${METADATA}, f."storageProvider", f."storageKey"
       FROM "class_library_files" f
       LEFT JOIN "users" u ON u."id" = f."uploadedById"
       WHERE f."id" = $1 AND f."churchId" = $2 AND f."classId" = $3
         AND f."deletedAt" IS NULL LIMIT 1`,
      [input.fileId, input.churchId, input.classId],
    );
    if (!meta) return null;

    if (meta.storageProvider === 'r2' && meta.storageKey) {
      assertKeyBelongsToChurch(meta.storageKey, input.churchId);
      const object = await getMediaObject({
        churchId: input.churchId,
        key: meta.storageKey,
      });
      if (!object) return null;
      return {
        file: meta,
        content: object.body,
        storageProvider: 'r2',
      };
    }

    const blobRow = await queryOne<{ content: Uint8Array | Buffer | null }>(
      `SELECT "content" FROM "class_library_files"
       WHERE "id" = $1 AND "churchId" = $2 AND "classId" = $3
         AND "deletedAt" IS NULL LIMIT 1`,
      [input.fileId, input.churchId, input.classId],
    );
    if (!blobRow?.content) return null;
    const content = Buffer.isBuffer(blobRow.content) ? blobRow.content : Buffer.from(blobRow.content);
    return { file: meta, content, storageProvider: 'neon' };
  }

  const row = await queryOne<LibraryFile & { content: Uint8Array | Buffer }>(
    `SELECT ${METADATA}, f."content"
     FROM "class_library_files" f
     LEFT JOIN "users" u ON u."id" = f."uploadedById"
     WHERE f."id" = $1 AND f."churchId" = $2 AND f."classId" = $3
       AND f."deletedAt" IS NULL LIMIT 1`,
    [input.fileId, input.churchId, input.classId],
  );
  if (!row) return null;
  const content = Buffer.isBuffer(row.content) ? row.content : Buffer.from(row.content);
  return { file: row, content, storageProvider: 'neon' };
}

/**
 * Mint a short-lived signed download URL for an R2-backed library file after
 * verifying class/church scope. Returns `null` for missing or legacy bytea files.
 */
export async function getClassLibrarySignedDownload(input: {
  churchId: string;
  classId: string;
  fileId: string;
  inline?: boolean;
}): Promise<{ file: LibraryFile; url: string; expiresInSeconds: number } | null> {
  if (!(await hasLibraryStorageColumns())) return null;
  const meta = await queryOne<
    LibraryFile & {
      storageProvider: string | null;
      storageKey: string | null;
    }
  >(
    `SELECT ${METADATA}, f."storageProvider", f."storageKey"
     FROM "class_library_files" f
     LEFT JOIN "users" u ON u."id" = f."uploadedById"
     WHERE f."id" = $1 AND f."churchId" = $2 AND f."classId" = $3
       AND f."deletedAt" IS NULL LIMIT 1`,
    [input.fileId, input.churchId, input.classId],
  );
  if (!meta || meta.storageProvider !== 'r2' || !meta.storageKey) return null;

  assertKeyBelongsToChurch(meta.storageKey, input.churchId);
  const signed = await getSignedDownloadUrl({
    churchId: input.churchId,
    key: meta.storageKey,
    fileName: meta.fileName,
    inline: input.inline,
    responseContentType: meta.mimeType,
  });
  return { file: meta, ...signed };
}

export async function softDeleteClassLibraryFile(input: {
  churchId: string;
  classId: string;
  fileId: string;
  uploadedById: string | null;
  canDeleteAny: boolean;
}): Promise<boolean> {
  const hasR2Cols = await hasLibraryStorageColumns();
  const returning = hasR2Cols ? '"id", "storageKey"' : '"id"';
  const rows = await query<{ id: string; storageKey?: string | null }>(
    `UPDATE "class_library_files"
     SET "deletedAt" = now(), "updatedAt" = now()
     WHERE "id" = $1 AND "churchId" = $2 AND "classId" = $3 AND "deletedAt" IS NULL
       AND ($4::boolean = true OR "uploadedById" = $5)
     RETURNING ${returning}`,
    [input.fileId, input.churchId, input.classId, input.canDeleteAny, input.uploadedById],
  );
  if (rows.length === 0) return false;
  if (rows[0].storageKey) {
    // Keep object bytes intact for soft-delete audit recovery; mark metadata row deleted.
    await softDeleteMediaObjectByKey(input.churchId, rows[0].storageKey);
  }
  return true;
}
