import { QueueView } from "@/components/QueueView";

export const dynamic = "force-dynamic";
// "Generate drafts" runs from this route as a Server Action; give it headroom
// for the (rate-limited, retried) Groq calls instead of the short default.
export const maxDuration = 60;

export default async function QueuePage() {
  return (
    <QueueView
      title="Queue"
      subtitle="Review AI-generated drafts. Copy and post when ready."
    />
  );
}
