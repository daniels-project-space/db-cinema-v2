/** Structured case evidence pack. Pure: no raw biometric data, ID images or full card numbers. */
export type EvidencePackInput = {
  generatedAt: number;
  booking: any;
  account?: any;
  caseRecord?: any;
  charges?: any[];
};

const iso = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value > 0 ? new Date(value).toISOString() : null;

function parseSnapshot(value: unknown) {
  if (typeof value !== "string") return null;
  try { return JSON.parse(value); } catch { return null; }
}

export function buildCaseEvidencePack(input: EvidencePackInput) {
  const b = input.booking ?? {};
  const c = input.caseRecord ?? null;
  const snapshot = parseSnapshot(b.agreementSnapshot);
  const charges = (input.charges ?? []).map((r: any) => ({
    chargeId: String(r._id),
    kind: r.kind ?? null,
    claimBasis: r.claimBasis ?? null,
    state: r.state ?? null,
    amountPence: r.amountPence ?? null,
    cardAmountPence: r.cardAmountPence ?? null,
    paidPence: r.paidPence ?? null,
    paymentIntentId: r.intentId ?? null,
    collectionAttempts: r.collectionAttempts ?? (r.attemptedAt ? 1 : 0),
    previousAttemptIntentIds: r.previousAttemptIntentIds ?? [],
    createdAt: iso(r.createdAt),
  }));
  return {
    format: "dbc-case-evidence-pack-v1",
    generatedAt: iso(input.generatedAt),
    booking: {
      bookingId: String(b._id ?? ""),
      reference: b.reference ?? b.bookingReference ?? null,
      status: b.status ?? null,
      customerName: b.customerName ?? null,
      customerEmail: b.customerEmail ?? null,
      fulfilment: b.fulfilment ?? null,
      startDate: iso(b.startDate ?? b.start),
      endDate: iso(b.endDate ?? b.end),
      pickupTime: b.pickupTime ?? null,
      returnTime: b.returnTime ?? null,
      actualReturnedAt: iso(b.actualReturnedAt),
      total: b.total ?? null,
      currency: b.currency ?? "GBP",
      lineItems: (b.lineItems ?? []).map((l: any) => ({ listingId: String(l.listingId ?? ""), title: l.title ?? null, qty: l.qty ?? null, start: iso(l.start), end: iso(l.end), lineTotal: l.lineTotal ?? null })),
    },
    signedAgreement: {
      signerName: b.agreementName ?? snapshot?.signer ?? null,
      signedAt: iso(b.agreementSignedAt),
      version: snapshot?.version ?? b.agreementDocs?.find((d: any) => d.kind === "rental-agreement")?.version ?? null,
      documents: b.agreementDocs ?? [],
      savedCardConsentText: b.savedCardConsentText ?? null,
      laterChargeConsentAt: iso(b.laterChargeConsentAt),
      lossTheftSavedCardConsent: b.lossTheftSavedCardConsent ?? null,
      lossTheftSavedCardConsentAt: iso(b.lossTheftSavedCardConsentAt),
      lossTheftSavedCardConsentText: b.lossTheftSavedCardConsentText ?? null,
      snapshot,
    },
    acceptanceAudit: {
      renter: b.acceptanceAudit ? { ...b.acceptanceAudit, acceptedAt: iso(b.acceptanceAudit.acceptedAt) } : null,
      payers: (b.payerAcceptances ?? []).map((p: any) => ({ ...p, acceptedAt: iso(p.acceptedAt) })),
    },
    identityVerification: {
      provider: "Didit",
      status: b.idVerifyStatus ?? null,
      providerStatus: b.diditProviderStatus ?? null,
      sessionId: b.diditSessionId ?? null,
      verifiedAt: iso(b.idVerifiedAt ?? b.diditSessionApprovedAt),
      reusedFromBookingId: b.verificationReusedFrom ? String(b.verificationReusedFrom) : null,
      rawBiometricsIncluded: false,
    },
    stripe: {
      paymentIntentId: b.stripePaymentIntentId ?? null,
      savedCardStatus: b.savedCardStatus ?? null,
      savedCardCustomerId: b.savedCardCustomerId ?? null,
      savedCardPaymentMethodId: b.savedCardPaymentMethodId ?? null,
      savedCardSessionId: b.savedCardSessionId ?? null,
      savedCardLimit: b.savedCardLimit ?? null,
      charges,
    },
    conditionRecord: c ? {
      caseId: String(c._id),
      caseType: c.caseType ?? "damage",
      itemKey: c.itemKey ?? null,
      itemTitle: c.title ?? null,
      status: c.status ?? null,
      openedAt: iso(c.openedAt),
      closedAt: iso(c.closedAt),
      details: c.details ?? null,
      resolution: c.resolution ?? null,
      claimAmountPence: c.claimAmountPence ?? null,
      claimReason: c.claimReason ?? null,
      returnInspection: b.returnDecision?.inspection ?? null,
    } : { returnInspection: b.returnDecision?.inspection ?? null },
  };
}

export type CaseEvidencePack = ReturnType<typeof buildCaseEvidencePack>;

export function evidencePackMarkdown(pack: CaseEvidencePack) {
  const block = (title: string, value: unknown) => "## " + title + "\n\n~~~json\n" + JSON.stringify(value, null, 2) + "\n~~~\n";
  return [
    "# DB Cinema Rentals — Case Evidence Pack",
    "",
    "Generated: " + (pack.generatedAt ?? "unknown") + ". Private admin record. Raw Didit biometric data and identity images are not included.",
    "",
    block("Booking snapshot", pack.booking),
    block("Signed agreement snapshot", pack.signedAgreement),
    block("Renter and payer acceptance audit", pack.acceptanceAudit),
    block("Identity verification status (Didit)", pack.identityVerification),
    block("Stripe charge and payment-method summary", pack.stripe),
    block("Damage and condition record", pack.conditionRecord),
  ].join("\n");
}
