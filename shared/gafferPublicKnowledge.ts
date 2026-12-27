import { OPENING_HOURS_RANGE } from "./londonTime";

export type CurrentFaq = { q: string; a: string };

export const FAQS: CurrentFaq[] = [
  { q: "How does renting work?", a: "Browse the catalogue, choose your rental dates and add gear to your basket. Choose exact pickup and return times at checkout. We confirm the rental by email only after payment succeeds and required verification is approved. Until then, your account shows the status and next steps." },
  { q: "Do you deliver across London?", a: "Delivery is available to eligible London addresses. Choose one-way delivery with return in Trafalgar Square, or delivery and collection. Checkout quotes each option using your address, dates and equipment." },
  { q: "Do you set up equipment on delivery?", a: "No. We do not set up equipment at your location. Delivery and any collection cover transport only." },
  { q: "What about deposits and insurance?", a: "Your quote and signed agreement show the security terms for that rental. Any saved-card permission is limited to the reasons and amount recorded in those terms; it is not a bank hold, liability cap or insurance purchase. Own insurance is optional for currently declared company-owned or declared leased kit; DB’s contingent cover does not waive renter responsibility. Identity and address checks are required before handover. Existing bookings keep their accepted terms." },
  { q: "How are the rates structured?", a: "Daily, 3-day and weekly rates — the longer you rent, the lower the per-day price, applied automatically. Your quote and checkout show the total and any account benefits eligible for that rental." },
  { q: "How can I use account credit?", a: "When your quote offers it, available unexpired earned or refund credit can pay the eligible rental balance, approved additions or extensions, or separately quoted delivery after the applicable price benefit. Credit cannot pay membership fees or separately payable rental security, and cannot be withdrawn as cash. First-month membership credit applies only to the remaining original rental balance at checkout. Check the quote and each credit’s expiry date." },
  { q: "What are your opening hours?", a: `Pickups and returns run ${OPENING_HOURS_RANGE} London time on open days. Holiday closures are shown on the site and at checkout. Delivery times are arranged when you book.` },
  { q: "Can I extend or add to my booking?", a: "Message us in your account to request an extension or compatible extra gear. The team checks the dates, stock and price and must approve the request. The change is not complete until your account shows the updated rental." },
  { q: "How do cancellations work?", a: "Cancellation rules depend on the terms accepted with your rental. Open the cancellation section in your rental account or ask me to find the terms for your booking." },
];

export type GafferPolicyFlags = {
  setupIntentSecurityEnabled?: boolean;
  immediateClaimCapScaled?: boolean;
  cardHoldSecurityEnabled?: boolean;
  assessmentSecurityEnabled?: boolean;
  cancellationProtectionEnabled?: boolean;
  cancellationPolicyEnabled?: boolean;
  inclusiveSevenDayCancellationBoundary?: boolean;
  lessThan48HourCancellationBoundary?: boolean;
  companyCancellationForAnyReasonEnabled?: boolean;
  refundableDepositEnabled?: boolean;
};

export function isCancellationProtectionEnabled(flags: Pick<GafferPolicyFlags, "cancellationProtectionEnabled" | "assessmentSecurityEnabled">): boolean {
  return flags.cancellationProtectionEnabled === true && flags.assessmentSecurityEnabled === true;
}

export function faqsForSecurityPolicy(flags: GafferPolicyFlags): CurrentFaq[] {
  const setupIntent = flags.setupIntentSecurityEnabled === true;
  const cardHold = !setupIntent && flags.cardHoldSecurityEnabled === true;
  const assessment = !setupIntent && !cardHold && flags.assessmentSecurityEnabled === true;
  const cashDeposit = !setupIntent && !cardHold && !assessment && flags.refundableDepositEnabled === true;

  return FAQS.map((faq) => {
    if (faq.q === "How does renting work?") {
      return { ...faq, a: "Browse the catalogue, choose rental dates and add equipment to your basket. Choose exact pickup and return times at checkout. A basket or Gaffer quote does not reserve stock. We confirm the rental by email only after payment succeeds and required verification is approved. Until then, your account shows the status and next steps." };
    }
    if (faq.q === "Do you deliver across London?") {
      return { ...faq, a: "Local delivery is available for eligible addresses. Choose one-way delivery with return in Trafalgar Square, or delivery and collection. The fee and available time slot depend on your address, dates and equipment; check the quote at checkout." };
    }
    if (faq.q === "How are the rates structured?") {
      return { ...faq, a: "Rates vary by item and rental length. The listing and checkout show the applicable total and any account benefits eligible for that rental." };
    }
    if (faq.q === "Can I extend or add to my booking?") {
      return { ...faq, a: "Message us in your account to request an extension or compatible extra gear. The team checks the dates, stock and price and must approve the request. The change is not complete until your account shows the updated rental." };
    }
    if (faq.q === "How do cancellations work?") {
      if (flags.cancellationPolicyEnabled === true && flags.inclusiveSevenDayCancellationBoundary === true) {
        const companyRule = flags.companyCancellationForAnyReasonEnabled === true
          ? "If DB Cinema cancels a confirmed rental before pickup for any reason, you may choose a full refund or, unless the account or rental is rejected or restricted for a terms violation, 130% account credit."
          : "If equipment is unexpectedly unavailable and DB Cinema cancels before pickup, you may choose a full refund or, unless the account or rental is rejected or restricted for a terms violation, 130% account credit.";
        const renterRule = flags.lessThan48HourCancellationBoundary === true
          ? "Cancelling at least 48 hours before scheduled pickup, but fewer than seven London calendar days before the earliest equipment start, allows account credit only. Cancelling less than 48 hours before scheduled pickup allows no rental refund or credit; exactly 48 hours remains credit-only."
          : "Cancelling more than 48 hours before scheduled pickup, but fewer than seven London calendar days before that start, allows account credit only. At 48 hours or less before scheduled pickup, there is no rental refund or credit.";
        return { ...faq, a: `Under the current cancellation policy, cancelling seven or more London calendar days before the earliest equipment start allows a full refund or 100% account credit. ${renterRule} ${companyRule} Refundable security is settled separately. Older rentals keep their signed terms. Statutory rights take priority.` };
      }
      if (flags.cancellationPolicyEnabled === true) return { ...faq, a: "For rentals on v21/v22 terms, cancelling more than seven London calendar days before the earliest equipment start allows a full refund or 100% account credit. Cancelling more than 48 hours before scheduled pickup, but within seven or fewer London calendar days of the earliest equipment start, allows account credit only. At 48 hours or less before scheduled pickup, there is no rental refund or credit. If equipment is unexpectedly unavailable and DB Cinema cancels before pickup, you may choose a full refund or, unless the account or rental is rejected or restricted for a terms violation, 130% account credit. Refundable security is settled separately. Older rentals keep their signed terms. Statutory rights take priority." };
      if (setupIntent || cardHold) return { ...faq, a: "Under the current signed-card terms, cancel more than seven London calendar days before pickup for a full refund. At seven days or less, paid rental value becomes account credit. Refundable security is settled separately. Existing rentals keep their signed terms." };
      return faq;
    }
    if (faq.q !== "What about deposits and insurance?") return faq;
    if (setupIntent) {
      if (flags.immediateClaimCapScaled === true) return { ...faq, a: "New rentals take no deposit or card hold. The agreed ceiling for late fees and material, permanent cosmetic damage or loss beyond fair wear is £50 below £1,000 replacement value, £100 from £1,000 to below £4,000, and £200 at £4,000, then rises by £100 per extra £1,000 proportionally to the penny. DB chooses whether and how much to claim, only for a supported amount actually due. Before one saved-card attempt, we send a final itemised invoice with the damage or repair/replacement description, calculation and evidence. Nothing is charged automatically after a clean, on-time return; insurance and excess are separate. Older rentals keep their signed terms." };
      return { ...faq, a: "New rentals under the saved-card policy have no upfront deposit and reserve no card funds. The saved-card ceiling is £50 below £1,000 replacement value, £100 from £1,000 to below £4,000, and £200 at £4,000 or more. It applies only to evidenced, itemised late-return charges or severe permanent cosmetic damage or loss. An authorised team member sends an itemised notice before one immediate attempt within 30 days after return; the bank may decline it or require authentication. No claim is automatically charged for an on-time return without a reported issue. Insurance claims and excess are separate. Membership or a free trial does not itself grant a waiver or claim permission; the exact terms are accepted separately with each rental. Existing bookings keep their signed terms." };
    }
    if (cardHold) {
      return { ...faq, a: "New rentals use a temporary card authorisation of £50 below £1,000 replacement value, £100 from £1,000 to below £4,000, and £200 at £4,000 or more, unless the checkout quote shows an account exemption. It is not a payment, but it may reduce the card's available balance. An issue-free return releases the hold automatically; a claim needs a recorded reason. If pickup is more than seven days away, checkout explains the replacement-hold process. Insurance is separate, and existing bookings keep their signed terms." };
    }
    if (assessment) {
      return { ...faq, a: "Standard refundable deposits are £20 below £1,000 combined equipment value, £50 from £1,000 to below £4,000 and £100 at £4,000 or more. No deposit waiver applies to a first rental. Below £4,000, a waiver requires either an active paid subscription after at least one successful recurring payment or the final Encore level recorded on the account; both also require the same account to have a previous rental with every item inspected as good and security fully settled. A trial or membership alone is not enough. No extra funds are blocked. A return with no claimed issue releases unused security automatically. Existing bookings retain their accepted terms." };
    }
    if (cashDeposit) {
      return { ...faq, a: "No deposit below £1,000 combined equipment value; £50 from £1,000 to below £4,000; £100 at £4,000 or more. Unused deposit returns to the original card after return. Any retained amount and reason appear on your completion statement and reduce the same assessed loss and later card allowance. The existing 10% combined saved-card damage/late-fee permission remains. No extra card hold is placed. These are security arrangements, not an insurance purchase or liability cap. Own insurance is optional for currently declared company-owned or declared leased kit; DB’s contingent cover does not waive renter responsibility. Identity and address checks and approval are required before handover. Existing bookings keep their accepted terms." };
    }
    return faq;
  });
}
