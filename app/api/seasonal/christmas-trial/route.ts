import { NextResponse } from "next/server";
import {
  parseChristmasTrialStart,
  resolveChristmasTrialState,
} from "@/app/lib/christmas-mode";

export function GET() {
  const now = Date.now();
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
  const state = resolveChristmasTrialState({
    now,
    startAt,
    isProduction,
    isPreview: isLocalPreview && startAt !== null,
  });
  return NextResponse.json(state, {
    headers: { "Cache-Control": "no-store, max-age=0" },
  });
}
