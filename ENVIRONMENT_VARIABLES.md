# Environment Variables

This file lists names only; it contains no secret values. The actual deployment values must be stored in an approved secret manager and must not be committed.

## Frontend and public API routing

| Name | Use |
|---|---|
| `NEXT_PUBLIC_API_URL` | Existing browser/API base and current fallback for the public proxy. It is public configuration, not a credential. |
| `NEST_API_URL` | Server-side Nest API base used by `/api/public/*`; the proxy appends `/api/public`. |
| `NEXT_PUBLIC_APP_URL`, `APP_BASE_URL` | Public application origin used to build absolute links, including email verification and password reset. `APP_BASE_URL` wins; set one of them in production. |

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

### Email verification (required for every unverified account)

An account cannot log in, refresh a session, or call protected routes until its existing tenant user row has `emailVerified = true`. No environment flag, grace period, or email delivery failure bypasses that check. The old `EMAIL_VERIFICATION_ENFORCED`, `EMAIL_VERIFICATION_ENFORCED_SINCE`, and `EMAIL_VERIFICATION_GRACE_MINUTES` values are ignored if still present in deployment settings.

Verification uses a six-digit one-time code and a 256-bit one-time link. Only an HMAC hash is stored; both expire and are consumed once. Configure `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, and `OTP_SECRET` to allow new registrations to receive verification messages. The Resend sender must be authorized for the account's recipient addresses. Set `APP_BASE_URL` to the public application origin so links open on the right site; tenant slug and token bind the link to the same church database and user row. Do not log OTPs or link tokens.

Registration is refused with HTTP 503 `EMAIL_DELIVERY_UNAVAILABLE` while Resend is not configured, because an account that cannot receive its proof would be unusable. Configure and test email delivery before deploying this flow to a live church. Existing accounts are not affected by that check.

Already verified users and their church memberships remain in the same database. An older unverified account can prove mailbox ownership through password reset and set a local password; no account or membership is recreated. A password reset marks the mailbox verified and revokes all old refresh sessions.

### Login second factor (email code)

A correct password is only the first factor. When Resend can deliver mail, `POST /api/auth/login` answers with `requiresTwoFactor` and sends a six-digit code to the account address instead of minting a session; the client repeats the same request with `code` to finish. Every attempt re-verifies the password, so a bare code cannot create a session, and a wrong code counts against the shared login rate limit. Without email delivery configured the optional second factor is skipped; required email verification still blocks unverified accounts.

The short-lived access token and rotating refresh token are both `HttpOnly` cookies; they use `SameSite=Strict` and `Secure` in production. Access-cookie lifetime is `JWT_EXPIRES_SECONDS` (15 minutes by default), and refresh-cookie lifetime is `REFRESH_TTL_DAYS` (7 days by default). Refresh tokens are revoked on logout, password change and reset. `SESSION_INVALID_BEFORE` (optional ISO-8601 instant, e.g. `2026-12-01T00:00:00Z`) refuses refresh tokens created earlier; set it once if existing sessions must be invalidated.

Phone Authentication is not used: no route, UI or environment variable depends on it, so no SMS cost and no Blaze requirement exists. The registration form still records a contact phone number for the church directory; it is not a login factor and nothing verifies it.

Class leadership: registration records the intent, but the class slot is claimed only after the email is verified (`src/server/class-leader.ts`), so an unverified registration cannot block a class. Verified legacy accounts keep their current role and membership; an administrator can also assign the class through `PATCH /api/classes/{id}`.


## Push notifications (optional)

Out-of-app delivery uses Firebase Cloud Messaging (Web Push) and is disabled until every value below is configured. Without them the in-app notification list keeps working and the settings card reports the feature as not configured; no request fails.

| Variable | Scope | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_FIREBASE_VAPID_KEY` | public | Web Push certificate key from Firebase Console → Project settings → Cloud Messaging → Web Push certificates. Without it the browser cannot obtain a token. |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | server only | Full (or base64) service-account JSON. Required for the Admin SDK to send messages and verify App Check. |
| `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY` | server only | Split alternative to the JSON above. |
| `CRON_SECRET` | server only | Bearer secret for `/api/cron/weekly-reminder`. The job answers 503 while unset. |

Setup steps that require the Firebase/Vercel consoles (not performed by this change): enable Cloud Messaging for project `sunday-school-5e9b2`, generate a Web Push certificate/key pair, add the VAPID key to the deployment environment, add `CRON_SECRET`, and add the hourly schedule described in `docs/PUSH_NOTIFICATIONS.md`. Verify that the project's billing plan permits Cloud Messaging before turning the feature on; no paid service was purchased or enabled here.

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
