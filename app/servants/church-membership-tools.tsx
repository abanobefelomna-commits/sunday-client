"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy, KeyRound, RefreshCw, Trash2, UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import { useI18n } from "../lib/app-i18n";
import { invalidateDataCache } from "../lib/data-cache";

interface MembershipCode {
  code: string | null;
  expiresAt?: string | null;
}

interface LeadershipRequest {
  id: string;
  memberName: string;
  classId: string;
  className: string;
  requestedAt: string;
  emailVerified: boolean;
}

interface ClassOption {
  id: string;
  name: string;
  grade: string;
}

interface ClassLeaderInvitation {
  codeId: string;
  classId: string;
  className: string;
  codePrefix: string;
  expiresAt: string | null;
  createdAt: string;
  status: "active" | "used" | "expired" | "revoked";
  maxUses: number;
  usedCount: number;
}

export default function ChurchMembershipTools() {
  const { locale } = useI18n();
  const isArabic = locale === "ar";
  const [code, setCode] = useState<MembershipCode | null>(null);
  const [requests, setRequests] = useState<LeadershipRequest[]>([]);
  const [busy, setBusy] = useState(false);
  const [membershipExpiryHours, setMembershipExpiryHours] = useState(720);

  // Class Leader single-use invitations
  const [invitationsReady, setInvitationsReady] = useState(false);
  const [invitationClasses, setInvitationClasses] = useState<ClassOption[]>([]);
  const [invitations, setInvitations] = useState<ClassLeaderInvitation[]>([]);
  const [invitationClassId, setInvitationClassId] = useState("");
  const [invitationExpiryHours, setInvitationExpiryHours] = useState(24);
  const [issuedInvitation, setIssuedInvitation] = useState<{ code: string; className: string } | null>(null);
  const [invitationBusy, setInvitationBusy] = useState(false);
  const [revealedInvitations, setRevealedInvitations] = useState<Record<string, string>>({});

  const loadCode = useCallback(async () => {
    const response = await fetch("/api/churches/code", { cache: "no-store" });
    const result = await response.json() as MembershipCode & { message?: string };
    if (!response.ok) throw new Error(result.message || "Unable to load the church code.");
    setCode(result);
  }, []);

  const loadRequests = useCallback(async () => {
    const response = await fetch("/api/class-leader-requests", { cache: "no-store" });
    const result = await response.json() as { data?: LeadershipRequest[]; message?: string };
    if (!response.ok) throw new Error(result.message || "Unable to load requests.");
    setRequests(result.data ?? []);
  }, []);

  const loadInvitations = useCallback(async () => {
    try {
      const response = await fetch("/api/class-leader-invitations", { cache: "no-store" });
      const result = await response.json() as {
        ready?: boolean;
        classes?: ClassOption[];
        data?: ClassLeaderInvitation[];
      };
      if (!response.ok) {
        setInvitationsReady(false);
        setInvitationClasses([]);
        setInvitations([]);
        return;
      }
      setInvitationsReady(Boolean(result.ready));
      const nextClasses = result.classes ?? [];
      setInvitationClasses(nextClasses);
      const nextInvitations = result.data ?? [];
      setInvitations(nextInvitations);
      const activeIds = new Set(nextInvitations.filter((item) => item.status === "active").map((item) => item.codeId));
      setRevealedInvitations((current) => Object.fromEntries(
        Object.entries(current).filter(([id]) => activeIds.has(id)),
      ));
      setInvitationClassId((current) =>
        current && nextClasses.some((item) => item.id === current)
          ? current
          : nextClasses[0]?.id ?? "",
      );
    } catch {
      setInvitationsReady(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve()
      .then(() => Promise.all([loadCode(), loadRequests(), loadInvitations()]))
      .catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : "Unable to load membership management.");
      });
  }, [loadCode, loadRequests, loadInvitations]);

  useEffect(() => {
    const section = new URLSearchParams(window.location.search).get("section");
    if (section === "church-code" || section === "class-leader-requests") {
      window.setTimeout(() => {
        document.getElementById(section)?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 0);
    }
  }, []);

  async function rotateCode() {
    setBusy(true);
    try {
      const response = await fetch("/api/churches/code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expiresInHours: membershipExpiryHours }),
      });
      const result = await response.json() as MembershipCode & { message?: string };
      if (!response.ok) throw new Error(result.message || "Unable to rotate the code.");
      setCode({ code: result.code, expiresAt: result.expiresAt });
      toast.success(isArabic ? "تم تدوير كود العضوية." : "Membership code rotated.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to rotate the code.");
    } finally {
      setBusy(false);
    }
  }

  async function revokeCode() {
    if (!window.confirm(isArabic
      ? "سيتوقف الكود عن العمل في تسجيلات جديدة. لن يتأثر الأعضاء الحاليون. هل تريد المتابعة؟"
      : "Revoke this code? It will stop new registrations, and existing members will remain unchanged.")) return;
    setBusy(true);
    try {
      const response = await fetch("/api/churches/code", { method: "DELETE" });
      const result = await response.json() as { message?: string };
      if (!response.ok) throw new Error(result.message || "Unable to revoke the code.");
      setCode(null);
      toast.success(isArabic ? "تم إبطال الكود." : "Membership code revoked.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to revoke the code.");
    } finally {
      setBusy(false);
    }
  }

  async function copyCode() {
    if (!code?.code) return;
    try {
      await navigator.clipboard.writeText(code.code);
      toast.success(isArabic ? "تم نسخ الكود." : "Code copied.");
    } catch {
      toast.error(isArabic ? "تعذر نسخ الكود." : "Could not copy the code.");
    }
  }

  async function issueInvitation() {
    if (!invitationClassId) {
      toast.error(isArabic ? "اختر فصلًا أولًا." : "Choose a class first.");
      return;
    }
    setInvitationBusy(true);
    try {
      const response = await fetch("/api/class-leader-invitations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ classId: invitationClassId, expiresInHours: invitationExpiryHours }),
      });
      const result = await response.json() as {
        data?: { code?: string; className?: string };
        message?: string;
      };
      if (!response.ok || !result.data?.code) {
        throw new Error(result.message || "Unable to issue the invitation.");
      }
      setIssuedInvitation({
        code: result.data.code,
        className: result.data.className || "",
      });
      await loadInvitations();
      toast.success(isArabic ? "تم إنشاء دعوة قائد الفصل. انسخها الآن." : "Class Leader invitation issued. Copy it now.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to issue the invitation.");
    } finally {
      setInvitationBusy(false);
    }
  }

  async function revokeInvitation(codeId: string) {
    setInvitationBusy(true);
    try {
      const response = await fetch("/api/class-leader-invitations", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ codeId }),
      });
      const result = await response.json() as { message?: string };
      if (!response.ok) throw new Error(result.message || "Unable to revoke the invitation.");
      await loadInvitations();
      toast.success(isArabic ? "تم إبطال الدعوة." : "Invitation revoked.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to revoke the invitation.");
    } finally {
      setInvitationBusy(false);
    }
  }

  async function copyInvitationCode() {
    if (!issuedInvitation?.code) return;
    try {
      await navigator.clipboard.writeText(issuedInvitation.code);
      toast.success(isArabic ? "تم نسخ الدعوة." : "Invitation copied.");
    } catch {
      toast.error(isArabic ? "تعذر نسخ الدعوة." : "Could not copy the invitation.");
    }
  }

  async function getInvitationCode(codeId: string): Promise<string> {
    const response = await fetch(`/api/class-leader-invitations?codeId=${encodeURIComponent(codeId)}`, {
      cache: "no-store",
    });
    const result = await response.json() as { data?: { code?: unknown }; message?: string };
    if (!response.ok || typeof result.data?.code !== "string") {
      throw new Error(result.message || "The invitation is no longer active.");
    }
    return result.data.code;
  }

  async function revealInvitation(invitation: ClassLeaderInvitation) {
    if (invitation.status !== "active") return;
    if (revealedInvitations[invitation.codeId]) {
      setRevealedInvitations((current) => {
        const next = { ...current };
        delete next[invitation.codeId];
        return next;
      });
      return;
    }
    setInvitationBusy(true);
    try {
      const fullCode = await getInvitationCode(invitation.codeId);
      setRevealedInvitations((current) => ({ ...current, [invitation.codeId]: fullCode }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to reveal the invitation.");
    } finally {
      setInvitationBusy(false);
    }
  }

  async function copyManagedInvitation(invitation: ClassLeaderInvitation) {
    if (invitation.status !== "active") return;
    try {
      const fullCode = revealedInvitations[invitation.codeId] || await getInvitationCode(invitation.codeId);
      setRevealedInvitations((current) => ({ ...current, [invitation.codeId]: fullCode }));
      await navigator.clipboard.writeText(fullCode);
      toast.success(isArabic ? "تم نسخ الدعوة." : "Invitation copied.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to copy the invitation.");
    }
  }

  async function decideRequest(requestId: string, action: "approve" | "reject") {
    setBusy(true);
    try {
      const response = await fetch("/api/class-leader-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId, action }),
      });
      const result = await response.json() as { message?: string };
      if (!response.ok) throw new Error(result.message || "Unable to update the request.");
      await loadRequests();
      if (action === "approve") {
        void invalidateDataCache({ types: ["servants", "classes"], tags: ["servants", "classes"] });
      }
      toast.success(action === "approve"
        ? (isArabic ? "تم اعتماد الطلب." : "Request approved.")
        : (isArabic ? "تم رفض الطلب." : "Request rejected."));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to update the request.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="my-5 grid gap-4 lg:grid-cols-2" aria-label={isArabic ? "إدارة العضوية" : "Membership management"}>
      <article id="church-code" className="surface min-w-0 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-indigo-600" aria-hidden="true" />
            <h2 className="font-bold">{isArabic ? "كود انضمام الكنيسة" : "Church membership code"}</h2>
          </div>
          <button type="button" className="btn ghost sm" onClick={() => void rotateCode()} disabled={busy}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            {isArabic ? "تدوير" : "Rotate"}
          </button>
        </div>
        <p className="my-2 text-sm text-slate-500">
          {isArabic
            ? "كود مشترك صالح حتى انتهاء صلاحيته أو تدويره. تدوير الكود لا يغيّر عضويات الأعضاء الحاليين."
            : "This shared code works until it expires or is rotated. Rotation does not affect current members."}
        </p>
        <label htmlFor="membership-code-expiry" className="mb-3 flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
          {isArabic ? "صلاحية الكود (ساعات)" : "Code expiry (hours)"}
          <input
            id="membership-code-expiry"
            type="number"
            min={1}
            max={8760}
            value={membershipExpiryHours}
            onChange={(event) => setMembershipExpiryHours(Number(event.target.value) || 1)}
            disabled={busy}
            className="h-9 w-24 rounded-lg border border-slate-200 bg-white px-2 text-sm dark:border-slate-700 dark:bg-slate-900"
            dir="ltr"
          />
        </label>
        {code?.code ? (
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <code className="min-w-0 break-all rounded-lg bg-slate-100 px-3 py-2 font-mono font-bold tracking-wider dark:bg-slate-800" dir="ltr">
              {code.code}
            </code>
            <button type="button" className="btn ghost sm" onClick={() => void copyCode()} aria-label={isArabic ? "نسخ كود العضوية" : "Copy membership code"}>
              <Copy className="h-4 w-4" aria-hidden="true" />
              {isArabic ? "نسخ" : "Copy"}
            </button>
          </div>
        ) : (
          <p className="text-sm text-slate-500">{isArabic ? "لا يوجد كود فعّال." : "No active code."}</p>
        )}
        {code?.expiresAt ? (
          <p className="mt-2 text-xs text-slate-500">
            {isArabic ? "ينتهي في: " : "Expires: "}
            {new Date(code.expiresAt).toLocaleString(isArabic ? "ar-EG" : "en-US")}
          </p>
        ) : null}
        {code?.code ? (
          <button type="button" className="btn ghost sm mt-3 text-red-600 dark:text-red-400" onClick={() => void revokeCode()} disabled={busy}>
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            {isArabic ? "إبطال الكود" : "Revoke code"}
          </button>
        ) : null}
      </article>

      <article id="class-leader-requests" className="surface min-w-0 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-bold">{isArabic ? "طلبات قيادة الفصول" : "Class Leader requests"}</h2>
          <span className="rounded-full bg-amber-100 px-2 py-1 text-xs font-bold text-amber-800 dark:bg-amber-950 dark:text-amber-200">
            {requests.length}
          </span>
        </div>
        {requests.length ? (
          <ul className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
            {requests.map((request) => (
              <li key={request.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="font-semibold">{request.memberName}</p>
                  <p className="text-sm text-slate-500">{request.className}</p>
                  {!request.emailVerified ? (
                    <p className="text-xs font-medium text-amber-700 dark:text-amber-300">
                      {isArabic ? "ينتظر تأكيد البريد الإلكتروني قبل المراجعة." : "Email verification is required before approval."}
                    </p>
                  ) : null}
                </div>
                <div className="flex gap-2">
                  <button type="button" className="btn sm" disabled={busy || !request.emailVerified} onClick={() => void decideRequest(request.id, "approve")}>
                    <Check className="h-4 w-4" aria-hidden="true" />
                    {isArabic ? "اعتماد" : "Approve"}
                  </button>
                  <button type="button" className="btn ghost sm" disabled={busy} onClick={() => void decideRequest(request.id, "reject")}>
                    <X className="h-4 w-4" aria-hidden="true" />
                    {isArabic ? "رفض" : "Reject"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-slate-500">{isArabic ? "لا توجد طلبات معلقة." : "No pending requests."}</p>
        )}
      </article>

      <article
        id="class-leader-invitations"
        className="surface min-w-0 rounded-2xl border border-slate-200 p-4 lg:col-span-2 dark:border-slate-800"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <UserPlus className="h-5 w-5 text-indigo-600" aria-hidden="true" />
            <h2 className="font-bold">{isArabic ? "دعوات قادة الفصول" : "Class Leader invitations"}</h2>
          </div>
          <span className="rounded-full bg-indigo-100 px-2 py-1 text-xs font-bold text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">
            {invitations.length}
          </span>
        </div>
        <p className="my-2 text-sm text-slate-500">
          {isArabic
            ? "دعوة لمرة واحدة مرتبطة بفصل واحد. يحدد الرمز الفصل والدور تلقائيًا عند التسجيل."
            : "A single-use invitation bound to one class. The code sets the class and role automatically at registration."}
        </p>

        {invitationsReady ? (
          <>
            <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-40 flex-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
                {isArabic ? "الفصل" : "Class"}
                <select
                  value={invitationClassId}
                  onChange={(event) => setInvitationClassId(event.target.value)}
                  className="mt-1 h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold dark:border-slate-700 dark:bg-slate-900"
                >
                  {invitationClasses.length === 0 ? (
                    <option value="">{isArabic ? "لا توجد فصول" : "No classes"}</option>
                  ) : (
                    invitationClasses.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))
                  )}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                {isArabic ? "الصلاحية (ساعات)" : "Expiry (hours)"}
                <input
                  type="number"
                  min={1}
                  max={720}
                  value={invitationExpiryHours}
                  onChange={(event) => setInvitationExpiryHours(Number(event.target.value) || 24)}
                  className="mt-1 h-11 w-28 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold dark:border-slate-700 dark:bg-slate-900"
                  dir="ltr"
                />
              </label>
              <button
                type="button"
                className="btn sm"
                disabled={invitationBusy || !invitationClassId}
                onClick={() => void issueInvitation()}
              >
                <UserPlus className="h-4 w-4" aria-hidden="true" />
                {isArabic ? "إنشاء دعوة" : "Issue invitation"}
              </button>
            </div>

            {issuedInvitation ? (
              <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3 dark:border-emerald-900/60 dark:bg-emerald-950/30">
                <p className="text-xs font-bold text-emerald-800 dark:text-emerald-300">
                  {isArabic
                    ? `دعوة ${issuedInvitation.className} — انسخها الآن، لن تظهر مرة أخرى.`
                    : `${issuedInvitation.className} invitation — copy it now, it will not be shown again.`}
                </p>
                <div className="mt-2 flex min-w-0 flex-wrap items-center gap-2">
                  <code className="min-w-0 break-all rounded-lg bg-white px-3 py-2 font-mono font-bold tracking-wider dark:bg-slate-900" dir="ltr">
                    {issuedInvitation.code}
                  </code>
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => void copyInvitationCode()}
                  >
                    <Copy className="h-4 w-4" aria-hidden="true" />
                    {isArabic ? "نسخ" : "Copy"}
                  </button>
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => setIssuedInvitation(null)}
                  >
                    {isArabic ? "إخفاء" : "Hide"}
                  </button>
                </div>
              </div>
            ) : null}

            {invitations.length ? (
              <ul className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
                {invitations.map((invitation) => (
                  <li key={invitation.codeId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="font-semibold">{invitation.className || (isArabic ? "فصل" : "Class")}</p>
                      <p className="text-xs text-slate-500">
                        <span className="font-mono" dir="ltr">
                          {revealedInvitations[invitation.codeId] || `${invitation.codePrefix}…`}
                        </span>
                        {invitation.expiresAt
                          ? ` · ${isArabic ? "ينتهي" : "expires"} ${new Date(invitation.expiresAt).toLocaleString(isArabic ? "ar-EG" : "en-US")}`
                          : ""}
                        {` · ${invitation.usedCount}/${invitation.maxUses} ${isArabic ? "استخدام" : "uses"}`}
                        {` · ${isArabic
                          ? ({ active: "نشط", used: "مستنفد", expired: "منتهي", revoked: "ملغي" } as const)[invitation.status]
                          : ({ active: "Active", used: "Exhausted", expired: "Expired", revoked: "Revoked" } as const)[invitation.status]}`}
                      </p>
                    </div>
                    {invitation.status === "active" ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          className="btn ghost sm"
                          disabled={invitationBusy}
                          onClick={() => void revealInvitation(invitation)}
                          aria-label={isArabic ? "إظهار أو إخفاء رمز الدعوة" : "Reveal or hide invitation code"}
                        >
                          {revealedInvitations[invitation.codeId]
                            ? (isArabic ? "إخفاء" : "Hide")
                            : (isArabic ? "إظهار" : "Reveal")}
                        </button>
                        <button
                          type="button"
                          className="btn ghost sm"
                          disabled={invitationBusy}
                          onClick={() => void copyManagedInvitation(invitation)}
                          aria-label={isArabic ? "نسخ رمز الدعوة" : "Copy invitation code"}
                        >
                          <Copy className="h-4 w-4" aria-hidden="true" />
                          {isArabic ? "نسخ" : "Copy"}
                        </button>
                        <button
                          type="button"
                          className="btn ghost sm text-red-600 dark:text-red-400"
                          disabled={invitationBusy}
                          onClick={() => void revokeInvitation(invitation.codeId)}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                          {isArabic ? "إبطال" : "Revoke"}
                        </button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-slate-500">
                {isArabic ? "لا توجد دعوات فعّالة." : "No active invitations."}
              </p>
            )}
          </>
        ) : (
          <p className="mt-3 text-sm text-slate-500">
            {isArabic
              ? "دعوات قادة الفصول تحتاج إلى ترقية قاعدة البيانات (013)."
              : "Class Leader invitations require the pending database upgrade (013)."}
          </p>
        )}
      </article>
    </section>
  );
}
