import { QueueView } from "@/components/QueueView";

export const dynamic = "force-dynamic";
// "Generate drafts" runs from this route as a Server Action; give it headroom
// for the (rate-limited, retried) Groq calls instead of the short default.
// 12 calls + free-tier TPM backoffs ≈ 2-3 min, so 60s times out mid-run.
export const maxDuration = 300;

export default async function QueuePage() {
  return (
    <QueueView
      title="Queue"
      subtitle="Review AI-generated drafts. Copy and post when ready."
    />
  );
}
