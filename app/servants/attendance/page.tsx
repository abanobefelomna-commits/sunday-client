"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  CalendarCheck,
  ChartNoAxesColumn,
  ClipboardList,
  History,
  Save,
  ShieldCheck,
  Sparkles,
  UserRound,
  Users,
} from "lucide-react";
import AppHeader from "../../components/AppHeader";
import BottomNav from "../../components/BottomNav";
import { PageHeader, StatCard, Badge, EmptyState, ProgressRing } from "../../components/ui";
import {
  getClasses,
  getStoredUser,
  isClassLeaderUser,
  isPrivilegedUser,
  type AuthUser,
  type ClassItem,
} from "../../lib/api";
import { shiftIso, todayIso } from "../../lib/format";

type Status = "present" | "absent" | "late" | "excused";
type Tab = "record" | "history" | "stats" | "audit";

type Summary = {
  total: number;
  present: number;
  absent: number;
  late: number;
  excused: number;
};

type RosterServant = {
  id: string;
  name: string;
  phone: string;
  role: string;
  avatar: string | null;
};

type RosterResponse = {
  class: {
    id: string;
    name: string;
    grade: string;
    leadServantId: string | null;
    leaderName: string | null;
  };
  data: RosterServant[];
  writable: boolean;
};

type AttendanceRow = {
  id: string;
  servantId: string;
  classId: string;
  sessionId: string | null;
  date: string;
  status: Status;
  notes: string | null;
  recordedByName: string | null;
  updatedByName: string | null;
  meetingKey: string | null;
  meetingTitle: string | null;
  createdAt: string;
  updatedAt: string;
  servant: { id: string; name: string; role: string };
  class: { id: string; name: string; grade?: string | null; leaderName: string | null };
  serviceType?: "general" | "class";
};

type AttendanceResponse = {
  data: AttendanceRow[];
  total: number;
  summary: Summary;
  byServant: Array<{
    servantId: string;
    servantName: string;
    className: string | null;
    total: number;
    present: number;
    absent: number;
    late: number;
    excused: number;
  }>;
  meta?: { total: number; page: number; limit: number; totalPages: number };
};

type MeetingRow = {
  id: string;
  classId: string;
  date: string;
  meetingKey: string;
  title: string | null;
  className: string;
  leaderName: string | null;
  createdByName: string | null;
  updatedByName: string | null;
  total: number;
  present: number;
  absent: number;
  late: number;
  excused: number;
  rate: number | null;
};

type LeaderRow = { id: string; name: string; classId: string; className: string };

type StatsResponse = {
  totals: {
    sessions: number;
    servants: number;
    attendedServants: number;
    records: number;
    present: number;
    absent: number;
    late: number;
    excused: number;
    attendanceRate: number | null;
    absenceRate: number | null;
  };
  generalService: {
    id: string;
    name: string;
    sessions: number;
    servants: number;
    total: number;
    present: number;
    absent: number;
    late: number;
    excused: number;
    attendanceRate: number | null;
    absenceRate: number | null;
  } | null;
  byClass: Array<{
    id: string;
    name: string;
    grade: string;
    leaderName: string | null;
    servants: number;
    sessions: number;
    total: number;
    present: number;
    absent: number;
    late: number;
    excused: number;
    attendanceRate: number | null;
    absenceRate: number | null;
  }>;
  byServant: Array<{
    servantId: string;
    servantName: string;
    servantRole: string;
    total: number;
    present: number;
    absent: number;
    late: number;
    excused: number;
    attendanceRate: number | null;
  }>;
  byLeader: Array<{
    leaderId: string;
    leaderName: string;
    classId: string;
    className: string;
    servants: number;
    sessions: number;
    total: number;
    present: number;
    absent: number;
    late: number;
    excused: number;
    attendanceRate: number | null;
  }>;
  weekly: Array<{
    weekStart: string;
    total: number;
    present: number;
    absent: number;
    late: number;
    excused: number;
    attendanceRate: number | null;
  }>;
  monthly: Array<{
    monthStart: string;
    total: number;
    present: number;
    absent: number;
    late: number;
    excused: number;
    attendanceRate: number | null;
  }>;
};

type AuditRow = {
  id: string;
  actorId: string | null;
  actorName: string | null;
  action: string;
  actionType: "create" | "update" | "delete";
  entityType: string;
  entityId: string | null;
  classId: string | null;
  className: string | null;
  date: string | null;
  meetingKey: string | null;
  meetingTitle: string | null;
  summary: Record<string, number> | null;
  changedCount: number | null;
  before: unknown;
  after: unknown;
  createdAt: string;
};

const EMPTY_SUMMARY: Summary = { total: 0, present: 0, absent: 0, late: 0, excused: 0 };

const STATUS_META: Array<{ value: Status; label: string; color: string }> = [
  { value: "present", label: "حاضر", color: "var(--ok)" },
  { value: "absent", label: "غائب", color: "var(--danger)" },
  { value: "late", label: "متأخر", color: "var(--warn)" },
  { value: "excused", label: "بعذر", color: "var(--violet)" },
];

const STATUS_LABELS: Record<Status, string> = {
  present: "حاضر",
  absent: "غائب",
  late: "متأخر",
  excused: "بعذر",
};

const ACTION_LABELS: Record<string, string> = {
  create: "إنشاء",
  update: "تعديل",
  delete: "حذف",
};

async function apiGet<T>(url: string): Promise<T> {
  const response = await fetch(url, { credentials: "same-origin", cache: "no-store" });
  const body = (await response.json().catch(() => ({}))) as { message?: string };
  if (!response.ok) throw new Error(body.message || "تعذر إكمال الطلب");
  return body as T;
}

async function apiSend<T>(
  url: string,
  method: "POST" | "PUT" | "DELETE",
  payload?: unknown,
): Promise<T> {
  const response = await fetch(url, {
    method,
    credentials: "same-origin",
    headers: payload === undefined ? undefined : { "Content-Type": "application/json" },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  const body = (await response.json().catch(() => ({}))) as { message?: string };
  if (!response.ok) throw new Error(body.message || "تعذر إكمال الطلب");
  return body as T;
}

function isChurchWide(user: AuthUser | null): boolean {
  if (!user) return false;
  if (isClassLeaderUser(user)) return false;
  return (
    isPrivilegedUser(user) ||
    (user.permissions?.includes("classes.write") === true &&
      user.permissions?.includes("servants.write") === true)
  );
}

function canSeeAudit(user: AuthUser | null): boolean {
  if (!user || isClassLeaderUser(user)) return false;
  return isChurchWide(user) || user.permissions?.includes("audit.read") === true;
}

function percent(value: number | null): string {
  return value === null ? "-" : `${value}%`;
}

export default function ServantAttendancePage() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [tab, setTab] = useState<Tab>("record");

  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [classId, setClassId] = useState("");
  const [classesLoading, setClassesLoading] = useState(true);

  const [roster, setRoster] = useState<RosterServant[]>([]);
  const [classData, setClassData] = useState<RosterResponse["class"] | null>(null);
  const [writable, setWritable] = useState(false);
  const [rosterLoading, setRosterLoading] = useState(false);

  const [date, setDate] = useState(todayIso());
  const [meetingKey, setMeetingKey] = useState("default");
  const [meetings, setMeetings] = useState<MeetingRow[]>([]);
  const [meetingSaving, setMeetingSaving] = useState(false);
  const [newMeetingTitle, setNewMeetingTitle] = useState("");

  const [draft, setDraft] = useState<Record<string, Status>>({});
  const [recordedBy, setRecordedBy] = useState<Record<string, string | null>>({});
  const [attendanceLoading, setAttendanceLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [saveMessage, setSaveMessage] = useState<string>("");

  const [historyFrom, setHistoryFrom] = useState(shiftIso(todayIso(), -30));
  const [historyTo, setHistoryTo] = useState(todayIso());
  const [historyClassId, setHistoryClassId] = useState("");
  const [historyLeaderId, setHistoryLeaderId] = useState("");
  const [filterServiceType, setFilterServiceType] = useState<"" | "class" | "general">("");
  const [filterStatus, setFilterStatus] = useState<"" | Status>("");
  const [filterServantId, setFilterServantId] = useState("");
  const [logPage, setLogPage] = useState(1);
  const [logTotalPages, setLogTotalPages] = useState(0);
  const [logTotal, setLogTotal] = useState(0);
  const [historySearch, setHistorySearch] = useState("");
  const [historyRows, setHistoryRows] = useState<AttendanceRow[]>([]);
  const [historySummary, setHistorySummary] = useState<Summary>(EMPTY_SUMMARY);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [leaders, setLeaders] = useState<LeaderRow[]>([]);

  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);

  const [auditRows, setAuditRows] = useState<AuditRow[]>([]);
  const [auditAction, setAuditAction] = useState("");
  const [auditLoading, setAuditLoading] = useState(false);

  const churchWide = isChurchWide(user);
  const showAudit = canSeeAudit(user);

  useEffect(() => {
    void Promise.resolve().then(() => {
      const stored = getStoredUser();
      setUser(stored);
      const fromQuery = new URLSearchParams(window.location.search).get("classId") || "";
      return getClasses()
        .then((rows) => {
          setClasses(rows);
          if (fromQuery && rows.some((row) => row.id === fromQuery)) {
            setClassId(fromQuery);
          } else if (rows.length > 0) {
            setClassId((current) => current || rows[0].id);
          }
        })
        .catch((error: unknown) => {
          toast.error(error instanceof Error ? error.message : "تعذر جلب الفصول");
        })
        .finally(() => setClassesLoading(false));
    });
  }, []);

  useEffect(() => {
    if (!churchWide) {
      void Promise.resolve().then(() => {
        setHistoryClassId(classId);
        setAuditAction("");
      });
    }
  }, [churchWide, classId]);

  const loadRoster = useCallback(async () => {
    if (!classId) {
      setRoster([]);
      setClassData(null);
      return;
    }
    setRosterLoading(true);
    try {
      const response = await apiGet<RosterResponse>(
        `/api/servants/attendance/roster?classId=${encodeURIComponent(classId)}`,
      );
      setRoster(response.data);
      setClassData(response.class);
      setWritable(response.writable);
    } catch (error) {
      setRoster([]);
      setClassData(null);
      setWritable(false);
      toast.error(error instanceof Error ? error.message : "تعذر جلب خدام الفصل");
    } finally {
      setRosterLoading(false);
    }
  }, [classId]);

  useEffect(() => {
    void Promise.resolve().then(() => loadRoster());
  }, [loadRoster]);

  const loadMeetings = useCallback(async () => {
    if (!classId) {
      setMeetings([]);
      return;
    }
    try {
      const params = new URLSearchParams({ classId, date });
      const response = await apiGet<{ data: MeetingRow[] }>(
        `/api/servants/attendance/sessions?${params.toString()}`,
      );
      setMeetings(response.data);
      setMeetingKey((current) => {
        if (response.data.some((row) => row.meetingKey === current)) return current;
        return response.data[0]?.meetingKey ?? "default";
      });
    } catch (error) {
      setMeetings([]);
      toast.error(error instanceof Error ? error.message : "تعذر جلب اجتماعات اليوم");
    }
  }, [classId, date]);

  useEffect(() => {
    void Promise.resolve().then(() => loadMeetings());
  }, [loadMeetings]);

  const loadAttendance = useCallback(async () => {
    if (!classId) return;
    setAttendanceLoading(true);
    try {
      const params = new URLSearchParams({
        classId,
        dateFrom: date,
        dateTo: date,
        meetingKey,
        limit: "200",
      });
      const response = await apiGet<AttendanceResponse>(
        `/api/servants/attendance?${params.toString()}`,
      );
      const nextDraft: Record<string, Status> = {};
      const nextRecordedBy: Record<string, string | null> = {};
      for (const row of response.data) {
        nextDraft[row.servantId] = row.status;
        nextRecordedBy[row.servantId] = row.recordedByName;
      }
      setDraft(nextDraft);
      setRecordedBy(nextRecordedBy);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر جلب تحضير اليوم");
    } finally {
      setAttendanceLoading(false);
    }
  }, [classId, date, meetingKey]);

  useEffect(() => {
    void Promise.resolve().then(() => loadAttendance());
  }, [loadAttendance]);

  useEffect(() => {
    if (!churchWide && !showAudit) return;
    apiGet<{ data: LeaderRow[] }>("/api/servants/attendance/leaders")
      .then((response) => setLeaders(response.data))
      .catch(() => setLeaders([]));
  }, [churchWide, showAudit]);

  const loadHistory = useCallback(async () => {
    if (!churchWide && !classId) return;
    setHistoryLoading(true);
    try {
      const params = new URLSearchParams({
        dateFrom: historyFrom,
        dateTo: historyTo,
        page: String(logPage),
        limit: "25",
      });
      const scopedClass = churchWide ? historyClassId : classId;
      if (scopedClass) params.set("classId", scopedClass);
      if (historyLeaderId) params.set("leaderId", historyLeaderId);
      if (filterServiceType) params.set("serviceType", filterServiceType);
      if (filterStatus) params.set("status", filterStatus);
      if (filterServantId) params.set("servantId", filterServantId);
      const response = await apiGet<AttendanceResponse>(
        `/api/servants/attendance?${params.toString()}`,
      );
      setHistoryRows(response.data);
      setHistorySummary(response.summary);
      setLogTotal(response.meta?.total ?? response.total ?? 0);
      setLogTotalPages(response.meta?.totalPages ?? 0);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر جلب سجل الحضور");
    } finally {
      setHistoryLoading(false);
    }
  }, [
    churchWide,
    classId,
    historyFrom,
    historyTo,
    historyClassId,
    historyLeaderId,
    filterServiceType,
    filterStatus,
    filterServantId,
    logPage,
  ]);

  useEffect(() => {
    if (tab === "history" || tab === "stats") {
      void Promise.resolve().then(() => loadHistory());
    }
  }, [tab, loadHistory]);

  const loadStats = useCallback(async () => {
    if (!churchWide && !classId) return;
    setStatsLoading(true);
    try {
      const params = new URLSearchParams({
        dateFrom: historyFrom,
        dateTo: historyTo,
      });
      const scopedClass = churchWide ? historyClassId : classId;
      if (scopedClass) params.set("classId", scopedClass);
      if (historyLeaderId) params.set("leaderId", historyLeaderId);
      if (filterServiceType) params.set("serviceType", filterServiceType);
      if (filterStatus) params.set("status", filterStatus);
      if (filterServantId) params.set("servantId", filterServantId);
      const response = await apiGet<StatsResponse>(
        `/api/servants/attendance/stats?${params.toString()}`,
      );
      setStats(response);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر جلب الإحصائيات");
    } finally {
      setStatsLoading(false);
    }
  }, [
    churchWide,
    classId,
    historyFrom,
    historyTo,
    historyClassId,
    historyLeaderId,
    filterServiceType,
    filterStatus,
    filterServantId,
  ]);

  useEffect(() => {
    if (tab === "stats") void Promise.resolve().then(() => loadStats());
  }, [tab, loadStats]);

  const loadAudit = useCallback(async () => {
    if (!showAudit) return;
    setAuditLoading(true);
    try {
      const params = new URLSearchParams({
        dateFrom: historyFrom,
        dateTo: historyTo,
        limit: "100",
      });
      const scopedClass = historyClassId || (churchWide ? "" : classId);
      if (scopedClass) params.set("classId", scopedClass);
      if (auditAction) params.set("action", auditAction);
      const response = await apiGet<{ data: AuditRow[] }>(
        `/api/servants/attendance/audit?${params.toString()}`,
      );
      setAuditRows(response.data);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر جلب سجل التعديلات");
    } finally {
      setAuditLoading(false);
    }
  }, [showAudit, historyFrom, historyTo, historyClassId, classId, auditAction, churchWide]);

  useEffect(() => {
    if (tab === "audit" && showAudit) void Promise.resolve().then(() => loadAudit());
  }, [tab, showAudit, loadAudit]);

  const counts = useMemo(() => {
    const result = { present: 0, absent: 0, late: 0, excused: 0, pending: 0 };
    for (const servant of roster) {
      const status = draft[servant.id];
      if (status) result[status] += 1;
      else result.pending += 1;
    }
    return result;
  }, [draft, roster]);

  const filteredHistory = useMemo(() => {
    const term = historySearch.trim().toLowerCase();
    if (!term) return historyRows;
    return historyRows.filter(
      (row) =>
        row.servant.name.toLowerCase().includes(term) ||
        row.class.name.toLowerCase().includes(term) ||
        (row.class.leaderName || "").toLowerCase().includes(term),
    );
  }, [historyRows, historySearch]);

  const markAll = (status: Status) => {
    const next: Record<string, Status> = {};
    for (const servant of roster) next[servant.id] = status;
    setDraft(next);
  };

  const mark = (servantId: string, status: Status) => {
    setDraft((current) => ({ ...current, [servantId]: status }));
  };

  const createMeeting = async () => {
    if (!classId) return;
    const title = newMeetingTitle.trim();
    if (!title) {
      toast.error("اكتب اسم الاجتماع أو النشاط أولًا");
      return;
    }
    setMeetingSaving(true);
    try {
      const key = `m${Date.now().toString(36)}`;
      await apiSend("/api/servants/attendance/sessions", "POST", {
        classId,
        date,
        meetingKey: key,
        title,
      });
      setNewMeetingTitle("");
      await loadMeetings();
      setMeetingKey(key);
      toast.success("تم إنشاء الاجتماع");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر إنشاء الاجتماع");
    } finally {
      setMeetingSaving(false);
    }
  };

  const saveAttendance = async () => {
    if (!classId || !writable) return;
    const records = roster
      .filter((servant) => draft[servant.id])
      .map((servant) => ({ servantId: servant.id, status: draft[servant.id] }));
    if (records.length === 0) {
      toast.error("حدّد حالة خادم واحد على الأقل قبل الحفظ");
      return;
    }
    setSaving(true);
    setSaveState("saving");
    setSaveMessage("جارٍ الحفظ...");
    try {
      const response = await apiSend<{
        changed: number;
        saved: number;
        message: string;
      }>("/api/servants/attendance/bulk", "POST", {
        classId,
        date,
        meetingKey,
        records,
      });
      setSaveState("saved");
      setSaveMessage(`${response.message} (${response.saved} سجل)`);
      toast.success(response.message);
      await Promise.all([loadAttendance(), loadMeetings()]);
    } catch (error) {
      setSaveState("error");
      setSaveMessage(error instanceof Error ? error.message : "تعذر حفظ التحضير");
      toast.error(error instanceof Error ? error.message : "تعذر حفظ التحضير");
    } finally {
      setSaving(false);
    }
  };

  const activeClass = classes.find((row) => row.id === classId) || null;
  const meetingLabel = (row: MeetingRow) =>
    row.title ? `${row.title} · ${row.meetingKey}` : row.meetingKey;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 pb-32">
      <AppHeader />
      <main className="pg">
        <PageHeader
          eyebrow="خدمة الخدام"
          title="تحضير الخدام"
          subtitle="سجّل حضور الخدام في أي يوم، مع سجل تاريخي وإحصائيات وسجل تعديلات موثّق."
          actions={
            <Link href="/servants" className="btn ghost sm">
              <Users className="h-4 w-4" aria-hidden="true" /> خدام الكنيسة
            </Link>
          }
        />

        <div className="tabs2" role="tablist" aria-label="أقسام تحضير الخدام">
          {[
            { id: "record" as Tab, label: "التحضير", icon: ClipboardList },
            { id: "history" as Tab, label: "السجل", icon: History },
            { id: "stats" as Tab, label: "الإحصائيات", icon: ChartNoAxesColumn },
            ...(showAudit
              ? [{ id: "audit" as Tab, label: "سجل التعديلات", icon: ShieldCheck }]
              : []),
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
            >
              <item.icon className="h-4 w-4" aria-hidden="true" /> {item.label}
            </button>
          ))}
        </div>

        {tab === "record" && (
          <section className="card">
            <div className="ch">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  {classData?.name || activeClass?.name || "اختر الفصل"}
                </h2>
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  {classData?.leaderName
                    ? `قائد الفصل: ${classData.leaderName}`
                    : "تحضير خدام الفصل في الاجتماع المحدد."}
                </p>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <div className="fld">
                  <label htmlFor="attendance-class">الفصل</label>
                  <select
                    id="attendance-class"
                    value={classId}
                    onChange={(event) => setClassId(event.target.value)}
                    disabled={classesLoading}
                  >
                    {classes.length === 0 && <option value="">لا توجد فصول متاحة</option>}
                    {classes.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.grade === "general" ? "✨ الفكرة العامة (الخدمة العامة)" : row.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="fld">
                  <label htmlFor="attendance-date">تاريخ التحضير</label>
                  <input
                    id="attendance-date"
                    type="date"
                    value={date}
                    onChange={(event) => {
                      setDate(event.target.value);
                      setMeetingKey("default");
                      setSaveState("idle");
                      setSaveMessage("");
                    }}
                  />
                </div>
                <div className="fld">
                  <label htmlFor="attendance-meeting">الاجتماع</label>
                  <select
                    id="attendance-meeting"
                    value={meetingKey}
                    onChange={(event) => {
                      setMeetingKey(event.target.value);
                      setSaveState("idle");
                      setSaveMessage("");
                    }}
                  >
                    {!meetings.some((row) => row.meetingKey === "default") && (
                      <option value="default">الاجتماع الأساسي</option>
                    )}
                    {meetings.map((row) => (
                      <option key={row.id} value={row.meetingKey}>
                        {meetingLabel(row)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-end gap-2 mb-3 rounded-2xl bg-slate-50 dark:bg-slate-900/40 p-3">
              <div className="fld grow">
                <label htmlFor="new-meeting">اجتماع أو نشاط إضافي في نفس اليوم</label>
                <input
                  id="new-meeting"
                  type="text"
                  value={newMeetingTitle}
                  maxLength={160}
                  placeholder="مثال: اجتماع خدمة مسائية"
                  onChange={(event) => setNewMeetingTitle(event.target.value)}
                />
              </div>
              <button
                type="button"
                className="btn ghost sm"
                disabled={meetingSaving || !writable}
                onClick={() => void createMeeting()}
              >
                إضافة اجتماع
              </button>
            </div>

            {!writable && !rosterLoading && (
              <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                هذا الحساب يستطيع عرض التحضير فقط، ولا يستطيع تعديله.
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 mb-4 text-center">
              {[
                { label: "حاضر", value: counts.present, color: "text-emerald-600" },
                { label: "غائب", value: counts.absent, color: "text-red-600" },
                { label: "متأخر", value: counts.late, color: "text-amber-600" },
                { label: "بعذر", value: counts.excused, color: "text-violet-600" },
                { label: "بدون حالة", value: counts.pending, color: "text-slate-500" },
              ].map((item) => (
                <div key={item.label} className="rounded-xl bg-slate-50 dark:bg-slate-800/40 p-2">
                  <span className={`block text-lg font-extrabold ${item.color}`}>
                    {item.value}
                  </span>
                  <span className="text-xs text-slate-500">{item.label}</span>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap gap-2 mb-3">
              <button
                type="button"
                className="btn ghost sm"
                disabled={!writable || roster.length === 0}
                onClick={() => markAll("present")}
              >
                الكل حاضر
              </button>
              <button
                type="button"
                className="btn ghost sm"
                disabled={!writable || roster.length === 0}
                onClick={() => setDraft({})}
              >
                مسح الحالات
              </button>
              <button
                type="button"
                className="btn sm ms-auto"
                disabled={!writable || saving || roster.length === 0}
                onClick={() => void saveAttendance()}
              >
                <Save className="h-4 w-4" aria-hidden="true" />
                {saving ? "جارٍ الحفظ..." : "حفظ التحضير"}
              </button>
            </div>

            {saveState !== "idle" && (
              <div
                className={`mb-3 rounded-xl border p-3 text-sm font-semibold ${
                  saveState === "saved"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300"
                    : saveState === "error"
                      ? "border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300"
                      : "border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-300"
                }`}
                role="status"
                aria-live="polite"
              >
                {saveMessage}
              </div>
            )}

            {rosterLoading || attendanceLoading ? (
              <div className="text-center py-10 text-slate-400">جارٍ تحميل الخدام...</div>
            ) : !classId ? (
              <EmptyState
                icon={<Users className="h-5 w-5" />}
                title="اختر فصلًا للبدء"
                description="تظهر هنا قائمة خدام الفصل المحدد."
              />
            ) : roster.length === 0 ? (
              <EmptyState
                icon={<UserRound className="h-5 w-5" />}
                title="لا يوجد خدام في هذا الفصل"
                description="أضف الخدام إلى الفصل من صفحة خدام الكنيسة."
              />
            ) : (
              <div className="space-y-2">
                {roster.map((servant) => {
                  const current = draft[servant.id];
                  const isLeader =
                    classData?.leadServantId === servant.id || servant.role === "قائد فصل";
                  return (
                    <div
                      key={servant.id}
                      className={`flex flex-col gap-2 rounded-2xl border p-3 sm:flex-row sm:items-center ${
                        isLeader
                          ? "border-amber-300 bg-amber-50/60 dark:border-amber-800/60 dark:bg-amber-950/20"
                          : "border-slate-200 dark:border-slate-800"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <b className="text-slate-900 dark:text-slate-100">{servant.name}</b>
                        <span className="block text-xs text-slate-500">
                          {isLeader ? "قائد الفصل" : servant.role}
                          {recordedBy[servant.id]
                            ? ` · سُجّل بواسطة ${recordedBy[servant.id]}`
                            : ""}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {STATUS_META.map((status) => (
                          <button
                            key={status.value}
                            type="button"
                            disabled={!writable}
                            aria-pressed={current === status.value}
                            onClick={() => mark(servant.id, status.value)}
                            className={`status-btn ${current === status.value ? "on" : ""}`}
                            style={{ ["--s-color" as string]: status.color }}
                          >
                            {status.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {tab === "history" && (
          <section className="card">
            <div className="ch">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  سجل الحضور
                </h2>
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  {churchWide
                    ? "كل فصول الكنيسة، مع تصفية حسب الفصل وقائد الفصل والفترة."
                    : "سجلات فصلك فقط، مع البحث حسب التاريخ."}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 mb-4 sm:grid-cols-2 lg:grid-cols-4">
              {churchWide && (
                <div className="fld">
                  <label htmlFor="history-class">الفصل</label>
                  <select
                    id="history-class"
                    value={historyClassId}
                    onChange={(event) => {
                      setHistoryClassId(event.target.value);
                      setHistoryLeaderId("");
                    }}
                  >
                    <option value="">كل الفصول</option>
                    {classes.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="fld">
                <label htmlFor="history-from">من تاريخ</label>
                <input
                  id="history-from"
                  type="date"
                  value={historyFrom}
                  onChange={(event) => setHistoryFrom(event.target.value)}
                />
              </div>
              <div className="fld">
                <label htmlFor="history-to">إلى تاريخ</label>
                <input
                  id="history-to"
                  type="date"
                  value={historyTo}
                  onChange={(event) => setHistoryTo(event.target.value)}
                />
              </div>
              {churchWide && (
                <div className="fld">
                  <label htmlFor="history-leader">قائد الفصل</label>
                  <select
                    id="history-leader"
                    value={historyLeaderId}
                    onChange={(event) => setHistoryLeaderId(event.target.value)}
                  >
                    <option value="">كل القادة</option>
                    {leaders.map((row) => (
                      <option key={`${row.id}-${row.classId}`} value={row.id}>
                        {row.name} · {row.className}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="fld">
                <label htmlFor="history-search">بحث بالخادم أو الفصل</label>
                <input
                  id="history-search"
                  type="search"
                  value={historySearch}
                  placeholder="اكتب اسمًا للتصفية"
                  onChange={(event) => setHistorySearch(event.target.value)}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 mb-4 text-center">
              {[
                { label: "السجلات", value: historySummary.total, color: "text-slate-700 dark:text-slate-200" },
                { label: "حاضر", value: historySummary.present, color: "text-emerald-600" },
                { label: "غائب", value: historySummary.absent, color: "text-red-600" },
                { label: "متأخر", value: historySummary.late, color: "text-amber-600" },
                { label: "بعذر", value: historySummary.excused, color: "text-violet-600" },
              ].map((item) => (
                <div key={item.label} className="rounded-xl bg-slate-50 dark:bg-slate-800/40 p-2">
                  <span className={`block text-lg font-extrabold ${item.color}`}>
                    {item.value}
                  </span>
                  <span className="text-xs text-slate-500">{item.label}</span>
                </div>
              ))}
            </div>

            <div className="table-wrap">
              <table className="w-full min-w-[52rem] text-sm">
                <thead>
                  <tr className="bg-slate-50 text-right text-xs text-slate-500 dark:bg-slate-800/40">
                    <th className="px-3 py-2">التاريخ</th>
                    <th className="px-3 py-2">الفصل</th>
                    <th className="px-3 py-2">الخادم</th>
                    <th className="px-3 py-2">الاجتماع</th>
                    <th className="px-3 py-2">الحالة</th>
                    <th className="px-3 py-2">سجّله</th>
                    <th className="px-3 py-2">آخر تعديل</th>
                  </tr>
                </thead>
                <tbody>
                  {historyLoading ? (
                    <tr>
                      <td colSpan={7} className="px-3 py-8 text-center text-slate-400">
                        جارٍ تحميل السجل...
                      </td>
                    </tr>
                  ) : filteredHistory.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-3 py-8 text-center text-slate-400">
                        لا توجد سجلات في هذه الفترة.
                      </td>
                    </tr>
                  ) : (
                    filteredHistory.map((row) => (
                      <tr
                        key={row.id}
                        className="border-t border-slate-100 dark:border-slate-800"
                      >
                        <td className="px-3 py-2" dir="ltr">
                          {row.date}
                        </td>
                        <td className="px-3 py-2">{row.class.name}</td>
                        <td className="px-3 py-2 font-semibold">{row.servant.name}</td>
                        <td className="px-3 py-2 text-slate-500">
                          {row.meetingTitle || row.meetingKey || "الافتراضي"}
                        </td>
                        <td className="px-3 py-2">
                          <Badge
                            tone={
                              row.status === "present"
                                ? "ok"
                                : row.status === "absent"
                                  ? "danger"
                                  : row.status === "late"
                                    ? "warn"
                                    : "violet"
                            }
                            dot
                          >
                            {STATUS_LABELS[row.status]}
                          </Badge>
                        </td>
                        <td className="px-3 py-2 text-slate-500">
                          {row.recordedByName || "-"}
                        </td>
                        <td className="px-3 py-2 text-slate-500">
                          {row.updatedByName || row.recordedByName || "-"}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {tab === "stats" && (
          <section className="card">
            <div className="ch">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  إحصائيات التحضير
                </h2>
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  {churchWide
                    ? "مقارنة الفصول ونسب الحضور من السجلات الفعلية."
                    : "إحصائيات فصلك من السجلات الفعلية."}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 mb-5 sm:grid-cols-2 lg:grid-cols-6">
              {churchWide && (
                <div className="fld">
                  <label htmlFor="stats-service-type">نوع الخدمة</label>
                  <select
                    id="stats-service-type"
                    value={filterServiceType}
                    onChange={(event) => {
                      setFilterServiceType(event.target.value as "" | "class" | "general");
                      setHistoryClassId("");
                      setLogPage(1);
                    }}
                  >
                    <option value="">كل أنواع الخدمة</option>
                    <option value="class">الفصول</option>
                    <option value="general">الفكرة العامة</option>
                  </select>
                </div>
              )}
              {churchWide && (
                <div className="fld">
                  <label htmlFor="stats-class">الفصل</label>
                  <select
                    id="stats-class"
                    value={historyClassId}
                    onChange={(event) => {
                      setHistoryClassId(event.target.value);
                      setHistoryLeaderId("");
                      setLogPage(1);
                    }}
                  >
                    <option value="">كل الفصول</option>
                    {classes.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.grade === "general" ? "✨ الفكرة العامة" : row.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {churchWide && (
                <div className="fld">
                  <label htmlFor="stats-leader">قائد الفصل</label>
                  <select
                    id="stats-leader"
                    value={historyLeaderId}
                    onChange={(event) => {
                      setHistoryLeaderId(event.target.value);
                      setLogPage(1);
                    }}
                  >
                    <option value="">كل القادة</option>
                    {leaders.map((leader) => (
                      <option key={leader.id} value={leader.id}>
                        {leader.name} ({leader.className})
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="fld">
                <label htmlFor="stats-status">حالة الحضور</label>
                <select
                  id="stats-status"
                  value={filterStatus}
                  onChange={(event) => {
                    setFilterStatus(event.target.value as "" | Status);
                    setLogPage(1);
                  }}
                >
                  <option value="">كل الحالات</option>
                  <option value="present">حاضر</option>
                  <option value="late">متأخر</option>
                  <option value="absent">غائب</option>
                  <option value="excused">بعذر</option>
                </select>
              </div>
              <div className="fld">
                <label htmlFor="stats-from">من تاريخ</label>
                <input
                  id="stats-from"
                  type="date"
                  value={historyFrom}
                  onChange={(event) => {
                    setHistoryFrom(event.target.value);
                    setLogPage(1);
                  }}
                />
              </div>
              <div className="fld">
                <label htmlFor="stats-to">إلى تاريخ</label>
                <input
                  id="stats-to"
                  type="date"
                  value={historyTo}
                  onChange={(event) => {
                    setHistoryTo(event.target.value);
                    setLogPage(1);
                  }}
                />
              </div>
            </div>

            {statsLoading || !stats ? (
              <div className="text-center py-10 text-slate-400">جارٍ حساب الإحصائيات...</div>
            ) : (
              <>
                <div className="mb-5 grid grid-cols-1 gap-4 lg:grid-cols-[auto_1fr] items-center">
                  <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50">
                    <ProgressRing
                      value={stats.totals.attendanceRate}
                      label="نسبة الحضور العامة"
                      caption="نسبة الحضور"
                      size={128}
                      strokeWidth={11}
                    />
                  </div>
                  <div className="kpi-grid">
                    <StatCard
                      label="إجمالي الاجتماعات"
                      value={stats.totals.sessions}
                      icon={<CalendarCheck className="h-4 w-4" />}
                      color="var(--pri)"
                    />
                    <StatCard
                      label="سجلات التحضير"
                      value={stats.totals.records}
                      icon={<ClipboardList className="h-4 w-4" />}
                      color="var(--violet)"
                    />
                    <StatCard
                      label="الخدام المحضّرون"
                      value={stats.totals.attendedServants}
                      hint={`من إجمالي ${stats.totals.servants} خادم`}
                      icon={<Users className="h-4 w-4" />}
                      color="var(--pri)"
                    />
                    <StatCard
                      label="الحاضرون"
                      value={stats.totals.present + stats.totals.late}
                      hint={`${stats.totals.present} حاضر · ${stats.totals.late} متأخر`}
                      color="var(--ok)"
                    />
                    <StatCard
                      label="الغائبون"
                      value={stats.totals.absent}
                      hint={`${stats.totals.excused} بعذر`}
                      color="var(--danger)"
                    />
                  </div>
                </div>

                {stats.generalService && (
                  <div className="mb-5 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-violet-200 bg-violet-50/50 p-4 dark:border-violet-900/50 dark:bg-violet-950/20">
                    <div className="flex items-center gap-3">
                      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-100 text-violet-700 dark:bg-violet-900/60 dark:text-violet-300">
                        <Sparkles className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <div>
                        <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                          إحصائيات الفكرة العامة
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {stats.generalService.sessions} اجتماع · {stats.generalService.servants} خادم ·{" "}
                          {stats.generalService.present + stats.generalService.late} حضور ·{" "}
                          {stats.generalService.absent} غياب
                        </p>
                      </div>
                    </div>
                    <ProgressRing
                      value={stats.generalService.attendanceRate}
                      label="نسبة حضور الفكرة العامة"
                      caption="الفكرة العامة"
                      size={88}
                      strokeWidth={8}
                    />
                  </div>
                )}

                {stats.byClass.length === 0 ? (
                  <EmptyState
                    icon={<ChartNoAxesColumn className="h-5 w-5" />}
                    title="لا توجد فصول في النطاق"
                  />
                ) : (
                  <div className="table-wrap mb-4">
                    <table className="w-full min-w-[46rem] text-sm">
                      <thead>
                        <tr className="bg-slate-50 text-right text-xs text-slate-500 dark:bg-slate-800/40">
                          <th className="px-3 py-2">الفصل</th>
                          <th className="px-3 py-2">القائد</th>
                          <th className="px-3 py-2">الخدام</th>
                          <th className="px-3 py-2">السجلات</th>
                          <th className="px-3 py-2">حاضر</th>
                          <th className="px-3 py-2">غائب</th>
                          <th className="px-3 py-2">متأخر</th>
                          <th className="px-3 py-2">بعذر</th>
                          <th className="px-3 py-2">نسبة الحضور</th>
                        </tr>
                      </thead>
                      <tbody>
                        {stats.byClass.map((row) => (
                          <tr
                            key={row.id}
                            className="border-t border-slate-100 dark:border-slate-800"
                          >
                            <td className="px-3 py-2 font-semibold">{row.name}</td>
                            <td className="px-3 py-2 text-slate-500">
                              {row.leaderName || "-"}
                            </td>
                            <td className="px-3 py-2">{row.servants}</td>
                            <td className="px-3 py-2">{row.total}</td>
                            <td className="px-3 py-2 text-emerald-600">{row.present}</td>
                            <td className="px-3 py-2 text-red-600">{row.absent}</td>
                            <td className="px-3 py-2 text-amber-600">{row.late}</td>
                            <td className="px-3 py-2 text-violet-600">{row.excused}</td>
                            <td className="px-3 py-2 font-bold">
                              {percent(row.attendanceRate)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  {[
                    {
                      title: "آخر الأسابيع",
                      rows: stats.weekly.map((row) => ({
                        period: row.weekStart,
                        total: row.total,
                        present: row.present,
                        late: row.late,
                        absent: row.absent,
                        attendanceRate: row.attendanceRate,
                      })),
                    },
                    {
                      title: "آخر الأشهر",
                      rows: stats.monthly.map((row) => ({
                        period: row.monthStart,
                        total: row.total,
                        present: row.present,
                        late: row.late,
                        absent: row.absent,
                        attendanceRate: row.attendanceRate,
                      })),
                    },
                  ].map((section) => (
                    <div key={section.title}>
                      <h3 className="mb-2 text-sm font-bold text-slate-800 dark:text-slate-100">
                        {section.title}
                      </h3>
                      <div className="table-wrap">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="bg-slate-50 text-right text-xs text-slate-500 dark:bg-slate-800/40">
                              <th className="px-3 py-2">الفترة</th>
                              <th className="px-3 py-2">السجلات</th>
                              <th className="px-3 py-2">حاضر</th>
                              <th className="px-3 py-2">غائب</th>
                              <th className="px-3 py-2">النسبة</th>
                            </tr>
                          </thead>
                          <tbody>
                            {section.rows.length === 0 ? (
                              <tr>
                                <td
                                  colSpan={5}
                                  className="px-3 py-6 text-center text-slate-400"
                                >
                                  لا توجد بيانات.
                                </td>
                              </tr>
                            ) : (
                              section.rows.map((row) => (
                                <tr
                                  key={row.period}
                                  className="border-t border-slate-100 dark:border-slate-800"
                                >
                                  <td className="px-3 py-2" dir="ltr">
                                    {row.period}
                                  </td>
                                  <td className="px-3 py-2">{row.total}</td>
                                  <td className="px-3 py-2 text-emerald-600">
                                    {row.present + row.late}
                                  </td>
                                  <td className="px-3 py-2 text-red-600">{row.absent}</td>
                                  <td className="px-3 py-2 font-bold">
                                    {percent(row.attendanceRate)}
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))}
                </div>

                {/* By Servant & By Leader */}
                <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <div>
                    <div className="mb-2 flex items-center justify-between">
                      <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">
                        إحصائيات حسب الخادم
                      </h3>
                      {filterServantId && (
                        <button
                          type="button"
                          className="text-xs font-semibold text-blue-600 hover:underline"
                          onClick={() => {
                            setFilterServantId("");
                            setLogPage(1);
                          }}
                        >
                          إلغاء تصفية الخادم
                        </button>
                      )}
                    </div>
                    <div className="table-wrap max-h-80 overflow-y-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="bg-slate-50 text-right text-xs text-slate-500 dark:bg-slate-800/40">
                            <th className="px-3 py-2">الخادم</th>
                            <th className="px-3 py-2">السجلات</th>
                            <th className="px-3 py-2">حاضر</th>
                            <th className="px-3 py-2">غائب</th>
                            <th className="px-3 py-2">النسبة</th>
                          </tr>
                        </thead>
                        <tbody>
                          {stats.byServant.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="px-3 py-6 text-center text-slate-400">
                                لا توجد سجلات خدام.
                              </td>
                            </tr>
                          ) : (
                            stats.byServant.map((row) => (
                              <tr
                                key={row.servantId}
                                className="border-t border-slate-100 dark:border-slate-800 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 cursor-pointer"
                                onClick={() => {
                                  setFilterServantId(
                                    filterServantId === row.servantId ? "" : row.servantId,
                                  );
                                  setLogPage(1);
                                }}
                              >
                                <td className="px-3 py-2 font-semibold">{row.servantName}</td>
                                <td className="px-3 py-2">{row.total}</td>
                                <td className="px-3 py-2 text-emerald-600">
                                  {row.present + row.late}
                                </td>
                                <td className="px-3 py-2 text-red-600">{row.absent}</td>
                                <td className="px-3 py-2 font-bold">
                                  {percent(row.attendanceRate)}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {churchWide && (
                    <div>
                      <h3 className="mb-2 text-sm font-bold text-slate-800 dark:text-slate-100">
                        إحصائيات حسب قائد الفصل
                      </h3>
                      <div className="table-wrap max-h-80 overflow-y-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="bg-slate-50 text-right text-xs text-slate-500 dark:bg-slate-800/40">
                              <th className="px-3 py-2">القائد</th>
                              <th className="px-3 py-2">الفصل</th>
                              <th className="px-3 py-2">الاجتماعات</th>
                              <th className="px-3 py-2">النسبة</th>
                            </tr>
                          </thead>
                          <tbody>
                            {stats.byLeader.length === 0 ? (
                              <tr>
                                <td colSpan={4} className="px-3 py-6 text-center text-slate-400">
                                  لا توجد بيانات قادة.
                                </td>
                              </tr>
                            ) : (
                              stats.byLeader.map((row) => (
                                <tr
                                  key={`${row.leaderId}-${row.classId}`}
                                  className="border-t border-slate-100 dark:border-slate-800"
                                >
                                  <td className="px-3 py-2 font-semibold">{row.leaderName}</td>
                                  <td className="px-3 py-2 text-slate-500">{row.className}</td>
                                  <td className="px-3 py-2">{row.sessions}</td>
                                  <td className="px-3 py-2 font-bold">
                                    {percent(row.attendanceRate)}
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>

                {/* Full Paginated Attendance Log */}
                <div className="mt-6">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                        سجل التحضير الكامل
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        إجمالي السجلات المطابقة: {logTotal}
                      </p>
                    </div>
                    {logTotalPages > 1 && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          className="btn ghost sm"
                          disabled={logPage <= 1 || historyLoading}
                          onClick={() => setLogPage((p) => Math.max(1, p - 1))}
                        >
                          السابق
                        </button>
                        <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                          صفحة {logPage} من {logTotalPages}
                        </span>
                        <button
                          type="button"
                          className="btn ghost sm"
                          disabled={logPage >= logTotalPages || historyLoading}
                          onClick={() => setLogPage((p) => Math.min(logTotalPages, p + 1))}
                        >
                          التالي
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="table-wrap">
                    <table className="w-full min-w-[54rem] text-sm">
                      <thead>
                        <tr className="bg-slate-50 text-right text-xs text-slate-500 dark:bg-slate-800/40">
                          <th className="px-3 py-2">التاريخ</th>
                          <th className="px-3 py-2">الاجتماع</th>
                          <th className="px-3 py-2">نوع الخدمة</th>
                          <th className="px-3 py-2">الفصل</th>
                          <th className="px-3 py-2">الخادم</th>
                          <th className="px-3 py-2">الحالة</th>
                          <th className="px-3 py-2">سجّله</th>
                        </tr>
                      </thead>
                      <tbody>
                        {historyLoading ? (
                          <tr>
                            <td colSpan={7} className="px-3 py-8 text-center text-slate-400">
                              جارٍ تحميل السجل...
                            </td>
                          </tr>
                        ) : historyRows.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="px-3 py-8 text-center text-slate-400">
                              لا توجد سجلات حضور مطابقة للفلاتر الحالية.
                            </td>
                          </tr>
                        ) : (
                          historyRows.map((row) => {
                            const isGeneral =
                              row.serviceType === "general" || row.class.grade === "general";
                            return (
                              <tr
                                key={row.id}
                                className="border-t border-slate-100 dark:border-slate-800"
                              >
                                <td className="px-3 py-2" dir="ltr">
                                  {row.date}
                                </td>
                                <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                                  {row.meetingTitle || row.meetingKey || "الافتراضي"}
                                </td>
                                <td className="px-3 py-2">
                                  <Badge tone={isGeneral ? "violet" : "default"}>
                                    {isGeneral ? "الفكرة العامة" : "فصل"}
                                  </Badge>
                                </td>
                                <td className="px-3 py-2">
                                  {isGeneral ? "الفكرة العامة" : row.class.name}
                                </td>
                                <td className="px-3 py-2 font-semibold">{row.servant.name}</td>
                                <td className="px-3 py-2">
                                  <Badge
                                    tone={
                                      row.status === "present"
                                        ? "ok"
                                        : row.status === "absent"
                                          ? "danger"
                                          : row.status === "late"
                                            ? "warn"
                                            : "violet"
                                    }
                                    dot
                                  >
                                    {STATUS_LABELS[row.status]}
                                  </Badge>
                                </td>
                                <td className="px-3 py-2 text-slate-500">
                                  {row.recordedByName || "-"}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </section>
        )}

        {tab === "audit" && showAudit && (
          <section className="card">
            <div className="ch">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  سجل تعديلات التحضير
                </h2>
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  من سجّل التحضير، ومتى، وما القيم السابقة والجديدة لكل عملية.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 mb-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="fld">
                <label htmlFor="audit-class">الفصل</label>
                <select
                  id="audit-class"
                  value={historyClassId}
                  onChange={(event) => setHistoryClassId(event.target.value)}
                >
                  <option value="">كل الفصول</option>
                  {classes.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="fld">
                <label htmlFor="audit-action">نوع العملية</label>
                <select
                  id="audit-action"
                  value={auditAction}
                  onChange={(event) => setAuditAction(event.target.value)}
                >
                  <option value="">الكل</option>
                  <option value="create">إنشاء</option>
                  <option value="update">تعديل</option>
                  <option value="delete">حذف</option>
                </select>
              </div>
              <div className="fld">
                <label htmlFor="audit-from">من تاريخ</label>
                <input
                  id="audit-from"
                  type="date"
                  value={historyFrom}
                  onChange={(event) => setHistoryFrom(event.target.value)}
                />
              </div>
              <div className="fld">
                <label htmlFor="audit-to">إلى تاريخ</label>
                <input
                  id="audit-to"
                  type="date"
                  value={historyTo}
                  onChange={(event) => setHistoryTo(event.target.value)}
                />
              </div>
            </div>

            <div className="table-wrap">
              <table className="w-full min-w-[52rem] text-sm">
                <thead>
                  <tr className="bg-slate-50 text-right text-xs text-slate-500 dark:bg-slate-800/40">
                    <th className="px-3 py-2">الوقت</th>
                    <th className="px-3 py-2">المستخدم</th>
                    <th className="px-3 py-2">العملية</th>
                    <th className="px-3 py-2">الفصل</th>
                    <th className="px-3 py-2">التاريخ</th>
                    <th className="px-3 py-2">الاجتماع</th>
                    <th className="px-3 py-2">التغييرات</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLoading ? (
                    <tr>
                      <td colSpan={7} className="px-3 py-8 text-center text-slate-400">
                        جارٍ تحميل سجل التعديلات...
                      </td>
                    </tr>
                  ) : auditRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-3 py-8 text-center text-slate-400">
                        لا توجد عمليات في هذه الفترة.
                      </td>
                    </tr>
                  ) : (
                    auditRows.map((row) => (
                      <tr
                        key={row.id}
                        className="border-t border-slate-100 dark:border-slate-800"
                      >
                        <td className="px-3 py-2 text-slate-500" dir="ltr">
                          {new Date(row.createdAt).toLocaleString("ar-EG")}
                        </td>
                        <td className="px-3 py-2 font-semibold">
                          {row.actorName || "مستخدم محذوف"}
                        </td>
                        <td className="px-3 py-2">
                          <Badge
                            tone={
                              row.actionType === "create"
                                ? "ok"
                                : row.actionType === "delete"
                                  ? "danger"
                                  : "warn"
                            }
                            dot
                          >
                            {ACTION_LABELS[row.actionType]}
                          </Badge>
                        </td>
                        <td className="px-3 py-2">{row.className || "-"}</td>
                        <td className="px-3 py-2" dir="ltr">
                          {row.date || "-"}
                        </td>
                        <td className="px-3 py-2 text-slate-500">
                          {row.meetingTitle || row.meetingKey || "-"}
                        </td>
                        <td className="px-3 py-2 text-slate-500">
                          {row.changedCount !== null
                            ? `${row.changedCount} خادم`
                            : row.summary
                              ? Object.entries(row.summary)
                                  .map(([key, value]) => `${STATUS_LABELS[key as Status] || key}: ${value}`)
                                  .join(" · ")
                              : "-"}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>
      <BottomNav />
    </div>
  );
}
