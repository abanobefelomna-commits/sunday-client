"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Church } from "lucide-react";
import { useI18n } from "../../lib/app-i18n";
import { rememberChurchSlug, resolveChurchSlug } from "../../lib/church-context";

/**
 * Resolves the church shown on an auth screen and looks up its public name.
 * Only public directory data is used, so nothing beyond the church name
 * (already visible in `/churches`) is revealed.
 */
export type ChurchContextState = "loading" | "ready" | "unknown" | "none";

export interface ChurchContext {
  slug: string | null;
  name: string | null;
  state: ChurchContextState;
}

interface PublicChurch {
  slug?: string;
  name?: string;
}

async function lookupBySlug(slug: string): Promise<PublicChurch | null> {
  const response = await fetch("/api/public/church-code/lookup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ slug }),
  });
  const body = (await response.json().catch(() => null)) as
    | { church?: PublicChurch }
    | null;
  if (!response.ok || !body?.church?.name) return null;
  return body.church;
}

async function lookupByHost(): Promise<PublicChurch | null> {
  const response = await fetch("/api/public/church-context", { cache: "no-store" });
  const body = (await response.json().catch(() => null)) as
    | { church?: PublicChurch | null }
    | null;
  if (!response.ok || !body?.church?.slug || !body.church.name) return null;
  return body.church;
}

export function useChurchContext(): ChurchContext {
  const [slug, setSlug] = useState<string | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [state, setState] = useState<ChurchContextState>("loading");

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      const fromUrl = resolveChurchSlug(window.location.search);

      if (fromUrl) {
        rememberChurchSlug(fromUrl);
        try {
          const church = await lookupBySlug(fromUrl);
          if (cancelled) return;
          setSlug(fromUrl);
          if (!church?.name) {
            setState("unknown");
            return;
          }
          setName(church.name);
          setState("ready");
        } catch {
          if (cancelled) return;
          setSlug(fromUrl);
          setState("unknown");
        }
        return;
      }

      // No slug in the URL and nothing remembered: the host itself may still
      // identify the church (custom domain / subdomain / tenant cookie).
      try {
        const church = await lookupByHost();
        if (cancelled) return;
        if (!church?.slug || !church.name) {
          setState("none");
          return;
        }
        rememberChurchSlug(church.slug);
        setSlug(church.slug);
        setName(church.name);
        setState("ready");
      } catch {
        if (!cancelled) setState("none");
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  return { slug, name, state };
}

export function ChurchContextBar({ context }: { context: ChurchContext }) {
  const { t } = useI18n();
  if (!context.slug) return null;

  return (
    <div className="auth-churchBar" role="status" aria-live="polite">
      <Church className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="auth-churchBarLabel">{t("churchContext.label")}</span>
      <strong className="auth-churchBarName" dir="auto">
        {context.state === "ready"
          ? context.name
          : context.state === "unknown"
            ? context.slug
            : t("churchContext.loading")}
      </strong>
      <Link className="auth-churchBarChange" href="/churches">
        {t("churchContext.change")}
      </Link>
    </div>
  );
}

export function ChooseChurchCard() {
  const { t } = useI18n();
  return (
    <div className="auth-churchPicker" role="note">
      <h2>{t("churchContext.chooseTitle")}</h2>
      <p>{t("churchContext.chooseBody")}</p>
      <Link href="/churches" className="btn ghost sm">
        {t("churchContext.chooseAction")}
      </Link>
    </div>
  );
}
