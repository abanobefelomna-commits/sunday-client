/**
 * Seasonal Coptic Orthodox theming.
 *
 * Pure date arithmetic only: the caller supplies the church's IANA timezone so
 * a church in Cairo and a church in New York switch season on their own local
 * day. The palette changes are deliberately subtle; they tint accents, never
 * replace the existing cross/logo/background design.
 */

import { localDateKey } from "./coptic-date";
import type { AppMessageKey } from "./app-i18n";

export type SeasonalThemeId =
  | "default"
  | "nativity"
  | "epiphany"
  | "holy_week"
  | "resurrection"
  | "pentecost";

export type SeasonalThemeLanguage = "auto" | "ar" | "en";

export interface SeasonalThemeRule {
  id: Exclude<SeasonalThemeId, "default">;
  enabled: boolean;
  priority: number;
  /** Optional church-local Gregorian date range for a custom season window. */
  startDate: string | null;
  endDate: string | null;
}

export interface SeasonalThemeSettings {
  enabled: boolean;
  /** Null means inherit this church's timezone; this never changes its timezone. */
  timeZone: string | null;
  language: SeasonalThemeLanguage;
  rules: SeasonalThemeRule[];
  /** Church-wide Christmas mode policy (Super Admin). Defaults to "optional". */
  christmasMode?: "off" | "optional" | "on";
}

export const DEFAULT_SEASONAL_THEME_SETTINGS: SeasonalThemeSettings = {
  enabled: true,
  timeZone: null,
  language: "auto",
  rules: [],
  christmasMode: "optional",
};

export interface SeasonalTheme {
  id: SeasonalThemeId;
  /** i18n key for the season name. */
  labelKey: AppMessageKey;
  accent: string;
  accentStrong: string;
  accentSoft: string;
  /** Short, non-sectarian icon glyph; no image assets are introduced. */
  glyph: string;
}

export const SEASONAL_THEMES: Record<SeasonalThemeId, SeasonalTheme> = {
  default: {
    id: "default",
    labelKey: "season.default",
    accent: "#3358c9",
    accentStrong: "#1c2f6b",
    accentSoft: "#e8edfb",
    glyph: "✝",
  },
  nativity: {
    id: "nativity",
    labelKey: "season.nativity",
    accent: "#b8860b",
    accentStrong: "#7a4c12",
    accentSoft: "#fbf2dc",
    glyph: "★",
  },
  epiphany: {
    id: "epiphany",
    labelKey: "season.epiphany",
    accent: "#1f7a8c",
    accentStrong: "#14505c",
    accentSoft: "#e2f3f5",
    glyph: "💧",
  },
  holy_week: {
    id: "holy_week",
    labelKey: "season.holyWeek",
    accent: "#6b4f8a",
    accentStrong: "#3f2c57",
    accentSoft: "#f0eaf7",
    glyph: "🌿",
  },
  resurrection: {
    id: "resurrection",
    labelKey: "season.resurrection",
    accent: "#c98a1b",
    accentStrong: "#8a5a0b",
    accentSoft: "#fdf3dc",
    glyph: "☀",
  },
  pentecost: {
    id: "pentecost",
    labelKey: "season.pentecost",
    accent: "#b23a48",
    accentStrong: "#7a1f2b",
    accentSoft: "#fbe7ea",
    glyph: "🔥",
  },
};

interface DayRange {
  start: string;
  end: string;
}

function isoDate(year: number, month: number, day: number): string {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.toISOString().slice(0, 10);
}

function addDays(key: string, days: number): string {
  const date = new Date(`${key}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function inRange(key: string, range: DayRange): boolean {
  return key >= range.start && key <= range.end;
}

/**
 * Orthodox Easter in the Gregorian calendar.
 *
 * Meeus's Julian algorithm gives the Julian date; adding 13 days converts it
 * to the Gregorian date used by civil calendars for 1900–2099. Coptic and
 * Eastern Orthodox churches share this Pascha calculation.
 */
export function orthodoxEasterGregorian(year: number): string {
  const a = year % 4;
  const b = year % 7;
  const c = year % 19;
  const d = (19 * c + 15) % 30;
  const e = (2 * a + 4 * b - d + 34) % 7;
  const month = Math.floor((d + e + 114) / 31);
  const day = ((d + e + 114) % 31) + 1;
  const offset = Math.floor(year / 100) - Math.floor(year / 400) - 2;
  return addDays(isoDate(year, month, day), offset);
}

function nativityGregorianDate(gregorianYear: number): string {
  const julianYear = gregorianYear - 1;
  const offset = Math.floor(julianYear / 100) - Math.floor(julianYear / 400) - 2;
  return addDays(isoDate(julianYear, 12, 25), offset);
}

function nativityRange(key: string): DayRange {
  const year = Number(key.slice(0, 4));
  const month = Number(key.slice(5, 7));
  const day = Number(key.slice(8, 10));

  // The Coptic Nativity is Julian 25 Kiahk / 25 December. Converting that
  // calendar date accounts for the Gregorian century leap-year drift (7 Jan
  // through 2099, then 8 Jan in 2101, and so on).
  if (month === 12 && day >= 28) {
    return { start: isoDate(year, 12, 28), end: nativityGregorianDate(year + 1) };
  }
  return { start: isoDate(year - 1, 12, 28), end: nativityGregorianDate(year) };
}

function epiphanyRange(key: string): DayRange {
  const year = Number(key.slice(0, 4));
  const offset = Math.floor((year - 1) / 100) - Math.floor((year - 1) / 400) - 2;
  const epiphany = addDays(isoDate(year, 1, 6), offset);
  return { start: addDays(epiphany, -1), end: epiphany };
}

interface EasterWindows {
  holyWeek: DayRange;
  resurrection: DayRange;
  pentecost: DayRange;
}

function easterWindows(year: number): EasterWindows {
  const easter = orthodoxEasterGregorian(year);
  return {
    holyWeek: { start: addDays(easter, -7), end: addDays(easter, -1) },
    resurrection: { start: easter, end: addDays(easter, 7) },
    pentecost: { start: addDays(easter, 49), end: addDays(easter, 49) },
  };
}

/**
 * Resolve the active season for a local day. Priority is intentional: the
 * movable feasts of Holy Week and Pascha outrank the fixed winter seasons if a
 * calendar ever overlaps them.
 */
export function seasonalThemeForDateKey(key: string): SeasonalThemeId {
  const year = Number(key.slice(0, 4));
  for (const candidateYear of [year - 1, year, year + 1]) {
    const windows = easterWindows(candidateYear);
    if (inRange(key, windows.holyWeek)) return "holy_week";
    if (inRange(key, windows.resurrection)) return "resurrection";
    if (inRange(key, windows.pentecost)) return "pentecost";
  }
  if (inRange(key, nativityRange(key))) return "nativity";
  if (inRange(key, epiphanyRange(key))) return "epiphany";
  return "default";
}

function ruleContainsDate(rule: SeasonalThemeRule, key: string): boolean {
  return Boolean(rule.startDate && rule.endDate && key >= rule.startDate && key <= rule.endDate);
}

export function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

export function resolveSeasonalTheme(
  date: Date,
  timeZone = "Africa/Cairo",
  previewId?: SeasonalThemeId | null,
  settings: SeasonalThemeSettings = DEFAULT_SEASONAL_THEME_SETTINGS,
): SeasonalTheme {
  if (previewId && SEASONAL_THEMES[previewId]) {
    return SEASONAL_THEMES[previewId];
  }
  if (!settings.enabled) return SEASONAL_THEMES.default;

  const effectiveTimeZone = settings.timeZone && isValidTimeZone(settings.timeZone)
    ? settings.timeZone
    : timeZone;
  const key = localDateKey(date, effectiveTimeZone);
  const customMatch = settings.rules
    .filter((rule) => rule.enabled && ruleContainsDate(rule, key))
    .sort((a, b) => b.priority - a.priority)[0];
  if (customMatch) return SEASONAL_THEMES[customMatch.id];

  const automatic = seasonalThemeForDateKey(key);
  if (automatic === "default") return SEASONAL_THEMES.default;
  const automaticRule = settings.rules.find((rule) => rule.id === automatic);
  if (automaticRule?.enabled === false) return SEASONAL_THEMES.default;
  if (automaticRule && (automaticRule.startDate || automaticRule.endDate)) {
    return SEASONAL_THEMES.default;
  }
  return SEASONAL_THEMES[automatic];
}

export function isSeasonalThemeId(value: unknown): value is SeasonalThemeId {
  return typeof value === "string" && value in SEASONAL_THEMES;
}
