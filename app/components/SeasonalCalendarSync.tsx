"use client";

import { useEffect } from "react";
import type { DateProvider } from "../lib/seasonal-calendar";

const SEASONAL_SYNC_INTERVAL_MS = 60_000;

/**
 * Notifies the provider when the wall clock may have crossed a seasonal
 * boundary. It never enables or disables Christmas mode by itself: the mode is
 * always opt-in through the manual toggle (or a church-wide policy).
 */
export function SeasonalCalendarSync({
  onTick,
  dateProvider,
}: {
  onTick: (date: Date) => void;
  dateProvider?: DateProvider;
}) {
  useEffect(() => {
    const tick = () => onTick(dateProvider ? dateProvider() : new Date());
    tick();

    const timerId = window.setInterval(tick, SEASONAL_SYNC_INTERVAL_MS);
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === "hidden") return;
      tick();
    };
    window.addEventListener("focus", handleVisibilityOrFocus);
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);

    return () => {
      window.clearInterval(timerId);
      window.removeEventListener("focus", handleVisibilityOrFocus);
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
    };
  }, [dateProvider, onTick]);

  return null;
}
