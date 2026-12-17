/** Canonical security amounts, based on combined catalog replacement value. */
export type Protection = "verify" | "deposit";
export const SECURITY_POLICY_VERSION = "2026-10-saved-card-v1";
/** A separate immutable policy: never reinterpret an existing signed rental. */
export const REFUNDABLE_DEPOSIT_POLICY_VERSION = "2026-10-refundable-deposit-v1";
export const ASSESSMENT_SECURITY_POLICY_VERSION = "2026-10-refundable-assessment-v2";
export const CARD_HOLD_SECURITY_POLICY_VERSION = "2026-11-card-hold-v1";
export const SETUP_INTENT_SECURITY_POLICY_VERSION = "2026-11-setup-intent-v1";
/** Previous immediate-claim policy keeps its original flat £50/£100/£200 ceiling. */
export const PREVIOUS_IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION = "2026-11-immediate-claim-v2";
/** New rentals use the approved ceiling that scales above £4,000. */
export const IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION = "2026-11-immediate-claim-v3";
export function currentRentalSecurityPolicy(env: Record<string, string | undefined>) {
  if (env.SETUP_INTENT_SECURITY_POLICY_ENABLED === "true") return IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION;
  if (env.CARD_HOLD_SECURITY_POLICY_ENABLED === "true") return CARD_HOLD_SECURITY_POLICY_VERSION;
  if (env.ASSESSMENT_SECURITY_POLICY_ENABLED === "true") return ASSESSMENT_SECURITY_POLICY_VERSION;
  if (env.REFUNDABLE_DEPOSIT_POLICY_ENABLED === "true") return REFUNDABLE_DEPOSIT_POLICY_VERSION;
  // An explicit false is an operational rollback to the original saved-card
  // terms. With no override, new rentals use the currently approved v3 terms.
  return env.SETUP_INTENT_SECURITY_POLICY_ENABLED === "false" ? SECURITY_POLICY_VERSION : IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION;
}
export function hasCashDepositPolicy(version?:string|null){return version===REFUNDABLE_DEPOSIT_POLICY_VERSION || version===ASSESSMENT_SECURITY_POLICY_VERSION;}
export function isCardHoldSecurityPolicy(version?:string|null){return version===CARD_HOLD_SECURITY_POLICY_VERSION;}
export function isSetupIntentSecurityPolicy(version?:string|null){return version===SETUP_INTENT_SECURITY_POLICY_VERSION||version===PREVIOUS_IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION||version===IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION;}
export function isImmediateClaimSecurityPolicy(version?:string|null){return version===PREVIOUS_IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION||version===IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION;}
export function isScaledImmediateClaimSecurityPolicy(version?:string|null){return version===IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION;}
export function assessmentDepositFor(value:number){return refundableDepositFor(value) || 20;}
export function cardLimitForPolicy(version:string|undefined,value:number){
  if(version===ASSESSMENT_SECURITY_POLICY_VERSION || isCardHoldSecurityPolicy(version)) return 0;
  if(isScaledImmediateClaimSecurityPolicy(version)) return immediateClaimSecurityLimit(value);
  if(isImmediateClaimSecurityPolicy(version)) return setupIntentSecurityLimit(value);
  if(version===SETUP_INTENT_SECURITY_POLICY_VERSION) return setupIntentSecurityLimit(value);
  return savedCardChargeLimit(value);
}
export function depositForBookingPolicy(b:any,value:number){
 if(b.securityPolicyVersion===ASSESSMENT_SECURITY_POLICY_VERSION)return ["active_membership","encore"].includes(b.securityWaiverReason??"") ? 0 : assessmentDepositFor(value);
 return refundableDepositFor(value);
}
export function refundableDepositFor(replacementSum: number) {
  if (!Number.isFinite(replacementSum) || replacementSum < 0 || !Number.isSafeInteger(Math.round(replacementSum * 100)))
    throw Error("Invalid equipment replacement value.");
  const valuePence=Math.round(replacementSum*100);
  return valuePence < 100000 ? 0 : valuePence < 400000 ? 50 : 100;
}

export function cardHoldFor(replacementSum: number) {
  if (!Number.isFinite(replacementSum) || replacementSum < 0 || !Number.isSafeInteger(Math.round(replacementSum * 100)))
    throw Error("Invalid equipment replacement value.");
  const valuePence = Math.round(replacementSum * 100);
  return valuePence < 100000 ? 50 : valuePence < 400000 ? 100 : 200;
}

export function setupIntentSecurityLimit(replacementSum: number) {
  return cardHoldFor(replacementSum);
}

/** Current immediate-claim ceiling: £50 below £1k, £100 below £4k, then £200 plus £100 per additional £1,000, scaled continuously to the penny. */
export function immediateClaimSecurityLimit(replacementSum: number) {
  if (!Number.isFinite(replacementSum) || replacementSum < 0 || !Number.isSafeInteger(Math.round(replacementSum * 100)))
    throw Error("Invalid equipment replacement value.");
  const valuePence = Math.round(replacementSum * 100);
  if (valuePence < 100_000) return 50;
  if (valuePence < 400_000) return 100;
  const limitPence = 20_000 + Math.round((valuePence - 400_000) / 10);
  return limitPence / 100;
}

export const LEGACY_TEN_PERCENT_HOLD_POLICY = "2026-10-ten-percent-hold-v2";
/** An agreed collection ceiling, not a bank authorisation or reserved balance. */
export function savedCardChargeLimit(replacementSum: number) {
  if (!Number.isFinite(replacementSum) || replacementSum < 0) throw Error("Invalid equipment replacement value.");
  return Math.round(replacementSum * 10) / 100;
}

/** Retain the agreed security policy for additions to older bookings. */
export function legacyDepositFor(protection: Protection, replacementSum: number): number {
  return protection === "deposit" ? replacementSum : Math.max(50, Math.min(200, Math.round(replacementSum * 0.05)));
}

export function valueBandSecurity(protection: Protection, replacementSum: number) {
  if (!Number.isFinite(replacementSum) || replacementSum < 0) throw Error("Invalid equipment replacement value.");
  if (replacementSum < 300) return { deposit: 100, hold: 0 };
  if (replacementSum < 1000) return { deposit: 100, hold: 100 };
  const hold = legacyDepositFor(protection, replacementSum);
  return { deposit: Math.round(hold * 50) / 100, hold };
}

/** Standard card authorisations are 10% of authoritative equipment value.
 * The optional full-value choice and separate upfront payments keep their prior rules. */
function tenPercentHoldSecurity(protection: Protection, replacementSum: number) {
  const previous = valueBandSecurity("verify", replacementSum);
  if (protection === "deposit" && replacementSum >= 1000) return valueBandSecurity("deposit", replacementSum);
  return { deposit: previous.deposit, hold: Math.round(replacementSum * 10) / 100 };
}

export function rentalSecurity(_protection: Protection, replacementSum: number) {
  savedCardChargeLimit(replacementSum);
  return { deposit: 0, hold: 0 };
}

export function securityForPolicy(version: string | undefined, protection: Protection, value: number) {
  if (isSetupIntentSecurityPolicy(version)) return { deposit: 0, hold: 0 };
  if (version === CARD_HOLD_SECURITY_POLICY_VERSION) return { deposit: 0, hold: cardHoldFor(value) };
  if (version === ASSESSMENT_SECURITY_POLICY_VERSION) return { deposit:assessmentDepositFor(value),hold:0 };
  if (version === REFUNDABLE_DEPOSIT_POLICY_VERSION) return { deposit: refundableDepositFor(value), hold: 0 };
  if (version === SECURITY_POLICY_VERSION) return rentalSecurity(protection, value);
  if (version === LEGACY_TEN_PERCENT_HOLD_POLICY) return tenPercentHoldSecurity(protection, value);
  if (version === "2026-10-value-bands-v1") return valueBandSecurity(protection, value);
  const hold = legacyDepositFor(protection, value);
  return { hold, deposit: Math.round(hold * 50) / 100 };
}

export const depositFor = (protection: Protection, replacementSum: number) => rentalSecurity(protection, replacementSum).hold;
export const depositChargeFor = (protection: Protection, replacementSum: number) => rentalSecurity(protection, replacementSum).deposit;
export const smallDamageHold = (replacementSum: number) => depositFor("verify", replacementSum);
