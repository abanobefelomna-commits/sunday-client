import { NextResponse } from "next/server";

// Public deployment identity only. Never expose credentials or tenant data here.
const builtAt = new Date().toISOString();

export async function GET() {
  return NextResponse.json(
    {
      sha: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7),
      builtAt,
    },
    {
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    },
  );
}
