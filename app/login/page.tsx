"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  clearStoredAuthAsync,
  getStoredUser,
  loginUser,
} from "../lib/api";
import { safeNextPath } from "../lib/safe-next";
import { toast } from "sonner";
import { useI18n } from "../lib/app-i18n";
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  Languages,
  Lock,
  LogIn,
  Mail,
  Plus,
  Snowflake,
  Star,
  Users,
} from "lucide-react";
import {
  ChooseChurchCard,
  ChurchContextBar,
  useChurchContext,
} from "../components/auth/ChurchContextBar";
import { withChurchParam } from "../lib/church-context";
import { brandFor } from "../lib/branding";

function nextDestination(value: string | null): string {
  const safe = safeNextPath(value, null);
  if (!safe || safe === "/login" || safe.startsWith("/login?") || safe.startsWith("/register")) {
    return "/dashboard";
  }
  return safe;
}

function LoginForm() {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const searchParams = useSearchParams();
  const { t, locale, setLocale, direction } = useI18n();
  const church = useChurchContext();

  // Ensure any leftover offline cache, SW page cache, or stale profile from a
  // prior logged-out/expired session is wiped when landing on login unauthenticated.
  useEffect(() => {
    if (!getStoredUser()) {
      void clearStoredAuthAsync();
    }
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifier.trim() || !password) {
      setError(t("login.required"));
      toast.error(t("login.requiredToast"));
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await loginUser(identifier.trim(), password);

      const name = res.user.name || t("login.defaultUser");
      setLocale(
        res.user.locale === "ar" || res.user.locale === "en" ? res.user.locale : locale,
        res.user.locale !== "ar" && res.user.locale !== "en",
      );
      toast.success(t("login.welcome", { name }));
      const dest = nextDestination(searchParams.get("next"));
      window.location.href = dest;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : t("login.failed");
      setError(msg);
      toast.error(msg);
      setLoading(false);
    }
  };

  const isAr = locale === "ar";
  const BackIcon = direction === "rtl" ? ArrowRight : ArrowLeft;
  const brand = brandFor(locale);
  const churchSubtitle =
    church.state === "ready" && church.name ? church.name : "كنيسة السيدة العذراء مريم";

  const copy = {
    seasonBadge: isAr ? "خدمة موسم الميلاد" : "Nativity Season Ministry",
    heroTitle: isAr
      ? "كل طفل له حكاية... وإحنا هنا نكملها معاه."
      : "Every child has a story... and we are here to walk with it.",
    heroBody: isAr
      ? "الحضور، الافتقاد، المتابعات الرعوية، والتقدم في مكان واحد — بلغة واضحة وأرقام حقيقية."
      : "Attendance, visitation, pastoral follow-up, and learning progress in one place — in clear language and real numbers.",
    portalBadge: isAr ? "بوابة خدام الكنيسة" : "Parish Servant Portal",
    switchLangLabel: "EN / عربي",
    identifierLabel: isAr ? "البريد الإلكتروني أو رقم الهاتف" : "Email address",
    identifierPlaceholder: isAr
      ? "servant@stmarycoptic.org"
      : "phelopateer.mina@stmarycoptic.org",
    passwordPlaceholder: isAr ? "أدخل كلمة السر" : "Enter your password",
    rememberMe: isAr ? "تذكرني على هذا الجهاز" : "Keep me signed in",
    or: isAr ? "أو" : "or",
    parishDirectory: isAr ? "المتابعة عبر دليل الكنائس" : "Continue with Parish Directory",
    mobileBrand: isAr ? "مدارس الأحد القبطية" : "Sunday for Coptic Orthodox",
    welcomeHeading: isAr ? "أهلاً بك يا خادم" : "Welcome back, servant",
    welcomeSubDesktop: isAr
      ? "سجّل دخولك لمتابعة لوحة الكنيسة، تسجيل الحضور، ورعاية فصلك."
      : "Sign in to access your church dashboard, record attendance, and care for your class.",
    welcomeSubMobile: isAr
      ? "سجّل دخولك لخدمة فصل مدارس الأحد والافتقاد."
      : "Sign in to serve your Sunday School class and follow-ups.",
    submitCta: isAr ? "تسجيل الدخول لمساحة الخدمة" : "Sign in to ministry space",
  };

  return (
    <main className="wca-login-shell w-full flex flex-col lg:flex-row lg:items-center lg:justify-center lg:p-6 xl:p-8">
      <div className="w-full max-w-md mx-auto lg:max-w-6xl min-h-screen lg:min-h-0 flex flex-col lg:grid lg:grid-cols-12 bg-white lg:rounded-[24px] lg:wca-login-split-card overflow-hidden">
        {/* ================================================================
            MOBILE HEADER: Large Prominent Holy Family Manger + Sheep
            Matches MobileLoginHolyFamily.html (< lg)
            ================================================================ */}
        <header className="relative lg:hidden w-full aspect-[4/3] min-h-[296px] bg-[#0F2557] overflow-hidden shrink-0">
          <img
            src="/images/winter-church-auth/holy_family_sheep_manger.jpg"
            alt={
              isAr
                ? "العائلة المقدسة — السيدة العذراء ويوسف النجار والطفل يسوع في المذود مع الخراف تحت سماء شتوية مرصعة بالنجوم"
                : "The Holy Family — Mary, Joseph, and baby Jesus resting in a warmly lit wooden manger with gentle sheep under a snowy starry night sky"
            }
            className="w-full h-full object-cover object-center"
          />
          <div
            className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-[#0F2557]/75 to-transparent"
            aria-hidden="true"
          />

          <Link
            href="/"
            className="absolute top-4 start-4 z-10 inline-flex h-10 items-center gap-1.5 rounded-full bg-[#0F2557]/80 border border-[#FDE68A]/45 px-3 text-white text-xs font-bold backdrop-blur-sm transition-colors hover:bg-[#0F2557]"
          >
            <BackIcon className="h-4 w-4 text-[#FDE68A]" aria-hidden="true" />
            <span>{t("common.backHome")}</span>
          </Link>

          <button
            type="button"
            onClick={() => setLocale(isAr ? "en" : "ar")}
            aria-label={isAr ? "Switch to English" : "التبديل إلى العربية"}
            className="absolute top-4 end-4 z-10 inline-flex h-10 items-center gap-1.5 rounded-full bg-[#0F2557]/80 border border-[#FDE68A]/45 px-3 text-white text-xs font-bold backdrop-blur-sm transition-colors hover:bg-[#0F2557]"
          >
            <Languages className="h-4 w-4 text-[#FDE68A]" aria-hidden="true" />
            <span>{copy.switchLangLabel}</span>
          </button>
        </header>

        {/* ================================================================
            DESKTOP LEFT PANEL: Holy Family Manger Showcase
            Matches LoginHolyFamily.html (lg+)
            ================================================================ */}
        <section className="relative hidden lg:flex lg:col-span-5 lg:min-h-[680px] flex-col justify-between p-6 xl:p-8 bg-[#0F2557] overflow-hidden">
          <img
            src="/images/winter-church-auth/holy_family_only_manger.jpg"
            alt={
              isAr
                ? "العائلة المقدسة — السيدة العذراء ويوسف النجار والطفل يسوع في مذود خشبي دافئ تحت سماء شتوية مرصعة بالنجوم"
                : "The Holy Family — Mary, Joseph, and baby Jesus resting in a warmly lit wooden manger under a snowy starry night sky"
            }
            className="absolute inset-0 w-full h-full object-cover object-center"
          />
          <div
            className="absolute inset-0 bg-gradient-to-t from-[#0F2557]/95 via-[#0F2557]/25 to-[#0F2557]/75"
            aria-hidden="true"
          />

          {/* Top Brand Lockup */}
          <header className="relative z-10 flex items-center gap-4">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] bg-[#1D4ED8] text-white shadow-lg shadow-[#081425]/40 border border-[#FDE68A]/40">
              <Plus className="h-6 w-6 stroke-[2.75]" aria-hidden="true" />
            </div>
            <div className="flex flex-col min-w-0">
              <span className="wca-font-display text-[16px] leading-[22px] font-bold text-white">
                {brand.englishName}
              </span>
              <span
                className="text-[12px] leading-[16px] font-bold text-[#FDE68A] truncate"
                dir="rtl"
                lang="ar"
              >
                {churchSubtitle}
              </span>
            </div>
          </header>

          {/* Bottom Pastoral Message */}
          <div className="relative z-10 flex flex-col gap-4 mt-12">
            <div className="inline-flex w-fit items-center gap-1.5 rounded-full bg-[#0F2557]/80 border border-[#FDE68A]/40 px-3 py-1.5 backdrop-blur-sm">
              <Star className="h-4 w-4 text-[#FDE68A] fill-[#FDE68A]" aria-hidden="true" />
              <span className="text-[12px] leading-[16px] font-bold text-[#FDE68A]">
                {copy.seasonBadge}
              </span>
            </div>
            <h2 className="wca-font-display text-[26px] xl:text-[32px] leading-[34px] xl:leading-[40px] font-bold text-white text-balance">
              {copy.heroTitle}
            </h2>
            <p className="text-[14px] leading-[21px] text-[#ECF1FF] max-w-prose text-pretty">
              {copy.heroBody}
            </p>
          </div>
        </section>

        {/* ================================================================
            FORM PANEL: Shared Desktop Auth Card / Mobile Bottom Sheet
            ================================================================ */}
        <section className="relative z-20 -mt-4 lg:mt-0 flex-1 wca-mobile-sheet lg:rounded-none lg:shadow-none lg:col-span-7 bg-white px-6 pt-6 pb-8 md:p-8 lg:p-12 flex flex-col justify-between lg:justify-center">
          <div className="w-full max-w-md mx-auto flex flex-col gap-5 lg:gap-6">
            {/* Desktop Top Utility Row */}
            <div className="hidden lg:flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-[#F0F3FF] border border-[#BCC7DE] px-3 py-1.5">
                <Snowflake className="h-4 w-4 text-[#D97706]" aria-hidden="true" />
                <span className="text-[12px] leading-[16px] font-bold text-[#3C475A]">
                  {copy.portalBadge}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <Link
                  href="/"
                  className="inline-flex items-center gap-1 rounded-full bg-[#F0F3FF] border border-[#BCC7DE] px-3 py-1.5 text-[12px] font-bold text-[#3C475A] transition-colors hover:bg-[#E7EEFF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4A5D91]"
                >
                  <BackIcon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t("common.backHome")}</span>
                </Link>
                <button
                  type="button"
                  onClick={() => setLocale(isAr ? "en" : "ar")}
                  aria-label={isAr ? "Switch to English" : "التبديل إلى العربية"}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#F0F3FF] border border-[#BCC7DE] px-3 py-1.5 text-[12px] font-bold text-[#111C2D] transition-colors hover:bg-[#E7EEFF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4A5D91]"
                >
                  <Languages className="h-4 w-4 text-[#4A5D91]" aria-hidden="true" />
                  <span>{copy.switchLangLabel}</span>
                </button>
              </div>
            </div>

            {/* Mobile Brand Lockup */}
            <div className="flex lg:hidden items-center gap-2.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-[#1D4ED8] text-white shadow-sm">
                <Plus className="h-5 w-5 stroke-[2.75]" aria-hidden="true" />
              </div>
              <div className="flex flex-col min-w-0">
                <span className="wca-font-display text-[14px] leading-tight font-bold text-[#111C2D] truncate">
                  {copy.mobileBrand}
                </span>
                <span
                  className="text-[12px] leading-tight font-semibold text-[#93000B] truncate"
                  dir="rtl"
                  lang="ar"
                >
                  {churchSubtitle}
                </span>
              </div>
            </div>

            {/* Church Context Bar & Picker */}
            <ChurchContextBar context={church} />
            {church.state === "none" && <ChooseChurchCard />}

            {/* Heading */}
            <div className="flex flex-col gap-1.5">
              <h1 className="wca-font-display text-[28px] leading-[36px] lg:text-[32px] lg:leading-[40px] font-bold text-[#111C2D] tracking-[-0.25px] text-balance">
                {copy.welcomeHeading}
              </h1>
              <p className="text-[14px] leading-[20px] text-[#3C475A] text-pretty">
                <span className="hidden lg:inline">{copy.welcomeSubDesktop}</span>
                <span className="lg:hidden">{copy.welcomeSubMobile}</span>
              </p>
            </div>

            {/* Real Login Form (single shared DOM form across desktop & mobile) */}
            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
              {/* Identifier / Email */}
              <label htmlFor="identifier" className="flex flex-col gap-1.5 text-start">
                <span className="text-[12px] leading-[16px] font-bold text-[#111C2D]">
                  {copy.identifierLabel}
                </span>
                <div className="relative flex items-center">
                  <Mail
                    className="pointer-events-none absolute start-3.5 lg:start-3.5 h-5 w-5 text-[#3C475A]"
                    aria-hidden="true"
                  />
                  <input
                    id="identifier"
                    name="identifier"
                    type="text"
                    required
                    autoComplete="username"
                    dir="ltr"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    disabled={loading}
                    placeholder={copy.identifierPlaceholder}
                    className="wca-input wca-login-input py-3.5 lg:py-3 ps-11 pe-4 text-start"
                  />
                </div>
              </label>

              {/* Password */}
              <div className="flex flex-col gap-1.5 text-start">
                <label
                  htmlFor="password"
                  className="text-[12px] leading-[16px] font-bold text-[#111C2D]"
                >
                  {t("login.password")}
                </label>
                <div className="relative flex items-center">
                  <Lock
                    className="pointer-events-none absolute start-3.5 h-5 w-5 text-[#3C475A]"
                    aria-hidden="true"
                  />
                  <input
                    id="password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={loading}
                    placeholder={copy.passwordPlaceholder}
                    className="wca-input wca-login-input py-3.5 lg:py-3 ps-11 pe-12"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    disabled={loading}
                    aria-label={showPassword ? t("auth.hidePassword") : t("auth.showPassword")}
                    className="absolute end-1.5 inline-flex h-10 w-10 lg:h-8 lg:w-8 items-center justify-center rounded-full text-[#3C475A] transition-colors hover:bg-[#E7EEFF] hover:text-[#111C2D] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4A5D91]"
                  >
                    {showPassword ? (
                      <EyeOff className="h-5 w-5" aria-hidden="true" />
                    ) : (
                      <Eye className="h-5 w-5" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              {/* Remember & Forgot Password */}
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <label className="inline-flex min-h-11 lg:min-h-0 items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    name="remember"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="wca-checkbox h-5 w-5 lg:h-4 lg:w-4 rounded-[6px] border-[#BCC7DE]"
                  />
                  <span className="text-[14px] leading-[20px] text-[#3C475A]">
                    {copy.rememberMe}
                  </span>
                </label>

                <Link
                  href={withChurchParam("/forgot-password", church.slug)}
                  className="inline-flex min-h-11 lg:min-h-0 items-center text-[12px] font-bold text-[#93000B] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#93000B] rounded-sm"
                >
                  {t("login.forgot")}
                </Link>
              </div>

              {/* Error Feedback */}
              {error && (
                <div
                  className="wca-error-box px-4 py-3 text-[13px] font-semibold text-center"
                  role="alert"
                >
                  {error}
                </div>
              )}

              {/* Primary Submit CTA */}
              <button
                type="submit"
                className="wca-btn-primary w-full min-h-14 lg:min-h-[48px] mt-1 px-6 py-3.5"
                disabled={loading}
              >
                {loading ? (
                  <>
                    <svg
                      className="animate-spin h-5 w-5 text-white"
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
                    <span>{t("login.submitting")}</span>
                  </>
                ) : (
                  <>
                    <LogIn className="h-5 w-5" aria-hidden="true" />
                    <span>{copy.submitCta}</span>
                  </>
                )}
              </button>

              {/* Desktop Divider + Parish Directory Secondary Action */}
              <div className="hidden lg:flex items-center py-1">
                <div className="flex-grow border-t border-[#BCC7DE]" />
                <span className="mx-4 shrink-0 text-[12px] font-bold text-[#3C475A]">
                  {copy.or}
                </span>
                <div className="flex-grow border-t border-[#BCC7DE]" />
              </div>

              <Link
                href="/churches"
                className="hidden lg:inline-flex wca-btn-secondary w-full px-6 py-3"
              >
                <Users className="h-5 w-5 text-[#4A5D91]" aria-hidden="true" />
                <span>{copy.parishDirectory}</span>
              </Link>
            </form>
          </div>

          {/* Footer Navigation to Sign Up */}
          <footer className="w-full max-w-md mx-auto mt-6 lg:mt-6 pt-4 border-t border-[#BCC7DE]/60 text-center">
            <p className="text-[14px] leading-[20px] text-[#3C475A]">
              {t("login.noAccount")}{" "}
              <Link
                href={withChurchParam("/register", church.slug)}
                className="inline-flex min-h-11 lg:min-h-0 items-center font-bold text-[#93000B] hover:underline ms-1"
              >
                {t("login.createAccount")}
              </Link>
            </p>
          </footer>
        </section>
      </div>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="wca-login-shell flex items-center justify-center p-0 sm:p-6 lg:p-8">
          <div
            className="w-full max-w-md lg:max-w-6xl min-h-[600px] bg-white sm:rounded-[24px] shadow-2xl"
            aria-busy="true"
          />
        </div>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
