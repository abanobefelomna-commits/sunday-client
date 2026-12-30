import type { Locale } from "./locale";

export type DashboardGreetingKey =
  | "dashboard.greetingMorning"
  | "dashboard.greetingAfternoon"
  | "dashboard.greetingEvening";

/** Time-of-day greeting based on the user's local clock hour (0–23). */
export function dashboardGreetingKey(hour: number): DashboardGreetingKey {
  const safeHour = ((Math.trunc(hour) % 24) + 24) % 24;
  if (safeHour < 12) return "dashboard.greetingMorning";
  if (safeHour < 18) return "dashboard.greetingAfternoon";
  return "dashboard.greetingEvening";
}

/** Long weekday date in the active UI language, using the user's local timezone. */
export function formatDashboardDate(date: Date, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-US", {
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(date);
}
