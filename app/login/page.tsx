"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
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
import { Loader2, LogIn } from "lucide-react";
import {
  ChooseChurchCard,
  ChurchContextBar,
  useChurchContext,
} from "../components/auth/ChurchContextBar";
import { withChurchParam } from "../lib/church-context";
import {
  AuthHero,
  AuthIntro,
  AuthToast,
  AuthTopRow,
} from "../components/auth/SundaySchoolAuth";
import { AuthSwitchLink, useArrivedBySwitch } from "../components/auth/auth-switch";

function nextDestination(value: string | null): string {
  const safe = safeNextPath(value, null);
  if (!safe || safe === "/login" || safe.startsWith("/login?") || safe.startsWith("/register")) {
    return "/dashboard";
  }
  return safe;
}

function LoginExperience() {
  const arrivedBySwitch = useArrivedBySwitch();
  const [showIntro, setShowIntro] = useState(!arrivedBySwitch);
  const [introIn, setIntroIn] = useState(!arrivedBySwitch);
  const [skipIntro, setSkipIntro] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const rootRef = useRef<HTMLElement>(null);
  const toastTimerRef = useRef<number | null>(null);
  const introTimerRef = useRef<number | null>(null);

  const searchParams = useSearchParams();
  const { t, locale, setLocale } = useI18n();
  const church = useChurchContext();
  const isAr = locale === "ar";
  const joinIntent = (searchParams.get("next") ?? "").startsWith("/join-service");

  // Wipe any leftover offline cache, SW page cache, or stale profile from a
  // prior logged-out/expired session when landing on login unauthenticated.
  useEffect(() => {
    if (!getStoredUser()) {
      void clearStoredAuthAsync();
    }
  }, []);

  // Intro overlay: mirrors the mockup's 4.2s dismissal while the card and art
  // animate in behind it. The overlay can also be skipped with a click/tap.
  useEffect(() => {
    if (arrivedBySwitch) return;
    introTimerRef.current = window.setTimeout(() => {
      setShowIntro(false);
      setIntroIn(false);
      introTimerRef.current = null;
    }, 4200);
    return () => {
      if (introTimerRef.current !== null) {
        window.clearTimeout(introTimerRef.current);
        introTimerRef.current = null;
      }
    };
  }, [arrivedBySwitch]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    };
  }, []);

  const dismissIntro = useCallback(() => {
    setShowIntro(false);
    setSkipIntro(true);
  }, []);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 2600);
  }, []);

  // Animate the hero words on language changes, skipping the initial mount and
  // reduced motion.
  const previousArRef = useRef(isAr);

  useEffect(() => {
    const previousAr = previousArRef.current;
    previousArRef.current = isAr;
    if (
      previousAr === isAr ||
      typeof window === "undefined" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    rootRef.current
      ?.querySelectorAll<HTMLElement>(".ssa-msg h2, .ssa-msg p")
      .forEach((element, index) => {
        element.animate(
          [
            { opacity: 0, transform: "translateY(14px)" },
            { opacity: 1, transform: "none" },
          ],
          { duration: 700, delay: index * 120, easing: "ease-out", fill: "backwards" },
        );
      });
  }, [isAr]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loginLoading) return;
    if (!identifier.trim() || !password) {
      setLoginError(t("login.required"));
      showToast(t("login.requiredToast"));
      return;
    }

    setLoginLoading(true);
    setLoginError(null);

    try {
      const res = await loginUser(identifier.trim(), password);

      const name = res.user.name || t("login.defaultUser");
      setLocale(
        res.user.locale === "ar" || res.user.locale === "en" ? res.user.locale : locale,
        res.user.locale !== "ar" && res.user.locale !== "en",
      );
      toast.success(t("login.welcome", { name }));
      const dest = nextDestination(searchParams.get("next"));
      // Sign-in order is fixed: Login -> Role -> Service (when needed) -> Dashboard.
      // Joining a service is the one exception: an account with no active role
      // yet must reach that screen to request one.
      window.location.href = dest.startsWith("/join-service")
        ? dest
        : dest === "/dashboard"
          ? "/select-role"
          : `/select-role?next=${encodeURIComponent(dest)}`;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : t("login.failed");
      setLoginError(msg);
      showToast(msg);
      setLoginLoading(false);
    }
  };

  const copy = {
    directory: isAr ? "دليل الكنائس" : "Church directory",
    heroLoginTitle: isAr
      ? "كل طفل له حكاية… ونحن هنا لنرافقها"
      : "Every child has a story, and we are here to walk with them",
    heroLoginBody: isAr
      ? "حضور، افتقاد، متابعة رعوية وتقدم تعليمي في مكان واحد — بلغة واضحة وأرقام حقيقية."
      : "Attendance, visitation, pastoral care and learning progress in one place.",
    churchName:
      church.state === "ready" && church.name
        ? church.name
        : isAr
          ? "كنيسة السيدة العذراء مريم"
          : "St. Mary Coptic Orthodox Church",
    loginTitle: isAr ? "تسجيل الدخول" : "Sign in",
    joinIntent: isAr
      ? "سجّل دخولك بحسابك الحالي لتنضم إلى الخدمة. لو ما عندكش حساب، سجّل حسابًا جديدًا من الرابط الموجود أسفل النموذج."
      : "Sign in with your existing account to join the service. If you have no account, create a new one from the link below the form.",
    loginSub: isAr
      ? "أدخل بريدك الإلكتروني وكلمة المرور للوصول إلى مساحتك الرعوية."
      : "Enter your email and password to reach your ministry space.",
    identifierLabel: isAr ? "البريد الإلكتروني أو رقم الهاتف" : "Email or phone",
    passwordLabel: isAr ? "كلمة المرور" : "Password",
    hide: isAr ? "إخفاء" : "Hide",
    show: isAr ? "إظهار" : "Show",
    remember: isAr ? "تذكرني على هذا الجهاز" : "Remember me on this device",
    forgot: isAr ? "نسيت كلمة المرور؟" : "Forgot password?",
    loginSubmit: isAr ? "تسجيل الدخول" : "Sign in",
    noAccount: isAr ? "ليس لديك حساب؟" : "No account?",
    registerNow: isAr ? "سجل الآن" : "Register now",
    footerChurch: isAr
      ? "كنيسة السيدة العذراء مريم والأنبا كاراس بنزلة فرج الله"
      : "St. Mary and Anba Karas Church, Nazlet Farag Allah",
  };

  return (
    <main
      ref={rootRef}
      className={`ssa-root ${arrivedBySwitch ? "ssa-flipped" : "ssa-hasIntro"}${skipIntro ? " ssa-skip" : ""}`}
    >
      {showIntro && !arrivedBySwitch ? <AuthIntro onDismiss={dismissIntro} /> : null}

      <div className="ssa-card">
        <AuthHero
          variant="login"
          isAr={isAr}
          churchName={copy.churchName}
          title={copy.heroLoginTitle}
          body={copy.heroLoginBody}
        />

        <section className="ssa-pane">
            <form
              onSubmit={handleSubmit}
              noValidate
              className={`ssa-form ssa-on${introIn && !arrivedBySwitch ? " ssa-intro-in" : ""}`}
            >
              <AuthTopRow
                isAr={isAr}
                onToggleLocale={() => setLocale(isAr ? "en" : "ar")}
                directoryLabel={copy.directory}
              />

              <ChurchContextBar context={church} />
              {church.state === "none" && <ChooseChurchCard />}

              <h1>{copy.loginTitle}</h1>
              <p className="ssa-sub">{copy.loginSub}</p>
              {joinIntent ? (
                <p className="ssa-sub" data-join-intent>
                  {copy.joinIntent}
                </p>
              ) : null}

              <div className="ssa-field">
                <div className="ssa-f">
                  <input
                    id="identifier"
                    name="identifier"
                    type="text"
                    required
                    autoComplete="username"
                    dir="ltr"
                    placeholder=" "
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    disabled={loginLoading}
                  />
                  <label htmlFor="identifier" className="ssa-t">
                    {copy.identifierLabel} <em aria-hidden="true">*</em>
                  </label>
                </div>
              </div>

              <div className="ssa-field">
                <div className="ssa-f">
                  <input
                    id="password"
                    name="password"
                    type={showLoginPassword ? "text" : "password"}
                    required
                    autoComplete="current-password"
                    placeholder=" "
                    className="ssa-pw"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={loginLoading}
                  />
                  <button
                    type="button"
                    className="ssa-chip ssa-eye"
                    onClick={(e) => {
                      e.preventDefault();
                      setShowLoginPassword((value) => !value);
                    }}
                    disabled={loginLoading}
                    aria-label={
                      showLoginPassword ? t("auth.hidePassword") : t("auth.showPassword")
                    }
                  >
                    {showLoginPassword ? copy.hide : copy.show}
                  </button>
                  <label htmlFor="password" className="ssa-t">
                    {copy.passwordLabel} <em aria-hidden="true">*</em>
                  </label>
                </div>
              </div>

              <div className="ssa-row">
                <label className="ssa-checkboxLabel">
                  <input
                    type="checkbox"
                    name="remember"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                  />
                  <span>{copy.remember}</span>
                </label>
                <Link
                  href={withChurchParam("/forgot-password", church.slug)}
                  className="ssa-link"
                >
                  {copy.forgot}
                </Link>
              </div>

              {loginError && (
                <div className="ssa-alert" role="alert">
                  {loginError}
                </div>
              )}

              <button type="submit" disabled={loginLoading} className="ssa-go">
                {loginLoading ? (
                  <>
                    <Loader2 className="ssa-spinner" aria-hidden="true" />
                    <span>{t("login.submitting")}</span>
                  </>
                ) : (
                  <>
                    <LogIn aria-hidden="true" />
                    <span>{copy.loginSubmit}</span>
                  </>
                )}
              </button>

              <div className="ssa-foot">
                <span>{copy.noAccount}</span>
                <AuthSwitchLink
                  to="signup"
                  href={withChurchParam("/register", church.slug)}
                  className="ssa-link"
                >
                  {copy.registerNow}
                </AuthSwitchLink>
                <small lang={isAr ? "ar" : "en"} dir={isAr ? "rtl" : "ltr"}>
                  {copy.footerChurch}
                </small>
              </div>
            </form>
        </section>
      </div>

      <AuthToast message={toastMessage} />
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <main className="ssa-root" aria-busy="true">
          <div className="ssa-loadingCard" aria-hidden="true" />
        </main>
      }
    >
      <LoginExperience />
    </Suspense>
  );
}
