"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Church, MailCheck } from "lucide-react";
import { PublicFlowShell } from "@/app/components/public-site/PublicFlowShell";
import { sharedPublicCopy } from "@/app/components/public-site/shared-copy";
import { usePublicLocale } from "@/app/components/public-site/use-public-locale";

type RegistrationResponse = {
  pending?: boolean;
  emailSent?: boolean;
  expiresAt?: string;
  jobId?: string;
  provisioningToken?: string;
  message?: string;
};

type TurnstileApi = {
  render: (container: HTMLElement, options: Record<string, unknown>) => string;
  remove: (widgetId?: string) => void;
  reset: (widgetId?: string) => void;
};

const TURNSTILE_SCRIPT_ID = "turnstile-script";

function getTurnstile(): TurnstileApi | undefined {
  return (window as unknown as { turnstile?: TurnstileApi }).turnstile;
}

export default function RegisterChurchFlow() {
  const { flow, locale } = usePublicLocale();
  const sharedCopy = sharedPublicCopy[locale];
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pendingEmail, setPendingEmail] = useState("");
  const [captchaToken, setCaptchaToken] = useState("");
  const turnstileContainer = useRef<HTMLDivElement | null>(null);
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || "";

  useEffect(() => {
    if (!siteKey || pendingEmail) return;
    const container = turnstileContainer.current;
    if (!container) return;
    let cancelled = false;
    let widgetId: string | null = null;

    const render = () => {
      if (cancelled) return;
      const api = getTurnstile();
      if (!api) return;
      container.innerHTML = "";
      widgetId = api.render(container, {
        sitekey: siteKey,
        language: locale === "ar" ? "ar" : "en",
        callback: (token: string) => setCaptchaToken(token),
        "expired-callback": () => setCaptchaToken(""),
        "error-callback": () => setCaptchaToken(""),
      });
    };

    const api = getTurnstile();
    if (api) {
      render();
    } else {
      let script = document.getElementById(TURNSTILE_SCRIPT_ID) as HTMLScriptElement | null;
      if (!script) {
        script = document.createElement("script");
        script.id = TURNSTILE_SCRIPT_ID;
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }
      script.addEventListener("load", render);
    }

    return () => {
      cancelled = true;
      const current = getTurnstile();
      if (widgetId && current) {
        try {
          current.remove(widgetId);
        } catch {
          // Widget already unmounted.
        }
      }
    };
  }, [locale, pendingEmail, siteKey]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (siteKey && !captchaToken) {
      setError(locale === "ar" ? "يرجى إكمال التحقق الأمني أولًا." : "Please complete the security check first.");
      return;
    }
    setBusy(true);
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const adminName = String(form.get("adminName") || "").trim();
    const adminEmail = String(form.get("adminEmail") || "").trim();
    const adminPhone = String(form.get("adminPhone") || "").trim();
    const creationCode = String(form.get("creationCode") || "").trim();
    const payload = {
      churchName: String(form.get("churchName") || "").trim(),
      creationCode,
      city: String(form.get("city") || "").trim() || undefined,
      publishInDirectory: form.get("publishInDirectory") === "on",
      contactName: adminName,
      contactEmail: String(form.get("contactEmail") || "").trim() || null,
      contactPhone: String(form.get("contactPhone") || "").trim() || null,
      adminName,
      adminEmail,
      adminPhone,
      adminPassword: String(form.get("adminPassword") || ""),
      acceptTerms: form.get("acceptTerms") === "on",
      acceptPrivacy: form.get("acceptPrivacy") === "on",
      captchaToken: captchaToken || undefined,
    };

    try {
      const response = await fetch("/api/public/church-registrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await response.json() as RegistrationResponse;
      if (!response.ok) {
        setError(result.message || flow.requestError);
        if (siteKey) {
          const api = getTurnstile();
          if (api) api.reset();
          setCaptchaToken("");
        }
        return;
      }
      if (result.pending) {
        setPendingEmail(adminEmail);
        return;
      }
      // Legacy upstream contract: provisioning started synchronously.
      if (!result.jobId || !result.provisioningToken) {
        setError(result.message || flow.requestError);
        return;
      }
      window.sessionStorage.setItem(`ss:provision:${result.jobId}`, result.provisioningToken);
      router.push(`/register/church/provisioning?jobId=${encodeURIComponent(result.jobId)}`);
    } catch {
      setError(flow.requestError);
    } finally {
      const passwordInput = formElement.elements.namedItem("adminPassword");
      if (passwordInput instanceof HTMLInputElement) passwordInput.value = "";
      setBusy(false);
    }
  }

  const pendingTitle = locale === "ar" ? "تحقق من بريدك الإلكتروني" : "Check your email";
  const pendingBody = locale === "ar"
    ? `أرسلنا رابط تأكيد إلى ${pendingEmail}. افتح الرابط لإكمال تسجيل الكنيسة وبدء تجهيز مساحتها. الرابط صالح للاستخدام مرة واحدة ولمدة محدودة.`
    : `We sent a confirmation link to ${pendingEmail}. Open it to finish registering your church and start provisioning its workspace. The link is single-use and expires soon.`;
  const pendingHint = locale === "ar"
    ? "لم تجد الرسالة؟ تحقق من مجلد البريد غير المرغوب فيه، أو أعد المحاولة برابط تسجيل جديد."
    : "Cannot find it? Check your spam folder, or retry the form to request a new link.";

  return <PublicFlowShell>
    <div className={"pf-flowHeading"}>
      <span className={"pf-flowEyebrow"}>{sharedCopy.getStarted}</span>
      <h1>{pendingEmail ? pendingTitle : flow.registerTitle}</h1>
      <p className="font-semibold tracking-wide" dir="ltr" style={{ letterSpacing: "0.04em" }}>
        Sunday for Coptic Orthodox Churches
      </p>
      <p>{pendingEmail ? pendingBody : flow.registerLead}</p>
    </div>
    {pendingEmail ? <section className={"pf-statusCard"} aria-live="polite">
      <span className={"pf-statusIcon"}><MailCheck size={25} /></span>
      <p className={"pf-noticeMessage"}>{pendingHint}</p>
      <button
        className={"pf-flowAction"}
        type="button"
        onClick={() => { setPendingEmail(""); setError(""); setCaptchaToken(""); }}
      >
        {locale === "ar" ? "العودة إلى نموذج التسجيل" : "Back to registration form"}
      </button>
      <Link className={"pf-flowAction"} href="/">{locale === "ar" ? "الصفحة الرئيسية" : "Home"}</Link>
    </section> : <form className={`${"pf-flowCard"} ${"pf-flowForm"}`} onSubmit={submit}>
      <label className={"pf-field"}>رمز إنشاء الكنيسة *
        <input name="creationCode" placeholder="CC-XXXX-XXXX-XXXX" dir="ltr" autoComplete="off" required />
        <small>أدخل رمز إنشاء الكنيسة المعتمد والممنوح من المدير العام</small>
      </label>
      <label className={"pf-field"}>{flow.churchName}
        <input name="churchName" autoComplete="organization" minLength={2} maxLength={200} required />
        <small>{flow.churchNameHint}</small>
      </label>
      <label className={"pf-field"}>{flow.city}
        <input name="city" autoComplete="address-level2" maxLength={120} />
        <small>{flow.cityHint}</small>
      </label>
      <label className={"pf-field"}>{flow.churchEmail}
        <input name="contactEmail" type="email" autoComplete="off" maxLength={320} />
      </label>
      <label className={"pf-field"}>{flow.churchPhone}
        <input name="contactPhone" type="tel" autoComplete="off" maxLength={30} />
      </label>
      <label className={"pf-checkField"}>
        <input type="checkbox" name="publishInDirectory" />
        <span>{flow.publish}</span>
      </label>
      <hr />
      <label className={"pf-field"}>{flow.adminName}<input name="adminName" autoComplete="name" maxLength={160} required /></label>
      <label className={"pf-field"}>{flow.email}<input name="adminEmail" type="email" autoComplete="email" maxLength={320} required /></label>
      <label className={"pf-field"}>{flow.phone}<input name="adminPhone" type="tel" autoComplete="tel" maxLength={30} required /></label>
      <label className={"pf-field"}>{flow.password}
        <input name="adminPassword" type="password" autoComplete="new-password" minLength={12} maxLength={128} required />
        <small>{flow.passwordHint}</small>
      </label>
      <label className={"pf-checkField"}><input type="checkbox" name="acceptTerms" required /><span>{flow.acceptTerms} <Link href="/terms">{sharedCopy.readDraft}</Link></span></label>
      <label className={"pf-checkField"}><input type="checkbox" name="acceptPrivacy" required /><span>{flow.acceptPrivacy} <Link href="/privacy">{sharedCopy.readDraft}</Link></span></label>
      {siteKey && <div ref={turnstileContainer} className={"pf-turnstile"} />}
      {error && <p className={"pf-errorMessage"} role="alert">{error}</p>}
      <button className={"pf-formButton"} type="submit" disabled={busy}>
        <Church size={17} aria-hidden="true" />{busy ? flow.submitting : flow.submit}<ArrowUpRight size={16} aria-hidden="true" />
      </button>
    </form>}
  </PublicFlowShell>;
}
