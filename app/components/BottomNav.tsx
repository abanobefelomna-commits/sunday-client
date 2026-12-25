"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion, useReducedMotion } from "framer-motion";
import { MOTION } from "./motion";
import { useI18n } from "../lib/app-i18n";
import { getStoredUser, type AuthUser } from "../lib/api";
import { NAV_ICONS } from "./nav-icons";
import {
  visiblePrimaryNav,
  visibleSecondaryNav,
  type NavItem,
} from "../lib/navigation";
import { readCurrentServiceKey } from "../lib/service-context";
import { LayoutGrid, Snowflake, X } from "lucide-react";
import { ChristmasArt, useChristmasArtAvailable } from "./ChristmasArt";
import { useChristmasModeOptional } from "./ChristmasModeProvider";

export default function BottomNav() {
  const pathname = usePathname();
  const [openedAtPath, setOpenedAtPath] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [serviceKey, setServiceKey] = useState<string | null>(null);
  const moreOpen = openedAtPath === pathname;
  const reduceMotion = useReducedMotion();
  const { t } = useI18n();
  const christmasMode = useChristmasModeOptional();
  const christmasEnabled = christmasMode?.enabled === true;
  const hasGoldenCross = useChristmasArtAvailable("golden-cross");

  useEffect(() => {
    const sync = () => {
      const stored = getStoredUser();
      setUser(stored);
      setServiceKey(readCurrentServiceKey(stored));
    };
    sync();
    window.addEventListener("ss:identity-change", sync);
    return () => window.removeEventListener("ss:identity-change", sync);
  }, []);

  const closeXmasNav = () => {
    document.documentElement.classList.remove("xmas-nav-open");
    window.dispatchEvent(new CustomEvent("ss:xmas-nav", { detail: false }));
  };

  // Permission-aware, and deliberately without a notifications entry: the
  // unread bell in the top bar is the single place notifications live.
  const primary = visiblePrimaryNav(user, serviceKey);
  const secondary = visibleSecondaryNav(user, serviceKey);

  const isActive = (href: string) =>
    pathname === href ||
    (href !== "/dashboard" && (pathname === href || pathname.startsWith(`${href}/`)));

  const renderItem = (item: NavItem, secondaryStyle = false) => {
    const Icon = NAV_ICONS[item.icon];
    const active = isActive(item.href);
    return (
      <Link
        key={item.href}
        href={item.href}
        className={`${secondaryStyle ? "secondary" : ""} ${active ? "on" : ""}`.trim()}
        aria-current={active ? "page" : undefined}
        onClick={christmasEnabled ? closeXmasNav : undefined}
      >
        {active && (
          <motion.span
            className="nav-active-indicator"
            layoutId="active-nav-item"
            transition={{ duration: reduceMotion ? 0 : MOTION.duration.micro, ease: MOTION.ease }}
            aria-hidden="true"
          />
        )}
        <span aria-hidden="true" className="nav-item-icon">
          <Icon className={secondaryStyle ? "h-[18px] w-[18px]" : "h-5 w-5"} />
        </span>
        <span className="nav-item-label">{t(item.key)}</span>
        {active && christmasEnabled ? (
          <Snowflake className="nav-active-snowflake" aria-hidden="true" />
        ) : null}
      </Link>
    );
  };

  return (
    <>
      <div
        className="xmas-nav-backdrop"
        role="presentation"
        aria-hidden="true"
        onClick={closeXmasNav}
      />
      <nav className="tb2" id="app-sidebar-nav" aria-label={t("nav.primaryAria")}>
        {christmasEnabled ? (
          <>
            <ChristmasArt name="pine-garland" className="xm-sidebar-garland" />
            <ChristmasArt name="golden-cross" className="xm-sidebar-cross" />
            <ChristmasArt name="card-snow-edge" className="xm-sidebar-snow-edge" />
            <ChristmasArt name="snowy-trees" className="xm-sidebar-trees" />
            <ChristmasArt name="snowman-gifts" className="xm-sidebar-snowman" />
          </>
        ) : null}
        <div className={`sidebar-brand ${christmasEnabled && hasGoldenCross ? "has-cross-art" : ""}`.trim()} aria-hidden="true">
          <span className="sidebar-brand-mark">✝</span>
          <span>{t("common.appName")}</span>
        </div>

        {primary.map((item) => renderItem(item))}

        {secondary.length > 0 ? (
          <div className="nav-secondary" aria-label={t("nav.secondaryAria")}>
            {secondary.map((item) => renderItem(item, true))}
          </div>
        ) : null}

        <button
          type="button"
          className="nav-more"
          onClick={() => setOpenedAtPath(pathname)}
          aria-label={t("nav.moreAria")}
          aria-expanded={moreOpen}
        >
          <span aria-hidden="true">
            <LayoutGrid className="h-5 w-5" />
          </span>
          <span>{t("nav.more")}</span>
        </button>
      </nav>

      {moreOpen ? (
        <div
          className="sheet-backdrop"
          style={{ zIndex: 45 }}
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setOpenedAtPath(null);
          }}
        >
          <div className="sheet" role="dialog" aria-modal="true" aria-label={t("nav.moreAria")}>
            <div className="sheet-head">
              <div>
                <h2>{t("nav.sheetTitle")}</h2>
                <p>{t("nav.sheetHint")}</p>
              </div>
              <button type="button" className="ib" onClick={() => setOpenedAtPath(null)} aria-label={t("common.close")}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="list-stack">
              {secondary.map((item) => {
                const Icon = NAV_ICONS[item.icon];
                const active = isActive(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`listrow ${active ? "border-indigo-300 bg-indigo-50/70 dark:border-indigo-700/60 dark:bg-indigo-950/30" : ""}`}
                    aria-current={active ? "page" : undefined}
                    onClick={() => setOpenedAtPath(null)}
                  >
                    <span className="avatar-md" aria-hidden="true">
                      <Icon className="h-5 w-5" />
                    </span>
                    <span className="grow">
                      <b>{t(item.key)}</b>
                      <small>{t("nav.openPage")}</small>
                    </span>
                  </Link>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
