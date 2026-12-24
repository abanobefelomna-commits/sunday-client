"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, Languages, Menu, Moon, Sparkles, Sun, Trash2, X } from "lucide-react";
import { useI18n } from "../../lib/app-i18n";
import { getStoredUser, type AuthUser } from "../../lib/api";
import { visibleNavItems } from "../../lib/navigation";
import { NAV_ICONS } from "../nav-icons";

interface AssistantMobileNavProps {
  /** True when there is a conversation that can be cleared. */
  canClear: boolean;
  onClear: () => void;
  /** Disables destructive actions while a reply is being generated. */
  busy: boolean;
}

/**
 * Phone/tablet chrome for the assistant page: a simple header with a Menu
 * button and a side drawer that reuses the app's own navigation items.
 *
 * It replaces the bottom navigation on this page only (the page hides that
 * bar with CSS below 1024px). The drawer opens from the inline-start edge, so
 * it slides in from the right in Arabic and from the left in English.
 */
export default function AssistantMobileNav({ canClear, onClear, busy }: AssistantMobileNavProps) {
  const pathname = usePathname();
  const { t, locale, setLocale } = useI18n();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  // Remember the path the drawer was opened on: navigating anywhere closes it
  // without needing an effect.
  const [openedAtPath, setOpenedAtPath] = useState<string | null>(null);
  const open = openedAtPath === pathname;
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const sync = () => setUser(getStoredUser());
    window.addEventListener("ss:identity-change", sync);
    Promise.resolve().then(() => {
      sync();
      setTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light");
    });
    return () => window.removeEventListener("ss:identity-change", sync);
  }, []);

  const closeDrawer = () => {
    setOpenedAtPath(null);
    menuButtonRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => closeButtonRef.current?.focus());
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        // Keep keyboard focus inside the open drawer (it is aria-modal).
        const nodes = drawerRef.current?.querySelectorAll<HTMLElement>(
          "a[href], button:not([disabled])",
        );
        if (!nodes || nodes.length === 0) return;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        const active = document.activeElement;
        if (event.shiftKey && active === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && active === last) {
          event.preventDefault();
          first.focus();
        }
        return;
      }
      if (event.key === "Escape") {
        setOpenedAtPath(null);
        menuButtonRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    try {
      localStorage.setItem("ss_theme", next);
    } catch {
      // Storage may be blocked; the in-page theme still changes.
    }
    document.documentElement.setAttribute("data-theme", next);
  };

  const isActive = (href: string) =>
    pathname === href || (href !== "/dashboard" && pathname.startsWith(`${href}/`));

  const items = visibleNavItems(user);
  const ProfileIcon = NAV_ICONS.profile;

  return (
    <div className="asst-mobile-only" style={{ flex: "none" }}>
      <header className="asst-mhead">
        <button
          ref={menuButtonRef}
          type="button"
          className="asst-icon-btn"
          onClick={() => setOpenedAtPath(pathname)}
          aria-label={t("nav.menuOpen")}
          aria-expanded={open}
          aria-controls="asst-drawer"
          data-testid="asst-menu-button"
        >
          <Menu size={22} aria-hidden="true" />
        </button>

        <div className="asst-mhead-title">
          <span className="asst-logo" aria-hidden="true">
            <Sparkles size={16} />
          </span>
          <span>{t("ai.title")}</span>
        </div>

        <button
          type="button"
          className="asst-icon-btn"
          onClick={onClear}
          disabled={!canClear || busy}
          aria-label={t("ai.clearChat")}
          title={t("ai.clearChat")}
          data-testid="asst-clear-button"
        >
          <Trash2 size={19} aria-hidden="true" />
        </button>
      </header>

      <div
        className="asst-drawer-backdrop"
        data-open={open}
        aria-hidden="true"
        onClick={closeDrawer}
        data-testid="asst-drawer-backdrop"
      />

      <aside
        id="asst-drawer"
        ref={drawerRef}
        className="asst-drawer"
        data-open={open}
        role="dialog"
        aria-modal="true"
        aria-label={t("nav.primaryAria")}
        data-testid="asst-drawer"
      >
        <div className="asst-drawer-head">
          <div className="asst-drawer-brand">
            <span className="asst-drawer-mark" aria-hidden="true">
              ✝
            </span>
            <b>{t("common.appName")}</b>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            className="asst-icon-btn"
            onClick={closeDrawer}
            aria-label={t("nav.menuClose")}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <nav className="asst-drawer-body" aria-label={t("nav.primaryAria")}>
          {items.map((item) => {
            const Icon = NAV_ICONS[item.icon];
            const active = isActive(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className="asst-nav-link"
                aria-current={active ? "page" : undefined}
                onClick={() => setOpenedAtPath(null)}
              >
                <Icon size={20} aria-hidden="true" />
                <span>{t(item.key)}</span>
              </Link>
            );
          })}

          <div className="asst-drawer-sep" role="separator" />

          <Link
            href="/notifications"
            className="asst-nav-link"
            aria-current={isActive("/notifications") ? "page" : undefined}
            onClick={() => setOpenedAtPath(null)}
          >
            <Bell size={20} aria-hidden="true" />
            <span>{t("header.notifications")}</span>
          </Link>
          <Link
            href="/profile"
            className="asst-nav-link"
            aria-current={isActive("/profile") ? "page" : undefined}
            onClick={() => setOpenedAtPath(null)}
          >
            <ProfileIcon size={20} aria-hidden="true" />
            <span>{t("nav.profile")}</span>
          </Link>
          <button
            type="button"
            className="asst-nav-link"
            onClick={() => setLocale(locale === "ar" ? "en" : "ar")}
          >
            <Languages size={20} aria-hidden="true" />
            <span>{locale === "ar" ? "English" : "العربية"}</span>
          </button>
          <button type="button" className="asst-nav-link" onClick={toggleTheme}>
            {theme === "dark" ? (
              <Sun size={20} aria-hidden="true" />
            ) : (
              <Moon size={20} aria-hidden="true" />
            )}
            <span>{theme === "dark" ? t("header.themeLight") : t("header.themeDark")}</span>
          </button>
        </nav>
      </aside>
    </div>
  );
}
