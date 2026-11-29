"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { requestPasswordReset, resetPassword } from "../lib/api";
import {
  PASSWORD_MIN_LENGTH,
  passwordPolicyIssue,
  passwordPolicyMessageKey,
} from "../lib/password-policy";
import { useI18n, type AppMessageKey } from "../lib/app-i18n";
import { FloatingLabelInput } from "../components/ui/FloatingInput";
import { ArrowLeft, ArrowRight, KeyRound, Languages, Lock, Mail } from "lucide-react";
import { ChurchContextBar, useChurchContext } from "../components/auth/ChurchContextBar";
import { withChurchParam } from "../lib/church-context";

function ResetPasswordForm() {
  const searchParams = useSearchParams();
  const [email, setEmail] = useState(searchParams.get("email") || "");
  const resetState = searchParams.get("state") || "";
  const oobCode = searchParams.get("oobCode") || "";
  const firebaseResetLink =
    searchParams.get("firebaseReset") === "1" && Boolean(resetState);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [timer, setTimer] = useState(60);
  const { t } = useI18n();
  const church = useChurchContext();

  useEffect(() => {
    if (timer <= 0) return;
    const timeout = setTimeout(() => setTimer((current) => current - 1), 1000);
    return () => clearTimeout(timeout);
  }, [timer]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const normalizedEmail = email.trim().toLowerCase();

    if (!firebaseResetLink && code.length !== 6) {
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
        ...(firebaseResetLink
          ? { state: resetState, ...(oobCode ? { oobCode } : {}) }
          : { code }),
        newPassword: password,
        church: church.slug ?? undefined,
      });
      setSuccess(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t("reset.changeFailed"));
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    if (timer > 0 || resending || !email.trim()) return;

    setResending(true);
    setError(null);

    try {
      await requestPasswordReset(email.trim().toLowerCase(), church.slug ?? undefined);
      setTimer(60);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t("reset.resendFailed"));
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="auth-card w-full max-w-md bg-white/90 dark:bg-slate-900/90 backdrop-blur-xl border border-slate-200 dark:border-slate-800 rounded-3xl p-8 sm:p-10 text-center z-10">
      <ChurchContextBar context={church} />
      <div className="auth-mark w-16 h-16 mx-auto mb-4 rounded-2xl text-white grid place-items-center text-2xl font-bold">
        <KeyRound className="h-7 w-7" aria-hidden="true" />
      </div>
      <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100 mb-2">
        {t("reset.title")}
      </h1>
      <p className="hint mb-6 text-slate-500">{t("reset.subtitle")}</p>

      {success ? (
        <>
          <p className="msg mt-3 text-emerald-600 dark:text-emerald-400">{t("reset.success")}</p>
          <Link href={withChurchParam("/login", church.slug)} className="btn big w-full mt-6 inline-block">
            {t("login.submit")}
          </Link>
        </>
      ) : (
        <form onSubmit={handleSubmit} className="text-start space-y-3">
          <FloatingLabelInput
            id="email"
            label={t("register.email")}
            type="email"
            required
            autoComplete="email"
            dir="ltr"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            disabled={loading || firebaseResetLink}
            startIcon={<Mail className="h-4 w-4" />}
          />

          {firebaseResetLink ? (
            <p className="hint text-sm text-slate-500">
              {t("reset.firebaseFollowupHint")}
            </p>
          ) : (
            <FloatingLabelInput
              id="code"
              label={t("reset.codeLabel")}
              type="text"
              inputMode="numeric"
              maxLength={6}
              required
              dir="ltr"
              className="text-center tracking-widest font-mono font-bold"
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
              disabled={loading}
              startIcon={<KeyRound className="h-4 w-4" />}
            />
          )}

          <FloatingLabelInput
            id="password"
            label={t("reset.newPasswordLabel")}
            type="password"
            required
            minLength={PASSWORD_MIN_LENGTH}
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            disabled={loading}
            showPasswordToggle
            startIcon={<Lock className="h-4 w-4" />}
          />

          <FloatingLabelInput
            id="confirmPassword"
            label={t("reset.confirmLabel")}
            type="password"
            required
            minLength={PASSWORD_MIN_LENGTH}
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            disabled={loading}
            showPasswordToggle
            startIcon={<Lock className="h-4 w-4" />}
          />

          {error && (
            <p role="alert" className="msg err mt-3 text-center">
              {error}
            </p>
          )}

          <button
            type="submit"
            className="btn big w-full mt-4"
            disabled={loading || (!firebaseResetLink && code.length !== 6)}
          >
            {loading ? t("reset.changing") : t("reset.saveNew")}
          </button>

          {!firebaseResetLink && (
            <button
              type="button"
              onClick={handleResend}
              disabled={timer > 0 || resending || !email.trim()}
              className="auth-accent-link w-full mt-4 text-sm font-semibold hover:underline disabled:opacity-50 disabled:no-underline"
            >
              {resending
                ? t("reset.resending")
                : timer > 0
                  ? t("reset.resendIn", { seconds: timer })
                  : t("reset.resend")}
            </button>
          )}
        </form>
      )}

      <Link
        href={withChurchParam("/login", church.slug)}
        className="inline-block mt-6 text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
      >
        {t("auth.backToLogin")}
      </Link>
    </div>
  );
}

export default function ResetPasswordPage() {
  const { t, locale, setLocale, direction } = useI18n();
  const BackIcon = direction === "rtl" ? ArrowRight : ArrowLeft;

  return (
    <div className="auth-page relative min-h-screen grid place-items-center p-4 sm:p-6">
      <header className="absolute top-4 sm:top-6 inset-x-4 sm:inset-x-8 z-20 flex items-center justify-between pointer-events-auto">
        <Link
          href="/"
          className="btn ghost sm inline-flex items-center gap-2 backdrop-blur-md bg-white/60 dark:bg-slate-900/60 border border-slate-200/60 dark:border-slate-800/60"
        >
          <BackIcon className="h-4 w-4" aria-hidden="true" />
          <span>{t("common.backHome")}</span>
        </Link>

        <button
          type="button"
          onClick={() => setLocale(locale === "ar" ? "en" : "ar")}
          className="btn ghost sm inline-flex items-center gap-1.5 backdrop-blur-md bg-white/60 dark:bg-slate-900/60 border border-slate-200/60 dark:border-slate-800/60"
          aria-label={locale === "ar" ? "Switch to English" : "التبديل إلى العربية"}
        >
          <Languages className="h-4 w-4" aria-hidden="true" />
          <span className="font-semibold text-xs">{locale === "ar" ? "English" : "العربية"}</span>
        </button>
      </header>

      <div className="w-full max-w-md z-10 my-14">
        <Suspense fallback={<div className="text-center py-10">{t("common.loading")}</div>}>
          <ResetPasswordForm />
        </Suspense>
      </div>
    </div>
  );
}
