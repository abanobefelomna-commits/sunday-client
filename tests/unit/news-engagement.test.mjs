import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  NEWS_COMMENT_MAX_LENGTH,
  canModerateNewsEngagement,
  validateCommentContent,
} from '../../src/server/news-engagement.ts';

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

const likeRoute = read('app/api/news/[id]/like/route.ts');
const commentsRoute = read('app/api/news/[id]/comments/route.ts');
const deleteCommentRoute = read('app/api/news/[id]/comments/[commentId]/route.ts');
const newsListRoute = read('app/api/news/route.ts');
const newsItemRoute = read('app/api/news/[id]/route.ts');
const migration = read('db/tenant/027_news_engagement.sql');
const migrateScript = read('scripts/migrate-tenant.mjs');
const feed = read('app/components/NewsFeed.tsx');
const api = read('app/lib/api.ts');
const i18n = read('app/lib/app-i18n.ts');

test('comment validation rejects empty, non-string, NUL, and overlong content', () => {
  assert.equal(NEWS_COMMENT_MAX_LENGTH, 1000);

  assert.equal(validateCommentContent('  hello  ').ok, true);
  assert.equal(validateCommentContent('  hello  ').content, 'hello');

  for (const invalid of ['', '   ', '\n\t ', null, undefined, 42, {}, [], 'bad\u0000text']) {
    assert.equal(validateCommentContent(invalid).ok, false, `expected ${JSON.stringify(invalid)} to be rejected`);
  }
  assert.equal(validateCommentContent('').code, 'EMPTY');
  assert.equal(validateCommentContent(null).code, 'INVALID');
  assert.equal(validateCommentContent('bad\u0000text').code, 'INVALID');

  // Length is measured in Unicode code points, matching PostgreSQL char_length().
  const maxAscii = 'a'.repeat(1000);
  assert.equal(validateCommentContent(maxAscii).ok, true);
  assert.equal(validateCommentContent(`${maxAscii}a`).ok, false);
  assert.equal(validateCommentContent(`${maxAscii}a`).code, 'TOO_LONG');
  assert.equal(validateCommentContent('😀'.repeat(1000)).ok, true);
  assert.equal(validateCommentContent('😀'.repeat(1001)).ok, false);
});

test('comment moderation covers privileged accounts, news writers, and post authors', () => {
  assert.equal(canModerateNewsEngagement({ privileged: true }, 'u1', null), true);
  assert.equal(
    canModerateNewsEngagement({ privileged: false, permissions: ['news.write'] }, 'u1', 'author'),
    true,
  );
  assert.equal(canModerateNewsEngagement({ privileged: false, permissions: [] }, 'u1', 'u1'), true);
  assert.equal(canModerateNewsEngagement({ privileged: false, permissions: [] }, 'u1', 'u2'), false);
  assert.equal(canModerateNewsEngagement({ privileged: false, permissions: [] }, 'u1', null), false);
});

test('like endpoint is authenticated, idempotent, and derives the count from real rows', () => {
  assert.match(likeRoute, /const auth = await getAuthUser\(req\)/);
  assert.match(likeRoute, /if \(!auth\) return unauthorized/);
  // The actor always comes from the session, never from the request body.
  assert.match(likeRoute, /auth\.sub/);
  assert.doesNotMatch(likeRoute, /body\.userId|userId\s*=\s*body/);

  assert.match(likeRoute, /ON CONFLICT \("postId", "userId"\) DO NOTHING/);
  assert.match(likeRoute, /DELETE FROM "news_likes" WHERE "postId" = \$1 AND "userId" = \$2/);
  assert.match(likeRoute, /SELECT COUNT\(\*\)::int AS "count" FROM "news_likes" WHERE "postId" = \$1/);
  assert.match(likeRoute, /return jsonResponse\(\{ liked: true, likesCount \}\)/);
  assert.match(likeRoute, /return jsonResponse\(\{ liked: false, likesCount \}\)/);
  assert.match(likeRoute, /export const POST = withTenant\(POSTHandler\)/);
  assert.match(likeRoute, /export const DELETE = withTenant\(DELETEHandler\)/);
  assert.match(likeRoute, /supportsNewsEngagement\(\)/);
  assert.match(likeRoute, /NEWS_ENGAGEMENT_MIGRATION_REQUIRED/);
});

test('comments endpoints validate, paginate oldest-first, and authorize deletes', () => {
  assert.match(commentsRoute, /const auth = await getAuthUser\(req\)/);
  assert.match(commentsRoute, /if \(!auth\) return unauthorized/);
  assert.match(commentsRoute, /const validation = validateCommentContent\(\(body as \{ content\?: unknown \}\)\.content\)/);
  assert.match(commentsRoute, /if \(!validation\.ok\) return badRequest\(validation\.message, validation\.code\)/);
  assert.match(commentsRoute, /\[id, auth\.sub, validation\.content\]/);
  assert.match(commentsRoute, /ORDER BY c\."createdAt" ASC, c\."id" ASC/);
  assert.match(commentsRoute, /LIMIT \$2 OFFSET \$3/);
  assert.match(commentsRoute, /COUNT\(\*\) OVER\(\)::int AS "totalCount"/);
  assert.match(commentsRoute, /const MAX_COMMENT_PAGE_SIZE = 50/);
  assert.match(commentsRoute, /LEFT JOIN "users" u ON u\."id" = c\."authorId"/);
  assert.match(commentsRoute, /WHERE c\."postId" = \$1 AND c\."deletedAt" IS NULL/);
  assert.match(commentsRoute, /INSERT INTO "news_comments" \("id", "postId", "authorId", "body", "createdAt", "updatedAt"\)/);
  assert.match(commentsRoute, /\{ comment: serializeComment\(row, true\), commentsCount \},\s*201/);

  assert.match(deleteCommentRoute, /const auth = await getAuthUser\(req\)/);
  assert.match(deleteCommentRoute, /if \(!auth\) return unauthorized/);
  assert.match(
    deleteCommentRoute,
    /existing\.userId === auth\.sub \|\|\s*canModerateNewsEngagement\(access, auth\.sub, existing\.postAuthorId\)/,
  );
  assert.match(deleteCommentRoute, /if \(!allowed\) return forbidden/);
  assert.match(deleteCommentRoute, /WHERE c\."id" = \$1 AND c\."postId" = \$2 AND c\."deletedAt" IS NULL/);
  assert.match(deleteCommentRoute, /UPDATE "news_comments"\s+SET "deletedAt" = now\(\), "updatedAt" = now\(\)\s+WHERE "id" = \$1 AND "postId" = \$2 AND "deletedAt" IS NULL/);
  assert.match(deleteCommentRoute, /deletedId: commentId/);
  assert.match(deleteCommentRoute, /commentsCount: Number\(countRow\?\.count\) \|\| 0/);
});

test('news queries return real counts and likedByMe only when migration 027 exists', () => {
  for (const [name, source] of [
    ['list', newsListRoute],
    ['item', newsItemRoute],
  ]) {
    assert.match(source, /supportsNewsEngagement\(\)/, `${name} must probe migration 027`);
    assert.match(source, /SELECT COUNT\(\*\)::int FROM "news_likes"/, `${name} likes count`);
    assert.match(source, /SELECT COUNT\(\*\)::int FROM "news_comments"/, `${name} comments count`);
    assert.match(source, /FROM "news_likes" nl\s+WHERE nl\."postId" = n\."id" AND nl\."userId" = \$\d+::uuid/, `${name} likedByMe`);
    assert.match(source, /nc\."deletedAt" IS NULL/, `${name} skips deleted comments`);
    assert.match(source, /0::int AS "likesCount"/, `${name} fallback`);
    assert.match(source, /false AS "likedByMe"/, `${name} fallback`);
  }
});

test('migration 027 matches the 019 engagement schema, is additive, and is registered', () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS "news_likes"/);
  assert.match(migration, /"postId" uuid NOT NULL REFERENCES "news"\("id"\) ON DELETE CASCADE/);
  assert.match(migration, /"userId" uuid NOT NULL REFERENCES "users"\("id"\) ON DELETE CASCADE/);
  assert.match(migration, /PRIMARY KEY \("postId", "userId"\)/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS "news_comments"/);
  assert.match(migration, /"authorId" uuid NOT NULL REFERENCES "users"\("id"\) ON DELETE CASCADE/);
  assert.match(migration, /"deletedAt" timestamptz/);
  assert.match(migration, /CHECK \(char_length\(trim\("body"\)\) BETWEEN 1 AND 2000\)/);
  for (const index of [
    'IDX_news_likes_user',
    'IDX_news_comments_post',
    'IDX_news_comments_author',
  ]) {
    assert.match(migration, new RegExp(`CREATE INDEX IF NOT EXISTS "${index}"`));
  }
  assert.match(migration, /VALUES \('027_news_engagement'\)/);
  assert.match(migration, /ON CONFLICT \("name"\) DO NOTHING/);
  // Nothing is seeded and no existing data is touched.
  assert.doesNotMatch(migration, /INSERT INTO "news_likes"/);
  assert.doesNotMatch(migration, /INSERT INTO "news_comments"/);
  assert.doesNotMatch(migration, /\b(DROP|TRUNCATE|DELETE\s+FROM)\b/i);

  assert.match(migrateScript, /'027_news_engagement'/);
  assert.match(migrateScript, /to_regclass\('public\.news_likes'\)/);
  assert.match(migrateScript, /IDX_news_comments_author/);
});

test('news feed uses server-backed likes and comments with optimistic rollback', () => {
  // No decorative or local-only state remains.
  assert.doesNotMatch(feed, /isPinned \? 5 : 2/);
  assert.doesNotMatch(feed, /\blikedPosts\b/);
  assert.doesNotMatch(feed, /\bcommentsMap\b/);
  assert.doesNotMatch(feed, /\bnewCommentText\b/);
  assert.doesNotMatch(feed, /postComments\.length/);

  assert.match(feed, /likeNews\(item\.id\)/);
  assert.match(feed, /unlikeNews\(item\.id\)/);
  assert.match(feed, /createNewsComment\(postId, content\)/);
  assert.match(feed, /deleteNewsComment\(postId, comment\.id\)/);
  assert.match(feed, /getNewsComments\(postId, page, COMMENT_PAGE_SIZE\)/);
  assert.match(feed, /likesCount: item\.likesCount \?\? 0/);
  assert.match(feed, /commentsCount: item\.commentsCount \?\? 0/);
  assert.match(feed, /likedByMe: Boolean\(item\.likedByMe\)/);

  // One request per post at a time; duplicate submits/deletes are ignored.
  assert.match(feed, /pendingLikesRef\.current\.has\(item\.id\)/);
  assert.match(feed, /postingCommentsRef\.current\.has\(postId\)/);
  assert.match(feed, /deletingCommentsRef\.current\.has\(comment\.id\)/);

  // Optimistic state is restored from the captured previous value on failure.
  assert.match(feed, /likedByMe: previous\.likedByMe/);
  assert.match(feed, /likesCount: previous\.likesCount/);
  assert.match(feed, /commentsCount: previousEngagement\.commentsCount/);

  // Accessibility and pagination controls.
  assert.match(feed, /aria-pressed=\{isLiked\}/);
  assert.match(feed, /aria-expanded=\{activeCommentPostId === item\.id\}/);
  assert.match(feed, /const COMMENT_PAGE_SIZE = 20/);
  assert.match(feed, /maxLength=\{NEWS_COMMENT_MAX_LENGTH\}/);
  assert.match(feed, /thread\.page < thread\.totalPages/);
  assert.match(feed, /comment\.canDelete/);

  assert.match(api, /export async function likeNews/);
  assert.match(api, /export async function unlikeNews/);
  assert.match(api, /export async function getNewsComments/);
  assert.match(api, /export async function createNewsComment/);
  assert.match(api, /export async function deleteNewsComment/);

  for (const key of [
    'news.noReactions',
    'news.likeError',
    'news.commentRequired',
    'news.commentTooLong',
    'news.commentsLoadError',
    'news.commentsLoadMore',
    'news.commentSending',
    'news.commentDeleted',
    'news.commentDeleteError',
    'news.deleteComment',
  ]) {
    const matches = i18n.split(`"${key}":`).length - 1;
    assert.equal(matches, 2, `${key} must exist in both Arabic and English`);
  }
});
