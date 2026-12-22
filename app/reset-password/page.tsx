"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  KeyRound,
  Languages,
  Lock,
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
  };

  return (
    <main className="min-h-screen bg-[#F7F9FC] text-[#191B23] antialiased flex flex-col justify-between lg:justify-center items-center px-4 py-6 lg:px-8 lg:py-8 overflow-x-hidden">
      {/* Compact Mobile Header (< lg) */}
      <header className="w-full max-w-md mx-auto flex lg:hidden items-center justify-between gap-3 pt-1 pb-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-11 h-11 rounded-[12px] bg-gradient-to-br from-[#2563EB] to-[#7C5C78] flex items-center justify-center shrink-0 shadow-[0_4px_12px_-2px_rgba(37,99,235,0.28)]">
            <CrossMark className="w-5 h-5 text-white" />
          </div>
          <div className="flex flex-col min-w-0">
            <span className="font-bold text-[18px] leading-[26px] text-[#191B23] truncate">
              {copy.brandTitle}
            </span>
            <span className="text-[12px] leading-[18px] font-medium text-[#434655] truncate" dir="auto">
              {churchSubtitle}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setLocale(isAr ? "en" : "ar")}
            aria-label={isAr ? "Switch to English" : "التبديل إلى العربية"}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white border border-[#D6DAE6] text-[#434655] hover:text-[#191B23] hover:bg-[#F3F3FE] transition-colors"
          >
            <Languages className="h-4 w-4" aria-hidden="true" />
          </button>
          <span className="px-2.5 py-1 rounded-full bg-[#EEF0FF] text-[#004AC6] text-[12px] leading-[18px] font-medium">
            {copy.badge}
          </span>
        </div>
      </header>

      {/* Main Split Grid */}
      <div className="w-full max-w-md lg:max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Desktop Pastoral Brand Panel */}
        <section className="hidden lg:flex lg:col-span-5 rounded-[20px] bg-gradient-to-br from-[#004AC6] via-[#3B5BDB] to-[#7C5C78] text-white p-8 flex-col justify-between gap-8 shadow-[0_8px_24px_-4px_rgba(25,27,35,0.08)]">
          <div className="flex flex-col gap-6">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-[16px] bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
                <CrossMark className="w-6 h-6 text-white" />
              </div>
              <div className="flex flex-col min-w-0">
                <span className="text-[18px] leading-[26px] font-bold text-white">
                  {copy.brandTitle}
                </span>
                <span className="text-[12px] leading-[18px] font-medium text-[#EEF0FF] truncate">
                  {brand.englishName}
                </span>
              </div>
            </div>

            <div className="inline-flex items-center gap-2 self-start px-4 py-1.5 rounded-full bg-[#004AC6] border border-white/25">
              <span className="w-2 h-2 rounded-full bg-[#ECFDF5]" aria-hidden="true" />
              <span className="text-[12px] leading-[18px] font-medium text-white" dir="auto">
                {churchSubtitle}
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-4">
            <h1 className="text-[28px] leading-[36px] font-bold text-white text-balance">
              {copy.heroTitle}
            </h1>
            <p className="text-[14px] leading-[22px] text-[#EEF0FF] text-pretty">
              {copy.heroBody}
            </p>
          </div>

          <div className="pt-4 border-t border-white/20 flex items-center gap-2.5">
            <ShieldCheck className="h-5 w-5 text-white shrink-0" aria-hidden="true" />
            <span className="text-[14px] leading-[22px] text-[#EEF0FF]">{copy.heroNote}</span>
          </div>
        </section>

        {/* Reset Password Card */}
        <article className="lg:col-span-7 bg-white border border-[#D6DAE6] rounded-[20px] p-6 lg:p-8 shadow-[0_8px_24px_-4px_rgba(25,27,35,0.06)] flex flex-col justify-between gap-6">
          <div className="flex flex-col gap-5">
            <div className="hidden lg:flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#EEF0FF] text-[#004AC6] text-[12px] leading-[18px] font-medium">
                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{copy.badge}</span>
              </span>
              <div className="flex items-center gap-2">
                <Link
                  href="/"
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#F3F3FE] border border-[#D6DAE6] px-3 py-1.5 text-[12px] font-semibold text-[#434655] hover:text-[#191B23] hover:bg-[#EDEDF9] transition-colors"
                >
                  <BackIcon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t("common.backHome")}</span>
                </Link>
                <button
                  type="button"
                  onClick={() => setLocale(isAr ? "en" : "ar")}
                  aria-label={isAr ? "Switch to English" : "التبديل إلى العربية"}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#F3F3FE] border border-[#D6DAE6] px-3 py-1.5 text-[12px] font-semibold text-[#191B23] hover:bg-[#EDEDF9] transition-colors"
                >
                  <Languages className="h-3.5 w-3.5 text-[#004AC6]" aria-hidden="true" />
                  <span>{copy.switchLangLabel}</span>
                </button>
              </div>
            </div>

            <header className="flex flex-col gap-1">
              <h2 className="text-[22px] leading-[30px] lg:text-[28px] lg:leading-[36px] font-bold text-[#191B23]">
                {t("reset.title")}
              </h2>
              <p className="text-[14px] leading-[22px] text-[#434655] text-pretty">
                {checkingEmailDelivery
                  ? t("common.loading")
                  : emailDeliveryAvailable
                    ? t("reset.subtitle")
                    : t("forgot.temporarilyUnavailable")}
              </p>
            </header>

            {checkingEmailDelivery ? (
              <div className="p-4 rounded-[12px] bg-[#F3F3FE] text-[14px] text-[#434655] text-center" role="status">
                {t("common.loading")}
              </div>
            ) : !emailDeliveryAvailable ? (
              <div
                className="p-4 rounded-[12px] bg-[#FEF3C7] border border-[#B45309]/30 text-[#92400E] text-[14px] font-medium text-center"
                role="status"
              >
                {t("forgot.temporarilyUnavailable")}
              </div>
            ) : success ? (
              <div className="flex flex-col gap-4">
                <div className="flex items-center gap-2.5 p-4 rounded-[12px] bg-[#ECFDF5] border border-[#047857]/30 text-[#065F46] text-[14px] font-semibold">
                  <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span>{t("reset.success")}</span>
                </div>
                <Link
                  href={withChurchParam("/login", church.slug)}
                  className="w-full inline-flex items-center justify-center gap-2 min-h-[48px] px-6 py-2.5 rounded-[12px] bg-[#2563EB] text-white text-[14px] leading-[20px] font-semibold hover:bg-[#004AC6] transition-colors duration-150"
                >
                  {t("login.submit")}
                </Link>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="flex flex-col gap-4 text-start">
                <label htmlFor="email" className="flex flex-col gap-1.5 w-full">
                  <span className="text-[14px] leading-[20px] font-semibold text-[#191B23]">
                    {t("register.email")}
                  </span>
                  <div className="relative flex items-center">
                    <Mail className="pointer-events-none absolute start-4 h-5 w-5 text-[#737686]" aria-hidden="true" />
                    <input
                      id="email"
                      type="email"
                      required
                      autoComplete="email"
                      dir="ltr"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      disabled={loading}
                      className="w-full min-h-[48px] ps-12 pe-4 py-2 rounded-[12px] bg-white border border-[#D6DAE6] text-[#191B23] text-[15px] focus:border-[#2563EB] focus:ring-2 focus:ring-[#EEF0FF] focus:outline-none transition-colors duration-150"
                    />
                  </div>
                </label>

                <label htmlFor="code" className="flex flex-col gap-1.5 w-full">
                  <span className="text-[14px] leading-[20px] font-semibold text-[#191B23]">
                    {t("reset.codeLabel")}
                  </span>
                  <input
                    id="code"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    dir="ltr"
                    placeholder="000000"
                    className="w-full min-h-[52px] px-4 py-2 rounded-[12px] bg-white border border-[#D6DAE6] text-[#191B23] text-center text-2xl tracking-[0.4em] font-mono font-bold focus:border-[#2563EB] focus:ring-2 focus:ring-[#EEF0FF] focus:outline-none transition-colors duration-150"
                    value={code}
                    onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
                    disabled={loading}
                  />
                </label>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <label htmlFor="password" className="flex flex-col gap-1.5 w-full">
                    <span className="text-[14px] leading-[20px] font-semibold text-[#191B23]">
                      {t("reset.newPasswordLabel")}
                    </span>
                    <div className="relative flex items-center">
                      <Lock className="pointer-events-none absolute start-4 h-5 w-5 text-[#737686]" aria-hidden="true" />
                      <input
                        id="password"
                        type="password"
                        required
                        minLength={PASSWORD_MIN_LENGTH}
                        autoComplete="new-password"
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        disabled={loading}
                        className="w-full min-h-[48px] ps-12 pe-4 py-2 rounded-[12px] bg-white border border-[#D6DAE6] text-[#191B23] text-[15px] focus:border-[#2563EB] focus:ring-2 focus:ring-[#EEF0FF] focus:outline-none transition-colors duration-150"
                      />
                    </div>
                  </label>

                  <label htmlFor="confirmPassword" className="flex flex-col gap-1.5 w-full">
                    <span className="text-[14px] leading-[20px] font-semibold text-[#191B23]">
                      {t("reset.confirmLabel")}
                    </span>
                    <div className="relative flex items-center">
                      <Lock className="pointer-events-none absolute start-4 h-5 w-5 text-[#737686]" aria-hidden="true" />
                      <input
                        id="confirmPassword"
                        type="password"
                        required
                        minLength={PASSWORD_MIN_LENGTH}
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(event) => setConfirmPassword(event.target.value)}
                        disabled={loading}
                        className="w-full min-h-[48px] ps-12 pe-4 py-2 rounded-[12px] bg-white border border-[#D6DAE6] text-[#191B23] text-[15px] focus:border-[#2563EB] focus:ring-2 focus:ring-[#EEF0FF] focus:outline-none transition-colors duration-150"
                      />
                    </div>
                  </label>
                </div>

                {error && (
                  <div
                    className="rounded-[12px] bg-[#FFDAD6] border border-[#BA1A1A]/30 px-4 py-3 text-[13px] font-semibold text-[#93000A] text-center"
                    role="alert"
                  >
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading || code.length !== 6}
                  className="w-full inline-flex items-center justify-center gap-2 min-h-[48px] px-6 py-2.5 rounded-[12px] bg-[#2563EB] text-white text-[14px] leading-[20px] font-semibold hover:bg-[#004AC6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004AC6] focus-visible:ring-offset-2 transition-colors duration-150 disabled:opacity-60"
                >
                  {loading ? t("reset.changing") : t("reset.saveNew")}
                </button>

                <button
                  type="button"
                  onClick={handleResend}
                  disabled={timer > 0 || resending || !email.trim()}
                  className="inline-flex items-center justify-center gap-1.5 text-[14px] font-semibold text-[#004AC6] hover:underline disabled:opacity-50 disabled:no-underline"
                >
                  <RefreshCw className={`h-4 w-4 ${resending ? "animate-spin" : ""}`} aria-hidden="true" />
                  <span>
                    {resending
                      ? t("reset.resending")
                      : timer > 0
                        ? t("reset.resendIn", { seconds: timer })
                        : t("reset.resend")}
                  </span>
                </button>
              </form>
            )}
          </div>

          <footer className="hidden lg:flex pt-4 border-t border-[#D6DAE6] items-center justify-between gap-4 flex-wrap">
            <Link
              href={withChurchParam("/login", church.slug)}
              className="inline-flex items-center gap-1.5 text-[14px] leading-[20px] font-semibold text-[#004AC6] hover:underline"
            >
              <BackIcon className="h-4 w-4" aria-hidden="true" />
              <span>{t("auth.backToLogin")}</span>
            </Link>
          </footer>
        </article>
      </div>

      {/* Mobile Footer */}
      <footer className="w-full max-w-md mx-auto flex lg:hidden flex-col items-center gap-1 pt-4 pb-2">
        <Link
          href={withChurchParam("/login", church.slug)}
          className="min-h-[44px] inline-flex items-center gap-1.5 px-2 text-[14px] leading-[20px] font-semibold text-[#004AC6] hover:underline"
        >
          <BackIcon className="h-4 w-4" aria-hidden="true" />
          <span>{t("auth.backToLogin")}</span>
        </Link>
        <span className="text-[12px] text-[#434655]">{brand.englishName}</span>
      </footer>
    </main>
  );
}

export default function ResetPasswordPage() {
  const { t } = useI18n();

  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#F7F9FC] flex items-center justify-center p-4 lg:p-8 text-[#434655]">
          {t("common.loading")}
        </div>
      }
    >
      <ResetPasswordForm />
    </Suspense>
  );
}
