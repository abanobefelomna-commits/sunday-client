-- =============================================================================
-- Migration 017: In-app notifications for published news/announcements
-- Additive and idempotent. NOT executed by the implementation task; apply it
-- through the normal tenant migration pipeline only after explicit approval.
-- =============================================================================

ALTER TABLE "notifications" DROP CONSTRAINT IF EXISTS "notifications_type_check";
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_type_check"
  CHECK ("type" IN (
    'follow_up_assigned',
    'follow_up_overdue',
    'follow_up_completed',
    'attendance_alert',
    'church_code',
    'class_problem_new',
    'news_published'
  ));

INSERT INTO "tenant_migrations" ("name") VALUES ('017_news_notifications')
ON CONFLICT ("name") DO NOTHING;
