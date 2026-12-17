import type { WinterSeasonPhase } from "./seasonal-calendar";

export const CHRISTMAS_MODE_STORAGE_KEY = "ss_christmas_mode";
export const CHRISTMAS_MODE_ENABLED_VALUE = "enabled";
export const CHRISTMAS_MODE_DISABLED_VALUE = "disabled";

/**
 * Church-wide Christmas mode policy, controlled by the Super Admin through
 * `church_settings.seasonal.theme.christmasMode`:
 * - "off":      Christmas mode is disabled for the whole church.
 * - "optional": each user chooses locally (default is off).
 * - "on":       Christmas mode is forced on for the whole church.
 */
export type ChristmasModeChurchPolicy = "off" | "optional" | "on";

export const DEFAULT_CHRISTMAS_MODE_POLICY: ChristmasModeChurchPolicy = "optional";

export function isChristmasModeChurchPolicy(
  value: unknown,
): value is ChristmasModeChurchPolicy {
  return value === "off" || value === "optional" || value === "on";
}

export type ChristmasModePreference = "enabled" | "disabled" | null;

export function parseChristmasModePreference(value: unknown): ChristmasModePreference {
  if (value === CHRISTMAS_MODE_ENABLED_VALUE) return "enabled";
  if (value === CHRISTMAS_MODE_DISABLED_VALUE) return "disabled";
  return null;
}

export function isChristmasModeEnabled(value: unknown): boolean {
  return value === CHRISTMAS_MODE_ENABLED_VALUE;
}

/**
 * Single resolver for the effective mode: church policy wins ("off"/"on"),
 * otherwise the user's stored preference decides (default off).
 */
export function resolveChristmasModeEnabled(input: {
  preference: ChristmasModePreference;
  policy?: ChristmasModeChurchPolicy;
}): boolean {
  const policy = input.policy ?? DEFAULT_CHRISTMAS_MODE_POLICY;
  if (policy === "off") return false;
  if (policy === "on") return true;
  return input.preference === "enabled";
}

export function isChristmasModeToggleAvailable(
  policy: ChristmasModeChurchPolicy = DEFAULT_CHRISTMAS_MODE_POLICY,
): boolean {
  return policy === "optional";
}

/**
 * Public landing/demo routes never receive the Christmas theme attributes,
 * even when the user has enabled Christmas mode for the app shell.
 */
const CHRISTMAS_MODE_EXCLUDED_PREFIXES = [
  "/churches",
  "/demo",
  "/preview",
  "/privacy",
  "/terms",
];

export function isChristmasModeExcludedPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const normalized = pathname.split("?")[0].split("#")[0] || "/";
  if (normalized === "/") return true;
  return CHRISTMAS_MODE_EXCLUDED_PREFIXES.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`),
  );
}

export function applyChristmasMode(
  enabled: boolean,
  root: Pick<HTMLElement, "setAttribute" | "removeAttribute">,
  phase: WinterSeasonPhase = "christmas_wonderland",
): void {
  if (enabled && phase !== "default") {
    root.setAttribute("data-christmas", "true");
    root.setAttribute("data-season", phase);
    root.setAttribute("data-winter-phase", phase);
  } else {
    root.removeAttribute("data-christmas");
    root.removeAttribute("data-season");
    root.removeAttribute("data-winter-phase");
  }
}

/**
 * Apply the stored visual preference before the browser paints the page, but
 * never on public landing/demo routes. The value is local to this browser and
 * never touches church data.
 */
export function christmasModeBootstrapScript(): string {
  return (
    "(function(){try{var p=window.location.pathname||'/';" +
    "if(p==='/'||p.indexOf('/churches')===0||p.indexOf('/demo')===0||p.indexOf('/preview')===0||p.indexOf('/privacy')===0||p.indexOf('/terms')===0)return;" +
    "if(window.localStorage.getItem(\"" +
    CHRISTMAS_MODE_STORAGE_KEY +
    "\")===\"" +
    CHRISTMAS_MODE_ENABLED_VALUE +
    "\"){document.documentElement.setAttribute(\"data-christmas\",\"true\")}}catch(e){}})();"
  );
}
