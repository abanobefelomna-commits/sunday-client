import { NextResponse } from "next/server";
import {
  parseChristmasTrialStart,
  resolveChristmasTrialState,
} from "@/app/lib/christmas-mode";

export function GET() {
  const now = Date.now();
  const isProduction =
    process.env.NODE_ENV === "production" && process.env.VERCEL_ENV === "production";
  const startAt = parseChristmasTrialStart(process.env.CHRISTMAS_TRIAL_START_AT);
  const state = resolveChristmasTrialState({ now, startAt, isProduction });
  return NextResponse.json(state, {
    headers: { "Cache-Control": "no-store, max-age=0" },
  });
}
