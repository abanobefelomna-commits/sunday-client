/**
 * Pure helpers for the Christmas insights dashboard and follow-up board.
 * No React, DOM or network dependencies so they can be unit-tested directly.
 */

export type BulbTone = "gold" | "green" | "amber" | "red" | "muted";

export const DEFAULT_CLASS_GOAL = 85;

export const CLASS_BULB_COLORS: Record<BulbTone, string> = {
  gold: "#ffd23f",
  green: "#1fbf75",
  amber: "#ff9f43",
  red: "#ff3b4e",
  muted: "#b8ae94",
};

export function normalizeGoal(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_CLASS_GOAL;
  return Math.min(100, Math.max(1, Math.round(value)));
}

/** Maps a class attendance rate to a festive bulb tone against a configurable goal. */
export function classBulbTone(
  rate: number | null | undefined,
  goal: number = DEFAULT_CLASS_GOAL,
): BulbTone {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) return "muted";
  const target = normalizeGoal(goal);
  if (rate >= target) return "gold";
  if (rate >= 70) return "green";
  if (rate >= 50) return "amber";
  return "red";
}

export function classBulbColor(
  rate: number | null | undefined,
  goal: number = DEFAULT_CLASS_GOAL,
): string {
  return CLASS_BULB_COLORS[classBulbTone(rate, goal)];
}

export function hasChristmasStar(
  overallRate: number | null | undefined,
  goal: number = DEFAULT_CLASS_GOAL,
): boolean {
  return (
    typeof overallRate === "number" &&
    Number.isFinite(overallRate) &&
    overallRate >= normalizeGoal(goal)
  );
}

export interface TreeClassInput {
  id: string;
  name: string;
  rate: number | null;
}

export interface TreeBulb extends TreeClassInput {
  tone: BulbTone;
  color: string;
  atGoal: boolean;
}

export function buildClassBulbs<T extends TreeClassInput>(
  classes: T[],
  goal: number = DEFAULT_CLASS_GOAL,
): Array<T & { tone: BulbTone; color: string; atGoal: boolean }> {
  const target = normalizeGoal(goal);
  return classes.map((item) => {
    const tone = classBulbTone(item.rate, target);
    return {
      ...item,
      tone,
      color: CLASS_BULB_COLORS[tone],
      atGoal: tone === "gold",
    };
  });
}

/* ------------------------------- Follow-up board ------------------------------- */

export const BOARD_COLUMNS = ["new", "contacted", "visit", "done"] as const;
export type BoardColumn = (typeof BOARD_COLUMNS)[number];

export interface BoardCaseInput {
  id: string;
  status: string;
}

/**
 * Splits cases into the four pastoral board columns.
 * - open -> new
 * - in_progress -> visit when the case is marked as a visitation/visit step locally, otherwise contacted
 * - resolved -> done
 * - dismissed -> archived (omitted from the active board)
 */
export function splitFollowUpBoard<T extends BoardCaseInput>(
  cases: T[],
  visitIds: ReadonlySet<string> = new Set(),
): Record<BoardColumn, T[]> {
  const columns: Record<BoardColumn, T[]> = {
    new: [],
    contacted: [],
    visit: [],
    done: [],
  };
  for (const item of cases) {
    if (item.status === "open") columns.new.push(item);
    else if (item.status === "in_progress") {
      if (visitIds.has(item.id)) columns.visit.push(item);
      else columns.contacted.push(item);
    } else if (item.status === "resolved") columns.done.push(item);
  }
  return columns;
}

export function boardColumnToStatus(
  column: BoardColumn,
): "open" | "in_progress" | "resolved" {
  if (column === "new") return "open";
  if (column === "done") return "resolved";
  return "in_progress";
}

/* ---------------------------------- Charts ---------------------------------- */

export interface WeeklyRateInput {
  bucket: string;
  total: number;
  present: number;
  absent?: number;
  late?: number;
  excused?: number;
  rate?: number | null;
}

export function weeklyRateSeries(
  weekly: WeeklyRateInput[],
  limit = 8,
): Array<{ bucket: string; rate: number | null }> {
  return weekly.slice(-limit).map((item) => {
    if (typeof item.rate === "number" && Number.isFinite(item.rate)) {
      return { bucket: item.bucket, rate: Math.max(0, Math.min(100, item.rate)) };
    }
    if (!item.total) return { bucket: item.bucket, rate: null };
    const attended = item.present + (item.late ?? 0);
    return {
      bucket: item.bucket,
      rate: Math.round((attended / item.total) * 1000) / 10,
    };
  });
}

/* -------------------------------- Countdown -------------------------------- */

/** Coptic Christmas is celebrated on 7 January (Gregorian calendar). */
export function copticChristmasTarget(now: Date = new Date()): Date {
  const year = now.getFullYear();
  const isChristmasDay = now.getMonth() === 0 && now.getDate() === 7;
  if (isChristmasDay) return new Date(now.getTime());
  const current = new Date(year, 0, 7, 0, 0, 0, 0);
  if (now.getTime() < current.getTime()) return current;
  return new Date(year + 1, 0, 7, 0, 0, 0, 0);
}

export function countdownParts(totalMs: number): {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
} {
  const clamped = Math.max(0, Math.floor(totalMs / 1000));
  return {
    days: Math.floor(clamped / 86400),
    hours: Math.floor((clamped % 86400) / 3600),
    minutes: Math.floor((clamped % 3600) / 60),
    seconds: clamped % 60,
  };
}

export function countdownToChristmas(now: Date = new Date()): {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
} {
  return countdownParts(copticChristmasTarget(now).getTime() - now.getTime());
}
