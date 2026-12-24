"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { BadgeCheck, Church, ShieldCheck } from "lucide-react";
import { PublicFlowShell } from "@/app/components/public-site/PublicFlowShell";
import { usePublicLocale } from "@/app/components/public-site/use-public-locale";

type ProvisionStatus = {
  status?: "queued" | "running" | "succeeded" | "failed" | "canceled";
  progress?: number;
  canRetry?: boolean;
  error?: { code?: string; message?: string } | null;
};

export default function ChurchProvisioningFlow() {
  const { flow, locale } = usePublicLocale();
  const [jobId, setJobId] = useState("");
  const [token, setToken] = useState("");
  const [status, setStatus] = useState<ProvisionStatus | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("jobId") || "";
    if (!/^[0-9a-f-]{36}$/i.test(id)) {
      window.setTimeout(() => setUnavailable(true), 0);
      return;
    }
    const storedToken = window.sessionStorage.getItem(`ss:provision:${id}`) || "";
    window.setTimeout(() => {
      setJobId(id);
      setToken(storedToken);
    }, 0);
  }, []);

  const jobStatus = status?.status;
  const canRetry = status?.canRetry;

  useEffect(() => {
    if (!jobId || !token || jobStatus === "succeeded" || (jobStatus === "failed" && !canRetry)) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const response = await fetch(`/api/public/church-registrations/${jobId}/status`, {
          headers: { "X-Provisioning-Token": token },
          cache: "no-store",
        });
        const value = await response.json() as ProvisionStatus;
        if (!active) return;
        if (!response.ok) throw new Error("status unavailable");
        setStatus(value);
        setUnavailable(false);
      } catch {
        if (active) setUnavailable(true);
      }
      if (active) timer = setTimeout(poll, 4000);
    };
    void poll();
    return () => { active = false; if (timer) clearTimeout(timer); };
  }, [jobId, token, jobStatus, canRetry]);

  const completed = status?.status === "succeeded";
  const failed = (status?.status === "failed" && !status.canRetry) || status?.status === "canceled";
  const progress = Math.max(0, Math.min(100, status?.progress ?? 8));

  return <PublicFlowShell>
    <div className={"pf-flowHeading"}>
      <span className={"pf-flowEyebrow"}>{flow.registerTitle}</span>
      <h1>{completed ? flow.churchCode : flow.provisioningTitle}</h1>
      <p>{completed ? flow.requestPending : flow.provisioningLead}</p>
    </div>
    <section className={"pf-statusCard"} aria-live="polite">
      <span className={"pf-statusIcon"}>{completed ? <BadgeCheck size={25} /> : failed ? <Church size={25} /> : <span className={"pf-spinner"} />}</span>
      {completed ? <>
        <h2>{flow.churchCode}</h2>
        <p className={"pf-noticeMessage"}>
          <ShieldCheck size={16} />
          {locale === "ar"
            ? "سجّل الدخول إلى حساب مسؤول الكنيسة لعرض كود العضوية وإدارته بأمان."
            : "Sign in to a church administrator account to view and manage the membership code securely."}
        </p>
        <Link className={"pf-flowAction"} href="/login">{flow.signIn}</Link>
      </> : failed ? <>
        <h2>{flow.provisioningFailed}</h2>
      </> : <>
        <h2>{flow.provisioningWait}</h2>
        <div className={"pf-progressTrack"} role="progressbar" aria-label={flow.provisioningWait} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
          <span style={{ width: `${progress}%` }} />
        </div>
        {unavailable && <p className={"pf-noticeMessage"}>{flow.requestError}</p>}
        {!token && <p className={"pf-noticeMessage"}>{flow.requestError}</p>}
        {jobId && <small>{jobId}</small>}
      </>}
    </section>
  </PublicFlowShell>;
}
