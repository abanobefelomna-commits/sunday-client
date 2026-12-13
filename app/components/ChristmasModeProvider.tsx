"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import {
  applyChristmasMode,
  CHRISTMAS_MODE_STORAGE_KEY,
  isChristmasModeEnabled,
} from "../lib/christmas-mode";

interface ChristmasModeContextValue {
  enabled: boolean;
  toggle: () => void;
}

const ChristmasModeContext = createContext<ChristmasModeContextValue | null>(null);

export function ChristmasModeProvider({ children }: { children: ReactNode }) {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    const applyStoredPreference = (value?: string | null) => {
      let storedValue = value;
      if (storedValue === undefined) {
        try {
          storedValue = window.localStorage.getItem(CHRISTMAS_MODE_STORAGE_KEY);
        } catch {
          storedValue = null;
        }
      }

      const next = isChristmasModeEnabled(storedValue);
      applyChristmasMode(next, document.documentElement);
      setEnabled(next);
    };

    applyStoredPreference();
    const onStorage = (event: StorageEvent) => {
      if (event.key === CHRISTMAS_MODE_STORAGE_KEY) {
        applyStoredPreference(event.newValue);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const toggle = useCallback(() => {
    const next = document.documentElement.getAttribute("data-christmas") !== "true";
    applyChristmasMode(next, document.documentElement, (value) =>
      window.localStorage.setItem(CHRISTMAS_MODE_STORAGE_KEY, value),
    );
    setEnabled(next);
  }, []);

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
