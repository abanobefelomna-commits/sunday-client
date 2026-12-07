"use client";

import { Church as ChurchIcon, ShieldCheck } from "lucide-react";
import { useI18n } from "../lib/app-i18n";
import { brandFor } from "../lib/branding";
import type { ChurchIdentity } from "../lib/api";

/**
 * Prominent identity block for Home.
 *
 * The name is the one attached to the signed-in user's active tenant. It is
 * never a constant, never inferred from another user, and falls back to an
 * explicit "not identified" state instead of showing a wrong church.
 */
export function ChurchIdentityCard({
  church,
  loading = false,
}: {
  church?: ChurchIdentity | null;
  loading?: boolean;
}) {
  const { t, locale } = useI18n();
  const brand = brandFor(locale);
  const name = church?.name?.trim() || "";

  return (
    <section className="church-identity" aria-label={t("church.identityAria")}>
      <span className="church-identity-mark" aria-hidden="true">
        <ChurchIcon className="h-6 w-6" />
      </span>

      <div className="church-identity-copy">
        <span className="church-identity-eyebrow">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
          {t("church.identityEyebrow")}
        </span>
        {loading && !name ? (
          <p className="church-identity-name church-identity-name--muted">
            {t("church.identityLoading")}
          </p>
        ) : name ? (
          <h2 className="church-identity-name" dir="auto">
            {name}
          </h2>
        ) : (
          <>
            <h2 className="church-identity-name church-identity-name--muted">
              {t("church.identityFallback")}
            </h2>
            <p className="church-identity-hint">{t("church.identityFallbackHint")}</p>
          </>
        )}
        {name ? <p className="church-identity-hint">{t("church.identityHint")}</p> : null}
      </div>

      <span className="church-identity-brand" dir="ltr">
        {brand.englishName}
      </span>
    </section>
  );
}
