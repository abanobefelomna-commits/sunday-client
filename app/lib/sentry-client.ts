import { captureException, captureRouterTransitionStart, init } from "@sentry/nextjs";
import {
  SENTRY_DATA_COLLECTION,
  getSentryTracesSampleRate,
  sanitizeSentryBreadcrumb,
  sanitizeSentryEvent,
  sanitizeSentryLog,
  sanitizeSentrySpan,
} from "./sentry-privacy";

/**
 * The browser half of Sentry. It is only ever imported with `import()`, so the
 * SDK stays out of every page unless a DSN is configured. Named imports keep
 * the unused parts of the SDK out of that chunk.
 */
export function initSentry(dsn: string): void {
  init({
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

export { captureException, captureRouterTransitionStart };
