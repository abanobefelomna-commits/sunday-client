import {
  parseChristmasTrialStart,
  resolveChristmasTrialState,
  type ChristmasTrialState,
} from "./christmas-mode";

/**
 * Resolve the deployment-wide Christmas schedule from the current server
 * environment. Shared by the public schedule endpoint and the server layout so
 * SSR never has to call its own HTTP route handler.
 */
export function readChristmasTrialState(now: number = Date.now()): ChristmasTrialState {
  const isProduction =
    process.env.NODE_ENV === "production" && process.env.VERCEL_ENV === "production";
  const isLocalPreview =
    process.env.NODE_ENV === "development" && process.env.VERCEL_ENV !== "production";
  const startAt = parseChristmasTrialStart(
    isProduction
      ? process.env.CHRISTMAS_TRIAL_START_AT
      : isLocalPreview
        ? process.env.CHRISTMAS_PREVIEW_START_AT
        : undefined,
  );
  return resolveChristmasTrialState({
    now,
    startAt,
    isProduction,
    isPreview: isLocalPreview && startAt !== null,
  });
}
