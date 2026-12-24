-- =============================================================================
-- Migration 027: real likes and comments on news posts
--
-- Migration 019 already introduced the "news_likes" and "news_comments" tables
-- with the canonical columns ("postId", "authorId", "body", "deletedAt"). This
-- migration makes sure every tenant has that engagement schema and the indexes
-- needed by the server-backed like/comment endpoints, without changing or
-- deleting any existing post, like or comment.
--
--   * "news_likes"    one row per (post, member). The composite primary key
--                     makes a double tap or a retried request idempotent: a
--                     member can like a post at most once.
--   * "news_comments" one row per comment, soft-deleted through "deletedAt" so
--                     owners and moderators can remove a comment without
--                     losing its audit trail.
--
-- Safety rules (this file is additive and idempotent):
--   * No existing news post, user, like, comment or notification row is
--     changed or deleted.
--   * Deleting a post removes its likes and comments (ON DELETE CASCADE);
--     deleting a member removes only that member's likes and comments.
--   * Nothing is seeded: a new post starts with zero likes and zero comments.
--
-- Requires the baseline "news" and "users" tables.
-- =============================================================================

CREATE TABLE IF NOT EXISTS "news_likes" (
  "postId" uuid NOT NULL REFERENCES "news"("id") ON DELETE CASCADE,
  "userId" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("postId", "userId")
);

-- "Which posts did this member like" and member clean-up.
CREATE INDEX IF NOT EXISTS "IDX_news_likes_user"
  ON "news_likes" ("userId", "postId");

CREATE TABLE IF NOT EXISTS "news_comments" (
  "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  "postId" uuid NOT NULL REFERENCES "news"("id") ON DELETE CASCADE,
  "authorId" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "body" text NOT NULL CHECK (char_length(trim("body")) BETWEEN 1 AND 2000),
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  "deletedAt" timestamptz
);

-- Comments are always read oldest-first for one post, skipping deleted rows.
CREATE INDEX IF NOT EXISTS "IDX_news_comments_post"
  ON "news_comments" ("postId", "createdAt" ASC)
  WHERE "deletedAt" IS NULL;

-- Author lookup for moderation and account clean-up.
CREATE INDEX IF NOT EXISTS "IDX_news_comments_author"
  ON "news_comments" ("authorId", "createdAt" DESC)
  WHERE "deletedAt" IS NULL;

INSERT INTO "tenant_migrations" ("name") VALUES ('027_news_engagement')
ON CONFLICT ("name") DO NOTHING;
