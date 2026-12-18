# Backup & Restore Runbook

This runbook covers the central platform database and per-tenant church
databases (Neon Postgres). Commands never print connection strings or secrets.

## Golden rules

- Take a verified backup/snapshot **before** any schema change.
- Migrations are additive and idempotent (`CREATE ... IF NOT EXISTS`,
  `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`). Never run destructive SQL
  against production.
- Integration tests must run against a dedicated test branch/database with
  `RUN_INTEGRATION=1`; the helpers refuse production-looking targets.
- Platform migrations are applied from the owner's machine with
  `PLATFORM_DATABASE_URL` pointing at the platform project only.

## What to back up

| Store | Where | Notes |
| --- | --- | --- |
| Platform database | `PLATFORM_DATABASE_URL` | churches, creation codes, memberships index, super admin credentials, `rate_limit_buckets`, pending registrations |
| Church tenant databases | `tenant_connections.connectionString` (encrypted) deriven from `TENANT_ENCRYPTION_KEY` | one database per church |
| Environment variables | Vercel project settings | `JWT_SECRET`, `PLATFORM_JWT_SECRET`, `TENANT_ENCRYPTION_KEY`, `TENANT_ADMIN_DATABASE_URL`, `RESEND_API_KEY`, `SUPER_ADMIN_TOTP_SECRET`, etc. Store in a password manager |
| Super Admin TOTP secret | secret manager | losing it locks the control plane until the env var is restored |

## Backup (Neon)

1. For each Neon project (platform + each active church), create a branch or
   snapshot from the current main branch before migrating, e.g. via the Neon
   console or CLI:
   - Neon console → Project → Branches → **Create branch** from `main`
     named `backup-YYYYMMDD`.
   - Neon retains point-in-time restore history for the project retention
     window; confirm it covers at least 7 days.
2. Export logical backups when a portable copy is required:
   ```bash
   pg_dump "$PLATFORM_DATABASE_URL" --format=custom --no-owner --no-privileges \
     --file "platform-$(date +%Y%m%d).dump"
   ```
   Repeat per tenant using that church's connection string (never paste it
   into tickets or logs).
3. Verify the backup is readable by listing its table of contents:
   ```bash
   pg_restore --list platform-YYYYMMDD.dump | head
   ```

## Migration order (owner-run)

1. Back up the platform database (above).
2. Apply platform migrations idempotently, then verify:
   ```bash
   npm run db:migrate:platform
   npm run db:check:platform
   ```
   Recent migrations included here: `017_rate_limits`, `018_pending_church_registrations`,
   `019_super_admin_totp`.
3. Back up a tenant database before applying new tenant migrations
   (`025_login_attempts.sql` and any pending `db/tenant/` files). Apply to one
   church first and verify login/registration before rolling out to the rest.
4. Deploy the application only after the platform schema check passes.

## Restore

### Restore a Neon branch to a previous point in time

1. In the Neon console, create a new branch from the desired timestamp/LSN or
   from the backup branch.
2. Validate data on the restored branch (platform: `npm run db:check:platform`
   with `PLATFORM_DATABASE_URL` pointed at the restored branch; tenant: open
   the app against a preview environment linked to that branch).
3. Promote/reattach the restored branch as the primary only after validation.

### Restore from a `pg_dump` archive

```bash
createdb "$RESTORE_TARGET_DATABASE_URL"
pg_restore --no-owner --no-privileges --dbname "$RESTORE_TARGET_DATABASE_URL" \
  platform-YYYYMMDD.dump
```
Then run `npm run db:check:platform` against the restored database before
switching traffic.

## Application rollback

- Vercel: promote the previous production deployment (Instant Rollback).
- Schema migrations are additive, so the previous app version keeps working
  against the newer schema.
- If a migration introduced a new required table and the app is rolled back,
  `npm run db:check:platform` may report the missing table only for the newer
  version; do not drop the table.

## Incident checklist

- [ ] Rotate affected secrets (`JWT_SECRET`, `PLATFORM_JWT_SECRET`,
      `TENANT_ENCRYPTION_KEY` rotation requires re-encrypting
      `tenant_connections` first, `SUPER_ADMIN_TOTP_SECRET`, `RESEND_API_KEY`).
- [ ] Revoke all Super Admin sessions (`revokeAllSuperAdminSessions`) or use
      the offline recovery script.
- [ ] Review `platform_audit_logs`, `audit_logs` and `super_admin_auth_attempts`.
- [ ] Confirm `GET /api/version` and a synthetic test login after recovery.
