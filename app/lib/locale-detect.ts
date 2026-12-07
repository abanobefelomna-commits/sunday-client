import { DEFAULT_LOCALE, isLocale, type Locale } from "./locale";

/**
 * Locales with a complete authenticated-app dictionary. The public marketing
 * site supports more languages, but the signed-in app intentionally falls back
 * to one of these two.
 */
export const APP_LOCALES: readonly Locale[] = ["ar", "en"];

/**
 * Detect the first-visit UI language from the browser's Accept-Language header.
 *
 * We honour the browser preference order (q-values are already ordered by the
 * header parser) and pick the first supported base language. Unsupported
 * languages fall back to the project default (Arabic), never to an arbitrary
 * locale that has no dictionary.
 */
export function detectLocaleFromAcceptLanguage(
  header: string | null | undefined,
): Locale {
  if (!header) return DEFAULT_LOCALE;

  for (const part of header.split(",")) {
    const tag = part.split(";")[0]?.trim().toLowerCase();
    if (!tag) continue;
    const base = tag.split("-")[0];
    if (base === "ar") return "ar";
    if (base === "en") return "en";
    if (isLocale(tag) && APP_LOCALES.includes(tag)) return tag;
    if (isLocale(base) && APP_LOCALES.includes(base)) return base;
  }

  return DEFAULT_LOCALE;
}
