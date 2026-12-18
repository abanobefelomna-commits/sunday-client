"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BadgeCheck, MailWarning } from "lucide-react";
import { PublicFlowShell } from "@/app/components/public-site/PublicFlowShell";
import { sharedPublicCopy } from "@/app/components/public-site/shared-copy";
import { usePublicLocale } from "@/app/components/public-site/use-public-locale";

type VerifyResponse = {
  jobId?: string;
  provisioningToken?: string;
  message?: string;
  code?: string;
};

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,200}$/;

export default function ChurchVerifyFlow() {
  const { flow, locale } = usePublicLocale();
  const sharedCopy = sharedPublicCopy[locale];
  const router = useRouter();
  const [phase, setPhase] = useState<"checking" | "error" | "success">("checking");
  const [error, setError] = useState("");
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const verify = async () => {
      // Defer state updates out of the effect's synchronous phase.
      await Promise.resolve();
      const token = new URLSearchParams(window.location.search).get("token") || "";
      if (!TOKEN_PATTERN.test(token)) {
        setError(locale === "ar"
          ? "رابط التحقق غير صالح. اطلب رسالة تحقق جديدة من صفحة تسجيل الكنيسة."
          : "This verification link is invalid. Request a new link from the church registration page.");
        setPhase("error");
        return;
      }
      try {
        const response = await fetch("/api/public/church-registrations/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token }),
          cache: "no-store",
        });
        const result = await response.json() as VerifyResponse;
        if (!response.ok || !result.jobId || !result.provisioningToken) {
          setError(result.message || (locale === "ar"
            ? "تعذر التحقق من الرابط الآن. حاول مرة أخرى."
            : "Could not verify this link right now. Please try again."));
          setPhase("error");
          return;
        }
        window.sessionStorage.setItem(`ss:provision:${result.jobId}`, result.provisioningToken);
        setPhase("success");
        router.replace(`/register/church/provisioning?jobId=${encodeURIComponent(result.jobId)}`);
      } catch {
        setError(flow.requestError);
        setPhase("error");
      }
    };
    void verify();
  }, [flow.requestError, locale, router]);

  const copy = locale === "ar"
    ? {
        eyebrow: "تأكيد البريد الإلكتروني",
        checking: "جارٍ التحقق من رابط البريد…",
        checkingLead: "يرجى الانتظار بينما نؤكد بريدك الإلكتروني ونبدأ تجهيز مساحة الكنيسة.",
        success: "تم التحقق بنجاح",
        successLead: "سيتم نقلك إلى صفحة تجهيز الكنيسة الآن.",
        error: "تعذر إكمال التحقق",
        retry: "العودة إلى نموذج التسجيل",
      }
    : {
        eyebrow: "Email verification",
        checking: "Verifying your email link…",
        checkingLead: "Please wait while we confirm your email and start provisioning the church workspace.",
        success: "Verified successfully",
        successLead: "Redirecting you to the church provisioning page.",
        error: "Verification failed",
        retry: "Back to the registration form",
      };

  return <PublicFlowShell>
    <div className={"pf-flowHeading"}>
      <span className={"pf-flowEyebrow"}>{copy.eyebrow}</span>
      <h1>{phase === "checking" ? copy.checking : phase === "success" ? copy.success : copy.error}</h1>
      <p>{phase === "checking" ? copy.checkingLead : phase === "success" ? copy.successLead : error}</p>
    </div>
    <section className={"pf-statusCard"} aria-live="polite">
      <span className={"pf-statusIcon"}>
        {phase === "error" ? <MailWarning size={25} /> : phase === "success" ? <BadgeCheck size={25} /> : <span className={"pf-spinner"} />}
      </span>
      {phase === "error" && <>
        <p className={"pf-noticeMessage"}>{error}</p>
        <Link className={"pf-flowAction"} href="/register/church">{copy.retry}</Link>
        <Link className={"pf-flowAction"} href="/">{locale === "ar" ? "الصفحة الرئيسية" : "Home"}</Link>
      </>}
      {phase === "success" && <p className={"pf-noticeMessage"}>{sharedCopy.getStarted}</p>}
    </section>
  </PublicFlowShell>;
}
