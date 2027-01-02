import type { AuthUser } from "./api";
import type { AppMessageKey } from "./app-i18n";
import { isYouthServiceKey } from "./service-context";

export type NavIconName =
  | "dashboard"
  | "today"
  | "children"
  | "youth"
  | "attendance"
  | "followUps"
  | "analytics"
  | "classes"
  | "servants"
  | "classProblems"
  | "fridayPrep"
  | "assistant"
  | "activities"
  | "news"
  | "promotion"
  | "profile";

export interface NavItem {
  href: string;
  key: AppMessageKey;
  icon: NavIconName;
  /** Permission required by the page; omitted means available to every member. */
  permission?: string;
  /** Extra capability used by pages that are not a plain permission. */
  requiresClassWrite?: boolean;
  /** Permission based routes fail closed for legacy accounts without RBAC data. */
  strictPermission?: boolean;
}

const PRIVILEGED_ROLES = new Set(["admin", "priest"]);
const PRIVILEGED_SERVANT_ROLES = new Set(["مسؤول", "أب كاهن"]);

function isPrivileged(user: AuthUser): boolean {
  return (
    PRIVILEGED_ROLES.has(user.role) ||
    (!!user.servantRole && PRIVILEGED_SERVANT_ROLES.has(user.servantRole))
  );
}

/**
 * True when the client can show a route for this account.
 *
 * The server remains the authority; this only prevents dead links in the
 * navigation. Churches migrated before RBAC have no permission array, so they
 * keep the previous (broad-visibility) behaviour until roles are assigned.
 */
export function canSeeNavItem(user: AuthUser | null | undefined, item: NavItem): boolean {
  if (!user) return false;
  if (!item.permission && !item.requiresClassWrite) return true;
  if (isPrivileged(user)) return true;

  const permissions = user.permissions;
  // An empty permission array means RBAC is active and the account has no
  // grants. Only legacy payloads with no permission array keep broad visibility.
  const hasRbac = Array.isArray(permissions);
  if (item.requiresClassWrite) {
    if (!hasRbac) return item.strictPermission ? isPrivileged(user) : true;
    return permissions.includes("classes.write");
  }
  if (!item.permission) return true;
  if (!hasRbac) return item.strictPermission ? isPrivileged(user) : true;
  return permissions.includes(item.permission);
}

/** All authenticated-app routes, in navigation order. Notifications is absent
 * on purpose: the unread bell in the top bar is the single notification entry.
 * Class problems live inside each class page rather than in main navigation,
 * and News sits at the very bottom of the main navigation. */
export const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", key: "nav.dashboard", icon: "dashboard" },
  { href: "/today", key: "nav.today", icon: "today", permission: "children.read" },
  { href: "/children", key: "nav.children", icon: "children", permission: "children.read" },
  { href: "/attendance", key: "nav.attendance", icon: "attendance", permission: "attendance.read" },
  { href: "/follow-ups", key: "nav.followUps", icon: "followUps", permission: "followups.read" },
  { href: "/analytics", key: "nav.analytics", icon: "analytics", permission: "reports.read" },
  { href: "/classes", key: "nav.classes", icon: "classes", permission: "classes.read" },
  { href: "/servants", key: "nav.servants", icon: "servants", permission: "servants.read" },
  { href: "/friday-prep", key: "nav.fridayPrep", icon: "fridayPrep", permission: "friday_prep.read" },
  { href: "/promotion", key: "nav.promotion", icon: "promotion", requiresClassWrite: true },
  { href: "/assistant", key: "nav.assistant", icon: "assistant" },
  { href: "/activities", key: "nav.activities", icon: "activities" },
  { href: "/news", key: "nav.news", icon: "news" },
];

/**
 * Mobile bottom bar: the four primary destinations (plus the "More" button, so
 * five slots fit a 360px phone), still permission-aware. Everything else,
 * including analytics, is reached from "More" on phones and from the sidebar
 * on larger screens.
 */
export const PRIMARY_NAV_HREFS = [
  "/dashboard",
  "/children",
  "/attendance",
  "/follow-ups",
] as const;

export function visibleNavItems(user: AuthUser | null | undefined): NavItem[] {
  return user ? NAV_ITEMS : [];
}

/**
 * In the preparatory and secondary services the people page is about youth,
 * so it gets the "Youth" label and a people icon. Same route and permission.
 */
export function navItemForService(item: NavItem, serviceKey?: string | null): NavItem {
  if (item.href === "/children" && isYouthServiceKey(serviceKey)) {
    return { ...item, key: "nav.youth", icon: "youth" };
  }
  return item;
}

export function visiblePrimaryNav(
  user: AuthUser | null | undefined,
  serviceKey?: string | null,
): NavItem[] {
  return visibleNavItems(user)
    .filter((item) => (PRIMARY_NAV_HREFS as readonly string[]).includes(item.href))
    .map((item) => navItemForService(item, serviceKey));
}

export function visibleSecondaryNav(
  user: AuthUser | null | undefined,
  serviceKey?: string | null,
): NavItem[] {
  return visibleNavItems(user)
    .filter((item) => !(PRIMARY_NAV_HREFS as readonly string[]).includes(item.href))
    .map((item) => navItemForService(item, serviceKey));
}
