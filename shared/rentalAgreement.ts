import { LEGAL_VERSION, REFUNDABLE_DEPOSIT_LEGAL_VERSION, ASSESSMENT_DEPOSIT_LEGAL_VERSION, CANCELLATION_PROTECTION_LEGAL_VERSION, CARD_HOLD_LEGAL_VERSION, SETUP_INTENT_LEGAL_VERSION, SETUP_INTENT_LEGAL_VERSIONS, IMMEDIATE_CLAIM_LEGAL_VERSIONS, PREVIOUS_IMMEDIATE_CLAIM_LEGAL_VERSIONS, SCALED_IMMEDIATE_CLAIM_LEGAL_VERSIONS, agreementsForSecurityPolicy } from "../src/lib/legal";
import { ASSESSMENT_SECURITY_POLICY_VERSION, CARD_HOLD_SECURITY_POLICY_VERSION, isCardHoldSecurityPolicy, isSetupIntentSecurityPolicy, isImmediateClaimSecurityPolicy, isScaledImmediateClaimSecurityPolicy } from "./rentalSecurity";
import { LEGAL_DOCS, LEGAL_ARCHIVE, RENTAL_DRAFT_RELEASE_READY, type LegalDoc } from "./legalDocuments";
import { CURRENT_PRIVACY_NOTICE } from "./currentPrivacyNotice";
import { TRAFALGAR_PICKUP_AREA } from "./pickupLocation";
import { deliveryQuoteTerms } from "./rentalDeliveryQuote";

export const DELIVERY_TERMS_VERSION = "2026-10-delivery-v2";
export const DELIVERY_ACCEPTANCE_TEXT = "Delivery uses an agreed third-party courier. Times are estimates and may be affected by traffic. The final delivery price is shown in your accepted quotation. Courier delays do not remove statutory rights; tell us promptly so we can assess the delay and available remedy.";
/** Convex/object key ordering is not agreement substance. */
export function agreementRequestFingerprint(value: unknown): string {
  const ordered=(v:any):any=>Array.isArray(v)?v.map(ordered):v&&typeof v==="object"
    ? Object.fromEntries(Object.keys(v).sort().filter(k=>v[k]!==undefined).map(k=>[k,ordered(v[k])])) : v;
  return JSON.stringify(ordered(value));
}
type Accepted = { kind: string; version: string };
export type AgreementSnapshot = {
  format: 1; version: string; acceptedAt: number; signer: string;
  documents: (Accepted & { text: LegalDoc })[];
  replacementAcceptance?: { quoteId: string; acceptedAt: number; offer: Record<string, unknown> };
  particulars: {
    customerName: string; email: string; billingAddress: string; billingPostcode?: string; phone?: string;
    fulfilment: string; address: string | null; pickupArea: string | null; deliveryLegs?: "one_way" | "round_trip"; deliveryTermsAccepted: boolean; pickupTime: string; returnTime: string;
    timeZone: "Europe/London";
    lineItems: { listingId: string; title: string; start: number; end: number; qty: number; lineTotal: number; dailyRate?: number;pickupTime?:string|null;returnTime?:string|null }[];
    subtotal: number; discount: number; deliveryFee: number; securityPayment: number;
    securityHold: number; total: number; creditApplied: number;useAccountCredit?:boolean; currency: string;
    securityPolicyVersion: string | null; securityWaiverReason: string | null;
    savedCardLimit?: number; savedCardConsent?: string;
    replacementValues?: { listingId: string; unitPence: number; version?: "line-v1"; lineInstanceId?: string }[];
    serialConditionSchedule: "pending-agreed-handover";
  };
};

export function assertCurrentAgreement(a: { name?: string; securityHoldConsent?: boolean; laterChargeConsent?: boolean; deliveryAccepted?:boolean; deliveryLegs?:"one_way"|"round_trip"; documents?: Accepted[]; securityPolicyVersion?: string; cancellationProtectionEnabled?:boolean } | undefined, fulfilment: string) {
  if (!a?.name || a.name.trim().length < 3 || !a.securityHoldConsent || (!isCardHoldSecurityPolicy(a.securityPolicyVersion) && !a.laterChargeConsent))
    throw Error("Please sign the rental agreement to continue.");
  if(isCardHoldSecurityPolicy(a.securityPolicyVersion)&&a.laterChargeConsent)
    throw Error("This hold agreement does not authorise later off-session charges.");
  const expected: Accepted[] = [...agreementsForSecurityPolicy(a?.securityPolicyVersion,a?.cancellationProtectionEnabled)];
  if (fulfilment === "delivery") expected.push({kind:"delivery-disclaimer",version:DELIVERY_TERMS_VERSION});
  if (a.documents?.length !== expected.length || !expected.every(e => a.documents!.filter(d => d.kind === e.kind && d.version === e.version).length === 1))
    throw Error("Please review and accept the current rental agreements before paying.");
  if (fulfilment === "delivery" && a.deliveryAccepted !== true)
    throw Error("Please accept the delivery arrangements before paying.");
  if (fulfilment === "pickup" && a.deliveryLegs !== undefined)
    throw Error("Pickup bookings cannot include a delivery option.");
}

/** Created only inside the booking transaction from its canonical saved price.
 * Never reconstruct accepted text from whatever the public pages now say. */
export function snapshotAgreement(a: any, acceptedAt: number, chargedTotal: number, creditApplied: number): string {
  assertCurrentAgreement({name:a.agreementName,securityHoldConsent:a.securityHoldConsent,laterChargeConsent:a.laterChargeConsent,deliveryAccepted:a.deliveryAccepted,deliveryLegs:a.deliveryLegs,documents:a.agreementDocs,securityPolicyVersion:a.securityPolicyVersion,cancellationProtectionEnabled:a.cancellationProtectionEnabled},a.fulfilment);
  if (!a.customerName?.trim() || !a.billingAddress?.trim() || !a.pickupTime || !a.returnTime || !a.lineItems?.length)
    throw Error("Complete booking particulars are required for agreement acceptance.");
  if (a.agreementReplacementOffer && (!a.agreementReplacementOffer.quoteId || !Number.isSafeInteger(a.agreementReplacementOffer.acceptedAt) || a.agreementReplacementOffer.acceptedAt > acceptedAt || !a.agreementReplacementOffer.offer))
    throw Error("The replacement acceptance evidence needs review.");
  const legalVersion = agreementsForSecurityPolicy(a.securityPolicyVersion,a.cancellationProtectionEnabled).find(doc=>doc.kind==="rental-agreement")!.version;
  const docs = legalVersion === LEGAL_VERSION ? LEGAL_DOCS : LEGAL_ARCHIVE[legalVersion];
  const snapshot: AgreementSnapshot = {
    format:1, version:legalVersion, acceptedAt, signer:a.agreementName.trim(),
    ...(a.agreementReplacementOffer ? { replacementAcceptance:a.agreementReplacementOffer } : {}),
    documents:a.agreementDocs.map((d:Accepted) => ({...d,text:d.kind === "delivery-disclaimer"
      ? {title:"Delivery arrangements",updated:"October 2026",sections:[{h:"Delivery",p:deliveryQuoteTerms(DELIVERY_ACCEPTANCE_TEXT,a.deliveryLegs === "one_way" ? "one_way" : "round_trip")}]}
      : d.kind === "privacy" ? CURRENT_PRIVACY_NOTICE : d.kind === "referrals" || d.kind === "credit-funding" ? LEGAL_ARCHIVE[d.version]?.[d.kind] : docs[d.kind]})),
    particulars:{customerName:a.customerName.trim(),email:a.customerEmail.trim().toLowerCase(),billingAddress:a.billingAddress,...(a.billingPostcode?.trim() ? {billingPostcode:a.billingPostcode.trim()} : {}),...(a.phone?.trim() ? {phone:a.phone.trim()} : {}),
      fulfilment:a.fulfilment,address:a.address??null,pickupArea:a.fulfilment === "pickup" ? TRAFALGAR_PICKUP_AREA : null,
      ...(a.fulfilment === "delivery" ? {deliveryLegs:a.deliveryLegs === "one_way" ? "one_way" : "round_trip"} : {}),
      deliveryTermsAccepted:a.fulfilment === "delivery" && a.deliveryAccepted === true,pickupTime:a.pickupTime,returnTime:a.returnTime,timeZone:"Europe/London",
      lineItems:a.lineItems.map((line:any)=>({...line})),subtotal:a.subtotal,discount:a.discount??0,deliveryFee:a.deliveryFee,
      ...(a.useAccountCredit!==undefined?{useAccountCredit:a.useAccountCredit}:{}),securityPayment:a.depositAmount,securityHold:a.depositHoldAmount??0,total:chargedTotal,creditApplied,currency:a.currency,
      securityPolicyVersion:a.securityPolicyVersion??null,securityWaiverReason:a.securityWaiverReason??null,
      ...(a.agreementReplacementValues ? {replacementValues:a.agreementReplacementValues.map((row:any)=>({listingId:String(row.listingId),unitPence:row.unitPence,...(row.version === "line-v1" ? {version:row.version,lineInstanceId:row.lineInstanceId} : {})}))} : {}),
      ...(a.savedCardLimit !== undefined ? {savedCardLimit:a.savedCardLimit,savedCardConsent:a.savedCardConsentText} : {}),
      serialConditionSchedule:"pending-agreed-handover"},
  };
  return JSON.stringify(snapshot);
}

export function readAgreementSnapshot(value: string | undefined): AgreementSnapshot | null {
  if (!value) return null;
  try {
    const s=JSON.parse(value);
    return s.format===1 && typeof s.version==="string" && typeof s.signer==="string" && Number.isFinite(s.acceptedAt) &&
      Array.isArray(s.documents) && s.documents.length>0 && s.documents.every((d:any)=>typeof d.kind==="string" && typeof d.version==="string" && Array.isArray(d.text?.sections) && d.text.sections.every((x:any)=>typeof x.h==="string" && typeof x.p==="string")) &&
      s.particulars?.timeZone==="Europe/London" && Array.isArray(s.particulars.lineItems) ? s : null;
  } catch { return null; }
}

export function assertSignedSubstitutionEvidence(lines: any[], snapshot: {acceptedAt?:number;replacementAcceptance?:{quoteId:string;acceptedAt:number;offer:Record<string, any>};particulars?: {lineItems?: any[]}} | null, retiredLineInstanceIds: string[] = []) {
  const substitutions = (lines ?? []).filter(line => line?.physicalAllocation?.substitution);
  const signedLines = snapshot?.particulars?.lineItems;
  const acceptance = snapshot?.replacementAcceptance;
  if (acceptance) {
    const offer = acceptance.offer, signed = signedLines?.[offer?.replacementIndex];
    if (!Number.isSafeInteger(acceptance.acceptedAt) || !Number.isSafeInteger(snapshot?.acceptedAt) || acceptance.acceptedAt > snapshot!.acceptedAt! ||
        typeof acceptance.quoteId !== "string" || !acceptance.quoteId || !signed?.physicalAllocation?.substitution ||
        signed.physicalAllocation.id !== acceptance.quoteId || signed.physicalAllocation.substitution.originalName !== offer.originalComponentName ||
        signed.physicalAllocation.substitution.replacementName !== offer.replacementComponentName || signed.physicalAllocation.substitution.priceAdjustmentPence !== offer.priceAdjustmentPence ||
        !Array.isArray(offer.items) || offer.items.length !== signedLines?.length ||
        offer.items.some((item: any, index: number) => String(item.listingId) !== String(signedLines[index].listingId) || item.title !== signedLines[index].title || item.quantity !== signedLines[index].qty || item.start !== signedLines[index].start || item.end !== signedLines[index].end || item.totalPence !== Math.round(signedLines[index].lineTotal * 100)))
      throw Error("The substitution agreement needs review before handover.");
  }
  if (!Array.isArray(signedLines)) {
    if (substitutions.length) throw Error("The substitution agreement needs review before handover.");
    return;
  }
  for (const signed of signedLines.filter(line => line?.physicalAllocation?.substitution)) {
    const candidates = (lines ?? []).filter(line => signed.lineInstanceId && line.lineInstanceId ? signed.lineInstanceId === line.lineInstanceId : String(signed.listingId) === String(line.listingId));
    if (!candidates.length && (typeof signed.lineInstanceId !== "string" || !signed.lineInstanceId || !Array.isArray(retiredLineInstanceIds) || retiredLineInstanceIds.filter(id => id === signed.lineInstanceId).length !== 1))
      throw Error("The substitution agreement needs review before handover.");
    if (candidates.length && (candidates.length !== 1 || signed.lineInstanceId && candidates[0].lineInstanceId !== signed.lineInstanceId || candidates[0].qty !== signed.qty || agreementRequestFingerprint(candidates[0].physicalAllocation) !== agreementRequestFingerprint(signed.physicalAllocation)))
      throw Error("The substitution agreement needs review before handover.");
  }
  const seen = new Set<string>();
  for (const line of substitutions) {
    const allocation = line.physicalAllocation;
    if (typeof allocation.id !== "string" || !allocation.id || seen.has(allocation.id)) throw Error("The substitution agreement needs review before handover.");
    seen.add(allocation.id);
    const matches = signedLines.filter(signed => signed?.physicalAllocation?.id === allocation.id);
    if (matches.length !== 1 || String(matches[0].listingId) !== String(line.listingId) || agreementRequestFingerprint(matches[0].physicalAllocation) !== agreementRequestFingerprint(allocation))
      throw Error("The substitution agreement needs review before handover.");
  }
}

export function assertAgreementBeforeRelease(b: any) {
  if (!b.agreementName?.trim() || !b.agreementSignedAt ||
      !b.agreementDocs?.some((d:Accepted)=>d.kind==="rental-agreement" && !!d.version))
    throw Error("Retained agreement acceptance is required before handover; do not backfill or infer consent.");
  const acceptedVersion=b.agreementDocs.find((d:Accepted)=>d.kind==="rental-agreement")?.version??"";
  if ([LEGAL_VERSION,REFUNDABLE_DEPOSIT_LEGAL_VERSION,"2026-10-v15","2026-10-v16",ASSESSMENT_DEPOSIT_LEGAL_VERSION,CANCELLATION_PROTECTION_LEGAL_VERSION,CARD_HOLD_LEGAL_VERSION,...SETUP_INTENT_LEGAL_VERSIONS,...IMMEDIATE_CLAIM_LEGAL_VERSIONS].includes(acceptedVersion)) {
    const s=readAgreementSnapshot(b.agreementSnapshot);
    const allowedVersions:readonly string[]=isScaledImmediateClaimSecurityPolicy(b.securityPolicyVersion)?SCALED_IMMEDIATE_CLAIM_LEGAL_VERSIONS:isImmediateClaimSecurityPolicy(b.securityPolicyVersion)?PREVIOUS_IMMEDIATE_CLAIM_LEGAL_VERSIONS:isSetupIntentSecurityPolicy(b.securityPolicyVersion)?SETUP_INTENT_LEGAL_VERSIONS:b.securityPolicyVersion===CARD_HOLD_SECURITY_POLICY_VERSION?[CARD_HOLD_LEGAL_VERSION]:b.securityPolicyVersion===ASSESSMENT_SECURITY_POLICY_VERSION
      ?b.cancellationProtectionEnabled?["2026-10-v16",CANCELLATION_PROTECTION_LEGAL_VERSION]:["2026-10-v15",ASSESSMENT_DEPOSIT_LEGAL_VERSION]
      :b.securityPolicyVersion===REFUNDABLE_DEPOSIT_LEGAL_VERSION?[REFUNDABLE_DEPOSIT_LEGAL_VERSION]:[LEGAL_VERSION];
    if (!s || !allowedVersions.includes(acceptedVersion) || s.version!==acceptedVersion || s.signer!==b.agreementName.trim() || s.acceptedAt!==b.agreementSignedAt ||
      (s.particulars.deliveryLegs !== undefined && s.particulars.deliveryLegs !== (b.fulfilment === "delivery" ? b.deliveryLegs ?? "round_trip" : undefined)) ||
      !b.securityHoldConsentAt || (!isCardHoldSecurityPolicy(b.securityPolicyVersion) && !b.laterChargeConsentAt) ||
      s.documents.length!==b.agreementDocs.length || !s.documents.every(d=>b.agreementDocs.some((e:Accepted)=>e.kind===d.kind && e.version===d.version)))
      throw Error("The accepted agreement copy is missing or inconsistent; release is blocked.");
  }
  assertSignedSubstitutionEvidence(b.lineItems, readAgreementSnapshot(b.agreementSnapshot), b.retiredLineInstanceIds);
  // A historic signature is preserved, but it cannot certify new operational
  // evidence or turn an unreviewed Didit/reuse decision into broker approval.
  if (!RENTAL_DRAFT_RELEASE_READY)
    throw Error("Broker, legal and operational review of agreement and verification evidence is outstanding; equipment release is blocked.");
}
