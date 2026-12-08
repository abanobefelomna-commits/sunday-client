"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy, KeyRound, RefreshCw, X } from "lucide-react";
import { toast } from "sonner";
import { useI18n } from "../lib/app-i18n";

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
}

export default function ChurchMembershipTools() {
  const { locale } = useI18n();
  const isArabic = locale === "ar";
  const [code, setCode] = useState<MembershipCode | null>(null);
  const [requests, setRequests] = useState<LeadershipRequest[]>([]);
  const [busy, setBusy] = useState(false);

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

  useEffect(() => {
    void Promise.resolve()
      .then(() => Promise.all([loadCode(), loadRequests()]))
      .catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : "Unable to load membership management.");
      });
  }, [loadCode, loadRequests]);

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
        body: JSON.stringify({ expiresInHours: 720 }),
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

  async function copyCode() {
    if (!code?.code) return;
    try {
      await navigator.clipboard.writeText(code.code);
      toast.success(isArabic ? "تم نسخ الكود." : "Code copied.");
    } catch {
      toast.error(isArabic ? "تعذر نسخ الكود." : "Could not copy the code.");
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
                </div>
                <div className="flex gap-2">
                  <button type="button" className="btn sm" disabled={busy} onClick={() => void decideRequest(request.id, "approve")}>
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
    </section>
  );
}
