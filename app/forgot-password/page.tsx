"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { requestPasswordReset } from "../lib/api";
import { useI18n } from "../lib/app-i18n";
import { FloatingLabelInput } from "../components/ui/FloatingInput";
import { ArrowLeft, ArrowRight, Languages, Mail } from "lucide-react";
import {
  ChurchContextBar,
  ChooseChurchCard,
  useChurchContext,
} from "../components/auth/ChurchContextBar";
import { withChurchParam } from "../lib/church-context";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const { t, locale, setLocale, direction } = useI18n();
  const church = useChurchContext();
  const BackIcon = direction === "rtl" ? ArrowRight : ArrowLeft;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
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
      setError(err instanceof Error ? err.message : t("forgot.failed"));
    } finally {
      setLoading(false);
    }
  };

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

      <div className="auth-card w-full max-w-md bg-white/90 dark:bg-slate-900/90 backdrop-blur-xl border border-slate-200 dark:border-slate-800 rounded-3xl p-7 sm:p-10 text-center z-10 my-14">
        <ChurchContextBar context={church} />
        <div className="auth-mark w-16 h-16 mx-auto mb-4 rounded-2xl text-white grid place-items-center text-2xl font-bold">
          OTP
        </div>
        <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100 mb-2">
          {t("forgot.title")}
        </h1>
        <p className="hint mb-6 text-slate-500">{t("forgot.subtitle")}</p>

        {church.state === "none" && <ChooseChurchCard />}

        <form onSubmit={handleSubmit} className="text-start space-y-3">
          <FloatingLabelInput
            id="email"
            label={t("auth.email")}
            type="email"
            required
            autoComplete="email"
            dir="ltr"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            disabled={loading}
            startIcon={<Mail className="h-4 w-4" />}
          />

          {error && (
            <p role="alert" className="msg err mt-3 text-center">
              {error}
            </p>
          )}

          <button type="submit" className="btn big w-full mt-4" disabled={loading}>
            {loading ? t("auth.sending") : t("auth.sendCode")}
          </button>
        </form>

        <Link
          href={withChurchParam("/login", church.slug)}
          className="auth-accent-link inline-block mt-6 text-sm font-semibold hover:underline"
        >
          {t("auth.backToLogin")}
        </Link>
      </div>
    </div>
  );
}
