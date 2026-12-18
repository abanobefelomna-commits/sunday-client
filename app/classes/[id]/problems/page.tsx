"use client";

import { use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, CheckCircle2, Inbox, MessageSquare, RefreshCw, Send } from "lucide-react";
import { toast } from "sonner";
import AppHeader from "../../../components/AppHeader";
import BottomNav from "../../../components/BottomNav";
import { useI18n } from "../../../lib/app-i18n";
import {
  canManageClass,
  createClassProblem,
  getClass,
  getClassProblem,
  getClassProblems,
  getStoredUser,
  isPriestUser,
  isPrivilegedUser,
  updateClassProblem,
  type AuthUser,
  type ClassItem,
  type ClassProblemCategory,
  type ClassProblemItem,
  type ClassProblemPriority,
  type ClassProblemStatus,
} from "../../../lib/api";

const STR = {
  ar: {
    title: "صندوق مشكلات الفصل",
    subtitle: "بلاغات هذا الفصل ومتابعتها مع الكاهن المسؤول.",
    back: "العودة إلى الفصل",
    newIssue: "إبلاغ عن مشكلة",
    formHint: "تصل المشكلة إلى الكاهن المسؤول عن الفصل فقط، ويمكنك متابعة الردود هنا.",
    category: "نوع المشكلة",
    issueTitle: "عنوان مختصر",
    titlePlaceholder: "مثال: نقص كتب الدرس",
    description: "التفاصيل",
    descriptionPlaceholder: "اشرح المشكلة بما يساعد الكاهن على المتابعة…",
    priority: "الأولوية",
    submit: "إرسال إلى الكاهن",
    sending: "جارٍ الإرسال…",
    sent: "تم إرسال المشكلة إلى الكاهن المسؤول",
    inbox: "البلاغات الواردة",
    myIssues: "بلاغاتي",
    allIssues: "كل بلاغات الفصل",
    search: "ابحث في البلاغات",
    filter: "الحالة",
    empty: "لا توجد بلاغات مطابقة حتى الآن.",
    emptyPriest: "لا توجد بلاغات مسندة إليك في هذا الفصل.",
    loading: "جارٍ تحميل البلاغات…",
    failed: "تعذّر تحميل البلاغات",
    retry: "إعادة المحاولة",
    details: "التفاصيل والردود",
    reporter: "مقدّم البلاغ",
    assigned: "موجّه إلى",
    resolution: "ملاحظة الحل",
    resolutionPlaceholder: "اكتب ملاحظة الحل أو سبب الإغلاق…",
    reply: "رد الكاهن",
    replyPlaceholder: "اكتب ردًا مختصرًا للخادم…",
    saveUpdate: "حفظ التحديث",
    saving: "جارٍ الحفظ…",
    updated: "تم تحديث البلاغ",
    sendReply: "إرسال الرد",
    replySent: "تم إرسال الرد",
    noReplies: "لا توجد ردود بعد.",
    priestOnly: "أنت تستعرض هذا الصندوق. إرسال البلاغات متاح لخدام الفصل.",
    noPriest: "لا يوجد كاهن مسؤول عن هذا الفصل بعد. اطلب من مسؤول الخدمة تعيينه من صفحة الفصل.",
    forbidden: "هذا الصندوق متاح لخدام هذا الفصل فقط.",
    statuses: { new: "جديدة", in_progress: "قيد المتابعة", resolved: "تم حلها", closed: "مغلقة" },
    priorities: { low: "منخفضة", medium: "متوسطة", high: "عالية", urgent: "عاجلة" },
    categories: {
      class_issue: "مشكلة في الفصل",
      missing_resource: "نقص مورد أو أدوات",
      student_issue: "مشكلة تخص طالب",
      attendance_issue: "مشكلة حضور",
      technical_issue: "مشكلة تقنية",
      support_request: "طلب دعم",
      general_request: "طلب عام",
      other: "أخرى",
    },
    minutes: "دقيقة",
    showDetails: "عرض التفاصيل",
    hideDetails: "إخفاء التفاصيل",
    sentAt: "أُرسل في",
  },
  en: {
    title: "Class issue inbox",
    subtitle: "This class's issues and their follow-up with the responsible priest.",
    back: "Back to class",
    newIssue: "Report an issue",
    formHint: "The issue goes only to the priest responsible for this class, and replies appear here.",
    category: "Issue type",
    issueTitle: "Short title",
    titlePlaceholder: "e.g. Missing lesson books",
    description: "Details",
    descriptionPlaceholder: "Explain the issue so the priest can follow up…",
    priority: "Priority",
    submit: "Send to priest",
    sending: "Sending…",
    sent: "The issue was sent to the responsible priest",
    inbox: "Incoming issues",
    myIssues: "My issues",
    allIssues: "All class issues",
    search: "Search issues",
    filter: "Status",
    empty: "No matching issues yet.",
    emptyPriest: "No issues are assigned to you in this class.",
    loading: "Loading issues…",
    failed: "Could not load issues",
    retry: "Retry",
    details: "Details and replies",
    reporter: "Reported by",
    assigned: "Assigned to",
    resolution: "Resolution note",
    resolutionPlaceholder: "Write the resolution note or closure reason…",
    reply: "Priest reply",
    replyPlaceholder: "Write a short reply to the servant…",
    saveUpdate: "Save update",
    saving: "Saving…",
    updated: "Issue updated",
    sendReply: "Send reply",
    replySent: "Reply sent",
    noReplies: "No replies yet.",
    priestOnly: "You are viewing this inbox. Sending issues is limited to this class's servants.",
    noPriest: "No priest is responsible for this class yet. Ask a church admin to assign one from the class page.",
    forbidden: "This inbox is available only to this class's servants.",
    statuses: { new: "New", in_progress: "In progress", resolved: "Resolved", closed: "Closed" },
    priorities: { low: "Low", medium: "Medium", high: "High", urgent: "Urgent" },
    categories: {
      class_issue: "Class issue",
      missing_resource: "Missing resource",
      student_issue: "Student-related issue",
      attendance_issue: "Attendance issue",
      technical_issue: "Technical problem",
      support_request: "Support request",
      general_request: "General request",
      other: "Other",
    },
    minutes: "min",
    showDetails: "Show details",
    hideDetails: "Hide details",
    sentAt: "Sent",
  },
} as const;

const STATUS_ORDER: ClassProblemStatus[] = ["new", "in_progress", "resolved", "closed"];
const CATEGORY_ORDER: ClassProblemCategory[] = [
  "class_issue", "missing_resource", "student_issue", "attendance_issue",
  "technical_issue", "support_request", "general_request", "other",
];
const PRIORITY_ORDER: ClassProblemPriority[] = ["low", "medium", "high", "urgent"];

const STATUS_STYLE: Record<ClassProblemStatus, string> = {
  new: "bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200",
  in_progress: "bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200",
  resolved: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200",
  closed: "bg-slate-200 text-slate-700 dark:bg-slate-700/60 dark:text-slate-200",
};
const PRIORITY_STYLE: Record<ClassProblemPriority, string> = {
  low: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
  medium: "bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200",
  high: "bg-orange-100 text-orange-800 dark:bg-orange-900/50 dark:text-orange-200",
  urgent: "bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-200",
};

export default function ClassProblemInboxPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { locale } = useI18n();
  const s = locale === "ar" ? STR.ar : STR.en;
  const [user, setUser] = useState<AuthUser | null>(null);
  const [classData, setClassData] = useState<ClassItem | null>(null);
  const [reports, setReports] = useState<ClassProblemItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ClassProblemItem | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<ClassProblemStatus | "all">("all");

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<ClassProblemCategory>("class_issue");
  const [priority, setPriority] = useState<ClassProblemPriority>("medium");
  const [sending, setSending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusDraft, setStatusDraft] = useState<ClassProblemStatus>("new");
  const [noteDraft, setNoteDraft] = useState("");
  const [replyDraft, setReplyDraft] = useState("");

  const listRef = useRef<HTMLDivElement>(null);

  const isPriest = isPriestUser(user);
  const isAdmin = isPrivilegedUser(user) && !isPriest;
  const canSend = !!classData && canManageClass(user, id) && !isPriest;
  const canUpdate = (report: ClassProblemItem) =>
    isAdmin || (isPriest && report.assignedToMe === true);

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const [cls, list] = await Promise.all([
        getClass(id),
        getClassProblems({ classId: id, limit: 200 }),
      ]);
      setClassData(cls);
      const rows = list.data || [];
      setReports(rows);
      const requested = new URLSearchParams(window.location.search).get("problem");
      if (requested) setSelectedId(requested);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void Promise.resolve().then(() => setUser(getStoredUser()));
    void Promise.resolve().then(() => load());
  }, [load]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      setDetail(null);
      if (!selectedId) {
        setDetailLoading(false);
        return;
      }
      setDetailLoading(true);
      return getClassProblem(selectedId)
        .then((result) => {
          if (!active) return;
          setDetail(result.report);
          setStatusDraft(result.report.status);
          setNoteDraft(result.report.resolutionNote ?? "");
        })
        .catch(() => toast.error(s.failed))
        .finally(() => {
          if (active) setDetailLoading(false);
        });
    });
    return () => {
      active = false;
    };
  }, [selectedId, s.failed]);

  useEffect(() => {
    if (!selectedId) return;
    document.getElementById(`problem-${selectedId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [selectedId]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return reports.filter((report) => {
      if (statusFilter !== "all" && report.status !== statusFilter) return false;
      if (!term) return true;
      return (
        report.title.toLowerCase().includes(term) ||
        report.description.toLowerCase().includes(term) ||
        (report.reporter?.name ?? "").toLowerCase().includes(term)
      );
    });
  }, [reports, search, statusFilter]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!title.trim() || !description.trim()) {
      toast.error(s.issueTitle);
      return;
    }
    setSending(true);
    try {
      const result = await createClassProblem({
        classId: id,
        category,
        title: title.trim(),
        description: description.trim(),
        priority,
      });
      setTitle("");
      setDescription("");
      setPriority("medium");
      toast.success(s.sent);
      await load();
      setSelectedId(result.report.id);
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : s.failed);
    } finally {
      setSending(false);
    }
  };

  const saveUpdate = async () => {
    if (!detail) return;
    setSaving(true);
    try {
      const result = await updateClassProblem(detail.id, {
        status: statusDraft,
        resolutionNote: noteDraft,
        reply: replyDraft.trim() || undefined,
      });
      setDetail(result.report);
      setReplyDraft("");
      toast.success(s.updated);
      await load();
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : s.failed);
    } finally {
      setSaving(false);
    }
  };

  const sendReply = async () => {
    if (!detail || !replyDraft.trim()) return;
    setSaving(true);
    try {
      const result = await updateClassProblem(detail.id, { reply: replyDraft.trim() });
      setDetail(result.report);
      setReplyDraft("");
      toast.success(s.replySent);
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : s.failed);
    } finally {
      setSaving(false);
    }
  };

  const dateLabel = (value: string) =>
    new Date(value).toLocaleDateString(locale === "ar" ? "ar-EG" : "en-GB", {
      day: "numeric", month: "short", year: "numeric",
    });

  const listTitle = isPriest ? s.inbox : isAdmin ? s.allIssues : s.myIssues;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 pb-32">
      <AppHeader />
      <main className="pg max-w-4xl">
        <Link href={`/classes/${id}`} className="hint inline-flex items-center gap-1 mb-2">
          <ArrowRight size={14} className="rotate-180" aria-hidden="true" />
          {s.back}
        </Link>
        <div className="mb-4 xm-hero-banner">
          <h1 className="flex items-center gap-2 text-2xl font-extrabold text-slate-900 dark:text-slate-100">
            <Inbox className="h-6 w-6 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
            {s.title}
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {classData ? `${classData.name} · ` : ""}{s.subtitle}
          </p>
        </div>

        {!loading && canSend && (
          <section className="card mb-5" aria-label={s.newIssue}>
            <h2 className="mb-1 text-lg font-bold text-slate-900 dark:text-slate-100">{s.newIssue}</h2>
            <p className="hint mb-4">{s.formHint}</p>
            <form onSubmit={submit} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="fld">
                  <label htmlFor="issue-category">{s.category}</label>
                  <select id="issue-category" value={category} onChange={(event) => setCategory(event.target.value as ClassProblemCategory)}>
                    {CATEGORY_ORDER.map((key) => <option key={key} value={key}>{s.categories[key]}</option>)}
                  </select>
                </div>
                <div className="fld">
                  <label htmlFor="issue-priority">{s.priority}</label>
                  <select id="issue-priority" value={priority} onChange={(event) => setPriority(event.target.value as ClassProblemPriority)}>
                    {PRIORITY_ORDER.map((key) => <option key={key} value={key}>{s.priorities[key]}</option>)}
                  </select>
                </div>
              </div>
              <div className="fld">
                <label htmlFor="issue-title">{s.issueTitle}</label>
                <input id="issue-title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={180} placeholder={s.titlePlaceholder} required />
              </div>
              <div className="fld">
                <label htmlFor="issue-description">{s.description}</label>
                <textarea id="issue-description" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={4000} rows={4} placeholder={s.descriptionPlaceholder} required />
              </div>
              <button type="submit" className="btn big inline-flex items-center gap-2" disabled={sending}>
                <Send size={17} aria-hidden="true" />
                {sending ? s.sending : s.submit}
              </button>
            </form>
          </section>
        )}

        {!loading && !canSend && isPriest && (
          <div className="notice mb-5"><MessageSquare size={18} aria-hidden="true" /><span>{s.priestOnly}</span></div>
        )}

        <section ref={listRef} aria-label={listTitle}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">{listTitle}</h2>
            <button type="button" className="btn ghost sm inline-flex items-center gap-1" onClick={() => void load()} disabled={loading}>
              <RefreshCw size={14} aria-hidden="true" />
              {s.retry}
            </button>
          </div>
          <div className="mb-3 flex flex-col gap-2 sm:flex-row">
            <input aria-label={s.search} value={search} onChange={(event) => setSearch(event.target.value)} placeholder={s.search} className="h-10 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-sm dark:border-slate-800 dark:bg-slate-900" />
            <select aria-label={s.filter} value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as ClassProblemStatus | "all")} className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm dark:border-slate-800 dark:bg-slate-900">
              <option value="all">{s.filter}: {locale === "ar" ? "الكل" : "All"}</option>
              {STATUS_ORDER.map((status) => <option key={status} value={status}>{s.statuses[status]}</option>)}
            </select>
          </div>

          {loading && <p className="py-8 text-center text-sm text-slate-500">{s.loading}</p>}
          {!loading && failed && (
            <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
              {s.failed}
              <button type="button" className="btn ghost sm ms-2" onClick={() => void load()}>{s.retry}</button>
            </div>
          )}
          {!loading && !failed && filtered.length === 0 && (
            <div className="rounded-2xl border border-dashed border-slate-300 p-10 text-center text-slate-500 dark:border-slate-700 dark:text-slate-400">
              <Inbox className="mx-auto mb-2 h-8 w-8 opacity-50" aria-hidden="true" />
              <p className="text-sm font-semibold">{isPriest ? s.emptyPriest : s.empty}</p>
            </div>
          )}

          <div className="space-y-3">
            {!loading && !failed && filtered.map((report) => {
              const open = selectedId === report.id;
              const current = open && detail ? detail : report;
              return (
                <article key={report.id} id={`problem-${report.id}`} className="card">
                  <button type="button" className="w-full text-start" onClick={() => setSelectedId(open ? null : report.id)} aria-expanded={open}>
                    <span className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${STATUS_STYLE[report.status]}`}>{s.statuses[report.status]}</span>
                      <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${PRIORITY_STYLE[report.priority]}`}>{s.priorities[report.priority]}</span>
                      <span className="text-xs font-semibold text-slate-400">{s.categories[report.category]}</span>
                      <span className="grow text-sm font-bold text-slate-800 dark:text-slate-100">{report.title}</span>
                      {report.status === "new" && <AlertTriangle className="h-4 w-4 text-amber-500" aria-hidden="true" />}
                      {report.status === "resolved" && <CheckCircle2 className="h-4 w-4 text-emerald-500" aria-hidden="true" />}
                    </span>
                    <span className="mt-2 block text-xs text-slate-400">
                      {s.reporter}: {report.reporter?.name ?? "—"} · {dateLabel(report.createdAt)}
                    </span>
                  </button>

                  {open && (
                    <div className="mt-4 space-y-4 border-t border-slate-100 pt-4 dark:border-slate-800">
                      {detailLoading && <p className="text-sm text-slate-400">{s.loading}</p>}
                      {!detailLoading && current && (
                        <>
                          <p className="whitespace-pre-wrap text-sm text-slate-700 dark:text-slate-200">{current.description}</p>
                          <div className="rounded-2xl bg-slate-50 p-3 dark:bg-slate-800/60">
                            <p className="text-xs font-bold text-slate-500">{s.details}</p>
                            <div className="mt-3 space-y-3">
                              {(current.replies ?? []).length === 0 && <p className="text-xs text-slate-400">{s.noReplies}</p>}
                              {(current.replies ?? []).map((reply) => (
                                <div key={reply.id} className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
                                  <p className="text-xs font-bold text-slate-500">{reply.authorName}</p>
                                  <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700 dark:text-slate-200">{reply.body}</p>
                                  <p className="mt-1 text-[11px] text-slate-400">{dateLabel(reply.createdAt)}</p>
                                </div>
                              ))}
                            </div>
                          </div>
                          {canUpdate(report) ? (
                            <div className="space-y-3">
                              <div className="fld">
                                <label htmlFor={`status-${report.id}`}>{s.filter}</label>
                                <select id={`status-${report.id}`} value={statusDraft} onChange={(event) => setStatusDraft(event.target.value as ClassProblemStatus)}>
                                  {STATUS_ORDER.map((status) => <option key={status} value={status}>{s.statuses[status]}</option>)}
                                </select>
                              </div>
                              <div className="fld">
                                <label htmlFor={`note-${report.id}`}>{s.resolution}</label>
                                <textarea id={`note-${report.id}`} value={noteDraft} onChange={(event) => setNoteDraft(event.target.value)} rows={2} maxLength={2000} placeholder={s.resolutionPlaceholder} />
                              </div>
                              <div className="flex flex-wrap gap-2">
                                <button type="button" className="btn sm" onClick={() => void saveUpdate()} disabled={saving}>{saving ? s.saving : s.saveUpdate}</button>
                              </div>
                              <div className="fld">
                                <label htmlFor={`reply-${report.id}`}>{s.reply}</label>
                                <textarea id={`reply-${report.id}`} value={replyDraft} onChange={(event) => setReplyDraft(event.target.value)} rows={2} maxLength={2000} placeholder={s.replyPlaceholder} />
                              </div>
                              <button type="button" className="btn ghost sm inline-flex items-center gap-1" onClick={() => void sendReply()} disabled={saving || !replyDraft.trim()}>
                                <Send size={14} aria-hidden="true" />{s.sendReply}
                              </button>
                            </div>
                          ) : current.resolutionNote ? (
                            <p className="rounded-xl border border-emerald-100 bg-emerald-50 p-3 text-sm whitespace-pre-wrap dark:border-emerald-900 dark:bg-emerald-950/40">{current.resolutionNote}</p>
                          ) : null}
                        </>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      </main>
      <BottomNav />
    </div>
  );
}