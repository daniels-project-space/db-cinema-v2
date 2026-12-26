/** DCW-42: 48-hour direct mediation window for rental damage cases (pure helpers). */

export const MEDIATION_WINDOW_MS = 48 * 60 * 60 * 1000;
export const MEDIATION_MAX_DOWNTIME_DAYS = 14;
export const MEDIATION_FEE_RATE = 0.15;

export type MediationOutcome = "resolved" | "unresolved";

export function mediationDeadline(openedAt: number): number {
  return openedAt + MEDIATION_WINDOW_MS;
}

/** 15% of the claim, capped at the evidenced extra handling costs. Unknown costs => 0. */
export function postMediationFeePence(claimPence: number, evidencedExtraCostsPence?: number | null): number {
  if (evidencedExtraCostsPence === undefined || evidencedExtraCostsPence === null) return 0;
  const claim = Math.max(0, Math.round(Number.isFinite(claimPence) ? claimPence : 0));
  const cap = Math.max(0, Math.round(Number.isFinite(evidencedExtraCostsPence) ? evidencedExtraCostsPence : 0));
  return Math.min(Math.round(claim * MEDIATION_FEE_RATE), cap);
}

/** Daily rate x downtime days, capped at 14 days. Unknown rate => 0. */
export function downtimeChargePence(dailyRatePence: number | null | undefined, downtimeDays: number): number {
  if (dailyRatePence === null || dailyRatePence === undefined || !Number.isFinite(dailyRatePence) || dailyRatePence <= 0) return 0;
  const days = Math.min(Math.max(Number.isFinite(downtimeDays) ? downtimeDays : 0, 0), MEDIATION_MAX_DOWNTIME_DAYS);
  return Math.round(dailyRatePence * days);
}

export type MediationSettlementInput = {
  claimPence: number;
  evidencedExtraCostsPence?: number | null;
  dailyRatePence?: number | null;
  downtimeDays?: number | null;
};

export type MediationSettlement = { feePence: number; downtimePence: number; totalPence: number };

/** Resolved within 48 hours waives both the 15% fee and downtime. Unresolved adds both. */
export function settlementForOutcome(outcome: MediationOutcome, data: MediationSettlementInput): MediationSettlement {
  const claim = Math.max(0, Math.round(Number.isFinite(data.claimPence) ? data.claimPence : 0));
  if (outcome === "resolved") return { feePence: 0, downtimePence: 0, totalPence: claim };
  const feePence = postMediationFeePence(claim, data.evidencedExtraCostsPence);
  const downtimePence = downtimeChargePence(data.dailyRatePence, data.downtimeDays ?? 0);
  return { feePence, downtimePence, totalPence: claim + feePence + downtimePence };
}

export function mediationStatusLabel(outcome?: MediationOutcome | null): string {
  if (outcome === "resolved") return "Resolved within 48 hours";
  if (outcome === "unresolved") return "Closed unresolved";
  return "Mediation open";
}

export function bookingReference(booking: any): string {
  return booking?.reference ?? booking?.bookingReference ?? String(booking?._id ?? "");
}

const ITEM_SUFFIX = /\s*·\s*item\s+\d+\s+of\s+\d+\s*$/i;

export function caseTitleWithoutItemSuffix(title: string): string {
  return String(title ?? "").replace(ITEM_SUFFIX, "").trim();
}

/** Per-unit booked daily rate in pence for the damaged item, or null when unknown. */
export function mediationDailyRatePence(booking: any, caseRecord: { itemKey?: string; title?: string }): number | null {
  const lines: any[] = Array.isArray(booking?.lineItems) ? booking.lineItems : [];
  if (!lines.length) return null;
  const itemKey = String(caseRecord?.itemKey ?? "");
  let line: any = null;
  const legacy = /^legacy:(\d+):(\d+)$/.exec(itemKey);
  if (legacy) {
    const index = Number(legacy[1]);
    if (Number.isInteger(index) && index >= 0 && index < lines.length) line = lines[index];
  }
  if (!line) {
    const wanted = caseTitleWithoutItemSuffix(String(caseRecord?.title ?? ""));
    if (wanted) {
      line = lines.find(candidate => caseTitleWithoutItemSuffix(String(candidate?.title ?? "")) === wanted) ?? null;
      if (!line) {
        line = lines.find(candidate => {
          const title = caseTitleWithoutItemSuffix(String(candidate?.title ?? ""));
          return !!title && (title.startsWith(wanted) || wanted.startsWith(title));
        }) ?? null;
      }
    }
  }
  if (!line) return null;
  const dailyRate = Number(line.dailyRate);
  if (!Number.isFinite(dailyRate) || dailyRate <= 0) return null;
  const qty = Number.isFinite(Number(line.qty)) && Number(line.qty) > 0 ? Number(line.qty) : 1;
  const pence = Math.round(dailyRate * 100);
  if (line.lateRateBasis === "line-v1" && qty > 1) return Math.round(pence / qty);
  return pence;
}

export function mediationPayPath(payToken?: string | null): string | null {
  return payToken ? `/pay/mediation/${payToken}` : null;
}

export const ALTERNATIVE_PAYMENT_NOTICE =
  "Paying for loss, theft or damage with the saved payment card is optional and is not the sole payment method. You may settle instead through the Stripe payment link or by UK bank transfer within the mediation window, before any saved-card charge is attempted.";

export const MEDIATION_WINDOW_NOTICE =
  "You have a 48-hour direct mediation window from the moment this case was opened. If the claim is resolved within that 48-hour window, BOTH the 15% post-mediation coordination fee AND downtime / loss-of-hire charges are waived. If mediation is closed unresolved, including where DB closes mediation early because mediation has failed, or the 48-hour window ends without resolution, the 15% handling fee (capped at the lower of 15% of the net reasonable repair or replacement amount after recoveries and the actual evidenced extra handling costs) and downtime / loss-of-hire charges at the booked daily rate of the damaged item (capped at 14 days per item) apply.";

export type CaseOpenedEmailInput = {
  bookingRef: string;
  items: string[];
  issueSummary: string;
  claimAmountPence?: number | null;
  link: string;
  deadlineAt: number;
  payLink?: string | null;
};

const escapeHtml = (value: string) =>
  String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const gbp = (pence: number) => `£${(Math.round(pence) / 100).toFixed(2)}`;

const londonTime = (at: number) =>
  new Date(at).toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Case-opened info email: summary, 48-hour mediation notice, alternative payment method and Accept & Pay Now link. */
export function buildCaseOpenedEmail(input: CaseOpenedEmailInput): { subject: string; text: string; html: string } {
  const items = (input.items ?? []).filter(Boolean);
  const claim = typeof input.claimAmountPence === "number" && Number.isFinite(input.claimAmountPence) ? Math.round(input.claimAmountPence) : null;
  const deadline = londonTime(input.deadlineAt);
  const subject = `48-hour mediation opened for rental ${input.bookingRef}`;
  const payLine = input.payLink
    ? `Accept & Pay Now (waives the 15% fee and downtime): ${input.payLink}`
    : "The Accept & Pay Now link appears in the mediation chat once the claim amount is set.";
  const lines = [
    `Rental: ${input.bookingRef}`,
    `Item(s): ${items.length ? items.join(", ") : "Equipment"}`,
    `Issue summary: ${input.issueSummary}`,
    claim === null ? "Claim amount: not yet set. The team will add it to the mediation chat." : `Claim amount: ${gbp(claim)}`,
    "",
    MEDIATION_WINDOW_NOTICE,
    "",
    `Mediation deadline: ${deadline} (London time).`,
    "",
    ALTERNATIVE_PAYMENT_NOTICE,
    "",
    payLine,
    "",
    `Open the mediation chat and live case status: ${input.link}`,
    "",
    "No payment has been taken. You can reply in the rental chat with your own evidence at any time.",
  ];
  const text = lines.join("\n");
  const html = [
    `<p>Rental: <strong>${escapeHtml(input.bookingRef)}</strong></p>`,
    `<p>Item(s): ${escapeHtml(items.length ? items.join(", ") : "Equipment")}</p>`,
    `<p>Issue summary: ${escapeHtml(input.issueSummary)}</p>`,
    `<p>Claim amount: ${claim === null ? "not yet set. The team will add it to the mediation chat." : `<strong>${escapeHtml(gbp(claim))}</strong>`}</p>`,
    `<p>${escapeHtml(MEDIATION_WINDOW_NOTICE)}</p>`,
    `<p>Mediation deadline: ${escapeHtml(deadline)} (London time).</p>`,
    `<p>${escapeHtml(ALTERNATIVE_PAYMENT_NOTICE)}</p>`,
    input.payLink
      ? `<p><a href="${escapeHtml(input.payLink)}">Accept &amp; Pay Now (waives the 15% fee and downtime)</a></p>`
      : `<p>The Accept &amp; Pay Now link appears in the mediation chat once the claim amount is set.</p>`,
    `<p><a href="${escapeHtml(input.link)}">Open the mediation chat and live case status</a></p>`,
    `<p>No payment has been taken. You can reply in the rental chat with your own evidence at any time.</p>`,
  ].join("\n");
  return { subject, text, html };
}
