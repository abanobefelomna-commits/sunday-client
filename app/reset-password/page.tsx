"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Languages,
  Lock,
  LogIn,
  Mail,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { ApiError, getEmailDeliveryStatus, requestPasswordReset, resetPassword } from "../lib/api";
import {
  PASSWORD_MIN_LENGTH,
  passwordPolicyIssue,
  passwordPolicyMessageKey,
} from "../lib/password-policy";
import { useI18n, type AppMessageKey } from "../lib/app-i18n";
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

function ResetPasswordForm() {
  const searchParams = useSearchParams();
  const [email, setEmail] = useState(searchParams.get("email") || "");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [emailDeliveryAvailable, setEmailDeliveryAvailable] = useState(false);
  const [checkingEmailDelivery, setCheckingEmailDelivery] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [timer, setTimer] = useState(60);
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

  useEffect(() => {
    if (timer <= 0) return;
    const timeout = setTimeout(() => setTimer((current) => current - 1), 1000);
    return () => clearTimeout(timeout);
  }, [timer]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!emailDeliveryAvailable) {
      setError(t("forgot.temporarilyUnavailable"));
      return;
    }
    const normalizedEmail = email.trim().toLowerCase();

    if (code.length !== 6) {
      setError(t("reset.codeLength"));
      return;
    }
    const policyIssue = passwordPolicyIssue(password);
    if (policyIssue) {
      setError(t(passwordPolicyMessageKey(policyIssue) as AppMessageKey));
      return;
    }
    if (password !== confirmPassword) {
      setError(t("reset.mismatch"));
      return;
    }

    setLoading(true);
    setError(null);

    try {
      await resetPassword({
        email: normalizedEmail,
        code,
        newPassword: password,
        ...(church.slug ? { church: church.slug } : {}),
      });
      setSuccess(true);
    } catch (err: unknown) {
      setError(
        err instanceof ApiError && err.code === "EMAIL_DELIVERY_UNAVAILABLE"
          ? t("forgot.temporarilyUnavailable")
          : err instanceof Error
            ? err.message
            : t("reset.changeFailed"),
      );
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    if (!emailDeliveryAvailable || timer > 0 || resending || !email.trim()) return;

    setResending(true);
    setError(null);

    try {
      await requestPasswordReset(email.trim().toLowerCase(), church.slug ?? undefined);
      setTimer(60);
    } catch (err: unknown) {
      setError(
        err instanceof ApiError && err.code === "EMAIL_DELIVERY_UNAVAILABLE"
          ? t("forgot.temporarilyUnavailable")
          : err instanceof Error
            ? err.message
            : t("reset.resendFailed"),
      );
    } finally {
      setResending(false);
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
    badge: isAr ? "تعيين كلمة المرور" : "Reset Password",
    heroTitle: isAr
      ? "خطوة أخيرة للعودة إلى مساحتك الرعوية"
      : "One last step to return to your pastoral workspace",
    heroBody: isAr
      ? "أدخل رمز التحقق المرسل إلى بريدك الإلكتروني واختر كلمة مرور قوية جديدة لحماية حسابك."
      : "Enter the verification code sent to your email and choose a strong new password to protect your account.",
    heroNote: isAr
      ? "تُنهى جميع الجلسات السابقة تلقائياً عند تغيير كلمة المرور"
      : "All previous sessions are revoked automatically on password change",
    switchLangLabel: isAr ? "EN" : "عربي",
    passwordHint: isAr
      ? "١٠ أحرف على الأقل، حرف ورقم"
      : "At least 10 characters, a letter and a number",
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

      {/* Split grid: desktop brand panel + elevated reset card */}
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
              <h2 className="auth-heading">{t("reset.title")}</h2>
              <p className="auth-subtitle">
                {checkingEmailDelivery
                  ? t("common.loading")
                  : emailDeliveryAvailable
                    ? t("reset.subtitle")
                    : t("forgot.temporarilyUnavailable")}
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
            ) : success ? (
              <div className="auth-statePanel">
                <div className="auth-successBox" role="status">
                  <CheckCircle2 aria-hidden="true" />
                  <span>{t("reset.success")}</span>
                </div>
                <Link
                  href={withChurchParam("/login", church.slug)}
                  className="auth-submitLink"
                >
                  <LogIn aria-hidden="true" />
                  <span>{t("login.submit")}</span>
                </Link>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="auth-form">
                <div className="auth-field">
                  <label htmlFor="email" className="auth-label">
                    {t("register.email")}
                  </label>
                  <div className="auth-inputWrap">
                    <span className="auth-inputIcon" aria-hidden="true">
                      <Mail />
                    </span>
                    <input
                      id="email"
                      name="email"
                      type="email"
                      required
                      autoComplete="email"
                      dir="ltr"
                      placeholder={t("auth.emailPlaceholder")}
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      disabled={loading}
                      className="auth-input has-icon"
                    />
                  </div>
                </div>

                <div className="auth-field">
                  <label htmlFor="code" className="auth-label">
                    {t("reset.codeLabel")}
                  </label>
                  <input
                    id="code"
                    name="code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    required
                    dir="ltr"
                    placeholder="000000"
                    value={code}
                    onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
                    disabled={loading}
                    className="auth-codeInput auth-codeInput--otp"
                  />
                </div>

                <div className="auth-fieldGrid">
                  <div className="auth-field">
                    <label htmlFor="password" className="auth-label">
                      {t("reset.newPassword")}
                    </label>
                    <div className="auth-inputWrap">
                      <span className="auth-inputIcon" aria-hidden="true">
                        <Lock />
                      </span>
                      <input
                        id="password"
                        name="password"
                        type={showPassword ? "text" : "password"}
                        required
                        minLength={PASSWORD_MIN_LENGTH}
                        autoComplete="new-password"
                        aria-describedby="reset-password-hint"
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        disabled={loading}
                        className="auth-input has-icon has-toggle"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        disabled={loading}
                        aria-label={showPassword ? t("auth.hidePassword") : t("auth.showPassword")}
                        className="auth-toggleBtn"
                      >
                        {showPassword ? (
                          <EyeOff aria-hidden="true" />
                        ) : (
                          <Eye aria-hidden="true" />
                        )}
                      </button>
                    </div>
                    <span id="reset-password-hint" className="auth-fieldHint">
                      {copy.passwordHint}
                    </span>
                  </div>

                  <div className="auth-field">
                    <label htmlFor="confirmPassword" className="auth-label">
                      {t("reset.confirmLabel")}
                    </label>
                    <div className="auth-inputWrap">
                      <span className="auth-inputIcon" aria-hidden="true">
                        <Lock />
                      </span>
                      <input
                        id="confirmPassword"
                        name="confirmPassword"
                        type={showConfirmPassword ? "text" : "password"}
                        required
                        minLength={PASSWORD_MIN_LENGTH}
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(event) => setConfirmPassword(event.target.value)}
                        disabled={loading}
                        className="auth-input has-icon has-toggle"
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirmPassword((prev) => !prev)}
                        disabled={loading}
                        aria-label={
                          showConfirmPassword ? t("auth.hidePassword") : t("auth.showPassword")
                        }
                        className="auth-toggleBtn"
                      >
                        {showConfirmPassword ? (
                          <EyeOff aria-hidden="true" />
                        ) : (
                          <Eye aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                {error && (
                  <div className="auth-alert" role="alert">
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading || code.length !== 6}
                  className="auth-submit"
                >
                  {loading ? (
                    <>
                      <svg
                        className="auth-spinner"
                        fill="none"
                        viewBox="0 0 24 24"
                        aria-hidden="true"
                      >
                        <circle
                          className="opacity-25"
                          cx="12"
                          cy="12"
                          r="10"
                          stroke="currentColor"
                          strokeWidth="4"
                        />
                        <path
                          className="opacity-75"
                          fill="currentColor"
                          d="M4 12a8 8 0 018-8v8H4z"
                        />
                      </svg>
                      <span>{t("reset.changing")}</span>
                    </>
                  ) : (
                    <>
                      <KeyRound aria-hidden="true" />
                      <span>{t("reset.saveNew")}</span>
                    </>
                  )}
                </button>

                <div className="auth-resendRow">
                  <button
                    type="button"
                    onClick={handleResend}
                    disabled={timer > 0 || resending || !email.trim()}
                    className="auth-resendBtn"
                  >
                    <RefreshCw
                      className={resending ? "auth-spinIcon" : undefined}
                      aria-hidden="true"
                    />
                    <span>
                      {resending
                        ? t("reset.resending")
                        : timer > 0
                          ? t("reset.resendIn", { seconds: timer })
                          : t("reset.resend")}
                    </span>
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Desktop footer */}
          <footer className="auth-cardFooter">
            <Link
              href={withChurchParam("/login", church.slug)}
              className="auth-backLink"
            >
              <BackIcon aria-hidden="true" />
              <span>{t("auth.backToLogin")}</span>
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

export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <main className="auth-screens">
          <div className="auth-loadingCard" aria-busy="true" />
        </main>
      }
    >
      <ResetPasswordForm />
    </Suspense>
  );
}
