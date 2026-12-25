"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Check, Loader2, UserPlus } from "lucide-react";
import AppHeader from "../components/AppHeader";
import BottomNav from "../components/BottomNav";
import { MotionInView } from "../components/motion";
import { Badge, Notice, PageHeader, SkeletonRows } from "../components/ui";
import { getCurrentUser } from "../lib/api";
import { useI18n } from "../lib/app-i18n";

type JoinRole = "servant" | "class_leader" | "admin";
type MembershipStatus = "pending" | "active" | "rejected";

interface ServiceStatus {
  key: string;
  name: string;
  membership: { role: JoinRole; status: MembershipStatus } | null;
}

interface ClassOption {
  id: string;
  name: string;
  grade: string;
  serviceKey: string;
}

interface JoinDirectory {
  schemaReady: boolean;
  hasAllServices: boolean;
  services: ServiceStatus[];
  classes: ClassOption[];
}

const ROLES: JoinRole[] = ["servant", "class_leader", "admin"];

/**
 * "Join another service" with the account that is already signed in.
 *
 * Same account, new membership: nothing here creates a user. The server
 * re-validates the service, role, class and (for administrators) the code, so
 * this screen only collects the request and shows the account's own statuses.
 */
export default function JoinServicePage() {
  const { locale } = useI18n();
  const isAr = locale === "ar";
  const [directory, setDirectory] = useState<JoinDirectory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [serviceKey, setServiceKey] = useState("");
  const [role, setRole] = useState<JoinRole>("servant");
  const [classId, setClassId] = useState("");
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const preselectDoneRef = useRef(false);

  const text = useMemo(
    () => ({
      eyebrow: isAr ? "خدمات الكنيسة" : "Church services",
      title: isAr ? "الانضمام إلى خدمة أخرى" : "Join another service",
      subtitle: isAr
        ? "تستخدم نفس حسابك. يُضاف إليك انضمام جديد مستقل لكل خدمة بدوره وحالته."
        : "You keep the same account. Each service has its own independent membership, role and status.",
      priest: isAr
        ? "الكاهن لديه وصول تلقائي إلى الخدمات الثلاث ولا يحتاج إلى انضمام."
        : "Priests reach all three services automatically and do not need to join.",
      chooseService: isAr ? "اختر الخدمة" : "Choose a service",
      chooseRole: isAr ? "دورك في هذه الخدمة" : "Your role in this service",
      roleServant: isAr ? "خادم" : "Servant",
      roleLeader: isAr ? "قائد فصل" : "Class leader",
      roleAdmin: isAr ? "مسؤول" : "Administrator",
      classLabel: isAr ? "الفصل" : "Class",
      classOptional: isAr ? "بدون تحديد فصل الآن" : "No class for now",
      codeLabel: isAr ? "رمز المسؤول الخاص بهذه الخدمة" : "Administrator code for this service",
      codeHint: isAr
        ? "كل خدمة لها رمز مسؤول مستقل، وصفة المسؤول في خدمة أخرى لا تنتقل إليك."
        : "Each service has its own administrator code. Being an administrator elsewhere does not carry over.",
      submit: isAr ? "إرسال الطلب" : "Send request",
      submitting: isAr ? "جارٍ الإرسال…" : "Sending…",
      pendingNote: isAr
        ? "طلبات الخادم وقائد الفصل تُراجع من مسؤول الخدمة قبل التفعيل."
        : "Servant and class-leader requests are reviewed by the service administrator before activation.",
      statusNone: isAr ? "غير منضم" : "Not joined",
      statusPending: isAr ? "قيد المراجعة" : "Pending review",
      statusActive: isAr ? "عضو" : "Member",
      statusRejected: isAr ? "مرفوض — يمكنك التقديم من جديد" : "Rejected — you may apply again",
      selected: isAr ? "تم الاختيار" : "Selected",
      back: isAr ? "العودة إلى لوحة التحكم" : "Back to dashboard",
      loadFailed: isAr ? "تعذر تحميل الخدمات" : "Could not load services",
      pickService: isAr ? "اختر الخدمة أولًا" : "Choose a service first",
      pickClass: isAr ? "اختر الفصل" : "Choose a class",
      needCode: isAr ? "أدخل رمز المسؤول" : "Enter the administrator code",
      unavailable: isAr ? "لا يمكن التقديم على هذه الخدمة حاليًا" : "This service is not open for a new request",
    }),
    [isAr],
  );

  const serviceLabel = (key: string, fallback: string) =>
    key === "preparatory"
      ? isAr ? "إعدادي" : "Preparatory"
      : key === "secondary"
        ? isAr ? "ثانوي" : "Secondary"
        : key === "sunday_school"
          ? isAr ? "مدارس الأحد" : "Sunday school"
          : fallback;

  const roleLabel = (value: JoinRole) =>
    value === "admin" ? text.roleAdmin : value === "class_leader" ? text.roleLeader : text.roleServant;

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/service-memberships/join", {
        cache: "no-store",
        credentials: "same-origin",
      });
      const body = (await response.json().catch(() => ({}))) as Partial<JoinDirectory> & {
        message?: string;
      };
      if (!response.ok) throw new Error(body.message || text.loadFailed);
      setDirectory({
        schemaReady: body.schemaReady !== false,
        hasAllServices: body.hasAllServices === true,
        services: body.services ?? [],
        classes: body.classes ?? [],
      });
      setError(null);
      // Arriving from the registration screen ("I already have an account")
      // pre-selects the service chosen there. It is only a convenience: the
      // server still validates the service, role and class on submit.
      if (!preselectDoneRef.current) {
        preselectDoneRef.current = true;
        const wanted = new URLSearchParams(window.location.search).get("service");
        const match = (body.services ?? []).find((service) => service.key === wanted);
        const open =
          !!match &&
          (!match.membership ||
            match.membership.status === "rejected" ||
            (match.membership.status === "active" && match.membership.role !== "admin"));
        if (match && open && body.hasAllServices !== true) setServiceKey(match.key);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : text.loadFailed);
    } finally {
      setLoading(false);
    }
  }, [text.loadFailed]);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  // A service can take a new request when the account has no membership, was
  // rejected, or is a non-admin member upgrading to administrator with a code.
  const canApply = (service: ServiceStatus): boolean => {
    const membership = service.membership;
    if (!membership) return true;
    if (membership.status === "rejected") return true;
    return membership.status === "active" && membership.role !== "admin";
  };

  const selected = directory?.services.find((service) => service.key === serviceKey) ?? null;
  const upgradeOnly =
    selected?.membership?.status === "active" && selected.membership.role !== "admin";
  const effectiveRole: JoinRole = upgradeOnly ? "admin" : role;

  const classOptions = useMemo(
    () =>
      (directory?.classes ?? []).filter(
        (item) =>
          item.serviceKey === serviceKey &&
          (effectiveRole !== "class_leader" || item.grade !== "general"),
      ),
    [directory, serviceKey, effectiveRole],
  );
  const effectiveClassId =
    classId && classOptions.some((item) => item.id === classId)
      ? classId
      : effectiveRole === "class_leader"
        ? classOptions[0]?.id ?? ""
        : "";

  const statusBadge = (service: ServiceStatus) => {
    const membership = service.membership;
    if (!membership) return <Badge tone="muted">{text.statusNone}</Badge>;
    if (membership.status === "pending") return <Badge tone="warn">{text.statusPending}</Badge>;
    if (membership.status === "rejected") return <Badge tone="danger">{text.statusRejected}</Badge>;
    return <Badge tone="ok">{`${text.statusActive} · ${roleLabel(membership.role)}`}</Badge>;
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submittingRef.current) return;
    setError(null);
    setNotice(null);
    if (!selected) return setError(text.pickService);
    if (!canApply(selected)) return setError(text.unavailable);
    if (effectiveRole === "class_leader" && !effectiveClassId) return setError(text.pickClass);
    if (effectiveRole === "admin" && !code.trim()) return setError(text.needCode);

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const response = await fetch("/api/service-memberships/join", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          serviceKey: selected.key,
          role: effectiveRole,
          classId: effectiveRole === "admin" ? undefined : effectiveClassId || undefined,
          churchCode: effectiveRole === "admin" ? code.trim() : undefined,
        }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        message?: string;
        status?: MembershipStatus;
      };
      if (!response.ok) throw new Error(body.message || text.loadFailed);
      setNotice(body.message || "");
      setCode("");
      setClassId("");
      setServiceKey("");
      await load();
      // Refresh the signed-in identity so the service switcher shows a newly
      // activated service without a manual reload.
      void getCurrentUser()
        .then(() => window.dispatchEvent(new Event("ss:identity-change")))
        .catch(() => undefined);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : text.loadFailed);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen pb-32">
      <AppHeader />

      <main className="pg">
        <PageHeader
          eyebrow={
            <>
              <UserPlus className="h-4 w-4" aria-hidden="true" /> {text.eyebrow}
            </>
          }
          title={text.title}
          subtitle={text.subtitle}
          actions={
            <Link href="/dashboard" className="btn ghost sm">
              {text.back}
            </Link>
          }
        />

        {loading ? <SkeletonRows rows={3} height={72} /> : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
        {notice ? <Notice>{notice}</Notice> : null}

        {directory?.hasAllServices ? <Notice>{text.priest}</Notice> : null}

        {directory && !directory.hasAllServices ? (
          <MotionInView as="section" className="surface surface-pad">
            <form onSubmit={submit} className="stack-sm" noValidate>
              <h2 style={{ margin: 0, fontSize: "1rem" }}>{text.chooseService}</h2>
              <div className="grid gap-3 sm:grid-cols-3" role="group" aria-label={text.chooseService}>
                {directory.services.map((service) => {
                  const open = canApply(service);
                  const isSelected = service.key === serviceKey;
                  return (
                    <button
                      key={service.key}
                      type="button"
                      data-service={service.key}
                      disabled={!open || submitting}
                      aria-pressed={isSelected}
                      onClick={() => {
                        setServiceKey(service.key);
                        setClassId("");
                        setError(null);
                      }}
                      className="surface text-start"
                      style={{
                        padding: 14,
                        opacity: open ? 1 : 0.6,
                        cursor: open ? "pointer" : "not-allowed",
                        borderColor: isSelected ? "#4f46e5" : undefined,
                        boxShadow: isSelected ? "0 0 0 2px rgba(79, 70, 229, 0.28)" : undefined,
                      }}
                    >
                      <b style={{ display: "block", fontSize: ".95rem" }}>
                        {serviceLabel(service.key, service.name)}
                      </b>
                      <span style={{ display: "block", marginTop: 6 }}>{statusBadge(service)}</span>
                      {isSelected ? (
                        <small style={{ display: "block", marginTop: 6, color: "#4f46e5", fontWeight: 700 }}>
                          <Check className="inline h-3.5 w-3.5" aria-hidden="true" /> {text.selected}
                        </small>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              {selected ? (
                <>
                  <h2 style={{ margin: "12px 0 0", fontSize: "1rem" }}>{text.chooseRole}</h2>
                  <div className="grow-wrap" style={{ gap: 8 }} role="radiogroup" aria-label={text.chooseRole}>
                    {(upgradeOnly ? (["admin"] as JoinRole[]) : ROLES).map((value) => (
                      <button
                        key={value}
                        type="button"
                        role="radio"
                        aria-checked={effectiveRole === value}
                        className={`chip ${effectiveRole === value ? "on" : ""}`}
                        disabled={submitting}
                        onClick={() => {
                          setRole(value);
                          setError(null);
                        }}
                      >
                        {roleLabel(value)}
                      </button>
                    ))}
                  </div>

                  {effectiveRole === "admin" ? (
                    <div className="fld">
                      <label htmlFor="join-admin-code">{text.codeLabel}</label>
                      <input
                        id="join-admin-code"
                        type="text"
                        dir="ltr"
                        autoComplete="off"
                        value={code}
                        onChange={(event) => setCode(event.target.value.toUpperCase())}
                        disabled={submitting}
                        maxLength={64}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold tracking-wider dark:border-slate-700 dark:bg-slate-900"
                      />
                      <small style={{ color: "var(--mute)" }}>{text.codeHint}</small>
                    </div>
                  ) : (
                    <div className="fld">
                      <label htmlFor="join-class">{text.classLabel}</label>
                      <select
                        id="join-class"
                        value={effectiveClassId}
                        onChange={(event) => setClassId(event.target.value)}
                        disabled={submitting}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
                      >
                        {effectiveRole === "servant" ? <option value="">{text.classOptional}</option> : null}
                        {classOptions.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name}
                          </option>
                        ))}
                      </select>
                      <small style={{ color: "var(--mute)" }}>{text.pendingNote}</small>
                    </div>
                  )}

                  <button type="submit" className="btn" disabled={submitting}>
                    {submitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {text.submitting}
                      </>
                    ) : (
                      text.submit
                    )}
                  </button>
                </>
              ) : null}
            </form>
          </MotionInView>
        ) : null}
      </main>

      <BottomNav />
    </div>
  );
}
