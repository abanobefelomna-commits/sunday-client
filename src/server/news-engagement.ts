import { queryOne } from './db';
import { getTenantContext } from './tenant/context';

/**
 * News likes/comments use the tables introduced by migration 019 and hardened
 * by migration 027. Probe the exact column shape once per tenant (short cache)
 * so a database with an incompatible or missing schema keeps serving the news
 * feed with zero engagement instead of failing.
 */
export const NEWS_COMMENT_MAX_LENGTH = 1000;

const SCHEMA_CACHE_TTL_MS = 60_000;
const schemaCache = new Map<string, { present: boolean; expiresAt: number }>();

export function invalidateNewsEngagementSchemaCache(churchId?: string): void {
  if (!churchId) {
    schemaCache.clear();
    return;
  }
  schemaCache.delete(churchId);
}

function tenantCacheKey(): string {
  try {
    return getTenantContext()?.churchId ?? 'default';
  } catch {
    return 'default';
  }
}

export async function supportsNewsEngagement(): Promise<boolean> {
  const key = tenantCacheKey();
  const cached = schemaCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.present;

  try {
    const row = await queryOne<{ likesColumns: number; commentColumns: number }>(
      `SELECT
         (
           SELECT COUNT(*)::int FROM information_schema.columns
           WHERE table_schema = current_schema()
             AND table_name = 'news_likes'
             AND column_name IN ('postId', 'userId')
         ) AS "likesColumns",
         (
           SELECT COUNT(*)::int FROM information_schema.columns
           WHERE table_schema = current_schema()
             AND table_name = 'news_comments'
             AND column_name IN ('id', 'postId', 'authorId', 'body', 'createdAt', 'updatedAt', 'deletedAt')
         ) AS "commentColumns"`,
    );
    const present = Number(row?.likesColumns) === 2 && Number(row?.commentColumns) === 7;
    schemaCache.set(key, { present, expiresAt: Date.now() + SCHEMA_CACHE_TTL_MS });
    return present;
  } catch {
    return false;
  }
}

export type CommentContentResult =
  | { ok: true; content: string }
  | { ok: false; code: 'EMPTY' | 'TOO_LONG' | 'INVALID'; message: string };

/**
 * Server-side validation for comment text. The database CHECK constraint is the
 * final guard; this gives the API a precise 400 message before touching it.
 */
export function validateCommentContent(value: unknown): CommentContentResult {
  if (typeof value !== 'string') {
    return { ok: false, code: 'INVALID', message: 'بيانات التعليق غير صالحة' };
  }
  if (value.includes('\u0000')) {
    return { ok: false, code: 'INVALID', message: 'بيانات التعليق غير صالحة' };
  }
  const content = value.trim();
  if (!content) {
    return { ok: false, code: 'EMPTY', message: 'اكتب نص التعليق أولاً' };
  }
  // Count Unicode code points to match PostgreSQL char_length().
  if (Array.from(content).length > NEWS_COMMENT_MAX_LENGTH) {
    return {
      ok: false,
      code: 'TOO_LONG',
      message: `التعليق أطول من الحد المسموح (${NEWS_COMMENT_MAX_LENGTH} حرف)`,
    };
  }
  return { ok: true, content };
}

export interface NewsEngagementAccess {
  privileged: boolean;
  permissions?: string[];
}

/**
 * Comment moderation follows the news post rules: the comment owner, a
 * privileged account (admin/priest), a news.write moderator, or the author of
 * the post the comment belongs to.
 */
export function canModerateNewsEngagement(
  access: NewsEngagementAccess,
  userId: string,
  postAuthorId: string | null,
): boolean {
  return (
    access.privileged ||
    access.permissions?.includes('news.write') === true ||
    (postAuthorId !== null && postAuthorId === userId)
  );
}
