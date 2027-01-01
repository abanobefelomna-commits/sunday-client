import type * as SentryServer from "@sentry/nextjs";

// Without a DSN the SDK is never loaded, so cold starts do not pay for it.
const sentryEnabled = () => Boolean(process.env.NEXT_PUBLIC_SENTRY_DSN);

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && sentryEnabled()) {
    await import("./sentry.server.config");
  }
  // The app has no edge runtime routes (proxy.ts runs on Node.js), so no
  // sentry.edge.config.ts is needed.
}

export async function onRequestError(
  ...args: Parameters<typeof SentryServer.captureRequestError>
) {
  if (!sentryEnabled()) return;
  const { captureRequestError } = await import("@sentry/nextjs");
  captureRequestError(...args);
}
