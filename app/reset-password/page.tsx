"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  KeyRound,
  Loader2,
  LogIn,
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
import {
  ChurchContextBar,
  useChurchContext,
} from "../components/auth/ChurchContextBar";
import { withChurchParam } from "../lib/church-context";
import { AuthHero, AuthTopRow } from "../components/auth/SundaySchoolAuth";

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
  const churchSubtitle =
    church.state === "ready" && church.name
      ? church.name
      : isAr
        ? "كنيسة السيدة العذراء مريم"
        : "St. Mary Coptic Orthodox Church";

  const copy = {
    directory: isAr ? "دليل الكنائس" : "Church directory",
    heroTitle: isAr
      ? "خطوة أخيرة للعودة إلى مساحتك الرعوية"
      : "One last step to return to your pastoral workspace",
    heroBody: isAr
      ? "أدخل رمز التحقق المرسل إلى بريدك الإلكتروني واختر كلمة مرور قوية جديدة لحماية حسابك."
      : "Enter the verification code sent to your email and choose a strong new password to protect your account.",
    heroNote: isAr
      ? "تُنهى جميع الجلسات السابقة تلقائياً عند تغيير كلمة المرور"
      : "All previous sessions are revoked automatically on password change",
    passwordHint: isAr
      ? "١٠ أحرف على الأقل، حرف ورقم"
      : "At least 10 characters, a letter and a number",
    hide: isAr ? "إخفاء" : "Hide",
    show: isAr ? "إظهار" : "Show",
  };

  const topContent = (
    <>
      <AuthTopRow
        isAr={isAr}
        onToggleLocale={() => setLocale(isAr ? "en" : "ar")}
        directoryLabel={copy.directory}
      />
      <ChurchContextBar context={church} />
      <h1>{t("reset.title")}</h1>
      <p className="ssa-sub">
        {checkingEmailDelivery
          ? t("common.loading")
          : emailDeliveryAvailable
            ? t("reset.subtitle")
            : t("forgot.temporarilyUnavailable")}
      </p>
    </>
  );

  const footerContent = (
    <footer className="ssa-foot">
      <Link href={withChurchParam("/login", church.slug)} className="ssa-link">
        <BackIcon aria-hidden="true" />
        <span>{t("auth.backToLogin")}</span>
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
          ) : success ? (
            <div className="ssa-form ssa-on">
              {topContent}
              <div className="ssa-statePanel">
                <div className="ssa-successBox" role="status">
                  <CheckCircle2 aria-hidden="true" />
                  <span>{t("reset.success")}</span>
                </div>
                <Link
                  href={withChurchParam("/login", church.slug)}
                  className="ssa-go"
                >
                  <LogIn aria-hidden="true" />
                  <span>{t("login.submit")}</span>
                </Link>
              </div>
              {footerContent}
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="ssa-form ssa-on">
              {topContent}

              <div className="ssa-field">
                <div className="ssa-f">
                  <input
                    id="email"
                    name="email"
                    type="email"
                    required
                    autoComplete="email"
                    dir="ltr"
                    placeholder=" "
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    disabled={loading}
                  />
                  <label htmlFor="email" className="ssa-t">
                    {t("register.email")} <em aria-hidden="true">*</em>
                  </label>
                </div>
              </div>

              <div className="ssa-field">
                <div className="ssa-f">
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
                    className="ssa-codeInput"
                  />
                  <label htmlFor="code" className="ssa-t">
                    {t("reset.codeLabel")} <em aria-hidden="true">*</em>
                  </label>
                </div>
              </div>

              <div className="ssa-grid">
                <div className="ssa-field">
                  <div className="ssa-f">
                    <input
                      id="password"
                      name="password"
                      type={showPassword ? "text" : "password"}
                      required
                      minLength={PASSWORD_MIN_LENGTH}
                      autoComplete="new-password"
                      aria-describedby="reset-password-hint"
                      placeholder=" "
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      disabled={loading}
                      className="ssa-pw"
                    />
                    <button
                      type="button"
                      className="ssa-chip ssa-eye"
                      onClick={(event) => {
                        event.preventDefault();
                        setShowPassword((prev) => !prev);
                      }}
                      disabled={loading}
                      aria-label={showPassword ? t("auth.hidePassword") : t("auth.showPassword")}
                    >
                      {showPassword ? copy.hide : copy.show}
                    </button>
                    <label htmlFor="password" className="ssa-t">
                      {t("reset.newPassword")} <em aria-hidden="true">*</em>
                    </label>
                  </div>
                  <span id="reset-password-hint" className="ssa-hint">
                    {copy.passwordHint}
                  </span>
                </div>

                <div className="ssa-field">
                  <div className="ssa-f">
                    <input
                      id="confirmPassword"
                      name="confirmPassword"
                      type={showConfirmPassword ? "text" : "password"}
                      required
                      minLength={PASSWORD_MIN_LENGTH}
                      autoComplete="new-password"
                      placeholder=" "
                      value={confirmPassword}
                      onChange={(event) => setConfirmPassword(event.target.value)}
                      disabled={loading}
                      className="ssa-pw"
                    />
                    <button
                      type="button"
                      className="ssa-chip ssa-eye"
                      onClick={(event) => {
                        event.preventDefault();
                        setShowConfirmPassword((prev) => !prev);
                      }}
                      disabled={loading}
                      aria-label={
                        showConfirmPassword ? t("auth.hidePassword") : t("auth.showPassword")
                      }
                    >
                      {showConfirmPassword ? copy.hide : copy.show}
                    </button>
                    <label htmlFor="confirmPassword" className="ssa-t">
                      {t("reset.confirmLabel")} <em aria-hidden="true">*</em>
                    </label>
                  </div>
                </div>
              </div>

              {error && (
                <div className="ssa-alert" role="alert">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading || code.length !== 6}
                className="ssa-go"
              >
                {loading ? (
                  <>
                    <Loader2 className="ssa-spinner" aria-hidden="true" />
                    <span>{t("reset.changing")}</span>
                  </>
                ) : (
                  <>
                    <KeyRound aria-hidden="true" />
                    <span>{t("reset.saveNew")}</span>
                  </>
                )}
              </button>

              <div className="ssa-resendRow">
                <button
                  type="button"
                  onClick={handleResend}
                  disabled={timer > 0 || resending || !email.trim()}
                  className="ssa-resendBtn"
                >
                  <RefreshCw
                    className={resending ? "ssa-spinIcon" : undefined}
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

              {footerContent}
            </form>
          )}
        </section>
      </div>
    </main>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <main className="ssa-root" aria-busy="true">
          <div className="ssa-loadingCard" aria-hidden="true" />
        </main>
      }
    >
      <ResetPasswordForm />
    </Suspense>
  );
}
