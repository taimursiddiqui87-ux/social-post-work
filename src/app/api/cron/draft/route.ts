import { NextResponse } from "next/server";
import { generateDraftsForNewItems } from "@/lib/drafter";

export const runtime = "nodejs";
// 3 articles × 4 platforms = 12 Groq calls, and the free tier's per-minute
// token cap forces backoffs mid-run, so a full run needs ~2-3 min. 300s is
// the Hobby-plan ceiling with Fluid compute.
export const maxDuration = 300;

// Triggered by Vercel Cron daily, a few minutes after /api/cron/fetch
// (see vercel.json). Drafts the top articles fetch just brought in.
// Authenticate: caller must send `Authorization: Bearer ${CRON_SECRET}`.
export async function GET(req: Request) {
  const auth = req.headers.get("authorization");
  if (auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const drafted = await generateDraftsForNewItems({ limit: 3 });
  return NextResponse.json({ drafted });
}
