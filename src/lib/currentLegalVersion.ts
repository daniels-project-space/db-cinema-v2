import {ConvexHttpClient} from "convex/browser";
import {api} from "@cvx/_generated/api";
import { legalVersionForPolicy, type LegalPolicyFlags } from "../../shared/legalVersioning";
import { ASSESSMENT_SECURITY_POLICY_VERSION, CARD_HOLD_SECURITY_POLICY_VERSION, currentRentalSecurityPolicy, isSetupIntentSecurityPolicy, REFUNDABLE_DEPOSIT_POLICY_VERSION } from "../../shared/rentalSecurity";
export { legalVersionForPolicy } from "../../shared/legalVersioning";

function configuredPolicyFlags(): LegalPolicyFlags {
 const securityPolicyVersion=currentRentalSecurityPolicy(process.env);
 const assessmentSecurityEnabled=securityPolicyVersion===ASSESSMENT_SECURITY_POLICY_VERSION;
 return {
  setupIntentSecurityEnabled:isSetupIntentSecurityPolicy(securityPolicyVersion),
  cardHoldSecurityEnabled:securityPolicyVersion===CARD_HOLD_SECURITY_POLICY_VERSION,
  assessmentSecurityEnabled,
  cancellationProtectionEnabled:process.env.CANCELLATION_PROTECTION_POLICY_ENABLED==="true"&&assessmentSecurityEnabled,
  refundableDepositEnabled:assessmentSecurityEnabled||securityPolicyVersion===REFUNDABLE_DEPOSIT_POLICY_VERSION,
 };
}

/** Public wording follows the source checkout gate; accepted versions stay archived. */
export async function currentLegalVersion(){
 const fallback=legalVersionForPolicy(configuredPolicyFlags());
 const url=process.env.NEXT_PUBLIC_CONVEX_URL;if(!url)return fallback;
 try{return legalVersionForPolicy(await new ConvexHttpClient(url,{fetch:(input,init)=>fetch(input,{...init,...(process.env.NEXT_PHASE==="phase-production-build"?{cache:"force-cache"}:{})})}).query(api.settings.get,{}))}catch{return fallback}
}
