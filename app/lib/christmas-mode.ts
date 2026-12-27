import {
  getChristmasSeasonalWindow,
  type WinterSeasonPhase,
} from "./seasonal-calendar";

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
  isPreview?: boolean;
}): ChristmasTrialState {
  const trialConfigured =
    (input.isProduction || input.isPreview === true) && input.startAt !== null;
  const trialExpiresAt = trialConfigured
    ? input.startAt! + CHRISTMAS_TRIAL_DURATION_MS
    : null;
  const trialActive =
    trialConfigured &&
    input.now >= input.startAt! &&
    input.now < trialExpiresAt!;

  const seasonalWindow = input.isProduction
    ? getChristmasSeasonalWindow(input.now)
    : null;
  const seasonalActive = seasonalWindow?.active === true;

  const configured = trialConfigured || seasonalActive;
  const enabled = trialActive || seasonalActive;

  if (!configured) {
    return {
      enabled: false,
      configured: false,
      startAt: null,
      expiresAt: null,
      serverNow: new Date(input.now).toISOString(),
      lockedOut: false,
    };
  }

  const startAt = trialConfigured ? input.startAt! : seasonalWindow!.startAt;
  let expiresAt: number;
  if (enabled) {
    expiresAt = Math.max(
      trialActive ? trialExpiresAt! : -Infinity,
      seasonalActive ? seasonalWindow!.expiresAt : -Infinity,
    );
  } else {
    expiresAt = trialExpiresAt!;
  }

  return {
    enabled,
    configured,
    startAt: new Date(startAt).toISOString(),
    expiresAt: new Date(expiresAt).toISOString(),
    serverNow: new Date(input.now).toISOString(),
    lockedOut: configured && !enabled && input.now >= expiresAt,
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
    "/demo",
    "/preview",
    "/privacy",
    "/terms",
    "/documentation",
  ];
  return excluded.some((prefix) =>
    normalized === prefix || normalized.startsWith(`${prefix}/`),
  );
}
