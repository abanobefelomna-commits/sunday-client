# Push notifications

Out-of-app notifications for the Sunday School app: a push when an announcement is published, and a weekly Friday reminder. In-app notifications are unchanged.

## What is implemented

- **Publishing**: `POST /api/news` inserts the post, then calls `sendNewsPublished`. Delivery is best-effort: a push failure is logged and never fails publishing.
- **Class issues**: creating an issue in `/classes/[id]/problems` snapshots the class's responsible priests, writes their in-app notifications, then calls `sendClassProblemPush`. Only those priests receive it; the deep link opens the exact issue. A push failure never loses the issue, and status changes or replies never push again. The `classProblems` preference and the master `pushEnabled` switch are both checked on the server.
- **Weekly reminder**: `GET /api/cron/weekly-reminder` runs hourly and evaluates every active church in its own timezone via `runWithTenant`. A reminder is sent only when the church's local day matches `dayOfWeek` and the local hour matches `hour` (the cron fires at minute 0, so precision is one hour), and only once per local date thanks to the `(churchId, dedupeKey)` unique index.
- **Unsubscribe**: `notification_preferences.pushEnabled` is the master switch; `newsPublished` and `weeklyReminder` are per-topic. Turning the master switch off stops every push for that user without deleting in-app alerts. Disabling on a device deletes its token row, and signing out unregisters the current device before the session is cleared, so a shared browser stops receiving the previous account's pushes.
- **Device registration**: `POST /api/push/tokens` (upsert, per user + church) and `DELETE /api/push/tokens` (unsubscribe this device). A token that moves to another account is invalidated for the previous owner (`invalidReason = 'reassigned'`).
- **Token hygiene**: permanent FCM errors (`registration-token-not-registered`, `invalid-registration-token`, `mismatched-credential`) disable the token; transient transport failures never do.
- **Settings UI**: `app/components/PushSettings.tsx` on the notifications page shows the real browser permission, enable/disable and a test send; privileged users also get the weekly reminder day/hour editor backed by `/api/notifications/settings`.
- **Foreground/background/closed**: the service worker (`public/sw.js`) shows the notification when the page is not focused, and `onMessage` shows an in-app toast when it is. Background/closed delivery is performed by the browser's push service, not by the page.

## Payload safety

Every payload is built from fixed copy in `src/server/push/core.ts` (`PUSH_COPY`). The notification body never contains a child name, phone number, address, class notes, or the announcement text. Only the generic title/body plus an internal link (`/news`, `/dashboard`, `/notifications`, or `/classes/<id>/problems?problem=<id>`) are sent. The issue text and reporter name are never copied into the push. Links are validated (`isSafeInternalLink`) on the server, and again in the service worker before `showNotification`/`openWindow`.

## Data model (migration `db/tenant/014_push_notifications.sql`)

- `push_device_tokens`: one row per browser/device token, unique `token`, scoped by `churchId` + `userId`, with `enabled`, `invalidatedAt`, `invalidReason`.
- `push_delivery_logs`: claim/result per event; partial unique index on `(churchId, dedupeKey)` where `dedupeKey IS NOT NULL`. Scope `user | news | weekly | problem`.
- `notification_settings`: per-church `enabled`, `dayOfWeek` (0=Sunday), `hour`, `minute`, `timezone` (default `Africa/Cairo`).
- `notification_preferences`: `pushEnabled`, `newsPublished`, `weeklyReminder`, and `classProblems` booleans (default true).
- Migration `db/tenant/015_class_spaces.sql` adds `class_priests`, `class_problem_assignees`, `class_problem_replies`, the issue `churchId`/notification `link` columns, and the `problem` push scope. The issue recipient list is a snapshot, so changing a class priest later does not rewrite old issues.

Both migrations were **written but not executed by this task**. Apply them through the normal tenant migration pipeline only with explicit approval.

## API

| Route | Method | Auth | Notes |
| --- | --- | --- | --- |
| `/api/push/tokens` | POST / DELETE | session, tenant, App Check (when enforced) | Register/unregister this device. Rate limited. |
| `/api/push/test` | POST | session, tenant, App Check (when enforced) | Sends only to the caller's own devices, at most one per minute. |
| `/api/notifications/settings` | GET / PATCH | session; PATCH privileged only | Weekly reminder day/hour and enabled flag. |
| `/api/notifications/preferences` | GET / PATCH | session | Now includes the three push toggles. |
| `/api/cron/weekly-reminder` | GET | `Authorization: Bearer $CRON_SECRET` | Hourly; idempotent per local day. |

## App Check rollout (gradual and reversible)

App Check is **not** authentication and **not** an authorization layer; `getAuthUser`/`getAccessContext` remain mandatory. It only proves the request comes from our app build.

1. Keep `FIREBASE_APP_CHECK_ENFORCED` unset. Nothing changes; the helper is a no-op.
2. Register the web app with reCAPTCHA v3 in Firebase Console → App Check, and set `NEXT_PUBLIC_FIREBASE_APP_CHECK_SITE_KEY`.
3. Set `NEXT_PUBLIC_FIREBASE_APP_CHECK_ENABLED=true`. The client SDK starts and attaches `X-Firebase-AppCheck` to same-origin `/api/*` calls.
4. Watch Firebase App Check metrics until verified requests dominate.
5. Only then set `FIREBASE_APP_CHECK_ENFORCED=true`. Enforced routes fail closed: missing token → 401 `APP_CHECK_REQUIRED`, invalid → 401 `APP_CHECK_INVALID`, enforcement without Admin credentials → 503 `APP_CHECK_NOT_CONFIGURED`.
6. To roll back, unset `FIREBASE_APP_CHECK_ENFORCED` (immediate, no deploy of client code needed).

Protected routes today: `POST`/`DELETE /api/push/tokens`, `POST /api/push/test`. Login, refresh, password reset and the cron route deliberately stay outside App Check.

## Manual setup (not performed here)

Console/Vercel work is required and was **not** done in this task:

1. Firebase Console → Cloud Messaging: enable the Web Push API and generate a Web Push certificate (VAPID) key pair.
2. Add `NEXT_PUBLIC_FIREBASE_VAPID_KEY` to the deployment environment.
3. Ensure `FIREBASE_SERVICE_ACCOUNT_JSON` (or `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY`) is set for the server.
4. Add `CRON_SECRET` and redeploy with the new `vercel.json` cron entry.
5. Confirm the project's billing plan allows the hourly cron and Cloud Messaging; no paid service was purchased or enabled.
6. For App Check, follow the rollout above (reCAPTCHA v3 site key + console registration).

Only variable **names** are listed here; never paste secret values into tickets, chat, or logs.

## Content Security Policy (required)

Web Push activation calls Firebase from the page, so the document's
`Content-Security-Policy` must allow these `connect-src` origins:

- `https://firebaseinstallations.googleapis.com` — Firebase Installation id
- `https://fcmregistrations.googleapis.com` — FCM token registration
- `https://fcm.googleapis.com` — FCM endpoint

They are declared in `next.config.ts`. If any is missing, `getToken()` fails
with a `TypeError: Failed to fetch` and the UI correctly reports that the device
could not be registered — the browser console shows the CSP violation naming the
blocked origin. When adding Firebase App Check, also allow
`https://content-firebaseappcheck.googleapis.com` (and the reCAPTCHA origins in
`script-src`/`frame-src`); `next.config.ts` adds those when
`NEXT_PUBLIC_FIREBASE_APP_CHECK_ENABLED=true`.

## Known limitations

- **Sound is not guaranteed.** Silent mode, Focus/Do Not Disturb, per-site sound settings and battery saver can silence a push. The app cannot force audio.
- **iOS/iPadOS**: Web Push needs iOS 16.4+ and the site added to the Home Screen; in a normal Safari tab `PushManager` is unavailable.
- **Background/closed**: delivery depends on the browser's push service and the OS; browsers may delay or batch notifications.
- **Vercel Hobby** allows only once-per-day cron expressions. The hourly schedule in `vercel.json` needs a plan that permits it, or an external scheduler calling the same route with `CRON_SECRET`.
- **No real-device test was run** in this task: no test Firebase project, VAPID key, or device fixture was available. Verification was limited to typecheck, build, lint and unit tests with fake stores/messaging.

## Verification performed

- `npx tsc --noEmit` (clean), `npm run build`, `npm run lint`, `npm run test:unit` (the new `tests/unit/push-notifications.test.mjs` included).
- Unit tests use in-memory fakes for the store and FCM, so they prove scoping, dedupe, unsubscribe, token invalidation and failure handling without touching a real database or Firebase project.
