import { connection, NextResponse } from "next/server";
import { readChristmasTrialState } from "@/app/lib/christmas-trial-server";

export async function GET() {
  await connection();
  const state = readChristmasTrialState();
  return NextResponse.json(state, {
    headers: { "Cache-Control": "no-store, max-age=0" },
  });
}
