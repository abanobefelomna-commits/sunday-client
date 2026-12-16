"use client";

import { useEffect } from "react";
import {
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

    const sync = () => {
      const state = resolveWinterSeasonState({
        dateProvider,
        timeZone: SEASONAL_TIMEZONE,
      });
      applyPhase(state.phase);
    };

    sync();
    // Re-evaluate periodically so midnight transitions in Africa/Cairo take
    // effect automatically without requiring a page reload.
    const interval = window.setInterval(sync, 60_000 * 15);
    return () => window.clearInterval(interval);
  }, [applyPhase, autoActivate, dateProvider]);

  return null;
}
