"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  Lock,
  ArrowLeft,
  ArrowRight,
  Check,
  ShieldCheck,
  UserRound,
  UsersRound,
  Church,
  Loader2,
  UserPlus,
  type LucideIcon,
} from "lucide-react";
import { useI18n, type AppMessageKey } from "../../lib/app-i18n";
import { FloatingLabelInput } from "../ui/FloatingInput";
import { PhoneField } from "./PhoneField";
import { normalizePhone } from "../../lib/phone";
import { MotionInView } from "../motion";
import {
  ChooseChurchCard,
  ChurchContextBar,
  useChurchContext,
} from "./ChurchContextBar";
import { AuthHero, AuthTopRow } from "./SundaySchoolAuth";
import { AuthSwitchLink, useArrivedBySwitch } from "./auth-switch";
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
  /** Service an administrator code is bound to (null = legacy default). */
  serviceKey: string | null;
}

interface CodeLookupResponse {
  church?: { name?: string; slug?: string };
  registration?: {
    purpose?: string;
    role?: string;
    className?: string | null;
    serviceKey?: string | null;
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

const DEFAULT_SERVICE_KEY = "sunday_school";

/** Clear selected state shared by the service cards (embedded and standalone). */
const SELECTED_CARD_STYLE: React.CSSProperties = {
  borderColor: "#4f46e5",
  boxShadow: "0 0 0 2px rgba(79, 70, 229, 0.28)",
};

function parseResolvedRegistration(value: CodeLookupResponse["registration"]): ResolvedRegistration | null {
  if (!value) return null;
  if (value.role !== "admin" && value.role !== "priest") return null;
  return {
    role: value.role,
    serviceKey: typeof value.serviceKey === "string" ? value.serviceKey : null,
  };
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
  const [phoneCountry, setPhoneCountry] = useState("EG");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [churchCode, setChurchCode] = useState("");
  const [selectedRole, setSelectedRole] = useState<RegistrationRole | null>(null);
  const [registration, setRegistration] = useState<ResolvedRegistration | null>(null);
  // Administrator/priest without an invitation code: the account is created as
  // an ordinary servant and a role request goes to the Super Admin.
  const [requestMode, setRequestMode] = useState(false);
  const [classChoice, setClassChoice] = useState("");
  const [directoryClasses, setDirectoryClasses] = useState<PublicClass[]>([]);
  const [services, setServices] = useState<PublicService[]>([]);
  const [selectedServiceKey, setSelectedServiceKey] = useState("");
  // The service step is confirmed explicitly (Continue) so the choice can be
  // reviewed, changed and restored when the applicant goes back.
  const [serviceConfirmed, setServiceConfirmed] = useState(false);
  const [directoryLoaded, setDirectoryLoaded] = useState(false);
  const loadedDirectorySlugRef = useRef<string | null>(null);
  const submittingRef = useRef(false);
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
  const arrivedBySwitch = useArrivedBySwitch();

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
  // Flow: church -> service -> role -> code (admin/priest) or form. The service
  // step is always shown before the role step in a multi-service church, and
  // nothing is preselected. A priest registers once for the whole church, so
  // the chosen service never becomes a membership for that role.
  const roleUsesService = selectedRole !== null && selectedRole !== "priest";
  const serviceStepRequired = needsServiceChoice;
  const serviceReady = !serviceStepRequired || serviceConfirmed;
  const directoryReady = !hasChurch || directoryLoaded;
  const showServiceSelection = Boolean(
    !bootstrapping &&
      !registration &&
      hasChurch &&
      directoryReady &&
      serviceStepRequired &&
      !serviceConfirmed &&
      !selectedRole,
  );
  const showRoleSelection = Boolean(
    !bootstrapping &&
      !registration &&
      hasChurch &&
      directoryReady &&
      serviceReady &&
      !selectedRole,
  );
  const showCodeEntry =
    (selectedRole === "admin" || selectedRole === "priest") && serviceReady;
  const showRegistrationForm = Boolean(
    registration ||
      ((selectedRole === "servant" || selectedRole === "class_leader") && serviceReady) ||
      (requestMode &&
        selectedRole !== null &&
        CODE_ROLES.includes(selectedRole) &&
        serviceReady),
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
    expectedServiceKey?: string,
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
    // An administrator code belongs to one service. The server enforces this
    // too; checking here gives the applicant the message before submitting.
    if (resolved.role === "admin") {
      const codeService = resolved.serviceKey ?? DEFAULT_SERVICE_KEY;
      if (expectedServiceKey && codeService !== expectedServiceKey) {
        return locale === "en"
          ? "This code belongs to a different service than the one you selected."
          : "هذا الرمز مخصص لخدمة أخرى غير التي اخترتها.";
      }
      setSelectedServiceKey(codeService);
    }
    setServiceConfirmed(true);
    setChurchName(body.church.name);
    setChurchSlug(body.church.slug);
    setRegistration(resolved);
    setSelectedRole(resolved.role);
    setChurchCode(typedCode.toUpperCase());
    setChurchCodeError(null);
    return null;
  }, [t, locale]);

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
  // the service step can appear before the role step. A service is never
  // selected automatically: the applicant must pick one explicitly.
  useEffect(() => {
    if (!hasChurch || registration) return;
    const slug = activeChurchSlug ?? "";
    const controller = new AbortController();
    const query = slug ? `?church=${encodeURIComponent(slug)}` : "";
    if (loadedDirectorySlugRef.current !== slug) {
      setDirectoryLoaded(false);
    }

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
        setSelectedServiceKey((current) =>
          current && nextServices.some((service) => service.key === current) ? current : "",
        );
      } catch (caught) {
        if (caught instanceof DOMException && caught.name === "AbortError") return;
        if (controller.signal.aborted) return;
        setDirectoryClasses([]);
        setServices([]);
        toast.error(caught instanceof Error ? caught.message : t("register.classesFailed"));
      } finally {
        if (!controller.signal.aborted) {
          loadedDirectorySlugRef.current = slug;
          setDirectoryLoaded(true);
          setClassesLoading(false);
        }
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
        codeRole === "admin" && needsServiceChoice && selectedServiceKey
          ? selectedServiceKey
          : undefined,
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
    setRequestMode(false);
    // The confirmed service choice is kept: service was chosen before the
    // role, so changing the role must not send the applicant back a step.
    setChurchCode("");
    setRegistration(null);
    setClassChoice("");
    setChurchName(null);
    setChurchSlug(null);
    setChurchCodeError(null);
    setError(null);
  };

  const chooseService = (key: string) => {
    if (key !== selectedServiceKey) setClassChoice("");
    setSelectedServiceKey(key);
    setError(null);
  };

  const confirmService = () => {
    if (!selectedServiceKey) {
      setError(t("register.serviceRequired"));
      toast.error(t("register.serviceRequired"));
      return;
    }
    setError(null);
    setServiceConfirmed(true);
  };

  // Back to the service step from role selection. The earlier choice is
  // retained, not cleared, and the role must be chosen again after confirming.
  const changeService = () => {
    setSelectedRole(null);
    setRequestMode(false);
    setServiceConfirmed(false);
    setRegistration(null);
    setChurchName(null);
    setChurchSlug(null);
    setClassChoice("");
    setChurchCode("");
    setChurchCodeError(null);
    setError(null);
  };

  // Back to the role step while keeping the already-confirmed service.
  const returnToRoleSelection = () => {
    setSelectedRole(null);
    setRequestMode(false);
    setChurchCode("");
    setRegistration(null);
    setClassChoice("");
    setChurchName(null);
    setChurchSlug(null);
    setChurchCodeError(null);
    setError(null);
  };

  const returnFromRegistration = () => {
    if (requestMode) {
      setRequestMode(false);
      setError(null);
      return;
    }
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
    if (submittingRef.current) return;
    if (serviceStepRequired && !selectedServiceKey) {
      setError(t("register.serviceRequired"));
      toast.error(t("register.serviceRequired"));
      return;
    }
    if (showCodeEntry && !registration && !requestMode) {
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

    if (!normalizePhone(phone, phoneCountry)) {
      const message =
        locale === "en"
          ? "Check the phone number and country code."
          : "رقم الهاتف غير صحيح. اختر الدولة ثم اكتب الرقم";
      setError(message);
      toast.error(message);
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

    submittingRef.current = true;
    setLoading(true);
    setError(null);

    try {
      const result = await registerUser({
        name: name.trim(),
        email: email.trim().toLowerCase(),
        phone: phone.trim(),
        phoneCountry,
        password,
        classId: needsClass ? classId : undefined,
        serviceKey:
          serviceStepRequired && selectedRole !== "priest" ? selectedServiceKey : undefined,
        churchCode: registration ? churchCode.trim() : undefined,
        // Intent only: the server creates an ordinary servant and asks the
        // Super Admin to approve this role. It never grants the role itself.
        requestedRole:
          requestMode && !registration && (selectedRole === "admin" || selectedRole === "priest")
            ? selectedRole
            : undefined,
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
      submittingRef.current = false;
      setLoading(false);
    }
  };

  const BackIcon = direction === "rtl" ? ArrowRight : ArrowLeft;
  const isAr = locale === "ar";
  const brand = brandFor(locale);
  const parishDisplayName =
    church.state === "ready" && church.name
      ? church.name
      : churchName || (isAr ? "كنيسة السيدة العذراء مريم" : "St. Mary Coptic Orthodox Church");

  const activeRoleKey = registration?.role ?? selectedRole;
  const activeRoleDisplay =
    activeRoleKey === "admin"
      ? t("register.roleAdmin")
      : activeRoleKey === "priest"
        ? t("register.rolePriest")
        : activeRoleKey === "class_leader"
          ? t("register.roleClassLeader")
          : activeRoleKey === "servant"
            ? t("register.roleServant")
            : null;

  const copy = {
    brandTitle: isAr ? "مدارس الأحد" : "Sunday School",
    mobileBadge: activeRoleDisplay
      ? isAr
        ? `حساب ${activeRoleDisplay}`
        : `${activeRoleDisplay} Account`
      : isAr
        ? "حساب جديد"
        : "New Account",
    heroTitle: isAr ? "انضم إلى مجتمع مدارس الأحد" : "Join the Sunday School community",
    heroBody: isAr
      ? "أنشئ حسابك لمتابعة الحضور، وتنظيم الافتقاد الرعوي، والتواصل المستمر مع كنيستك."
      : "Create your account to track attendance, organize pastoral visitation, and stay connected with your parish.",
    check1: isAr
      ? "ربط مباشر بفصول الكنيسة ومتابعة الحضور"
      : "Direct connection to parish classes and attendance",
    check2: isAr
      ? "إشعارات فورية لمتابعة الافتقاد والأخبار"
      : "Instant notifications for visitations and parish news",
    formBadge: activeRoleDisplay
      ? isAr
        ? `تسجيل ${activeRoleDisplay}`
        : `${activeRoleDisplay} Registration`
      : isAr
        ? "حساب جديد"
        : "New Account",
    parishDirectory: isAr ? "دليل الكنائس" : "Parish Directory",
    switchLangLabel: isAr ? "EN" : "عربي",
    namePlaceholder: t("register.namePlaceholder"),
    emailPlaceholder: "servant@church.org",
    passwordPlaceholder: isAr
      ? "١٠ أحرف على الأقل، حرف ورقم"
      : "At least 10 characters, letter and number",
    passwordInputPlaceholder: isAr ? "أدخل كلمة المرور" : "Enter your password",
    confirmPasswordPlaceholder: isAr ? "أعد كتابة كلمة المرور" : "Re-enter your password",
    passwordMismatch: t("register.passwordMismatch"),
  };

  const roleSummary = (
    <div
      className={
        embedded
          ? "rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3"
          : "auth-roleSummary"
      }
      data-christmas-field
    >
      <p className={embedded ? "text-xs font-semibold text-slate-600 dark:text-slate-300" : "auth-roleSummaryTitle"}>
        {t("register.authorizedRole")}
      </p>
      <p
        className={
          embedded
            ? "mt-1 flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-slate-100"
            : "auth-roleSummaryValue"
        }
      >
        <ShieldCheck
          className={
            embedded ? "h-4 w-4 text-indigo-600 dark:text-indigo-400" : undefined
          }
          aria-hidden="true"
        />
        {selectedRole === "class_leader"
          ? (locale === "en" ? "Servant · leadership request pending" : "خادم · طلب قيادة بانتظار الموافقة")
          : selectedRole === "servant"
            ? (locale === "en" ? "Servant · class request pending" : "خادم · طلب فصل بانتظار الموافقة")
            : requestMode
              ? (locale === "en" ? "Servant · role request pending approval" : "خادم · طلب صلاحية بانتظار الموافقة")
              : roleLabel ?? t("register.roleServant")}
      </p>
      <p className={embedded ? "mt-1 text-[11px] text-slate-500 dark:text-slate-400" : "auth-roleSummaryNote"}>
        {serviceStepRequired && roleUsesService && selectedService ? (
          <span className={embedded ? "mb-1 block font-semibold text-indigo-600 dark:text-indigo-300" : "auth-roleService"}>
            {t("register.selectedService")}:{" "}
            {serviceLabel(selectedService.key)}
          </span>
        ) : null}
        {serviceStepRequired
          ? t("register.pendingServiceNote")
          : needsClass
            ? t("register.pendingClassNote")
            : t("register.roleFromCode")}
      </p>
    </div>
  );

  const registrationHeaderAndForm = (
    <>
      <ChurchContextBar context={church} />
      {church.state === "none" && !activeChurchSlug ? (
        <ChooseChurchCard />
      ) : null}
      {churchCodeError && !showCodeEntry && !showRoleSelection && (
        <p
          className={embedded ? "mb-4 text-xs font-bold text-[#93000A]" : "auth-fieldError"}
          role="alert"
        >
          {churchCodeError}
        </p>
      )}
      <header className={embedded ? "text-start mb-6" : "auth-cardHeader"}>
        {embedded ? (
          <div className="flex items-center gap-2 mb-2">
            <span className="inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold tracking-wide text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200/60 dark:border-indigo-800/60">
              ✝ {t("common.appName")}
            </span>
          </div>
        ) : (
          <span className="auth-headerBadge auth-desktopBadge">{copy.formBadge}</span>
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
              : "auth-heading"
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
              : "auth-subtitle"
          }
        >
          {showServiceSelection
            ? t("register.chooseServiceSubtitle")
            : showRoleSelection
              ? t("register.chooseRoleSubtitle")
              : t("register.subtitle")}
        </p>
      </header>

      <form onSubmit={handleSubmit} className={embedded ? "text-start space-y-4" : "auth-form"}>
        {showServiceSelection && (
          <section
            className={embedded ? "space-y-3" : "auth-stepSection"}
            aria-labelledby="registration-service-title"
            data-christmas-field
          >
            <h2 id="registration-service-title" className="sr-only">
              {t("register.chooseServiceTitle")}
            </h2>
            <div className={embedded ? "grid grid-cols-1 sm:grid-cols-2 gap-3" : "auth-choiceGrid"}>
              {services.map((service) => (
                <button
                  key={service.id}
                  type="button"
                  data-service={service.key}
                  aria-pressed={selectedServiceKey === service.key}
                  data-selected={selectedServiceKey === service.key ? "true" : undefined}
                  disabled={loading}
                  style={selectedServiceKey === service.key ? SELECTED_CARD_STYLE : undefined}
                  onClick={() => chooseService(service.key)}
                  className={
                    embedded
                      ? "min-h-24 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-800/50 p-4 text-start transition hover:border-indigo-400 hover:bg-indigo-50/70 dark:hover:bg-indigo-950/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                      : "auth-choiceCard"
                  }
                >
                  <span
                    className={
                      embedded
                        ? "block text-base font-bold text-slate-900 dark:text-slate-100"
                        : "auth-choiceTitle"
                    }
                  >
                    {serviceLabel(service.key)}
                  </span>
                  <span
                    className={
                      embedded
                        ? "mt-1 block text-xs leading-5 text-slate-500 dark:text-slate-400"
                        : "auth-choiceDesc"
                    }
                  >
                    {serviceHint(service.key)}
                  </span>
                  {selectedServiceKey === service.key ? (
                    <span
                      className={
                        embedded
                          ? "mt-2 inline-flex items-center gap-1 text-xs font-bold text-indigo-600 dark:text-indigo-300"
                          : "auth-choiceDesc"
                      }
                    >
                      <Check className="inline h-3.5 w-3.5" aria-hidden="true" />{" "}
                      {isAr ? "تم الاختيار" : "Selected"}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
            {classesLoading ? (
              <p
                className={
                  embedded
                    ? "flex items-center gap-2 text-xs font-semibold text-[#3C475A]"
                    : "auth-loadingLine"
                }
              >
                <Loader2 aria-hidden="true" />
                {t("register.servicesLoading")}
              </p>
            ) : null}
            {error && !loading ? (
              <p
                className={embedded ? "text-xs font-bold text-[#93000A]" : "auth-fieldError"}
                role="alert"
              >
                {error}
              </p>
            ) : null}
            <button
              type="button"
              onClick={confirmService}
              disabled={!selectedServiceKey || classesLoading}
              data-service-continue
              className={
                embedded
                  ? "btn big w-full flex items-center justify-center gap-2"
                  : "auth-submit"
              }
            >
              <span>{isAr ? "متابعة" : "Continue"}</span>
            </button>
            {/* Same account, new service: the person signs in first. Nothing here
                looks an account up, so no registered email or phone is revealed;
                the sign-in itself decides whether an account exists. */}
            <div
              className={
                embedded
                  ? "rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3 text-center"
                  : "auth-fieldHint"
              }
              data-has-account-hint
            >
              <span>
                {isAr
                  ? "لديك حساب بالفعل في خدمة أخرى؟"
                  : "Already have an account in another service?"}{" "}
              </span>
              <AuthSwitchLink
                to="login"
                href={withChurchParam(
                  `/login?next=${encodeURIComponent(
                    selectedServiceKey
                      ? `/join-service?service=${selectedServiceKey}`
                      : "/join-service",
                  )}`,
                  activeChurchSlug,
                )}
                data-has-account-link
                className={
                  embedded
                    ? "font-bold text-indigo-600 underline dark:text-indigo-300"
                    : "auth-backLink"
                }
              >
                {isAr ? "سجّل الدخول وانضم من هنا" : "Sign in and join from here"}
              </AuthSwitchLink>
            </div>
          </section>
        )}

        {showRoleSelection && (
          <section
            className={embedded ? "space-y-3" : "auth-stepSection"}
            aria-labelledby="registration-role-title"
            data-christmas-field
          >
            <h2 id="registration-role-title" className="sr-only">
              {t("register.chooseRoleTitle")}
            </h2>
            {serviceStepRequired && selectedService ? (
              <p
                className={
                  embedded
                    ? "text-xs font-semibold text-indigo-600 dark:text-indigo-300"
                    : "auth-roleService"
                }
              >
                {t("register.selectedService")}: {serviceLabel(selectedService.key)}
              </p>
            ) : null}
            <div className={embedded ? "grid grid-cols-1 sm:grid-cols-2 gap-3" : "auth-choiceGrid"}>
              {ROLE_OPTIONS.map(({ role, title, description, Icon }) => (
                <button
                  key={role}
                  type="button"
                  data-role={role}
                  onClick={() => selectRole(role)}
                  className={
                    embedded
                      ? "min-h-32 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-800/50 p-4 text-start transition hover:border-indigo-400 hover:bg-indigo-50/70 dark:hover:bg-indigo-950/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                      : "auth-choiceCard auth-choiceCard--role"
                  }
                >
                  <Icon
                    className={
                      embedded
                        ? "mb-2 h-6 w-6 text-indigo-600 dark:text-indigo-400"
                        : "auth-choiceIcon"
                    }
                    aria-hidden="true"
                  />
                  <span
                    className={
                      embedded
                        ? "block text-base font-bold text-slate-900 dark:text-slate-100"
                        : "auth-choiceTitle"
                    }
                  >
                    {t(title)}
                  </span>
                  <span
                    className={
                      embedded
                        ? "mt-1 block text-xs leading-5 text-slate-500 dark:text-slate-400"
                        : "auth-choiceDesc"
                    }
                  >
                    {t(description)}
                  </span>
                </button>
              ))}
            </div>
            {churchCodeError && (
              <p
                className={embedded ? "text-xs font-bold text-[#93000A]" : "auth-fieldError"}
                role="alert"
              >
                {churchCodeError}
              </p>
            )}
            {serviceStepRequired ? (
              <button
                type="button"
                onClick={changeService}
                data-change-service
                className={
                  embedded
                    ? "text-sm font-semibold text-indigo-600 underline dark:text-indigo-300"
                    : "auth-backLink"
                }
              >
                <BackIcon
                  className={embedded ? "me-1 inline h-4 w-4" : undefined}
                  aria-hidden="true"
                />
                {t("register.changeService")}
              </button>
            ) : null}
          </section>
        )}

        {showCodeEntry && !requestMode && (
          <section
            className={
              embedded
                ? "rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 space-y-3"
                : "auth-codeBox"
            }
            data-christmas-field
          >
            <button
              type="button"
              onClick={returnToRoleSelection}
              className={
                embedded
                  ? "text-sm font-semibold text-indigo-600 underline dark:text-indigo-300"
                  : "auth-backLink"
              }
            >
              <BackIcon
                className={embedded ? "me-1 inline h-4 w-4" : undefined}
                aria-hidden="true"
              />
              {t("register.changeRole")}
            </button>
            <p className={embedded ? "text-sm font-bold text-slate-900 dark:text-slate-100" : "auth-roleSummaryValue"}>
              {selectedRole === "admin" ? t("register.roleAdmin") : t("register.rolePriest")}
            </p>
            <label
              htmlFor="churchCode"
              className={embedded ? "text-xs font-semibold text-slate-600 dark:text-slate-300" : "auth-label"}
            >
              {t("register.churchCode")}
            </label>
            <div className={embedded ? "flex gap-2" : "auth-codeRow"}>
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
                    : "auth-codeInput"
                }
              />
              <button
                type="button"
                onClick={validateChurchCode}
                disabled={churchCodeLoading || loading || !hasTypedCode}
                className={embedded ? "btn ghost sm shrink-0" : "auth-secondaryBtn"}
              >
                {churchCodeLoading
                  ? t("register.churchCodeChecking")
                  : t("register.churchCodeValidate")}
              </button>
            </div>
            <p className={embedded ? "text-xs text-slate-500 dark:text-slate-400" : "auth-fieldHint"}>
              {selectedRole === "admin"
                ? t("register.adminCodeHint")
                : t("register.priestCodeHint")}
            </p>
            <button
              type="button"
              data-request-role
              onClick={() => {
                setRequestMode(true);
                setChurchCodeError(null);
                setError(null);
              }}
              disabled={loading || churchCodeLoading}
              className={embedded ? "btn ghost sm w-full" : "auth-secondaryBtn"}
            >
              {isAr
                ? "معنديش كود — ابعت طلب للموافقة"
                : "No code — send an approval request"}
            </button>
            <p className={embedded ? "text-xs text-slate-500 dark:text-slate-400" : "auth-fieldHint"}>
              {isAr
                ? "هتدخل كخادم عادي أولًا، وطلبك هيوصل لإدارة المنصة، ولما توافق عليه هتتغير صلاحياتك ويوصلك إشعار."
                : "You start as a regular servant. Your request goes to the platform team and you get a notification once it is decided."}
            </p>
            {churchName && (
              <p
                className={embedded ? "text-xs font-bold text-[#15803D]" : "auth-fieldSuccess"}
                role="status"
              >
                {t("register.churchCodeSuccess", { name: churchName })}
                {roleLabel ? ` · ${roleLabel}` : ""}
              </p>
            )}
            {churchCodeError && (
              <p
                className={embedded ? "text-xs font-bold text-[#93000A]" : "auth-fieldError"}
                role="alert"
              >
                {churchCodeError}
              </p>
            )}
          </section>
        )}

        {showRegistrationForm ? (
          <div className={embedded ? "space-y-4" : "auth-fieldsStack"}>
            <button
              type="button"
              onClick={returnFromRegistration}
              className={
                embedded
                  ? "text-sm font-semibold text-indigo-600 underline dark:text-indigo-300"
                  : "auth-backLink"
              }
            >
              <BackIcon
                className={embedded ? "me-1 inline h-4 w-4" : undefined}
                aria-hidden="true"
              />
              {registration ? t("register.backToCode") : t("register.changeRole")}
            </button>
            {!embedded ? roleSummary : null}
            <div className={embedded ? "space-y-4" : "auth-fieldGrid"}>
            <div
              data-christmas-field
              className={!embedded && !needsClass ? "auth-fieldGridFull" : undefined}
            >
              <FloatingLabelInput
                id="name"
                label={t("register.name")}
                type="text"
                required
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={loading}
                placeholder={embedded ? undefined : copy.namePlaceholder}
                startIcon={<User className="h-4 w-4" />}
                variant={embedded ? undefined : "stacked"}
                containerClassName={embedded ? "christmas-registration-field" : undefined}
              />
            </div>

            {embedded ? roleSummary : null}

            {needsClass && (
              <div className={embedded ? "fld" : "auth-field"} data-christmas-field>
                <label
                  htmlFor="classId"
                  className={embedded ? "text-xs font-semibold text-slate-600 dark:text-slate-300" : "auth-label"}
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
                      : "auth-select"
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
                <p className={embedded ? "mt-1 text-[11px] text-slate-500 dark:text-slate-400" : "auth-fieldHint"}>
                  {t("register.classRequestHint")}
                </p>
              </div>
            )}

            {classesLoading && needsClass && classes.length > 0 ? (
              <p
                className={
                  embedded
                    ? "flex items-center gap-2 text-xs font-semibold text-[#3C475A]"
                    : "auth-loadingLine auth-fieldGridFull"
                }
              >
                <Loader2
                  className={
                    embedded ? "h-3.5 w-3.5 animate-spin" : undefined
                  }
                  aria-hidden="true"
                />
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
                placeholder={embedded ? undefined : copy.emailPlaceholder}
                startIcon={<Mail className="h-4 w-4" />}
                variant={embedded ? undefined : "stacked"}
                containerClassName={embedded ? "christmas-registration-field" : undefined}
              />
            </div>

            <div data-christmas-field>
              <PhoneField
                id="phone"
                country={phoneCountry}
                onCountryChange={setPhoneCountry}
                value={phone}
                onValueChange={setPhone}
                label={t("register.phone")}
                countryLabel={locale === "en" ? "Country code" : "كود الدولة"}
                locale={locale}
                disabled={loading}
              />
            </div>

            <div data-christmas-field>
              <FloatingLabelInput
                id="password"
                label={embedded ? t("register.password") : t("login.password")}
                type="password"
                required
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={loading}
                placeholder={embedded ? undefined : copy.passwordInputPlaceholder}
                helperText={embedded ? undefined : copy.passwordPlaceholder}
                showPasswordToggle={true}
                startIcon={<Lock className="h-4 w-4" />}
                variant={embedded ? undefined : "stacked"}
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
                placeholder={embedded ? undefined : copy.confirmPasswordPlaceholder}
                showPasswordToggle={true}
                error={
                  confirmPassword && password !== confirmPassword
                    ? copy.passwordMismatch
                    : null
                }
                startIcon={<Lock className="h-4 w-4" />}
                variant={embedded ? undefined : "stacked"}
                containerClassName={embedded ? "christmas-registration-field" : undefined}
              />
            </div>
            </div>

            {error && (
              <div
                className={
                  embedded
                    ? "p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 text-xs sm:text-sm font-medium text-center"
                    : "auth-alert"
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
                  : "auth-submit"
              }
              disabled={loading || (needsClass && (classesLoading || !classId))}
            >
              {loading ? (
                <>
                  <svg
                    className={embedded ? "animate-spin h-5 w-5 text-white" : "auth-spinner"}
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
                  {embedded ? null : <UserPlus aria-hidden="true" />}
                  <span>{t("register.submit")}</span>
                </>
              )}
            </button>

            {embedded ? (
              <p className="hint text-center mt-6 text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                {t("register.haveAccount")}{" "}
                <button
                  type="button"
                  onClick={onReturnToLogin}
                  className="auth-accent-link font-bold hover:underline"
                >
                  {t("register.loginNow")}
                </button>
              </p>
            ) : null}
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

  // Standalone /register page: the same Sunday School split layout as the
  // login/signup experience, while every multi-step control below keeps the
  // existing `.auth-*` markup restyled inside the new pane.
  return (
    <main className={`ssa-root${arrivedBySwitch ? " ssa-flipped" : ""}`}>
      <div className="ssa-card ssa-signup">
        <AuthHero
          variant="signup"
          isAr={isAr}
          churchName={parishDisplayName}
          title={copy.heroTitle}
          body={copy.heroBody}
        />

        <section className="ssa-pane">
          <div className="ssa-form ssa-on ssa-registerPane">
            <AuthTopRow
              isAr={isAr}
              onToggleLocale={() => setLocale(isAr ? "en" : "ar")}
              directoryLabel={copy.parishDirectory}
            />

            {registrationHeaderAndForm}

            <footer className="ssa-foot">
              <span>{t("register.haveAccount")}</span>
              <AuthSwitchLink
                to="login"
                href={withChurchParam("/login", activeChurchSlug)}
                className="ssa-link"
              >
                {t("register.loginNow")}
              </AuthSwitchLink>
            </footer>
          </div>
        </section>
      </div>
    </main>
  );
}
