"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Home, RefreshCw, TriangleAlert } from "lucide-react";
import { useI18n } from "./lib/app-i18n";
import { ChristmasArt } from "./components/ChristmasArt";

export default function ErrorPage({
  error,
  reset,
  retry,
}: {
  error: Error & { digest?: string };
  reset?: () => void;
  retry?: () => void;
}) {
  const { t } = useI18n();

  useEffect(() => {
    console.error(error);
  }, [error]);

  const handleRetry = () => {
    (retry ?? reset)?.();
  };

  return (
    <main className="auth-page relative min-h-screen grid place-items-center p-4 sm:p-6 overflow-hidden">
      <div className="auth-card xm-status-card" role="alert">
        <span className="xm-status-mark xm-status-mark--error" aria-hidden="true">
          <TriangleAlert className="h-7 w-7" />
        </span>
        <span className="eyebrow xm-status-code">{t("common.errorTitle")}</span>
        <h1>{t("common.errorTitle")}</h1>
        <p>{t("common.errorBody")}</p>
        <div className="xm-status-actions">
          <button type="button" className="btn primary" onClick={handleRetry}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>{t("common.retry")}</span>
          </button>
          <Link href="/dashboard" className="btn ghost">
            <Home className="h-4 w-4" aria-hidden="true" />
            <span>{t("nav.dashboard")}</span>
          </Link>
        </div>
        <ChristmasArt name="pine-corners" className="xm-status-pines" />
      </div>
    </main>
  );
}
