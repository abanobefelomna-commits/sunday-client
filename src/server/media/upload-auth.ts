import { canWriteClass, type AccessContext } from '../access.ts';
import { queryOne } from '../db.ts';
import { isUuid } from '../validation.ts';
import { isValidMediaCategory, type MediaCategory } from './keys.ts';

/**
 * Categories that attach media to a specific class and therefore require both
 * class-write authorization and an existing, active class in the verified tenant.
 */
export const CLASS_SCOPED_MEDIA_CATEGORIES = new Set<MediaCategory>([
  'classes',
  'children',
  'lessons',
  'documents',
]);

export type MediaUploadAuthFailureCode =
  | 'CLASS_ID_REQUIRED'
  | 'CLASS_FORBIDDEN'
  | 'CLASS_NOT_FOUND'
  | 'FORBIDDEN';

export type MediaUploadAuthResult =
  | { allowed: true; requiresActiveClass: boolean }
  | { allowed: false; code: MediaUploadAuthFailureCode; message: string };

/**
 * Pure category-scoped authorization. Every media category is handled
 * explicitly; there is no silent fallthrough for a newly added category.
 */
export function authorizeMediaCategory(
  access: AccessContext,
  category: MediaCategory,
  classId: string | null | undefined,
): MediaUploadAuthResult {
  if (!isValidMediaCategory(category)) {
    return {
      allowed: false,
      code: 'FORBIDDEN',
      message: 'تصنيف الوسائط غير مدعوم',
    };
  }

  if (CLASS_SCOPED_MEDIA_CATEGORIES.has(category)) {
    if (!classId || !isUuid(classId)) {
      return {
        allowed: false,
        code: 'CLASS_ID_REQUIRED',
        message: 'معرّف الفصل مطلوب لهذا التصنيف',
      };
    }
    if (!canWriteClass(access, classId)) {
      return {
        allowed: false,
        code: 'CLASS_FORBIDDEN',
        message: 'ليس لديك صلاحية الرفع لهذا الفصل',
      };
    }
    return { allowed: true, requiresActiveClass: true };
  }

  const permissions = access.permissions ?? [];

  if (category === 'news' || category === 'videos') {
    const allowed = access.privileged || permissions.includes('news.write');
    if (!allowed) {
      return {
        allowed: false,
        code: 'FORBIDDEN',
        message: 'ليس لديك صلاحية رفع وسائط الأخبار',
      };
    }
    return { allowed: true, requiresActiveClass: false };
  }

  if (category === 'avatars') {
    const allowed =
      access.privileged ||
      permissions.includes('users.write') ||
      permissions.includes('servants.write');
    if (!allowed) {
      return {
        allowed: false,
        code: 'FORBIDDEN',
        message: 'ليس لديك صلاحية رفع الصور الرمزية',
      };
    }
    return { allowed: true, requiresActiveClass: false };
  }

  return {
    allowed: false,
    code: 'FORBIDDEN',
    message: 'تصنيف الوسائط غير مدعوم',
  };
}

/** Verify the class exists, belongs to the active tenant, and is not deleted. */
export async function isActiveTenantClass(churchId: string, classId: string): Promise<boolean> {
  if (!isUuid(classId)) return false;
  const row = await queryOne<{ id: string }>(
    `SELECT "id" FROM "classes"
     WHERE "id" = $1 AND "churchId" = $2 AND "deletedAt" IS NULL
     LIMIT 1`,
    [classId, churchId],
  );
  return Boolean(row);
}

export async function authorizeMediaUpload(input: {
  access: AccessContext;
  category: MediaCategory;
  classId: string | null | undefined;
  churchId: string;
  isClassActive?: (churchId: string, classId: string) => Promise<boolean>;
}): Promise<MediaUploadAuthResult> {
  const categoryResult = authorizeMediaCategory(input.access, input.category, input.classId);
  if (!categoryResult.allowed || !categoryResult.requiresActiveClass) {
    return categoryResult;
  }

  const classId = input.classId as string;
  const checkClass = input.isClassActive ?? isActiveTenantClass;
  const active = await checkClass(input.churchId, classId);
  if (!active) {
    return {
      allowed: false,
      code: 'CLASS_NOT_FOUND',
      message: 'الفصل غير موجود',
    };
  }
  return categoryResult;
}
