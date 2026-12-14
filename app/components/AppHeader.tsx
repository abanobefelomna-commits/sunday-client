"use client";

import { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bell,
  Languages,
  LogOut,
  Moon,
  Search,
  Sun,
  User,
} from "lucide-react";
import CommandPalette from "./CommandPalette";
import PushPermissionBanner from "./PushPermissionBanner";
import { NAV_ICONS } from "./nav-icons";
import {
  clearStoredAuthAsync,
  getCurrentUser,
  getImageUrl,
  getNotifications,
  getStoredUser,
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

export default function AppHeader() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [theme, setTheme] = useState<"light" | "dark">("light");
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

  const loadUnread = useCallback(() => {
    getNotifications({ limit: 1 })
      .then((res) => setUnread(res.meta.unread))
      .catch(() => setUnread(0));
  }, []);

  useEffect(() => {
    loadUnread();
    const interval = window.setInterval(loadUnread, 60_000);
    return () => window.clearInterval(interval);
  }, [loadUnread, pathname]);

  useEffect(() => {
    Promise.resolve().then(() => setMenuOpen(false));
  }, [pathname]);

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    localStorage.setItem("ss_theme", next);
    document.documentElement.setAttribute("data-theme", next);
  };

  const handleLogout = async () => {
    // Stop this device from receiving further pushes before the session is
    // cleared. Generic payloads are still a signal on a shared phone, so the
    // registration is removed rather than left behind for the next account.
    try {
      const { disablePushNotifications } = await import("@/src/lib/firebase/messaging");
      await disablePushNotifications();
    } catch {
      // Push is optional; logout must succeed even when it is unavailable.
    }
    try {
      const { getChristmasAudio } = await import("../lib/christmas-audio");
      getChristmasAudio().stop();
    } catch {
      // ignore if audio was never loaded
    }
    await clearStoredAuthAsync();
    // Server route clears the httpOnly session + refresh cookies, then redirects
    // to the public landing page. This avoids a stale proxy session loop.
    window.location.assign("/logout");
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
      <header className="ab">
        <Link href="/dashboard" className="abb" aria-label={t("common.appName")}>
          <span className="lg2">✝</span>
          <span className="flex min-w-0 flex-col leading-tight">
            <span className="truncate">{t("common.appName")}</span>
            {locale === "en" ? null : (
              <small className="truncate max-w-[210px] text-[9px] font-medium opacity-60" dir="ltr">
                {brandFor(locale).englishName}
              </small>
            )}
            {user?.church?.name ? (
              <small className="truncate max-w-[180px] text-[10px] font-semibold opacity-70" dir="auto">
                {user.church.name}
              </small>
            ) : null}
          </span>
        </Link>
        <div className="tu">
          {switcherServices.length > 1 ? (
            <select
              value={activeServiceKey}
              onChange={(event) => switchService(event.target.value)}
              aria-label={locale === "ar" ? "الخدمة الحالية" : "Current service"}
              title={locale === "ar" ? "تبديل الخدمة" : "Switch service"}
              className="header-service-switcher h-9 max-w-[132px] rounded-lg border border-slate-200 bg-white/80 px-2 text-xs font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-900/80 dark:text-slate-200"
            >
              <option value="">{locale === "ar" ? "كل الخدمات" : "All services"}</option>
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
                        <option value="">{locale === "ar" ? "كل الخدمات" : "All services"}</option>
                        {switcherServices.map((service) => (
                          <option key={service.id} value={service.key}>
                            {serviceLabel(service)}
                          </option>
                        ))}
                      </select>
                    </label>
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
