import previous from "./2026-12-v36";

// Prospective only. The separate seven-day resolution rule is deliberately not
// included here; do not activate it until the collection flow enforces it.
const claims = [
  {
    h: "Opening an equipment claim",
    p: "DB Cinema Rentals may open a case for damage, missing equipment or suspected theft within 14 calendar days after the equipment is recorded as returned. We will notify you in writing within that period and identify the issue, affected equipment and evidence then available. If equipment has not been returned, we may act sooner. Please tell us promptly about any damage, fault, loss or suspected theft.",
  },
  {
    h: "Condition records and evidence",
    p: "We keep a dated record of the equipment and its condition before handover and record its condition at return. Before requesting payment, we will explain why we consider you responsible and provide an itemised assessment, with relevant condition records, photographs, test results, quotes or other supporting evidence as appropriate and where lawful to share. You can provide evidence of your own and challenge the assessment. We do not charge for fair wear and tear, pre-existing faults or damage attributable to us.",
  },
  {
    h: "Card security does not cap liability",
    p: "A card hold or saved-card collection allowance, where applicable, is limited to the amount and purposes separately agreed for your booking. It is not insurance or a cap on an otherwise payable loss. Any supported excess needs a separate itemised payment request and cannot be charged to your saved card without separate consent. We deduct payments and other recoveries, including insurance payments and the value of recovered items, so there is no double recovery.",
  },
  {
    h: "Claims handling costs",
    p: "For damage, loss or theft for which you are responsible, we may separately itemise reasonable, evidenced additional handling costs where recoverable. The handling fee is capped at 15% of the net reasonable repair or replacement amount after recoveries, the actual evidenced additional costs, and any lower agreed cap. This replaces any overlapping administration charge for the same handling. The fee is not payable simply because you dispute a claim or we refer it to an insurer. It does not authorise a saved-card charge.",
  },
  {
    h: "Insurer or police referral",
    p: "We may refer a claim to our insurer or claims partner where relevant and permitted. We may report an incident to the police where we have reasonable grounds to suspect theft, fraud or another crime. A disagreement over payment alone is not grounds for a police report. Your statutory, complaints and payment-dispute rights are unchanged.",
  },
];

const claimKinds = new Set(["terms", "rental-terms", "rental-agreement", "insurance"]);
const current = Object.fromEntries(Object.entries(previous).map(([kind, document]) => {
  if (!claimKinds.has(kind)) return [kind, document];
  const sections = [...document.sections, ...claims];
  if (kind === "terms") {
    sections.push({
      h: "Use of loss and damage payments",
      p: "Any payment received or amount invoiced for a loss or damage claim is compensation for the loss or damage caused. At our discretion, we may use the payment to repair or replace the item, or retain it without repairing or replacing the item. We are under no obligation to repair or replace any lost or damaged item. We only seek to recover the loss or damage actually caused, taking account of relevant recoveries. Your statutory rights remain unaffected.",
    });
  }
  return [kind, { ...document, updated: "December 2026", sections }];
})) as typeof previous;

export default current;
