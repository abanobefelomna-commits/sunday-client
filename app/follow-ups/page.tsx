"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Filter,
  HeartHandshake,
  MessageCircle,
  Phone,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Sparkles,
} from "lucide-react";
import AppHeader from "../components/AppHeader";
import BottomNav from "../components/BottomNav";
import OfflineDataNotice from "../components/OfflineDataNotice";
import {
  Badge,
  EmptyState,
  Modal,
  Notice,
  PageHeader,
  SkeletonRows,
  StatCard,
} from "../components/ui";
import {
  addFollowUpActivity,
  createFollowUp,
  evaluateFollowUps,
  getChildren,
  getClasses,
  getFollowUps,
  getFollowUpRules,
  getStoredUser,
  updateFollowUp,
  updateFollowUpRule,
  type AuthUser,
  type ChildItem,
  type ClassItem,
  type FollowUpCase,
  type FollowUpListResponse,
  type FollowUpPriority,
  type FollowUpRule,
  type FollowUpStatus,
} from "../lib/api";
import {
  BOARD_COLUMNS,
  boardColumnToStatus,
  splitFollowUpBoard,
  type BoardColumn,
} from "../lib/christmas-insights";
import {
  buildParentRecipients,
  buildWhatsAppUrl,
  canShareParentContacts,
  normalizeEgyptianPhone,
} from "../lib/christmas-activities";
import {
  followUpTone,
  formatDateFor,
  initials,
  priorityTone,
  shiftIso,
  todayIso,
} from "../lib/format";
import { useI18n } from "../lib/app-i18n";
import { useCachedQuery } from "../lib/data-cache";

type StatusFilter = FollowUpStatus | "active" | "all";

function toCachedFollowUpsResponse(response: FollowUpListResponse): FollowUpListResponse {
  return {
    ...response,
    data: response.data.map((item) => ({ ...item, resolutionNotes: null })),
  };
}

export default function FollowUpsPage() {
  const { t, number } = useI18n();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [status, setStatus] = useState<StatusFilter>("active");
  const [priority, setPriority] = useState<FollowUpPriority | "all">("all");
  const [classId, setClassId] = useState("all");
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [overdue, setOverdue] = useState(false);
  const [page, setPage] = useState(1);
  const [view, setView] = useState<"list" | "board">("list");
  const [boardBusyId, setBoardBusyId] = useState<string | null>(null);
  const [boardChildren, setBoardChildren] = useState<ChildItem[]>([]);
  const [visitIds, setVisitIds] = useState<string[]>([]);
  const [visitStorageKey, setVisitStorageKey] = useState("ss_followups_board_visits:local");

  const [createOpen, setCreateOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [evaluation, setEvaluation] = useState<{
    created: number;
    flagged: number;
    skipped: number;
    evaluatedStudents: number;
  } | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(null), 3600);
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) setUser(getStoredUser());
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebounced(search.trim());
      setPage(1);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [search]);

  const followUpsQuery = useCachedQuery<FollowUpListResponse>({
    type: "followUps",
    params: {
      status: status === "all" ? null : status,
      classId: classId === "all" ? null : classId,
      priority: priority === "all" ? null : priority,
      search: debounced || null,
      overdue,
      page,
      limit: 20,
    },
    tags: ["followUps"],
    enabled: !!user,
    serializeForCache: toCachedFollowUpsResponse,
    fetcher: (signal) =>
      getFollowUps({
        status: status === "all" ? undefined : status,
        classId: classId === "all" ? undefined : classId,
        priority: priority === "all" ? undefined : priority,
        search: debounced || undefined,
        overdue,
        page,
        limit: 20,
        signal,
      }),
  });
  const classesQuery = useCachedQuery<ClassItem[]>({
    type: "classes",
    tags: ["classes"],
    enabled: !!user,
    fetcher: (signal) => getClasses(undefined, false, signal),
  });
  const boardQuery = useCachedQuery<FollowUpListResponse>({
    type: "followUps",
    params: {
      board: true,
      classId: classId === "all" ? null : classId,
      priority: priority === "all" ? null : priority,
      search: debounced || null,
      overdue,
    },
    tags: ["followUps"],
    enabled: !!user && view === "board",
    serializeForCache: toCachedFollowUpsResponse,
    fetcher: (signal) =>
      getFollowUps({
        classId: classId === "all" ? undefined : classId,
        priority: priority === "all" ? undefined : priority,
        search: debounced || undefined,
        overdue,
        page: 1,
        limit: 100,
        signal,
      }),
  });
  const data = followUpsQuery.data ?? null;
  const classes = classesQuery.data ?? [];
  const loading = !user || followUpsQuery.loading || classesQuery.loading;
  const error = followUpsQuery.error ?? classesQuery.error;

  const load = useCallback(() => {
    followUpsQuery.refetch();
    classesQuery.refetch();
    boardQuery.refetch();
  }, [followUpsQuery, classesQuery, boardQuery]);

  useEffect(() => {
    if (!user) return;
    let key = "ss_followups_board_visits:local";
    try {
      const raw = window.localStorage.getItem("ss_user");
      const stored = raw ? (JSON.parse(raw) as AuthUser) : null;
      if (stored?.church?.id) key = `ss_followups_board_visits:${stored.church.id}`;
      const saved = window.localStorage.getItem(key);
      const parsed = saved ? (JSON.parse(saved) as unknown) : [];
      if (Array.isArray(parsed)) {
        const list = parsed.filter((value): value is string => typeof value === "string");
        queueMicrotask(() => setVisitIds(list));
      }
    } catch {
      // ignore storage errors
    }
    queueMicrotask(() => setVisitStorageKey(key));
  }, [user]);

  useEffect(() => {
    if (view !== "board" || !user || !canShareParentContacts(user)) return;
    let active = true;
    getChildren({ limit: 100 })
      .then((res) => {
        if (active) setBoardChildren(Array.isArray(res?.data) ? res.data : []);
      })
      .catch(() => {
        if (active) setBoardChildren([]);
      });
    return () => {
      active = false;
    };
  }, [view, user]);

  const persistVisitIds = useCallback(
    (next: string[]) => {
      setVisitIds(next);
      try {
        window.localStorage.setItem(visitStorageKey, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
    },
    [visitStorageKey],
  );

  const visitSet = useMemo(() => new Set(visitIds), [visitIds]);
  const boardCases = useMemo(() => boardQuery.data?.data ?? [], [boardQuery.data]);
  const boardColumns = useMemo(
    () => splitFollowUpBoard(boardCases, visitSet),
    [boardCases, visitSet],
  );
  const canContactParents = useMemo(() => canShareParentContacts(user), [user]);
  const parentPhoneByChild = useMemo(() => {
    const map = new Map<string, string>();
    for (const recipient of buildParentRecipients(boardChildren)) {
      const childId = recipient.id.replace(/^parent:/, "");
      map.set(childId, recipient.phone);
    }
    return map;
  }, [boardChildren]);

  const moveCase = useCallback(
    async (item: FollowUpCase, target: BoardColumn) => {
      if (boardBusyId) return;
      const current: BoardColumn =
        item.status === "open"
          ? "new"
          : item.status === "resolved"
            ? "done"
            : visitSet.has(item.id)
              ? "visit"
              : "contacted";
      if (current === target) return;
      if (item.status === "dismissed") return;
      setBoardBusyId(item.id);
      try {
        const nextStatus = boardColumnToStatus(target);
        if (target === "done") {
          await updateFollowUp(item.id, {
            status: "resolved",
            resolutionNotes: t("followUps.boardResolvedNote"),
          });
          if (visitIds.includes(item.id)) {
            persistVisitIds(visitIds.filter((id) => id !== item.id));
          }
        } else {
          await updateFollowUp(item.id, { status: nextStatus });
          if (target === "visit") {
            await addFollowUpActivity(item.id, {
              type: "visit",
              title: t("followUps.boardVisitTitle"),
            });
            if (!visitIds.includes(item.id)) persistVisitIds([...visitIds, item.id]);
          } else if (visitIds.includes(item.id)) {
            persistVisitIds(visitIds.filter((id) => id !== item.id));
          }
        }
        boardQuery.refetch();
        followUpsQuery.refetch();
        showToast(t("followUps.boardUpdated"));
      } catch (err) {
        showToast(err instanceof Error ? err.message : t("followUps.boardUpdateFailed"));
      } finally {
        setBoardBusyId(null);
      }
    },
    [
      boardBusyId,
      boardQuery,
      followUpsQuery,
      persistVisitIds,
      showToast,
      t,
      visitIds,
      visitSet,
    ],
  );

  const summary = data?.meta.summary ?? { open: 0, inProgress: 0, overdue: 0, resolved: 0, total: 0 };
  const totalPages = data?.meta.totalPages ?? 1;
  const cases = data?.data ?? [];

  const isManager = useMemo(
    () =>
      !!user &&
      (["admin", "priest"].includes(user.role) ||
        ["مسؤول", "أب كاهن"].includes(user.servantRole || "")),
    [user],
  );

  const runEvaluation = async (dryRun: boolean) => {
    setBusy(true);
    try {
      const result = await evaluateFollowUps({
        classId: classId === "all" ? undefined : classId,
        dryRun,
      });
      setEvaluation({
        created: result.created,
        flagged: result.flagged,
        skipped: result.skipped,
        evaluatedStudents: result.evaluatedStudents,
      });
      if (!dryRun) await load();
      showToast(
        dryRun
          ? t("followUps.toastDry", { count: number(result.alerts.length) })
          : t("followUps.toastCreated", { count: number(result.created) }),
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : t("followUps.toastFailed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen pb-32">
      <AppHeader />

      <main className="pg">
        <PageHeader
          eyebrow={
            <>
              <HeartHandshake className="h-4 w-4" aria-hidden="true" /> {t("followUps.eyebrow")}
            </>
          }
          title={t("nav.followUps")}
          subtitle={t("followUps.subtitle")}
          actions={
            <>
              <button type="button" className="btn ghost sm" onClick={() => setRulesOpen(true)}>
                <Settings2 className="h-4 w-4" aria-hidden="true" /> {t("followUps.rules")}
              </button>
              <button type="button" className="btn ghost sm" onClick={() => runEvaluation(true)} disabled={busy}>
                <Sparkles className="h-4 w-4" aria-hidden="true" /> {t("followUps.dryRun")}
              </button>
              <button type="button" className="btn ghost sm" onClick={() => runEvaluation(false)} disabled={busy}>
                <RefreshCw className="h-4 w-4" aria-hidden="true" /> {t("followUps.runNow")}
              </button>
              <button type="button" className="btn sm" onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden="true" /> {t("followUps.manual")}
              </button>
            </>
          }
        />

        <OfflineDataNotice
          visible={followUpsQuery.stale || classesQuery.stale}
          cached={followUpsQuery.fromCache || classesQuery.fromCache}
          unavailable={!followUpsQuery.data || !classesQuery.data}
          updatedAt={followUpsQuery.updatedAt ?? classesQuery.updatedAt}
          onRetry={load}
        />

        <section className="kpi-grid" aria-label={t("followUps.summaryAria")}>
          <StatCard
            label={t("followUps.open")}
            value={number(summary.open)}
            hint={t("followUps.openHint")}
            icon={<HeartHandshake className="h-4 w-4" />}
            color="var(--danger)"
          />
          <StatCard
            label={t("followUps.inProgress")}
            value={number(summary.inProgress)}
            hint={t("followUps.inProgressHint")}
            icon={<PlayCircle className="h-4 w-4" />}
            color="var(--warn)"
          />
          <StatCard
            label={t("followUps.overdueTitle")}
            value={number(summary.overdue)}
            hint={t("followUps.overdueHint")}
            icon={<AlertTriangle className="h-4 w-4" />}
            color="var(--violet)"
          />
          <StatCard
            label={t("followUps.closed")}
            value={number(summary.resolved)}
            hint={t("followUps.closedHint")}
            icon={<CheckCircle2 className="h-4 w-4" />}
            color="var(--ok)"
          />
        </section>

        {evaluation ? (
          <Notice tone={evaluation.created > 0 ? "warn" : "default"}>
            <Sparkles className="h-4 w-4 flex-none" aria-hidden="true" />
            <span>
              {t("followUps.evaluation", {
                evaluated: number(evaluation.evaluatedStudents),
                created: number(evaluation.created),
                skipped: number(evaluation.skipped),
                flagged: number(evaluation.flagged),
              })}
            </span>
          </Notice>
        ) : null}

        <section className="surface surface-pad stack">
          <div className="tabs2 followups-view-tabs" role="tablist" aria-label={t("followUps.viewAria")}>
            <button
              type="button"
              role="tab"
              aria-selected={view === "list"}
              className={view === "list" ? "on" : ""}
              onClick={() => setView("list")}
            >
              {t("followUps.viewList")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === "board"}
              className={view === "board" ? "on" : ""}
              onClick={() => setView("board")}
            >
              {t("followUps.viewBoard")}
            </button>
          </div>

          {view === "list" ? (
            <div className="tabs2" role="tablist" aria-label={t("followUps.filterAria")}>
              {(
                [
                  ["active", t("followUps.tabActive")],
                  ["all", t("followUps.tabAll")],
                  ["open", t("followUps.tabOpen")],
                  ["in_progress", t("followUps.tabInProgress")],
                  ["resolved", t("followUps.tabResolved")],
                  ["dismissed", t("followUps.tabDismissed")],
                ] as Array<[StatusFilter, string]>
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={status === value}
                  onClick={() => {
                    setStatus(value);
                    setPage(1);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : null}

          <div className="filters">
            <label className="sb" style={{ flex: 1, minWidth: 220 }}>
              <Search className="h-4 w-4 opacity-50" aria-hidden="true" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t("followUps.searchPlaceholder")}
                aria-label={t("followUps.searchAria")}
              />
            </label>

            <label className="fld" style={{ minWidth: 150 }}>
              <span className="sr-only">{t("common.class")}</span>
              <select
                value={classId}
                onChange={(event) => {
                  setClassId(event.target.value);
                  setPage(1);
                }}
                aria-label={t("followUps.classAria")}
              >
                <option value="all">{t("common.allClasses")}</option>
                {classes.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="fld" style={{ minWidth: 140 }}>
              <span className="sr-only">{t("common.priority")}</span>
              <select
                value={priority}
                onChange={(event) => {
                  setPriority(event.target.value as FollowUpPriority | "all");
                  setPage(1);
                }}
                aria-label={t("followUps.priorityAria")}
              >
                <option value="all">{t("followUps.allPriorities")}</option>
                <option value="high">{t("priority.high")}</option>
                <option value="medium">{t("priority.medium")}</option>
                <option value="low">{t("priority.low")}</option>
              </select>
            </label>

            <button
              type="button"
              className={`chip ${overdue ? "on" : ""}`}
              onClick={() => {
                setOverdue((value) => !value);
                setPage(1);
              }}
              aria-pressed={overdue}
            >
              <Filter className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" /> {t("followUps.overdueOnly")}
            </button>
          </div>

          {error ? <Notice tone="danger">{error}</Notice> : null}
          {view === "board" && boardQuery.error ? <Notice tone="danger">{boardQuery.error}</Notice> : null}

          {view === "board" ? (
            boardQuery.loading && !boardQuery.data ? (
              <SkeletonRows rows={4} height={130} />
            ) : boardQuery.data ? (
              <div className="xmas-board" role="region" aria-label={t("followUps.boardAria")}>
                <p className="xmas-board-hint">{t("followUps.boardMoveHint")}</p>
                <div className="xmas-board-grid">
                  {BOARD_COLUMNS.map((column) => {
                    const items = boardColumns[column];
                    const labelKey =
                      column === "new"
                        ? "followUps.boardNew"
                        : column === "contacted"
                          ? "followUps.boardContacted"
                          : column === "visit"
                            ? "followUps.boardVisit"
                            : "followUps.boardDone";
                    return (
                      <section
                        key={column}
                        className={`xmas-board-col xmas-board-col--${column}`}
                        aria-label={t(labelKey)}
                        onDragOver={(event) => event.preventDefault()}
                        onDrop={(event) => {
                          event.preventDefault();
                          const id = event.dataTransfer.getData("text/plain");
                          const item = boardCases.find((entry) => entry.id === id);
                          if (item) void moveCase(item, column);
                        }}
                      >
                        <header className="xmas-board-col-head">
                          <h3>{t(labelKey)}</h3>
                          <Badge tone={column === "done" ? "ok" : column === "visit" ? "violet" : column === "new" ? "danger" : "warn"}>
                            {number(items.length)}
                          </Badge>
                        </header>
                        <div className="xmas-board-cards">
                          {items.length === 0 ? (
                            <p className="xmas-board-empty">{t("followUps.boardEmpty")}</p>
                          ) : (
                            items.map((item) => (
                              <BoardCard
                                key={item.id}
                                item={item}
                                column={column}
                                moveCase={moveCase}
                                busy={boardBusyId === item.id}
                                canContact={canContactParents}
                                parentPhone={parentPhoneByChild.get(item.childId) ?? null}
                                columnLabels={{
                                  new: t("followUps.boardNew"),
                                  contacted: t("followUps.boardContacted"),
                                  visit: t("followUps.boardVisit"),
                                  done: t("followUps.boardDone"),
                                }}
                              />
                            ))
                          )}
                        </div>
                      </section>
                    );
                  })}
                </div>
              </div>
            ) : null
          ) : loading ? (
            <SkeletonRows rows={6} height={90} />
          ) : !followUpsQuery.data ? null : cases.length === 0 ? (
            <EmptyState
              icon={<HeartHandshake className="h-5 w-5" />}
              title={t("followUps.noResults")}
              description={t("followUps.noResultsHint")}
              action={
                <button type="button" className="btn ghost sm" onClick={() => setRulesOpen(true)}>
                  {t("followUps.manageRules")}
                </button>
              }
            />
          ) : (
            <div className="list-stack">
              {cases.map((item) => (
                <CaseRow key={item.id} item={item} />
              ))}
            </div>
          )}

          {view === "list" && totalPages > 1 ? (
            <nav className="grow-wrap" style={{ justifyContent: "center" }} aria-label={t("common.paginationAria")}>
              <button type="button" className="btn ghost sm" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={page <= 1}>
                {t("common.prev")}
              </button>
              <span style={{ fontSize: ".85rem", color: "var(--mute)" }}>
                {t("common.pageOf", { page: number(page), total: number(totalPages) })}
              </span>
              <button type="button" className="btn ghost sm" onClick={() => setPage((value) => Math.min(totalPages, value + 1))} disabled={page >= totalPages}>
                {t("common.next")}
              </button>
            </nav>
          ) : null}
        </section>
      </main>

      {createOpen ? (
        <CreateCaseModal
          onClose={() => setCreateOpen(false)}
          onSaved={async () => {
            setCreateOpen(false);
            await load();
            showToast(t("followUps.toastManual"));
          }}
        />
      ) : null}

      {rulesOpen ? <RulesModal isManager={isManager} onClose={() => setRulesOpen(false)} onChanged={load} /> : null}

      {toast ? <div className="toast">{toast}</div> : null}

      <BottomNav />
    </div>
  );
}

function BoardCard({
  item,
  column,
  moveCase,
  busy,
  canContact,
  parentPhone,
  columnLabels,
}: {
  item: FollowUpCase;
  column: BoardColumn;
  moveCase: (item: FollowUpCase, target: BoardColumn) => Promise<void>;
  busy: boolean;
  canContact: boolean;
  parentPhone: string | null;
  columnLabels: Record<BoardColumn, string>;
}) {
  const { t, locale, number } = useI18n();
  const index = BOARD_COLUMNS.indexOf(column);
  const prev = index > 0 ? BOARD_COLUMNS[index - 1] : null;
  const next = index < BOARD_COLUMNS.length - 1 ? BOARD_COLUMNS[index + 1] : null;
  const normalized = canContact && parentPhone ? normalizeEgyptianPhone(parentPhone) : null;
  const whatsappUrl = canContact && parentPhone
    ? buildWhatsAppUrl(parentPhone, t("followUps.boardWhatsAppMessage", { name: item.child.name }))
    : null;
  const telHref =
    canContact && parentPhone
      ? `tel:${normalized ? `+${normalized}` : parentPhone.replace(/[^\d+]/g, "")}`
      : null;
  return (
    <article
      className={`xmas-board-card${busy ? " is-busy" : ""}`}
      draggable={!busy}
      aria-busy={busy || undefined}
      onDragStart={(event) => {
        if (busy) {
          event.preventDefault();
          return;
        }
        event.dataTransfer.setData("text/plain", item.id);
        event.dataTransfer.effectAllowed = "move";
      }}
    >
      <div className="xmas-board-card-head">
        <Link href={`/children/${item.childId}`} className="xmas-board-card-name">
          <span className="avatar-md" aria-hidden="true">
            {initials(item.child.name)}
          </span>
          <b>{item.child.name}</b>
        </Link>
        <Badge tone={priorityTone(item.priority)}>{t(`priority.${item.priority}`)}</Badge>
      </div>

      <div className="xmas-board-badges">
        {item.isOverdue ? <Badge tone="danger">{t("common.overdue")}</Badge> : null}
        {item.class?.name ? <Badge tone="muted">{item.class.name}</Badge> : null}
      </div>

      <p className="xmas-board-reason">{item.reason}</p>

      <div className="xmas-board-meta">
        <span>
          <Clock className="h-3.5 w-3.5" aria-hidden="true" /> {formatDateFor(item.dueDate, locale)}
        </span>
        <span>{t("followUps.servant", { name: item.servant?.name || t("common.notAssigned") })}</span>
        <span>{t("followUps.activities", { count: number(item.activityCount) })}</span>
      </div>

      <div className="xmas-board-quick">
        {telHref ? (
          <a className="xmas-board-quick-btn" href={telHref} aria-label={t("followUps.boardCall")}>
            <Phone className="h-4 w-4" aria-hidden="true" /> {t("followUps.boardCall")}
          </a>
        ) : (
          <button
            type="button"
            className="xmas-board-quick-btn"
            disabled
            title={t("followUps.boardNoPhone")}
          >
            <Phone className="h-4 w-4" aria-hidden="true" /> {t("followUps.boardNoPhone")}
          </button>
        )}
        {whatsappUrl ? (
          <a
            className="xmas-board-quick-btn xmas-board-quick-btn--wa"
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t("followUps.boardWhatsApp")}
          >
            <MessageCircle className="h-4 w-4" aria-hidden="true" /> {t("followUps.boardWhatsApp")}
          </a>
        ) : (
          <button
            type="button"
            className="xmas-board-quick-btn xmas-board-quick-btn--wa"
            disabled
            title={t("followUps.boardNoPhone")}
          >
            <MessageCircle className="h-4 w-4" aria-hidden="true" /> {t("followUps.boardWhatsApp")}
          </button>
        )}
      </div>

      <div className="xmas-board-actions">
        <div className="xmas-board-move">
          {prev ? (
            <button
              type="button"
              className="xmas-board-move-btn"
              disabled={busy}
              onClick={() => void moveCase(item, prev)}
              aria-label={t("followUps.boardMoveAria", {
                name: item.child.name,
                column: columnLabels[prev],
              })}
            >
              <ChevronRight className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
              {t("followUps.boardMovePrev")}
            </button>
          ) : null}
          {next ? (
            <button
              type="button"
              className="xmas-board-move-btn"
              disabled={busy}
              onClick={() => void moveCase(item, next)}
              aria-label={t("followUps.boardMoveAria", {
                name: item.child.name,
                column: columnLabels[next],
              })}
            >
              {t("followUps.boardMoveNext")}
              <ChevronLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <div className="xmas-board-actions-end">
          {column !== "done" ? (
            <button
              type="button"
              className="xmas-board-done-btn"
              disabled={busy || item.status === "dismissed"}
              onClick={() => void moveCase(item, "done")}
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> {t("followUps.boardDone")}
            </button>
          ) : null}
          <Link href={`/follow-ups/${item.id}`} className="xmas-board-details">
            {t("common.details")} <ArrowLeft className="h-3.5 w-3.5 rtl:rotate-180" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </article>
  );
}

function CaseRow({ item }: { item: FollowUpCase }) {
  const { t, locale, number } = useI18n();
  return (
    <article className="surface" style={{ padding: 15 }}>
      <div className="grow-wrap" style={{ justifyContent: "space-between", marginBottom: 6 }}>
        <div className="grow-wrap">
          <Link href={`/children/${item.childId}`} className="grow-wrap" style={{ gap: 8 }}>
            <span className="avatar-md" aria-hidden="true">
              {initials(item.child.name)}
            </span>
            <b>{item.child.name}</b>
          </Link>
          <Badge tone={followUpTone(item.status)} dot>
            {t(`status.${item.status}`)}
          </Badge>
          <Badge tone={priorityTone(item.priority)}>{t(`priority.${item.priority}`)}</Badge>
          {item.isOverdue ? <Badge tone="danger">{t("common.overdue")}</Badge> : null}
          <Badge tone="muted">
            {item.source === "rule"
              ? t("followUps.sourceRule")
              : item.source === "visitation"
                ? t("followUps.sourceVisitation")
                : t("followUps.sourceManual")}
          </Badge>
        </div>
        <Link href={`/follow-ups/${item.id}`} className="link-quiet">
          {t("common.details")} <ArrowLeft className="h-3.5 w-3.5 rtl:rotate-180" aria-hidden="true" />
        </Link>
      </div>

      <p style={{ margin: "0 0 8px", fontSize: ".9rem" }}>{item.reason}</p>

      <div className="grow-wrap" style={{ color: "var(--mute)", fontSize: ".8rem" }}>
        <span>
          <Clock className="h-3.5 w-3.5" aria-hidden="true" /> {formatDateFor(item.dueDate, locale)}
        </span>
        <span>{item.class?.name || t("common.noClass")}</span>
        <span>{t("followUps.servant", { name: item.servant?.name || t("common.notAssigned") })}</span>
        <span>{t("followUps.activities", { count: number(item.activityCount) })}</span>
      </div>
    </article>
  );
}

function CreateCaseModal({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: () => void;
}) {
  const [children, setChildren] = useState<ChildItem[]>([]);
  const [childId, setChildId] = useState("");
  const [search, setSearch] = useState("");
  const [reason, setReason] = useState("");
  const [priority, setPriority] = useState<FollowUpPriority>("medium");
  const [dueDate, setDueDate] = useState(shiftIso(todayIso(), 7));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { t } = useI18n();

  useEffect(() => {
    getChildren({ search: search.trim() || undefined, limit: 50 })
      .then((res) => setChildren(res.data))
      .catch(() => setChildren([]));
  }, [search]);

  return (
    <Modal
      title={t("followUps.createTitle")}
      subtitle={t("followUps.createSubtitle")}
      onClose={onClose}
      wide
    >
      <form
        className="f"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!childId) {
            setError(t("followUps.requiredChild"));
            return;
          }
          if (!reason.trim()) {
            setError(t("followUps.requiredReason"));
            return;
          }
          setSaving(true);
          setError(null);
          try {
            await createFollowUp({
              childId,
              reason: reason.trim(),
              priority,
              dueDate: dueDate || null,
            });
            onSaved();
          } catch (err) {
            setError(err instanceof Error ? err.message : t("followUps.createError"));
          } finally {
            setSaving(false);
          }
        }}
      >
        <div className="form-grid">
          <div className="fld full">
            <label htmlFor="case_search">{t("followUps.childSearch")}</label>
            <input
              id="case_search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t("followUps.childSearchPlaceholder")}
              disabled={saving}
            />
          </div>
          <div className="fld full">
            <label htmlFor="case_child">{t("followUps.childLabel")}</label>
            <select
              id="case_child"
              value={childId}
              onChange={(event) => setChildId(event.target.value)}
              disabled={saving || children.length === 0}
            >
              <option value="">
                {children.length === 0 ? t("followUps.noChildren") : t("followUps.chooseChild")}
              </option>
              {children.map((child) => (
                <option key={child.id} value={child.id}>
                  {child.name} — {child.class?.name || t("common.noClass")}
                </option>
              ))}
            </select>
          </div>
          <div className="fld full">
            <label htmlFor="case_reason">{t("followUps.reasonLabel")}</label>
            <textarea
              id="case_reason"
              rows={3}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder={t("followUps.reasonPlaceholder")}
              disabled={saving}
            />
          </div>
          <div className="fld">
            <label htmlFor="case_priority">{t("common.priority")}</label>
            <select
              id="case_priority"
              value={priority}
              onChange={(event) => setPriority(event.target.value as FollowUpPriority)}
              disabled={saving}
            >
              <option value="low">{t("priority.low")}</option>
              <option value="medium">{t("priority.medium")}</option>
              <option value="high">{t("priority.high")}</option>
            </select>
          </div>
          <div className="fld">
            <label htmlFor="case_due">{t("followUps.dueLabel")}</label>
            <input
              id="case_due"
              type="date"
              value={dueDate}
              onChange={(event) => setDueDate(event.target.value)}
              disabled={saving}
            />
          </div>
        </div>
        {error ? <p className="msg err">{error}</p> : null}
        <div className="grow-wrap" style={{ justifyContent: "flex-end", marginTop: 16 }}>
          <button type="button" className="btn ghost" onClick={onClose} disabled={saving}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn" disabled={saving}>
            {saving ? t("followUps.opening") : t("followUps.openAction")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function RulesModal({
  isManager,
  onClose,
  onChanged,
}: {
  isManager: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [rules, setRules] = useState<FollowUpRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { t } = useI18n();

  const load = useCallback(async () => {
    try {
      const res = await getFollowUpRules();
      setRules(res.data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("followUps.rulesLoadError"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(async () => {
      if (!active) return;
      await load();
    });
    return () => {
      active = false;
    };
  }, [load]);

  const patch = async (rule: FollowUpRule, input: Partial<{ threshold: number; windowDays: number; isActive: boolean; priority: FollowUpPriority }>) => {
    setSavingId(rule.id);
    setError(null);
    try {
      await updateFollowUpRule(rule.id, input);
      await load();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("followUps.ruleUpdateError"));
    } finally {
      setSavingId(null);
    }
  };

  return (
    <Modal
      title={t("followUps.rulesTitle")}
      subtitle={t("followUps.rulesSubtitle")}
      onClose={onClose}
      wide
    >
      {!isManager ? (
        <Notice tone="warn">
          {t("followUps.rulesReadOnly")}
        </Notice>
      ) : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}

      {loading ? (
        <SkeletonRows rows={4} height={110} />
      ) : (
        <div className="stack-sm">
          {rules.map((rule) => (
            <article key={rule.id} className="surface" style={{ padding: 14 }}>
              <div className="grow-wrap" style={{ justifyContent: "space-between" }}>
                <div>
                  <b>{rule.name}</b>
                  <p style={{ margin: "2px 0 0", color: "var(--mute)", fontSize: ".8rem" }}>
                    {rule.description}
                  </p>
                </div>
                <Badge tone={rule.isActive ? "ok" : "muted"} dot>
                  {rule.isActive ? t("common.enabled") : t("common.disabled")}
                </Badge>
              </div>

              <div className="form-grid" style={{ marginTop: 10 }}>
                <label className="fld">
                  <span>{t("followUps.ruleThreshold")}</span>
                  <input
                    type="number"
                    min={0}
                    max={1000}
                    defaultValue={rule.threshold}
                    disabled={!isManager || savingId === rule.id}
                    onBlur={(event) => {
                      const value = Number(event.target.value);
                      if (Number.isInteger(value) && value !== rule.threshold) patch(rule, { threshold: value });
                    }}
                  />
                </label>
                <label className="fld">
                  <span>{t("followUps.ruleWindow")}</span>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    defaultValue={rule.windowDays}
                    disabled={!isManager || savingId === rule.id}
                    onBlur={(event) => {
                      const value = Number(event.target.value);
                      if (Number.isInteger(value) && value !== rule.windowDays) patch(rule, { windowDays: value });
                    }}
                  />
                </label>
                <label className="fld">
                  <span>{t("followUps.rulePriority")}</span>
                  <select
                    defaultValue={rule.priority}
                    disabled={!isManager || savingId === rule.id}
                    onChange={(event) => patch(rule, { priority: event.target.value as FollowUpPriority })}
                  >
                    <option value="low">{t("priority.low")}</option>
                    <option value="medium">{t("priority.medium")}</option>
                    <option value="high">{t("priority.high")}</option>
                  </select>
                </label>
                <label className="fld" style={{ justifyContent: "flex-end" }}>
                  <span>{t("followUps.ruleRun")}</span>
                  <button
                    type="button"
                    className={`chip ${rule.isActive ? "on" : ""}`}
                    disabled={!isManager || savingId === rule.id}
                    onClick={() => patch(rule, { isActive: !rule.isActive })}
                  >
                    {rule.isActive ? t("common.enabled") : t("common.disabled")}
                  </button>
                </label>
              </div>
            </article>
          ))}
        </div>
      )}

      <div className="notice" style={{ marginTop: 14 }}>
        <Sparkles className="h-4 w-4 flex-none" aria-hidden="true" />
        <span>{t("followUps.ruleFooter")}</span>
      </div>
    </Modal>
  );
}
