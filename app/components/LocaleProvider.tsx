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
import {
  LOCALE_COOKIE,
  LOCALE_STORAGE_KEY,
  buildLocaleCookie,
  isLocale,
  localeDirection,
  normalizeLocale,
  type Locale,
} from "../lib/locale";
import { getStoredUser, updateUserProfile } from "../lib/api";

interface LocaleContextValue {
  locale: Locale;
  direction: "rtl" | "ltr";
  setLocale: (value: string, persistToAccount?: boolean) => void;
}

const LocaleContext = createContext<LocaleContextValue | null>(null);

function hasLocaleCookie(): boolean {
  return document.cookie
    .split(";")
    .some((part) => part.trim().startsWith(`${LOCALE_COOKIE}=`));
}

export function LocaleProvider({
  initialLocale,
  children,
}: {
  initialLocale: Locale;
  children: ReactNode;
}) {
  const [locale, setLocaleState] = useState<Locale>(() => normalizeLocale(initialLocale));
  const migratedLegacyLocale = useRef(false);

  const applyLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    const root = document.documentElement;
    root.lang = next;
    root.dir = localeDirection(next);
    // Keep the server-readable cookie in sync immediately, before navigation.
    document.cookie = buildLocaleCookie(next);
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
    } catch {
      // Private browsing can reject storage; the cookie remains authoritative.
    }
  }, []);

  const setLocale = useCallback(
    (value: string, persistToAccount = true) => {
      if (!isLocale(value)) return;
      applyLocale(value);
      if (persistToAccount) {
        const user = getStoredUser();
        if (user?.id && (value === "ar" || value === "en")) {
          void updateUserProfile(user.id, { locale: value as "ar" | "en" }).catch(() => {
            // The local choice remains saved when a church has not applied the
            // optional account-locale migration yet or the member is offline.
          });
        }
      }
    },
    [applyLocale],
  );

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = localeDirection(locale);
  }, [locale]);

  useEffect(() => {
    if (migratedLegacyLocale.current) return;
    migratedLegacyLocale.current = true;
    // One-time migration for visitors who selected a language before the cookie
    // existed. The cookie always wins; localStorage is only a compatibility mirror.
    if (hasLocaleCookie()) return;
    try {
      const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
      if (isLocale(stored) && stored !== locale) {
        // This one-time state update imports the legacy localStorage preference.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        applyLocale(stored);
      } else {
        document.cookie = buildLocaleCookie(normalizeLocale(initialLocale));
      }
    } catch {
      document.cookie = buildLocaleCookie(locale);
    }
  }, [applyLocale, initialLocale, locale]);

  const value = useMemo<LocaleContextValue>(
    () => ({ locale, direction: localeDirection(locale), setLocale }),
    [locale, setLocale],
  );

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

const DEFAULT_VALUE: LocaleContextValue = {
  locale: "ar",
  direction: "rtl",
  setLocale: () => {},
};

export function useLocale(): LocaleContextValue {
  const context = useContext(LocaleContext);
  return context ?? DEFAULT_VALUE;
}
