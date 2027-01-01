/**
 * Sentry is loaded on demand: without a DSN nothing is downloaded, and with one
 * it loads beside the page instead of holding up the first paint.
 */
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

let client: typeof import("./app/lib/sentry-client") | undefined;

if (dsn) {
  void import("./app/lib/sentry-client").then((loaded) => {
    loaded.initSentry(dsn);
    client = loaded;
  });
}

export function onRouterTransitionStart(href: string, navigationType: string): void {
  client?.captureRouterTransitionStart(href, navigationType);
}
