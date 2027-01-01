"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import {
  chooseRole,
  clearStoredAuthAsync,
  getCurrentUser,
  getRoleOptions,
  type RoleOption,
  type SelectableRoleKey,
} from "../lib/api";
import { safeNextPath } from "../lib/safe-next";
import { useI18n } from "../lib/app-i18n";
import { AuthHero, AuthTopRow } from "../components/auth/SundaySchoolAuth";
import styles from "./select-role.module.css";

type Stage = "loading" | "roles" | "services" | "empty" | "error";

const ROLE_COPY: Record<
  SelectableRoleKey,
  { ar: [string, string]; en: [string, string] }
> = {
  priest: {
    ar: ["أب كاهن", "رؤية شاملة لكل خدمات الكنيسة"],
    en: ["Priest", "Church-wide view of every service"],
  },
  admin: {
    ar: ["مسؤول", "إدارة خدمة محددة"],
    en: ["Administrator", "Manage one service"],
  },
  class_leader: {
    ar: ["قائد فصل", "متابعة الفصل الذي تقوده"],
    en: ["Class leader", "Follow the class you lead"],
  },
  servant: {
    ar: ["خادم", "خدمة الفصول المعيّن بها"],
    en: ["Servant", "Serve the classes you are assigned to"],
  },
};

function destination(value: string | null): string {
  const safe = safeNextPath(value, null);
  if (
    !safe ||
    safe === "/login" ||
    safe.startsWith("/login?") ||
    safe === "/select-role" ||
    safe.startsWith("/select-role?") ||
    safe.startsWith("/register")
  ) {
    return "/dashboard";
  }
  return safe;
}

function SelectRoleExperience() {
  const searchParams = useSearchParams();
  const { locale, setLocale } = useI18n();
  const isAr = locale === "ar";

  const [stage, setStage] = useState<Stage>("loading");
  const [roles, setRoles] = useState<RoleOption[]>([]);
  const [pending, setPending] = useState<RoleOption | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const redirecting = useRef(false);

  useEffect(() => {
    let cancelled = false;
    getRoleOptions()
      .then((state) => {
        if (cancelled) return;
        setRoles(state.availableRoles);
        setStage(state.availableRoles.length > 0 ? "roles" : "empty");
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : null);
        setStage("error");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const submit = useCallback(
    async (role: SelectableRoleKey, serviceKey?: string) => {
      if (redirecting.current) return;
      setError(null);
      setBusyKey(serviceKey ?? role);
      try {
        const result = await chooseRole(role, serviceKey);
        redirecting.current = true;
        // Refresh the cached profile so the UI reflects the chosen role only.
        await getCurrentUser().catch(() => undefined);
        const next = searchParams.get("next");
        window.location.href = next ? destination(next) : result.redirectTo || "/dashboard";
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : null);
        setBusyKey(null);
      }
    },
    [searchParams],
  );

  const onPickRole = (entry: RoleOption) => {
    if (busyKey) return;
    // A priest never picks a service; a role with one service enters it
    // directly. Only a role with several services shows the service screen.
    if (entry.requiresServiceSelection) {
      setPending(entry);
      setStage("services");
      return;
    }
    void submit(entry.role);
  };

  const signOut = async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
    } catch {
      // The local cleanup below still ends this browser session view.
    }
    await clearStoredAuthAsync();
    window.location.href = "/login";
  };

  const copy = {
    title:
      stage === "services"
        ? isAr
          ? "اختر الخدمة"
          : "Choose a service"
        : isAr
          ? "اختر دورك"
          : "Choose your role",
    sub:
      stage === "services"
        ? isAr
          ? "هذه هي الخدمات المصرح لك بها بهذا الدور."
          : "These are the services you may use in this role."
        : isAr
          ? "اختر الدور الذي تريد الدخول به الآن. يمكنك تغييره لاحقًا."
          : "Pick the role you want to continue as. You can switch later.",
    back: isAr ? "رجوع" : "Back",
    signOut: isAr ? "تسجيل الدخول بحساب آخر" : "Sign in with another account",
    empty: isAr
      ? "لا توجد لديك صلاحيات نشطة حاليًا. إذا قدّمت طلب انضمام، فهو بانتظار موافقة الإدارة."
      : "You have no active role yet. If you requested to join, it is waiting for approval.",
    join: isAr ? "طلب الانضمام إلى خدمة" : "Request to join a service",
    failed: isAr ? "تعذر تحميل الأدوار. حاول مرة أخرى." : "Could not load your roles. Try again.",
    retry: isAr ? "إعادة المحاولة" : "Retry",
    church: isAr ? "كنيسة السيدة العذراء مريم" : "St. Mary Coptic Orthodox Church",
    heroTitle: isAr ? "ادخل بالدور الذي تخدم به" : "Enter with the role you serve in",
    heroBody: isAr
      ? "كل دور يفتح لك ما تحتاجه فقط، وتستطيع التبديل بين أدوارك بوعي."
      : "Each role opens only what you need, and you can switch between roles on purpose.",
  };

  return (
    <main className="ssa-root ssa-skip">
      <div className="ssa-card">
        <AuthHero
          variant="login"
          isAr={isAr}
          churchName={copy.church}
          title={copy.heroTitle}
          body={copy.heroBody}
        />
        <section className="ssa-pane">
          <div className="ssa-form ssa-on">
            <AuthTopRow isAr={isAr} onToggleLocale={() => setLocale(isAr ? "en" : "ar")} />

            <h1>{copy.title}</h1>
            <p className="ssa-sub">{copy.sub}</p>

            {stage === "loading" ? (
              <p className={styles.notice} aria-busy="true">
                <Loader2 className="ssa-spinner" aria-hidden="true" />
              </p>
            ) : null}

            {stage === "roles" ? (
              <div className={styles.list} data-testid="role-list">
                {roles.map((entry) => {
                  const [title, desc] = ROLE_COPY[entry.role][isAr ? "ar" : "en"];
                  return (
                    <button
                      key={entry.role}
                      type="button"
                      className={styles.card}
                      data-role={entry.role}
                      disabled={busyKey !== null}
                      onClick={() => onPickRole(entry)}
                    >
                      <span className={styles.cardTitle}>{title}</span>
                      <span className={styles.cardDesc}>{desc}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}

            {stage === "services" && pending ? (
              <>
                <div className={styles.list} data-testid="service-list">
                  {pending.services.map((service) => (
                    <button
                      key={service.id}
                      type="button"
                      className={styles.card}
                      data-service={service.key}
                      disabled={busyKey !== null}
                      onClick={() => void submit(pending.role, service.key)}
                    >
                      <span className={styles.cardTitle}>{service.name}</span>
                    </button>
                  ))}
                </div>
                <div className={styles.actions}>
                  <button
                    type="button"
                    className={styles.linkButton}
                    disabled={busyKey !== null}
                    onClick={() => {
                      setPending(null);
                      setStage("roles");
                      setError(null);
                    }}
                  >
                    {copy.back}
                  </button>
                </div>
              </>
            ) : null}

            {stage === "empty" ? (
              <>
                <p className={styles.notice} data-testid="no-roles">
                  {copy.empty}
                </p>
                <div className={styles.actions}>
                  <Link href="/join-service" className="ssa-link">
                    {copy.join}
                  </Link>
                </div>
              </>
            ) : null}

            {stage === "error" ? (
              <>
                <p className={styles.notice}>{error || copy.failed}</p>
                <div className={styles.actions}>
                  <button
                    type="button"
                    className={styles.linkButton}
                    onClick={() => window.location.reload()}
                  >
                    {copy.retry}
                  </button>
                </div>
              </>
            ) : null}

            {error && stage !== "error" ? (
              <div className="ssa-alert" role="alert">
                {error}
              </div>
            ) : null}

            <div className={styles.actions}>
              <button type="button" className={styles.linkButton} onClick={() => void signOut()}>
                {copy.signOut}
              </button>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}

export default function SelectRolePage() {
  return (
    <Suspense
      fallback={
        <main className="ssa-root" aria-busy="true">
          <div className="ssa-loadingCard" aria-hidden="true" />
        </main>
      }
    >
      <SelectRoleExperience />
    </Suspense>
  );
}
