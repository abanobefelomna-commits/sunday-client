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
    church.state === "ready" && church.name
      ? church.name
      : isAr
        ? "كنيسة السيدة العذراء مريم"
        : "St. Mary Coptic Orthodox Church";

  const copy = {
    brandTitle: isAr ? "مدارس الأحد" : "Sunday School",
    heroTitle: isAr
      ? "كل طفل له حكاية... ونحن هنا لنرافقها"
      : "Every child has a story... and we are here to walk with it",
    heroBody: isAr
      ? "حضور، افتقاد، متابعة رعوية وتقدم تعليمي في مكان واحد — بلغة واضحة وأرقام حقيقية."
      : "Attendance, visitation, pastoral follow-up, and learning progress in one place — in clear language and real numbers.",
    stat1Label: isAr ? "الحضور" : "Attendance",
    stat1Value: isAr ? "تسجيل سريع" : "Fast check-in",
    stat2Label: isAr ? "الافتقاد" : "Visitation",
    stat2Value: isAr ? "متابعة أسبوعية" : "Weekly follow-up",
    stat3Label: isAr ? "الخدمة" : "Ministry",
    stat3Value: isAr ? "تحضير متكامل" : "Complete prep",
    heading: isAr ? "تسجيل الدخول" : "Sign In",
    subDesktop: isAr
      ? "أدخل بريدك الإلكتروني وكلمة المرور للوصول إلى مساحتك الرعوية."
      : "Enter your email or phone and password to access your pastoral workspace.",
    subMobile: isAr
      ? "أدخل بياناتك للوصول إلى مساحتك الرعوية."
      : "Enter your credentials to access your pastoral workspace.",
    identifierLabel: isAr ? "البريد الإلكتروني أو رقم الهاتف" : "Email or phone",
    identifierPlaceholder: "servant@church.org",
    passwordLabel: isAr ? "كلمة المرور" : "Password",
    passwordPlaceholder: isAr ? "أدخل كلمة المرور" : "Enter your password",
    forgotLink: isAr ? "نسيت كلمة المرور؟" : "Forgot password?",
    rememberMe: isAr ? "تذكرني على هذا الجهاز" : "Keep me signed in",
    submitCta: isAr ? "تسجيل الدخول" : "Sign In",
    noAccount: isAr ? "ليس لديك حساب؟" : "Don't have an account?",
    registerCta: isAr ? "سجل الآن" : "Register now",
    parishDirectory: isAr ? "تصفح دليل الكنائس" : "Browse Parish Directory",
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
          <span className="auth-badge">{copy.heading}</span>
        </div>
      </header>

      {/* Split grid: desktop brand panel + elevated form card */}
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

          <div className="auth-brandStats">
            <div className="auth-brandStat">
              <span className="auth-brandStatLabel">{copy.stat1Label}</span>
              <span className="auth-brandStatValue">{copy.stat1Value}</span>
            </div>
            <div className="auth-brandStat">
              <span className="auth-brandStatLabel">{copy.stat2Label}</span>
              <span className="auth-brandStatValue">{copy.stat2Value}</span>
            </div>
            <div className="auth-brandStat">
              <span className="auth-brandStatLabel">{copy.stat3Label}</span>
              <span className="auth-brandStatValue">{copy.stat3Value}</span>
            </div>
          </div>
        </section>

        <article className="auth-formCard">
          <div className="auth-cardTop">
            {/* Desktop utility row */}
            <div className="auth-utilityRow">
              <Link href="/" className="auth-utilityLink">
                <BackIcon aria-hidden="true" />
                <span>{t("common.backHome")}</span>
              </Link>
              <div className="auth-utilityGroup">
                <Link href="/churches" className="auth-utilityLink">
                  <Users aria-hidden="true" />
                  <span>{copy.parishDirectory}</span>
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

            {/* Church context bar & picker */}
            <ChurchContextBar context={church} />
            {church.state === "none" && <ChooseChurchCard />}

            <header className="auth-cardHeader">
              <h2 className="auth-heading">{copy.heading}</h2>
              <p className="auth-subtitle">
                <span className="auth-desktopOnly">{copy.subDesktop}</span>
                <span className="auth-mobileOnly">{copy.subMobile}</span>
              </p>
            </header>

            <form onSubmit={handleSubmit} className="auth-form">
              {/* Identifier / Email */}
              <div className="auth-field">
                <label htmlFor="identifier" className="auth-label">
                  {copy.identifierLabel}
                </label>
                <div className="auth-inputWrap">
                  <span className="auth-inputIcon" aria-hidden="true">
                    <Mail />
                  </span>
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
                    className="auth-input has-icon"
                  />
                </div>
              </div>

              {/* Password */}
              <div className="auth-field">
                <div className="auth-labelRow">
                  <label htmlFor="password" className="auth-label">
                    {copy.passwordLabel}
                  </label>
                  <Link
                    href={withChurchParam("/forgot-password", church.slug)}
                    className="auth-inlineLink"
                  >
                    {copy.forgotLink}
                  </Link>
                </div>
                <div className="auth-inputWrap">
                  <span className="auth-inputIcon" aria-hidden="true">
                    <Lock />
                  </span>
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
              </div>

              {/* Remember me */}
              <div className="auth-checkRow">
                <label className="auth-checkboxLabel">
                  <input
                    type="checkbox"
                    name="remember"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="auth-checkbox"
                  />
                  <span>{copy.rememberMe}</span>
                </label>
              </div>

              {/* Error feedback */}
              {error && (
                <div className="auth-alert" role="alert">
                  {error}
                </div>
              )}

              {/* Primary submit CTA */}
              <button type="submit" disabled={loading} className="auth-submit">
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
                    <span>{t("login.submitting")}</span>
                  </>
                ) : (
                  <>
                    <LogIn aria-hidden="true" />
                    <span>{copy.submitCta}</span>
                  </>
                )}
              </button>
            </form>
          </div>

          {/* Desktop footer */}
          <footer className="auth-cardFooter">
            <span className="auth-footerText">{copy.noAccount}</span>
            <Link
              href={withChurchParam("/register", church.slug)}
              className="auth-linkStrong"
            >
              {copy.registerCta}
            </Link>
            <span className="auth-footerChurch" lang="ar" dir="rtl">
              كنيسة السيدة العذراء مريم والأنبا كاراس بنزلة فرج الله
            </span>
          </footer>
        </article>
      </div>

      {/* Compact mobile footer (< lg) */}
      <footer className="auth-mobileFooter">
        <div className="auth-footerRow">
          <span className="auth-footerText">{copy.noAccount}</span>
          <Link
            href={withChurchParam("/register", church.slug)}
            className="auth-linkStrong auth-touchLink"
          >
            {copy.registerCta}
          </Link>
        </div>
        <div className="auth-footerMeta">
          <Link href="/">{t("common.backHome")}</Link>
          <span aria-hidden="true">·</span>
          <span className="auth-footerChurch" lang="ar" dir="rtl">
            كنيسة السيدة العذراء مريم والأنبا كاراس بنزلة فرج الله
          </span>
        </div>
      </footer>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <main className="auth-screens">
          <div className="auth-loadingCard" aria-busy="true" />
        </main>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
