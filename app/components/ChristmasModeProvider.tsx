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
}

const ChristmasModeContext = createContext<ChristmasModeContextValue | null>(null);

export function ChristmasModeProvider({ children }: { children: ReactNode }) {
  const [enabled, setEnabled] = useState(false);

  const toggle = useCallback(() => {
    const next = !enabled;
    applyChristmasMode(next, document.documentElement);
    setEnabled(next);
  }, [enabled]);

  return (
    <ChristmasModeContext.Provider value={{ enabled, toggle }}>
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
