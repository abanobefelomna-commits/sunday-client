import type { Locale } from "./locale";

/**
 * Official product identity. Keep the English brand string verbatim:
 * "Sunday for Coptic Orthodox Churches".
 */
export const APP_BRAND = {
  ar: {
    name: "مدارس الأحد",
    englishName: "Sunday for Coptic Orthodox Churches",
    full: "مدارس الأحد – Sunday for Coptic Orthodox Churches",
    tagline: "منصة الكنائس القبطية الأرثوذكسية لخدمة مدارس الأحد",
    description:
      "مدارس الأحد – منصة الكنائس القبطية الأرثوذكسية لمتابعة الأطفال، الفصول، الحضور، الافتقاد، والأخبار في مكان واحد.",
  },
  en: {
    name: "Sunday for Coptic Orthodox Churches",
    englishName: "Sunday for Coptic Orthodox Churches",
    full: "Sunday for Coptic Orthodox Churches",
    tagline: "The Coptic Orthodox Sunday School platform",
    description:
      "Sunday for Coptic Orthodox Churches: follow up children, classes, attendance, care visits, and church news in one place.",
  },
} as const;

export type BrandCopy = {
  readonly name: string;
  readonly englishName: string;
  readonly full: string;
  readonly tagline: string;
  readonly description: string;
};

export function brandFor(locale: Locale | string | null | undefined): BrandCopy {
  return locale === "en" ? APP_BRAND.en : APP_BRAND.ar;
}
