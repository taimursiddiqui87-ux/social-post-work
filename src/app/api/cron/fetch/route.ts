import { NextResponse } from "next/server";
import { fetchAllSources } from "@/lib/fetch-news";

export const runtime = "nodejs";
export const maxDuration = 60;

// Triggered by Vercel Cron daily (see vercel.json). Fetch only — drafting runs
// separately via /api/cron/draft because fetch (~25s) + 12 Groq calls (~45s)
// together blow the 60s serverless limit (FUNCTION_INVOCATION_TIMEOUT).
// Authenticate: caller must send `Authorization: Bearer ${CRON_SECRET}`.
export async function GET(req: Request) {
  const auth = req.headers.get("authorization");
  if (auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const fetched = await fetchAllSources();
  return NextResponse.json({ fetched });
}
