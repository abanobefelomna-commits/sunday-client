"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ApiError, getEmailDeliveryStatus, requestPasswordReset } from "../lib/api";
import { useI18n } from "../lib/app-i18n";
import { useChurchContext } from "../components/auth/ChurchContextBar";
import { withChurchParam } from "../lib/church-context";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [emailDeliveryAvailable, setEmailDeliveryAvailable] = useState(false);
  const [checkingEmailDelivery, setCheckingEmailDelivery] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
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

  return (
    <div className="auth-page relative min-h-screen grid place-items-center p-4">
      <div className="absolute top-6 left-6 z-20 flex items-center gap-3">
        <Link href="/" className="btn ghost sm">
          {t("common.backHome")}
        </Link>
      </div>

      <div className="auth-card w-full max-w-md bg-white/90 dark:bg-slate-900/90 backdrop-blur-xl border border-slate-200 dark:border-slate-800 rounded-3xl p-8 sm:p-10 text-center z-10">
        <div className="auth-mark w-16 h-16 mx-auto mb-4 rounded-2xl text-white grid place-items-center text-2xl font-bold">
          OTP
        </div>
        <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100 mb-2">
          {t("forgot.title")}
        </h1>
        <p className="hint mb-6 text-slate-500">
          {checkingEmailDelivery
            ? t("common.loading")
            : emailDeliveryAvailable
              ? t("forgot.subtitle")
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
        ) : (
        <form onSubmit={handleSubmit} className="f text-start">
          <label htmlFor="email">{t("auth.email")}</label>
          <input
            id="email"
            type="email"
            required
            autoComplete="email"
            dir="ltr"
            placeholder={t("auth.emailPlaceholder")}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            disabled={loading}
          />

          {error && <p className="msg err mt-3 text-center">{error}</p>}

          <button type="submit" className="btn big w-full mt-6" disabled={loading}>
            {loading ? t("auth.sending") : t("auth.sendCode")}
          </button>
        </form>
        )}

        <Link
          href="/login"
          className="auth-accent-link inline-block mt-6 text-sm font-semibold hover:underline"
        >
          {t("auth.backToLogin")}
        </Link>
      </div>
    </div>
  );
}
