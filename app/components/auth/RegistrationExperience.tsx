"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { registerUser, ApiError } from "../../lib/api";
import {
  passwordPolicyIssue,
  passwordPolicyMessageKey,
} from "../../lib/password-policy";
import { toast } from "sonner";
import {
  User,
  Mail,
  Phone,
  Lock,
  Languages,
  ArrowLeft,
  ArrowRight,
  ShieldCheck,
  UserRound,
  UsersRound,
  Church,
  Loader2,
  BookOpen,
  CheckCircle2,
  Heart,
  Home,
  KeyRound,
  LogIn,
  Plus,
  Snowflake,
  Sparkles,
  Star,
  UserPlus,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useI18n, type AppMessageKey } from "../../lib/app-i18n";
import { FloatingLabelInput } from "../ui/FloatingInput";
import { MotionInView } from "../motion";
import {
  ChooseChurchCard,
  ChurchContextBar,
  useChurchContext,
} from "./ChurchContextBar";
import {
  HollyCardAccentSvg,
  HollyCornerBannerSvg,
  HollyGarlandSvg,
  HollyGiftCornerSvg,
  HollySprigSvg,
  SantaSleighMoonSvg,
  SnowmanGiftsSvg,
} from "./WinterAuthArtwork";
import { withChurchParam } from "../../lib/church-context";
import { brandFor } from "../../lib/branding";
import christmasStyles from "./christmas-login-styles";

export interface RegistrationExperienceProps {
  embedded?: boolean;
  onReturnToLogin?: () => void;
  onAnimationStageChange?: (stage: string) => void;
}

type RegistrationRole = "servant" | "class_leader" | "admin" | "priest";

interface ResolvedRegistration {
  role: "admin" | "priest";
}

interface CodeLookupResponse {
  church?: { name?: string; slug?: string };
  registration?: {
    purpose?: string;
    role?: string;
    className?: string | null;
  };
  message?: string;
}

interface PublicClass {
  id: string;
  name: string;
  grade: string;
  serviceId?: string | null;
  serviceKey?: string | null;
}

interface PublicService {
  id: string;
  key: string;
  name: string;
}

const ROLE_OPTIONS: Array<{
  role: RegistrationRole;
  title: AppMessageKey;
  description: AppMessageKey;
  Icon: LucideIcon;
}> = [
  {
    role: "servant",
    title: "register.chooseServant",
    description: "register.roleServantDescription",
    Icon: UserRound,
  },
  {
    role: "class_leader",
    title: "register.chooseClassLeader",
    description: "register.roleClassLeaderDescription",
    Icon: UsersRound,
  },
  {
    role: "admin",
    title: "register.chooseAdmin",
    description: "register.roleAdminDescription",
    Icon: ShieldCheck,
  },
  {
    role: "priest",
    title: "register.choosePriest",
    description: "register.rolePriestDescription",
    Icon: Church,
  },
];

const CODE_ROLES: RegistrationRole[] = ["admin", "priest"];

function parseResolvedRegistration(value: CodeLookupResponse["registration"]): ResolvedRegistration | null {
  if (!value) return null;
  if (value.role !== "admin" && value.role !== "priest") return null;
  return { role: value.role };
}

export function RegistrationExperience({
  embedded = false,
  onReturnToLogin,
  onAnimationStageChange,
}: RegistrationExperienceProps) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [churchCode, setChurchCode] = useState("");
  const [selectedRole, setSelectedRole] = useState<RegistrationRole | null>(null);
  const [registration, setRegistration] = useState<ResolvedRegistration | null>(null);
  const [classChoice, setClassChoice] = useState("");
  const [directoryClasses, setDirectoryClasses] = useState<PublicClass[]>([]);
  const [services, setServices] = useState<PublicService[]>([]);
  const [selectedServiceKey, setSelectedServiceKey] = useState("");
  const [classesLoading, setClassesLoading] = useState(false);
  const [churchName, setChurchName] = useState<string | null>(null);
  const [churchSlug, setChurchSlug] = useState<string | null>(null);
  const [requestedChurchSlug, setRequestedChurchSlug] = useState<string | null>(null);
  const [churchCodeError, setChurchCodeError] = useState<string | null>(null);
  const [churchCodeLoading, setChurchCodeLoading] = useState(false);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { t, locale, setLocale, direction } = useI18n();
  const church = useChurchContext();

  const hasTypedCode = Boolean(churchCode.trim());
  const hasChurch = Boolean(
    church.slug || churchSlug || requestedChurchSlug || church.state === "ready",
  );
  const needsClass = selectedRole === "servant" || selectedRole === "class_leader";
  const activeChurchSlug = church.slug || requestedChurchSlug || churchSlug;
  const selectedService = services.find((service) => service.key === selectedServiceKey) ?? null;
  const needsServiceChoice = services.length > 1;
  const serviceLabel = (key: string) =>
    key === "preparatory"
      ? t("register.servicePreparatory")
      : key === "secondary"
        ? t("register.serviceSecondary")
        : t("register.serviceSundaySchool");
  const serviceHint = (key: string) =>
    key === "preparatory"
      ? t("register.servicePreparatoryHint")
      : key === "secondary"
        ? t("register.serviceSecondaryHint")
        : t("register.serviceSundaySchoolHint");
  const showServiceSelection = Boolean(
    !bootstrapping &&
      !registration &&
      hasChurch &&
      needsServiceChoice &&
      !selectedServiceKey,
  );
  const showRoleSelection = Boolean(
    !bootstrapping &&
      !selectedRole &&
      !registration &&
      hasChurch &&
      (!needsServiceChoice || selectedServiceKey),
  );
  const showCodeEntry =
    selectedRole === "admin" || selectedRole === "priest";
  const showRegistrationForm = Boolean(
    registration || selectedRole === "servant" || selectedRole === "class_leader",
  );
  const roleLabel = registration
    ? t(registration.role === "admin" ? "register.roleAdmin" : "register.rolePriest")
    : null;

  const animationStage = bootstrapping
    ? "bootstrapping"
    : showServiceSelection
      ? "service-selection"
      : showRoleSelection
        ? "role-selection"
        : showCodeEntry && !registration
          ? `code-entry-${churchCodeLoading ? "loading" : "ready"}`
          : showRegistrationForm
            ? `registration-${selectedRole ?? "role"}-${classesLoading ? "loading" : "ready"}`
            : "empty";

  useEffect(() => {
    onAnimationStageChange?.(animationStage);
  }, [animationStage, onAnimationStageChange]);

  // Classes are filtered by the selected service before the applicant chooses
  // one. Class-leader requests never list the general group.
  const classes = useMemo(
    () =>
      directoryClasses.filter((item) => {
        if (selectedService && item.serviceId && item.serviceId !== selectedService.id) {
          return false;
        }
        if (
          selectedServiceKey &&
          item.serviceKey &&
          item.serviceKey !== selectedServiceKey
        ) {
          return false;
        }
        return selectedRole !== "class_leader" || item.grade !== "general";
      }),
    [directoryClasses, selectedRole, selectedService, selectedServiceKey],
  );

  // The service or role can change the class list, so the effective class is
  // always the stored choice when it is still offered, otherwise the first one.
  const classId =
    classChoice && classes.some((item) => item.id === classChoice)
      ? classChoice
      : needsClass
        ? classes[0]?.id ?? ""
        : "";

  const applyLookup = useCallback((
    body: CodeLookupResponse,
    typedCode: string,
    expectedRole?: "admin" | "priest",
    expectedChurchSlug?: string,
  ): string | null => {
    if (!body.church?.name || !body.church.slug) return t("register.churchCodeInvalid");
    if (body.registration?.role === "servant" || body.registration?.role === "class_leader") {
      return t("register.retiredCode");
    }
    const resolved = parseResolvedRegistration(body.registration);
    if (!resolved) return t("register.churchCodeInvalid");
    if (expectedRole && resolved.role !== expectedRole) {
      const expectedRoleKey: Record<"admin" | "priest", AppMessageKey> = {
        admin: "register.roleAdmin",
        priest: "register.rolePriest",
      };
      return t("register.churchCodeRoleMismatch", { role: t(expectedRoleKey[expectedRole]) });
    }
    if (expectedChurchSlug && body.church.slug !== expectedChurchSlug) {
      return t("register.churchCodeMismatch");
    }
    setChurchName(body.church.name);
    setChurchSlug(body.church.slug);
    setRegistration(resolved);
    setSelectedRole(resolved.role);
    setChurchCode(typedCode.toUpperCase());
    setChurchCodeError(null);
    return null;
  }, [t]);

  // Query parameters bootstrap the central join flow after hydration. A code
  // handed over by /join is held in sessionStorage (never the URL) so it is
  // consumed here and removed immediately. Only admin/priest codes are valid.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const initialSlug = params.get("church")?.trim().toLowerCase() || "";
    if (/^[a-z0-9-]{2,63}$/.test(initialSlug)) setRequestedChurchSlug(initialSlug);
    let initialCode = "";
    try {
      initialCode = window.sessionStorage.getItem("churchJoinCode")?.trim() || "";
      window.sessionStorage.removeItem("churchJoinCode");
    } catch {
      setBootstrapping(false);
      return;
    }
    if (!initialCode) {
      setBootstrapping(false);
      return;
    }

    setChurchCode(initialCode.toUpperCase());
    setChurchCodeLoading(true);
    void (async () => {
      try {
        const response = await fetch("/api/auth/church-code", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: initialCode }),
        });
        const body = (await response.json().catch(() => ({}))) as CodeLookupResponse;
        const lookupError = applyLookup(body, initialCode, undefined, initialSlug || undefined);
        if (!response.ok || lookupError) {
          throw new Error(body.message || lookupError || t("register.churchCodeInvalid"));
        }
      } catch (caught) {
        setRegistration(null);
        setSelectedRole(null);
        setChurchName(null);
        setChurchSlug(null);
        setChurchCodeError(caught instanceof Error ? caught.message : t("register.churchCodeInvalid"));
      } finally {
        setChurchCodeLoading(false);
        setBootstrapping(false);
      }
    })();
  }, [t, applyLookup]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // The public directory supplies both the active services (for the service
  // step) and their classes. It is fetched as soon as the church is known, so
  // the service step can appear before the role step.
  useEffect(() => {
    if (!hasChurch || registration) return;
    const slug = activeChurchSlug;
    const controller = new AbortController();
    const query = slug ? `?church=${encodeURIComponent(slug)}` : "";

    const loadDirectory = async () => {
      setClassesLoading(true);
      try {
        const response = await fetch(`/api/public/church-classes${query}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const body = (await response.json().catch(() => ({}))) as {
          data?: PublicClass[];
          services?: PublicService[];
          message?: string;
        };
        if (!response.ok) throw new Error(body.message || t("register.classesFailed"));
        const nextClasses = (body.data ?? []).filter(
          (item) => item && typeof item.id === "string" && typeof item.name === "string",
        );
        const nextServices = (body.services ?? []).filter(
          (item) => item && typeof item.key === "string" && typeof item.name === "string",
        );
        if (controller.signal.aborted) return;
        setDirectoryClasses(nextClasses);
        setServices(nextServices);
        setSelectedServiceKey((current) => {
          if (current && nextServices.some((service) => service.key === current)) return current;
          return nextServices.length === 1 ? nextServices[0].key : "";
        });
      } catch (caught) {
        if (caught instanceof DOMException && caught.name === "AbortError") return;
        if (controller.signal.aborted) return;
        setDirectoryClasses([]);
        setServices([]);
        toast.error(caught instanceof Error ? caught.message : t("register.classesFailed"));
      } finally {
        if (!controller.signal.aborted) setClassesLoading(false);
      }
    };

    void loadDirectory();
    return () => controller.abort();
  }, [hasChurch, registration, activeChurchSlug, t]);

  const validateChurchCode = async () => {
    const trimmed = churchCode.trim();
    if (!trimmed) {
      setChurchCodeError(t("register.churchCodeInvalid"));
      return;
    }
    if (!selectedRole || !CODE_ROLES.includes(selectedRole)) {
      setChurchCodeError(t("register.changeRole"));
      return;
    }
    const codeRole: "admin" | "priest" = selectedRole === "admin" ? "admin" : "priest";
    setChurchCodeLoading(true);
    setChurchCodeError(null);
    setRegistration(null);
    setChurchName(null);
    setChurchSlug(null);
    try {
      const response = await fetch("/api/auth/church-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: trimmed }),
      });
      const body = (await response.json().catch(() => ({}))) as CodeLookupResponse;
      const lookupError = applyLookup(
        body,
        trimmed,
        codeRole,
        requestedChurchSlug || undefined,
      );
      if (!response.ok || lookupError) {
        throw new Error(body.message || lookupError || t("register.churchCodeInvalid"));
      }
      toast.success(t("register.churchCodeSuccess", { name: body.church?.name || "" }));
    } catch (caught) {
      setChurchCodeError(
        caught instanceof Error ? caught.message : t("register.churchCodeInvalid"),
      );
    } finally {
      setChurchCodeLoading(false);
    }
  };

  const selectRole = (role: RegistrationRole) => {
    setSelectedRole(role);
    setChurchCode("");
    setRegistration(null);
    setClassChoice("");
    setChurchName(null);
    setChurchSlug(null);
    setChurchCodeError(null);
    setError(null);
  };

  const changeService = () => {
    setSelectedServiceKey("");
    setSelectedRole(null);
    setRegistration(null);
    setClassChoice("");
    setChurchCode("");
    setChurchCodeError(null);
    setError(null);
  };

  const returnToRoleSelection = () => {
    setSelectedRole(null);
    setChurchCode("");
    setRegistration(null);
    setClassChoice("");
    setChurchName(null);
    setChurchSlug(null);
    setChurchCodeError(null);
    setError(null);
  };

  const returnFromRegistration = () => {
    if (registration) {
      setRegistration(null);
      setChurchName(null);
      setChurchSlug(null);
      setChurchCodeError(null);
      return;
    }
    returnToRoleSelection();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!showRegistrationForm) {
      setError(t("register.chooseChurchFirst"));
      toast.error(t("register.chooseChurchFirst"));
      return;
    }
    if (needsServiceChoice && !selectedServiceKey) {
      setError(t("register.serviceRequired"));
      toast.error(t("register.serviceRequired"));
      return;
    }
    if (showCodeEntry && !registration) {
      setError(t("register.registrationCodeRequired"));
      toast.error(t("register.registrationCodeRequired"));
      return;
    }
    if (needsClass && !classId) {
      setError(classesLoading ? t("register.classesLoading") : t("register.classRequired"));
      toast.error(classesLoading ? t("register.classesLoading") : t("register.classRequired"));
      return;
    }
    if (!name.trim() || !email.trim() || !phone.trim() || !password) {
      setError(t("register.required"));
      toast.error(t("register.requiredToast"));
      return;
    }

    const policyIssue = passwordPolicyIssue(password);
    if (policyIssue) {
      const message = t(passwordPolicyMessageKey(policyIssue) as AppMessageKey);
      setError(message);
      toast.error(message);
      return;
    }

    if (password !== confirmPassword) {
      setError(t("register.passwordMismatch"));
      toast.error(t("register.passwordMismatch"));
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const result = await registerUser({
        name: name.trim(),
        email: email.trim().toLowerCase(),
        phone: phone.trim(),
        password,
        classId: needsClass ? classId : undefined,
        serviceKey: needsServiceChoice ? selectedServiceKey : undefined,
        churchCode: registration ? churchCode.trim() : undefined,
        churchSlug: activeChurchSlug || undefined,
        requestClassLeadership: selectedRole === "class_leader" || undefined,
      });

      toast.success(result.message || t("login.welcome", { name: result.user.name || name.trim() }));
      router.push(
        withChurchParam(
          "/dashboard",
          result.church?.slug || activeChurchSlug,
        ),
      );
    } catch (err: unknown) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : t("register.failed");
      setError(msg);
      toast.error(msg);
      setLoading(false);
    }
  };

  const BackIcon = direction === "rtl" ? ArrowRight : ArrowLeft;
  const isAr = locale === "ar";
  const brand = brandFor(locale);
  const parishDisplayName =
    church.state === "ready" && church.name
      ? church.name
      : churchName || (isAr ? "كنيسة السيدة العذراء مريم" : "St. Mary Coptic Orthodox Church (كنيسة السيدة العذراء مريم)");

  const copy = {
    sidebarSignUp: isAr ? "تسجيل خادم جديد" : "Servant Sign Up",
    sidebarSignIn: isAr ? "تسجيل الدخول" : "Sign In",
    sidebarDirectory: isAr ? "دليل الكنائس" : "Parish Directory",
    sidebarHome: isAr ? "الصفحة الرئيسية" : "Home",
    sidebarApproval: isAr ? "موافقة مسؤول الخدمة" : "Coordinator Approval",
    sidebarSeason: isAr ? "موسم الميلاد 2026" : "Nativity Season 2026",
    heroEyebrow: isAr ? "مساحة خدمتك" : "Your ministry space",
    heroTitle: isAr ? "انضم إلى خدمة كنيستك" : "Join your parish ministry",
    heroBody: isAr
      ? "أنشئ حساب الخادم الخاص بك لمتابعة الحضور، الافتقاد، وتحضير مدارس الأحد في موسم الميلاد المبارك."
      : "Create your servant account to manage attendance, follow-ups, and Sunday School preparation during this blessed Nativity season.",
    heroPrimaryCta: isAr ? "أكمل التسجيل" : "Complete registration",
    heroSecondaryCta: isAr ? "لديك حساب؟ سجّل دخول" : "Already registered? Sign in",
    vignetteCaption: isAr ? "مذود الميلاد" : "Nativity Manger",
    parishStripLabel: isAr ? "التسجيل لكنيسة" : "Registering for parish",
    bannerEyebrow: isAr ? "خدمة موسم الميلاد" : "Nativity Season Ministry",
    bannerTitle: isAr
      ? "نخدم معًا بوضوح ودفء ورعاية."
      : "Serve together with clarity, warmth, and care.",
    bannerBody: isAr
      ? "تواصل مع فصول كنيستك، نظّم تحضير الجمعة، ورافق كل طفل طوال السنة الليتورجية."
      : "Connect with your parish classes, organize Friday prep, and walk alongside every child throughout the liturgical year.",
    pillCommunity: isAr ? "مجتمع الخدام" : "Servant Community",
    pillPrep: isAr ? "تحضير دروس الجمعة" : "Friday Lesson Prep",
    pillFollowUps: isAr ? "المتابعات الرعوية" : "Pastoral Follow-ups",
    formBadge: isAr ? "تسجيل الخدام" : "Servant Registration",
    infoCard1Title: isAr ? "أدوار الكنيسة والأكواد" : "Parish roles & codes",
    infoCard1Body: isAr
      ? "الخدام وقادة الفصول يختارون دورهم مباشرةً دون الحاجة إلى كود. أما المسؤولون والآباء الكهنة فيستخدمون كود الكنيسة المخصص."
      : "Servants and class leaders choose their role directly without an invite code. Admins and clergy verify their role with the parish code.",
    infoCard2Title: isAr ? "خطوات الانضمام" : "Servant onboarding",
    step1: isAr ? "أرسل طلب تسجيلك كخادم" : "Submit your servant registration",
    step2: isAr ? "يؤكد المسؤول كنيستك وفصلك" : "Coordinator confirms your parish",
    step3: isAr ? "ابدأ متابعة الفصول والحضور والتحضير" : "Access classes, attendance & prep",
    signInShort: isAr ? "دخول" : "Sign in",
    switchLangLabel: isAr ? "Switch to English" : "التبديل إلى العربية",
  };

  const registrationHeaderAndForm = (
    <>
      <ChurchContextBar context={church} />
      {church.state === "none" && !activeChurchSlug ? (
        <ChooseChurchCard />
      ) : null}
      {churchCodeError && !showCodeEntry && !showRoleSelection && (
        <p className="mb-4 text-xs font-bold text-[#93000A]" role="alert">
          {churchCodeError}
        </p>
      )}
      <div className={embedded ? "text-start mb-6" : "text-start mb-6 flex flex-col gap-1.5"}>
        {embedded ? (
          <div className="flex items-center gap-2 mb-2">
            <span className="inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold tracking-wide text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200/60 dark:border-indigo-800/60">
              ✝ {t("common.appName")}
            </span>
          </div>
        ) : (
          <div className="inline-flex w-fit items-center gap-1.5 rounded-full bg-[#F0F3FF] border border-[#BCC7DE]/70 px-3 py-1 mb-1">
            <Snowflake className="h-4 w-4 text-[#D97706]" aria-hidden="true" />
            <span className="text-[12px] leading-[16px] font-bold text-[#3C475A]">
              {copy.formBadge}
            </span>
          </div>
        )}
        {embedded && locale !== "en" ? (
          <p
            className="text-[11px] font-semibold tracking-wide text-slate-500 dark:text-slate-400 mb-2"
            dir="ltr"
          >
            {brand.englishName}
          </p>
        ) : null}
        <h1
          className={
            embedded
              ? "text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-slate-100 mb-1 tracking-tight"
              : "wca-font-display text-[24px] leading-[32px] font-bold text-[#0F2557] tracking-tight"
          }
        >
          {showServiceSelection
            ? t("register.chooseServiceTitle")
            : showRoleSelection
              ? t("register.chooseRoleTitle")
              : t("register.title")}
        </h1>
        <p
          className={
            embedded
              ? "text-sm text-slate-500 dark:text-slate-400 font-medium"
              : "text-[14px] leading-[20px] text-[#3C475A]"
          }
        >
          {showServiceSelection
            ? t("register.chooseServiceSubtitle")
            : showRoleSelection
              ? t("register.chooseRoleSubtitle")
              : t("register.subtitle")}
        </p>
      </div>

      <form onSubmit={handleSubmit} className="text-start space-y-4">
        {showServiceSelection && (
          <section className="space-y-3" aria-labelledby="registration-service-title" data-christmas-field>
            <h2 id="registration-service-title" className="sr-only">
              {t("register.chooseServiceTitle")}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {services.map((service) => (
                <button
                  key={service.id}
                  type="button"
                  data-service={service.key}
                  onClick={() => {
                    setSelectedServiceKey(service.key);
                    setSelectedRole(null);
                    setRegistration(null);
                    setClassChoice("");
                    setError(null);
                  }}
                  className={
                    embedded
                      ? "min-h-24 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-800/50 p-4 text-start transition hover:border-indigo-400 hover:bg-indigo-50/70 dark:hover:bg-indigo-950/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                      : "min-h-24 rounded-xl border border-[#BCC7DE] bg-[#F0F3FF] p-4 text-start transition-colors hover:border-[#4A5D91] hover:bg-[#E7EEFF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4A5D91]"
                  }
                >
                  <span
                    className={
                      embedded
                        ? "block text-base font-bold text-slate-900 dark:text-slate-100"
                        : "block text-[15px] font-bold text-[#0F2557]"
                    }
                  >
                    {serviceLabel(service.key)}
                  </span>
                  <span
                    className={
                      embedded
                        ? "mt-1 block text-xs leading-5 text-slate-500 dark:text-slate-400"
                        : "mt-1 block text-xs leading-5 text-[#3C475A]"
                    }
                  >
                    {serviceHint(service.key)}
                  </span>
                </button>
              ))}
            </div>
            {classesLoading ? (
              <p className="flex items-center gap-2 text-xs font-semibold text-[#3C475A]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                {t("register.servicesLoading")}
              </p>
            ) : null}
          </section>
        )}

        {showRoleSelection && (
          <section className="space-y-3" aria-labelledby="registration-role-title" data-christmas-field>
            {needsServiceChoice && selectedServiceKey ? (
              <button
                type="button"
                onClick={changeService}
                className={
                  embedded
                    ? "text-sm font-semibold text-indigo-600 underline dark:text-indigo-300"
                    : "text-sm font-bold text-[#93000B] hover:underline"
                }
              >
                <BackIcon className="me-1 inline h-4 w-4" aria-hidden="true" />
                {t("register.changeService")}
              </button>
            ) : null}
            <h2 id="registration-role-title" className="sr-only">
              {t("register.chooseRoleTitle")}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {ROLE_OPTIONS.map(({ role, title, description, Icon }) => (
                <button
                  key={role}
                  type="button"
                  data-role={role}
                  onClick={() => selectRole(role)}
                  className={
                    embedded
                      ? "min-h-32 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-800/50 p-4 text-start transition hover:border-indigo-400 hover:bg-indigo-50/70 dark:hover:bg-indigo-950/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                      : "min-h-32 rounded-xl border border-[#BCC7DE] bg-[#F0F3FF] p-4 text-start transition-colors hover:border-[#4A5D91] hover:bg-[#E7EEFF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4A5D91]"
                  }
                >
                  <Icon
                    className={
                      embedded
                        ? "mb-2 h-6 w-6 text-indigo-600 dark:text-indigo-400"
                        : "mb-2 h-6 w-6 text-[#B91C1C]"
                    }
                    aria-hidden="true"
                  />
                  <span
                    className={
                      embedded
                        ? "block text-base font-bold text-slate-900 dark:text-slate-100"
                        : "block text-[15px] font-bold text-[#0F2557]"
                    }
                  >
                    {t(title)}
                  </span>
                  <span
                    className={
                      embedded
                        ? "mt-1 block text-xs leading-5 text-slate-500 dark:text-slate-400"
                        : "mt-1 block text-xs leading-5 text-[#3C475A]"
                    }
                  >
                    {t(description)}
                  </span>
                </button>
              ))}
            </div>
            {churchCodeError && (
              <p className="text-xs font-bold text-[#93000A]" role="alert">
                {churchCodeError}
              </p>
            )}
          </section>
        )}

        {showCodeEntry && (
          <section
            className={
              embedded
                ? "rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 space-y-3"
                : "rounded-xl border border-[#BCC7DE] bg-[#F0F3FF] p-4 space-y-3"
            }
            data-christmas-field
          >
            <button
              type="button"
              onClick={returnToRoleSelection}
              className={
                embedded
                  ? "text-sm font-semibold text-indigo-600 underline dark:text-indigo-300"
                  : "text-sm font-bold text-[#93000B] hover:underline"
              }
            >
              <BackIcon className="me-1 inline h-4 w-4" aria-hidden="true" />
              {t("register.changeRole")}
            </button>
            <p className={embedded ? "text-sm font-bold text-slate-900 dark:text-slate-100" : "text-sm font-bold text-[#0F2557]"}>
              {selectedRole === "admin" ? t("register.roleAdmin") : t("register.rolePriest")}
            </p>
            <label
              htmlFor="churchCode"
              className={embedded ? "text-xs font-semibold text-slate-600 dark:text-slate-300" : "text-xs font-bold text-[#111C2D]"}
            >
              {t("register.churchCode")}
            </label>
            <div className="flex gap-2">
              <input
                id="churchCode"
                type="text"
                value={churchCode}
                onChange={(event) => {
                  setChurchCode(event.target.value.toUpperCase());
                  setRegistration(null);
                  setChurchName(null);
                  setChurchSlug(null);
                  setChurchCodeError(null);
                }}
                placeholder={t("register.churchCodePlaceholder")}
                disabled={loading || churchCodeLoading}
                autoComplete="off"
                dir="ltr"
                className={
                  embedded
                    ? "h-12 min-w-0 flex-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/60 px-3 text-sm font-semibold tracking-wider"
                    : "wca-input wca-font-mono h-12 min-w-0 flex-1 px-3 text-[13px] font-medium tracking-wider bg-white"
                }
              />
              <button
                type="button"
                onClick={validateChurchCode}
                disabled={churchCodeLoading || loading || !hasTypedCode}
                className={embedded ? "btn ghost sm shrink-0" : "wca-btn-secondary shrink-0 px-4 h-12 text-xs"}
              >
                {churchCodeLoading
                  ? t("register.churchCodeChecking")
                  : t("register.churchCodeValidate")}
              </button>
            </div>
            <p className={embedded ? "text-xs text-slate-500 dark:text-slate-400" : "text-xs text-[#3C475A]"}>
              {selectedRole === "admin"
                ? t("register.adminCodeHint")
                : t("register.priestCodeHint")}
            </p>
            {churchName && (
              <p className="text-xs font-bold text-[#15803D]" role="status">
                {t("register.churchCodeSuccess", { name: churchName })}
                {roleLabel ? ` · ${roleLabel}` : ""}
              </p>
            )}
            {churchCodeError && (
              <p className="text-xs font-bold text-[#93000A]" role="alert">
                {churchCodeError}
              </p>
            )}
          </section>
        )}

        {showRegistrationForm ? (
          <div className="space-y-4">
            <button
              type="button"
              onClick={returnFromRegistration}
              className={
                embedded
                  ? "text-sm font-semibold text-indigo-600 underline dark:text-indigo-300"
                  : "text-sm font-bold text-[#93000B] hover:underline"
              }
            >
              <BackIcon className="me-1 inline h-4 w-4" aria-hidden="true" />
              {registration ? t("register.backToCode") : t("register.changeRole")}
            </button>
            <div data-christmas-field>
              <FloatingLabelInput
                id="name"
                label={t("register.name")}
                type="text"
                required
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={loading}
                startIcon={<User className="h-4 w-4" />}
                containerClassName={embedded ? "christmas-registration-field" : undefined}
              />
            </div>

            <div
              className={
                embedded
                  ? "rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3"
                  : "rounded-xl border border-[#BCC7DE]/80 bg-[#F0F3FF] p-3.5"
              }
              data-christmas-field
            >
              <p className={embedded ? "text-xs font-semibold text-slate-600 dark:text-slate-300" : "text-xs font-bold text-[#3C475A]"}>
                {t("register.authorizedRole")}
              </p>
              <p className={embedded ? "mt-1 flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-slate-100" : "mt-1 flex items-center gap-1.5 text-sm font-bold text-[#0F2557]"}>
                <ShieldCheck className={embedded ? "h-4 w-4 text-indigo-600 dark:text-indigo-400" : "h-4 w-4 text-[#15803D]"} aria-hidden="true" />
                {selectedRole === "class_leader"
                  ? (locale === "en" ? "Servant · leadership request pending" : "خادم · طلب قيادة بانتظار الموافقة")
                  : selectedRole === "servant"
                    ? (locale === "en" ? "Servant · class request pending" : "خادم · طلب فصل بانتظار الموافقة")
                    : roleLabel ?? t("register.roleServant")}
              </p>
              <p className={embedded ? "mt-1 text-[11px] text-slate-500 dark:text-slate-400" : "mt-1 text-[12px] text-[#3C475A]"}>
                {needsServiceChoice && selectedService ? (
                  <span className={embedded ? "mb-1 block font-semibold text-indigo-600 dark:text-indigo-300" : "mb-1 block font-bold text-[#1D4ED8]"}>
                    {t("register.selectedService")}:{" "}
                    {serviceLabel(selectedService.key)}
                  </span>
                ) : null}
                {needsServiceChoice
                  ? t("register.pendingServiceNote")
                  : needsClass
                    ? t("register.pendingClassNote")
                    : t("register.roleFromCode")}
              </p>
            </div>

            {needsClass && (
              <div className="fld" data-christmas-field>
                <label
                  htmlFor="classId"
                  className={embedded ? "text-xs font-semibold text-slate-600 dark:text-slate-300" : "text-xs font-bold text-[#111C2D] mb-1.5 block"}
                >
                  {selectedRole === "class_leader"
                    ? t("register.classLeaderClassLabel")
                    : t("register.classLabel")}
                </label>
                <select
                  id="classId"
                  value={classId}
                  onChange={(e) => setClassChoice(e.target.value)}
                  disabled={loading || classesLoading}
                  required
                  className={
                    embedded
                      ? "h-12 rounded-xl border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60"
                      : "wca-input h-12 px-3"
                  }
                >
                  {classes.length === 0 ? (
                    <option value="">
                      {classesLoading ? t("register.classesLoading") : t("register.noClasses")}
                    </option>
                  ) : (
                    classes.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))
                  )}
                </select>
                <p className={embedded ? "mt-1 text-[11px] text-slate-500 dark:text-slate-400" : "mt-1 text-[12px] text-[#3C475A]"}>
                  {t("register.classRequestHint")}
                </p>
              </div>
            )}

            {classesLoading && needsClass && classes.length > 0 ? (
              <p className="flex items-center gap-2 text-xs font-semibold text-[#3C475A]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                {t("register.classesLoading")}
              </p>
            ) : null}

            <div data-christmas-field>
              <FloatingLabelInput
                id="email"
                label={t("register.email")}
                type="email"
                required
                autoComplete="email"
                dir="ltr"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={loading}
                startIcon={<Mail className="h-4 w-4" />}
                containerClassName={embedded ? "christmas-registration-field" : undefined}
              />
            </div>

            <div data-christmas-field>
              <FloatingLabelInput
                id="phone"
                label={t("register.phone")}
                type="tel"
                required
                autoComplete="tel"
                dir="ltr"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                disabled={loading}
                startIcon={<Phone className="h-4 w-4" />}
                containerClassName={embedded ? "christmas-registration-field" : undefined}
              />
            </div>

            <div data-christmas-field>
              <FloatingLabelInput
                id="password"
                label={t("register.password")}
                type="password"
                required
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={loading}
                showPasswordToggle={true}
                startIcon={<Lock className="h-4 w-4" />}
                containerClassName={embedded ? "christmas-registration-field" : undefined}
              />
            </div>

            <div data-christmas-field>
              <FloatingLabelInput
                id="confirmPassword"
                label={t("register.confirmPassword")}
                type="password"
                required
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                disabled={loading}
                showPasswordToggle={true}
                error={
                  confirmPassword && password !== confirmPassword
                    ? t("register.passwordMismatch")
                    : null
                }
                startIcon={<Lock className="h-4 w-4" />}
                containerClassName={embedded ? "christmas-registration-field" : undefined}
              />
            </div>

            {error && (
              <div
                className={
                  embedded
                    ? "p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 text-xs sm:text-sm font-medium text-center"
                    : "wca-error-box p-3 text-xs sm:text-sm font-semibold text-center"
                }
                role="alert"
                data-christmas-field
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              data-christmas-submit
              className={
                embedded
                  ? "btn big w-full mt-4 flex items-center justify-center gap-2 shadow-lg shadow-indigo-600/20 active:scale-[0.99] transition-transform"
                  : "wca-btn-primary w-full mt-2 px-6 py-3.5"
              }
              disabled={loading || (needsClass && (classesLoading || !classId))}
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
                  <span>{t("register.submitting")}</span>
                </>
              ) : (
                <>
                  {!embedded && <UserPlus className="h-5 w-5" aria-hidden="true" />}
                  <span>{t("register.submit")}</span>
                </>
              )}
            </button>

            <p className={embedded ? "hint text-center mt-6 text-xs sm:text-sm text-slate-500 dark:text-slate-400" : "text-center pt-4 border-t border-[#BCC7DE]/60 text-[14px] text-[#3C475A]"}>
              {t("register.haveAccount")}{" "}
              {embedded ? (
                <button
                  type="button"
                  onClick={onReturnToLogin}
                  className="auth-accent-link font-bold hover:underline"
                >
                  {t("register.loginNow")}
                </button>
              ) : (
                <Link
                  href={withChurchParam("/login", activeChurchSlug)}
                  className="font-bold text-[#93000B] hover:underline ms-1"
                >
                  {t("register.loginNow")}
                </Link>
              )}
            </p>
          </div>
        ) : null}
      </form>
    </>
  );

  // Embedded mode keeps the original compact card used inside ChristmasLoginExperience.
  if (embedded) {
    return (
      <div className={christmasStyles.registration}>
        <MotionInView className="w-full min-w-0">
          <div className={`auth-card w-full bg-white/90 dark:bg-slate-900/90 backdrop-blur-2xl border border-slate-200/90 dark:border-slate-800/90 rounded-3xl p-7 sm:p-10 shadow-2xl ${christmasStyles.registrationCard}`}>
            {registrationHeaderAndForm}
          </div>
        </MotionInView>
      </div>
    );
  }

  // Standalone /register page matching Stitch SignUp.html exactly.
  return (
    <div className="wca-signup-shell relative flex flex-col lg:flex-row">
      {/* Subtle Falling Snow Overlay */}
      <div className="wca-snow-layer" aria-hidden="true">
        <span className="wca-snowflake text-[14px]" style={{ top: "4%", left: "8%", animationDelay: "0s" }}>❄</span>
        <span className="wca-snowflake text-[10px]" style={{ top: "12%", left: "24%", animationDelay: "-3s" }}>❄</span>
        <span className="wca-snowflake text-[12px]" style={{ top: "6%", left: "46%", animationDelay: "-6s" }}>❄</span>
        <span className="wca-snowflake text-[16px]" style={{ top: "14%", left: "68%", animationDelay: "-2s" }}>❄</span>
        <span className="wca-snowflake text-[12px]" style={{ top: "8%", left: "88%", animationDelay: "-8s" }}>❄</span>
        <span className="wca-snowflake text-[12px]" style={{ top: "30%", left: "14%", animationDelay: "-5s" }}>❄</span>
        <span className="wca-snowflake text-[14px]" style={{ top: "45%", left: "82%", animationDelay: "-10s" }}>❄</span>
      </div>

      {/* Frosted Left Sidebar */}
      <aside className="relative hidden lg:flex lg:w-64 xl:w-72 shrink-0 flex-col justify-between bg-white/85 backdrop-blur-md border-e border-[#BCC7DE]/50 p-4 shadow-lg shadow-[#0F2557]/10 overflow-hidden">
        <div className="pointer-events-none absolute top-0 inset-x-0 h-16 overflow-hidden" aria-hidden="true">
          <HollyGarlandSvg className="w-full h-full" />
        </div>

        <div className="relative z-10 flex flex-col gap-6 pt-4">
          <div className="flex flex-col items-center text-center gap-1.5 pt-2">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#FDE68A]/35 border border-[#D97706]/40 shadow-sm">
              <Plus className="h-7 w-7 text-[#D97706] stroke-[2.75]" aria-hidden="true" />
            </div>
            <span className="wca-font-display text-[16px] leading-snug font-bold text-[#0F2557]">
              {brand.englishName}
            </span>
          </div>

          <nav aria-label={isAr ? "تنقل التسجيل" : "Ministry navigation"} className="flex flex-col gap-1.5">
            <a
              href="#registration-form"
              aria-current="page"
              className="flex items-center justify-between rounded-full bg-gradient-to-r from-[#B91C1C] to-[#93000B] px-4 py-2.5 text-white shadow-md shadow-[#93000B]/25"
            >
              <span className="flex items-center gap-2">
                <UserPlus className="h-5 w-5" aria-hidden="true" />
                <span className="text-[14px] font-bold">{copy.sidebarSignUp}</span>
              </span>
              <Snowflake className="h-4 w-4 text-[#FDE68A]" aria-hidden="true" />
            </a>

            <Link
              href={withChurchParam("/login", activeChurchSlug)}
              className="flex items-center gap-2 rounded-full px-4 py-2.5 text-[14px] text-[#3C475A] transition-colors hover:bg-[#F0F3FF] hover:text-[#111C2D]"
            >
              <LogIn className="h-5 w-5" aria-hidden="true" />
              <span>{copy.sidebarSignIn}</span>
            </Link>

            <Link
              href="/churches"
              className="flex items-center gap-2 rounded-full px-4 py-2.5 text-[14px] text-[#3C475A] transition-colors hover:bg-[#F0F3FF] hover:text-[#111C2D]"
            >
              <Church className="h-5 w-5" aria-hidden="true" />
              <span>{copy.sidebarDirectory}</span>
            </Link>

            <Link
              href="/"
              className="flex items-center gap-2 rounded-full px-4 py-2.5 text-[14px] text-[#3C475A] transition-colors hover:bg-[#F0F3FF] hover:text-[#111C2D]"
            >
              <Home className="h-5 w-5" aria-hidden="true" />
              <span>{copy.sidebarHome}</span>
            </Link>

            <div className="my-1.5 border-t border-[#BCC7DE]/60" />

            <div className="flex items-center gap-2 px-4 py-2 text-[14px] text-[#3C475A]">
              <ShieldCheck className="h-5 w-5 text-[#D97706] shrink-0" aria-hidden="true" />
              <span>{copy.sidebarApproval}</span>
            </div>

            <div className="flex items-center gap-2 px-4 py-2 text-[14px] text-[#3C475A]">
              <Sparkles className="h-5 w-5 text-[#1D4ED8] shrink-0" aria-hidden="true" />
              <span>{copy.sidebarSeason}</span>
            </div>
          </nav>
        </div>

        <div className="relative z-10 mt-6 pt-4 flex items-end justify-between" aria-hidden="true">
          <SnowmanGiftsSvg className="w-full h-24" />
        </div>
      </aside>

      {/* Main Frosted Canvas */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Header Bar */}
        <header className="relative z-20 flex flex-wrap items-center justify-between gap-4 px-4 md:px-8 py-4 bg-white/75 backdrop-blur-md border-b border-[#BCC7DE]/50">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] bg-[#1D4ED8] text-white shadow-md shadow-[#1D4ED8]/25">
              <Plus className="h-6 w-6 stroke-[2.75]" aria-hidden="true" />
            </div>
            <div className="flex flex-col min-w-0">
              <span className="wca-font-display text-[16px] md:text-[18px] leading-tight font-bold text-[#0F2557] truncate">
                {brand.englishName}
              </span>
              <span className="text-[12px] font-bold text-[#93000B] truncate" dir="rtl" lang="ar">
                {parishDisplayName}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setLocale(isAr ? "en" : "ar")}
              aria-label={copy.switchLangLabel}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-white border border-[#BCC7DE]/70 text-[#111C2D] shadow-sm transition-colors hover:bg-[#F0F3FF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4A5D91]"
            >
              <Languages className="h-5 w-5" aria-hidden="true" />
            </button>
            <Link
              href="/"
              aria-label={t("common.backHome")}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-white border border-[#BCC7DE]/70 text-[#111C2D] shadow-sm transition-colors hover:bg-[#F0F3FF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4A5D91]"
            >
              <Home className="h-5 w-5" aria-hidden="true" />
            </Link>
            <Link
              href={withChurchParam("/login", activeChurchSlug)}
              className="inline-flex h-10 items-center gap-1.5 rounded-full bg-white border border-[#BCC7DE]/70 px-4 text-[12px] font-bold text-[#111C2D] shadow-sm transition-colors hover:bg-[#F0F3FF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4A5D91]"
            >
              <LogIn className="h-4 w-4 text-[#93000B]" aria-hidden="true" />
              <span>{copy.signInShort}</span>
            </Link>
          </div>
        </header>

        {/* Main Scrollable Content */}
        <main className="flex-1 px-4 md:px-8 py-6 flex flex-col gap-6 max-w-6xl w-full mx-auto">
          {/* Snowy Coptic Church & Santa Sleigh Starry Hero */}
          <section className="relative rounded-2xl overflow-hidden border border-[#BCC7DE]/60 bg-white shadow-lg shadow-[#0F2557]/10 min-h-[240px] flex items-center">
            <img
              src="/images/winter-church-auth/snowy_coptic_church_night.jpg"
              alt={
                isAr
                  ? "كنيسة قبطية أرثوذكسية مغطاة بالثلوج ومضاءة بنور الشموع تحت سماء الميلاد المرصعة بالنجوم"
                  : "Snowy Coptic Orthodox church lit with warm golden candlelight under a starry Christmas sky"
              }
              className="absolute inset-0 w-full h-full object-cover object-right"
            />
            <div className="wca-hero-fade absolute inset-0" aria-hidden="true" />

            <div
              className="pointer-events-none absolute top-3 end-8 hidden md:flex items-center gap-2 opacity-90"
              aria-hidden="true"
            >
              <SantaSleighMoonSvg className="w-44 h-14" />
            </div>

            <div className="relative z-10 w-full grid grid-cols-1 lg:grid-cols-12 gap-4 p-6 md:p-8 items-center">
              <div className="lg:col-span-7 flex flex-col gap-2.5 text-start">
                <div className="inline-flex items-center gap-1.5 text-[#1D4ED8]">
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  <span className="text-[12px] font-bold">{copy.heroEyebrow}</span>
                </div>
                <h2 className="wca-font-display text-[30px] md:text-[40px] leading-[1.2] font-bold text-[#0F2557] text-balance">
                  {copy.heroTitle}
                </h2>
                <p className="text-[14px] leading-[21px] text-[#111C2D] max-w-xl text-pretty">
                  {copy.heroBody}
                </p>
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <a href="#registration-form" className="wca-btn-primary px-4 py-2.5 text-[12px]">
                    <UserPlus className="h-4 w-4" aria-hidden="true" />
                    <span>{copy.heroPrimaryCta}</span>
                  </a>
                  <Link
                    href={withChurchParam("/login", activeChurchSlug)}
                    className="wca-btn-secondary px-4 py-2.5 text-[12px]"
                  >
                    <Heart className="h-4 w-4 text-[#4A5D91]" aria-hidden="true" />
                    <span>{copy.heroSecondaryCta}</span>
                  </Link>
                </div>
              </div>

              <div className="hidden lg:flex lg:col-span-5 justify-end items-end">
                <div className="relative w-56 h-36 rounded-xl overflow-hidden border-2 border-[#FDE68A]/70 shadow-xl shadow-[#0F2557]/30">
                  <img
                    src="/images/winter-church-auth/holy_family_sheep_manger.jpg"
                    alt={
                      isAr
                        ? "مذود الميلاد المضاء بدفء مع العائلة المقدسة والخراف"
                        : "Warmly lit Nativity manger with Mary, Joseph, baby Jesus, and sheep"
                    }
                    className="w-full h-full object-cover"
                  />
                  <div
                    className="absolute inset-0 bg-gradient-to-t from-[#0F2557]/60 via-transparent to-transparent"
                    aria-hidden="true"
                  />
                  <span className="absolute bottom-2 start-3 text-[12px] font-bold text-[#FDE68A]">
                    {copy.vignetteCaption}
                  </span>
                </div>
              </div>
            </div>
          </section>

          {/* Parish Context Strip */}
          <section
            aria-label={isAr ? "الكنيسة المختارة" : "Parish context"}
            className="relative rounded-2xl bg-white/90 backdrop-blur-md border border-[#BCC7DE]/60 px-4 py-3 shadow-sm flex flex-wrap items-center justify-between gap-4 overflow-hidden"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#15803D] text-white shadow-sm">
                <Church className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="flex flex-col min-w-0 text-start">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#3C475A]">
                  {copy.parishStripLabel}
                </span>
                <span className="text-[16px] font-bold text-[#0F2557] truncate" dir="auto">
                  {parishDisplayName}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2 pe-1">
              <span className="text-[12px] font-bold text-[#15803D]">{brand.englishName}</span>
              <HollySprigSvg className="w-8 h-6 shrink-0" />
            </div>
          </section>

          {/* Midnight Starry Nativity Banner */}
          <section className="relative rounded-2xl overflow-hidden bg-[#0F2557] border border-[#FDE68A]/30 shadow-xl shadow-[#0F2557]/20">
            <img
              src="/images/winter-church-auth/nativity_snowy_church.jpg"
              alt={
                isAr
                  ? "مشهد الميلاد تحت النجوم مع كنيسة قبطية ثلجية ونور المذود الدافئ"
                  : "Starry Nativity scene with snowy Coptic church and warm manger light"
              }
              className="absolute inset-0 w-full h-full object-cover object-right opacity-55"
            />
            <div className="wca-nativity-fade absolute inset-0" aria-hidden="true" />

            <div className="pointer-events-none absolute top-0 start-0 w-24 h-20" aria-hidden="true">
              <HollyCornerBannerSvg className="w-full h-full" />
            </div>

            <div className="relative z-10 p-6 md:p-8 flex flex-col gap-2.5 max-w-2xl text-start">
              <div className="inline-flex items-center gap-1.5">
                <Star className="h-4 w-4 text-[#FDE68A] fill-[#FDE68A]" aria-hidden="true" />
                <span className="text-[12px] font-bold text-[#FDE68A]">{copy.bannerEyebrow}</span>
              </div>
              <h2 className="wca-font-display text-[24px] md:text-[32px] leading-[1.25] font-bold text-white text-balance">
                {copy.bannerTitle}
              </h2>
              <p className="text-[14px] leading-[21px] text-[#ECF1FF] text-pretty">
                {copy.bannerBody}
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0F2557]/80 border border-[#FDE68A]/50 px-3 py-1 text-[12px] font-bold text-[#FDE68A]">
                  <Users className="h-4 w-4" aria-hidden="true" />
                  {copy.pillCommunity}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0F2557]/80 border border-[#FDE68A]/50 px-3 py-1 text-[12px] font-bold text-[#FDE68A]">
                  <BookOpen className="h-4 w-4" aria-hidden="true" />
                  {copy.pillPrep}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0F2557]/80 border border-[#FDE68A]/50 px-3 py-1 text-[12px] font-bold text-[#FDE68A]">
                  <Heart className="h-4 w-4" aria-hidden="true" />
                  {copy.pillFollowUps}
                </span>
              </div>
            </div>
          </section>

          {/* Frosted Registration Card + Festive Info Cards */}
          <div id="registration-form" className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <section className="relative lg:col-span-8 rounded-2xl bg-white/95 backdrop-blur-md border border-[#BCC7DE]/60 p-6 md:p-8 shadow-lg shadow-[#0F2557]/10 overflow-hidden">
              <div className="pointer-events-none absolute top-2 end-3 opacity-85" aria-hidden="true">
                <HollyCardAccentSvg className="w-12 h-9" />
              </div>

              <div className="relative z-10 flex flex-col gap-4">
                {registrationHeaderAndForm}
              </div>
            </section>

            {/* Right Frosted Info Cards */}
            <div className="lg:col-span-4 flex flex-col gap-4">
              <article className="relative rounded-2xl bg-white/95 backdrop-blur-md border border-[#BCC7DE]/60 p-6 shadow-lg shadow-[#0F2557]/10 overflow-hidden text-start">
                <div className="flex items-center gap-2.5 mb-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#1D4ED8] text-white shadow-sm">
                    <KeyRound className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <h3 className="text-[16px] font-bold text-[#0F2557]">{copy.infoCard1Title}</h3>
                </div>
                <p className="text-[14px] leading-[21px] text-[#3C475A] pb-6">
                  {copy.infoCard1Body}
                </p>
                <div className="pointer-events-none absolute bottom-1 end-2 opacity-90" aria-hidden="true">
                  <HollyGiftCornerSvg variant="crimson" className="w-16 h-7" />
                </div>
              </article>

              <article className="relative rounded-2xl bg-white/95 backdrop-blur-md border border-[#BCC7DE]/60 p-6 shadow-lg shadow-[#0F2557]/10 overflow-hidden text-start">
                <div className="flex items-center gap-2.5 mb-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#15803D] text-white shadow-sm">
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <h3 className="text-[16px] font-bold text-[#0F2557]">{copy.infoCard2Title}</h3>
                </div>
                <ul className="flex flex-col gap-2 pb-6 text-[14px] leading-[20px] text-[#3C475A]">
                  <li className="flex items-center gap-2">
                    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#FFDAD6] text-[#B91C1C] text-[11px] font-bold">
                      1
                    </span>
                    <span>{copy.step1}</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#FFDAD6] text-[#B91C1C] text-[11px] font-bold">
                      2
                    </span>
                    <span>{copy.step2}</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#FFDAD6] text-[#B91C1C] text-[11px] font-bold">
                      3
                    </span>
                    <span>{copy.step3}</span>
                  </li>
                </ul>
                <div className="pointer-events-none absolute bottom-1 end-2 opacity-90" aria-hidden="true">
                  <HollyGiftCornerSvg variant="emerald" className="w-16 h-7" />
                </div>
              </article>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
