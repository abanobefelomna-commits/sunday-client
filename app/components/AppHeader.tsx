"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bell,
  Languages,
  LogOut,
  Menu,
  Moon,
  Search,
  Sun,
  User,
  UserPlus,
  X,
} from "lucide-react";
import CommandPalette from "./CommandPalette";
import PushPermissionBanner from "./PushPermissionBanner";
import { NAV_ICONS } from "./nav-icons";
import {
  abortAllPendingRequests,
  beginPushLogoutCleanup,
  clearStoredAuthAsync,
  getCurrentUser,
  getImageUrl,
  getNotifications,
  getStoredUser,
  schedulePostLogoutCleanup,
  type AuthUser,
} from "../lib/api";
import { useI18n } from "../lib/app-i18n";
import { visibleNavItems } from "../lib/navigation";
import { brandFor } from "../lib/branding";
import { useChristmasMode } from "./ChristmasModeProvider";
import { useChristmasFonts } from "../lib/christmas-fonts";

const ChristmasAppChrome = dynamic(
  () => import("./ChristmasAppChrome").then((m) => m.ChristmasAppChrome),
  { ssr: false },
);

const ChristmasSoundButton = dynamic(
  () => import("./ChristmasSoundButton").then((m) => m.ChristmasSoundButton),
  { ssr: false },
);

const UNREAD_CACHE_TTL_MS = 60_000;
const UNREAD_POLL_MS = 120_000;
let sharedUnreadCache: { userId: string | null; count: number; fetchedAt: number } | null = null;
let sharedUnreadInflight: Promise<number> | null = null;

export default function AppHeader() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [navOpen, setNavOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const logoutStarted = useRef(false);
  const pathname = usePathname();
  const { t, locale, setLocale } = useI18n();
  const { enabled: christmasEnabled } = useChristmasMode();
  useChristmasFonts(christmasEnabled);

  useEffect(() => {
    const syncUser = () => {
      const stored = getStoredUser();
      setUser(stored);
      if (!stored) {
        void getCurrentUser()
          .then((fresh) => {
            setUser(fresh);
            if (fresh.locale === "ar" || fresh.locale === "en") setLocale(fresh.locale, false);
          })
          .catch(() => undefined);
      }
    };
    Promise.resolve().then(syncUser);
    window.addEventListener("ss:identity-change", syncUser);
    const storedTheme = localStorage.getItem("ss_theme");
    const initial =
      storedTheme === "dark" || storedTheme === "light"
        ? storedTheme
        : window.matchMedia?.("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light";
    Promise.resolve().then(() => setTheme(initial));
    document.documentElement.setAttribute("data-theme", initial);
    return () => window.removeEventListener("ss:identity-change", syncUser);
  }, [setLocale]);

  const pollingIntervalRef = useRef<number | null>(null);

  const loadUnread = useCallback((force = false) => {
    if (logoutStarted.current) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    if (typeof navigator !== "undefined" && !navigator.onLine) return;

    const uid = getStoredUser()?.id ?? null;
    const now = Date.now();
    if (
      !force &&
      sharedUnreadCache &&
      sharedUnreadCache.userId === uid &&
      now - sharedUnreadCache.fetchedAt < UNREAD_CACHE_TTL_MS
    ) {
      setUnread(sharedUnreadCache.count);
      return;
    }

    if (!sharedUnreadInflight) {
      sharedUnreadInflight = getNotifications({ limit: 1 })
        .then((res) => {
          const count = res.meta.unread;
          sharedUnreadCache = { userId: uid, count, fetchedAt: Date.now() };
          return count;
        })
        .catch(() => sharedUnreadCache?.count ?? 0)
        .finally(() => {
          sharedUnreadInflight = null;
        });
    }

    void sharedUnreadInflight.then((count) => {
      if (!logoutStarted.current) setUnread(count);
    });
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadUnread();
    const interval = window.setInterval(() => loadUnread(false), UNREAD_POLL_MS);
    pollingIntervalRef.current = interval;
    const onVisible = () => {
      if (document.visibilityState === "visible") loadUnread(false);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(interval);
      if (pollingIntervalRef.current === interval) pollingIntervalRef.current = null;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [loadUnread]);

  useEffect(() => {
    Promise.resolve().then(() => setMenuOpen(false));
  }, [pathname]);

  // Christmas mode uses an off-canvas snowy sidebar on phones/tablets. The
  // open state lives on <html> so the nav itself can react and close cleanly.
  useEffect(() => {
    const onNavState = (event: Event) => {
      setNavOpen(Boolean((event as CustomEvent<boolean>).detail));
    };
    window.addEventListener("ss:xmas-nav", onNavState);
    return () => window.removeEventListener("ss:xmas-nav", onNavState);
  }, []);

  useEffect(() => {
    if (!christmasEnabled) {
      Promise.resolve().then(() => {
        document.documentElement.classList.remove("xmas-nav-open");
        setNavOpen(false);
      });
    }
  }, [christmasEnabled]);

  useEffect(() => {
    const close = () => {
      document.documentElement.classList.remove("xmas-nav-open");
      window.dispatchEvent(new CustomEvent("ss:xmas-nav", { detail: false }));
    };
    Promise.resolve().then(close);
  }, [pathname]);

  useEffect(() => {
    if (!navOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      document.documentElement.classList.remove("xmas-nav-open");
      window.dispatchEvent(new CustomEvent("ss:xmas-nav", { detail: false }));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navOpen]);

  const toggleXmasNav = () => {
    const next = !navOpen;
    document.documentElement.classList.toggle("xmas-nav-open", next);
    window.dispatchEvent(new CustomEvent("ss:xmas-nav", { detail: next }));
  };

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    localStorage.setItem("ss_theme", next);
    document.documentElement.setAttribute("data-theme", next);
  };

  const handleLogout = () => {
    if (logoutStarted.current) return;
    logoutStarted.current = true;
    setLoggingOut(true);
    setMenuOpen(false);
    const signingOutUserId = getStoredUser()?.id ?? user?.id ?? null;

    // 1. Immediately abort every pending API request and stop header polling so
    //    no stale request blocks the browser connection pool during logout.
    if (pollingIntervalRef.current !== null) {
      window.clearInterval(pollingIntervalRef.current);
      pollingIntervalRef.current = null;
    }
    sharedUnreadCache = null;
    abortAllPendingRequests();

    // 2. Fire keepalive push token unregister before clearing browser identity.
    beginPushLogoutCleanup(signingOutUserId);

    // 3. Synchronously remove local identity & mark deferred cleanup so the
    //    landing/login page guarantees full IDB/SW/push isolation even if
    //    navigation finishes before async teardown completes.
    schedulePostLogoutCleanup(signingOutUserId);
    try {
      localStorage.removeItem("ss_token");
      localStorage.removeItem("ss_user");
      localStorage.removeItem("ss_cache_tenant");
    } catch {
      // Storage may be blocked.
    }

    // 4. Schedule async cleanup only on pagehide (never competing with the
    //    critical navigation path to /logout).
    window.addEventListener(
      "pagehide",
      () => {
        void import("@/src/lib/firebase/messaging")
          .then(({ disablePushNotifications }) => disablePushNotifications(signingOutUserId))
          .catch(() => undefined);
        void clearStoredAuthAsync().catch(() => undefined);
      },
      { once: true },
    );

    // 5. Navigate immediately to the server logout route to clear httpOnly cookies.
    window.location.replace("/logout");
  };

  const initial = user?.name ? user.name.replace(/^أ\.\s*/, "").trim().charAt(0) : "؟";
  const roleLabel =
    user?.role === "admin" || user?.servantRole === "مسؤول"
      ? t("header.roleAdmin")
      : user?.role === "priest" || user?.servantRole === "أب كاهن"
        ? t("header.rolePriest")
        : t("header.roleServant");
  const switcherServices = user?.services ?? [];
  const activeServiceKey = user?.selectedServiceKey ?? "";
  // Only priests keep a church-wide view. Everyone else always works inside
  // exactly one of the services they belong to, so "all services" is not offered.
  const canViewAllServices = user?.canViewAllServices === true;
  // A servant, class leader or administrator may ask to join another service with
  // the same account. Priests already reach every service.
  const canJoinAnotherService = !canViewAllServices && switcherServices.length > 0;

  // The seeded service names are English, so the header uses the same Arabic
  // labels as the registration screen and falls back to the stored name for
  // any future service.
  const serviceLabel = (service: { key: string; name: string }) => {
    if (service.key === "preparatory") return t("register.servicePreparatory");
    if (service.key === "secondary") return t("register.serviceSecondary");
    if (service.key === "sunday_school") return t("register.serviceSundaySchool");
    return service.name;
  };

  const switchService = (serviceKey: string) => {
    // Persisted server-side through the tenant request context; reload so
    // every page re-reads the narrowed service scope. An empty value clears
    // the choice and returns to every service the account belongs to.
    document.cookie = serviceKey
      ? `ss_service=${serviceKey}; path=/; max-age=31536000; samesite=lax`
      : "ss_service=; path=/; max-age=0; samesite=lax";
    window.location.reload();
  };

  return (
    <>
      {loggingOut ? (
        <div className="fixed inset-0 z-[100] grid place-items-center bg-white/90 text-sm font-semibold text-slate-700 dark:bg-slate-950/90 dark:text-slate-200" role="status" aria-live="polite">
          {t("nav.logout")}…
        </div>
      ) : null}
      <header className="ab" aria-busy={loggingOut}>
        <Link href="/dashboard" className="abb" aria-label={t("common.appName")}>
          <span className="lg2">✝</span>
          <span className="flex min-w-0 flex-col leading-tight">
            <span className="truncate">{t("common.appName")}</span>
            {locale === "en" ? null : (
              <small className="abb-sub truncate max-w-[210px] text-[9px] font-medium opacity-60" dir="ltr">
                {brandFor(locale).englishName}
              </small>
            )}
            {user?.church?.name ? (
              <small className="abb-church truncate max-w-[180px] text-[10px] font-semibold opacity-70" dir="auto">
                {user.church.name}
              </small>
            ) : null}
          </span>
        </Link>
        <div className="tu">
          {christmasEnabled ? (
            <button
              type="button"
              className="ib xmas-menu-btn"
              onClick={toggleXmasNav}
              aria-label={navOpen ? t("nav.menuClose") : t("nav.menuOpen")}
              aria-expanded={navOpen}
              aria-controls="app-sidebar-nav"
            >
              {navOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          ) : null}
          {switcherServices.length > 1 ? (
            <select
              value={activeServiceKey}
              onChange={(event) => switchService(event.target.value)}
              aria-label={locale === "ar" ? "الخدمة الحالية" : "Current service"}
              title={locale === "ar" ? "تبديل الخدمة" : "Switch service"}
              className="header-service-switcher h-9 max-w-[132px] rounded-lg border border-slate-200 bg-white/80 px-2 text-xs font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-900/80 dark:text-slate-200"
            >
              {canViewAllServices ? (
                <option value="">{locale === "ar" ? "كل الخدمات" : "All services"}</option>
              ) : null}
              {switcherServices.map((service) => (
                <option key={service.id} value={service.key}>
                  {serviceLabel(service)}
                </option>
              ))}
            </select>
          ) : null}

          <button
            type="button"
            className="ib header-locale-toggle"
            onClick={() => setLocale(locale === "ar" ? "en" : "ar")}
            aria-label={locale === "ar" ? "English" : "العربية"}
            title={locale === "ar" ? "English" : "العربية"}
          >
            <Languages className="h-4 w-4" />
          </button>

          <button
            type="button"
            className="ib header-theme-toggle"
            onClick={toggleTheme}
            aria-label={theme === "dark" ? t("header.themeLight") : t("header.themeDark")}
            title={theme === "dark" ? t("header.themeLight") : t("header.themeDark")}
          >
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          {christmasEnabled ? <ChristmasSoundButton placement="header" /> : null}

          <button
            type="button"
            className="ib"
            onClick={() => setPaletteOpen(true)}
            aria-label={t("header.search")}
            title={t("header.searchTitle")}
          >
            <Search className="h-4 w-4" />
          </button>

          <Link
            href="/notifications"
            className="ib relative"
            aria-label={
              unread > 0
                ? t("header.notificationsUnread", { count: unread })
                : t("header.notifications")
            }
            title={t("header.notifications")}
          >
            <Bell className="h-4 w-4" />
            {unread > 0 ? (
              <span
                aria-hidden="true"
                style={{
                  position: "absolute",
                  insetBlockStart: -3,
                  insetInlineEnd: -3,
                  minWidth: 17,
                  height: 17,
                  padding: "0 4px",
                  borderRadius: 999,
                  background: "var(--danger)",
                  color: "#fff",
                  fontSize: 10,
                  fontWeight: 800,
                  display: "grid",
                  placeItems: "center",
                  lineHeight: 1,
                }}
              >
                {unread > 9 ? "9+" : unread}
              </span>
            ) : null}
          </Link>

          <div className="relative">
            <button
              type="button"
              className="av overflow-hidden flex items-center justify-center p-0"
              onClick={() => setMenuOpen(!menuOpen)}
              aria-label={t("header.account")}
              aria-expanded={menuOpen}
            >
              {user?.avatar ? (
                <img
                  src={getImageUrl(user.avatar)}
                  alt={user.name}
                  decoding="async"
                  className="w-full h-full object-cover rounded-full"
                />
              ) : (
                <span>{initial}</span>
              )}
            </button>

            {menuOpen && (
              <div
                className="absolute end-0 top-12 z-50 w-[min(16rem,calc(100vw-24px))] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-2 shadow-xl flex flex-col gap-1"
                role="menu"
              >
                <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800 mb-1">
                  <b className="block text-sm font-bold text-slate-800 dark:text-slate-100 truncate">
                    {user?.name || t("header.userFallback")}
                  </b>
                  <small className="text-xs text-slate-500">{roleLabel}</small>
                  {user?.church?.name ? (
                    <small className="mt-1 flex items-center gap-1 text-[11px] font-semibold text-indigo-600 dark:text-indigo-300">
                      <span aria-hidden="true">✝</span>
                      <span className="truncate" dir="auto">{user.church.name}</span>
                    </small>
                  ) : null}
                </div>

                <div className="grid grid-cols-1 gap-0.5 max-h-[52vh] overflow-y-auto">
                  {visibleNavItems(user).map((item) => {
                    const Icon = NAV_ICONS[item.icon];
                    const active =
                      pathname === item.href ||
                      (item.href !== "/dashboard" && pathname.startsWith(`${item.href}/`));
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        role="menuitem"
                        aria-current={active ? "page" : undefined}
                        className={`px-2.5 py-2 text-sm font-medium rounded-lg transition flex items-center gap-2.5 ${
                          active
                            ? "bg-indigo-50 text-indigo-700 font-semibold dark:bg-indigo-950/50 dark:text-indigo-200"
                            : "hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                        }`}
                      >
                        <Icon className={`h-4 w-4 shrink-0 ${active ? "opacity-100" : "opacity-70"}`} aria-hidden="true" />
                        <span className="truncate">{t(item.key)}</span>
                      </Link>
                    );
                  })}
                </div>

                <div className="pt-1 mt-1 border-t border-slate-100 dark:border-slate-800 grid gap-0.5">
                  <Link
                    href="/profile"
                    role="menuitem"
                    className="px-2.5 py-2 text-sm font-medium rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition flex items-center gap-2.5 text-slate-700 dark:text-slate-200"
                  >
                    <User className="h-4 w-4 opacity-70" aria-hidden="true" />
                    <span>{t("nav.profile")}</span>
                  </Link>
                  {switcherServices.length > 1 ? (
                    <label className="px-2.5 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 flex items-center gap-2.5">
                      <span className="opacity-70" aria-hidden="true">✝</span>
                      <span className="shrink-0">
                        {locale === "ar" ? "الخدمة" : "Service"}
                      </span>
                      <select
                        value={activeServiceKey}
                        onChange={(event) => {
                          switchService(event.target.value);
                          setMenuOpen(false);
                        }}
                        className="ms-auto min-w-0 max-w-[9rem] rounded-lg border border-slate-200 bg-white/80 px-2 py-1 text-xs font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-900/80 dark:text-slate-200"
                      >
                        {canViewAllServices ? (
                          <option value="">{locale === "ar" ? "كل الخدمات" : "All services"}</option>
                        ) : null}
                        {switcherServices.map((service) => (
                          <option key={service.id} value={service.key}>
                            {serviceLabel(service)}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                  {canJoinAnotherService ? (
                    <Link
                      href="/join-service"
                      role="menuitem"
                      className="px-2.5 py-2 text-sm font-medium rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition flex items-center gap-2.5 text-slate-700 dark:text-slate-200"
                    >
                      <UserPlus className="h-4 w-4 opacity-70" aria-hidden="true" />
                      <span>{locale === "ar" ? "الانضمام إلى خدمة أخرى" : "Join another service"}</span>
                    </Link>
                  ) : null}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setLocale(locale === "ar" ? "en" : "ar");
                      setMenuOpen(false);
                    }}
                    className="px-2.5 py-2 text-sm font-medium rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition flex items-center gap-2.5 text-slate-700 dark:text-slate-200"
                  >
                    <Languages className="h-4 w-4 opacity-70" aria-hidden="true" />
                    <span>{locale === "ar" ? "English" : "العربية"}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      toggleTheme();
                      setMenuOpen(false);
                    }}
                    className="px-2.5 py-2 text-sm font-medium rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition flex items-center gap-2.5 text-slate-700 dark:text-slate-200"
                  >
                    {theme === "dark" ? (
                      <Sun className="h-4 w-4 opacity-70" aria-hidden="true" />
                    ) : (
                      <Moon className="h-4 w-4 opacity-70" aria-hidden="true" />
                    )}
                    <span>{theme === "dark" ? t("header.themeLight") : t("header.themeDark")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleLogout}
                    disabled={loggingOut}
                    className="px-2.5 py-2 text-sm font-medium rounded-lg hover:bg-red-50 dark:hover:bg-red-950/40 transition flex items-center gap-2.5 text-red-600 dark:text-red-400 text-start"
                  >
                    <LogOut className="h-4 w-4" aria-hidden="true" />
                    <span>{t("nav.logout")}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      <PushPermissionBanner />

      <CommandPalette isOpen={paletteOpen} onClose={() => setPaletteOpen(false)} />
      {christmasEnabled ? <ChristmasAppChrome /> : null}
    </>
  );
}
