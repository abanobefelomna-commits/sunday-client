/**
 * Centralized seasonal calendar controller using the Africa/Cairo timezone.
 *
 * Phases:
 * - Phase A ("christmas_wonderland"): Dec 1 – Jan 1
 * - Phase B ("coptic_nativity"):      Jan 2 – Jan 7
 * - Phase C ("extended_winter"):      Jan 8 – Jan 28
 * - Phase D ("default"):              Jan 29 – Nov 30 (restores original theme)
 *
 * Activation gate:
 * `SEASONAL_AUTO_ACTIVATION_ENABLED` defaults to false during preparation so
 * the production appearance stays unchanged until explicitly enabled.
 */

export const SEASONAL_TIMEZONE = "Africa/Cairo";

export const SEASONAL_AUTO_ACTIVATION_ENABLED =
  typeof process !== "undefined" &&
  process.env.NEXT_PUBLIC_SEASONAL_AUTO_ACTIVATE === "true";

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

  if (month === 12 || (month === 1 && day === 1)) {
    return "christmas_wonderland";
  }
  if (month === 1 && day >= 2 && day <= 7) {
    return "coptic_nativity";
  }
  if (month === 1 && day >= 8 && day <= 28) {
    return "extended_winter";
  }
  return "default";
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
