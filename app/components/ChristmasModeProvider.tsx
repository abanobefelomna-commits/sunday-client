"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import {
  applyChristmasMode,
  isChristmasModeExcludedPath,
  type ChristmasTrialState,
} from "../lib/christmas-mode";
import {
  getWinterSeasonFeatures,
  type WinterSeasonFeatures,
  type WinterSeasonPhase,
} from "../lib/seasonal-calendar";

const ChristmasSnowyStyles = dynamic(
  () => import("./ChristmasSnowyStyles").then((m) => m.ChristmasSnowyStyles),
  { ssr: false },
);

interface ChristmasModeContextValue {
  enabled: boolean;
  phase: WinterSeasonPhase;
  features: WinterSeasonFeatures;
}

const ChristmasModeContext = createContext<ChristmasModeContextValue | null>(null);
const STATUS_REFRESH_MS = 60_000;

export function ChristmasModeProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const excluded = isChristmasModeExcludedPath(pathname);
  const [schedule, setSchedule] = useState<{ enabled: boolean; pathname: string | null }>({
    enabled: false,
    pathname: null,
  });
  const expirationTimer = useRef<number | null>(null);
  const enabled = !excluded && schedule.pathname === pathname && schedule.enabled;
  const phase: WinterSeasonPhase = enabled ? "christmas_wonderland" : "default";

  const refreshSchedule = useCallback(async (signal?: AbortSignal) => {
    const requestStartedAt = performance.now();
    try {
      const response = await fetch("/api/seasonal/christmas-trial", {
        cache: "no-store",
        signal,
      });
      if (!response.ok) throw new Error("Seasonal schedule unavailable");
      const state = (await response.json()) as ChristmasTrialState;
      if (signal?.aborted) return;

      const roundTripMs = performance.now() - requestStartedAt;
      const remaining = state.expiresAt
        ? Date.parse(state.expiresAt) - Date.parse(state.serverNow) -
          roundTripMs / 2
        : 0;
      const active = !excluded && state.enabled && Number.isFinite(remaining) && remaining > 0;
      setSchedule({ enabled: active, pathname });

      if (active) {
        // Anchor the exact expiration to the monotonic clock so device clock
        // changes cannot extend the trial. The API refresh also corrects drift.
        if (expirationTimer.current !== null) window.clearTimeout(expirationTimer.current);
        expirationTimer.current = window.setTimeout(() => {
          expirationTimer.current = null;
          setSchedule({ enabled: false, pathname });
        }, remaining);
      } else if (expirationTimer.current !== null) {
        window.clearTimeout(expirationTimer.current);
        expirationTimer.current = null;
      }
    } catch {
      if (!signal?.aborted) setSchedule({ enabled: false, pathname });
    }
  }, [excluded, pathname]);

  useEffect(() => {
    if (excluded) {
      if (expirationTimer.current !== null) window.clearTimeout(expirationTimer.current);
      expirationTimer.current = null;
      applyChristmasMode(false, document.documentElement);
      return;
    }

    const controller = new AbortController();
    const initialRefresh = window.setTimeout(
      () => void refreshSchedule(controller.signal),
      0,
    );
    const poll = window.setInterval(() => {
      if (document.visibilityState === "hidden" || !navigator.onLine) return;
      void refreshSchedule();
    }, STATUS_REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshSchedule();
    };
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      controller.abort();
      window.clearTimeout(initialRefresh);
      if (expirationTimer.current !== null) window.clearTimeout(expirationTimer.current);
      expirationTimer.current = null;
      window.clearInterval(poll);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [excluded, pathname, refreshSchedule]);

  useEffect(() => {
    applyChristmasMode(enabled && !excluded, document.documentElement, phase);
    if (!enabled) {
      void import("../lib/christmas-audio").then((m) => m.getChristmasAudio().stop());
    }
  }, [enabled, excluded, phase]);

  const features = useMemo(
    () => getWinterSeasonFeatures(enabled ? phase : "default"),
    [enabled, phase],
  );

  return (
    <ChristmasModeContext.Provider value={{ enabled: enabled && !excluded, phase, features }}>
      {enabled && !excluded ? <ChristmasSnowyStyles /> : null}
      {children}
    </ChristmasModeContext.Provider>
  );
}

export function useChristmasMode(): ChristmasModeContextValue {
  const value = useContext(ChristmasModeContext);
  if (!value) throw new Error("useChristmasMode must be used within ChristmasModeProvider");
  return value;
}

export function useChristmasModeOptional(): ChristmasModeContextValue | null {
  return useContext(ChristmasModeContext);
}
