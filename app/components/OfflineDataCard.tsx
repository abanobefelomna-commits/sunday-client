"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Database, Trash2 } from "lucide-react";
import { clearDataCache } from "../lib/data-cache";
import { clearOfflineEncryptionKeys } from "../lib/offline-crypto";
import { clearOfflineData } from "../lib/offline-db";
import { clearOutbox } from "../lib/offline-outbox";
import {
  checkStorageEstimate,
  scheduleBackgroundPrefetch,
  type StorageStatus,
} from "../lib/offline-prefetch";

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export default function OfflineDataCard() {
  const [storage, setStorage] = useState<StorageStatus | null>(null);
  const [clearing, setClearing] = useState(false);

  useEffect(() => {
    void checkStorageEstimate().then(setStorage);
  }, []);

  const handleClear = async () => {
    if (
      !window.confirm(
        "سيتم مسح كل البيانات المحفوظة على هذا الجهاز (بما فيها أي تغييرات لم تتم مزامنتها). هل تريد المتابعة؟",
      )
    ) {
      return;
    }
    setClearing(true);
    try {
      await Promise.allSettled([
        clearOfflineData(),
        clearOfflineEncryptionKeys(),
        clearOutbox(),
        clearDataCache(),
      ]);
      if ("caches" in window) {
        const keys = await window.caches.keys();
        await Promise.allSettled(
          keys
            .filter((k) => k.startsWith("ss-avatars-") || k.startsWith("ss-pages-"))
            .map((k) => window.caches.delete(k)),
        );
      }
      setStorage(await checkStorageEstimate());
      toast.success("تم مسح البيانات المحفوظة على هذا الجهاز");
    } catch {
      toast.error("تعذر مسح البيانات المحلية");
    } finally {
      setClearing(false);
    }
  };

  const handleRefreshCache = () => {
    scheduleBackgroundPrefetch({ force: true });
    toast.success("بدأ تحديث نسخة العمل دون اتصال في الخلفية");
  };

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm mt-6">
      <div className="flex items-center gap-2 mb-2">
        <Database className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
        <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
          العمل دون اتصال والخصوصية المحلية
        </h2>
      </div>
      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed mb-4">
        لحمايتك وتمكينك من تسجيل الحضور ومتابعة الفصل بدون إنترنت، يحتفظ التطبيق بنسخة
        مشفّرة محليًا على هذا الجهاز من الفصول وقائمة الأطفال (وفق صلاحياتك فقط) والخدام
        والمتابعات المفتوحة وأحدث الأخبار. تُمسح هذه البيانات تلقائيًا عند تسجيل الخروج أو
        تبديل الحساب أو بعد 30 يومًا من عدم الاستخدام.
      </p>

      {storage ? (
        <div className="text-xs text-slate-500 dark:text-slate-400 mb-4 flex flex-wrap gap-x-4 gap-y-1">
          <span>
            المساحة المستخدمة: <b dir="ltr">{formatBytes(storage.usageBytes)}</b>
          </span>
          {storage.persisted ? (
            <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
              تخزين محمي من المسح التلقائي
            </span>
          ) : null}
          {storage.nearLimit ? (
            <span className="text-amber-600 dark:text-amber-400 font-semibold">
              اقتربت المساحة من الحد ({storage.percentUsed}%)
            </span>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={handleClear}
          disabled={clearing}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition"
        >
          <Trash2 className="w-4 h-4" />
          <span>{clearing ? "جاري المسح…" : "مسح البيانات المحفوظة على هذا الجهاز"}</span>
        </button>
        <button
          type="button"
          onClick={handleRefreshCache}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition"
        >
          <span>تحديث البيانات للعمل أوفلاين</span>
        </button>
      </div>
    </div>
  );
}
