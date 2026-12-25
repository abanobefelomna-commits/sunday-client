"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  clearStoredAuthAsync,
  getStoredUser,
  loginUser,
  registerUser,
  ApiError,
} from "../lib/api";
import { safeNextPath } from "../lib/safe-next";
import { toast } from "sonner";
import { useI18n, type AppMessageKey } from "../lib/app-i18n";
import { Loader2, LogIn } from "lucide-react";
import {
  ChooseChurchCard,
  ChurchContextBar,
  useChurchContext,
} from "../components/auth/ChurchContextBar";
import { withChurchParam } from "../lib/church-context";
import {
  passwordPolicyIssue,
  passwordPolicyMessageKey,
} from "../lib/password-policy";
import {
  AuthHero,
  AuthIntro,
  AuthToast,
  AuthTopRow,
} from "../components/auth/SundaySchoolAuth";

function nextDestination(value: string | null): string {
  const safe = safeNextPath(value, null);
  if (!safe || safe === "/login" || safe.startsWith("/login?") || safe.startsWith("/register")) {
    return "/dashboard";
  }
  return safe;
}

interface PublicClass {
  id: string;
  name: string;
  grade?: string;
  serviceId?: string | null;
  serviceKey?: string | null;
}

interface PublicService {
  id: string;
  key: string;
  name: string;
}

type AuthMode = "login" | "signup";

const PHONE_PATTERN = /^01[0-9]{9}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function LoginExperience() {
  const [mode, setMode] = useState<AuthMode>("login");
  const [showIntro, setShowIntro] = useState(true);
  const [introIn, setIntroIn] = useState(true);
  const [skipIntro, setSkipIntro] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [regName, setRegName] = useState("");
  const [regEmail, setRegEmail] = useState("");
  const [regPhone, setRegPhone] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [regConfirm, setRegConfirm] = useState("");
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [showRegConfirm, setShowRegConfirm] = useState(false);
  const [classId, setClassId] = useState("");
  const [classes, setClasses] = useState<PublicClass[]>([]);
  const [services, setServices] = useState<PublicService[]>([]);
  const [classesLoading, setClassesLoading] = useState(false);
  const [classesFailed, setClassesFailed] = useState(false);
  const [regLoading, setRegLoading] = useState(false);
  const [regError, setRegError] = useState<string | null>(null);

  const rootRef = useRef<HTMLElement>(null);
  const busyRef = useRef(false);
  const switchTimerRef = useRef<number | null>(null);
  const heroAnimRef = useRef<Animation | null>(null);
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
  }, []);

  useEffect(() => {
    return () => {
      if (switchTimerRef.current !== null) {
        window.clearTimeout(switchTimerRef.current);
        switchTimerRef.current = null;
      }
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      heroAnimRef.current?.cancel();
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

  // Fetch real public classes/services only when the embedded signup panel is
  // visible and a church is resolved. Everything is aborted on switch/unmount.
  useEffect(() => {
    if (mode !== "signup" || !church.slug) return;
    const controller = new AbortController();
    // Deferred so the effect body itself never sets state synchronously
    // (react-hooks/set-state-in-effect); it still runs before the response.
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      setClassesLoading(true);
      setClassesFailed(false);
    });
    fetch(`/api/public/church-classes?church=${encodeURIComponent(church.slug)}`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("classes");
        return (await response.json()) as {
          data?: PublicClass[];
          services?: PublicService[];
        };
      })
      .then((body) => {
        if (controller.signal.aborted) return;
        setClasses(Array.isArray(body.data) ? body.data : []);
        setServices(Array.isArray(body.services) ? body.services : []);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof DOMException && error.name === "AbortError") return;
        setClasses([]);
        setServices([]);
        setClassesFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setClassesLoading(false);
      });
    return () => controller.abort();
  }, [mode, church.slug]);

  // Animate the hero words on mode/language changes and the fresh form
  // children on mode swaps, skipping the initial mount and reduced motion.
  const firstRenderRef = useRef(true);
  const previousModeRef = useRef<AuthMode>(mode);
  const previousArRef = useRef(isAr);

  useEffect(() => {
    const previousMode = previousModeRef.current;
    const previousAr = previousArRef.current;
    previousModeRef.current = mode;
    previousArRef.current = isAr;
    if (firstRenderRef.current) {
      firstRenderRef.current = false;
      return;
    }
    if (
      typeof window === "undefined" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    const root = rootRef.current;
    if (!root) return;
    if (previousMode !== mode || previousAr !== isAr) {
      root.querySelectorAll<HTMLElement>(".ssa-msg h2, .ssa-msg p").forEach((element, index) => {
        element.animate(
          [
            { opacity: 0, transform: "translateY(14px)" },
            { opacity: 1, transform: "none" },
          ],
          {
            duration: 700,
            delay: index * 120,
            easing: "ease-out",
            fill: "backwards",
          },
        );
      });
    }
    if (previousMode !== mode) {
      const activeForm = root.querySelector<HTMLElement>(".ssa-form.ssa-on");
      if (activeForm) {
        Array.from(activeForm.children).forEach((child, index) => {
          const element = child as HTMLElement;
          element.style.setProperty("--i", String(index));
          element.animate(
            [
              { opacity: 0, transform: "translateY(16px)", filter: "blur(6px)" },
              { opacity: 1, transform: "none", filter: "none" },
            ],
            {
              duration: 600,
              delay: 300 + index * 70,
              easing: "ease-out",
              fill: "backwards",
            },
          );
        });
      }
    }
  }, [mode, isAr]);

  const switchMode = useCallback(
    (next: AuthMode) => {
      if (busyRef.current || next === mode) return;
      setLoginError(null);
      setRegError(null);
      if (next === "signup") {
        setClassId("");
        setClasses([]);
        setServices([]);
        setClassesFailed(false);
      }

      const hero = rootRef.current?.querySelector<HTMLElement>(".ssa-hero");
      const reduce =
        typeof window !== "undefined" &&
        window.matchMedia("(max-width: 820px), (prefers-reduced-motion: reduce)").matches;
      if (reduce || !hero || typeof hero.animate !== "function") {
        setMode(next);
        return;
      }

      busyRef.current = true;
      setSkipIntro(true);
      const goingSignup = next === "signup";
      const from = goingSignup ? "58%" : "0%";
      const to = goingSignup ? "0%" : "58%";
      const animation = hero.animate(
        [
          { left: from, width: "42%", borderRadius: "0px" },
          { left: "0%", width: "100%", offset: 0.42 },
          { left: "0%", width: "100%", offset: 0.55 },
          { left: to, width: "42%", borderRadius: "0px" },
        ],
        { duration: 1400, easing: "cubic-bezier(.77,0,.18,1)" },
      );
      heroAnimRef.current = animation;
      animation.onfinish = () => {
        busyRef.current = false;
        if (heroAnimRef.current === animation) heroAnimRef.current = null;
      };
      animation.oncancel = () => {
        busyRef.current = false;
        if (heroAnimRef.current === animation) heroAnimRef.current = null;
      };
      if (switchTimerRef.current !== null) {
        window.clearTimeout(switchTimerRef.current);
      }
      switchTimerRef.current = window.setTimeout(() => {
        switchTimerRef.current = null;
        setMode(next);
      }, 650);
    },
    [mode],
  );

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
      window.location.href = dest;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : t("login.failed");
      setLoginError(msg);
      showToast(msg);
      setLoginLoading(false);
    }
  };

  const handleRegister = async (event: React.FormEvent) => {
    event.preventDefault();
    if (regLoading) return;

    if (!church.slug) {
      const msg = t("register.chooseChurchFirst");
      setRegError(msg);
      showToast(msg);
      return;
    }

    const trimmedName = regName.trim();
    const normalizedEmail = regEmail.trim().toLowerCase();
    const normalizedPhone = regPhone.trim();

    if (
      !trimmedName ||
      !normalizedEmail ||
      !normalizedPhone ||
      !regPassword ||
      !regConfirm ||
      !classId
    ) {
      const classOnlyMissing = Boolean(
        trimmedName && normalizedEmail && normalizedPhone && regPassword && regConfirm && !classId,
      );
      const msg = classOnlyMissing ? t("register.classRequired") : t("register.required");
      setRegError(msg);
      showToast(classOnlyMissing ? msg : t("register.requiredToast"));
      return;
    }

    if (!EMAIL_PATTERN.test(normalizedEmail)) {
      const msg = isAr ? "يرجى إدخال بريد إلكتروني صحيح." : "Please enter a valid email address.";
      setRegError(msg);
      showToast(msg);
      return;
    }

    if (!PHONE_PATTERN.test(normalizedPhone)) {
      const msg = isAr
        ? "أدخل رقم موبايل مصري صحيح مثل 01xxxxxxxxx"
        : "Enter a valid Egyptian mobile number, like 01xxxxxxxxx";
      setRegError(msg);
      showToast(msg);
      return;
    }

    const policyIssue = passwordPolicyIssue(regPassword);
    if (policyIssue) {
      const msg = t(passwordPolicyMessageKey(policyIssue) as AppMessageKey);
      setRegError(msg);
      showToast(msg);
      return;
    }

    if (regPassword !== regConfirm) {
      const msg = t("register.passwordMismatch");
      setRegError(msg);
      showToast(msg);
      return;
    }

    const selectedClass = classes.find((item) => item.id === classId);
    const serviceKey =
      selectedClass?.serviceKey ??
      services.find((service) => service.id === selectedClass?.serviceId)?.key ??
      (services.length === 1 ? services[0].key : undefined);

    setRegLoading(true);
    setRegError(null);

    try {
      const result = await registerUser({
        name: trimmedName,
        email: normalizedEmail,
        phone: normalizedPhone,
        password: regPassword,
        classId,
        ...(serviceKey ? { serviceKey } : {}),
        churchSlug: church.slug,
      });
      toast.success(
        result.message || t("register.welcome", { name: result.user.name || trimmedName }),
      );
      window.location.href = withChurchParam(
        "/dashboard",
        result.church?.slug || church.slug,
      );
    } catch (err: unknown) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : t("register.failed");
      setRegError(msg);
      showToast(msg);
      setRegLoading(false);
    }
  };

  const strengthScore = [
    regPassword.length >= 10,
    /\p{L}/u.test(regPassword),
    /\d/.test(regPassword),
  ].filter(Boolean).length;
  const strengthColors = ["#dc2626", "#dc2626", "#d97706", "#16a34a"];

  const copy = {
    directory: isAr ? "دليل الكنائس" : "Church directory",
    heroLoginTitle: isAr
      ? "كل طفل له حكاية… ونحن هنا لنرافقها"
      : "Every child has a story, and we are here to walk with them",
    heroLoginBody: isAr
      ? "حضور، افتقاد، متابعة رعوية وتقدم تعليمي في مكان واحد — بلغة واضحة وأرقام حقيقية."
      : "Attendance, visitation, pastoral care and learning progress in one place.",
    heroSignupTitle: isAr ? "انضم إلى مجتمع مدارس الأحد" : "Join the Sunday School community",
    heroSignupBody: isAr
      ? "أنشئ حسابك لمتابعة الحضور، وتنظيم الافتقاد الرعوي، والتواصل المستمر مع كنيستك."
      : "Create your account to follow attendance, organize visitation and stay connected with your church.",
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
    signupTitle: isAr ? "إنشاء حساب جديد" : "Create account",
    backToRoles: isAr ? "العودة لاختيار الدور" : "Back to role selection",
    roleNote: isAr ? "خادم · طلب فصل بانتظار الموافقة" : "Servant · class request awaiting approval",
    classNote: isAr
      ? "اختيار الفصل طلب فقط؛ لن تصل إلى بيانات الفصل أو صلاحيات القيادة قبل موافقة المسؤول."
      : "Choosing a class is only a request. No class data or leadership permissions before an admin approves.",
    nameLabel: isAr ? "الاسم الكامل" : "Full name",
    namePlaceholder: isAr ? "مثال: أ. مينا سامي" : "e.g. Mina Samy",
    classLabel: isAr ? "الفصل المطلوب" : "Requested class",
    selectClass: isAr ? "اختر الفصل" : "Select a class",
    emailLabel: isAr ? "البريد الإلكتروني" : "Email address",
    phoneLabel: isAr ? "رقم الموبايل" : "Mobile number",
    regPasswordLabel: isAr ? "كلمة السر" : "Password",
    regConfirmLabel: isAr ? "تأكيد كلمة السر" : "Confirm password",
    passwordHint: isAr
      ? "١٠ أحرف على الأقل، حرف ورقم"
      : "At least 10 characters, with a letter and a number",
    signupSubmit: isAr ? "إنشاء الحساب" : "Create account",
    haveAccount: isAr ? "لديك حساب؟" : "Already registered?",
    loginNow: isAr ? "تسجيل الدخول" : "Sign in",
  };

  return (
    <main
      ref={rootRef}
      className={`ssa-root ssa-hasIntro${skipIntro ? " ssa-skip" : ""}`}
    >
      {showIntro ? <AuthIntro onDismiss={dismissIntro} /> : null}

      <div className={`ssa-card${mode === "signup" ? " ssa-signup" : ""}`}>
        <AuthHero
          variant={mode}
          isAr={isAr}
          churchName={copy.churchName}
          title={mode === "signup" ? copy.heroSignupTitle : copy.heroLoginTitle}
          body={mode === "signup" ? copy.heroSignupBody : copy.heroLoginBody}
        />

        <section className="ssa-pane">
          {mode === "login" ? (
            <form
              onSubmit={handleSubmit}
              noValidate
              className={`ssa-form ssa-on${introIn ? " ssa-intro-in" : ""}`}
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
                <button
                  type="button"
                  className="ssa-link"
                  onClick={() => switchMode("signup")}
                >
                  {copy.registerNow}
                </button>
                <small lang={isAr ? "ar" : "en"} dir={isAr ? "rtl" : "ltr"}>
                  {copy.footerChurch}
                </small>
              </div>
            </form>
          ) : (
            <form onSubmit={handleRegister} noValidate className="ssa-form ssa-on">
              <AuthTopRow
                isAr={isAr}
                onToggleLocale={() => setLocale(isAr ? "en" : "ar")}
                directoryLabel={copy.directory}
              />

              <ChurchContextBar context={church} />
              {church.state === "none" && <ChooseChurchCard />}

              <div className="ssa-row">
                <h1>{copy.signupTitle}</h1>
                <Link
                  href={withChurchParam("/register", church.slug)}
                  className="ssa-link"
                >
                  {copy.backToRoles}
                </Link>
              </div>

              <div className="ssa-where ssa-roleNote">
                <b>{copy.roleNote}</b>
                <span className="ssa-hint">{copy.classNote}</span>
              </div>

              <div className="ssa-grid">
                <div className="ssa-field">
                  <div className="ssa-f">
                    <input
                      id="reg-name"
                      name="name"
                      type="text"
                      required
                      autoComplete="name"
                      placeholder={copy.namePlaceholder}
                      value={regName}
                      onChange={(e) => setRegName(e.target.value)}
                      disabled={regLoading}
                    />
                    <label htmlFor="reg-name" className="ssa-t">
                      {copy.nameLabel} <em aria-hidden="true">*</em>
                    </label>
                  </div>
                </div>

                <div className="ssa-field">
                  <div className="ssa-f">
                    <select
                      id="classId"
                      name="classId"
                      required
                      value={classId}
                      onChange={(e) => setClassId(e.target.value)}
                      disabled={
                        regLoading ||
                        classesLoading ||
                        classesFailed ||
                        classes.length === 0
                      }
                    >
                      {classesLoading ? (
                        <option value="">{t("register.classesLoading")}</option>
                      ) : classesFailed ? (
                        <option value="">{t("register.classesFailed")}</option>
                      ) : classes.length === 0 ? (
                        <option value="">{t("register.noClasses")}</option>
                      ) : (
                        <>
                          <option value="" disabled>
                            {copy.selectClass}
                          </option>
                          {classes.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.name}
                            </option>
                          ))}
                        </>
                      )}
                    </select>
                    <label htmlFor="classId" className="ssa-t">
                      {copy.classLabel}
                    </label>
                  </div>
                  <span
                    className={`ssa-hint${classesFailed ? " ssa-errorHint" : ""}`}
                    role={classesFailed ? "alert" : undefined}
                  >
                    {classesFailed ? t("register.classesFailed") : copy.classNote}
                  </span>
                </div>

                <div className="ssa-field">
                  <div className="ssa-f">
                    <input
                      id="reg-email"
                      name="email"
                      type="email"
                      required
                      autoComplete="email"
                      dir="ltr"
                      placeholder="servant@church.org"
                      value={regEmail}
                      onChange={(e) => setRegEmail(e.target.value)}
                      disabled={regLoading}
                    />
                    <label htmlFor="reg-email" className="ssa-t">
                      {copy.emailLabel} <em aria-hidden="true">*</em>
                    </label>
                  </div>
                </div>

                <div className="ssa-field">
                  <div className="ssa-f">
                    <input
                      id="reg-phone"
                      name="phone"
                      type="tel"
                      inputMode="tel"
                      required
                      pattern="01[0-9]{9}"
                      maxLength={11}
                      autoComplete="tel"
                      dir="ltr"
                      placeholder="01xxxxxxxxx"
                      value={regPhone}
                      onChange={(e) => setRegPhone(e.target.value)}
                      disabled={regLoading}
                    />
                    <label htmlFor="reg-phone" className="ssa-t">
                      {copy.phoneLabel} <em aria-hidden="true">*</em>
                    </label>
                  </div>
                </div>

                <div className="ssa-field">
                  <div className="ssa-f">
                    <input
                      id="p1"
                      name="password"
                      type={showRegPassword ? "text" : "password"}
                      required
                      minLength={10}
                      autoComplete="new-password"
                      placeholder=" "
                      className="ssa-pw"
                      value={regPassword}
                      onChange={(e) => setRegPassword(e.target.value)}
                      disabled={regLoading}
                    />
                    <button
                      type="button"
                      className="ssa-chip ssa-eye"
                      onClick={(e) => {
                        e.preventDefault();
                        setShowRegPassword((value) => !value);
                      }}
                      disabled={regLoading}
                      aria-label={
                        showRegPassword ? t("auth.hidePassword") : t("auth.showPassword")
                      }
                    >
                      {showRegPassword ? copy.hide : copy.show}
                    </button>
                    <label htmlFor="p1" className="ssa-t">
                      {copy.regPasswordLabel} <em aria-hidden="true">*</em>
                    </label>
                  </div>
                  <div className="ssa-meter" aria-hidden="true">
                    <i
                      style={{
                        width: regPassword ? `${strengthScore * 33.34}%` : "0%",
                        background: strengthColors[strengthScore],
                      }}
                    />
                  </div>
                  <span className="ssa-hint">{copy.passwordHint}</span>
                </div>

                <div className="ssa-field">
                  <div className="ssa-f">
                    <input
                      id="p2"
                      name="confirmPassword"
                      type={showRegConfirm ? "text" : "password"}
                      required
                      autoComplete="new-password"
                      placeholder=" "
                      className="ssa-pw"
                      value={regConfirm}
                      onChange={(e) => setRegConfirm(e.target.value)}
                      disabled={regLoading}
                    />
                    <button
                      type="button"
                      className="ssa-chip ssa-eye"
                      onClick={(e) => {
                        e.preventDefault();
                        setShowRegConfirm((value) => !value);
                      }}
                      disabled={regLoading}
                      aria-label={
                        showRegConfirm ? t("auth.hidePassword") : t("auth.showPassword")
                      }
                    >
                      {showRegConfirm ? copy.hide : copy.show}
                    </button>
                    <label htmlFor="p2" className="ssa-t">
                      {copy.regConfirmLabel} <em aria-hidden="true">*</em>
                    </label>
                  </div>
                </div>
              </div>

              {regError && (
                <div className="ssa-alert" role="alert">
                  {regError}
                </div>
              )}

              <button type="submit" disabled={regLoading} className="ssa-go">
                {regLoading ? (
                  <>
                    <Loader2 className="ssa-spinner" aria-hidden="true" />
                    <span>{t("register.submitting")}</span>
                  </>
                ) : (
                  <>
                    <LogIn aria-hidden="true" />
                    <span>{copy.signupSubmit}</span>
                  </>
                )}
              </button>

              <div className="ssa-foot">
                <span>{copy.haveAccount}</span>
                <button
                  type="button"
                  className="ssa-link"
                  onClick={() => switchMode("login")}
                >
                  {copy.loginNow}
                </button>
              </div>
            </form>
          )}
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
