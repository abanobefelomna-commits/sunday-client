# Environment Variables

This file lists names only; it contains no secret values. The actual deployment values must be stored in an approved secret manager and must not be committed.

## Frontend and public API routing

| Name | Use |
|---|---|
| `NEXT_PUBLIC_API_URL` | Existing browser/API base and current fallback for the public proxy. It is public configuration, not a credential. |
| `NEST_API_URL` | Server-side Nest API base used by `/api/public/*`; the proxy appends `/api/public`. |
| `NEXT_PUBLIC_APP_URL`, `APP_BASE_URL` | Public application origin used to build absolute links, including password reset. `APP_BASE_URL` wins; set one of them in production. |

## PostgreSQL and provisioning references

Names currently referenced in the working tree include `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `PLATFORM_DATABASE_URL`, `PLATFORM_DATABASE_URL_UNPOOLED`, `TENANT_DATABASE_URL`, `TENANT_ADMIN_DATABASE_URL`, and API host-based fields `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASS`, `DB_PASSWORD`, `DB_NAME`, and `DB_SYNCHRONIZE`.

### Platform database (required in production)

`PLATFORM_DATABASE_URL` is mandatory in production and must point to the dedicated platform database (for example `sunday_platform`), not to the tenant database. The application no longer falls back to `DATABASE_URL`: a missing URL, an invalid URL, or one that resolves to the same PostgreSQL database as `DATABASE_URL` fails closed. Tenant routes then return HTTP 503 `PLATFORM_CONFIGURATION_ERROR` instead of a misleading `42P01`/empty 500.

- Verify configuration before deploying: `npm run db:verify:platform` (read-only; add `-- --deep` to check tenant identity rows).
- Check applied platform migrations: `npm run db:check:platform`.
- Apply platform migrations (additive, uses `PLATFORM_DATABASE_URL` only): `npm run db:migrate:platform`.
- `ALLOW_SHARED_PLATFORM_DATABASE=true` is a development-only escape hatch. It is rejected in production and must not be configured there.
- `TENANT_SECRET_KEY` must remain stable across deployments: it decrypts the tenant URLs already stored in `tenant_connections`. Rotating it without `scripts/rotate-tenant-secret.mjs` makes existing churches unresolvable.

The platform helpers also reference `TENANT_PROVISIONING_PROVIDER`, `PLATFORM_ROOT_DOMAIN`, `NEON_API_KEY`, `NEON_ORG_ID`, and `NEON_REGION_ID`. These references are part of pre-existing Next-side work and are not a finalized Nest deployment contract.

## Authentication and notifications

Secret/configuration names referenced include `JWT_SECRET`, `PLATFORM_JWT_SECRET`, `OTP_SECRET`, `TENANT_SECRET_KEY`, `JWT_EXPIRES_SECONDS`, `PLATFORM_JWT_EXPIRES_SECONDS`, `REFRESH_TTL_DAYS`, `PLATFORM_REFRESH_TTL_DAYS`, `OTP_TTL_MINUTES`, and `OTP_MAX_ATTEMPTS`. Email delivery uses the server-only `RESEND_API_KEY` and `RESEND_FROM_EMAIL`. The API README also references `CORS_ORIGINS`.

## Preview settings

The current Next-side Preview helper references `PLATFORM_MODE`, `PLATFORM_LAUNCH_DATE`, `PREVIEW_START_DATE`, and `PREVIEW_END_DATE`. The platform seed leaves these dates unset; a missing setting now remains explicitly unconfigured instead of falling back to the current date. Tenant provisioning stays inactive until the official launch date and matching two-year period are configured. Core Preview access remains free while the program is unconfigured. These values are not yet controlled through a verified platform-admin API. The required central configuration also includes `SUBSCRIPTIONS_ENABLED` and `PAYMENTS_ENABLED`; keep both false until a separately approved paid launch.

## Firebase services

Firebase Authentication is not used for member registration, login, password checks, email verification, or session creation. Those flows use Next.js route handlers and the existing per-church PostgreSQL users. The Firebase Web SDK remains only for optional push notifications and App Check; existing Firebase configuration values are left untouched.

The public Web App config for project `sunday-school-5e9b2` supports those Firebase services: `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID`, `NEXT_PUBLIC_FIREBASE_APP_ID`, and optionally `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID` / `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET`.

Server-only Admin credentials, never prefixed with `NEXT_PUBLIC_`: `FIREBASE_SERVICE_ACCOUNT_JSON` (full or base64 service-account JSON) or the split `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY`. They are used only for push messaging and App Check. The historical `users.firebaseUid` column is retained as inert metadata; no sign-in or session path reads it.

## Email verification is disabled; delivery is reserved for recovery and notifications

Resend integration code, `RESEND_API_KEY`, and the existing mail templates are kept intact. Delivery is controlled by one switch:

```
EMAIL_DELIVERY_ENABLED=false   # current: password-reset/notification mail is paused
RESEND_API_KEY=...             # already configured
RESEND_FROM_EMAIL=...          # required before re-enabling
```

`isEmailDeliveryActive()` is true only when `EMAIL_DELIVERY_ENABLED=true` **and** both `RESEND_API_KEY` and `RESEND_FROM_EMAIL` are set. While it is false:

- Registration and sign-in do not require email verification, regardless of this switch. Registration creates a session immediately and leaves `emailVerified` unchanged.
- `EMAIL_DELIVERY_ENABLED` does not gate sign-in; it controls password-reset and notification email delivery only.
- `POST /api/auth/forgot-password` and `POST /api/auth/reset-password` answer HTTP 503 `EMAIL_DELIVERY_UNAVAILABLE`; the UI shows a temporary-unavailable message.
- Legacy `/verify-email` page links redirect to `/login`; there is no verification endpoint.

### Public church registration (pending + email verification)

`POST /api/public/church-registrations` validates the form and stores a pending row in `pending_church_registrations` (migration `018`), then emails a single-use link to `/register/church/verify`. The church, creation-code consumption and provisioning job are only created when the link is opened (`POST /api/public/church-registrations/verify`). Registration requires `EMAIL_DELIVERY_ENABLED=true`, the Resend keys, and `APP_BASE_URL` (or `NEXT_PUBLIC_APP_URL`); otherwise it answers 503 `EMAIL_DELIVERY_UNAVAILABLE` / `APP_URL_NOT_CONFIGURED`.

| Variable | Scope | Purpose |
| --- | --- | --- |
| `CHURCH_VERIFICATION_TTL_MINUTES` | server only | Verification link lifetime in minutes (15–240, default 60). |
| `TURNSTILE_SECRET_KEY` | server only | Cloudflare Turnstile secret. When set, registration requires a valid CAPTCHA token; when unset the CAPTCHA step is skipped (durable IP/global limits and email verification still apply). |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | public | Turnstile site key; the widget renders on `/register/church` only when set. |

### Super Admin sign-in and one-time bootstrap

`POST /api/super-admin/login` verifies the master password (Argon2id) and nothing else: there is no additional verification code. The previous TOTP step (`SUPER_ADMIN_TOTP_SECRET`) has been removed from the Super Admin login only; the unused columns from migration `019` are left in place and are harmless. Other roles and tenant logins are unchanged. Sign-in remains protected by same-origin (CSRF) checks, per-IP and durable brute-force limits, HttpOnly cookies, revocable sessions, and audit entries that never contain the password. An optional `SUPER_ADMIN_ALERT_EMAIL` receives a best-effort sign-in alert after a successful login (requires active email delivery).

The first Super Admin account is created once through `/super-admin/bootstrap` (`POST /api/super-admin/setup`), which is disabled unless the operator configures:

| Variable | Scope | Purpose |
| --- | --- | --- |
| `SUPER_ADMIN_BOOTSTRAP_SECRET` | server only | 32+ random characters. Required to run the one-time setup; without it setup answers 503 `SETUP_DISABLED`. Compared in constant time. |
| `SUPER_ADMIN_PASSWORD_HASH` | server only | Optional Argon2id hash of the Super Admin password, printed by `npm run super-admin:hash-password` as `b64:<base64>` (raw `$` characters are expanded by `.env` loading). When set, the plaintext password is never typed into the browser; when empty, it is entered on the bootstrap page. |

Once the account exists, setup answers 409 `SETUP_ALREADY_COMPLETED` for everyone and the database singleton constraint makes a second account impossible. Remove both variables from the environment after setup. Password recovery still uses `npm run super-admin:issue-recovery-link`.

### Integration tests

`RUN_INTEGRATION=1` enables database-backed tests in `tests/integration/*`. Without it every database URL helper returns `null` and the suites skip. The helpers refuse URLs whose host or database name looks like production/live, and refuse to run when `VERCEL_ENV=production`. Never point them at production data.

Do not treat a test or sandbox sender as a production solution. Set `APP_BASE_URL` to the public application origin before enabling password-reset or notification delivery.

### Sign-in and sessions

`POST /api/auth/login` verifies the password in the resolved church tenant and immediately mints an HttpOnly cookie session. `emailVerified` is not changed by registration or sign-in. `LOGIN_TWO_FACTOR_ENABLED` does not add an email OTP step to login.

The short-lived access token and rotating refresh token are both `HttpOnly` cookies; they use `SameSite=Strict` and `Secure` in production. Access-cookie lifetime is `JWT_EXPIRES_SECONDS` (15 minutes by default), and refresh-cookie lifetime is `REFRESH_TTL_DAYS` (7 days by default). Refresh tokens are revoked on logout, password change and reset. `SESSION_INVALID_BEFORE` (optional ISO-8601 instant, e.g. `2026-12-01T00:00:00Z`) refuses refresh tokens created earlier; set it once if existing sessions must be invalidated.

When the request arrives on the central platform domain, the church is resolved from `user_memberships` in the Platform Database (never by probing tenant databases). One active match selects that church; no match returns a generic 401; more than one match returns HTTP 409 `AMBIGUOUS_CHURCH_MEMBERSHIP` instead of guessing. A church host or an explicit church selector still wins, and the password is always checked in that same tenant.

### Central membership index

`db/platform/007_user_memberships.sql` adds `user_memberships` (unique per `churchId` + `userId`, indexed by lower-cased email and phone). Apply it with `npm run db:migrate:platform` and backfill existing accounts with `node scripts/backfill-user-memberships.mjs` before deploying central-domain login. Both are additive and idempotent; the backfill only reads tenant `users` rows and never modifies them. New registrations, provisioning, profile updates and linked-user deletions keep the index synchronized.

Phone Authentication is not used: no route, UI or environment variable depends on it, so no SMS cost and no Blaze requirement exists. The registration form still records a contact phone number for the church directory; it is not a login factor and nothing verifies it.

Class leadership: registration records a request while the account remains an ordinary servant. An authorized church manager approves the request; email verification is not required. Existing accounts keep their current role and membership; an administrator can also assign the class through `PATCH /api/classes/{id}`.


## Push notifications (optional)

Out-of-app delivery uses Firebase Cloud Messaging (Web Push) and is disabled until every value below is configured. Without them the in-app notification list keeps working and the settings card reports the feature as not configured; no request fails.

| Variable | Scope | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_FIREBASE_VAPID_KEY` | public | Web Push certificate key from Firebase Console → Project settings → Cloud Messaging → Web Push certificates. Without it the browser cannot obtain a token. |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | server only | Full (or base64) service-account JSON. Required for the Admin SDK to send messages and verify App Check. |
| `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY` | server only | Split alternative to the JSON above. |
| `CRON_SECRET` | server only | Bearer secret for `/api/cron/weekly-reminder`. The job answers 503 while unset. |

Setup steps that require the Firebase/Vercel consoles (not performed by this change): enable Cloud Messaging for project `sunday-school-5e9b2`, generate a Web Push certificate/key pair, add the VAPID key to the deployment environment, add `CRON_SECRET`, and add the hourly schedule described in `docs/PUSH_NOTIFICATIONS.md`. Verify that the project's billing plan permits Cloud Messaging before turning the feature on; no paid service was purchased or enabled here.

## Sentry error monitoring (optional)

Official `@sentry/nextjs` setup with privacy filtering in `app/lib/sentry-privacy.ts`. Sentry stays fully disabled (no SDK init, no CSP origin) when `NEXT_PUBLIC_SENTRY_DSN` is unset. Session Replay and Feedback are not enabled. The existing `console.error` server logs are not captured as Sentry logs or breadcrumbs.

| Variable | Scope | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SENTRY_DSN` | public | Sentry project DSN for `f-9e/sunday-client`. Its origin is derived at build time and appended to CSP `connect-src` only when set. Not a credential, but do not hardcode it in source. |
| `SENTRY_AUTH_TOKEN` | build/CI only | Sentry auth token used by `withSentryConfig` for source map upload. Never prefix with `NEXT_PUBLIC_` or expose to the browser. When unset, source map upload is disabled and builds still succeed. Set it only for the build that produces the deployed artifact. |

IP address and user information collection are disabled via `dataCollection` (`userInfo: false`, cookies, headers, bodies, query params, GraphQL/genAI/MCP data, DB query data, stack frame variables, and context lines all off). `beforeSend`, `beforeBreadcrumb`, `beforeSendSpan`, and `beforeSendLog` reconstruct events from an allowlist and redact sensitive patterns. Trace sampling is 100% outside production and 10% in production.

Sound is not guaranteed. Whether a notification makes a sound depends on the device and browser (silent mode, Focus/Do Not Disturb, per-site sound settings, installed-PWA status). The app can request permission and deliver a notification; it cannot force audio. On iOS/iPadOS, Web Push requires iOS 16.4+ and the site added to the Home Screen.

## Firebase App Check (optional, gradual)

App Check attests that a request comes from our own app build. It is **not** authentication and **not** an authorization layer: `getAuthUser`/`getAccessContext` still gate every protected route. Rollout is staged so a half-configured setup cannot lock users out:

| Variable | Scope | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_FIREBASE_APP_CHECK_ENABLED` | public | `true` starts the client SDK. Unset/`false` keeps the app unchanged. |
| `NEXT_PUBLIC_FIREBASE_APP_CHECK_SITE_KEY` | public | reCAPTCHA v3 site key registered for App Check in Firebase Console. |
| `FIREBASE_APP_CHECK_ENFORCED` | server only | `true` makes the selected routes reject requests without a valid token. Keep unset until client traffic shows valid tokens in Firebase metrics. |

Enforcement fails closed: missing token → 401 `APP_CHECK_REQUIRED`, invalid token → 401 `APP_CHECK_INVALID`, enforcement without Admin credentials → 503 `APP_CHECK_NOT_CONFIGURED`. Protected today: `POST /api/push/tokens`, `DELETE /api/push/tokens`, `POST /api/push/test`. App Check is deliberately absent from login, refresh, password reset and the cron route, because those either precede a session or are not browser traffic.
## Setup and validation

Set only values required by the service being run, using local ignored environment files or a secret manager. Do not print or copy values when debugging. Validate production secrets at startup, enforce secure cookies, and keep provisioning credentials separate from runtime tenant credentials. The current frontend build succeeds without enabling the public platform API; the registration/directory/join actions remain unavailable until the API URL and Nest endpoints are configured.
