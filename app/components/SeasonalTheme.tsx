"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  SEASONAL_THEMES,
  isSeasonalThemeId,
  type SeasonalTheme,
  type SeasonalThemeId,
  type SeasonalThemeLanguage,
} from "../lib/seasonal-theme";
import { useI18n } from "../lib/app-i18n";
import { getStoredUser } from "../lib/api";

interface SeasonalThemeContextValue {
  theme: SeasonalTheme;
  preview: boolean;
  language: Exclude<SeasonalThemeLanguage, "auto">;
  setPreview: (id: SeasonalThemeId | null) => void;
}

const SeasonalThemeContext = createContext<SeasonalThemeContextValue>({
  theme: SEASONAL_THEMES.default,
  preview: false,
  language: "ar",
  setPreview: () => {},
});

const PREVIEW_KEY = "ss_season_preview";

export function SeasonalThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<SeasonalTheme>(SEASONAL_THEMES.default);
  const [preview, setPreviewState] = useState(false);
  const [language, setLanguage] = useState<"ar" | "en">("ar");

  const apply = useCallback((next: SeasonalTheme, isPreview: boolean, nextLanguage: "ar" | "en") => {
    setTheme(next);
    setPreviewState(isPreview);
    setLanguage(nextLanguage);
    const root = document.documentElement;
    root.dataset.season = next.id;
    root.style.setProperty("--season-accent", next.accent);
    root.style.setProperty("--season-accent-strong", next.accentStrong);
    root.style.setProperty("--season-accent-soft", next.accentSoft);
  }, []);

  const setPreview = useCallback(
    (id: SeasonalThemeId | null) => {
      try {
        if (id) window.sessionStorage.setItem(PREVIEW_KEY, id);
        else window.sessionStorage.removeItem(PREVIEW_KEY);
      } catch {
        // Preview is a convenience; storage may be unavailable.
      }
      if (id && isSeasonalThemeId(id)) {
        apply(SEASONAL_THEMES[id], true, language);
      } else {
        apply(SEASONAL_THEMES.default, false, language);
        window.dispatchEvent(new Event("ss:seasonal-theme-change"));
      }
    },
    [apply, language],
  );

  useEffect(() => {
    let cancelled = false;
    const loadTheme = () => {
      const churchId = getStoredUser()?.church?.id ?? "public";
      const cacheKey = `ss_season_theme_${churchId}`;
      let requestedPreview: string | null = null;
      try {
        requestedPreview = window.sessionStorage.getItem(PREVIEW_KEY);
        const cached = window.localStorage.getItem(cacheKey);
        if (cached) {
          const value = JSON.parse(cached) as { id?: unknown; language?: unknown };
          if (isSeasonalThemeId(value.id)) {
            apply(
              SEASONAL_THEMES[value.id],
              false,
              value.language === "en" ? "en" : "ar",
            );
          }
        }
      } catch {
        // Keep the code-defined default if storage is unavailable or malformed.
      }

      fetch("/api/public/seasonal-theme", { cache: "no-store" })
        .then((response) => (response.ok ? response.json() : null))
        .then((body: { theme?: SeasonalTheme; language?: unknown; preview?: boolean } | null) => {
          if (cancelled || !body?.theme || !isSeasonalThemeId(body.theme.id)) return;
          const nextLanguage = body.language === "en" ? "en" : "ar";
          const selectedId = isSeasonalThemeId(requestedPreview) ? requestedPreview : body.theme.id;
          apply(SEASONAL_THEMES[selectedId], selectedId !== body.theme.id, nextLanguage);
          try {
            window.localStorage.setItem(cacheKey, JSON.stringify({ id: body.theme.id, language: nextLanguage }));
          } catch {
            // Theme remains available in memory when storage is unavailable.
          }
        })
        .catch(() => {
          // The church-scoped cache above keeps the last loaded season offline.
        });
    };

    // Defer the first read so applying a cached theme never sets state
    // synchronously during the effect (React's set-state-in-effect rule).
    void Promise.resolve().then(loadTheme);
    window.addEventListener("ss:identity-change", loadTheme);
    window.addEventListener("ss:seasonal-theme-change", loadTheme);

    return () => {
      cancelled = true;
      window.removeEventListener("ss:identity-change", loadTheme);
      window.removeEventListener("ss:seasonal-theme-change", loadTheme);
    };
  }, [apply]);

  const value = useMemo(
    () => ({ theme, preview, language, setPreview }),
    [theme, preview, language, setPreview],
  );

  return (
    <SeasonalThemeContext.Provider value={value}>{children}</SeasonalThemeContext.Provider>
  );
}

export function useSeasonalTheme(): SeasonalThemeContextValue {
  return useContext(SeasonalThemeContext);
}

export function SeasonalBadge({ className }: { className?: string }) {
  const { theme, preview, language } = useSeasonalTheme();
  const { t } = useI18n();
  if (theme.id === "default") return null;

  const label = language === "en"
    ? {
        nativity: "Nativity Season",
        epiphany: "Epiphany",
        holy_week: "Holy Week",
        resurrection: "Resurrection Feast",
        pentecost: "Pentecost",
      }[theme.id]
    : {
        nativity: "عيد الميلاد المجيد",
        epiphany: "عيد الغطاس",
        holy_week: "أسبوع الآلام",
        resurrection: "عيد القيامة",
        pentecost: "عيد العنصرة",
      }[theme.id];

  return (
    <span
      className={`season-badge ${className ?? ""}`.trim()}
      title={`${label || t(theme.labelKey)}${preview ? " · preview" : ""}`}
    >
      <span aria-hidden="true">{theme.glyph}</span>
      <span>{label || t(theme.labelKey)}</span>
    </span>
  );
}
