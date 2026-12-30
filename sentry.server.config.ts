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
    // Do not propagate trace headers to third-party services (Neon, Resend,
    // Gemini/SovereignEG, Firebase, etc.).
    tracePropagationTargets: [],
    dataCollection: SENTRY_DATA_COLLECTION,
    includeServerName: false,
    beforeSend: sanitizeSentryEvent,
    beforeBreadcrumb: sanitizeSentryBreadcrumb,
    beforeSendSpan: sanitizeSentrySpan,
    beforeSendLog: sanitizeSentryLog,
    // No consoleLoggingIntegration: existing server console.error calls log
    // raw errors that may contain database/user data and names.
    // No Session Replay or Feedback.
    _experiments: {
      agentSetupComplete: true,
    },
  });
}
