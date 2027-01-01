"use client";

import { useEffect } from "react";

/**
 * Last-resort error boundary for errors thrown in the root layout. It must
 * render its own <html> and <body> and cannot rely on global styles, metadata,
 * or providers, so all styling is inline and text is bilingual.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset?: () => void;
}) {
  useEffect(() => {
    if (!process.env.NEXT_PUBLIC_SENTRY_DSN) return;
    void import("./lib/sentry-client").then((sentry) => sentry.captureException(error));
  }, [error]);

  return (
    <html lang="ar" dir="rtl">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          padding: "24px",
          background: "#f6f7f9",
          color: "#1f2937",
          fontFamily:
            "system-ui, -apple-system, 'Segoe UI', Tahoma, Arial, sans-serif",
        }}
      >
        <title>حدث خطأ | Something went wrong</title>
        <main
          role="alert"
          style={{
            width: "100%",
            maxWidth: "440px",
            background: "#ffffff",
            border: "1px solid #e5e7eb",
            borderRadius: "16px",
            padding: "28px",
            textAlign: "center",
            boxShadow: "0 8px 30px rgba(15, 23, 42, 0.08)",
          }}
        >
          <h1 style={{ margin: "0 0 12px", fontSize: "22px", lineHeight: 1.4 }}>
            حدث خطأ غير متوقع
          </h1>
          <p style={{ margin: "0 0 8px", color: "#4b5563", lineHeight: 1.7 }}>
            نعتذر، حدث خلل غير متوقع في التطبيق. يمكنك إعادة المحاولة الآن.
          </p>
          <p
            dir="ltr"
            style={{ margin: "0 0 22px", color: "#6b7280", lineHeight: 1.6 }}
          >
            Something went wrong. Please try again.
          </p>
          <button
            type="button"
            onClick={() => reset?.()}
            style={{
              appearance: "none",
              border: "none",
              borderRadius: "10px",
              padding: "12px 22px",
              background: "#1f2937",
              color: "#ffffff",
              fontSize: "15px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            إعادة المحاولة / Try again
          </button>
        </main>
      </body>
    </html>
  );
}
