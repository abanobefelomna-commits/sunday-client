"use client";

import type { ReactNode } from "react";
import { AlertCircle, Church as ChurchIcon, ShieldCheck } from "lucide-react";
import { useI18n } from "../lib/app-i18n";
import { brandFor } from "../lib/branding";
import type { ChurchIdentity } from "../lib/api";
import { ChristmasArt } from "./ChristmasArt";

/**
 * Compact church & role context bar for Home.
 *
 * The name is the one attached to the signed-in user's active tenant. It is
 * never a constant, never inferred from another user, and falls back to a
 * compact, non-disruptive status instead of showing a wrong church.
 */
export function ChurchIdentityCard({
  church,
  loading = false,
  roleContext,
}: {
  church?: ChurchIdentity | null;
  loading?: boolean;
  roleContext?: ReactNode;
}) {
  const { t, locale } = useI18n();
  const brand = brandFor(locale);
  const name = church?.name?.trim() || "";
  const isFallback = !loading && !name;

  if (isFallback) {
    return (
      <div
        className="church-identity church-identity--fallback"
        role="status"
        aria-label={t("church.identityAria")}
      >
        <span className="church-identity-fallback-icon" aria-hidden="true">
          <AlertCircle className="h-4 w-4" />
        </span>
        <div className="church-identity-copy">
          <span className="church-identity-fallback-title">
            {t("church.identityFallback")}
          </span>
          <span className="church-identity-hint">{t("church.identityFallbackHint")}</span>
        </div>
        {roleContext ? <div className="church-identity-role">{roleContext}</div> : null}
      </div>
    );
  }

  return (
    <div
      className="church-identity"
      role="region"
      aria-label={t("church.identityAria")}
    >
      <span className="church-identity-mark" aria-hidden="true">
        <ChurchIcon className="h-5 w-5" />
      </span>

      <div className="church-identity-copy">
        <span className="church-identity-eyebrow">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
          {t("church.identityEyebrow")}
        </span>
        {loading && !name ? (
          <div className="mt-1 h-5 w-44 rounded-md bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" aria-label={t("church.identityLoading")} />
        ) : (
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h2 className="church-identity-name" dir="auto">
              {name}
            </h2>
            {roleContext ? <div className="church-identity-role">{roleContext}</div> : null}
          </div>
        )}
      </div>

      <span className="church-identity-brand" dir="ltr">
        {brand.englishName}
      </span>
      <ChristmasArt name="card-snow-edge" className="xm-identity-snow-edge" />
      <ChristmasArt name="holly" className="xm-identity-holly" />
    </div>
  );
}
