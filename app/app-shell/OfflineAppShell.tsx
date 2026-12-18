"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { getStoredUser, type AuthUser, type ChildItem, type ClassItem, type NewsItem, type ServantItem } from "../lib/api";
import {
  enqueueAttendance,
  getCachedAttendance,
  getCachedChildren,
  getCachedClasses,
  listCachedQueryEntriesByScope,
  pendingCount,
  type AttendanceStatus,
  type PersistedQueryEntry,
} from "../lib/offline-db";
import { checkStorageEstimate, type StorageStatus } from "../lib/offline-prefetch";
import { getTenantSlugSync } from "../lib/tenant-scope";

type SectionKey =
  | "dashboard"
  | "children"
  | "attendance"
  | "servants"
  | "classes"
  | "follow-ups"
  | "news"
  | "notifications"
  | "profile"
  | "analytics"
  | "other";

const SECTION_LINKS: Array<{ key: SectionKey; href: string; label: string }> = [
  { key: "dashboard", href: "/dashboard", label: "الرئيسية" },
  { key: "attendance", href: "/attendance", label: "الحضور" },
  { key: "children", href: "/children", label: "الأطفال" },
  { key: "classes", href: "/classes", label: "الفصول" },
  { key: "servants", href: "/servants", label: "الخدام" },
  { key: "follow-ups", href: "/follow-ups", label: "المتابعات" },
  { key: "news", href: "/news", label: "الأخبار" },
  { key: "notifications", href: "/notifications", label: "الإشعارات" },
];

function detectSection(pathname: string): SectionKey {
  if (pathname.startsWith("/children")) return "children";
  if (pathname.startsWith("/attendance")) return "attendance";
  if (pathname.startsWith("/servants")) return "servants";
  if (pathname.startsWith("/classes")) return "classes";
  if (pathname.startsWith("/follow-ups")) return "follow-ups";
  if (pathname.startsWith("/news")) return "news";
  if (pathname.startsWith("/notifications")) return "notifications";
  if (pathname.startsWith("/profile")) return "profile";
  if (pathname.startsWith("/analytics")) return "analytics";
  if (pathname === "/dashboard" || pathname === "/app-shell" || pathname === "/app") return "dashboard";
  return "other";
}

function formatTime(ts: number | null): string {
  if (!ts) return "—";
  try {
    return new Intl.DateTimeFormat("ar-EG", {
      dateStyle: "short",
      timeStyle: "short",
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleString();
  }
}

function extractArray<T>(data: unknown): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === "object" && Array.isArray((data as { data?: unknown }).data)) {
    return (data as { data: T[] }).data;
  }
  return [];
}

function uuidV4(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export default function OfflineAppShell() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [tenantSlug, setTenantSlug] = useState<string | null>(null);
  const [section, setSection] = useState<SectionKey>("dashboard");
  const [entries, setEntries] = useState<PersistedQueryEntry[]>([]);
  const [offlineClasses, setOfflineClasses] = useState<ClassItem[]>([]);
  const [offlineChildren, setOfflineChildren] = useState<ChildItem[]>([]);
  const [attendanceMap, setAttendanceMap] = useState<Record<string, AttendanceStatus>>({});
  const [selectedClassId, setSelectedClassId] = useState<string>("");
  const [queuedCount, setQueuedCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [storage, setStorage] = useState<StorageStatus | null>(null);
  const [search, setSearch] = useState("");
  const today = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const reloadLocal = useCallback(async (u: AuthUser, slug: string) => {
    const [qEntries, clsRows, childRows, pending, est] = await Promise.all([
      listCachedQueryEntriesByScope(slug, u.id).catch(() => [] as PersistedQueryEntry[]),
      getCachedClasses(u.id, slug).catch(() => []),
      getCachedChildren(u.id, undefined, slug).catch(() => []),
      pendingCount(u.id, slug).catch(() => 0),
      checkStorageEstimate(),
    ]);

    setEntries(qEntries);
    setQueuedCount(pending);
    setStorage(est);

    const mappedClasses = clsRows.map((c) => ({
      id: c.id,
      name: c.name,
      grade: c.grade,
      academicYear: c.academicYear,
      childrenCount: c.childrenCount,
    }));
    setOfflineClasses(mappedClasses);
    if (!selectedClassId && mappedClasses.length > 0) {
      setSelectedClassId(mappedClasses[0].id);
    }

    setOfflineChildren(
      childRows.map((c) => ({
        id: c.id,
        name: c.name,
        classId: c.classId,
        class: c.className ? { id: c.classId ?? "", name: c.className } : null,
      })),
    );

    const attRows = await getCachedAttendance(u.id, today, undefined, slug).catch(() => []);
    const map: Record<string, AttendanceStatus> = {};
    for (const row of attRows) map[row.childId] = row.status;
    setAttendanceMap(map);
    setLoading(false);
  }, [selectedClassId, today]);

  useEffect(() => {
    const currentPath = typeof window !== "undefined" ? window.location.pathname : "/dashboard";
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSection(detectSection(currentPath));

    const storedUser = getStoredUser();
    const slug = getTenantSlugSync();
    setUser(storedUser);
    setTenantSlug(slug);

    if (!storedUser || !slug) {
      setLoading(false);
      return;
    }

    void reloadLocal(storedUser, slug);

    const onOnline = () => {
      // Automatically transition back to the live server-rendered page once online.
      window.location.reload();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [reloadLocal]);

  const byType = useMemo(() => {
    const map = new Map<string, PersistedQueryEntry>();
    for (const entry of entries) {
      if (!map.has(entry.type)) map.set(entry.type, entry);
    }
    return map;
  }, [entries]);

  const classes = useMemo(() => {
    const fromQuery = extractArray<ClassItem>(byType.get("classes")?.data);
    return fromQuery.length > 0 ? fromQuery : offlineClasses;
  }, [byType, offlineClasses]);

  const children = useMemo(() => {
    const fromQuery = extractArray<ChildItem>(byType.get("children")?.data);
    return fromQuery.length > 0 ? fromQuery : offlineChildren;
  }, [byType, offlineChildren]);

  const servants = useMemo(() => extractArray<ServantItem>(byType.get("servants")?.data), [byType]);
  const news = useMemo(() => extractArray<NewsItem>(byType.get("news")?.data), [byType]);
  const followUps = useMemo(
    () => extractArray<{ id: string; reason?: string; status?: string; child?: { name?: string } }>(byType.get("followUps")?.data),
    [byType],
  );
  const notifications = useMemo(
    () => extractArray<{ id: string; title?: string; body?: string; createdAt?: string }>(byType.get("notifications")?.data),
    [byType],
  );

  const lastUpdatedAt = entries[0]?.updatedAt ?? null;

  const markOfflineAttendance = async (child: ChildItem, status: AttendanceStatus) => {
    if (!user || !tenantSlug) return;
    const classId = child.classId || selectedClassId;
    if (!classId) return;

    await enqueueAttendance({
      operationId: uuidV4(),
      userId: user.id,
      tenantId: tenantSlug,
      classId,
      date: today,
      childId: child.id,
      status,
      action: "mark",
    });
    setAttendanceMap((prev) => ({ ...prev, [child.id]: status }));
    setQueuedCount(await pendingCount(user.id, tenantSlug));
  };

  const filteredChildren = useMemo(() => {
    const q = search.trim().toLowerCase();
    return children.filter((c) => {
      if (section === "attendance" && selectedClassId && c.classId && c.classId !== selectedClassId) {
        return false;
      }
      if (!q) return true;
      return c.name.toLowerCase().includes(q);
    });
  }, [children, search, section, selectedClassId]);

  if (!loading && (!user || !tenantSlug)) {
    return (
      <main dir="rtl" className="min-h-dvh grid place-items-center bg-slate-50 dark:bg-slate-950 p-6">
        <section className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-7 text-center shadow-sm">
          <h1 className="text-xl font-bold text-slate-900 dark:text-white mb-2">لا يوجد اتصال بالإنترنت</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed mb-5">
            لعرض بياناتك دون اتصال، يجب تسجيل الدخول أولًا مرة واحدة أثناء توفر الإنترنت على هذا الجهاز.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-5 py-2.5 rounded-xl bg-indigo-900 text-white text-sm font-bold"
          >
            إعادة المحاولة
          </button>
        </section>
      </main>
    );
  }

  return (
    <div dir="rtl" className="min-h-dvh bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 pb-20">
      <div className="sticky top-0 z-30 bg-amber-800 text-white text-xs font-bold px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shadow">
        <span>
          غير متصل — بيانات محفوظة على الجهاز
          {lastUpdatedAt ? ` • آخر تحديث ${formatTime(lastUpdatedAt)}` : ""}
        </span>
        <span className="flex items-center gap-2">
          {queuedCount > 0 ? (
            <span className="bg-white/20 rounded-full px-2.5 py-0.5">
              {queuedCount} تغييرات معلّقة للمزامنة
            </span>
          ) : null}
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="bg-white/20 hover:bg-white/30 rounded-lg px-2.5 py-1"
          >
            تحديث
          </button>
        </span>
      </div>

      <header className="max-w-4xl mx-auto px-4 pt-5 pb-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">
              مدارس الأحد (وضع دون اتصال)
            </h1>
            {user?.church?.name ? (
              <p className="text-xs font-semibold text-indigo-700 dark:text-indigo-300 mt-0.5">
                {user.church.name} — {user.name}
              </p>
            ) : null}
          </div>
        </div>

        <nav className="flex gap-1.5 overflow-x-auto pt-4 pb-1" aria-label="الأقسام المتاحة دون اتصال">
          {SECTION_LINKS.map((item) => {
            const active = section === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setSection(item.key);
                  if (typeof window !== "undefined") {
                    window.history.replaceState({}, "", item.href);
                  }
                }}
                className={`shrink-0 px-3.5 py-2 rounded-xl text-xs font-bold border transition ${
                  active
                    ? "bg-indigo-900 text-white border-indigo-900"
                    : "bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {storage?.nearLimit ? (
          <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/40 px-3.5 py-2 text-xs text-amber-900 dark:text-amber-200">
            تنبيه: مساحة التخزين المحلية شبه ممتلئة ({storage.percentUsed}%). يمكنك مسح البيانات المؤقتة من الملف الشخصي.
          </div>
        ) : null}
      </header>

      <main className="max-w-4xl mx-auto px-4 space-y-4">
        {loading ? (
          <div className="text-center py-12 text-slate-500 text-sm">جاري قراءة البيانات المحفوظة…</div>
        ) : null}

        {!loading && section === "dashboard" && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800">
              <div className="text-xs text-slate-500">الأطفال المحفوظون</div>
              <div className="text-2xl font-extrabold mt-1">{children.length}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800">
              <div className="text-xs text-slate-500">الفصول</div>
              <div className="text-2xl font-extrabold mt-1">{classes.length}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800">
              <div className="text-xs text-slate-500">الخدام</div>
              <div className="text-2xl font-extrabold mt-1">{servants.length}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800">
              <div className="text-xs text-slate-500">عمليات معلّقة</div>
              <div className="text-2xl font-extrabold mt-1 text-amber-700 dark:text-amber-400">
                {queuedCount}
              </div>
            </div>
          </div>
        )}

        {!loading && (section === "children" || section === "attendance") && (
          <section className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="ابحث بالاسم…"
                className="flex-1 min-w-[180px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2 text-sm"
              />
              {section === "attendance" && classes.length > 0 ? (
                <select
                  value={selectedClassId}
                  onChange={(e) => setSelectedClassId(e.target.value)}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-semibold"
                >
                  {classes.map((cls) => (
                    <option key={cls.id} value={cls.id}>
                      {cls.name}
                    </option>
                  ))}
                </select>
              ) : null}
            </div>

            {filteredChildren.length === 0 ? (
              <div className="bg-white dark:bg-slate-900 rounded-2xl p-6 text-center text-sm text-slate-500 border border-slate-200 dark:border-slate-800">
                لا توجد بيانات أطفال محفوظة على هذا الجهاز بعد.
              </div>
            ) : (
              <ul className="space-y-2">
                {filteredChildren.map((child) => {
                  const currentStatus = attendanceMap[child.id];
                  return (
                    <li
                      key={child.id}
                      className="bg-white dark:bg-slate-900 rounded-2xl p-3.5 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div>
                        <div className="font-bold text-sm">{child.name}</div>
                        {child.class?.name ? (
                          <div className="text-xs text-slate-500">{child.class.name}</div>
                        ) : null}
                      </div>
                      {section === "attendance" ? (
                        <div className="flex gap-1.5" role="group" aria-label={`حضور ${child.name}`}>
                          {(
                            [
                              ["present", "حاضر"],
                              ["absent", "غائب"],
                              ["late", "متأخر"],
                            ] as const
                          ).map(([st, label]) => (
                            <button
                              key={st}
                              type="button"
                              onClick={() => void markOfflineAttendance(child, st)}
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
                                currentStatus === st
                                  ? "bg-emerald-700 text-white border-emerald-700"
                                  : "bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700"
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        {!loading && section === "classes" && (
          <ul className="grid sm:grid-cols-2 gap-3">
            {classes.length === 0 ? (
              <li className="col-span-full bg-white dark:bg-slate-900 rounded-2xl p-6 text-center text-sm text-slate-500 border border-slate-200 dark:border-slate-800">
                لا توجد فصول محفوظة على هذا الجهاز.
              </li>
            ) : (
              classes.map((cls) => (
                <li
                  key={cls.id}
                  className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800"
                >
                  <div className="font-bold text-sm">{cls.name}</div>
                  <div className="text-xs text-slate-500 mt-1">{cls.grade}</div>
                </li>
              ))
            )}
          </ul>
        )}

        {!loading && section === "servants" && (
          <ul className="grid sm:grid-cols-2 gap-3">
            {servants.length === 0 ? (
              <li className="col-span-full bg-white dark:bg-slate-900 rounded-2xl p-6 text-center text-sm text-slate-500 border border-slate-200 dark:border-slate-800">
                لا توجد بيانات خدام محفوظة على هذا الجهاز.
              </li>
            ) : (
              servants.map((s) => (
                <li
                  key={s.id}
                  className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800"
                >
                  <div className="font-bold text-sm">{s.name}</div>
                  <div className="text-xs text-slate-500 mt-0.5">{s.role}</div>
                </li>
              ))
            )}
          </ul>
        )}

        {!loading && section === "news" && (
          <ul className="space-y-3">
            {news.length === 0 ? (
              <li className="bg-white dark:bg-slate-900 rounded-2xl p-6 text-center text-sm text-slate-500 border border-slate-200 dark:border-slate-800">
                لا توجد أخبار محفوظة على هذا الجهاز.
              </li>
            ) : (
              news.map((item) => (
                <li
                  key={item.id}
                  className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800"
                >
                  {item.title ? <h2 className="font-bold text-sm mb-1">{item.title}</h2> : null}
                  <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-line">
                    {item.content}
                  </p>
                </li>
              ))
            )}
          </ul>
        )}

        {!loading && section === "follow-ups" && (
          <ul className="space-y-2">
            {followUps.length === 0 ? (
              <li className="bg-white dark:bg-slate-900 rounded-2xl p-6 text-center text-sm text-slate-500 border border-slate-200 dark:border-slate-800">
                لا توجد متابعات محفوظة على هذا الجهاز.
              </li>
            ) : (
              followUps.map((fu) => (
                <li
                  key={fu.id}
                  className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800"
                >
                  <div className="font-bold text-sm">{fu.child?.name || "متابعة"}</div>
                  {fu.reason ? <div className="text-xs text-slate-500 mt-0.5">{fu.reason}</div> : null}
                </li>
              ))
            )}
          </ul>
        )}

        {!loading && section === "notifications" && (
          <ul className="space-y-2">
            {notifications.length === 0 ? (
              <li className="bg-white dark:bg-slate-900 rounded-2xl p-6 text-center text-sm text-slate-500 border border-slate-200 dark:border-slate-800">
                لا توجد إشعارات محفوظة على هذا الجهاز.
              </li>
            ) : (
              notifications.map((n) => (
                <li
                  key={n.id}
                  className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800"
                >
                  <div className="font-bold text-sm">{n.title || "إشعار"}</div>
                  {n.body ? <div className="text-xs text-slate-500 mt-0.5">{n.body}</div> : null}
                </li>
              ))
            )}
          </ul>
        )}
      </main>
    </div>
  );
}
