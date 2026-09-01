import { NextResponse } from "next/server";
import { generateDraftsForNewItems } from "@/lib/drafter";

export const runtime = "nodejs";
export const maxDuration = 60;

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
