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
);

interface ChristmasModeContextValue {
  enabled: boolean;
  phase: WinterSeasonPhase;
  features: WinterSeasonFeatures;
}

const ChristmasModeContext = createContext<ChristmasModeContextValue | null>(null);
const STATUS_REFRESH_MS = 60_000;

export function ChristmasModeProvider({
  children,
  initialSchedule,
}: {
  children: ReactNode;
  initialSchedule?: ChristmasTrialState;
}) {
  const pathname = usePathname();
  const excluded = isChristmasModeExcludedPath(pathname);
  // The season belongs to the deployment, not to a page. It starts from the
  // server answer and survives navigations, so the theme is never torn down
  // and rebuilt between screens.
  const [scheduleEnabled, setScheduleEnabled] = useState(() => Boolean(initialSchedule?.enabled));
  const expirationTimer = useRef<number | null>(null);
  const expirationDeadline = useRef<number | null>(null);
  const lastSchedule = useRef<ChristmasTrialState | undefined>(initialSchedule);
  const wasActive = useRef(false);
  const enabled = !excluded && scheduleEnabled;
  const phase: WinterSeasonPhase = enabled ? "christmas_wonderland" : "default";

  const armExpiration = useCallback((remaining: number) => {
    if (expirationTimer.current !== null) window.clearTimeout(expirationTimer.current);
    expirationTimer.current = window.setTimeout(() => {
      expirationTimer.current = null;
      expirationDeadline.current = null;
      setScheduleEnabled(false);
    }, remaining);
  }, []);

  const refreshSchedule = useCallback(
    async (signal?: AbortSignal) => {
      const requestStartedAt = performance.now();
      try {
        const response = await fetch("/api/seasonal/christmas-trial", {
          cache: "no-store",
          signal,
        });
        if (!response.ok) throw new Error("Seasonal schedule unavailable");
        const state = (await response.json()) as ChristmasTrialState;
        if (signal?.aborted) return;
        lastSchedule.current = state;

        const roundTripMs = performance.now() - requestStartedAt;
        const remaining = state.expiresAt
          ? Date.parse(state.expiresAt) - Date.parse(state.serverNow) - roundTripMs / 2
          : 0;
        const active = !excluded && state.enabled && Number.isFinite(remaining) && remaining > 0;
        setScheduleEnabled(active);

        if (active) {
          // Anchor the exact expiration to the monotonic clock so device clock
          // changes cannot extend the trial. The API refresh also corrects drift.
          expirationDeadline.current = performance.now() + remaining;
          armExpiration(remaining);
        } else {
          expirationDeadline.current = null;
          if (expirationTimer.current !== null) {
            window.clearTimeout(expirationTimer.current);
            expirationTimer.current = null;
          }
        }
      } catch {
        // A failed refresh keeps the last known answer; the next poll retries.
      }
    },
    [armExpiration, excluded],
  );

  useEffect(() => {
    if (excluded) {
      if (expirationTimer.current !== null) window.clearTimeout(expirationTimer.current);
      expirationTimer.current = null;
      applyChristmasMode(false, document.documentElement);
      return;
    }

    const controller = new AbortController();
    let initialRefresh: number | undefined;

    // When SSR already resolved an active season, reuse that exact answer and
    // only arm its expiration. Fetching again at hydration doubled the request
    // on every page load while Christmas mode was active.
    if (lastSchedule.current?.enabled) {
      if (expirationDeadline.current === null) {
        const state = lastSchedule.current;
        const remaining = state.expiresAt
          ? Date.parse(state.expiresAt) - Date.parse(state.serverNow)
          : 0;
        if (Number.isFinite(remaining) && remaining > 0) {
          expirationDeadline.current = performance.now() + remaining;
        } else {
          expirationDeadline.current = 0;
        }
      }
      const remaining = (expirationDeadline.current ?? 0) - performance.now();
      if (remaining > 0) {
        setScheduleEnabled(true);
        armExpiration(remaining);
      } else {
        setScheduleEnabled(false);
      }
    } else {
      initialRefresh = window.setTimeout(() => void refreshSchedule(controller.signal), 0);
    }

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
      if (initialRefresh !== undefined) window.clearTimeout(initialRefresh);
      if (expirationTimer.current !== null) window.clearTimeout(expirationTimer.current);
      expirationTimer.current = null;
      window.clearInterval(poll);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [armExpiration, excluded, refreshSchedule]);

  useEffect(() => {
    applyChristmasMode(enabled && !excluded, document.documentElement, phase);
    if (enabled && !excluded) {
      wasActive.current = true;
    } else if (wasActive.current) {
      // Only tear down the audio engine after it was actually used; normal
      // pages never download the audio module.
      wasActive.current = false;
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
