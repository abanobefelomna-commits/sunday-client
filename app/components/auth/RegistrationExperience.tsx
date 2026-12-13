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

  return (
    <div className={embedded ? christmasStyles.registration : "auth-page relative min-h-screen py-16 px-4 grid place-items-center"}>
      {/* Top bar with back link & locale switch */}
      {!embedded ? <header className="absolute top-4 sm:top-6 inset-x-4 sm:inset-x-8 z-20 flex items-center justify-between pointer-events-auto">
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
      </header> : null}

      <MotionInView className={embedded ? "w-full min-w-0" : "w-full min-w-0 max-w-lg z-10 my-auto py-8"}>
        <div className={`auth-card w-full bg-white/90 dark:bg-slate-900/90 backdrop-blur-2xl border border-slate-200/90 dark:border-slate-800/90 rounded-3xl p-7 sm:p-10 shadow-2xl ${embedded ? christmasStyles.registrationCard : ""}`}>
          <ChurchContextBar context={church} />
          {church.state === "none" && !activeChurchSlug ? (
            <ChooseChurchCard />
          ) : null}
          {churchCodeError && !showCodeEntry && !showRoleSelection && (
            <p className="mb-4 text-xs font-bold text-red-600 dark:text-red-400" role="alert">
              {churchCodeError}
            </p>
          )}
          <div className="text-start mb-6">
            <div className="flex items-center gap-2 mb-2">
              <span className="inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold tracking-wide text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200/60 dark:border-indigo-800/60">
                ✝ {t("common.appName")}
              </span>
            </div>
            {locale !== "en" ? (
              <p
                className="text-[11px] font-semibold tracking-wide text-slate-500 dark:text-slate-400 mb-2"
                dir="ltr"
              >
                {brandFor(locale).englishName}
              </p>
            ) : null}
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-slate-100 mb-1 tracking-tight">
              {showServiceSelection
                ? t("register.chooseServiceTitle")
                : showRoleSelection
                  ? t("register.chooseRoleTitle")
                  : t("register.title")}
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 font-medium">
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
                      className="min-h-24 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-800/50 p-4 text-start transition hover:border-indigo-400 hover:bg-indigo-50/70 dark:hover:bg-indigo-950/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                    >
                      <span className="block text-base font-bold text-slate-900 dark:text-slate-100">
                        {service.key === "preparatory"
                          ? t("register.servicePreparatory")
                          : service.key === "sunday_school"
                            ? t("register.serviceSundaySchool")
                            : service.name}
                      </span>
                      <span className="mt-1 block text-xs leading-5 text-slate-500 dark:text-slate-400">
                        {service.key === "preparatory"
                          ? t("register.servicePreparatoryHint")
                          : t("register.serviceSundaySchoolHint")}
                      </span>
                    </button>
                  ))}
                </div>
                {classesLoading ? (
                  <p className="flex items-center gap-2 text-xs font-semibold text-slate-500">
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
                    className="text-sm font-semibold text-indigo-600 underline dark:text-indigo-300"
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
                      className="min-h-32 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-800/50 p-4 text-start transition hover:border-indigo-400 hover:bg-indigo-50/70 dark:hover:bg-indigo-950/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                    >
                      <Icon className="mb-2 h-6 w-6 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                      <span className="block text-base font-bold text-slate-900 dark:text-slate-100">
                        {t(title)}
                      </span>
                      <span className="mt-1 block text-xs leading-5 text-slate-500 dark:text-slate-400">
                        {t(description)}
                      </span>
                    </button>
                  ))}
                </div>
                {churchCodeError && (
                  <p className="text-xs font-bold text-red-600 dark:text-red-400" role="alert">
                    {churchCodeError}
                  </p>
                )}
              </section>
            )}

            {showCodeEntry && (
              <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 space-y-3" data-christmas-field>
                <button
                  type="button"
                  onClick={returnToRoleSelection}
                  className="text-sm font-semibold text-indigo-600 underline dark:text-indigo-300"
                >
                  <BackIcon className="me-1 inline h-4 w-4" aria-hidden="true" />
                  {t("register.changeRole")}
                </button>
                <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {selectedRole === "admin" ? t("register.roleAdmin") : t("register.rolePriest")}
                </p>
                <label
                  htmlFor="churchCode"
                  className="text-xs font-semibold text-slate-600 dark:text-slate-300"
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
                    className="h-12 min-w-0 flex-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/60 px-3 text-sm font-semibold tracking-wider"
                  />
                  <button
                    type="button"
                    onClick={validateChurchCode}
                    disabled={churchCodeLoading || loading || !hasTypedCode}
                    className="btn ghost sm shrink-0"
                  >
                    {churchCodeLoading
                      ? t("register.churchCodeChecking")
                      : t("register.churchCodeValidate")}
                  </button>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {selectedRole === "admin"
                    ? t("register.adminCodeHint")
                    : t("register.priestCodeHint")}
                </p>
                {churchName && (
                  <p className="text-xs font-bold text-emerald-600 dark:text-emerald-400" role="status">
                    {t("register.churchCodeSuccess", { name: churchName })}
                    {roleLabel ? ` · ${roleLabel}` : ""}
                  </p>
                )}
                {churchCodeError && (
                  <p className="text-xs font-bold text-red-600 dark:text-red-400" role="alert">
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
                  className="text-sm font-semibold text-indigo-600 underline dark:text-indigo-300"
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

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3" data-christmas-field>
                  <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    {t("register.authorizedRole")}
                  </p>
                  <p className="mt-1 flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-slate-100">
                    <ShieldCheck className="h-4 w-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                    {selectedRole === "class_leader"
                      ? (locale === "en" ? "Servant · leadership request pending" : "خادم · طلب قيادة بانتظار الموافقة")
                      : selectedRole === "servant"
                        ? (locale === "en" ? "Servant · class request pending" : "خادم · طلب فصل بانتظار الموافقة")
                        : roleLabel ?? t("register.roleServant")}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {needsServiceChoice && selectedService ? (
                      <span className="mb-1 block font-semibold text-indigo-600 dark:text-indigo-300">
                        {t("register.selectedService")}:{" "}
                        {selectedService.key === "preparatory"
                          ? t("register.servicePreparatory")
                          : selectedService.key === "sunday_school"
                            ? t("register.serviceSundaySchool")
                            : selectedService.name}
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
                    <label htmlFor="classId" className="text-xs font-semibold text-slate-600 dark:text-slate-300">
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
                      className="h-12 rounded-xl border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60"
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
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      {t("register.classRequestHint")}
                    </p>
                  </div>
                )}

                {classesLoading && needsClass && classes.length > 0 ? (
                  <p className="flex items-center gap-2 text-xs font-semibold text-slate-500">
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
                    className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 text-xs sm:text-sm font-medium text-center"
                    role="alert"
                    data-christmas-field
                  >
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  data-christmas-submit
                  className="btn big w-full mt-4 flex items-center justify-center gap-2 shadow-lg shadow-indigo-600/20 active:scale-[0.99] transition-transform"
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
                    <span>{t("register.submit")}</span>
                  )}
                </button>

                <p className="hint text-center mt-6 text-xs sm:text-sm text-slate-500 dark:text-slate-400">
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
                      className="auth-accent-link font-bold hover:underline"
                    >
                      {t("register.loginNow")}
                    </Link>
                  )}
                </p>
              </div>
            ) : null}
          </form>
        </div>
      </MotionInView>
    </div>
  );
}
