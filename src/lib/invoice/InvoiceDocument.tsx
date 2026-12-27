import { Document, Page, Text, View, StyleSheet } from "@react-pdf/renderer";
import { CONTACT_EMAIL } from "../site";
import type { AgreementSnapshot } from "../../../shared/rentalAgreement";
import { invoiceDeliveryLineItemLabel } from "../../../shared/rentalDeliveryQuote";
import type { InspectionInput, InspectionItem } from "../../../shared/returnInspection";
import { isCardHoldSecurityPolicy, isSetupIntentSecurityPolicy, isImmediateClaimSecurityPolicy } from "../../../shared/rentalSecurity";
import { TRAFALGAR_PICKUP_ADDRESS, TRAFALGAR_PICKUP_INSTRUCTIONS } from "../../../convex/lib/pickupLocation";

export type InvoiceData = {
  number: string;
  issuedAt: number;
  supplierName?: string;
  supplierAddress?: string;
  pickupDetailsVisible?: boolean;
  status: string;
  customerName: string | null;
  customerPhone?: string | null;
  billingAddress?: string | null;
  productionBilling?: {
    companyName: string;
    billingAddress: string;
    poNumber: string;
    vatNumber?: string;
    accountsEmail?: string;
  } | null;
  email: string | null;
  fulfilment: "pickup" | "delivery";
  deliveryLegs?: "one_way" | "round_trip" | null;
  address: string | null;
  currency: string;
  lineItems: { title: string; start: number; end: number; qty: number; lineTotal: number; returnTime?: string }[];
  subtotal: number;
  discount: number;
  deliveryFee: number;
  sameDayFee?: number;
  creditApplied: number;
  membershipCreditApplied?: number;
  depositAmount: number;
  total: number;
  promoCode: string | null;
  agreementSnapshot?: AgreementSnapshot | null;
  acceptedAgreementEvidence?: {name:string|null;signedAt:number|null;documents:{kind:string;version:string}[]};
  returnStatement?: ReturnStatementData | null;
  assessmentPayments?: {id:string;kind:string;reason:string;itemTitle?:string;itemDetails?:string;amount:number;paid:number;refunded:number;state?:string;evidence?:{name:string}[]}[];
  assessmentClaims?: {id:string;kind:string;reason:string;itemTitle?:string;itemDetails?:string;amount:number;paid:number;refunded:number;state?:string;evidence?:{name:string}[]}[];
  rentalRefunds?:{reference:string;amount:number;status:string;reason:string;itemTitle?:string}[];
  cancellationRefund?:number;accountCreditIssued?:number;accountCreditBonus?:number;
};

import { returnCashRetained, type ReturnStatementData } from "../../../shared/returnStatement";
export type { ReturnStatementData } from "../../../shared/returnStatement";

const gbp = (n: number) => `£${(Math.round(n * 100) / 100).toLocaleString("en-GB", { minimumFractionDigits: 2 })}`;
const COMPANY_NAME = "DB CINEMA RENTALS LTD";
const COMPANY_ADDRESS = TRAFALGAR_PICKUP_ADDRESS.split(", ");
const d = (ms: number) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" }).format(new Date(ms));
const dateTime = (ms: number) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/London" }).format(new Date(ms));

const C = { ink: "#1a1a1a", muted: "#6b6b6b", line: "#e6e6e6", accent: "#e0992f", soft: "#faf6ef" };

const s = StyleSheet.create({
  page: { paddingTop: 48, paddingBottom: 56, paddingHorizontal: 48, fontSize: 10, color: C.ink, fontFamily: "Helvetica" },
  topbar: { height: 4, backgroundColor: C.accent, marginBottom: 24, borderRadius: 2 },
  headRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  brand: { fontSize: 18, fontFamily: "Helvetica-Bold", letterSpacing: 1 },
  brandSub: { fontSize: 8, color: C.muted, marginTop: 2, letterSpacing: 2 },
  docTitle: { fontSize: 20, fontFamily: "Helvetica-Bold", color: C.accent, textAlign: "right" },
  meta: { fontSize: 9, color: C.muted, textAlign: "right", marginTop: 4 },
  section: { marginTop: 26 },
  label: { fontSize: 8, color: C.muted, letterSpacing: 1, marginBottom: 4, textTransform: "uppercase" },
  billRow: { flexDirection: "row", justifyContent: "space-between" },
  col: { width: "48%" },
  strong: { fontFamily: "Helvetica-Bold" },
  tHead: { flexDirection: "row", backgroundColor: C.soft, paddingVertical: 7, paddingHorizontal: 8, marginTop: 22, borderRadius: 3 },
  tRow: { flexDirection: "row", paddingVertical: 8, paddingHorizontal: 8, borderBottomWidth: 1, borderBottomColor: C.line },
  cItem: { width: "46%", paddingRight: 10 },
  cDates: { width: "30%", paddingRight: 6, color: C.muted },
  cQty: { width: "10%", textAlign: "center", color: C.muted },
  cAmt: { width: "14%", textAlign: "right" },
  totals: { marginTop: 18, marginLeft: "auto", width: "46%" },
  totLabel:{maxWidth:"75%",flexShrink:1},
  totValue:{flexShrink:0,textAlign:"right"},
  totRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 3 },
  grand: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 8, marginTop: 4, borderTopWidth: 2, borderTopColor: C.ink },
  grandTxt: { fontSize: 13, fontFamily: "Helvetica-Bold" },
  note: { marginTop: 10, fontSize: 8, color: C.muted },
  footer: { position: "absolute", bottom: 32, left: 48, right: 48, borderTopWidth: 1, borderTopColor: C.line, paddingTop: 10, fontSize: 8, color: C.muted, textAlign: "center" },
});

export function InvoiceDocument({ data }: { data: InvoiceData }) {
  return (
    <Document title={`DB Cinema Rentals Invoice ${data.number}`}>
      <Page size="A4" style={s.page}>
        <View style={s.topbar} />
        <View style={s.headRow}>
          <View>
            <Text style={s.brand}>DB CINEMA</Text>
            <Text style={s.brandSub}>RENTALS · LONDON</Text>
          </View>
          <View>
            <Text style={s.docTitle}>INVOICE</Text>
            <Text style={s.meta}>Invoice no. {data.number}</Text>
            <Text style={s.meta}>Issued {d(data.issuedAt)}</Text>
            <Text style={s.meta}>Payment received</Text>
          </View>
        </View>

        <View style={s.section}>
          <View style={s.billRow}>
            <View style={s.col}>
              <Text style={s.label}>Billed to</Text>
              {data.customerName ? <Text style={s.strong}>{data.customerName}</Text> : null}
              {data.email ? <Text>{data.email}</Text> : null}
              {data.customerPhone ? <Text>{data.customerPhone}</Text> : null}
              {data.billingAddress ? <Text>{data.billingAddress}</Text> : null}
              {data.productionBilling ? <>
                <Text style={s.strong}>{data.productionBilling.companyName}</Text>
                <Text>{data.productionBilling.billingAddress}</Text>
                <Text>PO reference: {data.productionBilling.poNumber}</Text>
                {data.productionBilling.vatNumber ? <Text>VAT number: {data.productionBilling.vatNumber}</Text> : null}
                {data.productionBilling.accountsEmail ? <Text>{data.productionBilling.accountsEmail}</Text> : null}
              </> : null}
            </View>
            <View style={s.col}>
              <Text style={s.label}>Supplier</Text>
              <Text style={s.strong}>{COMPANY_NAME}</Text>
              {data.pickupDetailsVisible ? COMPANY_ADDRESS.map((line) => <Text key={line}>{line}</Text>) : null}
              <Text>{CONTACT_EMAIL}</Text>
            </View>
          </View>
          <View style={{ marginTop: 14 }}>
            <Text style={s.label}>Fulfilment</Text>
            {data.fulfilment === "delivery" ? <Text>Delivery · {data.address ?? "Address confirmed separately"}</Text> : data.pickupDetailsVisible ? <>
              <Text>Collection · {TRAFALGAR_PICKUP_ADDRESS}</Text>
              <Text style={s.note}>{TRAFALGAR_PICKUP_INSTRUCTIONS}</Text>
            </> : <Text>Collection · Trafalgar Square, London</Text>}
          </View>
        </View>

        <View style={s.tHead}>
          <Text style={[s.cItem, s.strong]}>Item</Text>
          <Text style={[s.cDates, s.strong]}>Dates</Text>
          <Text style={[s.cQty, s.strong]}>Qty</Text>
          <Text style={[s.cAmt, s.strong]}>Amount</Text>
        </View>
        {data.lineItems.map((li, i) => (
          <View style={s.tRow} key={i}>
            <Text style={s.cItem}>{li.title}</Text>
            <Text style={s.cDates}>{d(li.start)} – {d(li.end)}{li.returnTime ? `\nReturn ${li.returnTime} London` : ""}</Text>
            <Text style={s.cQty}>{li.qty}</Text>
            <Text style={s.cAmt}>{gbp(li.lineTotal)}</Text>
          </View>
        ))}

        <View style={s.totals}>
          <View style={s.totRow}><Text style={{ color: C.muted }}>Subtotal</Text><Text style={s.totValue}>{gbp(data.subtotal)}</Text></View>
          {data.discount > 0 ? (
            <View style={s.totRow}><Text style={{ color: C.muted }}>Discount{data.promoCode ? ` (${data.promoCode})` : ""}</Text><Text style={s.totValue}>−{gbp(data.discount)}</Text></View>
          ) : null}
          {data.creditApplied > 0 ? (
            <View style={s.totRow}><Text style={{ color: C.muted }}>Store credit</Text><Text style={s.totValue}>−{gbp(data.creditApplied)}</Text></View>
          ) : null}
          {data.deliveryFee > 0 ? (
            <View style={s.totRow}><Text style={{ color: C.muted }}>{invoiceDeliveryLineItemLabel(data)}</Text><Text style={s.totValue}>{gbp(data.deliveryFee)}</Text></View>
          ) : null}
          {(data.sameDayFee ?? 0) > 0 ? <View style={s.totRow}><Text style={{ color: C.muted }}>Same-day booking fee</Text><Text style={s.totValue}>{gbp(data.sameDayFee!)}</Text></View> : null}
          {!!data.membershipCreditApplied && <Text style={s.note}>Store credit above includes {gbp(data.membershipCreditApplied)} from the first paid membership month. The subscription fee is itemised separately by Stripe.</Text>}
          <View style={s.grand}><Text style={s.grandTxt}>Total paid</Text><Text style={s.grandTxt}>{gbp(data.total)}</Text></View>
          {data.depositAmount > 0 ? (
            <Text style={s.note}>Includes {gbp(data.depositAmount)} refundable deposit, returned after the gear is back in good condition.</Text>
          ) : null}
          {data.rentalRefunds?.map(refund => <View key={refund.reference} style={s.totRow}>
            <View style={{flex:1}}>
              <Text>{refund.status === "succeeded" ? "Confirmed rental refund" : `Rental refund · ${refund.status}`} · {refund.reference}</Text>
              {refund.itemTitle && <Text style={s.note}>Item: {refund.itemTitle}</Text>}
              <Text style={s.note}>Reason: {refund.reason}</Text>
            </View>
            <Text style={s.totValue}>{refund.status === "succeeded" ? "−" : ""}{gbp(refund.amount)}</Text>
          </View>)}
          {(data.cancellationRefund??0)>0&&<View style={s.totRow}><Text style={s.totLabel}>Cancellation card refund</Text><Text style={s.totValue}>{gbp(data.cancellationRefund!)}</Text></View>}
          {(data.accountCreditIssued??0)>0&&<View style={s.totRow}><Text style={s.totLabel}>Account credit issued · see credit receipts</Text><Text style={s.totValue}>{gbp(data.accountCreditIssued!)}</Text></View>}
          {(data.accountCreditBonus??0)>0&&<View style={s.totRow}><Text style={s.totLabel}>30% bonus included in that credit</Text><Text style={s.totValue}>{gbp(data.accountCreditBonus!)}</Text></View>}
          <Text style={s.note}>{COMPANY_NAME} is not VAT registered. No VAT is charged.</Text>
        </View>

        <Text style={s.footer}>
          {COMPANY_NAME} · dbcinemarentals.com · {CONTACT_EMAIL}{"\n"}
          Paid rental invoice · Thank you for renting with us.
        </Text>
      </Page>
    </Document>
  );
}

export function AssessmentStatementDocument({ data, assessment }: { data: InvoiceData; assessment: { id: string; kind: string; reason: string; itemTitle?:string;itemDetails?:string;amount?:number; paid: number; refunded: number; state?:string;evidence?:{name:string}[] } }) {
  const paid=assessment.state==="paid"||assessment.state===undefined;
  const amount=paid?assessment.paid:(assessment.amount??assessment.paid);
  return <Document title={`DB Cinema ${paid?"assessment statement":"claim invoice"} ${data.number}`}>
    <Page size="A4" style={s.page}>
      <View style={s.topbar}/><View style={s.headRow}><View><Text style={s.brand}>DB CINEMA</Text><Text style={s.brandSub}>RENTALS · LONDON</Text></View><View><Text style={s.docTitle}>{paid?"ASSESSMENT":"CLAIM INVOICE"}</Text><Text style={s.meta}>Rental {data.number}</Text><Text style={s.meta}>Assessment {assessment.id.slice(-8).toUpperCase()}</Text></View></View>
      <View style={s.section}><Text style={s.label}>Customer</Text>{data.customerName&&<Text style={s.strong}>{data.customerName}</Text>}{data.email&&<Text>{data.email}</Text>}{data.customerPhone&&<Text>{data.customerPhone}</Text>}{data.billingAddress&&<Text>{data.billingAddress}</Text>}<Text style={s.label}>Supplier</Text><Text style={s.strong}>{COMPANY_NAME}</Text>{data.pickupDetailsVisible?COMPANY_ADDRESS.map(line=><Text key={line}>{line}</Text>):null}<Text>{CONTACT_EMAIL}</Text></View>
      <View style={s.section}><Text style={s.label}>{assessment.kind === "late" ? "Late-return assessment" : "Damage or loss assessment"}</Text>{assessment.itemTitle&&<Text style={s.strong}>Affected item · {assessment.itemTitle}</Text>}{assessment.itemDetails&&<Text style={{marginTop:4,color:C.muted}}>Inspection · {assessment.itemDetails}</Text>}<Text style={{marginTop:6}}>{assessment.reason}</Text></View>
      {assessment.evidence?.length ? <View style={s.section}><Text style={s.label}>Supporting evidence attached</Text>{assessment.evidence.map((file,index)=><Text key={`${file.name}-${index}`}>{file.name}</Text>)}</View> : null}
      <View style={s.totals}><View style={s.totRow}><Text>{paid?"Separate card payment confirmed":"Proposed itemised claim · not yet collected"}</Text><Text>{gbp(amount)}</Text></View>{assessment.refunded>0&&<View style={s.totRow}><Text>Confirmed refund</Text><Text>−{gbp(assessment.refunded)}</Text></View>}<View style={s.grand}><Text style={s.grandTxt}>{paid?"Net assessment payment":"Current amount paid"}</Text><Text style={s.grandTxt}>{gbp(paid?Math.max(0,assessment.paid-assessment.refunded):0)}</Text></View><Text style={s.note}>{paid?"This is a separate assessment payment, not a deposit or card hold. It does not replace the original rental invoice.":"This statement records the proposed claim amount before any card attempt. No payment is confirmed by this document."} DB Cinema Rentals Ltd is not VAT registered.</Text></View>
    </Page>
  </Document>;
}

const sStyle=StyleSheet.create({page:{padding:40,fontSize:9,lineHeight:1.5,fontFamily:"Helvetica"},heading:{fontSize:16,marginBottom:15},space:{marginTop:10},strong:{fontFamily:"Helvetica-Bold"}});

export function ReturnStatementDocument({ data, draft = false }: { data: ReturnStatementData; draft?: boolean }) {
  const setupIntentPolicy = isSetupIntentSecurityPolicy(data.securityPolicyVersion);
  const cardHoldPolicy = isCardHoldSecurityPolicy(data.securityPolicyVersion);
  const immediateClaimPolicy = isImmediateClaimSecurityPolicy(data.securityPolicyVersion);
  const rentalGross = data.subtotal - data.discount + data.deliveryFee + (data.sameDayFee ?? 0);
  const damageFromPayment = returnCashRetained(data);
  const holdRefund = data.holdRefundAmount ?? 0;
  const hasCapturedHold = data.damageFromHold > 0 || holdRefund > 0;
  const hasHoldHistory = hasCapturedHold || (data.holdAmount ?? 0) > 0 || data.holdStatus === "released";
  const holdRefundPending = !draft && holdRefund > 0 && data.holdRefundState !== "succeeded";
  const holdRefundLabel = draft ? "Expected captured-hold refund" :
    data.holdRefundState === "succeeded" ? "Captured-hold refund complete" :
    data.holdRefundState === "awaiting_approval" ? "Captured-hold refund awaiting approval" :
    data.holdRefundState === "pending" || data.holdRefundState === "processing" ? "Captured-hold refund processing" :
    "Captured-hold refund needs review";
  const depositRefund = draft || !data.depositRefundState ? data.securityRefunded : data.securityRefundedConfirmed ?? 0;
  const confirmedProviderRefund = !draft && ((data.securityRefundedConfirmed ?? 0) > 0 ||
    (holdRefund > 0 && data.holdRefundState === "succeeded"));
  const showCashSettlement = !cardHoldPolicy && (!setupIntentPolicy || data.securityPaid > 0);
  const cashRefundRemaining = !draft && data.depositRefundState
    ? Math.max(0, data.securityRefunded - (data.securityRefundedConfirmed ?? 0)) : 0;
  const netDepositRefund = holdRefundPending ? data.securityRefunded : depositRefund;
  const netCardPaid = data.checkoutPaid - netDepositRefund - (data.rentalRefunded ?? 0) + data.damageFromHold;
  return <Document title={`Db Cinema Return Statement ${data.number}`}>
    <Page size="A4" style={s.page}>
      <View style={s.topbar} />
      <View style={s.headRow}>
        <View><Text style={s.brand}>DB CINEMA</Text><Text style={s.brandSub}>RENTALS · LONDON</Text></View>
        <View><Text style={s.docTitle}>{draft ? "DRAFT RETURN STATEMENT" : "RETURN STATEMENT"}</Text><Text style={s.meta}>{data.number}</Text><Text style={s.meta}>{draft ? "Prepared" : "Issued"} {d(data.issuedAt)}</Text><Text style={s.meta}>{data.returnTimeEstimate ? "Scheduled return time estimate" : "Actual return"} · {dateTime(data.actualReturnedAt)} London time</Text></View>
      </View>
      {draft ? <Text style={s.note}>DRAFT — previewing does not execute refunds, card captures or email delivery. Totals depend on successful settlement.</Text> : null}
      <View style={s.section}>
        <View style={s.billRow}>
          <View style={s.col}>
            <Text style={s.label}>Supplier</Text><Text style={s.strong}>{COMPANY_NAME}</Text>
            {data.pickupDetailsVisible ? COMPANY_ADDRESS.map((line) => <Text key={line}>{line}</Text>) : null}
            <Text>{CONTACT_EMAIL}</Text>
          </View>
          <View style={s.col}>
            <Text style={s.label}>Renter</Text><Text style={s.strong}>{data.customerName || data.customerEmail}</Text>
            {data.customerEmail ? <Text>{data.customerEmail}</Text> : null}{data.billingAddress ? <Text>{data.billingAddress}</Text> : null}
          </View>
        </View>
      </View>
      <View style={s.tHead}><Text style={[s.cItem, s.strong]}>Rental item</Text><Text style={[s.cDates, s.strong]}>Dates</Text><Text style={[s.cQty, s.strong]}>Qty</Text><Text style={[s.cAmt, s.strong]}>Charge</Text></View>
      {data.lineItems.map((line, i) => <View style={s.tRow} key={i}>
        <Text style={s.cItem}>{line.title}</Text><Text style={s.cDates}>{d(line.start)} – {d(line.end)}{line.returnTime ? `\nReturn ${line.returnTime} London` : ""}</Text><Text style={s.cQty}>{line.qty}</Text><Text style={s.cAmt}>{gbp(line.lineTotal)}</Text>
      </View>)}
      {data.inspection?.length ? <View style={s.section}><Text style={s.label}>Equipment return inspection</Text>{data.inspection.map(item => <View key={item.key} style={{ marginBottom: 8 }} wrap={false}><Text style={s.strong}>{item.title} · {item.condition === "good" ? "Good condition" : "Issue found"}</Text>{item.details ? <Text style={{ color: C.muted, marginTop: 3 }}>{item.details}</Text> : null}{item.openCase ? <Text style={{ color: C.muted, marginTop: 3 }}>{draft ? "Damage case selected for review." : "Damage case opened for review."}</Text> : null}</View>)}</View> : null}
      <View style={s.totals}>
        <View style={s.totRow}><Text style={s.totLabel}>Rental subtotal</Text><Text style={s.totValue}>{gbp(data.subtotal)}</Text></View>
        {data.discount > 0 ? <View style={s.totRow}><Text style={s.totLabel}>Rental discount</Text><Text style={s.totValue}>−{gbp(data.discount)}</Text></View> : null}
        {data.deliveryFee > 0 ? <View style={s.totRow}><Text style={s.totLabel}>Delivery</Text><Text style={s.totValue}>{gbp(data.deliveryFee)}</Text></View> : null}
        {(data.sameDayFee ?? 0) > 0 ? <View style={s.totRow}><Text style={s.totLabel}>Same-day booking fee</Text><Text style={s.totValue}>{gbp(data.sameDayFee!)}</Text></View> : null}
        <View style={s.grand}><Text style={[s.grandTxt,{maxWidth:"75%",flexShrink:1}]}>Rental charges</Text><Text style={s.grandTxt}>{gbp(rentalGross)}</Text></View>
        {data.creditApplied > 0 ? <View style={s.totRow}><Text style={s.totLabel}>Store credit used</Text><Text style={s.totValue}>−{gbp(data.creditApplied)}</Text></View> : null}
        {showCashSettlement&&<View style={s.totRow}><Text style={s.totLabel}>Refundable security payment taken</Text><Text style={s.totValue}>{gbp(data.securityPaid)}</Text></View>}
        {(data.holdAmount ?? 0)>0 && <View style={s.totRow}><Text style={s.totLabel}>{!hasCapturedHold && data.holdStatus === "released" ? "Card authorisation released" : "Temporary card authorisation"}</Text><Text style={s.totValue}>{gbp(data.holdAmount!)}</Text></View>}
        {!hasCapturedHold && !(data.holdAmount ?? 0) && data.holdStatus === "released" && <Text style={s.note}>The earlier card authorisation was released. Your bank controls when the available balance updates.</Text>}
        {cardHoldPolicy&&(data.damageAssessed??0)>0&&<View style={s.totRow}><Text style={s.totLabel}>Documented damage/loss assessed</Text><Text style={s.totValue}>{gbp(data.damageAssessed!)}</Text></View>}
        {hasCapturedHold && <View style={s.totRow}><Text style={s.totLabel}>{holdRefund > 0 ? "Original card hold captured" : "Captured from card hold for damage/loss"}</Text><Text style={s.totValue}>{gbp(data.damageFromHold + holdRefund)}</Text></View>}
        {holdRefund > 0 && <View style={s.totRow}><Text style={s.totLabel}>{holdRefundLabel}</Text><Text style={s.totValue}>{draft || data.holdRefundState === "succeeded" ? "-" : ""}{gbp(holdRefund)}</Text></View>}
        {holdRefund > 0 && data.damageFromHold > 0 && <View style={s.totRow}><Text style={s.totLabel}>Captured hold kept for damage/loss</Text><Text style={s.totValue}>{gbp(data.damageFromHold)}</Text></View>}
        {data.savedCardLimit!==undefined&&<><View style={s.totRow}><Text style={s.totLabel}>{setupIntentPolicy?"Saved-card claim ceiling":"Saved-card collection limit"}</Text><Text style={s.totValue}>{gbp(data.savedCardLimit)}</Text></View><View style={s.totRow}><Text style={s.totLabel}>Documented damage/loss assessed</Text><Text style={s.totValue}>{gbp(data.damageAssessed??0)}</Text></View></>}
        <View style={s.totRow}><Text style={s.totLabel}>Card charged at checkout</Text><Text style={s.totValue}>{gbp(data.checkoutPaid)}</Text></View>
        {(data.rentalRefunded??0)>0&&<View style={s.totRow}><Text style={s.totLabel}>Rental payment already refunded</Text><Text style={s.totValue}>−{gbp(data.rentalRefunded!)}</Text></View>}
        {showCashSettlement && (depositRefund > 0 || cashRefundRemaining === 0) && <View style={s.totRow}><Text style={s.totLabel}>{draft ? "Expected security refund at return" : depositRefund === 0 ? "Security refund due" : data.depositRefundState ? "Security refund confirmed by Stripe" : "Security payment refunded at return"}</Text><Text style={s.totValue}>{depositRefund > 0 ? "-" : ""}{gbp(depositRefund)}</Text></View>}
        {showCashSettlement && cashRefundRemaining > 0 && <View style={s.totRow}><Text style={s.totLabel}>{data.depositRefundState === "pending" ? "Refund processing" : "Refund awaiting resolution"}</Text><Text style={s.totValue}>{gbp(cashRefundRemaining)}</Text></View>}
        {showCashSettlement && damageFromPayment > 0 && <View style={s.totRow}><Text style={s.totLabel}>{draft ? "Cash security to retain for damage/loss" : "Cash security kept for damage/loss"}</Text><Text style={s.totValue}>{gbp(damageFromPayment)}</Text></View>}
        <View style={s.grand}><Text style={[s.grandTxt,{maxWidth:"75%",flexShrink:1}]}>{draft || holdRefundPending ? "Expected net card payment" : "Net card paid after return"}</Text><Text style={[s.grandTxt,{flexShrink:0,textAlign:"right"}]}>{gbp(netCardPaid)}</Text></View>
        <Text style={s.note}>{hasCapturedHold ? "Net includes the captured hold amount kept for damage." : "Net includes card charges and recorded refunds."} {setupIntentPolicy ? "Further claims follow your rental agreement. " : ""}Store credit used: {gbp(data.creditApplied)}. Separate late charges are excluded.</Text>
        {data.damageNote ? <Text style={s.note}>Damage/loss detail: {data.damageNote}</Text> : null}
        {data.lateAssessed > 0 ? <Text style={s.note}>Separate late rental time assessed: {gbp(data.lateAssessed)}. {immediateClaimPolicy?"Itemised notice is sent before one immediate saved-card attempt; your bank may decline it or require authentication.":"Pending itemised notice, seven-day dispute period and later collection; it is not included in the checkout payment or damage deduction."}</Text> : null}
        {data.agreedReturnTime ? <Text style={s.note}>Agreed return slots are shown against each item above (legacy default: {data.agreedReturnTime} London time). {data.returnTimeEstimate ? "Recorded estimate from the scheduled return slot" : "Actual return"}: {dateTime(data.actualReturnedAt)} London time.</Text> : null}
        {data.lateWaived > 0 ? <Text style={s.note}>Late rental time waived: {gbp(data.lateWaived)}.</Text> : null}
        {data.lateBreakdown.map((line, i) => <Text key={i} style={s.note}>{line.title}: {line.days} extra day{line.days === 1 ? "" : "s"} × {gbp(line.dailyRate)} = {gbp(line.amount)}</Text>)}
        <Text style={s.note}>{data.securityPolicyVersion==="2026-10-refundable-assessment-v2"?`Refundable deposit paid ${gbp(data.securityPaid)}. Retained deposit ${gbp(damageFromPayment)} is deducted from the same evidenced assessment. Later card payments require an itemised notice and administrator approval. ${draft?"Unused deposit is expected to return to the original payment method.":data.depositRefundState==="succeeded"?"":data.depositRefundState==="pending"?"The refund to the original payment method is processing.":"The refund requires review; it has not been confirmed."}`:cardHoldPolicy?(data.holdAmount??0)>0?(hasCapturedHold?`Temporary card authorisation ${gbp(data.holdAmount!)}. The captured payment and any refund are shown above.`:`Temporary card authorisation ${gbp(data.holdAmount!)}; ${data.holdStatus??"status not recorded"}. An issue-free return cancels the uncaptured hold. It is not a payment or refund; the issuer controls when released funds become available.`):"No card hold was due under the accepted quote.":data.savedCardLimit!==undefined&&data.securityPaid>0?`Refundable cash deposit paid: ${gbp(data.securityPaid)}. Any security kept on return reduces the same assessed damage and combined saved-card limit. ${hasHoldHistory ? "" : "No additional card hold was created. "}${data.depositRefundState==="failed"?"The unresolved original-card refund requires provider review.":data.depositRefundState==="pending"?"The refund to the original payment method is processing.":""}`:data.savedCardLimit!==undefined?`${hasHoldHistory ? "" : "No security payment or card hold was created. "}${immediateClaimPolicy?"A permitted claim requires an itemised notice before one immediate attempt within 30 days after return; no amount is automatic on an issue-free on-time return.":"This return statement does not execute a damage or late-fee payment; any collection requires a separate itemised notice, seven-day dispute period and administrator approval."}`:(draft ? "Expected hold status after settlement" : "Card hold status at return")+": "+(data.holdStatus || "not recorded")+". "+(data.damageTotal > 0 ? "The damage deduction used the hold first; a separate late charge is not taken from that same hold." : "An unused active hold may be applied to a late charge after notice; the issuer controls expiry.")}</Text>
        {confirmedProviderRefund && <Text style={s.note}>Refund processed by Stripe to the original payment method. Allow 5–10 business days.</Text>}
        <Text style={s.note}>DB Cinema Rentals is not VAT registered. No VAT is charged.</Text>
      </View>
    </Page>
  </Document>;
}
