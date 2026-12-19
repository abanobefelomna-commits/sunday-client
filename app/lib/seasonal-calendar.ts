/**
 * Seasonal calendar helpers using the Africa/Cairo timezone.
 *
 * Seasonal date windows (Africa/Cairo):
 * - "christmas_wonderland": Dec 25 – Jan 1
 * - "coptic_nativity":      Jan 2 – Jan 7
 * - "extended_winter":      Jan 8 – Jan 21
 * - "default":              Jan 22 – Dec 24 (normal theme)
 *
 * The snowy visual mode is scheduled in production from Jan 1 (New Year's Day)
 * through Jan 21 (Coptic Christmas Jan 7 plus two weeks), Africa/Cairo time.
 * The calendar still *suggests* it during Dec 25 – Jan 7; it never stores a
 * per-device preference. A deployment-wide 24-hour trial window can also be
 * configured with CHRISTMAS_TRIAL_START_AT.
 */

export const SEASONAL_TIMEZONE = "Africa/Cairo";

export type WinterSeasonPhase =
  | "christmas_wonderland"
  | "coptic_nativity"
  | "extended_winter"
  | "default";

export type SnowIntensity = "none" | "subtle" | "gentle" | "normal";

export type DateProvider = () => Date;

export interface WinterSeasonFeatures {
  isActive: boolean;
  phase: WinterSeasonPhase;
  showSanta: boolean;
  showNativity: boolean;
  showStarOfBethlehem: boolean;
  showSnow: boolean;
  snowIntensity: SnowIntensity;
  showWinterTrees: boolean;
  showFestiveDecor: boolean;
}

export interface WinterSeasonState extends WinterSeasonFeatures {
  dateKey: string;
  timeZone: string;
}

export interface CairoDateParts {
  year: number;
  month: number;
  day: number;
  dateKey: string;
}

const VALID_PHASES = new Set<WinterSeasonPhase>([
  "christmas_wonderland",
  "coptic_nativity",
  "extended_winter",
  "default",
]);

export function isWinterSeasonPhase(value: unknown): value is WinterSeasonPhase {
  return typeof value === "string" && VALID_PHASES.has(value as WinterSeasonPhase);
}

/**
 * Extract year, month (1-12), day (1-31) and YYYY-MM-DD in the target IANA
 * timezone (defaulting to Africa/Cairo). Falls back safely if an invalid
 * timezone string is provided.
 */
export function getLocalDateParts(
  date: Date,
  timeZone: string = SEASONAL_TIMEZONE,
): CairoDateParts {
  const safeInstant = Number.isFinite(date.getTime()) ? date : new Date();
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  } catch {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: SEASONAL_TIMEZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  }

  const parts = formatter.formatToParts(safeInstant);
  const year = Number(parts.find((p) => p.type === "year")?.value ?? "2026");
  const month = Number(parts.find((p) => p.type === "month")?.value ?? "1");
  const day = Number(parts.find((p) => p.type === "day")?.value ?? "1");
  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");

  return {
    year,
    month,
    day,
    dateKey: `${year}-${mm}-${dd}`,
  };
}

/**
 * Resolve the seasonal phase for a given instant in Africa/Cairo (or custom tz).
 */
export function resolveWinterPhase(
  date: Date,
  timeZone: string = SEASONAL_TIMEZONE,
): WinterSeasonPhase {
  const { month, day } = getLocalDateParts(date, timeZone);

  if ((month === 12 && day >= 25) || (month === 1 && day === 1)) {
    return "christmas_wonderland";
  }
  if (month === 1 && day >= 2 && day <= 7) {
    return "coptic_nativity";
  }
  if (month === 1 && day >= 8 && day <= 21) {
    return "extended_winter";
  }
  return "default";
}

export const CHRISTMAS_SEASONAL_START_MONTH = 1;
export const CHRISTMAS_SEASONAL_START_DAY = 1;
export const CHRISTMAS_SEASONAL_END_DAY = 21;

/** Africa/Cairo observes UTC+02:00 throughout January (no DST in winter). */
const CAIRO_WINTER_OFFSET_MS = 2 * 60 * 60 * 1000;

export interface ChristmasSeasonalWindow {
  /** Cairo Jan 1 00:00 converted to UTC milliseconds. */
  startAt: number;
  /** Cairo Jan 22 00:00 (exclusive end) converted to UTC milliseconds. */
  expiresAt: number;
  active: boolean;
}

/**
 * Resolve the Christmas seasonal window (Jan 1 – Jan 21 inclusive, Cairo time)
 * for the relevant year. From December onward this points at the upcoming
 * January window; during Jan 1–21 it is the active window.
 */
export function getChristmasSeasonalWindow(
  now: number,
): ChristmasSeasonalWindow {
  const { year, month } = getLocalDateParts(new Date(now), SEASONAL_TIMEZONE);
  const windowYear = month === 12 ? year + 1 : year;
  const startAt =
    Date.UTC(windowYear, CHRISTMAS_SEASONAL_START_MONTH - 1, CHRISTMAS_SEASONAL_START_DAY) -
    CAIRO_WINTER_OFFSET_MS;
  const expiresAt =
    Date.UTC(windowYear, CHRISTMAS_SEASONAL_START_MONTH - 1, CHRISTMAS_SEASONAL_END_DAY + 1) -
    CAIRO_WINTER_OFFSET_MS;
  return {
    startAt,
    expiresAt,
    active: now >= startAt && now < expiresAt,
  };
}

/**
 * True during the Christmas suggestion window (Dec 25 – Jan 7, Cairo time).
 * Used only to surface a non-blocking hint; never auto-enables the mode.
 */
export function isChristmasSuggestionDate(
  date: Date,
  timeZone: string = SEASONAL_TIMEZONE,
): boolean {
  const { month, day } = getLocalDateParts(date, timeZone);
  if (month === 12 && day >= 25) return true;
  if (month === 1 && day <= 7) return true;
  return false;
}

export function getWinterSeasonFeatures(
  phase: WinterSeasonPhase,
): WinterSeasonFeatures {
  switch (phase) {
    case "christmas_wonderland":
      return {
        isActive: true,
        phase,
        showSanta: true,
        showNativity: false,
        showStarOfBethlehem: false,
        showSnow: true,
        snowIntensity: "normal",
        showWinterTrees: true,
        showFestiveDecor: true,
      };
    case "coptic_nativity":
      return {
        isActive: true,
        phase,
        showSanta: false,
        showNativity: true,
        showStarOfBethlehem: true,
        showSnow: true,
        snowIntensity: "gentle",
        showWinterTrees: true,
        showFestiveDecor: true,
      };
    case "extended_winter":
      return {
        isActive: true,
        phase,
        showSanta: false,
        showNativity: false,
        showStarOfBethlehem: false,
        showSnow: true,
        snowIntensity: "subtle",
        showWinterTrees: true,
        showFestiveDecor: false,
      };
    case "default":
    default:
      return {
        isActive: false,
        phase: "default",
        showSanta: false,
        showNativity: false,
        showStarOfBethlehem: false,
        showSnow: false,
        snowIntensity: "none",
        showWinterTrees: false,
        showFestiveDecor: false,
      };
  }
}

export function resolveWinterSeasonState(options?: {
  dateProvider?: DateProvider;
  timeZone?: string;
  previewPhase?: WinterSeasonPhase | null;
}): WinterSeasonState {
  const dateProvider = options?.dateProvider ?? (() => new Date());
  const timeZone = options?.timeZone ?? SEASONAL_TIMEZONE;
  const now = dateProvider();
  const { dateKey } = getLocalDateParts(now, timeZone);
  const phase =
    options?.previewPhase && isWinterSeasonPhase(options.previewPhase)
      ? options.previewPhase
      : resolveWinterPhase(now, timeZone);

  return {
    ...getWinterSeasonFeatures(phase),
    dateKey,
    timeZone,
  };
}
