"use client";

import { useEffect, useMemo, useState } from "react";
import AppHeader from "../../components/AppHeader";
import BottomNav from "../../components/BottomNav";
import { Badge, PageHeader, SkeletonCards } from "../../components/ui";
import { useSeasonalTheme } from "../../components/SeasonalTheme";
import { getCurrentUser, type AuthUser } from "../../lib/api";
import { useI18n } from "../../lib/app-i18n";
import {
  DEFAULT_SEASONAL_THEME_SETTINGS,
  SEASONAL_THEMES,
  type SeasonalThemeId,
  type SeasonalThemeRule,
  type SeasonalThemeSettings,
} from "../../lib/seasonal-theme";
import { Check, Eye, Save, Sparkles } from "lucide-react";
import { toast } from "sonner";

const THEME_IDS: Array<Exclude<SeasonalThemeId, "default">> = [
  "nativity",
  "epiphany",
  "holy_week",
  "resurrection",
  "pentecost",
];
const fieldClass = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 shadow-sm outline-none focus:ring-2 focus:ring-indigo-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100";

function withAllRules(settings: SeasonalThemeSettings): SeasonalThemeSettings {
  return {
    ...settings,
    rules: THEME_IDS.map((id, index) =>
      settings.rules.find((rule) => rule.id === id) ?? {
        id,
        enabled: true,
        priority: 100 - index,
        startDate: null,
        endDate: null,
      },
    ),
  };
}

export default function SeasonalThemeSettingsPage() {
  const { t } = useI18n();
  const { setPreview, theme, preview } = useSeasonalTheme();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [settings, setSettings] = useState<SeasonalThemeSettings>(DEFAULT_SEASONAL_THEME_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([getCurrentUser(), fetch("/api/settings/seasonal-theme", { cache: "no-store" })])
      .then(async ([fresh, response]) => {
        const body = await response.json().catch(() => null) as { data?: SeasonalThemeSettings; message?: string } | null;
        if (!response.ok) throw new Error(body?.message || t("seasonSettings.loadError"));
        if (cancelled) return;
        setUser(fresh);
        if (body?.data) setSettings(withAllRules(body.data));
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : t("seasonSettings.loadError"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

  const canManage = Boolean(
    user && (
      user.role === "admin" ||
      user.role === "priest" ||
      user.permissions?.includes("settings.write")
    ),
  );
  const sortedRules = useMemo(
    () => [...settings.rules].sort((a, b) => b.priority - a.priority),
    [settings.rules],
  );

  const updateRule = (id: SeasonalThemeRule["id"], changes: Partial<SeasonalThemeRule>) => {
    setSettings((current) => ({
      ...current,
      rules: current.rules.map((rule) => rule.id === id ? { ...rule, ...changes } : rule),
    }));
  };

  const saveSettings = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    try {
      const response = await fetch("/api/settings/seasonal-theme", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      const body = await response.json().catch(() => null) as { data?: SeasonalThemeSettings; message?: string } | null;
      if (!response.ok || !body?.data) throw new Error(body?.message || t("seasonSettings.saveError"));
      setSettings(withAllRules(body.data));
      window.dispatchEvent(new Event("ss:seasonal-theme-change"));
      toast.success(t("seasonSettings.saved"));
    } catch (reason: unknown) {
      toast.error(reason instanceof Error ? reason.message : t("seasonSettings.saveError"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen pb-32">
      <AppHeader />
      <main className="pg">
        <PageHeader
          eyebrow={<><Sparkles className="h-4 w-4" aria-hidden="true" /> {t("nav.seasonalTheme")}</>}
          title={t("seasonSettings.title")}
          subtitle={t("seasonSettings.subtitle")}
          actions={preview ? <Badge tone="warn">{t(theme.labelKey)} · {t("seasonSettings.preview")}</Badge> : null}
        />

        {loading ? <SkeletonCards count={2} /> : null}
        {!loading && error ? (
          <section className="surface surface-pad" role="alert">
            <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
          </section>
        ) : null}
        {!loading && !error && !canManage ? (
          <section className="surface surface-pad" role="alert">
            <p className="text-sm">{t("seasonSettings.permissionDenied")}</p>
          </section>
        ) : null}

        {!loading && !error && canManage ? (
          <form onSubmit={saveSettings} className="space-y-5">
            <section className="surface surface-pad space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-bold">{t("seasonSettings.enabled")}</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{t("seasonSettings.timezoneHint")}</p>
                </div>
                <input
                  type="checkbox"
                  checked={settings.enabled}
                  onChange={(event) => setSettings((current) => ({ ...current, enabled: event.target.checked }))}
                  aria-label={t("seasonSettings.enabled")}
                  className="h-5 w-5 accent-indigo-600"
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="grid gap-2 text-sm font-semibold">
                  {t("seasonSettings.language")}
                  <select
                    value={settings.language}
                    onChange={(event) => setSettings((current) => ({ ...current, language: event.target.value as SeasonalThemeSettings["language"] }))}
                    className={fieldClass}
                  >
                    <option value="auto">{t("seasonSettings.auto")}</option>
                    <option value="ar">{t("seasonSettings.arabic")}</option>
                    <option value="en">{t("seasonSettings.english")}</option>
                  </select>
                </label>
                <label className="grid gap-2 text-sm font-semibold">
                  {t("seasonSettings.timezone")}
                  <input
                    type="text"
                    value={settings.timeZone ?? ""}
                    onChange={(event) => setSettings((current) => ({ ...current, timeZone: event.target.value.trim() || null }))}
                    placeholder={t("seasonSettings.inheritTimezone")}
                    autoComplete="off"
                    className={fieldClass}
                    dir="ltr"
                  />
                </label>
              </div>
            </section>

            <div className="grid gap-4 xl:grid-cols-2">
              {sortedRules.map((rule) => {
                const config = SEASONAL_THEMES[rule.id];
                return (
                  <section key={rule.id} className="surface surface-pad space-y-4">
                    <header className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <span className="grid h-11 w-11 place-items-center rounded-2xl" style={{ color: config.accentStrong, background: config.accentSoft }} aria-hidden="true">
                          {config.glyph}
                        </span>
                        <div>
                          <h2 className="font-bold">{t(config.labelKey)}</h2>
                          <p className="text-xs text-slate-500 dark:text-slate-400">{rule.startDate && rule.endDate ? `${rule.startDate} – ${rule.endDate}` : t("seasonSettings.automaticDates")}</p>
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={rule.enabled}
                        onChange={(event) => updateRule(rule.id, { enabled: event.target.checked })}
                        aria-label={`${t(config.labelKey)} — ${t("seasonSettings.enabled")}`}
                        className="h-5 w-5 accent-indigo-600"
                      />
                    </header>

                    <div className="grid gap-3 sm:grid-cols-3">
                      <label className="grid gap-1.5 text-xs font-semibold sm:col-span-1">
                        {t("seasonSettings.priority")}
                        <input
                          type="number"
                          min={0}
                          max={1000}
                          value={rule.priority}
                          onChange={(event) => updateRule(rule.id, { priority: Number(event.target.value) })}
                          className={fieldClass}
                        />
                      </label>
                      <label className="grid gap-1.5 text-xs font-semibold">
                        {t("seasonSettings.startDate")}
                        <input type="date" value={rule.startDate ?? ""} onChange={(event) => updateRule(rule.id, { startDate: event.target.value || null })} className={fieldClass} />
                      </label>
                      <label className="grid gap-1.5 text-xs font-semibold">
                        {t("seasonSettings.endDate")}
                        <input type="date" value={rule.endDate ?? ""} onChange={(event) => updateRule(rule.id, { endDate: event.target.value || null })} className={fieldClass} />
                      </label>
                    </div>

                    <button
                      type="button"
                      onClick={() => setPreview(rule.id)}
                      className="btn ghost sm inline-flex items-center gap-2"
                    >
                      <Eye className="h-4 w-4" aria-hidden="true" />
                      {t("seasonSettings.preview")}
                    </button>
                  </section>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3">
              {preview ? (
                <button type="button" onClick={() => setPreview(null)} className="btn ghost sm">
                  {t("seasonSettings.clearPreview")}
                </button>
              ) : null}
              <button type="submit" disabled={saving} className="btn sm inline-flex items-center gap-2">
                {saving ? <Check className="h-4 w-4" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}
                {saving ? t("seasonSettings.saving") : t("seasonSettings.save")}
              </button>
            </div>
          </form>
        ) : null}
      </main>
      <BottomNav />
    </div>
  );
}
