import { ASSESSMENT_SECURITY_POLICY_VERSION, depositForBookingPolicy, hasCashDepositPolicy, SECURITY_POLICY_VERSION, REFUNDABLE_DEPOSIT_POLICY_VERSION, refundableDepositFor, savedCardChargeLimit, setupIntentSecurityLimit, immediateClaimSecurityLimit, SETUP_INTENT_SECURITY_POLICY_VERSION, PREVIOUS_IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION, IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION, isImmediateClaimSecurityPolicy, isScaledImmediateClaimSecurityPolicy } from "./rentalSecurity";
import { readAgreementSnapshot } from "./rentalAgreement";
import { replacementValueForLine } from "./replacementValueSnapshot";
import { cashDepositSettlementConfirmed } from "./depositRefundStatus";
import { ASSESSMENT_DEPOSIT_LEGAL_VERSION, CANCELLATION_PROTECTION_LEGAL_VERSION, SETUP_INTENT_LEGAL_VERSIONS, IMMEDIATE_CLAIM_LEGAL_VERSION, PREVIOUS_EQUIPMENT_CLAIMS_LEGAL_VERSION, IMMEDIATE_CLAIM_LEGAL_VERSIONS, PREVIOUS_IMMEDIATE_CLAIM_LEGAL_VERSIONS, SCALED_IMMEDIATE_CLAIM_LEGAL_VERSIONS } from "../src/lib/legal";

export const SECURITY_COLLECTION_NOTICE_HOURS = 7 * 24;
export const SECURITY_COLLECTION_DAYS = 30;
export function savedCardConsentText(limit: number, refundableDeposit?: number) {
  if (!Number.isFinite(limit) || limit < 0) throw Error("Invalid saved-card collection limit.");
  if (refundableDeposit !== undefined && (!Number.isFinite(refundableDeposit) || refundableDeposit < 0 || ![0,50,100].includes(refundableDeposit))) throw Error("Invalid refundable deposit.");
  const security = refundableDeposit === undefined ? "No security payment is charged and no funds are blocked at checkout or pickup." : `A refundable deposit of £${refundableDeposit.toFixed(2)} is included in today’s payment; no additional funds are blocked. Any retained deposit counts toward this combined limit and the same assessed loss, reducing later card collection. Unused deposit is refunded to the original payment card after the return decision, with retained amounts and reasons itemised.`;
  return `I authorise DB Cinema Rentals to save my card through Stripe and attempt later card payments for evidenced equipment damage or loss and properly assessed late-return fees, up to £${limit.toFixed(2)} in total for this rental. This is 10% of the quoted equipment replacement value (£100 per £1,000). ${security} Before collection I will receive an itemised notice and evidence with at least seven days to raise an error or dispute. Collection may be attempted within 30 days after the recorded return. My bank may decline a payment or require authentication. Fair wear, pre-existing defects and loss attributable to DB are excluded. Amounts above this card-payment limit require a separate payment agreement; statutory and bank dispute rights remain unchanged.`;
}

export function setupIntentConsentText(limit: number) {
  if (![50,100,200].includes(limit)) throw Error("Invalid future security payment limit.");
  return `I authorise DB Cinema Rentals to save my card through Stripe for later off-session, one-time payments for itemised and evidenced late-return charges or material, permanent cosmetic damage or loss beyond fair wear, up to £${limit.toFixed(2)} combined for this rental. No security deposit is charged and no funds are reserved at checkout or pickup. A saved card is not a bank hold or a guarantee that a later payment will be approved; my bank may decline it or require authentication. No amount is automatically charged on an on-time return without a reported issue. An authorised team member must record the specific reason and evidence, send an itemised notice, allow at least seven days to query or dispute it, and make any permitted collection within 30 days after the recorded return. Fair wear, pre-existing defects, minor removable marks and damage attributable to DB are excluded. Insurance claims or excess are separate under the insurance terms and are not charged under this permission. Any amount above this limit requires a separate agreement; statutory and bank dispute rights remain unchanged.`;
}
export function immediateClaimConsentText(limit:number,legalVersion=IMMEDIATE_CLAIM_LEGAL_VERSION) {
 if(!Number.isSafeInteger(Math.round(limit*100))||limit<50||!(IMMEDIATE_CLAIM_LEGAL_VERSIONS as readonly string[]).includes(legalVersion))throw Error("Invalid future security payment limit.");
 if(!(SCALED_IMMEDIATE_CLAIM_LEGAL_VERSIONS as readonly string[]).includes(legalVersion)){
  if(![50,100,200].includes(limit))throw Error("Invalid historical future security payment limit.");
  return `I authorise DB Cinema Rentals to save my card through Stripe for later off-session, one-time payments for itemised and evidenced late-return charges or material, permanent cosmetic damage or loss beyond fair wear, up to £${limit.toFixed(2)} combined for this rental. No security deposit is charged and no funds are reserved at checkout or pickup. A saved card is not a bank hold or a guarantee that a later payment will be approved; my bank may decline it or require authentication. No amount is automatically charged on an on-time return without a reported issue. If an authorised team member records a permitted amount, reason and supporting evidence after return, DB Cinema will send an itemised notice and may attempt that amount immediately using this saved card. Fair wear, pre-existing defects, minor removable marks and damage attributable to DB are excluded. Insurance claims or excess are separate under the insurance terms and are not charged under this permission. Any amount above this limit requires a separate agreement; statutory and bank dispute rights remain unchanged.`;
 }
  if(legalVersion === IMMEDIATE_CLAIM_LEGAL_VERSION)return `I authorise DB Cinema Rentals to save my card for later off-session payments for documented late-return charges or material, permanent cosmetic damage or loss beyond fair wear, up to £${limit.toFixed(2)} for this rental. The allowance uses this rental’s total equipment replacement value: below £1,000 it is £50; from £1,000 to below £4,000 it is £100; at £4,000 it is £200, then it rises continuously by £100 per additional £1,000 (for example, £4,500 gives £250 and £8,000 gives £600). No deposit is charged and no money is reserved at checkout or pickup. Nothing is charged for an on-time return without a reported issue. An authorised team member must record the claim reason, amount and evidence and send an itemised invoice. DB applies the remaining card allowance first and may make up to three off-session saved-card attempts up to that allowance, with no required spacing between attempts. These attempts do not replace or cap your full liability. DB does not need to wait for a third-party repair invoice; a professional assessment is sufficient. DB provides the final itemised invoice and refunds any excess collected, plus any other reasonable refund claim you raise within 7 days (one week) after the saved-card charge. Any supported amount above the remaining allowance is billed on a separate itemised Stripe invoice due within seven days of issue; no additional saved-card attempt is made for that excess without separate consent. Your bank may decline the card payment or require authentication. Fair wear, pre-existing defects, minor removable marks and damage attributable to DB are excluded. Cosmetic damage may also be claimed under our judgement. Insurance claims or excess are separate under the insurance terms. You may query or dispute a claim at any time; statutory and bank dispute rights remain unchanged.`;
  if(hasItemisedExcessInvoiceTerms(legalVersion))return `I authorise DB Cinema Rentals to save my card for later off-session payments for documented late-return charges or material, permanent cosmetic damage or loss beyond fair wear, up to £${limit.toFixed(2)} for this rental. The allowance uses this rental’s total equipment replacement value: below £1,000 it is £50; from £1,000 to below £4,000 it is £100; at £4,000 it is £200, then it rises continuously by £100 per additional £1,000 (for example, £4,500 gives £250 and £8,000 gives £600). No deposit is charged and no money is reserved at checkout or pickup. Nothing is charged for an on-time return without a reported issue. An authorised team member must record the claim reason, amount and evidence and send an itemised invoice. DB applies the remaining card allowance first and may make no more than one saved-card attempt up to that allowance within 30 days after return. Any supported amount above the remaining allowance is billed on a separate itemised Stripe invoice due within seven days of issue; no additional saved-card attempt is made for that excess without separate consent. Your bank may decline the card payment or require authentication. Fair wear, pre-existing defects, minor removable marks and damage attributable to DB are excluded. ${legalVersion === "2026-12-v38" ? "Cosmetic damage may also be claimed under our judgement. " : ""}Insurance claims or excess are separate under the insurance terms. You may query or dispute a claim at any time; statutory and bank dispute rights remain unchanged.`;
 return `I authorise DB Cinema Rentals to save my card through Stripe for later off-session, one-time payments for itemised and evidenced late-return charges or material, permanent cosmetic damage or loss beyond fair wear, up to £${limit.toFixed(2)} combined for this rental. No security deposit is charged and no funds are reserved at checkout or pickup. A saved card is not a bank hold or a guarantee that a later payment will be approved; my bank may decline it or require authentication. No amount is automatically charged on an on-time return without a reported issue. DB may decide at its discretion whether to pursue a permitted claim and how much to claim, but only for a supported amount actually due under the agreed rental terms and never above this ceiling. Before any card attempt, DB will send a final itemised claim invoice describing the late fee or damage, loss, repair or reasonable replacement, showing its calculation and including supporting evidence. An authorised team member records the reason, evidence and amount. After sending that invoice, DB may make one off-session collection attempt using this saved card within 30 days after the recorded return. You may query or dispute the assessment at any time. Fair wear, pre-existing defects, minor removable marks and damage attributable to DB are excluded. Insurance claims or excess are separate under the insurance terms and are not charged under this permission. Any amount above this limit requires a separate agreement; statutory and bank dispute rights remain unchanged.`;
}
export function isSavedCardRental(b: any) { return [SECURITY_POLICY_VERSION, REFUNDABLE_DEPOSIT_POLICY_VERSION, ASSESSMENT_SECURITY_POLICY_VERSION, SETUP_INTENT_SECURITY_POLICY_VERSION, PREVIOUS_IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION, IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION].includes(b?.securityPolicyVersion); }
function hasItemisedExcessInvoiceTerms(version: string | undefined) {
  return version === PREVIOUS_EQUIPMENT_CLAIMS_LEGAL_VERSION || version === "2026-12-v37" || version === "2026-12-v38" || version === IMMEDIATE_CLAIM_LEGAL_VERSION;
}
/** Excess claims may only be invoiced under the explicit v36 or v37 consent text. */
export function allowsExcessInvoice(b:any) {
  if(!isImmediateClaimSecurityPolicy(b?.securityPolicyVersion))return false;
  return hasItemisedExcessInvoiceTerms(readAgreementSnapshot(b?.agreementSnapshot)?.version);
}
export function savedCardRentalValue(b: any) {
  if (!Array.isArray(b?.lineItems) || !b.lineItems.length || b.lineItems.some((line:any)=>!line)) throw Error("The retained equipment replacement value needs review.");
  const identified=b.lineItems.filter((line:any)=>line.lineInstanceId!==undefined).map((line:any)=>line.lineInstanceId);
  if(new Set(identified).size!==identified.length)throw Error("The retained equipment replacement value needs review.");
  const totalPence=b.lineItems.reduce((sum:number,line:any)=>{
    const value=replacementValueForLine(b.replacementValues,line);
    if(typeof value!=="number"||!Number.isSafeInteger(value)||value<0||!Number.isSafeInteger(line.qty)||line.qty<1)throw Error("The retained equipment replacement value needs review.");
    const linePence=value*line.qty;
    if(!Number.isSafeInteger(linePence)||!Number.isSafeInteger(sum+linePence))throw Error("The retained equipment replacement value needs review.");
    return sum+linePence;
  },0);
  return totalPence/100;
}
export function securityAmendmentTermsSnapshot(priorDeposit:number|undefined,deposit:number,priorLimit:number|undefined,limit:number|undefined,policy:string|undefined) {
 return JSON.stringify([priorDeposit,deposit,priorLimit,limit,policy]);
}

export function securityAmendmentConsentText(limit:number,deposit:number,priorLimit:number,priorDeposit:number,policy?:string) {
  if(policy===ASSESSMENT_SECURITY_POLICY_VERSION)return `I accept this equipment change and authorise the future card payments in the linked rental terms. Total refundable deposit £${deposit.toFixed(2)}, with £${(deposit-priorDeposit).toFixed(2)} extra due. `+assessmentConsentText(deposit);
  const permission=savedCardConsentText(limit,deposit).replace(`A refundable deposit of £${deposit.toFixed(2)} is included in today’s payment;`,`The total refundable deposit for this rental is £${deposit.toFixed(2)}; £${(deposit-priorDeposit).toFixed(2)} extra is due with this equipment update;`);
  return `I accept the proposed equipment change. This updates permission for the card currently saved for this rental; paying this equipment update with another card does not replace that saved card. The refundable deposit changes from £${priorDeposit.toFixed(2)} to £${deposit.toFixed(2)}, and the combined saved-card damage/late-fee limit changes from £${priorLimit.toFixed(2)} to £${limit.toFixed(2)}. `+permission;
}
export function assessmentConsentText(deposit:number){
 if(![0,20,50,100].includes(deposit))throw Error("Invalid refundable deposit");
 return `I agree to the linked rental terms and authorise DB Cinema Rentals to save my card through Stripe for future payments for evidenced damage, loss and late-return fees. A refundable deposit of £${deposit.toFixed(2)} is included today. Any retained deposit reduces the same assessment; unused deposit is refunded automatically to the original card after a return without issues. Later payments require an itemised notice and evidence with at least seven days for review and may be attempted within 30 days of return. Fair wear, pre-existing defects and loss attributable to DB are excluded. My bank may decline or require authentication; statutory and bank dispute rights remain unchanged.`;
}
function assertAssessmentConsent(b:any){
 const snapshot=readAgreementSnapshot(b.agreementSnapshot);
 const fail=()=>{throw Error("The retained future-payment consent is missing or inconsistent. No charge is permitted.")};
 const acceptedVersions=b.cancellationProtectionEnabled?["2026-10-v16",CANCELLATION_PROTECTION_LEGAL_VERSION]:["2026-10-v15",ASSESSMENT_DEPOSIT_LEGAL_VERSION];
 if(!snapshot || !acceptedVersions.includes(snapshot.version) || snapshot.acceptedAt!==b.agreementSignedAt || !b.laterChargeConsentAt || snapshot.signer!==b.agreementName || snapshot.particulars.securityPolicyVersion!==ASSESSMENT_SECURITY_POLICY_VERSION || snapshot.particulars.savedCardLimit!==0 || b.savedCardLimit!==0 || (b.depositHoldAmount??0)!==0)return fail();
 if((snapshot.particulars.securityWaiverReason??null)!==(b.securityWaiverReason??null) || b.securityWaiverReason && !["active_membership","encore","membership_checkout"].includes(b.securityWaiverReason))return fail();
 let deposit=snapshot.particulars.securityPayment;
 if(snapshot.particulars.savedCardConsent!==assessmentConsentText(deposit))return fail();
 const seen=new Set<string>();
 let expected=assessmentConsentText(deposit),lastAt=snapshot.acceptedAt;
 for(const r of b.securityAmendments??[]){
  if(!r.additionId || seen.has(r.additionId) || !Number.isSafeInteger(r.replacementValuePence) || r.replacementValuePence<0 || !Number.isSafeInteger(Math.round(r.depositAmount*100)) || !Number.isFinite(r.acceptedAt) || !r.accountId || r.accountId!==b.accountId || r.acceptedAt<lastAt || r.priorDeposit!==deposit || r.priorLimit!==0 || r.savedCardLimit!==0 || r.depositAmount!==Math.max(deposit,depositForBookingPolicy(b,r.replacementValuePence/100)) || (r.depositAmount>deposit && !(r.paymentIntentId || r.draftReplacement&&r.sessionId&&b.stripePaymentIntentId)))return fail();
  expected=securityAmendmentConsentText(0,r.depositAmount,0,deposit,ASSESSMENT_SECURITY_POLICY_VERSION);
  if(r.consentText!==expected)return fail();seen.add(r.additionId);deposit=r.depositAmount;lastAt=r.acceptedAt;
 }
 if(b.depositAmount!==deposit || b.savedCardConsentText!==expected)return fail();
 return 0;
}

export function assertSavedCardConsent(b:any) {
  if(b?.securityPolicyVersion===ASSESSMENT_SECURITY_POLICY_VERSION)return assertAssessmentConsent(b);
  if(b?.securityPolicyVersion===SETUP_INTENT_SECURITY_POLICY_VERSION||isImmediateClaimSecurityPolicy(b?.securityPolicyVersion)){
    const fail=()=>{throw Error("The retained SetupIntent saved-card consent is missing or inconsistent. No charge is permitted.")};
    const snapshot=readAgreementSnapshot(b.agreementSnapshot);
    if(!snapshot||!b.laterChargeConsentAt||!b.agreementSignedAt||snapshot.acceptedAt!==b.agreementSignedAt||snapshot.signer!==b.agreementName||snapshot.particulars.securityPolicyVersion!==b.securityPolicyVersion||(b.depositAmount??0)!==0||(b.depositHoldAmount??0)!==0||(b.securityAmendments??[]).length)return fail();
    const legalVersion=String(snapshot.version??"");
    const immediateClaim=isImmediateClaimSecurityPolicy(b.securityPolicyVersion),scaledImmediateClaim=isScaledImmediateClaimSecurityPolicy(b.securityPolicyVersion);
    const allowedImmediateLegalVersions=scaledImmediateClaim?SCALED_IMMEDIATE_CLAIM_LEGAL_VERSIONS:PREVIOUS_IMMEDIATE_CLAIM_LEGAL_VERSIONS;
    if(immediateClaim?!(allowedImmediateLegalVersions as readonly string[]).includes(legalVersion):!SETUP_INTENT_LEGAL_VERSIONS.includes(legalVersion))return fail();
    const limit=snapshot.particulars.savedCardLimit;
    if(typeof limit!=="number"||!Number.isSafeInteger(Math.round(limit*100))||limit<50)return fail();
    if(immediateClaim){
      if(scaledImmediateClaim){
        let expected:number;try{
          const originalValues=snapshot.particulars.replacementValues;
          expected=immediateClaimSecurityLimit(savedCardRentalValue(originalValues ? {lineItems:snapshot.particulars.lineItems,replacementValues:originalValues} : b));
          if(originalValues && immediateClaimSecurityLimit(savedCardRentalValue(b))>limit)return fail();
        }catch{return fail();}
        if(Math.round(expected*100)!==Math.round(limit*100))return fail();
      }else if(![50,100,200].includes(limit))return fail();
    }else if(![50,100,200].includes(limit))return fail();
    const consent=immediateClaim?immediateClaimConsentText(limit,legalVersion):setupIntentConsentText(limit);
    if(snapshot.particulars.savedCardConsent!==consent||b.savedCardLimit!==limit||b.savedCardConsentText!==consent)return fail();
    return limit;
  }
  const fail=()=>{throw Error("The retained saved-card payment consent is missing or inconsistent. No charge is permitted.")};
  if(!isSavedCardRental(b)||!Number.isFinite(b.savedCardLimit)||b.savedCardLimit<0) return fail();
  const snapshot=readAgreementSnapshot(b.agreementSnapshot),cashPolicy=b.securityPolicyVersion===REFUNDABLE_DEPOSIT_POLICY_VERSION;
  if(!snapshot||!b.laterChargeConsentAt||!b.agreementSignedAt||snapshot.acceptedAt!==b.agreementSignedAt||snapshot.signer!==b.agreementName||snapshot.particulars.securityPolicyVersion!==b.securityPolicyVersion||(b.depositHoldAmount??0)!==0)return fail();
  let limit:number=snapshot.particulars.savedCardLimit as number,deposit=cashPolicy?snapshot.particulars.securityPayment:0;
  if(typeof limit!=="number"||!Number.isFinite(limit)||limit<0||snapshot.particulars.savedCardConsent!==savedCardConsentText(limit,cashPolicy?deposit:undefined))return fail();
  const rows=b.securityAmendments??[];if(!cashPolicy&&rows.length)return fail();
  const seen=new Set();let lastAt=snapshot.acceptedAt;
  for(const r of rows){
    if(!r.additionId||seen.has(r.additionId)||!r.accountId||!Number.isSafeInteger(r.acceptedAt)||r.acceptedAt<=0||(b.accountId&&r.accountId!==b.accountId)||!Number.isSafeInteger(r.replacementValuePence)||r.replacementValuePence<0||r.acceptedAt<lastAt||r.priorDeposit!==deposit||r.priorLimit!==limit||r.depositAmount<deposit||r.savedCardLimit!==Math.max(limit,Math.round(r.replacementValuePence/10)/100)||r.consentText!==securityAmendmentConsentText(r.savedCardLimit,r.depositAmount,limit,deposit)||r.depositAmount!==Math.max(deposit,refundableDepositFor(r.replacementValuePence/100))||(r.depositAmount>deposit&&!(r.paymentIntentId||r.draftReplacement&&r.sessionId&&b.stripePaymentIntentId)))return fail();
    seen.add(r.additionId);deposit=r.depositAmount;limit=r.savedCardLimit;lastAt=r.acceptedAt;
  }
  if(cashPolicy&&savedCardChargeLimit(savedCardRentalValue(b))>limit)return fail();
  if(b.savedCardLimit!==limit||b.depositAmount!==deposit||b.savedCardConsentText!==(rows.length?rows[rows.length-1].consentText:savedCardConsentText(limit,cashPolicy?deposit:undefined)))return fail();
  return limit;
}
export function assertScaledEquipmentChangeConsent(b:any, replacementValue:number) {
  if(!isScaledImmediateClaimSecurityPolicy(b?.securityPolicyVersion))return;
  const limit=assertSavedCardConsent(b);
  const candidateLimit=immediateClaimSecurityLimit(replacementValue);
  const original=readAgreementSnapshot(b.agreementSnapshot)?.particulars.replacementValues;
  if(candidateLimit>limit || !original && candidateLimit!==limit)
    throw Error("The revised card permission requires separate renter consent.");
}
/** Cash retained is already collected; it consumes the combined allowance permanently. */
export function retainedDepositPence(b: any) {
  if (!hasCashDepositPolicy(b?.securityPolicyVersion)) return 0;
  const kept = b.depositKept ?? 0;
  const pence = Math.round(kept * 100);
  if (!Number.isFinite(kept) || kept < 0 || !Number.isSafeInteger(pence) || pence / 100 !== kept || kept > b.depositAmount || b.securityPolicyVersion!==ASSESSMENT_SECURITY_POLICY_VERSION && kept > b.savedCardLimit)
    throw Error("The recorded retained deposit requires review before further collection.");
  return pence;
}
export function retainedReturnSecurityPence(b: any) {
  const cashPence = retainedDepositPence(b);
  const capturedPence = b?.returnDecision?.capturedHoldDamagePence ?? 0;
  const keptPence = cashPence + capturedPence;
  if (!Number.isSafeInteger(capturedPence) || capturedPence < 0 || !Number.isSafeInteger(keptPence) ||
      capturedPence > 0 && (
        b.depositHoldCapturedForDamage !== capturedPence / 100 || !b.depositHoldRefundState ||
        !["captured","partially_refunded","refund_awaiting_approval","refund_failed"].includes(b.depositHoldStatus)
      ) ||
      b?.returnDecision && Number.isFinite(b.returnDecision.damageKept) && keptPence > Math.round(b.returnDecision.damageKept * 100))
    throw Error("The recorded retained security requires review before further collection.");
  return keptPence;
}
export function assertSavedCardCollection(b: any, now = Date.now()) {
  assertSavedCardConsent(b);
  retainedReturnSecurityPence(b);
  if (hasCashDepositPolicy(b.securityPolicyVersion) && b.depositAmount > 0 && !cashDepositSettlementConfirmed(b))
    throw Error("Finish the refundable deposit settlement before preparing or collecting a later card charge.");
  if (b.status !== "returned" || !Number.isSafeInteger(b.actualReturnedAt) || b.actualReturnedAt <= 0 || b.actualReturnedAt > now ||
      !Number.isSafeInteger(b.pickedUpAt) || b.pickedUpAt <= 0 || b.pickedUpAt > now || b.actualReturnedAt < b.pickedUpAt || b.cancellationDecision ||
      now > b.actualReturnedAt + SECURITY_COLLECTION_DAYS * 86400000)
    throw Error("Saved-card collection is only available within 30 days after this rental's recorded return.");
  if (b.savedCardStatus !== "saved" || !b.savedCardCustomerId || !b.savedCardPaymentMethodId)
    throw Error("A reusable card bound to this rental is required before collection.");
}
