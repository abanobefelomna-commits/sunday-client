import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

const isProduction = process.env.NODE_ENV === "production";

const isAppCheckClientEnabled =
  process.env.NEXT_PUBLIC_FIREBASE_APP_CHECK_ENABLED === "true";

/**
 * Derive the exact Sentry ingest origin from the configured DSN so the browser
 * CSP allows only that host. No origin is added when Sentry is unconfigured.
 */
function getSentryIngestOrigin(dsn: string | undefined): string | null {
  if (!dsn) return null;
  try {
    const parsed = new URL(dsn);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

const sentryIngestOrigin = getSentryIngestOrigin(process.env.NEXT_PUBLIC_SENTRY_DSN);

/**
 * Next injects inline bootstrap scripts and styles, so `'unsafe-inline'` is
 * required unless the app adopts nonces. Everything else is restricted to the
 * app origin plus Vercel Analytics and the Firebase Web Push / App Check
 * endpoints actually used by the client SDK.
 */
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' https://va.vercel-scripts.com https://challenges.cloudflare.com${
    isAppCheckClientEnabled ? " https://www.google.com https://www.gstatic.com" : ""
  }${isProduction ? "" : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  // News videos: YouTube posters and the two embedded players. Direct mp4/webm
  // links may be on any HTTPS host, so only <video> sources allow `https:`.
  "img-src 'self' data: blob: https://i.ytimg.com",
  "media-src 'self' blob: https:",
  "font-src 'self' data: https://fonts.gstatic.com",
  `connect-src 'self' https://va.vercel-scripts.com https://vitals.vercel-insights.com https://firebaseinstallations.googleapis.com https://fcmregistrations.googleapis.com https://fcm.googleapis.com${
    isAppCheckClientEnabled
      ? " https://content-firebaseappcheck.googleapis.com https://www.google.com"
      : ""
  }${sentryIngestOrigin ? ` ${sentryIngestOrigin}` : ""}${
    isProduction ? "" : " ws: wss:"
  }`,
  `frame-src 'self' https://challenges.cloudflare.com https://www.youtube-nocookie.com https://player.vimeo.com${
    isAppCheckClientEnabled ? " https://www.google.com" : ""
  }`,
  "worker-src 'self' blob:",
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  ...(isProduction ? ["upgrade-insecure-requests"] : []),
].join("; ");

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=()" },
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  ...(isProduction
    ? [
        {
          key: "Strict-Transport-Security",
          value: "max-age=63072000; includeSubDomains; preload",
        },
      ]
    : []),
];

const nextConfig: NextConfig = {
  /* config options here */
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          ...securityHeaders,
          { key: "Cache-Control", value: "private, no-store, max-age=0, must-revalidate" },
          { key: "Pragma", value: "no-cache" },
        ],
      },
      {
        source: "/sw.js",
        headers: [
          ...securityHeaders,
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
      {
        source: "/super-admin/setup",
        headers: [
          { key: "Cache-Control", value: "no-store, max-age=0" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      {
        // Content-hashed build output is immutable. This rule is declared after
        // the catch-all so it overrides the private/no-store default for these
        // files only; documents, RSC payloads, and API responses stay uncached.
        source: "/_next/static/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        source: "/icons/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=86400" }],
      },
    ];
  },
  experimental: {
    agentFeedback: true,
    agentUpgrade: "security",
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    root: import.meta.dirname,
    rules: {
      "*.css": {
        // CSS Modules must keep Turbopack's native handling. Forcing
        // `as: "*.css"` on a `*.module.css` file turns it into plain global CSS:
        // class names are no longer hashed and `styles.x` resolves to
        // nothing, so the page renders as unstyled HTML (the /today bug).
        condition: { not: { path: /\.module\.css$/ } },
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default withSentryConfig(nextConfig, {
  org: "f-9e",
  project: "sunday-client",
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
  sourcemaps: {
    // Source map upload requires a local/CI SENTRY_AUTH_TOKEN. Without it,
    // builds succeed without upload attempts or warnings.
    disable: !process.env.SENTRY_AUTH_TOKEN,
  },
});
