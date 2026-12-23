"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Loader2, Send, ShieldCheck } from "lucide-react";
import { ApiError, getEmailDeliveryStatus, requestPasswordReset } from "../lib/api";
import { useI18n } from "../lib/app-i18n";
import {
  ChurchContextBar,
  useChurchContext,
} from "../components/auth/ChurchContextBar";
import { withChurchParam } from "../lib/church-context";
import { AuthHero, AuthTopRow } from "../components/auth/SundaySchoolAuth";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [emailDeliveryAvailable, setEmailDeliveryAvailable] = useState(false);
  const [checkingEmailDelivery, setCheckingEmailDelivery] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const { t, locale, setLocale, direction } = useI18n();
  const church = useChurchContext();

  useEffect(() => {
    let active = true;
    void getEmailDeliveryStatus().then((available) => {
      if (active) {
        setEmailDeliveryAvailable(available);
        setCheckingEmailDelivery(false);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!emailDeliveryAvailable) {
      setError(t("forgot.temporarilyUnavailable"));
      return;
    }
    const normalizedEmail = email.trim().toLowerCase();

    if (!normalizedEmail) {
      setError(t("forgot.required"));
      return;
    }

    setLoading(true);
    setError(null);

    try {
      await requestPasswordReset(normalizedEmail, church.slug ?? undefined);
      router.push(
        withChurchParam(
          `/reset-password?email=${encodeURIComponent(normalizedEmail)}`,
          church.slug,
        ),
      );
    } catch (err: unknown) {
      setError(
        err instanceof ApiError && err.code === "EMAIL_DELIVERY_UNAVAILABLE"
          ? t("forgot.temporarilyUnavailable")
          : err instanceof Error
            ? err.message
            : t("forgot.failed"),
      );
    } finally {
      setLoading(false);
    }
  };

  const isAr = locale === "ar";
  const BackIcon = direction === "rtl" ? ArrowRight : ArrowLeft;
  const churchSubtitle =
    church.state === "ready" && church.name
      ? church.name
      : isAr
        ? "كنيسة السيدة العذراء مريم"
        : "St. Mary Coptic Orthodox Church";

  const copy = {
    directory: isAr ? "دليل الكنائس" : "Church directory",
    heroTitle: isAr
      ? "استعد وصولك إلى مساحتك الرعوية بأمان"
      : "Restore access to your pastoral workspace safely",
    heroBody: isAr
      ? "سنرسل رمز إعادة تعيين كلمة المرور إلى بريدك الإلكتروني المسجل لتتمكن من العودة لمتابعة فصلك فوراً."
      : "We will send password reset instructions to your registered email so you can return to your ministry right away.",
    heroNote: isAr
      ? "حماية كاملة لبيانات المخدومين وسجلات الكنيسة"
      : "Full protection for children's records and parish data",
    heading: isAr ? "نسيت كلمة المرور؟" : "Forgot password?",
    sub: isAr
      ? "أدخل بريدك الإلكتروني المسجل في الكنيسة وسنرسل لك تعليمات استعادة كلمة المرور."
      : "Enter your registered parish email and we will send you password recovery instructions.",
    emailLabel: isAr ? "البريد الإلكتروني المسجل" : "Registered email",
    emailHint: isAr
      ? "تأكد من فحص مجلد الرسائل غير المرغوب فيها إذا لم يصلك البريد خلال دقائق."
      : "Check your spam folder if you do not see the email within a few minutes.",
    noAccount: isAr ? "ليس لديك حساب؟ سجل الآن" : "Don't have an account? Register now",
  };

  const topContent = (
    <>
      <AuthTopRow
        isAr={isAr}
        onToggleLocale={() => setLocale(isAr ? "en" : "ar")}
        directoryLabel={copy.directory}
      />
      <ChurchContextBar context={church} />
      <h1>{copy.heading}</h1>
      <p className="ssa-sub">
        {checkingEmailDelivery ? t("common.loading") : copy.sub}
      </p>
    </>
  );

  const footerContent = (
    <footer className="ssa-foot ssa-foot--between">
      <Link href={withChurchParam("/login", church.slug)} className="ssa-link">
        <BackIcon aria-hidden="true" />
        <span>{t("auth.backToLogin")}</span>
      </Link>
      <Link href={withChurchParam("/register", church.slug)} className="ssa-link">
        {copy.noAccount}
      </Link>
    </footer>
  );

  return (
    <main className="ssa-root">
      <div className="ssa-card">
        <AuthHero
          isAr={isAr}
          churchName={churchSubtitle}
          title={copy.heroTitle}
          body={copy.heroBody}
          footer={
            <div className="ssa-heroNote">
              <ShieldCheck aria-hidden="true" />
              <span>{copy.heroNote}</span>
            </div>
          }
        />

        <section className="ssa-pane">
          {checkingEmailDelivery ? (
            <div className="ssa-form ssa-on" role="status">
              {topContent}
              <div className="ssa-infoBox">{t("common.loading")}</div>
              {footerContent}
            </div>
          ) : !emailDeliveryAvailable ? (
            <div className="ssa-form ssa-on" role="status">
              {topContent}
              <div className="ssa-warning">{t("forgot.temporarilyUnavailable")}</div>
              {footerContent}
            </div>
          ) : (
            <form onSubmit={handleSubmit} noValidate className="ssa-form ssa-on">
              {topContent}
              <div className="ssa-field">
                <div className="ssa-f">
                  <input
                    id="email"
                    name="email"
                    type="email"
                    required
                    inputMode="email"
                    autoComplete="email"
                    dir="ltr"
                    aria-describedby="forgot-email-hint"
                    placeholder=" "
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    disabled={loading}
                  />
                  <label htmlFor="email" className="ssa-t">
                    {copy.emailLabel} <em aria-hidden="true">*</em>
                  </label>
                </div>
                <span id="forgot-email-hint" className="ssa-hint">
                  {copy.emailHint}
                </span>
              </div>

              {error && (
                <div className="ssa-alert" role="alert">
                  {error}
                </div>
              )}

              <button type="submit" disabled={loading} className="ssa-go">
                {loading ? (
                  <>
                    <Loader2 className="ssa-spinner" aria-hidden="true" />
                    <span>{t("auth.sending")}</span>
                  </>
                ) : (
                  <>
                    <Send aria-hidden="true" />
                    <span>{t("auth.sendCode")}</span>
                  </>
                )}
              </button>

              {footerContent}
            </form>
          )}
        </section>
      </div>
    </main>
  );
}
