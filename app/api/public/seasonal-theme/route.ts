import { NextResponse } from "next/server";
import { resolveTenantRequest } from "@/src/server/tenant/resolve";
import {
  DEFAULT_SEASONAL_THEME_SETTINGS,
  isValidTimeZone,
  isSeasonalThemeId,
  resolveSeasonalTheme,
  type SeasonalThemeId,
  type SeasonalThemeLanguage,
  type SeasonalThemeSettings,
} from "@/app/lib/seasonal-theme";
import { runWithTenant } from "@/src/server/tenant/context";
import { queryOne } from "@/src/server/db";
import { detectLocaleFromAcceptLanguage } from "@/app/lib/locale-detect";

/**
 * Public current seasonal theme for the browser layer.
 *
 * The church timezone comes from the resolved tenant, so the feast changes on
 * the church's own local day. Preview overrides are development-only (or
 * explicitly enabled on a preview deployment); a public visitor can never force
 * production into a different season.
 */
export async function GET(req: Request) {
  const headers = { "Cache-Control": "no-store" };
  const { searchParams } = new URL(req.url);

  let timeZone = "Africa/Cairo";
  let settings = DEFAULT_SEASONAL_THEME_SETTINGS;
  try {
    const resolution = await resolveTenantRequest(req);
    if (resolution.ok) {
      timeZone = resolution.tenant.timezone || timeZone;
      settings = await runWithTenant(resolution.tenant, async () => {
        const row = await queryOne<{ value: unknown }>(
          `SELECT "value" FROM "church_settings" WHERE "key" = 'seasonal.theme' LIMIT 1`,
        );
        return normalizeSettings(row?.value);
      });
    }
  } catch {
    // The public landing page may render without a tenant; Cairo is the
    // platform default and only affects a decorative accent.
  }

  const previewParam = searchParams.get("preview");
  const previewAllowed =
    process.env.NODE_ENV !== "production" || process.env.SEASONAL_PREVIEW_ENABLED === "1";
  const preview: SeasonalThemeId | null =
    previewAllowed && isSeasonalThemeId(previewParam) ? previewParam : null;

  const theme = resolveSeasonalTheme(new Date(), timeZone, preview, settings);
  const cookieLocale = req.headers.get("cookie")?.match(/(?:^|;\s*)ss_locale=(ar|en)(?:;|$)/)?.[1];
  const language: Exclude<SeasonalThemeLanguage, "auto"> = settings.language === "auto"
    ? (cookieLocale === "en" || (!cookieLocale && detectLocaleFromAcceptLanguage(req.headers.get("accept-language")) === "en") ? "en" : "ar")
    : settings.language;
  return NextResponse.json(
    {
      theme,
      timeZone: settings.timeZone || timeZone,
      language,
      preview: preview !== null,
      // Single source of truth for the church-wide Christmas mode policy.
      christmasMode: settings.christmasMode ?? "optional",
    },
    { headers },
  );
}

function normalizeSettings(value: unknown): SeasonalThemeSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) return DEFAULT_SEASONAL_THEME_SETTINGS;
  const raw = value as Record<string, unknown>;
  const timeZone = typeof raw.timeZone === "string" && isValidTimeZone(raw.timeZone)
    ? raw.timeZone
    : null;
  const language: SeasonalThemeLanguage = raw.language === "ar" || raw.language === "en"
    ? raw.language
    : "auto";
  const rules = Array.isArray(raw.rules)
    ? raw.rules.flatMap((value) => {
        if (!value || typeof value !== "object" || Array.isArray(value)) return [];
        const rule = value as Record<string, unknown>;
        if (!isSeasonalThemeId(rule.id) || rule.id === "default") return [];
        const startDate = isDateKey(rule.startDate) ? rule.startDate : null;
        const endDate = isDateKey(rule.endDate) ? rule.endDate : null;
        if (Boolean(startDate) !== Boolean(endDate)) return [];
        return [{
          id: rule.id,
          enabled: rule.enabled !== false,
          priority: Number.isInteger(rule.priority) ? Math.max(0, Math.min(1000, Number(rule.priority))) : 0,
          startDate,
          endDate,
        }];
      })
    : [];
  return {
    enabled: raw.enabled !== false,
    timeZone,
    language,
    rules,
    christmasMode:
      raw.christmasMode === "off" || raw.christmasMode === "on" || raw.christmasMode === "optional"
        ? raw.christmasMode
        : "optional",
  };
}

function isDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
