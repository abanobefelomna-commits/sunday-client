"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";
import {
  applyChristmasMode,
  CHRISTMAS_MODE_DISABLED_VALUE,
  CHRISTMAS_MODE_ENABLED_VALUE,
  CHRISTMAS_MODE_STORAGE_KEY,
  DEFAULT_CHRISTMAS_MODE_POLICY,
  isChristmasModeChurchPolicy,
  isChristmasModeExcludedPath,
  isChristmasModeToggleAvailable,
  parseChristmasModePreference,
  resolveChristmasModeEnabled,
  type ChristmasModeChurchPolicy,
  type ChristmasModePreference,
} from "../lib/christmas-mode";
import {
  getWinterSeasonFeatures,
  isChristmasSuggestionDate,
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
  policy: ChristmasModeChurchPolicy;
  toggleAvailable: boolean;
  /** True during Dec 25 – Jan 7 when the month suggests Christmas mode. */
  suggested: boolean;
  toggle: () => void;
  disable: () => void;
}

const ChristmasModeContext = createContext<ChristmasModeContextValue | null>(null);

const subscribeHydration = () => () => {};
const getClientHydrated = () => true;
const getServerHydrated = () => false;

function activePhaseFor(date: Date): WinterSeasonPhase {
  const calendarPhase = resolveWinterPhase(date, SEASONAL_TIMEZONE);
  // Manual Christmas mode works year-round; outside the winter calendar it
  // falls back to the classic Christmas Wonderland palette.
  return calendarPhase === "default" ? "christmas_wonderland" : calendarPhase;
}

export function ChristmasModeProvider({
  children,
  dateProvider,
}: {
  children: ReactNode;
  dateProvider?: DateProvider;
}) {
  const pathname = usePathname();
  const excluded = isChristmasModeExcludedPath(pathname);

  const [preference, setPreference] = useState<ChristmasModePreference>(null);
  // Flips from false (SSR/hydration snapshot) to true after hydration without
  // a synchronous setState inside an effect.
  const hydrated = useSyncExternalStore(
    subscribeHydration,
    getClientHydrated,
    getServerHydrated,
  );
  const [policy, setPolicy] = useState<ChristmasModeChurchPolicy>(
    DEFAULT_CHRISTMAS_MODE_POLICY,
  );
  const [now, setNow] = useState<Date>(() => new Date());

  // Restore the local preference after mount. The inline bootstrap script
  // already applied `data-christmas` before paint, so there is no flash.
  useEffect(() => {
    const readStored = (raw?: string | null) => {
      let value = raw;
      if (value === undefined) {
        try {
          value = window.localStorage.getItem(CHRISTMAS_MODE_STORAGE_KEY);
        } catch {
          value = null;
        }
      }
      setPreference(parseChristmasModePreference(value));
    };

    readStored();
    const onStorage = (event: StorageEvent) => {
      if (event.key === CHRISTMAS_MODE_STORAGE_KEY) readStored(event.newValue);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // Church-wide policy from the unified seasonal settings endpoint. Public
  // landing/demo routes skip this entirely.
  useEffect(() => {
    if (excluded) return;
    let cancelled = false;
    fetch("/api/public/seasonal-theme", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { christmasMode?: unknown } | null) => {
        if (cancelled) return;
        if (isChristmasModeChurchPolicy(payload?.christmasMode)) {
          setPolicy(payload.christmasMode);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [excluded]);

  const enabled = excluded
    ? false
    : resolveChristmasModeEnabled({ preference, policy });
  const phase: WinterSeasonPhase = enabled ? activePhaseFor(now) : "default";
  const suggested =
    !excluded && policy === "optional" && isChristmasSuggestionDate(now, SEASONAL_TIMEZONE);

  // Apply the root attributes (and restore the default) on every change. Wait
  // for hydration so the bootstrap-applied attribute is not cleared first.
  useEffect(() => {
    if (!hydrated && !excluded) return;
    applyChristmasMode(enabled, document.documentElement, phase);
    if (!enabled) {
      void import("../lib/christmas-audio").then((m) => m.getChristmasAudio().stop());
    }
  }, [enabled, excluded, hydrated, phase]);

  const toggle = useCallback(() => {
    if (!isChristmasModeToggleAvailable(policy)) return;
    const next = preference !== "enabled";
    const storedValue = next
      ? CHRISTMAS_MODE_ENABLED_VALUE
      : CHRISTMAS_MODE_DISABLED_VALUE;
    try {
      window.localStorage.setItem(CHRISTMAS_MODE_STORAGE_KEY, storedValue);
    } catch {
      // Storage can be blocked; the preference still applies to this page.
    }
    setPreference(next ? "enabled" : "disabled");
  }, [policy, preference]);

  const disable = useCallback(() => {
    try {
      window.localStorage.setItem(
        CHRISTMAS_MODE_STORAGE_KEY,
        CHRISTMAS_MODE_DISABLED_VALUE,
      );
    } catch {
      // ignore blocked storage
    }
    setPreference("disabled");
  }, []);

  const handleTick = useCallback((date: Date) => {
    setNow((prev) => (prev.getTime() === date.getTime() ? prev : date));
  }, []);

  const features = useMemo(
    () => getWinterSeasonFeatures(enabled ? phase : "default"),
    [enabled, phase],
  );

  const toggleAvailable = !excluded && isChristmasModeToggleAvailable(policy);

  return (
    <ChristmasModeContext.Provider
      value={{
        enabled,
        phase,
        features,
        policy,
        toggleAvailable,
        suggested,
        toggle,
        disable,
      }}
    >
      {excluded ? null : (
        <SeasonalCalendarSync onTick={handleTick} dateProvider={dateProvider} />
      )}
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
