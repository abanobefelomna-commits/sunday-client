"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { applyChristmasMode } from "../lib/christmas-mode";
import {
  getWinterSeasonFeatures,
  resolveWinterPhase,
  SEASONAL_TIMEZONE,
  type DateProvider,
  type WinterSeasonFeatures,
  type WinterSeasonPhase,
} from "../lib/seasonal-calendar";
import { SeasonalCalendarSync } from "./SeasonalCalendarSync";

interface ChristmasModeContextValue {
  enabled: boolean;
  phase: WinterSeasonPhase;
  features: WinterSeasonFeatures;
  toggle: () => void;
  disable: () => void;
  applyPhase: (phase: WinterSeasonPhase) => void;
}

const ChristmasModeContext = createContext<ChristmasModeContextValue | null>(null);

export function ChristmasModeProvider({
  children,
  dateProvider,
}: {
  children: ReactNode;
  dateProvider?: DateProvider;
}) {
  const [enabled, setEnabled] = useState(false);
  const [phase, setPhase] = useState<WinterSeasonPhase>("default");

  const resolveActivePhase = useCallback((): WinterSeasonPhase => {
    const now = dateProvider ? dateProvider() : new Date();
    const calendarPhase = resolveWinterPhase(now, SEASONAL_TIMEZONE);
    return calendarPhase === "default" ? "christmas_wonderland" : calendarPhase;
  }, [dateProvider]);

  const applyPhase = useCallback((nextPhase: WinterSeasonPhase) => {
    const active = nextPhase !== "default";
    applyChristmasMode(active, document.documentElement, nextPhase);
    setEnabled((prev) => (prev === active ? prev : active));
    setPhase((prev) => (prev === nextPhase ? prev : nextPhase));
    if (!active) {
      void import("../lib/christmas-audio").then((m) => m.getChristmasAudio().stop());
    }
  }, []);

  const toggle = useCallback(() => {
    const next = !enabled;
    const nextPhase = next ? resolveActivePhase() : "default";
    applyChristmasMode(next, document.documentElement, nextPhase);
    setEnabled(next);
    setPhase(nextPhase);
    if (!next) {
      void import("../lib/christmas-audio").then((m) => m.getChristmasAudio().stop());
    }
  }, [enabled, resolveActivePhase]);

  const disable = useCallback(() => {
    applyChristmasMode(false, document.documentElement, "default");
    setEnabled(false);
    setPhase("default");
    void import("../lib/christmas-audio").then((m) => m.getChristmasAudio().stop());
  }, []);

  const features = useMemo(
    () => getWinterSeasonFeatures(enabled ? phase : "default"),
    [enabled, phase],
  );

  return (
    <ChristmasModeContext.Provider
      value={{ enabled, phase, features, toggle, disable, applyPhase }}
    >
      <SeasonalCalendarSync applyPhase={applyPhase} dateProvider={dateProvider} />
      {children}
    </ChristmasModeContext.Provider>
  );
}

export function useChristmasMode(): ChristmasModeContextValue {
  const value = useContext(ChristmasModeContext);
  if (!value) {
    throw new Error("useChristmasMode must be used within ChristmasModeProvider");
  }
  return value;
}

/**
 * Optional variant for shared UI primitives that may render outside the
 * provider (tests, standalone previews). Christmas-only enhancements stay off
 * when no provider is mounted.
 */
export function useChristmasModeOptional(): ChristmasModeContextValue | null {
  return useContext(ChristmasModeContext);
}
