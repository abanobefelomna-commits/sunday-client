import type { WinterSeasonPhase } from "./seasonal-calendar";

export const CHRISTMAS_TRIAL_DURATION_MS = 24 * 60 * 60 * 1000;

export interface ChristmasTrialState {
  enabled: boolean;
  configured: boolean;
  startAt: string | null;
  expiresAt: string | null;
  serverNow: string;
  lockedOut: boolean;
}

/** Parse the deployment's immutable UTC instant without accepting local times. */
export function parseChristmasTrialStart(value: string | undefined): number | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
    return null;
  }
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value
    ? timestamp
    : null;
}

export function resolveChristmasTrialState(input: {
  now: number;
  startAt: number | null;
  isProduction: boolean;
}): ChristmasTrialState {
  const configured = input.isProduction && input.startAt !== null;
  const expiresAt = configured
    ? input.startAt! + CHRISTMAS_TRIAL_DURATION_MS
    : null;
  const enabled = configured && input.now >= input.startAt! && input.now < expiresAt!;
  return {
    enabled,
    configured,
    startAt: configured ? new Date(input.startAt!).toISOString() : null,
    expiresAt: configured ? new Date(expiresAt!).toISOString() : null,
    serverNow: new Date(input.now).toISOString(),
    lockedOut: configured && input.now >= expiresAt!,
  };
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

/** Every application route gets schedule state from the server, never storage. */
export function isChristmasModeExcludedPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const normalized = pathname.split("?")[0].split("#")[0] || "/";
  const excluded = [
    "/",
    "/churches",
    "/demo",
    "/preview",
    "/privacy",
    "/terms",
    "/login",
    "/register",
    "/forgot-password",
    "/reset-password",
    "/verify" + "-email",
    "/verify-otp",
    "/join",
    "/offline",
  ];
  return excluded.some((prefix) =>
    normalized === prefix || normalized.startsWith(`${prefix}/`),
  );
}
