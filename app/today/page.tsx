"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Cake,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  HeartHandshake,
  Lock,
  MessageCircle,
  RefreshCw,
  School,
  Sparkles,
  UserCheck,
  Users,
  UserX,
} from "lucide-react";
import AppHeader from "../components/AppHeader";
import BottomNav from "../components/BottomNav";
import { MotionGroup, MotionInView, MotionItem } from "../components/motion";
import { authFetch, getImageUrl } from "../lib/api";
import { useI18n } from "../lib/app-i18n";
import { buildWhatsAppUrl } from "../lib/christmas-activities";
import { initials } from "../lib/format";
import type { Locale } from "../lib/locale";
import styles from "./today.module.css";

interface Item {
  id: string;
  childId?: string;
  name: string;
  className?: string | null;
  reason?: string;
  parentPhone: string | null;
  date: string | null;
}

interface TodayAttendanceSummary {
  /** Present or late — both count as attended. */
  present: number;
  absent: number;
  late: number;
  excused: number;
  recorded: number;
}

interface TodayAbsentChild extends Item {
  avatar?: string | null;
  hasAvatar?: boolean;
  avatarVersion?: string | null;
}

interface TodayAbsentServant {
  id: string;
  servantId?: string;
  name: string;
  role?: string | null;
  classId?: string | null;
  className?: string | null;
  classGrade?: string | null;
  date: string | null;
  avatar?: string | null;
  hasAvatar?: boolean;
  avatarVersion?: string | null;
}

interface TodayData {
  today?: string;
  absent: Item[];
  followUps: Item[];
  birthdays: Item[];
  attendanceSummary?: TodayAttendanceSummary | null;
  todayAbsent?: TodayAbsentChild[];
  servantAttendanceSummary?: TodayAttendanceSummary | null;
  todayAbsentServants?: TodayAbsentServant[];
}

type LoadMode = "initial" | "refresh";

function normalizeToday(raw: TodayData): TodayData {
  const today = typeof raw.today === "string" ? raw.today : undefined;
  const absent = Array.isArray(raw.absent) ? raw.absent : [];
  const todayAbsent = Array.isArray(raw.todayAbsent)
    ? raw.todayAbsent
    : today
      ? absent.filter((item) => item.date === today)
      : [];
  return {
    today,
    absent,
    followUps: Array.isArray(raw.followUps) ? raw.followUps : [],
    birthdays: Array.isArray(raw.birthdays) ? raw.birthdays : [],
    attendanceSummary:
      raw.attendanceSummary === undefined ? null : raw.attendanceSummary,
    todayAbsent,
    servantAttendanceSummary:
      raw.servantAttendanceSummary === undefined
        ? null
        : raw.servantAttendanceSummary,
    todayAbsentServants: Array.isArray(raw.todayAbsentServants)
      ? raw.todayAbsentServants
      : [],
  };
}

/** Format the tenant-local calendar date from the server without timezone drift. */
function formatTodayDate(iso: string | undefined, locale: Locale): string | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(year, month - 1, day, 12);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-US", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}

function PersonAvatar({
  name,
  avatar,
  tone,
}: {
  name: string;
  avatar?: string | null;
  tone: "child" | "servant";
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const src = avatar ? getImageUrl(avatar) : null;
  const showImage = Boolean(src) && failedSrc !== src;

  return (
    <span
      className={`avatar-md ${styles.avatar} ${
        tone === "servant" ? styles.avatarServant : styles.avatarChild
      }`}
      aria-hidden="true"
    >
      {showImage && src ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailedSrc(src)}
        />
      ) : (
        initials(name)
      )}
    </span>
  );
}

function WhatsAppAction({
  phone,
  message,
  label,
  isAr,
  iconOnly = false,
}: {
  phone: string | null;
  message: string;
  label: string;
  isAr: boolean;
  iconOnly?: boolean;
}) {
  const url = buildWhatsAppUrl(phone, message);
  if (!url) return null;

  if (iconOnly) {
    return (
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className={styles.iconAction}
        aria-label={label}
        title={label}
      >
        <MessageCircle className="h-4 w-4" aria-hidden="true" />
      </a>
    );
  }

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={`btn ghost sm ${styles.waBtn}`}
      aria-label={label}
    >
      <MessageCircle className="h-4 w-4" aria-hidden="true" />
      <span>{isAr ? "واتساب" : "WhatsApp"}</span>
    </a>
  );
}

function SummaryCard({
  kind,
  categoryLabel,
  label,
  value,
  unit,
  hint,
  icon,
  testId,
  delay = 0,
}: {
  kind: "present" | "absent";
  categoryLabel: string;
  label: string;
  value: string;
  unit: string;
  hint: string;
  icon: ReactNode;
  testId: string;
  delay?: number;
}) {
  return (
    <MotionItem className={styles.summaryItem}>
      <article
        className={`${styles.statCard} ${
          kind === "present" ? styles.statPresent : styles.statAbsent
        }`}
        style={{ animationDelay: `${delay}ms` }}
      >
        <div className={styles.statTop}>
          <span className={styles.statCategory}>{categoryLabel}</span>
          <span
            className={`${styles.statIcon} ${
              kind === "present" ? styles.statIconPresent : styles.statIconAbsent
            }`}
            aria-hidden="true"
          >
            {icon}
          </span>
        </div>
        <div className={styles.statValueRow}>
          <strong className={styles.statNumber} data-testid={testId}>
            {value}
          </strong>
          <span className={styles.statUnit}>{unit}</span>
        </div>
        <span className={styles.statLabel}>{label}</span>
        <span className={styles.statHint}>{hint}</span>
      </article>
    </MotionItem>
  );
}

function PositiveEmpty({
  icon,
  title,
  description,
  action,
  testId,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
  testId: string;
}) {
  return (
    <div className={styles.positiveEmpty} data-testid={testId}>
      <span className={styles.positiveEmptyIcon} aria-hidden="true">
        {icon}
      </span>
      <b className={styles.positiveEmptyTitle}>{title}</b>
      <p className={styles.positiveEmptyText}>{description}</p>
      {action ? <div className={styles.positiveEmptyAction}>{action}</div> : null}
    </div>
  );
}

function SecondarySection({
  title,
  icon,
  items,
  emptyText,
  isAr,
  locale,
  message,
  label,
  delay = 0,
}: {
  title: string;
  icon: ReactNode;
  items: Item[];
  emptyText: string;
  isAr: boolean;
  locale: Locale;
  message: (item: Item) => string;
  label: (item: Item) => string;
  delay?: number;
}) {
  return (
    <MotionInView
      as="section"
      className={`${styles.panel} ${styles.secondaryPanel}`}
      ariaLabel={title}
      delay={delay}
    >
      <div className={styles.secondaryHead}>
        <span className={`${styles.secondaryIcon}`} aria-hidden="true">
          {icon}
        </span>
        <h2 className={styles.secondaryTitle}>{title}</h2>
        {items.length > 0 ? (
          <span className={styles.secondaryCount}>{items.length}</span>
        ) : null}
      </div>
      {items.length === 0 ? (
        <p className={styles.quietEmpty}>{emptyText}</p>
      ) : (
        <div className={styles.secondaryList}>
          {items.map((item) => {
            const childId = item.childId ?? item.id;
            const meta = [item.reason ?? item.className, item.date]
              .filter(Boolean)
              .join(" · ");
            return (
              <div key={item.id} className={styles.secondaryRow}>
                <Link
                  href={`/children/${childId}`}
                  className={styles.secondaryLink}
                  aria-label={label(item)}
                >
                  <span className={styles.secondaryName}>{item.name}</span>
                  {meta ? (
                    <span className={styles.secondaryMeta}>
                      {item.date && !item.reason
                        ? formatSecondaryDate(item.date, locale)
                        : meta}
                    </span>
                  ) : null}
                </Link>
                <WhatsAppAction
                  phone={item.parentPhone}
                  message={message(item)}
                  label={
                    isAr
                      ? `واتساب ولي أمر ${item.name}`
                      : `WhatsApp ${item.name}'s parent`
                  }
                  isAr={isAr}
                  iconOnly
                />
              </div>
            );
          })}
        </div>
      )}
    </MotionInView>
  );
}

function formatSecondaryDate(value: string, locale: Locale): string {
  const date = new Date(value.length <= 10 ? `${value}T12:00:00` : value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-US", {
    day: "numeric",
    month: "short",
  }).format(date);
}

export default function TodayPage() {
  const { locale, number } = useI18n();
  const isAr = locale === "ar";
  const [data, setData] = useState<TodayData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);
  const refreshAbortRef = useRef<AbortController | null>(null);

  const fetchToday = useCallback(async (signal: AbortSignal) => {
    const response = await authFetch("/api/today", { cache: "no-store", signal });
    const body = (await response.json()) as TodayData & { message?: string };
    if (!response.ok) throw new Error(body.message || "failed");
    return normalizeToday(body);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchToday(controller.signal)
      .then((body) => {
        if (controller.signal.aborted) return;
        setData(body);
        setFailed(false);
        setLoading(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setFailed(true);
        setLoading(false);
      });
    return () => {
      controller.abort();
      refreshAbortRef.current?.abort();
    };
  }, [fetchToday]);

  const load = (mode: LoadMode) => {
    if (refreshing) return;
    refreshAbortRef.current?.abort();
    const controller = new AbortController();
    refreshAbortRef.current = controller;
    setFailed(false);
    setRefreshing(true);
    if (mode === "initial") setLoading(true);
    fetchToday(controller.signal)
      .then((body) => {
        if (controller.signal.aborted) return;
        setData(body);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setFailed(true);
      })
      .finally(() => {
        if (controller.signal.aborted) return;
        setRefreshing(false);
        setLoading(false);
      });
  };

  const summary = data ? (data.attendanceSummary ?? null) : null;
  const servantSummary = data ? (data.servantAttendanceSummary ?? null) : null;
  const absentees = data?.todayAbsent ?? [];
  const absentServants = data?.todayAbsentServants ?? [];
  const hasAnySummary = Boolean(summary || servantSummary);
  const totalRecorded = (summary?.recorded ?? 0) + (servantSummary?.recorded ?? 0);
  const totalAbsent = (summary?.absent ?? 0) + (servantSummary?.absent ?? 0);
  const allClear = Boolean(
    summary &&
      servantSummary &&
      summary.absent === 0 &&
      servantSummary.absent === 0 &&
      summary.recorded > 0 &&
      servantSummary.recorded > 0,
  );
  const noRecords = Boolean(
    summary &&
      servantSummary &&
      summary.recorded === 0 &&
      servantSummary.recorded === 0,
  );
  const dateLabel = formatTodayDate(data?.today, locale);
  const showSkeleton = !data && loading;
  const showFullError = !data && failed && !loading;

  const heroLead = (() => {
    if (failed && !data) {
      return isAr
        ? "تعذر تحميل ملخص النهاردة دلوقتي، جرب تاني في أقرب وقت."
        : "We couldn't load today's summary right now. Please try again shortly.";
    }
    if (!data) {
      return isAr
        ? "بنجهز لك ملخص الحضور والغياب بتاع النهاردة…"
        : "Getting today's attendance and absence summary ready…";
    }
    if (!hasAnySummary) {
      return isAr
        ? "نظرة سريعة وواضحة على يوم الخدمة."
        : "A clear, gentle look at today's service.";
    }
    if (totalRecorded === 0) {
      return isAr
        ? "لسه محصلش تسجيل حضور النهاردة، ابدأ بتسجيل الفصول وهنعرض لك الغائبين."
        : "Attendance hasn't been recorded yet today. Mark the classes and today's absentees will appear here.";
    }
    if (totalAbsent === 0) {
      return isAr
        ? "مفيش غياب في الحضور المسجل النهاردة، ربنا يفرح قلبك!"
        : "No absences in today's recorded attendance — what a blessing!";
    }
    const childAbsent = summary?.absent ?? 0;
    const servantAbsent = servantSummary?.absent ?? 0;
    if (isAr) {
      if (childAbsent > 0 && servantAbsent > 0) {
        return `في ${number(childAbsent)} طفل و${number(servantAbsent)} خادم غائبين النهاردة، محتاجين تواصل سريع واطمئنان.`;
      }
      if (servantAbsent > 0) {
        return `في ${number(servantAbsent)} خادم غائب النهاردة، محتاجين تواصل سريع واطمئنان.`;
      }
      return `في ${number(childAbsent)} طفل غايب النهاردة، محتاجين تواصل سريع واطمئنان.`;
    }
    if (childAbsent > 0 && servantAbsent > 0) {
      return `${number(childAbsent)} ${
        childAbsent === 1 ? "child" : "children"
      } and ${number(servantAbsent)} ${
        servantAbsent === 1 ? "servant is" : "servants are"
      } absent today — a quick check-in goes a long way.`;
    }
    if (servantAbsent > 0) {
      return `${number(servantAbsent)} ${
        servantAbsent === 1 ? "servant is" : "servants are"
      } absent today — a quick check-in goes a long way.`;
    }
    return `${number(childAbsent)} ${
      childAbsent === 1 ? "child is" : "children are"
    } absent today — a quick check-in goes a long way.`;
  })();

  const childrenSubtitle = (() => {
    if (!summary) return "";
    if (summary.recorded === 0) {
      return isAr
        ? "أول ما يتم تسجيل حضور الأطفال، هتلاقي هنا قائمة الغائبين."
        : "Once children's attendance is marked, absentees will be listed here.";
    }
    if (absentees.length === 0) {
      return isAr
        ? "مفيش طفل محتاج تواصل بخصوص الغياب النهاردة."
        : "No child needs an absence follow-up today.";
    }
    return isAr
      ? "أسماء الأطفال الغائبين النهاردة مع الفصل بتاعهم وتواصل سريع مع ولي الأمر."
      : "Today's absent children with their class and a quick WhatsApp action for parents.";
  })();

  const servantsSubtitle = (() => {
    if (!servantSummary) return "";
    if (servantSummary.recorded === 0) {
      return isAr
        ? "أول ما يتم تسجيل حضور الخدام، هتلاقي هنا قائمة الغائبين."
        : "Once servants' attendance is marked, absentees will be listed here.";
    }
    if (absentServants.length === 0) {
      return isAr
        ? "مفيش خادم محتاج متابعة بخصوص الغياب النهاردة."
        : "No servant needs an absence follow-up today.";
    }
    return isAr
      ? "أسماء الخدام الغائبين النهاردة مع الفصل أو الخدمة المرتبطة بيهم."
      : "Today's absent servants with their class or related service.";
  })();

  const summaryNumbers = summary ?? {
    present: 0,
    absent: 0,
    late: 0,
    excused: 0,
    recorded: 0,
  };
  const servantNumbers = servantSummary ?? {
    present: 0,
    absent: 0,
    late: 0,
    excused: 0,
    recorded: 0,
  };

  return (
    <>
      <AppHeader />
      <main className={`pg ${styles.page}`} aria-busy={loading && !data}>
        <MotionInView as="section" className={styles.hero} ariaLabel={isAr ? "النهاردة" : "Today"}>
          <div className={styles.heroCopy}>
            <span className={styles.heroEyebrow}>
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              {isAr ? "متابعة يوم الخدمة" : "Today's service"}
            </span>
            <h1 className={styles.heroTitle}>{isAr ? "النهاردة" : "Today"}</h1>
            <div className={styles.heroMeta}>
              {dateLabel && data?.today ? (
                <span className={styles.datePill}>
                  <CalendarDays className="h-4 w-4" aria-hidden="true" />
                  <time dateTime={data.today}>{dateLabel}</time>
                </span>
              ) : showSkeleton ? (
                <span className={`skel ${styles.dateSkeleton}`} aria-hidden="true" />
              ) : null}
              {data ? (
                <button
                  type="button"
                  className={styles.refreshBtn}
                  onClick={() => load("refresh")}
                  disabled={refreshing}
                  aria-label={isAr ? "تحديث بيانات النهاردة" : "Refresh today's data"}
                  title={isAr ? "تحديث" : "Refresh"}
                  data-testid="today-refresh"
                >
                  <RefreshCw
                    className={`h-4 w-4 ${refreshing ? styles.spin : ""}`}
                    aria-hidden="true"
                  />
                </button>
              ) : null}
            </div>
            <p className={styles.heroLead}>{heroLead}</p>
          </div>
          <div className={styles.heroArt} aria-hidden="true">
            <span className={styles.heroArtHalo} />
            <CalendarDays className={styles.heroArtIcon} />
            <span className={styles.heroArtBadge}>
              <CheckCircle2 />
            </span>
          </div>
        </MotionInView>

        {showSkeleton ? (
          <div data-testid="today-loading" aria-hidden="true" style={{ display: "grid", gap: 12 }}>
            <span className={styles.srOnly}>{isAr ? "جارٍ تحميل بيانات النهاردة…" : "Loading today's data…"}</span>
            <div className={styles.summaryGrid}>
              {[0, 1, 2, 3].map((item) => (
                <div key={item} className={`skel ${styles.skeletonCard}`} />
              ))}
            </div>
            <div className={styles.absenteesGrid}>
              <div className={styles.panel}>
                <div className={styles.panelHead}>
                  <div className={styles.panelHeading}>
                    <span className={`skel ${styles.skeletonLine}`} aria-hidden="true" />
                  </div>
                </div>
                <div className="stack-sm">
                  {[0, 1, 2].map((row) => (
                    <div key={row} className="skel" style={{ height: 64 }} />
                  ))}
                </div>
              </div>
              <div className={styles.panel}>
                <div className={styles.panelHead}>
                  <div className={styles.panelHeading}>
                    <span className={`skel ${styles.skeletonLine}`} aria-hidden="true" />
                  </div>
                </div>
                <div className="stack-sm">
                  {[0, 1, 2].map((row) => (
                    <div key={row} className="skel" style={{ height: 64 }} />
                  ))}
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {showFullError ? (
          <MotionInView
            as="section"
            className={`${styles.panel} ${styles.errorPanel}`}
            ariaLabel={isAr ? "تعذر تحميل البيانات" : "Could not load data"}
          >
            <div className={styles.noticeState} role="alert" data-testid="today-error">
              <span className={`${styles.noticeIcon} ${styles.errorIcon}`} aria-hidden="true">
                <AlertTriangle className="h-5 w-5" />
              </span>
              <div className={styles.noticeCopy}>
                <b>{isAr ? "تعذر تحميل بيانات النهاردة" : "Couldn't load today's data"}</b>
                <p>
                  {isAr
                    ? "اتأكد من الاتصال بالإنترنت ثم جرب تاني."
                    : "Check your internet connection and try again."}
                </p>
              </div>
              <button
                type="button"
                className={`btn sm ${styles.noticeAction}`}
                onClick={() => load("initial")}
                disabled={refreshing}
              >
                <RefreshCw
                  className={`h-4 w-4 ${refreshing ? styles.spin : ""}`}
                  aria-hidden="true"
                />
                {isAr ? "إعادة المحاولة" : "Try again"}
              </button>
            </div>
          </MotionInView>
        ) : null}

        {data && failed ? (
          <div className={styles.inlineError} role="alert" data-testid="today-inline-error">
            <span className={styles.inlineErrorIcon} aria-hidden="true">
              <AlertTriangle className="h-4 w-4" />
            </span>
            <span className={styles.inlineErrorText}>
              {isAr
                ? "تعذر تحديث البيانات، المعروض دلوقتي آخر نسخة متاحة."
                : "Couldn't refresh. You're seeing the last available data."}
            </span>
            <button
              type="button"
              className={`btn ghost sm ${styles.inlineErrorAction}`}
              onClick={() => load("refresh")}
              disabled={refreshing}
            >
              {isAr ? "تحديث" : "Retry"}
            </button>
          </div>
        ) : null}

        {data && !hasAnySummary ? (
          <MotionInView
            as="section"
            className={`${styles.panel} ${styles.permissionPanel}`}
            ariaLabel={
              isAr ? "نظرة الحضور غير متاحة" : "Attendance overview unavailable"
            }
          >
            <div className={styles.permissionInner} data-testid="today-permission">
              <span className={styles.permissionIcon} aria-hidden="true">
                <Lock className="h-5 w-5" />
              </span>
              <div className={styles.permissionCopy}>
                <h2>
                  {isAr
                    ? "نظرة الحضور والغياب مش متاحة لحسابك"
                    : "Attendance and absence overview isn't available for your account"}
                </h2>
                <p>
                  {isAr
                    ? "تواصل مع مسؤول الخدمة لو محتاج تشوف حضور وغياب النهاردة."
                    : "Contact your service admin if you need to see today's attendance and absences."}
                </p>
              </div>
            </div>
          </MotionInView>
        ) : null}

        {data && hasAnySummary ? (
          <div
            key={data.today ?? "ready"}
            className={styles.dataSwap}
            data-testid="today-content"
          >
            <section
              aria-labelledby="today-summary-title"
              aria-label={isAr ? "ملخص حضور النهاردة" : "Today's attendance summary"}
            >
              <h2 id="today-summary-title" className={styles.srOnly}>
                {isAr ? "ملخص حضور النهاردة" : "Today's attendance summary"}
              </h2>
              <div data-testid="today-summary">
                <MotionGroup className={styles.summaryGrid} amount={0.1} stagger={0.05}>
                  {summary ? (
                    <>
                      <SummaryCard
                        kind="present"
                        categoryLabel={isAr ? "أطفال" : "Children"}
                        label={isAr ? "الأطفال الحاضرون" : "Children present"}
                        value={number(summaryNumbers.present)}
                        unit={isAr ? "طفل" : summaryNumbers.present === 1 ? "child" : "children"}
                        hint={
                          summaryNumbers.late > 0
                            ? isAr
                              ? `منهم ${number(summaryNumbers.late)} متأخر`
                              : `${number(summaryNumbers.late)} late`
                            : isAr
                              ? "حضور الأطفال النهاردة"
                              : "Children attended today"
                        }
                        icon={<UserCheck className="h-5 w-5" />}
                        testId="today-children-present-count"
                      />
                      <SummaryCard
                        kind="absent"
                        categoryLabel={isAr ? "أطفال" : "Children"}
                        label={isAr ? "الأطفال الغائبون" : "Children absent"}
                        value={number(summaryNumbers.absent)}
                        unit={isAr ? "طفل" : summaryNumbers.absent === 1 ? "child" : "children"}
                        hint={
                          summaryNumbers.absent > 0
                            ? isAr
                              ? "أولوية النهاردة: اطمئن عليهم"
                              : "Today's priority: check in"
                            : isAr
                              ? "مفيش غياب مسجل"
                              : "No recorded absence"
                        }
                        icon={<UserX className="h-5 w-5" />}
                        testId="today-children-absent-count"
                        delay={40}
                      />
                    </>
                  ) : null}
                  {servantSummary ? (
                    <>
                      <SummaryCard
                        kind="present"
                        categoryLabel={isAr ? "خدام" : "Servants"}
                        label={isAr ? "الخدام الحاضرون" : "Servants present"}
                        value={number(servantNumbers.present)}
                        unit={isAr ? "خادم" : servantNumbers.present === 1 ? "servant" : "servants"}
                        hint={
                          servantNumbers.late > 0
                            ? isAr
                              ? `منهم ${number(servantNumbers.late)} متأخر`
                              : `${number(servantNumbers.late)} late`
                            : isAr
                              ? "حضور الخدام النهاردة"
                              : "Servants attended today"
                        }
                        icon={<HeartHandshake className="h-5 w-5" />}
                        testId="today-servants-present-count"
                        delay={80}
                      />
                      <SummaryCard
                        kind="absent"
                        categoryLabel={isAr ? "خدام" : "Servants"}
                        label={isAr ? "الخدام الغائبون" : "Servants absent"}
                        value={number(servantNumbers.absent)}
                        unit={isAr ? "خادم" : servantNumbers.absent === 1 ? "servant" : "servants"}
                        hint={
                          servantNumbers.absent > 0
                            ? isAr
                              ? "متابعة سريعة للخدام"
                              : "Quick servant follow-up"
                            : isAr
                              ? "مفيش غياب مسجل"
                              : "No recorded absence"
                        }
                        icon={<Users className="h-5 w-5" />}
                        testId="today-servants-absent-count"
                        delay={120}
                      />
                    </>
                  ) : null}
                </MotionGroup>
              </div>
            </section>

            {allClear ? (
              <MotionInView
                as="section"
                className={styles.allClear}
                ariaLabel={isAr ? "مفيش غياب النهاردة" : "No absences today"}
                delay={0.04}
              >
                <div className={styles.allClearInner} data-testid="today-all-clear">
                  <span className={styles.allClearIcon} aria-hidden="true">
                    <CheckCircle2 className="h-6 w-6" />
                  </span>
                  <div className={styles.allClearCopy}>
                    <strong>
                      {isAr
                        ? "نهار جميل! مفيش غياب النهاردة بين الأطفال والخدام"
                        : "A beautiful day — no absences among children or servants today"}
                    </strong>
                    <p>
                      {isAr
                        ? "كل الحضور المسجل النهاردة تمام، ربنا يفرح قلبك."
                        : "All of today's recorded attendance is complete. Enjoy the peace."}
                    </p>
                  </div>
                  <Sparkles className={styles.allClearSparkle} aria-hidden="true" />
                </div>
              </MotionInView>
            ) : null}

            {noRecords ? (
              <MotionInView
                as="section"
                className={styles.noRecords}
                ariaLabel={isAr ? "لم يتم تسجيل الحضور" : "Attendance not recorded"}
                delay={0.04}
              >
                <div className={styles.noticeState} data-testid="today-no-records">
                  <span className={styles.noticeIcon} aria-hidden="true">
                    <CalendarClock className="h-5 w-5" />
                  </span>
                  <div className={styles.noticeCopy}>
                    <b>
                      {isAr
                        ? "لسه محصلش تسجيل حضور النهاردة"
                        : "Attendance hasn't been recorded yet today"}
                    </b>
                    <p>
                      {isAr
                        ? "أول ما يتم تسجيل حضور الأطفال والخدام، هتظهر هنا الأرقام والغائبين الحقيقيين."
                        : "Once children and servants attendance is marked, real totals and absentees will appear here."}
                    </p>
                  </div>
                  <Link href="/attendance" className={`btn sm ${styles.noticeAction}`}>
                    <CalendarClock className="h-4 w-4" aria-hidden="true" />
                    {isAr ? "تسجيل الحضور" : "Open attendance"}
                  </Link>
                </div>
              </MotionInView>
            ) : null}

            <div className={styles.absenteesGrid}>
              {summary ? (
                <MotionInView
                  as="section"
                  className={`${styles.panel} ${styles.panelChildren}`}
                  ariaLabel={isAr ? "الأطفال الغائبون اليوم" : "Children absent today"}
                  delay={0.05}
                >
                  <div className={styles.panelHead} data-testid="today-children-absentees">
                    <div className={styles.panelHeading}>
                      <span className={styles.panelIcon} aria-hidden="true">
                        <UserX className="h-5 w-5" />
                      </span>
                      <div>
                        <div className={styles.panelTitleRow}>
                          <h2 className={styles.panelTitle}>
                            {isAr ? "الأطفال الغائبون اليوم" : "Children absent today"}
                          </h2>
                          {absentees.length > 0 ? (
                            <span className={styles.countPill}>
                              {number(absentees.length)}
                            </span>
                          ) : null}
                        </div>
                        <p className={styles.panelSub}>{childrenSubtitle}</p>
                      </div>
                    </div>
                  </div>

                  {absentees.length === 0 ? (
                    <PositiveEmpty
                      testId="today-empty-children"
                      icon={<CheckCircle2 className="h-7 w-7" />}
                      title={
                        summary.recorded === 0
                          ? isAr
                            ? "مفيش أطفال غائبين مسجلين اليوم"
                            : "No children recorded absent today"
                          : isAr
                            ? "مفيش غياب النهاردة، كل الأطفال حاضرين!"
                            : "No absences today — every child is here!"
                      }
                      description={
                        summary.recorded === 0
                          ? isAr
                            ? "لسه محصلش تسجيل حضور الأطفال النهاردة، وأول ما يتم التسجيل هيظهر أي غياب هنا."
                            : "Children's attendance hasn't been recorded yet today. Any absence will appear here once it is marked."
                          : isAr
                            ? "ربنا يفرح قلبك، مفيش طفل محتاج تواصل بخصوص الغياب النهاردة."
                            : "Nothing to follow up on — enjoy the peace of a full class."
                      }
                      action={
                        summary.recorded === 0 ? (
                          <Link href="/attendance" className="btn ghost sm">
                            <CalendarClock className="h-4 w-4" aria-hidden="true" />
                            {isAr ? "تسجيل حضور الأطفال" : "Mark children's attendance"}
                          </Link>
                        ) : undefined
                      }
                    />
                  ) : (
                    <MotionGroup className={styles.absentList} stagger={0.05} amount={0.05}>
                      {absentees.map((item) => {
                        const childId = item.childId ?? item.id;
                        return (
                          <MotionItem key={item.id}>
                            <article
                              className={styles.personRow}
                              data-testid="today-absent-child-row"
                            >
                              <Link
                                href={`/children/${childId}`}
                                className={styles.personLink}
                                aria-label={
                                  isAr
                                    ? `فتح ملف ${item.name}`
                                    : `Open ${item.name}'s profile`
                                }
                              >
                                <PersonAvatar
                                  name={item.name}
                                  avatar={item.avatar}
                                  tone="child"
                                />
                                <span className={styles.personText}>
                                  <span className={styles.personName}>{item.name}</span>
                                  <span className={styles.personMeta}>
                                    <span className={styles.classTag}>
                                      <School className="h-3.5 w-3.5" aria-hidden="true" />
                                      {item.className ||
                                        (isAr ? "بدون فصل" : "No class")}
                                    </span>
                                    <span className={styles.absentBadge}>
                                      {isAr ? "غائب" : "Absent"}
                                    </span>
                                  </span>
                                </span>
                              </Link>
                              <WhatsAppAction
                                phone={item.parentPhone}
                                message={
                                  isAr
                                    ? `سلام ونعمة، افتقدنا ${item.name} في الخدمة النهاردة. حابين نطمئن عليه.`
                                    : `Peace and grace, we missed ${item.name} at the service today. We'd love to check in on them.`
                                }
                                label={
                                  isAr
                                    ? `واتساب ولي أمر ${item.name}`
                                    : `WhatsApp ${item.name}'s parent`
                                }
                                isAr={isAr}
                              />
                            </article>
                          </MotionItem>
                        );
                      })}
                    </MotionGroup>
                  )}
                </MotionInView>
              ) : null}

              {servantSummary ? (
                <MotionInView
                  as="section"
                  className={`${styles.panel} ${styles.panelServants}`}
                  ariaLabel={isAr ? "الخدام الغائبون اليوم" : "Servants absent today"}
                  delay={0.09}
                >
                  <div className={styles.panelHead} data-testid="today-servants-absentees">
                    <div className={styles.panelHeading}>
                      <span className={styles.panelIcon} aria-hidden="true">
                        <Users className="h-5 w-5" />
                      </span>
                      <div>
                        <div className={styles.panelTitleRow}>
                          <h2 className={styles.panelTitle}>
                            {isAr ? "الخدام الغائبون اليوم" : "Servants absent today"}
                          </h2>
                          {absentServants.length > 0 ? (
                            <span className={styles.countPill}>
                              {number(absentServants.length)}
                            </span>
                          ) : null}
                        </div>
                        <p className={styles.panelSub}>{servantsSubtitle}</p>
                      </div>
                    </div>
                  </div>

                  {absentServants.length === 0 ? (
                    <PositiveEmpty
                      testId="today-empty-servants"
                      icon={<CheckCircle2 className="h-7 w-7" />}
                      title={
                        servantSummary.recorded === 0
                          ? isAr
                            ? "مفيش خدام غائبين مسجلين اليوم"
                            : "No servants recorded absent today"
                          : isAr
                            ? "مفيش غياب النهاردة، كل الخدام حاضرين!"
                            : "No absences today — every servant is here!"
                      }
                      description={
                        servantSummary.recorded === 0
                          ? isAr
                            ? "لسه محصلش تسجيل حضور الخدام النهاردة، وأول ما يتم التسجيل هيظهر أي غياب هنا."
                            : "Servants' attendance hasn't been recorded yet today. Any absence will appear here once it is marked."
                          : isAr
                            ? "ربنا يفرح قلبك، مفيش خادم محتاج متابعة بخصوص الغياب النهاردة."
                            : "Nothing to follow up on — every servant is accounted for."
                      }
                      action={
                        servantSummary.recorded === 0 ? (
                          <Link href="/servants/attendance" className="btn ghost sm">
                            <CalendarClock className="h-4 w-4" aria-hidden="true" />
                            {isAr ? "تسجيل حضور الخدام" : "Mark servants' attendance"}
                          </Link>
                        ) : undefined
                      }
                    />
                  ) : (
                    <MotionGroup className={styles.absentList} stagger={0.05} amount={0.05}>
                      {absentServants.map((item) => {
                        const placeLabel = item.className
                          ? item.classGrade === "general"
                            ? isAr
                              ? "الفكرة العامة"
                              : "General service"
                            : item.className
                          : item.role || (isAr ? "خدمة" : "Service");
                        return (
                          <MotionItem key={item.id}>
                            <article
                              className={styles.personRow}
                              data-testid="today-absent-servant-row"
                            >
                              <div className={styles.personStatic}>
                                <PersonAvatar
                                  name={item.name}
                                  avatar={item.avatar}
                                  tone="servant"
                                />
                                <span className={styles.personText}>
                                  <span className={styles.personName}>{item.name}</span>
                                  <span className={styles.personMeta}>
                                    <span className={styles.classTag}>
                                      <School className="h-3.5 w-3.5" aria-hidden="true" />
                                      {placeLabel}
                                    </span>
                                    <span className={styles.absentBadge}>
                                      {isAr ? "غائب" : "Absent"}
                                    </span>
                                  </span>
                                </span>
                              </div>
                            </article>
                          </MotionItem>
                        );
                      })}
                    </MotionGroup>
                  )}
                </MotionInView>
              ) : null}
            </div>
          </div>
        ) : null}

        {data ? (
          <div className={styles.secondaryGrid}>
            <SecondarySection
              title={isAr ? "محتاجين افتقاد ومتابعة" : "Waiting for follow-up"}
              icon={<HeartHandshake className="h-4 w-4" />}
              items={data.followUps}
              emptyText={
                isAr ? "لا توجد متابعات مفتوحة." : "No open follow-ups."
              }
              isAr={isAr}
              locale={locale}
              message={(item) =>
                isAr
                  ? `سلام ونعمة، حابين نطمئن على ${item.name}.`
                  : `Peace and grace, we'd love to check in on ${item.name}.`
              }
              label={(item) =>
                isAr
                  ? `فتح متابعة ${item.name}`
                  : `Open ${item.name}'s follow-up`
              }
              delay={0.05}
            />
            <SecondarySection
              title={isAr ? "أعياد ميلاد خلال أسبوع" : "Birthdays this week"}
              icon={<Cake className="h-4 w-4" />}
              items={data.birthdays}
              emptyText={
                isAr
                  ? "لا توجد أعياد ميلاد هذا الأسبوع."
                  : "No birthdays this week."
              }
              isAr={isAr}
              locale={locale}
              message={(item) =>
                isAr
                  ? `كل سنة و${item.name} طيب وفي ملء النعمة.`
                  : `Happy birthday, ${item.name}! Wishing you every blessing.`
              }
              label={(item) =>
                isAr
                  ? `فتح ملف ${item.name}`
                  : `Open ${item.name}'s profile`
              }
              delay={0.08}
            />
          </div>
        ) : null}
      </main>
      <BottomNav />
    </>
  );
}
