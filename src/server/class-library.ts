import { query, queryOne } from './db';
import { optionalText, requiredText, oneOf } from './validation';
import { escapeLikePattern } from './sql';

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

export async function getClassLibraryFile(input: {
  churchId: string;
  classId: string;
  fileId: string;
}): Promise<{ file: LibraryFile; content: Buffer } | null> {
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
  return { file: row, content };
}

export async function softDeleteClassLibraryFile(input: {
  churchId: string;
  classId: string;
  fileId: string;
  uploadedById: string | null;
  canDeleteAny: boolean;
}): Promise<boolean> {
  const rows = await query<{ id: string }>(
    `UPDATE "class_library_files"
     SET "deletedAt" = now(), "updatedAt" = now()
     WHERE "id" = $1 AND "churchId" = $2 AND "classId" = $3 AND "deletedAt" IS NULL
       AND ($4::boolean = true OR "uploadedById" = $5)
     RETURNING "id"`,
    [input.fileId, input.churchId, input.classId, input.canDeleteAny, input.uploadedById],
  );
  return rows.length > 0;
}
