"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  KeyRound,
  Languages,
  Mail,
  Send,
  ShieldCheck,
} from "lucide-react";
import { ApiError, getEmailDeliveryStatus, requestPasswordReset } from "../lib/api";
import { useI18n } from "../lib/app-i18n";
import { useChurchContext } from "../components/auth/ChurchContextBar";
import { withChurchParam } from "../lib/church-context";
import { brandFor } from "../lib/branding";

function CrossMark({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M12 3v18M7 9h10" />
    </svg>
  );
}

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
  const brand = brandFor(locale);
  const churchSubtitle =
    church.state === "ready" && church.name
      ? church.name
      : isAr
        ? "كنيسة السيدة العذراء مريم"
        : "St. Mary Coptic Orthodox Church";

  const copy = {
    brandTitle: isAr ? "مدارس الأحد" : "Sunday School",
    badge: isAr ? "استعادة الحساب" : "Account Recovery",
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
    subDesktop: isAr
      ? "أدخل بريدك الإلكتروني المسجل في الكنيسة وسنرسل لك تعليمات استعادة كلمة المرور."
      : "Enter your registered parish email and we will send you password recovery instructions.",
    subMobile: isAr
      ? "أدخل بريدك الإلكتروني المسجل في الكنيسة وسنرسل لك رمزاً لإعادة تعيين كلمة المرور."
      : "Enter your registered parish email to receive a password reset code.",
    emailLabel: isAr ? "البريد الإلكتروني المسجل" : "Registered email",
    emailHint: isAr
      ? "تأكد من فحص مجلد الرسائل غير المرغوب فيها إذا لم يصلك البريد خلال دقائق."
      : "Check your spam folder if you do not see the email within a few minutes.",
    noAccount: isAr ? "ليس لديك حساب؟ سجل الآن" : "Don't have an account? Register now",
    switchLangLabel: isAr ? "EN" : "عربي",
  };

  return (
    <main className="auth-screens">
      {/* Compact mobile church header (< lg) */}
      <header className="auth-mobileHeader">
        <div className="auth-mobileBrand">
          <div className="auth-mobileLogo">
            <CrossMark />
          </div>
          <div className="auth-mobileBrandText">
            <span className="auth-mobileBrandTitle">{copy.brandTitle}</span>
            <span className="auth-mobileChurch" dir="auto">
              {churchSubtitle}
            </span>
          </div>
        </div>
        <div className="auth-mobileHeaderActions">
          <button
            type="button"
            onClick={() => setLocale(isAr ? "en" : "ar")}
            aria-label={isAr ? "Switch to English" : "التبديل إلى العربية"}
            className="auth-iconBtn"
          >
            <Languages aria-hidden="true" />
          </button>
          <span className="auth-badge">{copy.badge}</span>
        </div>
      </header>

      {/* Split grid: desktop brand panel + elevated recovery card */}
      <div className="auth-grid">
        <section className="auth-brandPanel">
          <div className="auth-brandTop">
            <div className="auth-brandIdentity">
              <div className="auth-brandLogo">
                <CrossMark />
              </div>
              <div className="auth-brandIdentityText">
                <span className="auth-brandTitle">{copy.brandTitle}</span>
                <span className="auth-brandSub">{brand.englishName}</span>
              </div>
            </div>

            <div className="auth-churchPill">
              <span className="auth-churchPillDot" aria-hidden="true" />
              <span className="auth-churchPillText" dir="auto">
                {churchSubtitle}
              </span>
            </div>
          </div>

          <div className="auth-brandHero">
            <h1 className="auth-brandHeroTitle">{copy.heroTitle}</h1>
            <p className="auth-brandHeroText">{copy.heroBody}</p>
          </div>

          <div className="auth-brandNote">
            <ShieldCheck aria-hidden="true" />
            <span>{copy.heroNote}</span>
          </div>
        </section>

        <article className="auth-formCard">
          <div className="auth-cardTop">
            {/* Desktop utility row */}
            <div className="auth-utilityRow">
              <span className="auth-headerBadge">
                <KeyRound aria-hidden="true" />
                <span>{copy.badge}</span>
              </span>
              <div className="auth-utilityGroup">
                <Link href="/" className="auth-utilityLink">
                  <BackIcon aria-hidden="true" />
                  <span>{t("common.backHome")}</span>
                </Link>
                <button
                  type="button"
                  onClick={() => setLocale(isAr ? "en" : "ar")}
                  aria-label={isAr ? "Switch to English" : "التبديل إلى العربية"}
                  className="auth-utilityLink"
                >
                  <Languages aria-hidden="true" />
                  <span>{copy.switchLangLabel}</span>
                </button>
              </div>
            </div>

            <header className="auth-cardHeader">
              <h2 className="auth-heading">{copy.heading}</h2>
              <p className="auth-subtitle">
                {checkingEmailDelivery ? (
                  t("common.loading")
                ) : (
                  <>
                    <span className="auth-desktopOnly">{copy.subDesktop}</span>
                    <span className="auth-mobileOnly">{copy.subMobile}</span>
                  </>
                )}
              </p>
            </header>

            {checkingEmailDelivery ? (
              <div className="auth-infoBox" role="status">
                {t("common.loading")}
              </div>
            ) : !emailDeliveryAvailable ? (
              <div className="auth-warning" role="status">
                {t("forgot.temporarilyUnavailable")}
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="auth-form">
                <div className="auth-field">
                  <label htmlFor="email" className="auth-label">
                    {copy.emailLabel}
                  </label>
                  <div className="auth-inputWrap">
                    <span className="auth-inputIcon" aria-hidden="true">
                      <Mail />
                    </span>
                    <input
                      id="email"
                      type="email"
                      required
                      inputMode="email"
                      autoComplete="email"
                      dir="ltr"
                      aria-describedby="forgot-email-hint"
                      placeholder={t("auth.emailPlaceholder")}
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      disabled={loading}
                      className="auth-input has-icon"
                    />
                  </div>
                  <span
                    id="forgot-email-hint"
                    className="auth-fieldHint auth-desktopOnly"
                  >
                    {copy.emailHint}
                  </span>
                </div>

                {error && (
                  <div className="auth-alert" role="alert">
                    {error}
                  </div>
                )}

                <button type="submit" disabled={loading} className="auth-submit">
                  {loading ? (
                    <svg
                      className="auth-spinner"
                      fill="none"
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                    >
                      <circle
                        cx="12"
                        cy="12"
                        r="10"
                        stroke="currentColor"
                        strokeWidth="4"
                        opacity="0.25"
                      />
                      <path
                        fill="currentColor"
                        d="M4 12a8 8 0 018-8v8H4z"
                        opacity="0.75"
                      />
                    </svg>
                  ) : (
                    <Send aria-hidden="true" />
                  )}
                  <span>{loading ? t("auth.sending") : t("auth.sendCode")}</span>
                </button>
              </form>
            )}
          </div>

          {/* Desktop footer */}
          <footer className="auth-cardFooter auth-cardFooter--between">
            <Link
              href={withChurchParam("/login", church.slug)}
              className="auth-backLink"
            >
              <BackIcon aria-hidden="true" />
              <span>{t("auth.backToLogin")}</span>
            </Link>
            <Link
              href={withChurchParam("/register", church.slug)}
              className="auth-mutedLink"
            >
              {copy.noAccount}
            </Link>
          </footer>
        </article>
      </div>

      {/* Compact mobile footer (< lg) */}
      <footer className="auth-mobileFooter">
        <Link
          href={withChurchParam("/login", church.slug)}
          className="auth-backLink auth-touchLink"
        >
          <BackIcon aria-hidden="true" />
          <span>{t("auth.backToLogin")}</span>
        </Link>
        <div className="auth-footerMeta">
          <Link href="/">{t("common.backHome")}</Link>
          <span aria-hidden="true">·</span>
          <span>{brand.englishName}</span>
        </div>
      </footer>
    </main>
  );
}
