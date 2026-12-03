import type { AdvisoryReview } from "@/lib/poc-approval-review";

export default function PocAdvisoryReviews({ reviews, gateLabeled = false }: { reviews: AdvisoryReview[]; gateLabeled?: boolean }) {
  return (
    <div className="space-y-2 text-[13px]">
      <p className="text-ink-3">
        {gateLabeled ? "Advisory — not approval. " : ""}
        Simulated CTO and COO reviews use POC rules, not model calls. They do not approve or execute anything.
      </p>
      <ul className="space-y-1">
        {reviews.map(({ role, recommendation, reason }) => (
          <li key={role}><strong>{role} · {recommendation}:</strong> {reason}</li>
        ))}
      </ul>
    </div>
  );
}
