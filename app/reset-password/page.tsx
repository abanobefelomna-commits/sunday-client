"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ApiError, getEmailDeliveryStatus, requestPasswordReset, resetPassword } from "../lib/api";
import {
  PASSWORD_MIN_LENGTH,
  passwordPolicyIssue,
  passwordPolicyMessageKey,
} from "../lib/password-policy";
import { useI18n, type AppMessageKey } from "../lib/app-i18n";
import { useChurchContext } from "../components/auth/ChurchContextBar";
import { withChurchParam } from "../lib/church-context";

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
  const { t } = useI18n();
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

  return (
    <div className="auth-card w-full max-w-md bg-white/90 dark:bg-slate-900/90 backdrop-blur-xl border border-slate-200 dark:border-slate-800 rounded-3xl p-8 sm:p-10 text-center z-10">
      <div className="auth-mark w-16 h-16 mx-auto mb-4 rounded-2xl text-white grid place-items-center text-2xl font-bold">
        OTP
      </div>
      <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100 mb-2">
        {t("reset.title")}
      </h1>
      <p className="hint mb-6 text-slate-500">
        {checkingEmailDelivery
          ? t("common.loading")
          : emailDeliveryAvailable
            ? t("reset.subtitle")
            : t("forgot.temporarilyUnavailable")}
      </p>

      {checkingEmailDelivery ? (
        <div className="p-4 rounded-xl text-sm text-slate-500" role="status">
          {t("common.loading")}
        </div>
      ) : !emailDeliveryAvailable ? (
        <div
          className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 text-amber-800 dark:text-amber-200 text-sm font-medium text-center"
          role="status"
        >
          {t("forgot.temporarilyUnavailable")}
        </div>
      ) : success ? (
        <>
          <p className="msg mt-3 text-emerald-600 dark:text-emerald-400">{t("reset.success")}</p>
          <Link href={withChurchParam("/login", church.slug)} className="btn big w-full mt-6 inline-block">
            {t("login.submit")}
          </Link>
        </>
      ) : (
        <form onSubmit={handleSubmit} className="f text-start">
          <label htmlFor="email">{t("register.email")}</label>
          <input
            id="email"
            type="email"
            required
            autoComplete="email"
            dir="ltr"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            disabled={loading}
          />

          <label htmlFor="code">{t("reset.codeLabel")}</label>
          <input
            id="code"
            type="text"
            inputMode="numeric"
            maxLength={6}
            required
            dir="ltr"
            placeholder="000000"
            className="text-center text-3xl tracking-widest font-mono font-bold"
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
            disabled={loading}
          />

          <label htmlFor="password">{t("reset.newPasswordLabel")}</label>
          <input
            id="password"
            type="password"
            required
            minLength={PASSWORD_MIN_LENGTH}
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            disabled={loading}
          />

          <label htmlFor="confirmPassword">{t("reset.confirmLabel")}</label>
          <input
            id="confirmPassword"
            type="password"
            required
            minLength={PASSWORD_MIN_LENGTH}
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            disabled={loading}
          />

          {error && <p className="msg err mt-3 text-center">{error}</p>}

          <button
            type="submit"
            className="btn big w-full mt-6"
            disabled={loading || code.length !== 6}
          >
            {loading ? t("reset.changing") : t("reset.saveNew")}
          </button>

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
  const { t } = useI18n();

  return (
    <div className="auth-page relative min-h-screen grid place-items-center p-4">
      <div className="absolute top-6 left-6 z-20 flex items-center gap-3">
        <Link href="/" className="btn ghost sm">
          {t("common.backHome")}
        </Link>
      </div>

      <Suspense fallback={<div className="text-center py-10">{t("common.loading")}</div>}>
        <ResetPasswordForm />
      </Suspense>
    </div>
  );
}
