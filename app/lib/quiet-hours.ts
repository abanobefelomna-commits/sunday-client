/**
 * Quiet-hours policy for device push notifications.
 *
 * In-app notifications are still recorded so nothing is lost; only the push
 * delivery is deferred/suppressed while the recipient is asleep. Evaluation is
 * always in the church's timezone, not the server's or the device's.
 */

import { localHour } from "./coptic-date";

export interface QuietHoursSettings {
  enabled: boolean;
  /** 0–23 local hour when quiet time starts. */
  startHour: number;
  /** 0–23 local hour when quiet time ends (exclusive). */
  endHour: number;
}

export const DEFAULT_QUIET_HOURS: QuietHoursSettings = {
  enabled: false,
  startHour: 22,
  endHour: 7,
};

export interface QuietHoursEvaluation {
  quiet: boolean;
  localHour: number;
  startHour: number;
  endHour: number;
}

export function clampHour(value: unknown, fallback: number): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(23, Math.max(0, Math.floor(number)));
}

/** True when the local hour falls inside [start, end), handling midnight. */
export function isHourInQuietRange(hour: number, startHour: number, endHour: number): boolean {
  const hourValue = ((Math.floor(hour) % 24) + 24) % 24;
  const start = clampHour(startHour, DEFAULT_QUIET_HOURS.startHour);
  const end = clampHour(endHour, DEFAULT_QUIET_HOURS.endHour);
  if (start === end) return false;
  if (start < end) return hourValue >= start && hourValue < end;
  return hourValue >= start || hourValue < end;
}

export function evaluateQuietHours(
  date: Date,
  timeZone: string,
  settings: QuietHoursSettings,
): QuietHoursEvaluation {
  const hour = localHour(date, timeZone);
  const startHour = clampHour(settings.startHour, DEFAULT_QUIET_HOURS.startHour);
  const endHour = clampHour(settings.endHour, DEFAULT_QUIET_HOURS.endHour);
  return {
    quiet: settings.enabled && isHourInQuietRange(hour, startHour, endHour),
    localHour: hour,
    startHour,
    endHour,
  };
}
