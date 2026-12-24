"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

interface ArchiveImpact {
  church: { id: string; name: string; slug: string; status: string };
  blockers: Array<{ code: string; message: string }>;
  canArchive: boolean;
  impact: { activeCodes: number; loginAccounts: number };
}

interface ArchivedChurch {
  id: string;
  name: string;
  slug: string;
  archivedAt: string | null;
  archiveReason: string | null;
}

/** Mirrors the server comparison, which remains the authority. */
function normalizeName(value: string): string {
  return value.normalize("NFC").replace(/\s+/g, " ").trim();
}

export function DeleteChurchDialog({
  churchId,
  locale,
  onClose,
  onArchived,
}: {
  churchId: string;
  locale: string;
  onClose: () => void;
  onArchived: () => void;
}) {
  const en = locale === "en";
  const [impact, setImpact] = useState<ArchiveImpact | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmName, setConfirmName] = useState("");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/super-admin/churches/${churchId}/archive`, { cache: "no-store" });
        const data = (await res.json()) as ArchiveImpact & { message?: string };
        if (!res.ok) throw new Error(data.message || "تعذر تحميل تفاصيل الحذف");
        if (!cancelled) setImpact(data);
      } catch (err: unknown) {
        if (!cancelled) setError(err instanceof Error ? err.message : "تعذر تحميل تفاصيل الحذف");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [churchId]);

  const nameMatches = impact !== null && normalizeName(confirmName) === normalizeName(impact.church.name);
  const canSubmit = Boolean(impact?.canArchive) && nameMatches && !submitting;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/super-admin/churches/${churchId}/archive`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmName, reason }),
      });
      const data = (await res.json()) as { message?: string };
      if (!res.ok) throw new Error(data.message || "تعذر حذف الكنيسة");
      toast.success(en ? "Church deleted. It can be restored." : "تم حذف الكنيسة، ويمكن استعادتها.");
      onArchived();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "تعذر حذف الكنيسة");
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-church-title"
    >
      <form
        onSubmit={handleSubmit}
        className="max-h-[90vh] w-full max-w-md space-y-4 overflow-y-auto rounded-3xl border border-slate-200 bg-white p-6 text-xs shadow-2xl dark:border-slate-800 dark:bg-slate-900"
      >
        <h3 id="delete-church-title" className="text-base font-bold text-red-700 dark:text-red-300">
          {en ? "Delete church" : "حذف الكنيسة"}
        </h3>

        {!impact && !error ? (
          <p role="status" className="text-slate-500">{en ? "Loading…" : "جارٍ التحميل…"}</p>
        ) : null}

        {impact ? (
          <>
            <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-950">
              <p className="break-words text-sm font-bold text-slate-900 dark:text-slate-100">{impact.church.name}</p>
              <p className="font-mono text-[11px] text-slate-500" dir="ltr">{impact.church.slug}</p>
            </div>
            <ul className="list-disc space-y-1 ps-5 leading-6 text-slate-700 dark:text-slate-300">
              <li>
                {en
                  ? `Sign-in to this church stops (${impact.impact.loginAccounts} linked accounts).`
                  : `سيتوقف تسجيل الدخول لهذه الكنيسة (${impact.impact.loginAccounts} حساب مرتبط).`}
              </li>
              <li>
                {en
                  ? `Its registration codes stop working (${impact.impact.activeCodes} unexpired).`
                  : `ستتوقف أكواد التسجيل الخاصة بها (${impact.impact.activeCodes} كود غير منتهٍ).`}
              </li>
              <li>
                {en
                  ? "No data is erased: the database, classes, children and attendance are kept, and the church can be restored."
                  : "لن تُمسح أي بيانات: قاعدة البيانات والفصول والمخدومين والحضور محفوظة، ويمكن استعادة الكنيسة."}
              </li>
            </ul>
            {impact.blockers.map((blocker) => (
              <p key={blocker.code} role="alert" className="rounded-xl bg-amber-50 p-3 font-bold text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                {blocker.message}
              </p>
            ))}
            <label className="block font-bold text-slate-700 dark:text-slate-300">
              <span className="mb-1.5 block">
                {en ? "Type the church name to confirm" : "اكتب اسم الكنيسة للتأكيد"}
              </span>
              <input
                value={confirmName}
                onChange={(event) => setConfirmName(event.target.value)}
                autoComplete="off"
                disabled={!impact.canArchive}
                className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-slate-900 focus:outline-none focus:ring-2 focus:ring-red-500 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </label>
            <label className="block font-bold text-slate-700 dark:text-slate-300">
              <span className="mb-1.5 block">{en ? "Reason (optional)" : "سبب الحذف (اختياري)"}</span>
              <input
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={500}
                className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-slate-900 focus:outline-none focus:ring-2 focus:ring-red-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </label>
          </>
        ) : null}

        {error ? <p role="alert" className="font-bold text-red-700 dark:text-red-300">{error}</p> : null}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="rounded-xl border border-slate-200 px-4 py-2.5 font-bold disabled:opacity-50 dark:border-slate-700"
          >
            {en ? "Cancel" : "إلغاء"}
          </button>
          <button
            type="submit"
            disabled={!canSubmit}
            className="rounded-xl bg-red-600 px-5 py-2.5 font-bold text-white hover:bg-red-700 disabled:opacity-40"
          >
            {submitting ? (en ? "Deleting…" : "جارٍ الحذف…") : en ? "Delete church" : "حذف الكنيسة"}
          </button>
        </div>
      </form>
    </div>
  );
}

export function ArchivedChurchList({
  locale,
  refreshKey,
  onRestored,
}: {
  locale: string;
  /** Changes whenever a church is archived, so the list is fetched again. */
  refreshKey: number;
  onRestored: () => void;
}) {
  const en = locale === "en";
  const [churches, setChurches] = useState<ArchivedChurch[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/super-admin/churches/archived", { cache: "no-store" });
      const data = (await res.json()) as { data?: ArchivedChurch[]; message?: string };
      if (!res.ok) throw new Error(data.message || "تعذر تحميل الكنائس المحذوفة");
      setChurches(data.data ?? []);
      setError(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "تعذر تحميل الكنائس المحذوفة");
    }
  }, []);

  useEffect(() => {
    // The loader awaits the request before touching state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load, refreshKey]);

  async function handleRestore(church: ArchivedChurch) {
    const confirmation = en
      ? `Restore ${church.name}? Its accounts will be able to sign in again.`
      : `هل تريد استعادة كنيسة "${church.name}"؟ ستتمكن حساباتها من تسجيل الدخول مرة أخرى.`;
    if (!window.confirm(confirmation)) return;
    setRestoringId(church.id);
    try {
      const res = await fetch(`/api/super-admin/churches/${church.id}/restore`, { method: "POST" });
      const data = (await res.json()) as { message?: string; status?: string };
      if (!res.ok) throw new Error(data.message || "تعذرت الاستعادة");
      toast.success(
        data.status === "suspended"
          ? en ? "Restored as suspended. Review it before activating." : "تمت الاستعادة بحالة موقوفة. راجعها قبل التفعيل."
          : en ? "Church restored." : "تمت استعادة الكنيسة.",
      );
      await load();
      onRestored();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذرت الاستعادة");
    } finally {
      setRestoringId(null);
    }
  }

  if (error) return <p role="alert" className="text-xs font-bold text-red-700 dark:text-red-300">{error}</p>;
  if (churches.length === 0) return null;

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <h3 className="mb-3 text-sm font-bold">{en ? "Deleted churches (restorable)" : "الكنائس المحذوفة (قابلة للاستعادة)"}</h3>
      <ul className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
        {churches.map((church) => (
          <li key={church.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="break-words font-bold">{church.name}</p>
              <p className="font-mono text-[11px] text-slate-500" dir="ltr">{church.slug}</p>
              <p className="text-[11px] text-slate-500">
                {church.archivedAt ? new Date(church.archivedAt).toLocaleDateString(en ? "en-GB" : "ar-EG") : "—"}
                {church.archiveReason ? ` · ${church.archiveReason}` : ""}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleRestore(church)}
              disabled={restoringId === church.id}
              className="rounded-lg border border-emerald-200 px-3 py-1.5 font-bold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50 dark:border-emerald-900 dark:text-emerald-300 dark:hover:bg-emerald-950/40"
            >
              {restoringId === church.id ? (en ? "Restoring…" : "جارٍ الاستعادة…") : en ? "Restore" : "استعادة"}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
