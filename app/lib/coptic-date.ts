/**
 * Coptic calendar helpers.
 *
 * Conversion is delegated to the runtime ICU Coptic calendar, which handles
 * leap years and the 13th (little) month correctly. Every conversion takes an
 * explicit IANA timezone so a church in Cairo and a church in New York see the
 * commemoration belonging to their own local day.
 */

export interface CopticDate {
  year: number;
  /** 1 = Thout … 12 = Mesra, 13 = Nasie (little month). */
  month: number;
  day: number;
  monthNameAr: string;
  monthNameEn: string;
  /** Stable key for idempotency: 1742-4-29. */
  key: string;
}

export const COPTIC_MONTHS_AR = [
  "توت",
  "بابه",
  "هاتور",
  "كيهك",
  "طوبة",
  "أمشير",
  "برمهات",
  "برمودة",
  "بشنس",
  "بؤونة",
  "أبيب",
  "مسرى",
  "النسيء",
] as const;

export const COPTIC_MONTHS_EN = [
  "Thout",
  "Paopi",
  "Hathor",
  "Kiahk",
  "Tobi",
  "Amshir",
  "Baramhat",
  "Baramouda",
  "Bashans",
  "Paoni",
  "Epip",
  "Mesra",
  "Nasie",
] as const;

const COPTIC_FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();

function copticFormatter(timeZone: string): Intl.DateTimeFormat {
  const cached = COPTIC_FORMATTER_CACHE.get(timeZone);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat("en-u-ca-coptic-nu-latn", {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    timeZone,
  });
  COPTIC_FORMATTER_CACHE.set(timeZone, formatter);
  return formatter;
}

function safeTimeZone(timeZone: string): string {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format(new Date());
    return timeZone;
  } catch {
    return "Africa/Cairo";
  }
}

export function copticDateFor(date: Date, timeZone = "Africa/Cairo"): CopticDate {
  const tz = safeTimeZone(timeZone);
  const parts = copticFormatter(tz).formatToParts(date);
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const month = Number.parseInt(read("month"), 10);
  const day = Number.parseInt(read("day"), 10);
  const year = Number.parseInt(read("year"), 10);

  if (!Number.isFinite(month) || !Number.isFinite(day) || !Number.isFinite(year)) {
    throw new Error("COPTIC_DATE_UNAVAILABLE");
  }

  const monthIndex = Math.min(12, Math.max(0, month - 1));
  return {
    year,
    month,
    day,
    monthNameAr: COPTIC_MONTHS_AR[monthIndex] ?? "",
    monthNameEn: COPTIC_MONTHS_EN[monthIndex] ?? "",
    key: `${year}-${month}-${day}`,
  };
}

/** YYYY-MM-DD for the given IANA timezone (never the device timezone). */
export function localDateKey(date: Date, timeZone = "Africa/Cairo"): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: safeTimeZone(timeZone),
  }).formatToParts(date);
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${read("year")}-${read("month")}-${read("day")}`;
}

/** Local wall-clock hour (0–23) for quiet-hours evaluation. */
export function localHour(date: Date, timeZone = "Africa/Cairo"): number {
  const value = new Intl.DateTimeFormat("en-US", {
    hour: "2-digit",
    hour12: false,
    timeZone: safeTimeZone(timeZone),
  }).format(date);
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed % 24 : 0;
}

export function formatCopticDate(coptic: CopticDate, locale: "ar" | "en"): string {
  return locale === "en"
    ? `${coptic.day} ${coptic.monthNameEn} ${coptic.year} AM`
    : `${coptic.day} ${coptic.monthNameAr} ${coptic.year} للشهداء`;
}
