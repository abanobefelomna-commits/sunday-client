"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  Baby,
  CalendarCheck,
  CheckCircle2,
  HeartHandshake,
  Pin,
  Sparkles,
  Users,
} from "lucide-react";
import AppHeader from "../components/AppHeader";
import BottomNav from "../components/BottomNav";
import OfflineDataNotice from "../components/OfflineDataNotice";
import { ChurchIdentityCard } from "../components/ChurchIdentityCard";
import { NewsVideoPlayer } from "../components/NewsVideoPlayer";
import { describeNewsVideo } from "../lib/news-video";
import { MotionGroup, MotionInView, MotionItem } from "../components/motion";
import {
  Badge,
  EmptyState,
  MiniBars,
  PageHeader,
  ProgressRing,
  SkeletonCards,
  SkeletonRows,
  StatCard,
} from "../components/ui";
import {
  getAnalyticsOverview,
  getClasses,
  getCurrentUser,
  getFollowUps,
  getImageUrl,
  getNews,
  getStoredUser,
  getTodaySynaxarium,
  isClassLeaderUser,
  isPrivilegedUser,
  type AnalyticsOverview,
  type AuthUser,
  type ChurchIdentity,
  type ClassItem,
  type FollowUpCase,
  type FollowUpListResponse,
  type NewsItem,
  type SynaxariumTodayResponse,
} from "../lib/api";
import { formatCopticDate } from "../lib/coptic-date";
import {
  followUpTone,
  initials,
  priorityTone,
  relativeTimeFor,
  SERVICE_ROLE_KEYS,
  shiftIso,
  todayIso,
} from "../lib/format";
import { useI18n, type AppMessageKey } from "../lib/app-i18n";
import { useCachedQuery } from "../lib/data-cache";

export default function DashboardPage() {
  const { t, number, percent, locale, setLocale } = useI18n();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [activeChurch, setActiveChurch] = useState<ChurchIdentity | null>(null);
  const [churchLoading, setChurchLoading] = useState(true);
  const [synaxarium, setSynaxarium] = useState<SynaxariumTodayResponse | null>(null);

  const today = useMemo(() => todayIso(), []);
  const from = useMemo(() => shiftIso(today, -29), [today]);

  const analyticsQuery = useCachedQuery<AnalyticsOverview>({
    type: "analytics",
    params: { from, to: today },
    tags: ["analytics"],
    fetcher: (signal) => getAnalyticsOverview({ from, to: today, signal }),
    enabled: !!user,
  });
  const followUpsQuery = useCachedQuery<FollowUpListResponse>({
    type: "followUps",
    params: { status: "active", limit: 6, overdue: false },
    tags: ["followUps"],
    fetcher: (signal) =>
      getFollowUps({ status: "active", limit: 6, overdue: false, signal }),
    enabled: !!user,
  });
  const newsQuery = useCachedQuery<NewsItem[]>({
    type: "news.latest",
    params: { page: 1, limit: 3 },
    tags: ["news"],
    fetcher: async (signal) => (await getNews("", 1, 3, signal)).data,
    enabled: !!user,
  });
  const classesQuery = useCachedQuery<ClassItem[]>({
    type: "classes",
    tags: ["classes"],
    fetcher: (signal) => getClasses(undefined, false, signal),
    enabled: !!user,
  });

  const analytics = analyticsQuery.data ?? null;
  const followUps = followUpsQuery.data ?? null;
  const news = newsQuery.data ?? [];
  const classes = useMemo(() => classesQuery.data ?? [], [classesQuery.data]);
  const loading =
    analyticsQuery.loading ||
    followUpsQuery.loading ||
    newsQuery.loading ||
    classesQuery.loading;
  const stale =
    analyticsQuery.stale ||
    followUpsQuery.stale ||
    newsQuery.stale ||
    classesQuery.stale;
  const fromCache =
    analyticsQuery.fromCache ||
    followUpsQuery.fromCache ||
    newsQuery.fromCache ||
    classesQuery.fromCache;
  const updatedAt =
    analyticsQuery.updatedAt ??
    followUpsQuery.updatedAt ??
    newsQuery.updatedAt ??
    classesQuery.updatedAt;
  const refreshAll = () => {
    analyticsQuery.refetch();
    followUpsQuery.refetch();
    newsQuery.refetch();
    classesQuery.refetch();
  };

  useEffect(() => {
    // Refresh the identity from the tenant-scoped endpoint so a church name
    // changed by an admin appears on Home, and a stale cached name from a
    // previous account/window can never win.
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) setUser(getStoredUser());
    });
    getCurrentUser()
      .then((fresh) => {
        if (!cancelled) {
          setUser(fresh);
          setActiveChurch(fresh.church ?? null);
          if (fresh.locale === "ar" || fresh.locale === "en") setLocale(fresh.locale, false);
        }
      })
      .catch(() => {
        // Keep cached analytics available offline, but never show a cached
        // church name that could belong to a previous account or tenant.
        if (!cancelled) setActiveChurch(null);
      })
      .finally(() => {
        if (!cancelled) setChurchLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [setLocale]);

  // Approved commemoration for the church-local Coptic day. Failure is silent:
  // Home must never break because the Synaxarium module is unavailable.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    let expiryTimer: ReturnType<typeof setTimeout> | null = null;
    const refresh = () => {
      getTodaySynaxarium()
        .then((data) => {
          if (cancelled) return;
          setSynaxarium(data);
          if (expiryTimer) clearTimeout(expiryTimer);
          expiryTimer = setTimeout(() => {
            if (cancelled) return;
            setSynaxarium(null);
            refresh();
          }, Math.max(1_000, data.expiresInMs + 250));
        })
        .catch(() => {
          if (!cancelled) setSynaxarium(null);
        });
    };
    refresh();
    return () => {
      cancelled = true;
      if (expiryTimer) clearTimeout(expiryTimer);
    };
  }, [user]);

  const { greeting, todayLabel } = useMemo(() => {
    const hour = new Date().getHours();
    return {
      greeting: hour < 12
        ? t("dashboard.greetingMorning")
        : hour < 18
          ? t("dashboard.greetingAfternoon")
          : t("dashboard.greetingEvening"),
      todayLabel: new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-US", {
        weekday: "long",
        day: "numeric",
        month: "long",
      }).format(new Date()),
    };
  }, [locale, t]);

  const shortDate = useMemo(
    () =>
      new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-US", {
        day: "numeric",
        month: "short",
      }),
    [locale],
  );

  const weekly = useMemo(
    () =>
      (analytics?.weekly ?? []).slice(-6).map((row) => ({
        label: shortDate.format(new Date(row.bucket)),
        value: row.rate ?? 0,
        hint: `${shortDate.format(new Date(row.bucket))} — ${percent(row.rate)}`,
      })),
    [analytics, percent, shortDate],
  );

  const activeCases = followUps?.data ?? [];
  const summary = followUps?.meta.summary ?? {
    open: 0,
    inProgress: 0,
    overdue: 0,
    resolved: 0,
    total: 0,
  };
  const attendanceRate = analytics?.totals.attendanceRate ?? null;
  const students = analytics?.totals.students ?? 0;
  const displayName = user?.name?.replace(/^أ\.\s*/, "") || t("dashboard.defaultUser");

  const isLeader = isClassLeaderUser(user);
  const leadershipRoleKey = user?.servantRole ? SERVICE_ROLE_KEYS[user.servantRole] : undefined;
  const displayRole = leadershipRoleKey
    ? t(leadershipRoleKey as AppMessageKey)
    : user?.role || "";
  const leaderClasses = useMemo(() => {
    if (!isClassLeaderUser(user)) return [];
    const led = new Set(user?.ledClassIds ?? []);
    return led.size > 0 ? classes.filter((item) => led.has(item.id)) : classes;
  }, [classes, user]);

  return (
    <div className="min-h-screen pb-32">
      <AppHeader />

      <main className="pg">
        <ChurchIdentityCard church={activeChurch} loading={churchLoading} />

        <PageHeader
          eyebrow={
            <>
              <Sparkles className="h-4 w-4" aria-hidden="true" /> {t("dashboard.eyebrow")}
            </>
          }
          title={t("dashboard.greeting", { greeting, name: displayName })}
          subtitle={t("dashboard.subtitle", { date: todayLabel })}
          actions={
            <>
              <Link href="/attendance" className="btn sm">
                <CalendarCheck className="h-4 w-4" aria-hidden="true" />
                {t("dashboard.attendanceAction")}
              </Link>
              <Link href="/follow-ups" className="btn ghost sm">
                <HeartHandshake className="h-4 w-4" aria-hidden="true" />
                {t("dashboard.followUpsAction")}
              </Link>
              <Link href="/assistant" className="btn ghost sm">
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                {t("nav.assistant")}
              </Link>
            </>
          }
        />

        <OfflineDataNotice
          visible={stale}
          cached={fromCache}
          unavailable={
            !analyticsQuery.data ||
            !followUpsQuery.data ||
            !newsQuery.data ||
            !classesQuery.data
          }
          error={
            analyticsQuery.error ??
            followUpsQuery.error ??
            newsQuery.error ??
            classesQuery.error
          }
          updatedAt={updatedAt}
          onRetry={refreshAll}
        />

        {user ? (
          <div className="flex flex-wrap items-center gap-2" aria-label={t("dashboard.roleBadge")}>
            <Badge tone={isLeader ? "warn" : isPrivilegedUser(user) ? "ok" : "default"} dot>
              {t("dashboard.roleBadge")}: {displayRole}
            </Badge>
            {isLeader ? <Badge tone="muted">{t("dashboard.leaderScopeBadge")}</Badge> : null}
          </div>
        ) : null}

        {synaxarium?.available && synaxarium.entries.length > 0 ? (
          <MotionInView
            as="section"
            className="surface surface-pad"
            ariaLabel={t("synaxarium.today")}
            delay={0.02}
          >
            <div className="surface-head">
              <div>
                <h2>{t("synaxarium.today")}</h2>
                <p>{formatCopticDate(synaxarium.coptic, locale === "en" ? "en" : "ar")}</p>
              </div>
              <Link href="/synaxarium" className="link-quiet">
                {t("common.all")} <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
            <div className="stack-sm">
              {synaxarium.entries.slice(0, 2).map((entry) => (
                <Link key={entry.id} href="/synaxarium" className="listrow">
                  <span className="avatar-md" aria-hidden="true">
                    ✝
                  </span>
                  <span className="grow">
                    <b>{locale === "en" && entry.titleEn ? entry.titleEn : entry.titleAr}</b>
                      <small className="block truncate">
                      {(locale === "en" && entry.bodyEn ? entry.bodyEn : entry.bodyAr).slice(0, 90)}
                    </small>
                  </span>
                </Link>
              ))}
            </div>
          </MotionInView>
        ) : null}

        {isLeader ? (
          <MotionInView
            as="section"
            className="surface surface-pad"
            ariaLabel={t("dashboard.leaderWorkspace")}
            delay={0.02}
          >
            <div className="surface-head">
              <div>
                <h2>{t("dashboard.leaderWorkspace")}</h2>
                <p>{t("dashboard.leaderWorkspaceHint")}</p>
              </div>
              <Badge tone="warn" dot>
                {displayRole}
              </Badge>
            </div>
            {loading ? (
              <SkeletonRows rows={1} height={72} />
            ) : leaderClasses.length > 0 ? (
              <div className="stack-sm">
                {leaderClasses.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4 dark:border-amber-900/50 dark:bg-amber-950/20"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <b className="block text-slate-900 dark:text-slate-100">{item.name}</b>
                        <small className="text-slate-500 dark:text-slate-400">
                          {t("dashboard.leaderClassMeta", {
                            students: number(item.childrenCount ?? item.children?.length ?? 0),
                            servants: number(item.servantsCount ?? item.servants?.length ?? 0),
                          })}
                        </small>
                      </div>
                      <Badge tone="warn">{t("dashboard.leaderScopeBadge")}</Badge>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Link href={`/classes/${item.id}`} className="btn sm">
                        {t("dashboard.leaderOpenClass")}
                      </Link>
                      <Link href={`/children?classId=${item.id}`} className="btn ghost sm">
                        <Baby className="h-4 w-4" aria-hidden="true" />
                        {t("dashboard.leaderChildren")}
                      </Link>
                      <Link href={`/servants?classId=${item.id}`} className="btn ghost sm">
                        <Users className="h-4 w-4" aria-hidden="true" />
                        {t("dashboard.leaderServants")}
                      </Link>
                      <Link href={`/attendance?classId=${item.id}`} className="btn ghost sm">
                        <CalendarCheck className="h-4 w-4" aria-hidden="true" />
                        {t("dashboard.leaderAttendance")}
                      </Link>
                    </div>
                  </div>
                ))}
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t("dashboard.leaderScopeNote")}
                </p>
              </div>
            ) : (
              <EmptyState
                icon="🏫"
                title={t("dashboard.leaderNoClass")}
                description={t("dashboard.leaderNoClassBody")}
              />
            )}
          </MotionInView>
        ) : null}

        {user && !isLeader && !isPrivilegedUser(user) && (user.classIds?.length ?? 0) === 0 ? (
          <MotionInView
            as="section"
            className="surface surface-pad"
            ariaLabel={t("dashboard.pendingTitle")}
          >
            <EmptyState
              icon="⏳"
              title={t("dashboard.pendingTitle")}
              description={t("dashboard.pendingBody")}
            />
          </MotionInView>
        ) : null}

        <MotionInView as="section" className="hero-inner-card" ariaLabel={t("dashboard.summaryAria")}>
          <span className="eyebrow" style={{ color: "rgba(255,255,255,.82)" }}>
            {t("dashboard.heroEyebrow")}
          </span>
          <h2>{t("dashboard.heroTitle")}</h2>
          <p>{t("dashboard.heroBody")}</p>
          <div className="hero-chips">
            <span>
              <Baby className="h-3.5 w-3.5" aria-hidden="true" />
              {t("dashboard.studentsChip", { count: number(students) })}
            </span>
            <span>
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              {t("dashboard.classesChip", { count: number(analytics?.totals.activeClasses ?? classes.length) })}
            </span>
            <span>
              <HeartHandshake className="h-3.5 w-3.5" aria-hidden="true" />
              {t("dashboard.activeFollowUpsChip", { count: number(summary.open + summary.inProgress) })}
            </span>
            {summary.overdue > 0 ? (
              <span>
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                {t("dashboard.overdueChip", { count: number(summary.overdue) })}
              </span>
            ) : null}
          </div>
        </MotionInView>

        {loading ? (
          <SkeletonCards count={4} />
        ) : (
          <MotionGroup as="section" className="kpi-grid" ariaLabel={t("dashboard.kpiAria")} amount={0.1}>
            <MotionItem className="kpi-grid-item">
              <StatCard
                label={t("dashboard.registeredStudents")}
                value={number(students)}
                hint={t("dashboard.studentsWithAttendance", { count: number(analytics?.totals.childrenWithAttendance ?? 0) })}
                icon={<Baby className="h-4 w-4" />}
                color="var(--pri)"
              />
            </MotionItem>
            <MotionItem className="kpi-grid-item">
              <StatCard
                label={t("dashboard.attendanceRate30")}
                value={percent(attendanceRate)}
                hint={t("dashboard.attendanceRecords", { count: number(analytics?.totals.recordedRecords ?? 0) })}
                icon={<CheckCircle2 className="h-4 w-4" />}
                color="var(--ok)"
              />
            </MotionItem>
            <MotionItem className="kpi-grid-item">
              <StatCard
                label={t("dashboard.activeFollowUps")}
                value={number(summary.open + summary.inProgress)}
                hint={t("dashboard.followUpsBreakdown", {
                  open: number(summary.open),
                  progress: number(summary.inProgress),
                })}
                icon={<HeartHandshake className="h-4 w-4" />}
                color="var(--warn)"
              />
            </MotionItem>
            <MotionItem className="kpi-grid-item">
              <StatCard
                label={t("dashboard.overdueFollowUps")}
                value={number(summary.overdue)}
                hint={summary.overdue > 0 ? t("dashboard.needsAttention") : t("dashboard.noOverdue")}
                icon={<AlertTriangle className="h-4 w-4" />}
                color="var(--danger)"
              />
            </MotionItem>
          </MotionGroup>
        )}

        <div className="two-col">
          <div className="stack">
            <MotionInView as="section" className="surface surface-pad" ariaLabel={t("dashboard.weeklyTrend")}>
              <div className="surface-head">
                <div>
                  <h2>{t("dashboard.weeklyTrend")}</h2>
                  <p>{t("dashboard.weeklyTrendHint")}</p>
                </div>
                <Link href="/analytics" className="link-quiet">
                  {t("nav.analytics")} <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
              {loading ? (
                <div className="skel" style={{ height: 150 }} />
              ) : weekly.length > 0 && analytics?.totals.recordedRecords ? (
                <>
                  <MiniBars data={weekly} height={150} />
                  <div className="legend">
                    <span>
                      <i style={{ ["--l-color" as string]: "var(--pri)" }} /> {t("dashboard.attendanceLegend")}
                    </span>
                    <span>
                      <i style={{ ["--l-color" as string]: "var(--warn)" }} /> {t("dashboard.excusedLegend")}
                    </span>
                  </div>
                </>
              ) : (
                <EmptyState
                  icon="📊"
                  title={t("dashboard.noAttendance")}
                  description={t("dashboard.noAttendanceBody")}
                  action={
                    <Link href="/attendance" className="btn sm">
                      {t("dashboard.recordAttendance")}
                    </Link>
                  }
                />
              )}
            </MotionInView>

            <MotionInView as="section" className="surface surface-pad" ariaLabel={t("dashboard.needsFollowUp")} delay={0.06}>
              <div className="surface-head">
                <div>
                  <h2>{t("dashboard.needsFollowUp")}</h2>
                  <p>{t("dashboard.needsFollowUpHint")}</p>
                </div>
                <Link href="/follow-ups" className="link-quiet">
                  {t("common.viewAll")} <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>

              {loading ? (
                <SkeletonRows rows={4} height={58} />
              ) : activeCases.length > 0 ? (
                <div className="list-stack">
                  {activeCases.map((item) => (
                    <FollowUpRow key={item.id} item={item} />
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon="🕊️"
                  title={t("dashboard.noActiveFollowUps")}
                  description={t("dashboard.noActiveFollowUpsBody")}
                  action={
                    <Link href="/follow-ups" className="btn ghost sm">
                      {t("dashboard.manageRules")}
                    </Link>
                  }
                />
              )}
            </MotionInView>
          </div>

          <div className="stack">
            <MotionInView as="section" className="surface surface-pad" ariaLabel={t("dashboard.careSummary")}>
              <div className="surface-head">
                <div>
                  <h2>{t("dashboard.careSummary")}</h2>
                  <p>{t("dashboard.last30")}</p>
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 18, flexWrap: "wrap" }}>
                <ProgressRing
                  value={attendanceRate}
                  caption={t("dashboard.attendanceRate")}
                />
                <div className="stack-sm" style={{ flex: 1, minWidth: 150 }}>
                  <MetricRow label={t("dashboard.present")} value={analytics?.distribution.present ?? 0} tone="var(--ok)" />
                  <MetricRow label={t("dashboard.absent")} value={analytics?.distribution.absent ?? 0} tone="var(--danger)" />
                  <MetricRow label={t("dashboard.late")} value={analytics?.distribution.late ?? 0} tone="var(--warn)" />
                  <MetricRow label={t("dashboard.excused")} value={analytics?.distribution.excused ?? 0} tone="var(--violet)" />
                </div>
              </div>
              <div className="divider" style={{ margin: "16px 0" }} />
              <div className="stack-sm">
                <MetricRow
                  label={t("dashboard.unassignedFollowUps")}
                  value={analytics?.followUps.unassignedCases ?? 0}
                  tone="var(--warn)"
                />
                <MetricRow
                  label={t("dashboard.resolvedThisMonth")}
                  value={analytics?.followUps.resolvedInRange ?? 0}
                  tone="var(--ok)"
                />
                <MetricRow
                  label={t("dashboard.careActivities")}
                  value={analytics?.followUps.activitiesInRange ?? 0}
                  tone="var(--pri)"
                />
              </div>
            </MotionInView>

            <MotionInView as="section" className="surface surface-pad" ariaLabel={t("dashboard.latestNews")} delay={0.06}>
              <div className="surface-head">
                <div>
                  <h2>{t("dashboard.latestNews")}</h2>
                  <p>{t("dashboard.latestNewsHint")}</p>
                </div>
                <Link href="/news" className="link-quiet">
                  {t("common.all")} <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
              {loading ? (
                <SkeletonRows rows={3} height={140} />
              ) : news.length > 0 ? (
                <div className="stack-sm">
                  {news.map((item) => {
                    const authorName =
                      item.author?.name || item.authorName || t("news.commentAuthorFallback");
                    const authorRole = item.authorRole || item.author?.role || "";
                    const roleKey = SERVICE_ROLE_KEYS[authorRole];
                    const roleLabel = roleKey
                      ? t(roleKey as AppMessageKey)
                      : authorRole || t("news.roleFamily");
                    const avatar = item.author?.avatar;
                    const imageUrl = item.image ? getImageUrl(item.image) : null;
                    const video = describeNewsVideo(item);

                    return (
                      <article
                        key={item.id}
                        className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900"
                      >
                        <div className="flex items-center gap-3 px-3 pb-1 pt-3">
                          {avatar ? (
                            <img
                              src={getImageUrl(avatar)}
                              alt={authorName}
                              loading="lazy"
                              className="h-10 w-10 shrink-0 rounded-full border border-slate-200 object-cover dark:border-slate-700"
                            />
                          ) : (
                            <span className="avatar-md shrink-0" aria-hidden="true">
                              {initials(authorName) === "?" ? "✝" : initials(authorName)}
                            </span>
                          )}
                          <div className="min-w-0 grow">
                            <b className="block truncate text-sm text-slate-900 dark:text-slate-100">
                              {authorName}
                            </b>
                            <small className="block truncate text-xs text-slate-500 dark:text-slate-400">
                              {roleLabel} · {relativeTimeFor(item.createdAt, locale)}
                            </small>
                          </div>
                          {item.isPinned ? (
                            <Badge tone="warn">
                              <Pin className="h-3 w-3" aria-hidden="true" />
                              {t("news.pinned")}
                            </Badge>
                          ) : null}
                        </div>
                        <div className="px-3 py-2">
                          {item.title ? (
                            <h3 className="mb-1 text-base font-bold text-slate-900 dark:text-slate-100">
                              {item.title}
                            </h3>
                          ) : null}
                          {item.content ? (
                            <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                              {item.content}
                            </p>
                          ) : null}
                        </div>
                        {imageUrl ? (
                          <div className="mt-1 bg-slate-950">
                            <img
                              src={imageUrl}
                              alt={item.title || t("news.imageAlt")}
                              loading="lazy"
                              className="max-h-[420px] w-full object-cover"
                            />
                          </div>
                        ) : null}
                        {video ? (
                          <NewsVideoPlayer video={video} title={item.title} posterUrl={imageUrl} />
                        ) : null}
                      </article>
                    );
                  })}
                </div>
              ) : (
                <EmptyState icon="📰" title={t("dashboard.noNews")} description={t("dashboard.noNewsBody")} />
              )}
            </MotionInView>

            <MotionInView as="section" className="surface surface-pad" ariaLabel={t("dashboard.classes")} delay={0.1}>
              <div className="surface-head">
                <div>
                  <h2>{t("dashboard.classes")}</h2>
                  <p>{t("dashboard.classesHint")}</p>
                </div>
                <Link href="/classes" className="link-quiet">
                  {t("common.all")} <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
              {(analytics?.classes ?? []).length > 0 ? (
                <div className="stack-sm">
                  {(analytics?.classes ?? []).slice(0, 5).map((item) => (
                    <Link key={item.id} href={`/classes/${item.id}`} className="listrow">
                      <span className="avatar-md" aria-hidden="true">
                        <Baby className="h-5 w-5" />
                      </span>
                      <span className="grow">
                        <b>{item.name}</b>
                        <small>
                          {t("dashboard.studentsMeta", {
                            students: number(item.students),
                            followUps: number(item.openFollowUps),
                          })}
                        </small>
                      </span>
                      <Badge tone={item.rate === null ? "muted" : item.rate >= 85 ? "ok" : item.rate >= 70 ? "warn" : "danger"}>
                        {percent(item.rate)}
                      </Badge>
                    </Link>
                  ))}
                </div>
              ) : (
                <EmptyState icon="🏫" title={t("dashboard.noClasses")} description={t("dashboard.noClassesBody")} />
              )}
            </MotionInView>
          </div>
        </div>
      </main>

      <BottomNav />
    </div>
  );
}

function MetricRow({ label, value, tone }: { label: string; value: number; tone: string }) {
  const { number } = useI18n();
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 7, color: "var(--mute)", fontSize: ".84rem" }}>
        <i style={{ width: 8, height: 8, borderRadius: 3, background: tone }} aria-hidden="true" />
        {label}
      </span>
      <b style={{ fontSize: ".98rem" }}>{number(value)}</b>
    </div>
  );
}

function FollowUpRow({ item }: { item: FollowUpCase }) {
  const { t } = useI18n();
  const statusKey = `status.${item.status}` as AppMessageKey;
  const priorityKey = `priority.${item.priority}` as AppMessageKey;

  return (
    <Link href={`/follow-ups/${item.id}`} className="listrow">
      <span className="avatar-md" aria-hidden="true">
        {item.child.name.charAt(0)}
      </span>
      <span className="grow">
        <b>{item.child.name}</b>
        <small>{item.reason}</small>
      </span>
      <span style={{ display: "grid", gap: 4, justifyItems: "end" }}>
        <Badge tone={followUpTone(item.status)} dot>
          {t(statusKey)}
        </Badge>
        <Badge tone={priorityTone(item.priority)}>{t(priorityKey)}</Badge>
      </span>
      {item.isOverdue ? (
        <Badge tone="danger">
          <AlertTriangle className="h-3 w-3" aria-hidden="true" /> {t("dashboard.overdueFollowUps")}
        </Badge>
      ) : null}
      <BarChart3 className="h-4 w-4 opacity-30" aria-hidden="true" />
    </Link>
  );
}
