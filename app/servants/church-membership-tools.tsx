"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, X } from "lucide-react";
import { toast } from "sonner";
import { useI18n } from "../lib/app-i18n";
import { invalidateDataCache } from "../lib/data-cache";

interface ClassRequest {
  id: string;
  memberName: string;
  classId: string;
  className: string;
  requestedAt: string;
  kind: "membership" | "leadership";
}

export default function ChurchMembershipTools() {
  const { locale } = useI18n();
  const isArabic = locale === "ar";
  const [requests, setRequests] = useState<ClassRequest[]>([]);
  const [busy, setBusy] = useState(false);

  const loadRequests = useCallback(async () => {
    const response = await fetch("/api/class-leader-requests", { cache: "no-store" });
    const result = await response.json() as { data?: ClassRequest[]; message?: string };
    if (!response.ok) throw new Error(result.message || "Unable to load requests.");
    setRequests(result.data ?? []);
  }, []);

  useEffect(() => {
    void Promise.resolve()
      .then(loadRequests)
      .catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : "Unable to load class requests.");
      });
  }, [loadRequests]);

  useEffect(() => {
    const section = new URLSearchParams(window.location.search).get("section");
    if (section === "class-leader-requests") {
      window.setTimeout(() => {
        document.getElementById(section)?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 0);
    }
  }, []);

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
    <section className="my-5 grid gap-4" aria-label={isArabic ? "إدارة العضوية" : "Membership management"}>
      <article id="class-leader-requests" className="surface min-w-0 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="font-bold">{isArabic ? "طلبات الفصول" : "Class requests"}</h2>
            <p className="mt-1 text-sm text-slate-500">
              {isArabic
                ? "طلبات انضمام الخدام إلى الفصول وطلبات القيادة. اعتماد طلب العضوية يمنح الفصل فقط، ولا يمنح صفة قائد."
                : "Servant class-membership and leadership requests. Approving a membership request grants the class only, never leadership."}
            </p>
          </div>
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
                  <span className="mt-1 inline-block rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    {request.kind === "membership"
                      ? (isArabic ? "عضوية فصل" : "Class membership")
                      : (isArabic ? "قيادة فصل" : "Class leadership")}
                  </span>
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
