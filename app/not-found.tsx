"use client";

import Link from "next/link";
import { Compass, Home, LayoutDashboard } from "lucide-react";
import { useI18n } from "./lib/app-i18n";
import { ChristmasArt } from "./components/ChristmasArt";

export default function NotFound() {
  const { t } = useI18n();

  return (
    <main className="auth-page relative min-h-screen grid place-items-center p-4 sm:p-6 overflow-hidden">
      <div className="auth-card xm-status-card" role="alert">
        <span className="xm-status-mark" aria-hidden="true">
          <Compass className="h-7 w-7" />
        </span>
        <span className="eyebrow xm-status-code">404</span>
        <h1>{t("common.notFoundTitle")}</h1>
        <p>{t("common.notFoundBody")}</p>
        <div className="xm-status-actions">
          <Link href="/dashboard" className="btn primary">
            <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
            <span>{t("nav.dashboard")}</span>
          </Link>
          <Link href="/" className="btn ghost">
            <Home className="h-4 w-4" aria-hidden="true" />
            <span>{t("common.backHome")}</span>
          </Link>
        </div>
        <ChristmasArt name="pine-corners" className="xm-status-pines" />
      </div>
    </main>
  );
}
