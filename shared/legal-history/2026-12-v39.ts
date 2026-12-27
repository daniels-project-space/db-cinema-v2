import previous from "./2026-12-v38";

// Prospective only: 2026-12-v39 applies to new bookings. Every earlier signed
// version, including 2026-12-v38, stays unchanged.
type Section = { h: string; p: string };
type Doc = { title: string; updated: string; sections: Section[] };

const OLD_EMAIL = /dbcinemarentals@gmail\.com/gi;
const NEW_EMAIL = "info@dbcinemarentals.com";

const THREE_ATTEMPTS =
  "DB applies the remaining card allowance first and may make up to three off-session saved-card attempts up to that allowance, with no required spacing between attempts. These attempts are a collection method only: they do not replace or cap your full liability under the rental terms. DB does not need to wait for a third-party repair invoice before assessing or collecting a claim; a professional assessment is sufficient. DB provides the final itemised invoice and refunds any excess collected, together with any other reasonable refund claim you raise within 7 days (one week) after the saved-card charge.";

const laterCharges =
  "The Saved Card & Future Security Payments Agreement explains saved-card claims, their calculation, evidence, notice and limit. An authorised team member must record the claim reason and evidence. " +
  THREE_ATTEMPTS +
  " Any supported amount above the remaining allowance is billed through a separate itemised invoice due within seven days, unless it is covered by the separate Loss, Theft & Unreturned-Equipment Saved-Card Authorisation you accepted. An on-time return without a reported issue is not charged.";

const savedCardAuthority =
  "An authorised team member must record the claim reason, amount and supporting evidence. " +
  THREE_ATTEMPTS +
  " Any supported amount above the remaining allowance is billed by a separate itemised invoice due within seven days, unless it is covered by the separate Loss, Theft & Unreturned-Equipment Saved-Card Authorisation. No amount is charged on an on-time return without a reported issue.";

const depositNotice =
  "No amount is charged for an on-time return without a reported issue. DB may pursue only a supported amount actually due under the rental terms. Before any payment request, an authorised team member records the permitted reason, calculation, evidence and amount. DB sends a final itemised claim invoice describing the late fee, damage, loss, repair or reasonable replacement and includes supporting evidence. " +
  THREE_ATTEMPTS +
  " Any supported amount above the remaining allowance is billed through a separate itemised Stripe invoice due within seven days of issue, unless it is covered by the separate Loss, Theft & Unreturned-Equipment Saved-Card Authorisation. Your bank may decline the card payment or require authentication. You may query or dispute the assessment at any time; statutory and bank dispute rights remain unchanged.";

const conditionRecord =
  "We keep a dated record of the equipment and its condition before handover and record its condition at return. A pre-rental condition evidence video recorded up to 24 hours before pickup, and a post-rental condition evidence video recorded up to 7 days (one week) after return, are valid condition records. Before requesting payment, we will explain why we consider you responsible and provide an itemised assessment, with relevant condition records, photographs, videos, test results, quotes or other supporting evidence as appropriate and where lawful to share. You can provide evidence of your own and challenge the assessment. We do not charge for fair wear and tear, pre-existing faults or damage attributable to us.";

const handlingCosts =
  "If the 48-hour direct mediation period ends without resolution and DB must coordinate a third-party repair or escalate the claim, we may charge a handling fee for damage, loss or theft for which you are responsible. The fee is capped at the lower of 15% of the net reasonable repair or replacement amount after recoveries and the actual evidenced extra handling costs. This replaces any overlapping administration charge for the same handling. The fee is not payable simply because you dispute a claim or we refer it to an insurer, and it does not by itself authorise a saved-card charge. If the claim is resolved within the 48-hour direct mediation window, the 15% post-mediation handling fee is not charged and downtime or loss of hire is not charged. If mediation is closed unresolved, including where DB closes mediation early because mediation has failed, or the 48-hour window ends without resolution, the handling fee applies, capped at the lower of 15% of the net reasonable repair or replacement amount after recoveries and the actual evidenced extra handling costs, together with applicable downtime charges under the Loss of hire clause.";

export const LOSS_THEFT_AUTHORISATION_TITLE = "Loss, Theft & Unreturned-Equipment Saved-Card Authorisation";

export const LOSS_THEFT_AUTHORISATION_TEXT =
  "I separately authorise DB Cinema Rentals to save my card through Stripe and, if equipment from this rental is not returned within 24 hours after the scheduled return time without an approved extension, or is lost or stolen, to make off-session charges to that saved card for the verified reasonable replacement value of the unreturned, lost or stolen equipment plus the booked daily late fees for the overdue days, capped at 14 days (two weeks) of late fees where the equipment is reported lost or stolen. This authorisation is separate from the standard saved-card damage and late-fee allowance and is not limited by it. It is a saved-card charge authorisation, not a card hold, and it does not cap my full liability. DB will send an itemised notice with supporting evidence before charging. If the equipment is later recovered undamaged, DB refunds the replacement value charged, less late fees and actual costs. Statutory and bank dispute rights remain unchanged.";

const newClauses: Section[] = [
  {
    h: "Payer and cardholder liability",
    p: "The renter and any third-party payer or cardholder who pays for the rental, including through a payer acceptance link, are jointly and severally liable for all amounts properly due under these terms. A payer accepts these terms, including the saved-card authorisations, through their own acceptance link, and that acceptance is recorded with the booking.",
  },
  {
    h: "No post-return revocation of saved-card authority",
    p: "The saved-card authority granted at checkout, including any separate Loss, Theft & Unreturned-Equipment Saved-Card Authorisation, continues for the claims and periods described in the accepted agreements. Emails or messages sent after return objecting to or purporting to cancel charges do not revoke that authority. This does not affect statutory rights or your bank's dispute process.",
  },
  {
    h: "Evidence logging and chargeback cooperation",
    p: "By accepting these terms you consent to DB recording the IP address, device and browser information, timestamps, agreement version and signer name for your acceptance and for any payer acceptance, and to DB using those records, booking records and condition evidence to respond to chargeback or payment-dispute requests from banks and card schemes.",
  },
  {
    h: "Debt collection, tracing and recovery costs",
    p: "If an amount properly due remains unpaid, DB may refer or assign the unpaid balance to a debt collection agency, tracing agent or solicitor, and may share the booking, contact and verification-status information reasonably necessary for that purpose. Raw Didit biometric data is never shared for this purpose. Business renters owe statutory interest under the Late Payment of Commercial Debts (Interest) Act 1998 (8% plus the Bank of England base rate), the fixed sum of £40, £70 or £100 according to the debt size, and reasonable debt recovery costs exceeding that fixed sum under section 5A(2A) of that Act, plus procedure and enforcement costs where the law allows. Consumers owe only the actual, evidenced and reasonable third-party recovery, tracing or court costs, in line with the Consumer Rights Act 2015.",
  },
  {
    h: "Deemed email service and contact details",
    p: "An invoice or claim notice sent by email is deemed served on the same business day if sent before 17:00 London time, or on the next business day if sent at or after 17:00 London time. You warrant that the contact and identity details you provide are accurate and will keep them accurate during the rental and any open claim. Where the law or the court permits, you agree that court proceedings may be served by email at the email address recorded for the booking.",
  },
  {
    h: "VAT, currency and dispute costs",
    p: "VAT is payable on any amount where and when it applies. All amounts are owed in full in pounds sterling (GBP); the payer bears any shortfall caused by currency conversion or bank charges. Business renters owe evidenced recovery costs and the costs of a payment dispute that DB wins. Consumers are never charged a fee for paying by consumer debit or credit card, in line with regulation 6A(1) of the Consumer Rights (Payment Surcharges) Regulations 2012; consumer recovery costs are limited to actual evidenced third-party costs that are lawfully recoverable.",
  },
  {
    h: "Loss of hire",
    p: "Where equipment is damaged, late, lost or missing and cannot be rented, you may be charged loss of hire for the booked daily rate of that damaged or out-of-action item only, never for undamaged items in the same booking that are available to rent. Loss of hire covers only the actual unavoidable days the item is out of action for assessment, repair or replacement, DB will take reasonable steps to mitigate the loss in line with the Consumer Rights Act 2015 and, on request, will provide reasonable proof that the item was unavailable to rent on the days charged, and it is capped at 14 days per item. Days already charged as late fees are not charged again as loss of hire. If the claim is resolved within the 48-hour direct mediation window, downtime or loss of hire will not be charged. If mediation is closed unresolved, including early closure where mediation fails, or expiry of the 48-hour window, applicable loss of hire or downtime is charged at the booked daily rate of the damaged item for the downtime days, capped at 14 days per item.",
  },
  {
    h: "Loss, theft and unreturned equipment",
    p: "If equipment is not returned within 24 hours after the scheduled return time and no extension has been approved, DB may, after notifying you, treat it as unreturned and presumed lost and open a loss claim. You owe the booked daily late fees for every overdue day until the equipment is returned, capped at 14 days (two weeks) of late fees if the equipment is reported lost or stolen, plus the full reasonable replacement value. If the equipment is later recovered undamaged, DB refunds the replacement value less the late fees and actual costs incurred. DB may report the matter to the police where it has reasonable grounds to suspect theft or fraud. Charges under the separate Loss, Theft & Unreturned-Equipment Saved-Card Authorisation accepted at checkout may be collected from the saved card up to the verified replacement value plus up to 14 days of late fees.",
  },
  {
    h: "Alternative payment methods",
    p: "Paying for loss, theft or damage through the saved payment card is optional and is not the sole payment method. You may settle the claim through the Stripe payment link or by UK bank transfer within the mediation window before any saved-card charge is attempted. No saved-card charge is attempted while a mediation window is open and you are settling by one of those methods.",
  },
  {
    h: "Unscheduled merchant-initiated saved-card charges",
    p: "You acknowledge and agree that: (i) the payment card you provide is stored for future unscheduled merchant-initiated charges; (ii) the saved-card allowance is £50 below £1,000 equipment replacement value, £100 from £1,000 to below £4,000, £200 at £4,000, then rising by £100 for each additional £1,000 of equipment replacement value; (iii) the triggering events are damage, late return, and unreturned or lost gear after 24 hours, and DB may make up to three off-session saved-card attempts up to that allowance; and (iv) charges appear on your card statement as \"DB CINEMA RENTALS\".",
  },
  {
    h: "Defect reporting within 2 hours of pickup or delivery",
    p: "You are not required to inspect the equipment on arrival or at handover. Any pre-existing flaw or defect must be reported within 2 hours of pickup or delivery, with photo or video evidence, after which the equipment is deemed received in full working order alongside DB Cinema's pre-rental video.",
  },
  {
    h: "Separate transactions and itemised notice before saved-card charges",
    p: "Any loss, theft or damage charge is processed as a separate transaction from the underlying rental fee. Written itemised notice and supporting evidence will be sent within 10 business days of return before any saved-card charge is made.",
  },
  {
    h: "Checkout records, collection location and cross-border costs",
    p: "At checkout DB records the public IP address, a device fingerprint of at least 20 characters, the account or login ID, the 3DS authentication reference, and the Didit ID verification match. London, UK is the collection and return location. If equipment is taken outside the United Kingdom, the renter bears all cross-border return shipping, customs, duties or international recovery costs.",
  },
  {
    h: "International travel and export restriction",
    p: "Equipment is hired strictly for use within the United Kingdom. Taking any equipment outside the UK is prohibited unless the renter discloses the itinerary in advance and receives prior written permission from DB Cinema Rentals before pickup. Where prior written permission is granted, the renter must comply with all written conditions, including territorial hired-in equipment insurance, any required ATA or eATA Carnet and customs or export licences, and any revised security allowance or deposit. Taking equipment outside the United Kingdom without prior written permission is a material breach of contract: any damage waiver or reduced-liability cap is disapplied, and the renter assumes full liability for all loss, theft, damage, customs detention or seizure, import or export duties, taxes, carnet penalties, international recovery, repatriation and shipping costs, and evidenced loss of hire (subject to the 14-day cap), without excluding any non-excludable statutory rights under the Consumer Rights Act 2015.",
  },
  {
    h: "No sub-hiring, unattended vehicles or unapproved high-risk shoots",
    p: "The renter must not lend, sub-hire, transfer, pledge or part with possession of the equipment to any third party without DB Cinema Rentals Ltd's prior written consent; crew working under the renter's direct on-set supervision remains the renter's sole responsibility. Equipment must never be left unattended in any vehicle, including locked cars, vans or boots and trunks, day or night; unattended-vehicle theft or damage carries full replacement or repair liability and voids any discretionary waiver or goodwill cap. Prior written approval from DB Cinema Rentals Ltd is required before using equipment in high-risk environments, including water, marine or rain-exposed shoots, vehicle mounts or tracking rigs, aerial, drone or crane rigging, pyrotechnics, smoke, powder, sand or salt environments, or protest or public-order shoots; unauthorised high-risk use places full repair or replacement and downtime liability on the renter, preserving non-excludable statutory rights under the Consumer Rights Act 2015 for consumers.",
  },
  {
    h: "No DIY repairs, modifications or firmware tampering",
    p: "The renter must not open, disassemble, repair, alter, modify, recalibrate, remove serial or asset labels from, or flash, downgrade or install unofficial or unapproved firmware on any equipment without DB Cinema Rentals Ltd's prior written authorisation. If a fault occurs during hire, the renter must stop using the affected item and notify DB Cinema Rentals Ltd promptly. Any unauthorised repair, modification or firmware tampering makes the renter liable for specialist or manufacturer inspection, restoration, warranty-void remediation, and repair or replacement costs.",
  },
];

const replacements: Record<string, Record<string, string>> = {
  terms: { "3A. Later charges": laterCharges },
  "rental-terms": { "2. Saved-card security claims": laterCharges },
  "rental-agreement": { "5A. Saved-card authority": savedCardAuthority },
};

const clauseKinds = new Set(["terms", "rental-terms", "rental-agreement", "deposit-agreement", "insurance"]);

const current = Object.fromEntries(Object.entries(previous as Record<string, Doc>).map(([kind, document]) => {
  const sections = document.sections.map(section => {
    let p = section.p.replace(OLD_EMAIL, NEW_EMAIL);
    const replacement = replacements[kind]?.[section.h];
    if (replacement) p = replacement;
    if (kind === "deposit-agreement" && section.h === "3. Notice and one collection attempt") p = depositNotice;
    if (section.h === "Condition records and evidence") p = conditionRecord;
    if (section.h === "Claims handling costs") p = handlingCosts;
    return { ...section, h: kind === "deposit-agreement" && section.h === "3. Notice and one collection attempt" ? "3. Notice and collection attempts" : section.h, p };
  });
  if (clauseKinds.has(kind)) sections.push(...newClauses.map(section => ({ ...section })));
  return [kind, { ...document, updated: "December 2026", sections }];
})) as Record<string, Doc>;

current["loss-theft-authorisation"] = {
  title: LOSS_THEFT_AUTHORISATION_TITLE,
  updated: "December 2026",
  sections: [{ h: "Separate off-session saved-card authorisation", p: LOSS_THEFT_AUTHORISATION_TEXT }],
};

export default current;
