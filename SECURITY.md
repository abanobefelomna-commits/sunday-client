# Security Notes

**Status:** Hardened Next.js application code; the owner must still apply the platform migrations (`018`, `019`) and configure the production environment before deploying.

## Round 2 hardening (current)

- **Request identity & origin**: one `getRequestIpOrNull` implementation prefers `x-vercel-forwarded-for`, then `x-real-ip`, then the last `x-forwarded-for` hop. Same-origin checks reject `sec-fetch-site: cross-site` requests even when `Origin` is absent. Cookie decoding never throws on malformed percent-encoding.
- **Auth & authorization**: login rate limits are durable and layered (IP, account identifier, global); password timing is equalized for unknown accounts; multi-church membership ambiguity returns 409 instead of guessing; access-context cache is invalidated on every membership/role/class mutation route.
- **Public registration**: requires email ownership before consuming a creation code or creating a church (see `db/platform/018_pending_church_registrations.sql`); durable per-IP, per-email, per-phone and global limits; optional Turnstile CAPTCHA; success/error responses are strictly allowlisted.
- **Super Admin**: password-only sign-in (Argon2id, durable brute-force limits, same-origin checks, HttpOnly revocable sessions, audit entries without the password), a one-time bootstrap that is disabled unless `SUPER_ADMIN_BOOTSTRAP_SECRET` is configured and can never create a second account, optional sign-in alert email, and verification/status gating (`CHURCH_NOT_PROVISIONED`). The former TOTP step was removed for the Super Admin only.
- **API responses**: error helpers in `src/server/middleware.ts` now send `Cache-Control: no-store` like successful responses, so a 401/403/404 is never reused after login or a church switch.
- **Password recovery**: codes are generated/mailed after the response via `after()` so timing reveals nothing; per-account durable cap (3/hour).
- **Uploads**: magic-byte sniffing accepts only JPEG/PNG/WebP images; Office documents (`.docx`/`.pptx`) must be intact ZIP/OOXML packages containing `[Content_Types].xml` and the main document part; SVG is rejected.
- **Headers**: `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`, strict `Permissions-Policy`, and a CSP that only adds Cloudflare Turnstile (`challenges.cloudflare.com`) to `script-src`/`frame-src`.
- **Logging**: route/server `console.error`/`console.warn` calls emit only error class names, never messages or raw objects that may contain SQL, URLs or tokens.
- **Operations**: `docs/ops/BACKUP_RESTORE.md`, `.github/workflows/ci.yml`, `.github/dependabot.yml`, and production-refusing integration test helpers (`tests/helpers/env.mjs`).

## Previously documented safeguards

- Public data actions use an allowlisted Next proxy; arbitrary paths and methods are rejected.
- Search length is bounded, JSON request bodies are limited to 64 KB, and writes without a JSON content type are rejected.
- Public proxy errors are replaced with generic codes. Successful responses are rebuilt from allowlisted church, provisioning, join, and Preview fields; unexpected fields such as database URLs, children, membership data, and debug details are discarded.
- The provisioning page no longer displays arbitrary upstream error text.
- Preview configuration no longer derives an official date from the system clock. Missing or inconsistent dates remain unconfigured, keep core Preview access free, and prevent new-tenant database creation until the official two-year period is set.
- The landing product preview contains synthetic presentation data only. The public directory does not fabricate churches.

These protections do not replace validation, authorization, audit logging, and rate limiting in the Nest API. The proxy does not make registration, provisioning, lookup, or membership requests operational.

## Required platform controls before release

- Preserve the existing Argon2 and refresh-token behavior; test password reset, OTP, refresh, logout, cookie flags, and expiry before changing auth routes.
- Use distinct platform-admin and church-member authentication/authorization. A platform admin is not automatically a church admin.
- Bind each authenticated session and refresh token to a verified identity and tenant membership. Ignore client-provided tenant identifiers for authorization.
- Keep tenant database credentials encrypted at rest and restrict the provisioning database role to the exact operations required.
- Rate-limit public registration, directory search, code lookup, and join submission in the API. Add bounded validation and duplicate-request/idempotency controls.
- Store only hashed/verified church lookup codes where practical; rotate/revoke with an audit actor and timestamp. A code only identifies a church for a pending request.
- Create membership and grant tenant roles only after an authorized church administrator approves a pending request. Prevent self-approval and requester role selection.
- Do not reveal raw SQL errors, connection strings, passwords, tokens, or child information in responses or logs.
- Use encrypted, access-restricted backups for child data; never use real child/member records in public demonstrations.
- Keep payment collection disabled in Preview. Do not configure a live payment provider without explicit approval.

## Sensitive configuration

Environment variable names are documented in `ENVIRONMENT_VARIABLES.md`; this repository documentation intentionally contains no values. Never paste `.env` contents, database URLs, tokens, or private church codes into issues, logs, or public screenshots.

## Current security verification

The public response sanitizer has unit tests for directory-field filtering, provisioning token shape, provisioning error redaction, join state, and Preview allowlisting. Full cross-tenant authorization, API security, and end-to-end approval tests remain pending because the canonical Nest platform endpoints are not implemented.
