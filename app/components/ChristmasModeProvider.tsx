"use client";

import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from "react";
import { applyChristmasMode } from "../lib/christmas-mode";

interface ChristmasModeContextValue {
  enabled: boolean;
  toggle: () => void;
  disable: () => void;
}

const ChristmasModeContext = createContext<ChristmasModeContextValue | null>(null);

export function ChristmasModeProvider({ children }: { children: ReactNode }) {
  const [enabled, setEnabled] = useState(false);

  const toggle = useCallback(() => {
    const next = !enabled;
    applyChristmasMode(next, document.documentElement);
    setEnabled(next);
    if (!next) {
      void import("../lib/christmas-audio").then((m) => m.getChristmasAudio().stop());
    }
  }, [enabled]);

  const disable = useCallback(() => {
    applyChristmasMode(false, document.documentElement);
    setEnabled(false);
    void import("../lib/christmas-audio").then((m) => m.getChristmasAudio().stop());
  }, []);

  return (
    <ChristmasModeContext.Provider value={{ enabled, toggle, disable }}>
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
