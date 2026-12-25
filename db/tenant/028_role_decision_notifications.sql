-- =============================================================================
-- Migration 028: role decision notifications
--
-- Lets the platform tell a member that a request for the administrator or priest
-- role was approved or rejected. It only widens the allowed notification types:
-- no row is changed or deleted. Additive and idempotent.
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
    'news_published',
    'video_post_published',
    'church_announcement',
    'synaxarium_daily',
    'news_post_class',
    'news_comment_new',
    'news_report_new',
    'role_decision'
  ));

INSERT INTO "tenant_migrations" ("name") VALUES ('028_role_decision_notifications')
ON CONFLICT ("name") DO NOTHING;
