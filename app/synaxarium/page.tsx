"use client";

import { useCallback, useEffect, useState } from "react";
import { BookMarked, Check, Plus, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import AppHeader from "../components/AppHeader";
import BottomNav from "../components/BottomNav";
import { Badge, EmptyState, Notice, SkeletonRows } from "../components/ui";
import {
  approveSynaxariumEntry,
  archiveSynaxariumEntry,
  createSynaxariumEntry,
  getStoredUser,
  getTodaySynaxarium,
  isPrivilegedUser,
  listSynaxariumEntries,
  type AuthUser,
  type SynaxariumEntry,
  type SynaxariumTodayResponse,
} from "../lib/api";
import { useI18n } from "../lib/app-i18n";
import { formatCopticDate } from "../lib/coptic-date";

const STATUS_LABEL = {
  draft: "synaxarium.status.draft",
  approved: "synaxarium.status.approved",
  archived: "synaxarium.status.archived",
} as const;

export default function SynaxariumPage() {
  const { t, locale } = useI18n();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [today, setToday] = useState<SynaxariumTodayResponse | null>(null);
  const [entries, setEntries] = useState<SynaxariumEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const canManage = isPrivilegedUser(user);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getTodaySynaxarium();
      setToday(data);
      if (canManage) {
        const list = await listSynaxariumEntries();
        setEntries(list.data);
      }
    } catch {
      setError(t("synaxarium.loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [canManage, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate the cached identity from localStorage
    setUser(getStoredUser());
  }, []);

  useEffect(() => {
    if (!user) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load approved content for this church
    void load();
  }, [user, load]);

  async function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    try {
      await createSynaxariumEntry({
        copticMonth: Number(form.get("copticMonth")),
        copticDay: Number(form.get("copticDay")),
        titleAr: String(form.get("titleAr") || ""),
        titleEn: String(form.get("titleEn") || "") || undefined,
        bodyAr: String(form.get("bodyAr") || ""),
        bodyEn: String(form.get("bodyEn") || "") || undefined,
        source: String(form.get("source") || "") || undefined,
      });
      toast.success(t("synaxarium.saved"));
      setShowForm(false);
      await load();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : t("synaxarium.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function handleApprove(entry: SynaxariumEntry) {
    try {
      await approveSynaxariumEntry(entry.id);
      toast.success(t("synaxarium.approved"));
      await load();
    } catch {
      toast.error(t("synaxarium.saveFailed"));
    }
  }

  async function handleArchive(entry: SynaxariumEntry) {
    try {
      await archiveSynaxariumEntry(entry.id);
      toast.success(t("synaxarium.archived"));
      await load();
    } catch {
      toast.error(t("synaxarium.saveFailed"));
    }
  }

  return (
    <div className="min-h-screen pb-32 bg-slate-100 dark:bg-slate-950">
      <AppHeader />
      <main className="pg max-w-2xl mx-auto px-3 sm:px-4">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <BookMarked className="w-6 h-6 text-amber-600" aria-hidden="true" />
              {t("synaxarium.title")}
            </h1>
            <p className="text-slate-500 dark:text-slate-400 text-xs sm:text-sm mt-0.5">
              {t("synaxarium.subtitle")}
            </p>
          </div>
          {canManage ? (
            <button type="button" className="btn sm flex items-center gap-1.5" onClick={() => setShowForm((v) => !v)}>
              <Plus className="w-4 h-4" />
              <span>{t("synaxarium.addTitle")}</span>
            </button>
          ) : null}
        </div>

        {error ? <Notice tone="danger">{error}</Notice> : null}
        {today && !today.available ? (
          <Notice tone="warn">{t("synaxarium.unavailable")}</Notice>
        ) : null}

        {loading ? (
          <SkeletonRows rows={3} />
        ) : (
          <section className="surface surface-pad mb-4" aria-label={t("synaxarium.today")}>
            <div className="surface-head">
              <div>
                <h2>{t("synaxarium.today")}</h2>
                <p>
                  {today
                    ? formatCopticDate(today.coptic, locale === "en" ? "en" : "ar")
                    : ""}
                </p>
              </div>
            </div>

            {today && today.entries.length > 0 ? (
              <div className="stack-sm">
                {today.entries.map((entry) => (
                  <article key={entry.id} className="listrow items-start">
                    <span className="avatar-md" aria-hidden="true">
                      ✝
                    </span>
                    <span className="grow">
                      <b>{locale === "en" && entry.titleEn ? entry.titleEn : entry.titleAr}</b>
                      <p className="text-sm whitespace-pre-wrap mt-1">
                        {locale === "en" && entry.bodyEn ? entry.bodyEn : entry.bodyAr}
                      </p>
                      {entry.source ? (
                        <small className="block mt-1 opacity-70">
                          {t("synaxarium.source")}: {entry.source}
                        </small>
                      ) : null}
                    </span>
                  </article>
                ))}
              </div>
            ) : (
              <EmptyState
                icon="✝"
                title={t("synaxarium.empty")}
                description={t("synaxarium.emptyHint")}
              />
            )}
          </section>
        )}

        {showForm && canManage ? (
          <form onSubmit={handleCreate} className="surface surface-pad mb-4 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <label className="text-xs font-semibold">
                {t("synaxarium.month")}
                <input
                  name="copticMonth"
                  type="number"
                  min={1}
                  max={13}
                  required
                  defaultValue={today?.coptic.month ?? 1}
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </label>
              <label className="text-xs font-semibold">
                {t("synaxarium.day")}
                <input
                  name="copticDay"
                  type="number"
                  min={1}
                  max={30}
                  required
                  defaultValue={today?.coptic.day ?? 1}
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </label>
            </div>
            <label className="block text-xs font-semibold">
              {t("synaxarium.titleAr")}
              <input
                name="titleAr"
                required
                maxLength={200}
                className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </label>
            <label className="block text-xs font-semibold">
              {t("synaxarium.titleEn")}
              <input
                name="titleEn"
                maxLength={200}
                dir="ltr"
                className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </label>
            <label className="block text-xs font-semibold">
              {t("synaxarium.bodyAr")}
              <textarea
                name="bodyAr"
                required
                rows={5}
                className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </label>
            <label className="block text-xs font-semibold">
              {t("synaxarium.bodyEn")}
              <textarea
                name="bodyEn"
                rows={4}
                dir="ltr"
                className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </label>
            <label className="block text-xs font-semibold">
              {t("synaxarium.sourceLabel")}
              <input
                name="source"
                maxLength={300}
                required
                className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </label>
            <button type="submit" className="btn" disabled={saving}>
              {saving ? "…" : t("synaxarium.save")}
            </button>
          </form>
        ) : null}

        {canManage ? (
          <section className="surface surface-pad" aria-label={t("synaxarium.manage")}>
            <div className="surface-head">
              <div>
                <h2>{t("synaxarium.manage")}</h2>
                <p>{t("synaxarium.emptyHint")}</p>
              </div>
              <button type="button" className="ib" onClick={() => void load()} aria-label={t("common.refresh")}>
                <RefreshCw className="h-4 w-4" />
              </button>
            </div>

            {entries.length > 0 ? (
              <div className="stack-sm">
                {entries.map((entry) => (
                  <div key={entry.id} className="listrow items-start">
                    <span className="grow">
                      <b>
                        {entry.copticDay}/{entry.copticMonth} — {entry.titleAr}
                      </b>
                      <Badge tone={entry.status === "approved" ? "success" : entry.status === "archived" ? "danger" : "warning"}>
                        {t(STATUS_LABEL[entry.status])}
                      </Badge>
                      {entry.source ? <small className="block mt-1 opacity-70">{entry.source}</small> : null}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      {entry.status !== "approved" && entry.status !== "archived" ? (
                        <button
                          type="button"
                          className="ib"
                          title={t("synaxarium.approve")}
                          aria-label={t("synaxarium.approve")}
                          onClick={() => void handleApprove(entry)}
                        >
                          <Check className="h-4 w-4" />
                        </button>
                      ) : null}
                      {entry.status !== "archived" ? (
                        <button
                          type="button"
                          className="ib"
                          title={t("synaxarium.archive")}
                          aria-label={t("synaxarium.archive")}
                          onClick={() => void handleArchive(entry)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      ) : null}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState icon="✝" title={t("synaxarium.empty")} description={t("synaxarium.emptyHint")} />
            )}
          </section>
        ) : null}
      </main>
      <BottomNav />
    </div>
  );
}
