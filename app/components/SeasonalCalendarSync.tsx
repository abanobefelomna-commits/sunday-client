"use client";

import { useEffect } from "react";
import {
  getNextSeasonalSyncDelayMs,
  resolveWinterSeasonState,
  SEASONAL_AUTO_ACTIVATION_ENABLED,
  SEASONAL_TIMEZONE,
  type DateProvider,
  type WinterSeasonPhase,
} from "../lib/seasonal-calendar";

/**
 * Synchronizes the seasonal theme with the Africa/Cairo calendar when
 * automatic activation is enabled. Runs client-side after hydration so SSR and
 * initial client HTML always match.
 */
export function SeasonalCalendarSync({
  applyPhase,
  dateProvider,
  autoActivate = SEASONAL_AUTO_ACTIVATION_ENABLED,
}: {
  applyPhase: (phase: WinterSeasonPhase) => void;
  dateProvider?: DateProvider;
  autoActivate?: boolean;
}) {
  useEffect(() => {
    if (!autoActivate) return;

    let timerId: number | undefined;
    let disposed = false;

    const sync = () => {
      if (disposed) return;
      const now = dateProvider ? dateProvider() : new Date();
      const state = resolveWinterSeasonState({
        dateProvider: () => now,
        timeZone: SEASONAL_TIMEZONE,
      });
      applyPhase(state.phase);

      const delayMs = getNextSeasonalSyncDelayMs(now);
      timerId = window.setTimeout(sync, delayMs);
    };

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === "hidden") return;
      if (timerId !== undefined) {
        window.clearTimeout(timerId);
      }
      sync();
    };

    sync();
    window.addEventListener("focus", handleVisibilityOrFocus);
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);

    return () => {
      disposed = true;
      if (timerId !== undefined) {
        window.clearTimeout(timerId);
      }
      window.removeEventListener("focus", handleVisibilityOrFocus);
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
    };
  }, [applyPhase, autoActivate, dateProvider]);

  return null;
}
