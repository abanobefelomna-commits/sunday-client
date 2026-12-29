"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, X } from "lucide-react";
import { toast } from "sonner";
import { authFetch } from "../lib/api";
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

interface ServiceRequest {
  id: string;
  memberName: string;
  email: string | null;
  phone: string | null;
  role: string;
  requestedAt: string;
  service: { id: string; key: string; name: string };
}

interface RoleRequest {
  id: string;
  applicantName: string;
  applicantEmail: string | null;
  requestedRole: "admin" | "priest";
  serviceKey: "sunday_school" | "preparatory" | "secondary" | null;
}

const SERVICE_LABELS = {
  sunday_school: { ar: "مدارس الأحد", en: "Sunday School" },
  preparatory: { ar: "خدمة إعدادي", en: "Preparatory service" },
  secondary: { ar: "خدمة ثانوي", en: "Secondary service" },
} as const;

export default function ChurchMembershipTools() {
  const { locale } = useI18n();
  const isArabic = locale === "ar";
  const [requests, setRequests] = useState<ClassRequest[]>([]);
  const [serviceRequests, setServiceRequests] = useState<ServiceRequest[]>([]);
  const [serviceSchemaReady, setServiceSchemaReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [roleRequests, setRoleRequests] = useState<RoleRequest[]>([]);

  const loadRequests = useCallback(async () => {
    const response = await authFetch("/api/class-leader-requests", { cache: "no-store" });
    const result = await response.json() as { data?: ClassRequest[]; message?: string };
    if (!response.ok) throw new Error(result.message || "Unable to load requests.");
    setRequests(result.data ?? []);
  }, []);

  const loadServiceRequests = useCallback(async () => {
    const response = await authFetch("/api/service-memberships", { cache: "no-store" });
    const result = await response.json() as {
      data?: ServiceRequest[];
      schemaReady?: boolean;
      message?: string;
    };
    if (!response.ok) throw new Error(result.message || "Unable to load service requests.");
    setServiceRequests(result.data ?? []);
    setServiceSchemaReady(result.schemaReady === true);
  }, []);

  const loadRoleRequests = useCallback(async () => {
    const response = await authFetch("/api/role-requests", { cache: "no-store" });
    if (response.status === 403) {
      setRoleRequests([]);
      return;
    }
    const result = await response.json() as { data?: RoleRequest[]; message?: string };
    if (!response.ok) throw new Error(result.message || "Unable to load role requests.");
    setRoleRequests(result.data ?? []);
  }, []);

  useEffect(() => {
    void Promise.resolve()
      .then(loadRequests)
      .catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : "Unable to load class requests.");
      });
    void Promise.resolve()
      .then(loadServiceRequests)
      .catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : "Unable to load service requests.");
      });
    void Promise.resolve()
      .then(loadRoleRequests)
      .catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : "Unable to load role requests.");
      });
  }, [loadRequests, loadServiceRequests, loadRoleRequests]);

  useEffect(() => {
    const section = new URLSearchParams(window.location.search).get("section");
    if (section === "class-leader-requests" || section === "role-requests") {
      window.setTimeout(() => {
        document.getElementById(section)?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 0);
    }
  }, []);

  async function decideRequest(requestId: string, action: "approve" | "reject") {
    setBusy(true);
    try {
      const response = await authFetch("/api/class-leader-requests", {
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

  async function decideServiceRequest(requestId: string, action: "approve" | "reject") {
    setBusy(true);
    try {
      const response = await authFetch("/api/service-memberships", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ membershipId: requestId, action }),
      });
      const result = await response.json() as { message?: string };
      if (!response.ok) throw new Error(result.message || "Unable to update the service request.");
      await loadServiceRequests();
      if (action === "approve") {
        void invalidateDataCache({ types: ["servants", "classes", "children"], tags: ["servants", "classes", "children"] });
      }
      toast.success(action === "approve"
        ? (isArabic ? "تم اعتماد الانضمام إلى الخدمة." : "Service membership approved.")
        : (isArabic ? "تم رفض طلب الخدمة." : "Service request rejected."));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to update the service request.");
    } finally {
      setBusy(false);
    }
  }

  async function decideRoleRequest(requestId: string, action: "approve" | "reject") {
    setBusy(true);
    try {
      const response = await authFetch("/api/role-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId, action }),
      });
      const result = await response.json() as { message?: string };
      if (!response.ok) throw new Error(result.message || "Unable to update the role request.");
      await loadRoleRequests();
      if (action === "approve") {
        void invalidateDataCache({ types: ["servants"], tags: ["servants"] });
      }
      toast.success(action === "approve"
        ? (isArabic ? "تم اعتماد طلب الدور." : "Role request approved.")
        : (isArabic ? "تم رفض طلب الدور." : "Role request rejected."));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to update the role request.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="my-5 grid gap-4" aria-label={isArabic ? "إدارة العضوية" : "Membership management"}>
      {roleRequests.length > 0 ? (
        <article id="role-requests" className="surface min-w-0 rounded-2xl border border-amber-300 p-4 dark:border-amber-800">
          <h2 className="font-bold">{isArabic ? "طلبات المسؤولين والكهنة" : "Administrator and priest requests"}</h2>
          <p className="mt-1 text-sm text-slate-500">
            {isArabic
              ? "الموافقة تمنح صلاحيات إدارية. وافق فقط على من تعرفه في كنيستك."
              : "Approving grants administrative access. Only approve people you know in your church."}
          </p>
          <ul className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
            {roleRequests.map((request) => (
              <li key={request.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="font-semibold">{request.applicantName}</p>
                  <p className="text-sm text-slate-500">
                    {request.requestedRole === "priest"
                      ? (isArabic ? "أب كاهن" : "Priest")
                      : (isArabic ? "مسؤول" : "Administrator")}
                    {request.serviceKey ? ` · ${SERVICE_LABELS[request.serviceKey][isArabic ? "ar" : "en"]}` : ""}
                  </p>
                  {request.applicantEmail ? (
                    <p className="text-xs text-slate-400" dir="ltr">{request.applicantEmail}</p>
                  ) : null}
                </div>
                <div className="flex gap-2">
                  <button type="button" className="btn sm" disabled={busy} onClick={() => void decideRoleRequest(request.id, "approve")}>
                    <Check className="h-4 w-4" aria-hidden="true" />
                    {isArabic ? "اعتماد" : "Approve"}
                  </button>
                  <button type="button" className="btn ghost sm" disabled={busy} onClick={() => void decideRoleRequest(request.id, "reject")}>
                    <X className="h-4 w-4" aria-hidden="true" />
                    {isArabic ? "رفض" : "Reject"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </article>
      ) : null}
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
      {serviceSchemaReady && serviceRequests.length > 0 ? (
        <article id="service-membership-requests" className="surface min-w-0 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-bold">{isArabic ? "طلبات الانضمام للخدمة" : "Service membership requests"}</h2>
              <p className="mt-1 text-sm text-slate-500">
                {isArabic
                  ? "حسابات سجّلت من صفحة التسجيل وتنتظر موافقة مسؤول الخدمة قبل الوصول إلى بياناتها."
                  : "Accounts created from registration that await a service administrator's approval before accessing its data."}
              </p>
            </div>
            <span className="rounded-full bg-indigo-100 px-2 py-1 text-xs font-bold text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">
              {serviceRequests.length}
            </span>
          </div>
          <ul className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
            {serviceRequests.map((request) => (
              <li key={request.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="font-semibold">{request.memberName}</p>
                  <p className="text-sm text-slate-500">
                    {request.service.name}
                    {" · "}
                    {request.role === "class_leader"
                      ? (isArabic ? "قائد فصل" : "Class leader")
                      : (isArabic ? "خادم" : "Servant")}
                  </p>
                  {request.phone ? (
                    <p className="text-xs text-slate-400" dir="ltr">{request.phone}</p>
                  ) : null}
                </div>
                <div className="flex gap-2">
                  <button type="button" className="btn sm" disabled={busy} onClick={() => void decideServiceRequest(request.id, "approve")}>
                    <Check className="h-4 w-4" aria-hidden="true" />
                    {isArabic ? "اعتماد" : "Approve"}
                  </button>
                  <button type="button" className="btn ghost sm" disabled={busy} onClick={() => void decideServiceRequest(request.id, "reject")}>
                    <X className="h-4 w-4" aria-hidden="true" />
                    {isArabic ? "رفض" : "Reject"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </article>
      ) : null}
    </section>
  );
}
