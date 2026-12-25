"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/app/lib/app-i18n";
import {
  Shield,
  KeyRound,
  Church,
  LogOut,
  Plus,
  RefreshCw,
  Copy,
  Check,
  Ban,
  Sparkles,
  Users,
  Search,
  Bell,
} from "lucide-react";
import { toast } from "sonner";
import { ArchivedChurchList, DeleteChurchDialog } from "./church-archive-panel";

interface CreationCode {
  id: string;
  codePrefix: string;
  note: string | null;
  maxUses: number;
  usedCount: number;
  status: "active" | "used" | "revoked" | "expired" | "depleted";
  expiresAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  churchNames: string[];
  hasRecoverableCode: boolean;
}

interface ChurchItem {
  id: string;
  name: string;
  slug: string;
  city: string | null;
  status: string;
  isLifetimeFree: boolean;
  creationCodeId: string | null;
  creatorName: string | null;
  creatorEmail: string | null;
  creationCodePrefix: string | null;
  createdAt: string;
}

interface ChurchJoinCode {
  codeId: string | null;
  churchId: string;
  churchName: string;
  churchSlug: string;
  churchStatus: string;
  purpose: "admin" | "priest";
  serviceKey: string | null;
  classId: string | null;
  className: string | null;
  codePrefix: string | null;
  status: "active" | "used" | "expired" | "revoked" | "missing";
  expiresAt: string | null;
  createdAt: string | null;
  lastUsedAt: string | null;
  isExpired: boolean;
  maxUses: number | null;
  usedCount: number;
}

interface RoleRequestItem {
  id: string;
  churchId: string;
  churchName: string;
  churchSlug: string;
  tenantUserId: string;
  applicantName: string;
  applicantEmail: string | null;
  requestedRole: "admin" | "priest";
  serviceKey: string | null;
  status: "pending" | "approved" | "rejected";
  decidedAt: string | null;
  createdAt: string;
}

interface SuperAdminNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

interface ChurchCodeReadiness {
  usageFieldsPresent: boolean;
  redemptionAuditPresent: boolean;
  expiryIndexPresent: boolean;
  reusableMembershipCodes: boolean;
  migration008Applied: boolean;
  migration009Applied: boolean;
  serviceKeyPresent: boolean;
  migration016Applied: boolean;
}

interface DashboardStats {
  activeCodes: number;
  totalChurches: number;
  exhaustedCodes: number | null;
  expiredCodes: number;
  revokedCodes: number | null;
  activeByType: {
    churchCreation: number;
    administrator: number;
    priest: number;
  };
  schema: ChurchCodeReadiness;
}

function churchCodePurposeLabel(purpose: ChurchJoinCode["purpose"], locale: string): string {
  if (locale === "en") {
    return purpose === "admin" ? "Administrator invitation" : "Priest invitation";
  }
  return purpose === "admin" ? "رمز تسجيل للمسؤول" : "رمز تسجيل للأب الكاهن";
}

function serviceKeyLabel(serviceKey: string | null | undefined, locale: string): string {
  if (!serviceKey || serviceKey === "sunday_school") {
    return locale === "en" ? "Sunday school" : "خدمة مدارس الأحد";
  }
  if (serviceKey === "preparatory") {
    return locale === "en" ? "Preparatory service" : "خدمة الإعدادي";
  }
  return locale === "en" ? "Secondary service" : "خدمة الثانوي";
}

function formatDate(value: string | null, locale: string): string {
  if (!value) return locale === "en" ? "No expiry" : "بدون انتهاء";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleString(locale === "en" ? "en-US" : "ar-EG");
}

function remainingTime(value: string | null, locale: string): string {
  if (!value) return locale === "en" ? "No expiry" : "بدون انتهاء";
  const milliseconds = new Date(value).getTime() - Date.now();
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) {
    return locale === "en" ? "Expired" : "منتهي الصلاحية";
  }
  const hours = Math.ceil(milliseconds / 3_600_000);
  if (hours < 24) return locale === "en" ? `${hours}h remaining` : `متبقي ${hours} ساعة`;
  const days = Math.ceil(hours / 24);
  return locale === "en" ? `${days}d remaining` : `متبقي ${days} يوم`;
}

function managedCodeStatusLabel(status: ChurchJoinCode["status"], locale: string): string {
  if (locale === "en") {
    return {
      active: "Active",
      used: "Exhausted",
      expired: "Expired",
      revoked: "Revoked",
      missing: "Not issued",
    }[status];
  }
  return {
    active: "نشط",
    used: "مستنفد",
    expired: "منتهي الصلاحية",
    revoked: "ملغي",
    missing: "لم يصدر",
  }[status];
}

function managedCodeStatusClass(status: ChurchJoinCode["status"]): string {
  if (status === "active") return "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300";
  if (status === "expired") return "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300";
  if (status === "revoked") return "border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/50 dark:text-red-300";
  return "border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300";
}

function roleRequestRoleLabel(role: RoleRequestItem["requestedRole"], locale: string): string {
  if (locale === "en") return role === "priest" ? "Priest" : "Administrator";
  return role === "priest" ? "أب كاهن" : "مسؤول";
}

function roleRequestStatusLabel(status: RoleRequestItem["status"], locale: string): string {
  if (locale === "en") {
    return status === "approved" ? "Approved" : status === "rejected" ? "Rejected" : "Pending review";
  }
  return status === "approved" ? "تمت الموافقة" : status === "rejected" ? "مرفوض" : "قيد المراجعة";
}

function roleRequestStatusClass(status: RoleRequestItem["status"]): string {
  if (status === "approved") return "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300";
  if (status === "rejected") return "border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/50 dark:text-red-300";
  return "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300";
}

export default function SuperAdminDashboardPage() {
  const router = useRouter();
  const { locale, direction, number } = useI18n();
  const [loading, setLoading] = useState(true);
  const [codes, setCodes] = useState<CreationCode[]>([]);
  const [churches, setChurches] = useState<ChurchItem[]>([]);
  const [churchJoinCodes, setChurchJoinCodes] = useState<ChurchJoinCode[]>([]);
  const [codeReadiness, setCodeReadiness] = useState<ChurchCodeReadiness | null>(null);
  const [dashboardStats, setDashboardStats] = useState<DashboardStats | null>(null);
  const [revealedChurchCodes, setRevealedChurchCodes] = useState<Record<string, string>>({});
  const [revealingChurchCodeId, setRevealingChurchCodeId] = useState<string | null>(null);
  const [revealedCreationCodes, setRevealedCreationCodes] = useState<Record<string, string>>({});
  const [revealingCreationCodeId, setRevealingCreationCodeId] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<SuperAdminNotification[]>([]);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [markingNotifications, setMarkingNotifications] = useState(false);
  const [roleRequests, setRoleRequests] = useState<RoleRequestItem[]>([]);
  const [pendingRoleRequests, setPendingRoleRequests] = useState(0);
  const [roleRequestsUnavailable, setRoleRequestsUnavailable] = useState(false);
  const [decidingRoleRequestId, setDecidingRoleRequestId] = useState<string | null>(null);
  const [roleRequestFilter, setRoleRequestFilter] = useState<
    "all" | "pending" | "approved" | "rejected"
  >("all");
  const [activeTab, setActiveTab] = useState<
    "codes" | "churches" | "join-codes" | "role-requests"
  >("codes");
  const [adminServiceSelections, setAdminServiceSelections] = useState<
    Record<string, "sunday_school" | "preparatory" | "secondary">
  >({});
  const [deletingChurchId, setDeletingChurchId] = useState<string | null>(null);
  const [archiveRefreshKey, setArchiveRefreshKey] = useState(0);
  // Applied to the next "Issue code" action.
  const [issueExpiryHours, setIssueExpiryHours] = useState(24);
  const [issueCount, setIssueCount] = useState(1);
  const [issuingCode, setIssuingCode] = useState(false);

  // Create Code Modal / State
  const [showGenerateModal, setShowGenerateModal] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [newCodeNote, setNewCodeNote] = useState("");
  const [newCodeMaxUses, setNewCodeMaxUses] = useState(1);
  const [newCodeExpireDays, setNewCodeExpireDays] = useState(30);

  // Freshly generated code to display once
  const [revealedCode, setRevealedCode] = useState<{
    code: string;
    prefix: string;
    note: string | null;
  } | null>(null);
  const [revealedJoinCode, setRevealedJoinCode] = useState<{
    churchName: string;
    purpose: ChurchJoinCode["purpose"];
    /** Several codes of a bulk issue are joined with new lines. */
    code: string;
    replacedPrevious: boolean;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  // Search & Filter
  const [codeSearch, setCodeSearch] = useState("");
  const [churchSearch, setChurchSearch] = useState("");

  async function loadData() {
    try {
      const [authRes, codesRes, churchesRes, joinCodesRes, statsRes, notificationsRes, roleRequestsRes] = await Promise.all([
        fetch("/api/super-admin/me"),
        fetch("/api/super-admin/codes", { cache: "no-store" }),
        fetch("/api/super-admin/churches"),
        fetch("/api/super-admin/church-join-codes", { cache: "no-store" }),
        fetch("/api/super-admin/dashboard-stats", { cache: "no-store" }),
        fetch("/api/super-admin/notifications", { cache: "no-store" }),
        fetch("/api/super-admin/role-requests?status=all&limit=100", { cache: "no-store" }),
      ]);

      if (!authRes.ok) {
        router.replace("/super-admin/access");
        return;
      }

      if (codesRes.ok) {
        const codesData = await codesRes.json();
        const nextCodes = (codesData.data || []) as CreationCode[];
        setCodes(nextCodes);
        const activeCreationIds = new Set(nextCodes.filter((code) => code.status === "active").map((code) => code.id));
        setRevealedCreationCodes((current) => Object.fromEntries(
          Object.entries(current).filter(([id]) => activeCreationIds.has(id)),
        ));
      }

      if (churchesRes.ok) {
        const churchesData = await churchesRes.json();
        setChurches(churchesData.data || []);
      }

      if (joinCodesRes.ok) {
        const joinCodesData = await joinCodesRes.json();
        const nextJoinCodes = (joinCodesData.data || []) as ChurchJoinCode[];
        setChurchJoinCodes(nextJoinCodes);
        const activeChurchCodeIds = new Set(
          nextJoinCodes.filter((code) => code.status === "active" && code.codeId).map((code) => code.codeId!),
        );
        setRevealedChurchCodes((current) => Object.fromEntries(
          Object.entries(current).filter(([id]) => activeChurchCodeIds.has(id)),
        ));
        setCodeReadiness(joinCodesData.readiness ?? null);
      } else {
        throw new Error("تعذر تحميل رموز الكنائس");
      }
      if (statsRes.ok) {
        const statsData = await statsRes.json() as { data?: DashboardStats };
        setDashboardStats(statsData.data ?? null);
      } else {
        setDashboardStats(null);
      }
      if (notificationsRes.ok) {
        const notificationsData = await notificationsRes.json() as {
          data?: SuperAdminNotification[];
          unread?: number;
        };
        setNotifications(notificationsData.data ?? []);
        setUnreadNotifications(notificationsData.unread ?? 0);
      } else {
        setNotifications([]);
        setUnreadNotifications(0);
      }
      if (roleRequestsRes.ok) {
        const roleRequestsData = await roleRequestsRes.json() as {
          data?: RoleRequestItem[];
          pending?: number;
        };
        const nextRequests = roleRequestsData.data ?? [];
        setRoleRequests(nextRequests);
        setPendingRoleRequests(
          typeof roleRequestsData.pending === "number"
            ? roleRequestsData.pending
            : nextRequests.filter((request) => request.status === "pending").length,
        );
        setRoleRequestsUnavailable(false);
      } else {
        setRoleRequests([]);
        setPendingRoleRequests(0);
        setRoleRequestsUnavailable(roleRequestsRes.status === 503);
      }
    } catch (err) {
      console.error("Dashboard data load error:", err);
      toast.error("حدث خطأ أثناء تحميل البيانات");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    // The loader awaits every fetch before touching state, so this is not a
    // synchronous setState inside an effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const applyHash = () => {
      const hash = window.location.hash.replace(/^#/, "");
      if (
        hash === "codes" ||
        hash === "churches" ||
        hash === "join-codes" ||
        hash === "role-requests"
      ) {
        setActiveTab(hash);
      }
    };
    applyHash();
    window.addEventListener("hashchange", applyHash);
    return () => window.removeEventListener("hashchange", applyHash);
  }, []);

  async function handleMarkNotificationsRead(id?: string) {
    setMarkingNotifications(true);
    try {
      const res = await fetch("/api/super-admin/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(id ? { id } : {}),
      });
      if (!res.ok) throw new Error("تعذر تحديث التنبيهات");
      setNotifications((current) =>
        id
          ? current.map((item) => (item.id === id ? { ...item, readAt: item.readAt || new Date().toISOString() } : item))
          : current.map((item) => ({ ...item, readAt: item.readAt || new Date().toISOString() })),
      );
      setUnreadNotifications(id ? Math.max(0, unreadNotifications - 1) : 0);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر تحديث التنبيهات");
    } finally {
      setMarkingNotifications(false);
    }
  }

  function openNotification(item: SuperAdminNotification) {
    const link = item.link || "";
    if (link.includes("#role-requests")) setActiveTab("role-requests");
    else if (link.includes("#church-codes")) setActiveTab("join-codes");
    if (!item.readAt) void handleMarkNotificationsRead(item.id);
  }

  async function handleRoleRequestDecision(
    request: RoleRequestItem,
    decision: "approve" | "reject",
  ) {
    if (decidingRoleRequestId) return;
    const roleLabel = roleRequestRoleLabel(request.requestedRole, locale);
    const confirmation = decision === "approve"
      ? (locale === "en"
        ? `Approve ${request.applicantName} as ${roleLabel} in ${request.churchName}? Their permissions are granted immediately.`
        : `هل توافق على ترقية "${request.applicantName}" إلى ${roleLabel} في كنيسة "${request.churchName}"؟ سيتم منح الصلاحيات فورًا.`)
      : (locale === "en"
        ? `Reject the ${roleLabel} request from ${request.applicantName}? The applicant will be notified.`
        : `هل ترفض طلب ${roleLabel} المقدم من "${request.applicantName}"؟ سيتم إبلاغ مقدم الطلب.`);
    if (!window.confirm(confirmation)) return;

    setDecidingRoleRequestId(request.id);
    try {
      const res = await fetch("/api/super-admin/role-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: request.id, decision }),
      });
      const data = await res.json().catch(() => ({})) as {
        success?: boolean;
        code?: string;
        message?: string;
      };
      if (!res.ok || !data.success) {
        const codeMessages: Record<string, string> = {
          ALREADY_DECIDED: locale === "en"
            ? "This request was already decided by another session."
            : "تم البت في هذا الطلب بالفعل من جلسة أخرى.",
          APPLY_FAILED: locale === "en"
            ? "Could not apply the decision to the church database. The request is still pending; try again."
            : "تعذر تطبيق القرار على قاعدة بيانات الكنيسة. الطلب ما زال قيد المراجعة، حاول مرة أخرى.",
          APPLICANT_NOT_FOUND: locale === "en"
            ? "The applicant account no longer exists, so the request was closed."
            : "حساب مقدم الطلب لم يعد موجودًا، فتم إغلاق الطلب.",
          INVALID_REQUEST: locale === "en" ? "Invalid request." : "الطلب غير صالح.",
          ROLE_REQUESTS_UNAVAILABLE: locale === "en"
            ? "Role requests are unavailable until platform migration 021 is applied."
            : "طلبات الأدوار غير متاحة حتى يتم تطبيق ترحيل المنصة 021.",
          UNAVAILABLE: locale === "en"
            ? "Role requests are temporarily unavailable. Try again shortly."
            : "طلبات الأدوار غير متاحة مؤقتًا. حاول مرة أخرى بعد قليل.",
        };
        throw new Error(
          data.message ||
            codeMessages[data.code || ""] ||
            (locale === "en" ? "Could not save the decision." : "تعذر حفظ القرار."),
        );
      }
      toast.success(
        decision === "approve"
          ? (locale === "en"
            ? `${request.applicantName} is now ${roleLabel}.`
            : `تمت ترقية ${request.applicantName} إلى ${roleLabel}.`)
          : (locale === "en"
            ? `The ${roleLabel} request from ${request.applicantName} was rejected.`
            : `تم رفض طلب ${roleLabel} المقدم من ${request.applicantName}.`),
      );
      await loadData();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : (locale === "en" ? "Could not save the decision." : "تعذر حفظ القرار."));
    } finally {
      setDecidingRoleRequestId(null);
    }
  }

  async function handleLogout() {    try {
      await fetch("/api/super-admin/logout", { method: "POST" });
      toast.success("تم تسجيل الخروج بنجاح");
      router.replace("/super-admin/access");
    } catch {
      router.replace("/super-admin/access");
    }
  }

  async function handleGenerateCode(e: React.FormEvent) {
    e.preventDefault();
    setGenerating(true);
    try {
      const res = await fetch("/api/super-admin/codes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          note: newCodeNote.trim() || undefined,
          maxUses: Number(newCodeMaxUses) || 1,
          expiresInDays: Number(newCodeExpireDays) || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || "فشل توليد الرمز");
      }

      setRevealedCode({
        code: data.code,
        prefix: data.codePrefix,
        note: data.note,
      });

      toast.success("تم توليد الرمز بنجاح! احفظه الآن.");
      setShowGenerateModal(false);
      setNewCodeNote("");
      setNewCodeMaxUses(1);
      loadData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "فشل توليد الرمز";
      toast.error(msg);
    } finally {
      setGenerating(false);
    }
  }

  async function handleRevokeCode(id: string) {
    if (!window.confirm("هل أنت متأكد من رغبتك في إلغاء هذا الرمز فوراً؟")) {
      return;
    }

    try {
      const res = await fetch(`/api/super-admin/codes/${id}`, {
        method: "DELETE",
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "فشل إلغاء الرمز");

      toast.success("تم إلغاء الرمز بنجاح.");
      setRevealedCreationCodes((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
      loadData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "تعذر إلغاء الرمز";
      toast.error(msg);
    }
  }

  async function handleRotateCode(id: string) {
    if (
      !window.confirm(
        "سيتم إلغاء هذا الرمز وإصدار رمز بديل جديد له نفس الخصائص. هل تريد المتابعة؟"
      )
    ) {
      return;
    }

    try {
      const res = await fetch(`/api/super-admin/codes/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "rotate" }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "فشل تدوير الرمز");

      setRevealedCode({
        code: data.code,
        prefix: data.codePrefix,
        note: data.note,
      });
      setRevealedCreationCodes((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });

      toast.success("تم تدوير الرمز بنجاح!");
      loadData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "تعذر تدوير الرمز";
      toast.error(msg);
    }
  }

  async function getFullCreationCode(codeId: string): Promise<string> {
    const res = await fetch(`/api/super-admin/codes/${codeId}`, { cache: "no-store" });
    const data = await res.json() as { data?: { code?: unknown }; message?: string };
    if (!res.ok || typeof data.data?.code !== "string") {
      throw new Error(data.message || (locale === "en"
        ? "This code is hash-only or no longer valid. Rotate it to issue a recoverable replacement."
        : "هذا الرمز محفوظ كبصمة فقط أو لم يعد صالحاً. دوّره لإصدار بديل يمكن استعادته."));
    }
    return data.data.code;
  }

  async function handleRevealCreationCode(code: CreationCode) {
    if (code.status !== "active") return;
    if (revealedCreationCodes[code.id]) {
      setRevealedCreationCodes((current) => {
        const next = { ...current };
        delete next[code.id];
        return next;
      });
      return;
    }

    setRevealingCreationCodeId(code.id);
    try {
      const fullCode = await getFullCreationCode(code.id);
      setRevealedCreationCodes((current) => ({ ...current, [code.id]: fullCode }));
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر عرض الرمز");
    } finally {
      setRevealingCreationCodeId(null);
    }
  }

  async function handleCopyCreationCode(code: CreationCode) {
    if (code.status !== "active") return;
    try {
      const fullCode = revealedCreationCodes[code.id] || await getFullCreationCode(code.id);
      setRevealedCreationCodes((current) => ({ ...current, [code.id]: fullCode }));
      await copyToClipboard(fullCode);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر نسخ الرمز");
    }
  }

  function adminServiceSelection(
    church: ChurchJoinCode,
  ): "sunday_school" | "preparatory" | "secondary" {
    return (
      adminServiceSelections[church.churchId] ??
      (church.serviceKey === "preparatory"
        ? "preparatory"
        : church.serviceKey === "secondary"
          ? "secondary"
          : "sunday_school")
    );
  }

  async function handleIssueJoinCode(church: ChurchJoinCode) {
    if (issuingCode) return;
    setIssuingCode(true);
    const purposeLabel = churchCodePurposeLabel(church.purpose, locale);
    try {
      const res = await fetch(`/api/super-admin/church-join-codes/${church.churchId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "issue",
          purpose: church.purpose,
          expiresInHours: issueExpiryHours,
          count: issueCount,
          ...(church.purpose === "admin"
            ? { serviceKey: adminServiceSelection(church) }
            : {}),
        }),
      });
      const data = await res.json() as { code?: unknown; codes?: string[]; message?: string };
      if (!res.ok || typeof data.code !== "string") {
        throw new Error(data.message || "تعذر إصدار الرمز");
      }

      const issued = data.codes?.length ? data.codes.join("\n") : data.code;
      setRevealedJoinCode({ churchName: church.churchName, purpose: church.purpose, code: issued, replacedPrevious: false });
      toast.success(
        locale === "en"
          ? `${purposeLabel} issued for ${church.churchName}. Copy it now.`
          : `تم إصدار ${purposeLabel} لكنيسة ${church.churchName}. انسخه الآن.`,
      );
      await loadData();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر إصدار الرمز");
    } finally {
      setIssuingCode(false);
    }
  }

  async function getFullChurchCode(codeId: string): Promise<string> {
    const res = await fetch(`/api/super-admin/church-join-codes/code/${codeId}`, {
      cache: "no-store",
    });
    const data = await res.json() as { data?: { code?: unknown }; message?: string };
    if (!res.ok || typeof data.data?.code !== "string") {
      throw new Error(data.message || (locale === "en" ? "This code is no longer active." : "هذا الرمز لم يعد فعالاً."));
    }
    return data.data.code;
  }

  async function handleRevealChurchCode(church: ChurchJoinCode) {
    if (!church.codeId) return;
    if (revealedChurchCodes[church.codeId]) {
      setRevealedChurchCodes((current) => {
        const next = { ...current };
        delete next[church.codeId!];
        return next;
      });
      return;
    }

    setRevealingChurchCodeId(church.codeId);
    try {
      const code = await getFullChurchCode(church.codeId);
      setRevealedChurchCodes((current) => ({ ...current, [church.codeId!]: code }));
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر عرض الرمز");
    } finally {
      setRevealingChurchCodeId(null);
    }
  }

  async function handleCopyChurchCode(church: ChurchJoinCode) {
    if (!church.codeId) return;
    try {
      const code = revealedChurchCodes[church.codeId] || await getFullChurchCode(church.codeId);
      setRevealedChurchCodes((current) => ({ ...current, [church.codeId!]: code }));
      await copyToClipboard(code);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر نسخ الرمز");
    }
  }

  async function handleRotateJoinCode(church: ChurchJoinCode) {
    if (!church.codeId) return;
    const purposeLabel = churchCodePurposeLabel(church.purpose, locale);
    const confirmation = locale === "en"
      ? `Rotate the ${purposeLabel} for ${church.churchName}? The current code will stop working. Its expiry and use limit will be preserved.`
      : `هل تريد تدوير ${purposeLabel} لكنيسة "${church.churchName}"؟ سيتوقف الرمز الحالي عن العمل مع الحفاظ على الصلاحية وحد الاستخدام.`;
    if (!window.confirm(confirmation)) {
      return;
    }

    try {
      const res = await fetch(`/api/super-admin/church-join-codes/code/${church.codeId}`, {
        method: "PATCH",
        cache: "no-store",
      });
      const data = await res.json() as { data?: { id?: string; code?: unknown }; message?: string };
      if (!res.ok || typeof data.data?.code !== "string" || typeof data.data.id !== "string") {
        throw new Error(data.message || "تعذر تدوير الرمز");
      }

      const code = data.data.code;
      setRevealedJoinCode({ churchName: church.churchName, purpose: church.purpose, code, replacedPrevious: true });
      setRevealedChurchCodes((current) => ({ ...current, [data.data!.id!]: code }));
      toast.success(locale === "en" ? `${purposeLabel} rotated for ${church.churchName}.` : `تم تدوير ${purposeLabel} لكنيسة ${church.churchName}`);
      await loadData();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر تدوير الرمز");
    }
  }

  async function handleRevokeJoinCode(church: ChurchJoinCode) {
    if (!church.codeId) return;
    const purposeLabel = churchCodePurposeLabel(church.purpose, locale);
    const confirmation = locale === "en"
      ? `Revoke the ${purposeLabel} for ${church.churchName}? Existing accounts are not affected.`
      : `إلغاء ${purposeLabel} سيمنع استخدامه في تسجيلات جديدة بكنيسة "${church.churchName}" ولن يؤثر على الحسابات الحالية. هل تريد المتابعة؟`;
    if (!window.confirm(confirmation)) {
      return;
    }

    try {
      const res = await fetch(`/api/super-admin/church-join-codes/code/${church.codeId}`, {
        method: "DELETE",
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "تعذر إلغاء الرمز");

      toast.success(`تم إلغاء رمز ${purposeLabel} لكنيسة ${church.churchName}`);
      await loadData();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر إلغاء الرمز");
    }
  }

  async function copyToClipboard(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.success(locale === "en" ? "Code copied to clipboard." : "تم نسخ الرمز إلى الحافظة!");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      const input = document.createElement("textarea");
      input.value = text;
      input.setAttribute("readonly", "");
      input.style.position = "fixed";
      input.style.opacity = "0";
      document.body.appendChild(input);
      input.select();
      const copiedSuccessfully = document.execCommand("copy");
      input.remove();
      if (copiedSuccessfully) {
        setCopied(true);
        toast.success(locale === "en" ? "Code copied to clipboard." : "تم نسخ الرمز إلى الحافظة!");
        setTimeout(() => setCopied(false), 2000);
      } else {
        toast.error(locale === "en" ? "Could not copy the code." : "تعذر نسخ الرمز إلى الحافظة");
      }
    }
  }

  if (loading) {
    return (
      <div
        className="min-h-screen grid place-items-center bg-slate-50 dark:bg-slate-950 p-4"
        dir={direction}
      >
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin" />
          <p className="text-sm text-slate-500 font-medium">جاري تحميل لوحة تحكم المدير العام...</p>
        </div>
      </div>
    );
  }

  const filteredCodes = codes.filter(
    (c) =>
      c.codePrefix.toLowerCase().includes(codeSearch.toLowerCase()) ||
      (c.note && c.note.toLowerCase().includes(codeSearch.toLowerCase()))
  );

  const filteredChurches = churches.filter(
    (c) =>
      c.name.toLowerCase().includes(churchSearch.toLowerCase()) ||
      c.slug.toLowerCase().includes(churchSearch.toLowerCase()) ||
      (c.creatorName && c.creatorName.toLowerCase().includes(churchSearch.toLowerCase())) ||
      (c.creatorEmail && c.creatorEmail.toLowerCase().includes(churchSearch.toLowerCase()))
  );

  const filteredRoleRequests = roleRequests.filter(
    (request) => roleRequestFilter === "all" || request.status === roleRequestFilter,
  );
  const roleRequestFilterLabel = (filter: "all" | "pending" | "approved" | "rejected") =>
    locale === "en"
      ? { all: "All", pending: "Pending", approved: "Approved", rejected: "Rejected" }[filter]
      : { all: "الكل", pending: "قيد المراجعة", approved: "موافق عليها", rejected: "مرفوضة" }[filter];

  const canManageChurchCodes = Boolean(codeReadiness?.migration008Applied);
  const canIssuePurposeCode = () => {
    if (!codeReadiness?.migration008Applied) return false;
    return codeReadiness.migration009Applied;
  };

  const renderAdminServiceSelector = (church: ChurchJoinCode) => {
    if (church.purpose !== "admin") return null;
    const canBindService = codeReadiness?.migration016Applied === true;
    return (
      <label className="flex min-w-44 flex-col gap-1 text-[10px] font-bold text-slate-500 dark:text-slate-400">
        <span>{locale === "en" ? "Administrator service" : "خدمة المسؤول"}</span>
        <select
          value={adminServiceSelection(church)}
          onChange={(event) => {
            const value =
              event.target.value === "preparatory"
                ? "preparatory"
                : event.target.value === "secondary"
                  ? "secondary"
                  : "sunday_school";
            setAdminServiceSelections((current) => ({ ...current, [church.churchId]: value }));
          }}
          disabled={!canIssuePurposeCode()}
          className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-slate-800 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
        >
          <option value="sunday_school">
            {locale === "en" ? "Sunday school" : "خدمة مدارس الأحد"}
          </option>
          <option value="preparatory" disabled={!canBindService}>
            {locale === "en"
              ? canBindService
                ? "Preparatory service"
                : "Preparatory service (Migration 016 required)"
              : canBindService
                ? "خدمة الإعدادي"
                : "خدمة الإعدادي (يتطلب Migration 016)"}
          </option>
          <option value="secondary" disabled={!canBindService}>
            {locale === "en"
              ? canBindService
                ? "Secondary service"
                : "Secondary service (Migration 016 required)"
              : canBindService
                ? "خدمة الثانوي"
                : "خدمة الثانوي (يتطلب Migration 016)"}
          </option>
        </select>
      </label>
    );
  };

  const renderManagedCodeActions = (church: ChurchJoinCode) => {
    const revealed = church.codeId ? revealedChurchCodes[church.codeId] : undefined;
    const canRotate = canManageChurchCodes;
    const canIssue = canIssuePurposeCode();
    const rowIndex = churchJoinCodes.indexOf(church);
    const issueRow = churchJoinCodes.findIndex(
      (row) => row.churchId === church.churchId && row.purpose === church.purpose,
    ) === rowIndex;

    return (
      <div className="flex flex-wrap items-center gap-1.5">
        {church.status === "active" && church.codeId ? (
          <>
            <button
              type="button"
              onClick={() => void handleRevealChurchCode(church)}
              disabled={revealingChurchCodeId === church.codeId}
              className="rounded-lg border border-slate-200 px-2 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              aria-label={`${revealed ? (locale === "en" ? "Hide" : "إخفاء") : (locale === "en" ? "Reveal" : "إظهار")} ${churchCodePurposeLabel(church.purpose, locale)} ${locale === "en" ? "for" : "لكنيسة"} ${church.churchName}`}
            >
              {revealingChurchCodeId === church.codeId
                ? (locale === "en" ? "Loading…" : "جارٍ التحميل…")
                : revealed
                  ? (locale === "en" ? "Hide" : "إخفاء")
                  : (locale === "en" ? "Reveal" : "إظهار")}
            </button>
            <button
              type="button"
              onClick={() => void handleCopyChurchCode(church)}
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2 py-1.5 text-[11px] font-bold text-white hover:bg-indigo-700"
              aria-label={`${locale === "en" ? "Copy" : "نسخ"} ${churchCodePurposeLabel(church.purpose, locale)} ${locale === "en" ? "for" : "لكنيسة"} ${church.churchName}`}
            >
              <Copy className="h-3 w-3" />
              {locale === "en" ? "Copy" : "نسخ"}
            </button>
            {canRotate ? (
              <button
                type="button"
                onClick={() => void handleRotateJoinCode(church)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                aria-label={`${locale === "en" ? "Rotate" : "تدوير"} ${churchCodePurposeLabel(church.purpose, locale)} ${locale === "en" ? "for" : "لكنيسة"} ${church.churchName}`}
              >
                <RefreshCw className="h-3 w-3" />
                {locale === "en" ? "Rotate" : "تدوير"}
              </button>
            ) : null}
            {canManageChurchCodes ? (
              <button
                type="button"
                onClick={() => void handleRevokeJoinCode(church)}
                className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2 py-1.5 text-[11px] font-bold text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-950/40"
                aria-label={`${locale === "en" ? "Revoke" : "إلغاء"} ${churchCodePurposeLabel(church.purpose, locale)} ${locale === "en" ? "for" : "لكنيسة"} ${church.churchName}`}
              >
                <Ban className="h-3 w-3" />
                {locale === "en" ? "Revoke" : "إلغاء"}
              </button>
            ) : null}
            {canIssue && issueRow ? (
              <button
                type="button"
                onClick={() => void handleIssueJoinCode(church)}
                disabled={issuingCode}
                className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 px-2 py-1.5 text-[11px] font-bold text-indigo-700 hover:bg-indigo-50 dark:border-indigo-900 dark:text-indigo-300 dark:hover:bg-indigo-950/40"
              >
                <Plus className="h-3 w-3" />
                {locale === "en" ? "Issue another" : "إصدار آخر"}
              </button>
            ) : null}
          </>
        ) : canIssue && issueRow ? (
          <button
            type="button"
            onClick={() => void handleIssueJoinCode(church)}
            disabled={issuingCode}
            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-indigo-700"
          >
            <Plus className="h-3 w-3" />
            {locale === "en" ? "Issue code" : "إصدار رمز"}
          </button>
        ) : (
          <span className="text-[10px] text-slate-400">
            {locale === "en" ? "Requires platform migrations" : "يتطلب تطبيق ترحيلات المنصة"}
          </span>
        )}
      </div>
    );
  };

  return (
    <div
      className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 pb-20 font-sans"
      dir={direction}
    >
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 bg-white/80 dark:bg-slate-900/80 backdrop-blur-md border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-indigo-600 text-white shadow-md shadow-indigo-600/20">
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white leading-tight">
                لوحة تحكم المدير العام
              </h1>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                إدارة أذونات ورموز إنشاء الكنائس
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={loadData}
              title="تحديث البيانات"
              className="p-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
            </button>

            <button
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 border border-red-200/60 dark:border-red-900/40 transition-colors"
            >
              <LogOut className="w-4 h-4" />
              <span>تسجيل الخروج</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
        {notifications.length > 0 ? (
          <section
            className="rounded-2xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-900/60 dark:bg-amber-950/30"
            aria-label="تنبيهات المدير العام"
          >
            <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
              <h2 className="flex items-center gap-2 font-bold text-amber-900 dark:text-amber-100">
                <Bell className="h-4 w-4" aria-hidden="true" />
                {locale === "en" ? "Super Admin notifications" : "تنبيهات المدير العام"}
                {unreadNotifications > 0 ? (
                  <span className="rounded-full bg-amber-600 px-2 py-0.5 text-[11px] font-black text-white">
                    {number(unreadNotifications)}
                  </span>
                ) : null}
              </h2>
              <div className="flex items-center gap-2">
                {pendingRoleRequests > 0 ? (
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => setActiveTab("role-requests")}
                  >
                    {locale === "en"
                      ? `Role requests (${number(pendingRoleRequests)})`
                      : `طلبات الأدوار (${number(pendingRoleRequests)})`}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="btn ghost sm"
                  onClick={() => setActiveTab("join-codes")}
                >
                  {locale === "en" ? "Manage codes" : "إدارة الأكواد"}
                </button>
                {unreadNotifications > 0 ? (
                  <button
                    type="button"
                    className="btn ghost sm"
                    disabled={markingNotifications}
                    onClick={() => void handleMarkNotificationsRead()}
                  >
                    {locale === "en" ? "Mark all read" : "تحديد الكل كمقروء"}
                  </button>
                ) : null}
              </div>
            </div>
            <ul className="space-y-2">
              {notifications.slice(0, 5).map((item) => (
                <li
                  key={item.id}
                  className={`flex flex-wrap items-start justify-between gap-2 rounded-xl border p-3 text-sm ${
                    item.readAt
                      ? "border-amber-100 bg-white/60 dark:border-amber-900/30 dark:bg-slate-900/40"
                      : "border-amber-300 bg-white dark:border-amber-800 dark:bg-slate-900"
                  }`}
                >
                  <div className="min-w-0 space-y-1">
                    <p className="font-bold text-slate-900 dark:text-slate-100">{item.title}</p>
                    <p className="text-xs leading-5 text-slate-600 dark:text-slate-300">{item.body}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {new Date(item.createdAt).toLocaleString(locale === "en" ? "en-US" : "ar-EG")}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {item.link ? (
                      <button
                        type="button"
                        className="btn ghost sm"
                        disabled={markingNotifications}
                        onClick={() => openNotification(item)}
                      >
                        {locale === "en" ? "Open" : "فتح"}
                      </button>
                    ) : null}
                    {!item.readAt ? (
                      <button
                        type="button"
                        className="btn ghost sm shrink-0"
                        disabled={markingNotifications}
                        onClick={() => void handleMarkNotificationsRead(item.id)}
                      >
                        {locale === "en" ? "Mark read" : "تم الاطلاع"}
                      </button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {/* Freshly Generated / Rotated Code Alert Banner */}
        {revealedCode && (
          <div className="p-5 sm:p-6 rounded-2xl bg-gradient-to-r from-emerald-500/10 via-teal-500/10 to-indigo-500/10 border-2 border-emerald-500/30 dark:border-emerald-500/20 shadow-xl relative overflow-hidden">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400 font-extrabold text-sm mb-1">
                  <Sparkles className="w-5 h-5" />
                  <span>رمز إنشاء الكنيسة الجديد (يظهر مرة واحدة فقط)</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  {revealedCode.note ? `المخصص لـ: ${revealedCode.note} — ` : ""}
                  احفظ هذا الرمز وشاركه مع مسؤول الكنيسة المعتمد. لن يظهر الرمز كاملاً مرة أخرى
                  لدواعي الأمان.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <code className="px-4 py-2 rounded-xl bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700/50 text-emerald-800 dark:text-emerald-300 font-mono text-base sm:text-lg font-black tracking-wider select-all" dir="ltr">
                  {revealedCode.code}
                </code>
                <button
                  onClick={() => copyToClipboard(revealedCode.code)}
                  className="p-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-md shadow-emerald-600/20 transition-all active:scale-95"
                >
                  {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  <span>{copied ? "تم النسخ" : "نسخ"}</span>
                </button>
                <button
                  onClick={() => setRevealedCode(null)}
                  className="text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 px-2"
                >
                  إخفاء
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Overview Stats */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
          <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm flex items-center gap-4">
            <div className="p-3 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400">
              <KeyRound className="w-6 h-6" />
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                الرموز الفعّالة
              </p>
              <h3 className="text-2xl font-black text-slate-900 dark:text-slate-100">
                {number(dashboardStats?.activeCodes)}
              </h3>
              {dashboardStats ? (
                <p className="mt-1 text-[10px] leading-4 text-slate-500 dark:text-slate-400">
              {locale === "en"
                ? `Creation ${number(dashboardStats.activeByType.churchCreation)} · Admin ${number(dashboardStats.activeByType.administrator)} · Priest ${number(dashboardStats.activeByType.priest)}`
                : `إنشاء ${number(dashboardStats.activeByType.churchCreation)} · مسؤول ${number(dashboardStats.activeByType.administrator)} · كاهن ${number(dashboardStats.activeByType.priest)}`}
                </p>
              ) : null}
            </div>
          </div>

          <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm flex items-center gap-4">
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400">
              <Church className="w-6 h-6" />
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                إجمالي الكنائس بالمنصة
              </p>
              <h3 className="text-2xl font-black text-slate-900 dark:text-slate-100">
                {number(dashboardStats?.totalChurches)}
              </h3>
            </div>
          </div>

          <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm flex items-center gap-4">
            <div className="p-3 rounded-xl bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400">
              <Users className="w-6 h-6" />
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                الرموز المستنفدة
              </p>
              <h3 className="text-2xl font-black text-slate-900 dark:text-slate-100">
                {number(dashboardStats?.exhaustedCodes)}
              </h3>
            </div>
          </div>

          <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm flex items-center gap-4">
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400">
              <RefreshCw className="w-6 h-6" />
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                {locale === "en" ? "Expired codes" : "الرموز المنتهية"}
              </p>
              <h3 className="text-2xl font-black text-slate-900 dark:text-slate-100">
                {number(dashboardStats?.expiredCodes)}
              </h3>
            </div>
          </div>

          <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm flex items-center gap-4">
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/60 text-red-600 dark:text-red-400">
              <Ban className="w-6 h-6" />
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                {locale === "en" ? "Revoked codes" : "الرموز الملغاة"}
              </p>
              <h3 className="text-2xl font-black text-slate-900 dark:text-slate-100">
                {number(dashboardStats?.revokedCodes)}
              </h3>
            </div>
          </div>
        </div>

        {/* Section Tabs */}
        <div className="flex border-b border-slate-200 dark:border-slate-800 gap-4 overflow-x-auto">
          <button
            onClick={() => setActiveTab("codes")}
            className={`pb-3 px-2 text-sm font-bold flex items-center gap-2 border-b-2 transition-colors ${
              activeTab === "codes"
                ? "border-indigo-600 text-indigo-600 dark:text-indigo-400"
                : "border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
            }`}
          >
            <KeyRound className="w-4 h-4" />
            <span>رموز إنشاء الكنائس ({codes.length})</span>
          </button>

          <button
            onClick={() => setActiveTab("churches")}
            className={`pb-3 px-2 text-sm font-bold flex items-center gap-2 border-b-2 transition-colors ${
              activeTab === "churches"
                ? "border-indigo-600 text-indigo-600 dark:text-indigo-400"
                : "border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
            }`}
          >
            <Church className="w-4 h-4" />
            <span>إدارة إنشاء الكنائس ({churches.length})</span>
          </button>
          <button
            onClick={() => setActiveTab("join-codes")}
            className={`pb-3 px-2 text-sm font-bold flex items-center gap-2 border-b-2 transition-colors ${
              activeTab === "join-codes"
                ? "border-indigo-600 text-indigo-600 dark:text-indigo-400"
                : "border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
            }`}
          >
            <KeyRound className="w-4 h-4" />
            <span>رموز الكنائس لكل دور ({churchJoinCodes.length})</span>
          </button>
          <button
            onClick={() => setActiveTab("role-requests")}
            className={`pb-3 px-2 text-sm font-bold flex items-center gap-2 border-b-2 transition-colors ${
              activeTab === "role-requests"
                ? "border-indigo-600 text-indigo-600 dark:text-indigo-400"
                : "border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
            }`}
          >
            <Shield className="w-4 h-4" />
            <span>
              {locale === "en" ? "Role requests" : "طلبات الأدوار"} ({number(pendingRoleRequests)})
            </span>
          </button>
        </div>

        {/* TAB 1: Church Creation Codes */}
        {activeTab === "codes" && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="relative flex-1 max-w-sm">
                <Search className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="بحث في الرموز أو الملاحظات..."
                  value={codeSearch}
                  onChange={(e) => setCodeSearch(e.target.value)}
                  className="w-full pl-4 pr-9 py-2 rounded-xl text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <button
                onClick={() => setShowGenerateModal(true)}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow-md shadow-indigo-600/20 active:scale-95 transition-all"
              >
                <Plus className="w-4 h-4" />
                <span>توليد رمز إنشاء كنيسة جديد</span>
              </button>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full text-start text-xs">
                  <thead className="bg-slate-50/75 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                    <tr>
                      <th className="py-3.5 px-4 text-start font-bold">رمز إنشاء الكنيسة</th>
                      <th className="py-3.5 px-4 text-start font-bold">الوصف / المستلم</th>
                      <th className="py-3.5 px-4 text-start font-bold">الاستخدام</th>
                      <th className="py-3.5 px-4 text-start font-bold">الحالة</th>
                      <th className="py-3.5 px-4 text-start font-bold">تاريخ الإنشاء</th>
                      <th className="py-3.5 px-4 text-start font-bold">تاريخ الانتهاء</th>
                      <th className="py-3.5 px-4 text-end font-bold">الإجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 font-medium">
                    {filteredCodes.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-10 text-center text-slate-400">
                          لا توجد رموز إنشاء مسجلة حالياً
                        </td>
                      </tr>
                    ) : (
                      filteredCodes.map((code) => {
                        const displayStatus = code.status;

                        return (
                          <tr
                            key={code.id}
                            className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors"
                          >
                            <td className="py-3.5 px-4 max-w-56">
                              <code className="block max-w-full break-all font-mono font-bold text-slate-800 dark:text-slate-200" dir="ltr">
                                {revealedCreationCodes[code.id] || `${code.codePrefix}…`}
                              </code>
                              <span className="mt-1 block text-[10px] leading-4 text-slate-500">
                                {revealedCreationCodes[code.id]
                                  ? (locale === "en" ? "Visible in this session only." : "ظاهر في هذه الجلسة فقط.")
                                  : code.hasRecoverableCode
                                    ? (locale === "en" ? "Encrypted retrieval is available to Super Admin." : "الاسترجاع المشفر متاح للمدير العام.")
                                    : (locale === "en" ? "Legacy hash-only code. Rotate individually to replace." : "رمز قديم محفوظ كبصمة فقط. دوّره منفرداً لاستبداله.")}
                              </span>
                            </td>
                            <td className="py-3.5 px-4 text-slate-700 dark:text-slate-300">
                              <div>{code.note || "—"}</div>
                              {code.churchNames?.length ? (
                                <div className="mt-1 max-w-64 break-words text-[10px] text-slate-500">
                                  {locale === "en" ? "Linked churches: " : "الكنائس المرتبطة: "}
                                  {code.churchNames.join("، ")}
                                </div>
                              ) : null}
                            </td>
                            <td className="py-3.5 px-4">
                              <span className="font-semibold text-slate-900 dark:text-slate-100">
                                {code.usedCount}
                              </span>{" "}
                              / {code.maxUses}
                            </td>
                            <td className="py-3.5 px-4">
                              {displayStatus === "active" && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60">
                                  نشط
                                </span>
                              )}
                              {(displayStatus === "used" || displayStatus === "depleted") && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                  مستخدم
                                </span>
                              )}
                              {displayStatus === "revoked" && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300 border border-red-200 dark:border-red-800/60">
                                  ملغي
                                </span>
                              )}
                              {displayStatus === "expired" && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60">
                                  منتهي الصلاحية
                                </span>
                              )}
                            </td>
                            <td className="py-3.5 px-4 text-slate-500">
                              {formatDate(code.createdAt, locale)}
                            </td>
                            <td className="py-3.5 px-4 text-slate-500">
                              {code.expiresAt
                                ? formatDate(code.expiresAt, locale)
                                : "—"}
                              {code.expiresAt ? (
                                <span className="block text-[11px] text-slate-400">
                                  {remainingTime(code.expiresAt, locale)}
                                </span>
                              ) : null}
                              {code.lastUsedAt ? (
                                <span className="block text-[11px] text-slate-400">
                                  {locale === "en" ? "Last used: " : "آخر استخدام: "}{formatDate(code.lastUsedAt, locale)}
                                </span>
                              ) : null}
                            </td>
                            <td className="py-3.5 px-4 text-end space-x-1 space-x-reverse">
                              {code.status === "active" && (
                                <>
                                  {code.hasRecoverableCode ? (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => void handleRevealCreationCode(code)}
                                        disabled={revealingCreationCodeId === code.id}
                                        title={revealedCreationCodes[code.id]
                                          ? (locale === "en" ? "Hide full code" : "إخفاء الرمز الكامل")
                                          : (locale === "en" ? "Reveal full code" : "إظهار الرمز الكامل")}
                                        className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-slate-600 hover:bg-slate-100 hover:text-indigo-600 disabled:opacity-50 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-indigo-400"
                                      >
                                        {revealingCreationCodeId === code.id
                                          ? (locale === "en" ? "Loading…" : "جارٍ التحميل…")
                                          : revealedCreationCodes[code.id]
                                            ? (locale === "en" ? "Hide" : "إخفاء")
                                            : (locale === "en" ? "Reveal" : "إظهار")}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => void handleCopyCreationCode(code)}
                                        title={locale === "en" ? "Copy full code" : "نسخ الرمز الكامل"}
                                        className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-indigo-700 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-950/40"
                                      >
                                        <Copy className="h-3.5 w-3.5" />
                                        <span>{locale === "en" ? "Copy" : "نسخ"}</span>
                                      </button>
                                    </>
                                  ) : null}
                                  <button
                                    onClick={() => handleRotateCode(code.id)}
                                    title={locale === "en" ? "Issue and reveal a replacement code" : "إصدار وإظهار رمز بديل"}
                                    className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-slate-600 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                                  >
                                    <RefreshCw className="w-3.5 h-3.5" />
                                    <span>{locale === "en" ? "Rotate" : "تدوير"}</span>
                                  </button>
                                  <button
                                    onClick={() => handleRevokeCode(code.id)}
                                    title="إلغاء الرمز"
                                    className="p-1.5 rounded-lg text-slate-600 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                                  >
                                    <Ban className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: Churches & Creators */}
        {activeTab === "churches" && (
          <div className="space-y-4">
            <div className="relative max-w-sm">
              <Search className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="بحث باسم الكنيسة أو الرابط أو منشئها..."
                value={churchSearch}
                onChange={(e) => setChurchSearch(e.target.value)}
                className="w-full pl-4 pr-9 py-2 rounded-xl text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full text-start text-xs">
                  <thead className="bg-slate-50/75 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                    <tr>
                      <th className="py-3.5 px-4 text-start font-bold">اسم الكنيسة</th>
                      <th className="py-3.5 px-4 text-start font-bold">الرابط المختصر</th>
                      <th className="py-3.5 px-4 text-start font-bold">المدينة</th>
                      <th className="py-3.5 px-4 text-start font-bold">المسؤول / المنشئ</th>
                      <th className="py-3.5 px-4 text-start font-bold">رمز الإنشاء المرتبط</th>
                      <th className="py-3.5 px-4 text-start font-bold">الحالة</th>
                      <th className="py-3.5 px-4 text-start font-bold">الخدمات</th>
                      <th className="py-3.5 px-4 text-start font-bold">تاريخ التسجيل</th>
                      <th className="py-3.5 px-4 text-start font-bold">{locale === "en" ? "Actions" : "الإجراءات"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 font-medium">
                    {filteredChurches.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="py-10 text-center text-slate-400">
                          لا توجد كنائس مطابقة للبحث
                        </td>
                      </tr>
                    ) : (
                      filteredChurches.map((church) => (
                        <tr
                          key={church.id}
                          className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors"
                        >
                          <td className="py-3.5 px-4 font-bold text-slate-900 dark:text-slate-100">
                            {church.name}
                            {church.isLifetimeFree && (
                              <span className="mr-2 inline-flex items-center px-1.5 py-0.2 rounded text-[10px] bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                                الكنيسة التأسيسية
                              </span>
                            )}
                          </td>
                          <td className="py-3.5 px-4 font-mono text-slate-600 dark:text-slate-400" dir="ltr">
                            {church.slug}
                          </td>
                          <td className="py-3.5 px-4 text-slate-600 dark:text-slate-400">
                            {church.city || "—"}
                          </td>
                          <td className="py-3.5 px-4">
                            {church.creatorName ? (
                              <div>
                                <div className="font-semibold text-slate-900 dark:text-slate-100">
                                  {church.creatorName}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {church.creatorEmail}
                                </div>
                              </div>
                            ) : (
                              <span className="text-slate-400">كنيسة أساسية / يدوي</span>
                            )}
                          </td>
                          <td className="py-3.5 px-4">
                            {church.creationCodePrefix ? (
                              <code className="font-mono text-xs px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-bold" dir="ltr">
                                {church.creationCodePrefix}••••
                              </code>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-3.5 px-4">
                            {church.status === "active" ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60">
                                مفعّلة
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                                {church.status}
                              </span>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-[11px] text-slate-600 dark:text-slate-400">
                            {locale === "en"
                              ? "Sunday school · Preparatory · Secondary"
                              : "مدارس الأحد · إعدادي · ثانوي"}
                          </td>
                          <td className="py-3.5 px-4 text-slate-500">
                            {new Date(church.createdAt).toLocaleDateString("ar-EG")}
                          </td>
                          <td className="py-3.5 px-4">
                            <button
                              type="button"
                              onClick={() => setDeletingChurchId(church.id)}
                              className="whitespace-nowrap rounded-lg border border-red-200 px-2.5 py-1.5 text-[11px] font-bold text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-950/40"
                            >
                              {locale === "en" ? "Delete church" : "حذف الكنيسة"}
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <ArchivedChurchList
              locale={locale}
              refreshKey={archiveRefreshKey}
              onRestored={() => void loadData()}
            />
          </div>
        )}

        {activeTab === "join-codes" && (
          <div className="space-y-4">
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-6 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
              {locale === "en"
                ? "Church creation codes are separate from church-specific role invitations. Only Administrator and Priest invitations are issued here; each is role-bound and cannot grant the other role. Servants and class leaders register without a code. Full codes are retrieved only by this authenticated Super Admin view."
                : "رموز إنشاء الكنائس منفصلة عن دعوات الأدوار الخاصة بكل كنيسة. تُصدر هنا دعوات المسؤول والكاهن فقط، وكل منهما مرتبط بدوره ولا يمنح الدور الآخر. الخادم وقائد الفصل يسجّلان بدون كود. تُسترجع الرموز الكاملة من هذه اللوحة المحمية للمدير العام فقط."}
            </div>
            {!codeReadiness?.migration008Applied ? (
              <div role="status" className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs leading-6 text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200">
                {locale === "en"
                  ? "Platform Migration 008 is not verified. Expiry/use tracking, rotation, and revocation are disabled. Active code visibility remains available where the existing schema stores the code. Apply and verify the migration through the approved platform migration process."
                  : "لم يتم التحقق من Migration 008 في قاعدة بيانات المنصة. تتبع الصلاحية والاستخدام والتدوير والإلغاء متوقفة. يظل عرض الرمز النشط متاحاً حيث يخزنه المخطط الحالي. طبّق الترحيل وتحقق منه عبر مسار ترحيلات المنصة المعتمد."}
              </div>
            ) : null}
            {codeReadiness && !codeReadiness.migration009Applied ? (
              <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-6 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                {locale === "en"
                  ? "Migration 009 is not verified. Additional Administrator or Priest invitations are disabled until multiple role-code support is ready."
                  : "لم يتم التحقق من Migration 009. إصدار دعوات إضافية للمسؤول أو الكاهن متوقف حتى تجهيز دعم تعدد رموز الأدوار."}
              </div>
            ) : null}
            {codeReadiness && !codeReadiness.migration016Applied ? (
              <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-6 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                {locale === "en"
                  ? "Platform Migration 016 is not verified. Administrator invitations stay bound to Sunday school; preparatory and secondary service administrator codes are disabled."
                  : "لم يتم التحقق من Migration 016 في قاعدة بيانات المنصة. تبقى دعوات المسؤول مرتبطة بمدارس الأحد، وإصدار أكواد مسؤول لخدمتي الإعدادي والثانوي متوقف."}
              </div>
            ) : null}

            <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-xs font-bold dark:border-slate-800 dark:bg-slate-900">
              <label className="flex flex-col gap-1">
                <span>{locale === "en" ? "New code validity" : "صلاحية الكود الجديد"}</span>
                <select
                  value={issueExpiryHours}
                  onChange={(event) => setIssueExpiryHours(Number(event.target.value))}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value={24}>{locale === "en" ? "1 day" : "يوم واحد"}</option>
                  <option value={72}>{locale === "en" ? "3 days" : "٣ أيام"}</option>
                  <option value={168}>{locale === "en" ? "7 days" : "٧ أيام"}</option>
                  <option value={720}>{locale === "en" ? "30 days" : "٣٠ يومًا"}</option>
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span>{locale === "en" ? "Number of codes (1–20)" : "عدد الأكواد (١–٢٠)"}</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={issueCount}
                  onChange={(event) => setIssueCount(Math.min(20, Math.max(1, Math.trunc(Number(event.target.value)) || 1)))}
                  className="w-28 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-center dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <p className="text-[11px] font-medium text-slate-500">
                {locale === "en" ? "Applies to the next issued code. Each code works once." : "تُطبَّق على الإصدار التالي، وكل كود يُستخدم مرة واحدة."}
              </p>
            </div>

            <div className="space-y-3 md:hidden">
              {churchJoinCodes.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-400 dark:border-slate-800 dark:bg-slate-900">
                  {locale === "en" ? "No registered churches." : "لا توجد كنائس مسجلة"}
                </div>
              ) : churchJoinCodes.map((church) => {
                const revealed = church.codeId ? revealedChurchCodes[church.codeId] : undefined;
                return (
                  <article key={church.codeId ?? `${church.churchId}-${church.purpose}-missing`} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="break-words font-bold text-slate-900 dark:text-slate-100">{church.churchName}</h3>
                        <p className="font-mono text-[11px] text-slate-500" dir="ltr">{church.churchSlug}</p>
                      </div>
                      <span className={`shrink-0 rounded-full border px-2 py-1 text-[10px] font-bold ${managedCodeStatusClass(church.status)}`}>
                        {managedCodeStatusLabel(church.status, locale)}
                      </span>
                    </div>
                    <div>
                      <p className="text-xs font-bold text-slate-600 dark:text-slate-300">{churchCodePurposeLabel(church.purpose, locale)}</p>
                      {church.purpose === "admin" ? (
                        <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          {locale === "en" ? "Service: " : "الخدمة: "}
                          {serviceKeyLabel(church.serviceKey, locale)}
                        </p>
                      ) : null}
                      <div className="mt-1 min-h-7">
                        {revealed ? (
                          <code className="block max-w-full break-all rounded-lg bg-slate-100 px-2 py-1.5 text-xs font-bold text-slate-900 dark:bg-slate-800 dark:text-slate-100" dir="ltr">{revealed}</code>
                        ) : church.codePrefix ? (
                          <code className="font-mono font-bold tracking-wider text-slate-600 dark:text-slate-300" dir="ltr">{church.codePrefix}••••••</code>
                        ) : (
                          <span className="text-xs text-slate-400">{locale === "en" ? "No code issued" : "لم يصدر رمز"}</span>
                        )}
                      </div>
                    </div>
                    <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-[11px]">
                      <div><dt className="text-slate-500">{locale === "en" ? "Created" : "تاريخ الإنشاء"}</dt><dd className="mt-0.5 text-slate-800 dark:text-slate-200">{formatDate(church.createdAt, locale)}</dd></div>
                      <div><dt className="text-slate-500">{locale === "en" ? "Expires" : "تاريخ الانتهاء"}</dt><dd className="mt-0.5 text-slate-800 dark:text-slate-200">{formatDate(church.expiresAt, locale)}<span className="block text-slate-500">{remainingTime(church.expiresAt, locale)}</span></dd></div>
                      <div className="col-span-2">
                        <dt className="text-slate-500">{locale === "en" ? "Usage" : "الاستخدام"}</dt>
                        <dd className="mt-0.5 text-slate-800 dark:text-slate-200">
                          {!codeReadiness?.usageFieldsPresent
                            ? (locale === "en" ? "Unavailable until Migration 008" : "غير متاح قبل Migration 008")
                            : church.maxUses === null
                              ? (locale === "en" ? `Reusable · ${church.usedCount} uses recorded` : `قابل لإعادة الاستخدام · ${church.usedCount} استخدام مسجل`)
                              : `${church.usedCount} / ${church.maxUses}`}
                          {church.lastUsedAt ? <span className="block text-slate-500">{locale === "en" ? "Last used: " : "آخر استخدام: "}{formatDate(church.lastUsedAt, locale)}</span> : null}
                        </dd>
                      </div>
                    </dl>
                    {church.purpose === "admin" ? (
                      <div className="pt-1">{renderAdminServiceSelector(church)}</div>
                    ) : null}
                    {renderManagedCodeActions(church)}
                  </article>
                );
              })}
            </div>

            <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900 md:block">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1050px] text-start text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50/75 text-slate-600 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-3.5 text-start font-bold">{locale === "en" ? "Church" : "الكنيسة"}</th>
                      <th className="px-4 py-3.5 text-start font-bold">{locale === "en" ? "Code type / intended role" : "نوع الرمز / الدور"}</th>
                      <th className="px-4 py-3.5 text-start font-bold">{locale === "en" ? "Full code" : "الرمز الكامل"}</th>
                      <th className="px-4 py-3.5 text-start font-bold">{locale === "en" ? "Status" : "الحالة"}</th>
                      <th className="px-4 py-3.5 text-start font-bold">{locale === "en" ? "Expiry / usage" : "الصلاحية / الاستخدام"}</th>
                      <th className="px-4 py-3.5 text-start font-bold">{locale === "en" ? "Created" : "تاريخ الإنشاء"}</th>
                      <th className="px-4 py-3.5 text-end font-bold">{locale === "en" ? "Actions" : "الإجراءات"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-medium dark:divide-slate-800/60">
                    {churchJoinCodes.length === 0 ? (
                      <tr><td colSpan={7} className="py-10 text-center text-slate-400">{locale === "en" ? "No registered churches." : "لا توجد كنائس مسجلة"}</td></tr>
                    ) : churchJoinCodes.map((church) => {
                      const revealed = church.codeId ? revealedChurchCodes[church.codeId] : undefined;
                      return (
                        <tr key={church.codeId ?? `${church.churchId}-${church.purpose}-missing`} className="align-top hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                          <td className="max-w-48 px-4 py-3.5">
                            <div className="break-words font-bold text-slate-900 dark:text-slate-100">{church.churchName}</div>
                            <div className="font-mono text-[11px] text-slate-500" dir="ltr">{church.churchSlug}</div>
                          </td>
                          <td className="max-w-56 px-4 py-3.5">
                            <div>{churchCodePurposeLabel(church.purpose, locale)}</div>
                            {church.purpose === "admin" ? (
                              <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                                {locale === "en" ? "Service: " : "الخدمة: "}
                                {serviceKeyLabel(church.serviceKey, locale)}
                              </div>
                            ) : null}
                          </td>
                          <td className="max-w-64 px-4 py-3.5">
                            {revealed ? (
                              <code className="block max-w-full break-all rounded-lg bg-slate-100 px-2 py-1.5 font-bold text-slate-900 dark:bg-slate-800 dark:text-slate-100" dir="ltr">{revealed}</code>
                            ) : church.codePrefix ? (
                              <code className="font-mono font-bold tracking-wider text-slate-600 dark:text-slate-300" dir="ltr">{church.codePrefix}••••••</code>
                            ) : <span className="text-slate-400">{locale === "en" ? "No code issued" : "لم يصدر رمز"}</span>}
                          </td>
                          <td className="px-4 py-3.5"><span className={`inline-flex rounded-full border px-2 py-1 text-[10px] font-bold ${managedCodeStatusClass(church.status)}`}>{managedCodeStatusLabel(church.status, locale)}</span></td>
                          <td className="max-w-56 px-4 py-3.5 text-slate-600 dark:text-slate-300">
                            <div>{formatDate(church.expiresAt, locale)}</div>
                            <div className="text-[11px] text-slate-500">{remainingTime(church.expiresAt, locale)}</div>
                            <div className="mt-1 text-[11px]">
                              {!codeReadiness?.usageFieldsPresent
                                ? (locale === "en" ? "Usage unavailable until Migration 008" : "الاستخدام غير متاح قبل Migration 008")
                                : church.maxUses === null
                                  ? (locale === "en" ? `Reusable · ${church.usedCount} recorded` : `قابل لإعادة الاستخدام · ${church.usedCount} مسجل`)
                                  : `${church.usedCount} / ${church.maxUses}`}
                            </div>
                            {church.lastUsedAt ? <div className="mt-1 text-[10px] text-slate-500">{locale === "en" ? "Last used: " : "آخر استخدام: "}{formatDate(church.lastUsedAt, locale)}</div> : null}
                          </td>
                          <td className="px-4 py-3.5 text-slate-500">{formatDate(church.createdAt, locale)}</td>
                          <td className="px-4 py-3.5 text-end">
                            {church.purpose === "admin" ? (
                              <div className="mb-1.5 flex justify-end">{renderAdminServiceSelector(church)}</div>
                            ) : null}
                            {renderManagedCodeActions(church)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {activeTab === "role-requests" && (
          <div className="space-y-4">
            <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-xs leading-6 text-indigo-900 dark:border-indigo-900/60 dark:bg-indigo-950/30 dark:text-indigo-200">
              {locale === "en"
                ? "Members who ask for the Administrator or Priest role without a code start as ordinary servants. Approval promotes the member in their church and notifies them; rejection leaves their account unchanged and notifies them too."
                : "الأعضاء الذين يطلبون دور المسؤول أو الأب الكاهن بدون كود يبدأون كخادم عادي. الموافقة ترقّي العضو في كنيسته وتُرسل له إشعارًا، والرفض يُبقي حسابه كما هو ويُرسل له إشعارًا أيضًا."}
            </div>

            {roleRequestsUnavailable ? (
              <div
                role="status"
                className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs leading-6 text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200"
              >
                {locale === "en"
                  ? "Role requests are unavailable because Platform Migration 021 has not been verified. Apply the platform migration to enable approval and rejection."
                  : "طلبات الأدوار غير متاحة لأن Migration 021 للمنصة لم يتم التحقق منه. طبّق ترحيل المنصة لتفعيل الموافقة والرفض."}
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  {(["all", "pending", "approved", "rejected"] as const).map((filter) => (
                    <button
                      key={filter}
                      type="button"
                      onClick={() => setRoleRequestFilter(filter)}
                      className={`rounded-full border px-3 py-1.5 text-xs font-bold transition-colors ${
                        roleRequestFilter === filter
                          ? "border-indigo-600 bg-indigo-600 text-white"
                          : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                      }`}
                    >
                      {roleRequestFilterLabel(filter)}
                      {filter === "pending" ? ` (${number(pendingRoleRequests)})` : ""}
                    </button>
                  ))}
                </div>

                {filteredRoleRequests.length === 0 ? (
                  <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-400 dark:border-slate-800 dark:bg-slate-900">
                    {locale === "en"
                      ? "No role requests in this view."
                      : "لا توجد طلبات أدوار في هذا العرض."}
                  </div>
                ) : (
                  <div className="grid gap-3 lg:grid-cols-2">
                    {filteredRoleRequests.map((request) => (
                      <article
                        key={request.id}
                        className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <h3 className="break-words text-sm font-bold text-slate-900 dark:text-slate-100">
                              {request.applicantName}
                            </h3>
                            {request.applicantEmail ? (
                              <p className="break-all text-[11px] text-slate-500" dir="ltr">
                                {request.applicantEmail}
                              </p>
                            ) : null}
                          </div>
                          <span
                            className={`shrink-0 rounded-full border px-2 py-1 text-[10px] font-bold ${roleRequestStatusClass(request.status)}`}
                          >
                            {roleRequestStatusLabel(request.status, locale)}
                          </span>
                        </div>

                        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-[11px]">
                          <div>
                            <dt className="text-slate-500">{locale === "en" ? "Requested role" : "الدور المطلوب"}</dt>
                            <dd className="mt-0.5 font-bold text-slate-800 dark:text-slate-200">
                              {roleRequestRoleLabel(request.requestedRole, locale)}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-slate-500">{locale === "en" ? "Church" : "الكنيسة"}</dt>
                            <dd className="mt-0.5 break-words font-bold text-slate-800 dark:text-slate-200">
                              {request.churchName}
                              <span className="block font-mono text-[10px] font-normal text-slate-500" dir="ltr">
                                {request.churchSlug}
                              </span>
                            </dd>
                          </div>
                          {request.requestedRole === "admin" ? (
                            <div>
                              <dt className="text-slate-500">{locale === "en" ? "Service" : "الخدمة"}</dt>
                              <dd className="mt-0.5 text-slate-800 dark:text-slate-200">
                                {serviceKeyLabel(request.serviceKey, locale)}
                              </dd>
                            </div>
                          ) : null}
                          <div>
                            <dt className="text-slate-500">{locale === "en" ? "Submitted" : "تاريخ الطلب"}</dt>
                            <dd className="mt-0.5 text-slate-800 dark:text-slate-200">
                              {formatDate(request.createdAt, locale)}
                            </dd>
                          </div>
                          {request.decidedAt ? (
                            <div>
                              <dt className="text-slate-500">{locale === "en" ? "Decided" : "تاريخ القرار"}</dt>
                              <dd className="mt-0.5 text-slate-800 dark:text-slate-200">
                                {formatDate(request.decidedAt, locale)}
                              </dd>
                            </div>
                          ) : null}
                        </dl>

                        {request.status === "pending" ? (
                          <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                            <button
                              type="button"
                              disabled={decidingRoleRequestId !== null}
                              onClick={() => void handleRoleRequestDecision(request, "approve")}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                            >
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              {decidingRoleRequestId === request.id
                                ? (locale === "en" ? "Saving..." : "جارٍ الحفظ...")
                                : (locale === "en" ? "Approve" : "موافقة")}
                            </button>
                            <button
                              type="button"
                              disabled={decidingRoleRequestId !== null}
                              onClick={() => void handleRoleRequestDecision(request, "reject")}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 px-3 py-2 text-xs font-bold text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-900/60 dark:text-red-300 dark:hover:bg-red-950/40"
                            >
                              <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                              {locale === "en" ? "Reject" : "رفض"}
                            </button>
                          </div>
                        ) : null}
                      </article>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </main>

      {/* Generate Code Modal */}
      {showGenerateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-8 max-w-md w-full shadow-2xl space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400">
                  <KeyRound className="w-5 h-5" />
                </div>
                <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">
                  توليد رمز إنشاء كنيسة جديد
                </h3>
              </div>
              <button
                onClick={() => setShowGenerateModal(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-sm font-bold"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleGenerateCode} className="space-y-4 text-xs font-semibold">
              <div>
                <label className="block text-slate-700 dark:text-slate-300 mb-1.5">
                  الوصف / الكنيسة المستلمة (اختياري)
                </label>
                <input
                  type="text"
                  placeholder="مثال: كنيسة الشهيد مارجرجس بالمنيا"
                  value={newCodeNote}
                  onChange={(e) => setNewCodeNote(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 font-sans"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 mb-1.5">
                    عدد مرات الاستخدام
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={newCodeMaxUses}
                    onChange={(e) => setNewCodeMaxUses(Number(e.target.value))}
                    required
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 font-sans text-center"
                  />
                  <small className="text-[10px] text-slate-400">الافتراضي: ١ كنيسة واحدة</small>
                </div>

                <div>
                  <label className="block text-slate-700 dark:text-slate-300 mb-1.5">
                    الصلاحية (بالأيام)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={newCodeExpireDays}
                    onChange={(e) => setNewCodeExpireDays(Number(e.target.value))}
                    required
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 font-sans text-center"
                  />
                  <small className="text-[10px] text-slate-400">الافتراضي: ٣٠ يوماً</small>
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowGenerateModal(false)}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 font-bold transition-colors"
                >
                  إلغاء
                </button>

                <button
                  type="submit"
                  disabled={generating}
                  className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold shadow-md shadow-indigo-600/20 active:scale-95 transition-all disabled:opacity-50"
                >
                  {generating ? "جاري التوليد..." : "توليد الرمز"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {deletingChurchId && (
        <DeleteChurchDialog
          churchId={deletingChurchId}
          locale={locale}
          onClose={() => setDeletingChurchId(null)}
          onArchived={() => {
            setDeletingChurchId(null);
            setArchiveRefreshKey((key) => key + 1);
            void loadData();
          }}
        />
      )}
      {revealedJoinCode && (
        <div className="fixed bottom-5 left-5 right-5 sm:left-auto sm:right-8 z-40 max-w-xl rounded-2xl border border-emerald-500/30 bg-white p-4 shadow-2xl dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-bold text-emerald-700 dark:text-emerald-400">
                {locale === "en" ? "New " : "رمز جديد: "}{churchCodePurposeLabel(revealedJoinCode.purpose, locale)} — {revealedJoinCode.churchName}
              </p>
              <p className="text-[11px] text-slate-500">
                {revealedJoinCode.replacedPrevious
                  ? (locale === "en" ? "The previous code was revoked. Copy and share this replacement now." : "تم إلغاء الرمز السابق. انسخ هذا الرمز البديل وشاركه الآن.")
                  : (locale === "en" ? "Copy and share this code only with its intended users." : "انسخ هذا الرمز وشاركه مع المستخدمين المقصودين فقط.")}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <code className="max-h-48 max-w-full overflow-y-auto whitespace-pre-line break-all font-mono font-black tracking-wider" dir="ltr">{revealedJoinCode.code}</code>
              <button
                type="button"
                onClick={() => void copyToClipboard(revealedJoinCode.code)}
                className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white"
              >
                {locale === "en" ? "Copy" : "نسخ"}
              </button>
              <button type="button" onClick={() => setRevealedJoinCode(null)} aria-label={locale === "en" ? "Hide code" : "إخفاء الرمز"}>✕</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
