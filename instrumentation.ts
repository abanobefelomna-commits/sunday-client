import * as Sentry from "@sentry/nextjs";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config");
  }
  // The app has no edge runtime routes (proxy.ts runs on Node.js), so no
  // sentry.edge.config.ts is needed.
}

export const onRequestError = Sentry.captureRequestError;
