export function currentRefundStatus(state: unknown): string {
  switch (state) {
    case "succeeded": return "Confirmed by Stripe";
    case "pending": return "Processing or awaiting approval";
    case "failed": return "Failed; requires review";
    case "unobserved": return "No matching receipt was found; requires review";
    case "not_due": return "No refund due";
    default: return "Could not confirm; requires review";
  }
}

export function refundObservationTime(value: unknown): string {
  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isFinite(new Date(value).getTime())) return "Check time unavailable.";
  return `Checked ${new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" }).format(new Date(value))} London time.`;
}
