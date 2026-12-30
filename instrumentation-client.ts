import * as Sentry from "@sentry/nextjs";
import {
  SENTRY_DATA_COLLECTION,
  getSentryTracesSampleRate,
  sanitizeSentryBreadcrumb,
  sanitizeSentryEvent,
  sanitizeSentryLog,
  sanitizeSentrySpan,
} from "./app/lib/sentry-privacy";

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

if (dsn) {
  Sentry.init({
    dsn,
    tracesSampleRate: getSentryTracesSampleRate(),
    // Only propagate trace headers to the app's own /api routes.
    tracePropagationTargets: [/^\/api/],
    dataCollection: SENTRY_DATA_COLLECTION,
    includeServerName: false,
    beforeSend: sanitizeSentryEvent,
    beforeBreadcrumb: sanitizeSentryBreadcrumb,
    beforeSendSpan: sanitizeSentrySpan,
    beforeSendLog: sanitizeSentryLog,
    // No Session Replay or Feedback.
  });
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
