"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { MessageCircle } from "lucide-react";
import AppHeader from "../components/AppHeader";
import BottomNav from "../components/BottomNav";
import { PageHeader } from "../components/ui";
import { authFetch } from "../lib/api";
import { useI18n } from "../lib/app-i18n";
import { buildWhatsAppUrl } from "../lib/christmas-activities";

interface Item {
  id: string;
  childId?: string;
  name: string;
  className?: string | null;
  reason?: string;
  parentPhone: string | null;
  date: string | null;
}

interface TodayData {
  absent: Item[];
  followUps: Item[];
  birthdays: Item[];
}

export default function TodayPage() {
  const { locale } = useI18n();
  const isAr = locale === "ar";
  const [data, setData] = useState<TodayData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    authFetch("/api/today", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body = (await response.json()) as TodayData & { message?: string };
        if (!response.ok) throw new Error(body.message || "failed");
        setData(body);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setError(
          isAr
            ? "تعذر تحميل البيانات. تأكد من الاتصال ثم أعد فتح الصفحة."
            : "Could not load. Check your connection and reopen the page.",
        );
      });
    return () => controller.abort();
  }, [isAr]);

  const sections = data
    ? [
        {
          key: "absent",
          title: isAr ? "غابوا آخر مرة" : "Missed last time",
          empty: isAr ? "لا يوجد غياب حديث." : "No recent absences.",
          items: data.absent,
          message: (name: string) => `سلام ونعمة، افتقدنا ${name} في الخدمة. حابين نطمئن عليه.`,
        },
        {
          key: "followUps",
          title: isAr ? "محتاجين افتقاد ومتابعة" : "Waiting for follow-up",
          empty: isAr ? "لا توجد متابعات مفتوحة." : "No open follow-ups.",
          items: data.followUps,
          message: (name: string) => `سلام ونعمة، حابين نطمئن على ${name}.`,
        },
        {
          key: "birthdays",
          title: isAr ? "أعياد ميلاد خلال أسبوع" : "Birthdays this week",
          empty: isAr ? "لا توجد أعياد ميلاد هذا الأسبوع." : "No birthdays this week.",
          items: data.birthdays,
          message: (name: string) => `كل سنة و${name} طيب وفي ملء النعمة.`,
        },
      ]
    : [];

  return (
    <>
      <AppHeader />
      <main className="mx-auto w-full max-w-3xl px-4 pb-28 pt-4">
        <PageHeader title={isAr ? "النهارده" : "Today"} />
        {error ? <p role="alert" className="surface rounded-2xl p-4 text-sm">{error}</p> : null}
        {!data && !error ? <p className="p-4 text-sm text-slate-500">{isAr ? "جارٍ التحميل…" : "Loading…"}</p> : null}
        <div className="grid gap-4">
          {sections.map((section) => (
            <section key={section.key} className="surface rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
              <h2 className="flex items-center justify-between font-bold">
                {section.title}
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs dark:bg-slate-800">{section.items.length}</span>
              </h2>
              {section.items.length === 0 ? (
                <p className="mt-2 text-sm text-slate-500">{section.empty}</p>
              ) : (
                <ul className="mt-2 divide-y divide-slate-200 dark:divide-slate-800">
                  {section.items.map((item) => {
                    const whatsapp = buildWhatsAppUrl(item.parentPhone, section.message(item.name));
                    return (
                      <li key={item.id} className="flex items-center justify-between gap-3 py-2">
                        <Link href={`/children/${item.childId ?? item.id}`} className="min-w-0 py-1">
                          <span className="block font-semibold">{item.name}</span>
                          <span className="block text-sm text-slate-500">
                            {[item.reason ?? item.className, item.date].filter(Boolean).join(" · ")}
                          </span>
                        </Link>
                        {whatsapp ? (
                          <a
                            href={whatsapp}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn ghost sm min-h-11 shrink-0"
                            aria-label={isAr ? `واتساب ولي أمر ${item.name}` : `WhatsApp ${item.name}'s parent`}
                          >
                            <MessageCircle className="h-4 w-4" aria-hidden="true" />
                            {isAr ? "واتساب" : "WhatsApp"}
                          </a>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          ))}
        </div>
      </main>
      <BottomNav />
    </>
  );
}
