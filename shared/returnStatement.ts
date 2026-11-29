import {ASSESSMENT_SECURITY_POLICY_VERSION, CARD_HOLD_SECURITY_POLICY_VERSION, isSetupIntentSecurityPolicy, isImmediateClaimSecurityPolicy} from "./rentalSecurity";
import {rentalEmail} from "./rentalEmail";
import type { InspectionInput, InspectionItem } from "./returnInspection";
export type ReturnStatementData = {
  inspection?: (InspectionInput & InspectionItem)[];
  number: string; issuedAt: number; actualReturnedAt: number;
  agreedReturnTime?: string;
  supplierName: string; supplierAddress?: string;
  pickupDetailsVisible?: boolean;
  customerName?: string; customerEmail: string; billingAddress?: string;
  lineItems: { title: string; start: number; end: number; qty: number; lineTotal: number; returnTime?: string }[];
  subtotal: number; discount: number; deliveryFee: number; sameDayFee?: number; creditApplied: number;
  checkoutPaid: number; rentalRefunded?: number; securityPaid: number; securityRefunded: number;
  holdStatus?: string; holdAmount?: number; damageTotal: number; damageFromHold: number; damageNote?: string;
  securityPolicyVersion?: string; savedCardLimit?: number; damageAssessed?: number;
  depositRefundState?: string; securityRefundedConfirmed?: number;
  lateAssessed: number; lateWaived: number; lateClaimReason?: string;
  lateBreakdown: { title: string; days: number; dailyRate: number; amount: number }[];
};
const amount = (value: number) => `£${value.toFixed(2)}`;
const esc = (value: string) => value.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
/** The same escaped content is used for the pre-confirmation review and issued email. */
export function returnStatementEmail(s: ReturnStatementData, draft = false, url="https://dbcinemarentals.com/account#invoices", evidenceUrl?: string) {
  const lines = s.lineItems.map(line => `<li>${esc(line.title)} × ${line.qty}: ${amount(line.lineTotal)}${line.returnTime ? ` · return ${new Date(line.end).toISOString().slice(0, 10)} at ${esc(line.returnTime)} London time` : ""}</li>`).join("");
  const inspection = s.inspection?.length ? `<h3>Equipment inspection</h3><ul>${s.inspection.map(item => `<li>${esc(item.title)}: ${item.condition === "good" ? "Good condition" : `Issue found — ${esc(item.details)}${item.openCase ? draft ? " (damage case selected for review)" : " (damage case opened)" : ""}`}</li>`).join("")}</ul>` : "";
  const damageDetail = s.damageNote ? `<p>Deduction evidence and calculation: ${esc(s.damageNote)}</p>` : "";
  const immediateClaim=isImmediateClaimSecurityPolicy(s.securityPolicyVersion);
  const sameDayFee=(s.sameDayFee??0)>0?`; same-day booking fee ${amount(s.sameDayFee!)}`:"";
  const late = s.lateAssessed > 0 ? `<p><b>Separate late rental time assessed: ${amount(s.lateAssessed)}.</b>${s.lateClaimReason ? ` Reason: ${esc(s.lateClaimReason)}.` : ""} ${immediateClaim?"An itemised notice will be sent before one immediate saved-card attempt; your bank may decline it or require authentication.":"This is not yet collected. An itemised notice and seven-day dispute period follow separately."}</p>` : s.lateWaived > 0 ? `<p>Late rental time of ${amount(s.lateWaived)} ${draft ? "will be" : "was"} waived.</p>` : "";
  const cash=s.securityPaid>0&&s.savedCardLimit!==undefined;
  const refundLabel=draft?"proposed refund":s.depositRefundState==="pending"?"refund requested, processing":s.depositRefundState==="succeeded"?"refund processed by Stripe":s.depositRefundState==="awaiting_approval"?"refund awaiting approval":s.depositRefundState?"refund needs review":"refund issued";
  const setupIntent=isSetupIntentSecurityPolicy(s.securityPolicyVersion);
  const cardHold=s.securityPolicyVersion===CARD_HOLD_SECURITY_POLICY_VERSION;
  const holdOutcome=s.holdStatus==="released"?"cancelled without a charge; your bank controls when the available balance is restored":s.holdStatus==="captured"?`captured for the documented claim (${amount(s.damageFromHold)})`:s.holdStatus==="held"?"still active; contact us if it remains after your bank’s release window":`status ${s.holdStatus??"not recorded"}`;
  const security=immediateClaim?`No deposit or card hold was taken. The saved-card future-claim ceiling is ${amount(s.savedCardLimit??0)}. It applies only to permitted, evidenced claims in your agreement; an on-time return without a reported issue is not automatically charged. For a permitted claim, an authorised team member sends itemised notice before one immediate attempt within 30 days after return. Your bank may decline it or require authentication; your query and dispute rights remain unchanged.`:setupIntent?`No deposit or card hold was taken. The saved-card future-claim ceiling is ${amount(s.savedCardLimit??0)}. It applies only to permitted, evidenced claims in your agreement; an on-time return without a reported issue is not automatically charged. Any claim needs an itemised notice, at least seven days to query or dispute, and collection attempted within 30 days after return.`:cardHold?(s.holdAmount??0)>0?`Temporary card authorisation hold: ${amount(s.holdAmount!)}; ${holdOutcome}. This authorisation is not a payment or refund. Any captured amount requires the reason and evidence recorded for this return.`:"No card hold was due under the accepted quote.":s.securityPolicyVersion===ASSESSMENT_SECURITY_POLICY_VERSION?`Refundable deposit paid ${amount(s.securityPaid)}; ${refundLabel} ${amount(s.securityRefunded)}. Retained deposit ${amount(s.damageTotal)} is deducted from the same evidenced assessment. Any further damage, loss or late-fee payment needs an itemised notice and separate approval.`:cash?`Refundable deposit paid ${amount(s.securityPaid)}; ${refundLabel} ${amount(s.securityRefunded)}. Deposit retained ${amount(s.damageTotal)} for the documented assessment ${amount(s.damageAssessed??0)}. ${s.securityRefundedConfirmed!==undefined?`Refunds confirmed by Stripe ${amount(s.securityRefundedConfirmed)}. `:""}Combined saved-card limit ${amount(s.savedCardLimit!)}; retained cash reduces the same assessed loss and leaves ${amount(Math.max(0,s.savedCardLimit!-s.damageTotal))} available for later damage/late-fee collection, subject to notice and separate approval.`:s.savedCardLimit!==undefined?`No security payment or card hold was taken. Documented damage/loss assessed ${amount(s.damageAssessed??0)} has not been collected by this return. The combined saved-card collection limit is ${amount(s.savedCardLimit)}; any collection needs an itemised notice and separate admin action.`:`Refundable security payment paid ${amount(s.securityPaid)}; ${draft?"expected refund":s.depositRefundState?refundLabel:"refunded"} ${amount(s.securityRefunded)}. Documented damage/loss ${draft?"to retain":"retained"} ${amount(s.damageTotal)}, including ${amount(s.damageFromHold)} from the authorised hold.`;
  const holdRelease=!setupIntent&&!cardHold&&s.holdStatus==="released"?"<p>Any unused card authorisation holds for this rental have been released. They were not charges or refunds; your bank or card issuer controls when they disappear from pending transactions.</p>":"";
  const bankTiming=!draft&&s.securityRefunded>0&&["pending","succeeded"].includes(s.depositRefundState??"")?"<p>The refund goes to the original payment method. It may take 5–10 business days to appear, depending on your bank.</p>":"";
  let evidence = "";
  if (evidenceUrl) {
    try {
      const parsed = new URL(evidenceUrl);
      if (parsed.protocol === "https:" && !parsed.username && !parsed.password) {
        evidence = `<div style="margin:20px 0;padding:16px 18px;border:1px solid #d9d2c8;border-radius:8px;background:#f4f1eb"><p style="margin:0 0 6px;font-weight:700;color:#191817">Damage evidence</p><p style="margin:0 0 12px">View the photos recorded for this return. The private link expires after 30 days and asks you to confirm the email used for the rental.</p><a href="${esc(parsed.toString())}" style="display:inline-block;padding:10px 14px;border-radius:5px;background:#171817;color:#ffffff;text-decoration:none;font-weight:600">View damage evidence</a></div>`;
      }
    } catch { /* An invalid evidence URL is never included in customer mail. */ }
  }
  return { to: s.customerEmail, subject: `Db Cinema return statement ${s.number}`,
    html: rentalEmail({title:draft?"Draft rental return statement":"Your rental return statement",preview:draft?"Review the proposed return settlement before confirming.":"Your inspection and return settlement are ready.",url,button:"View return statement",body:`<p>${draft ? "Preview only: this review does not execute refunds, captures, case creation or email delivery. The following totals depend on successful settlement." : "Your itemised PDF return statement is attached."} Db Cinema Rentals is not VAT registered, so this is not a VAT invoice.</p><ul>${lines}</ul>${inspection}<p>Rental subtotal ${amount(s.subtotal)}; discount −${amount(s.discount)}; delivery ${amount(s.deliveryFee)}${sameDayFee}; store credit used −${amount(s.creditApplied)}.</p><p>Confirmed rental payment refunds ${amount(s.rentalRefunded ?? 0)}. ${security}</p>${holdRelease}${bankTiming}${damageDetail}${late}${evidence}<p>If any return detail is wrong, reply to this email.</p>`}) };
}
