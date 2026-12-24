"use client";
import type { AdminGafferReturnDraft } from "../../../shared/adminGafferReturnDraft";
import { hasCashDepositPolicy, ASSESSMENT_SECURITY_POLICY_VERSION, cardLimitForPolicy, depositForBookingPolicy, isCardHoldSecurityPolicy, isSetupIntentSecurityPolicy, isImmediateClaimSecurityPolicy } from "../../../shared/rentalSecurity";

import { REFUNDABLE_DEPOSIT_POLICY_VERSION } from "../../../shared/rentalSecurity";
import {DepositRefundStatus} from "./DepositRefundStatus";
import { DepositSettlementControl } from "./DepositSettlementControl";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useAction } from "convex/react";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { api } from "@cvx/_generated/api";
import { hasAmbiguousBookingLateRate, lateFeeQuote, returnCustodyPricing } from "@cvx/lib/lateFee";
import { formatGbp } from "@/lib/pricing";
import { normalizeReturnInspection, type InspectionInput } from "../../../shared/returnInspection";
import { isChatImageType } from "../../../shared/chatAttachmentPolicy";
import { scheduledReturnEstimateAt } from "../../../shared/rentalWindow";
import { isZeroSecurityCleanReturn } from "../../../shared/returnSettlement";
import { ReturnSettlementReview } from "./ReturnSettlementReview";
import { ReturnStatementDelivery } from "./ReturnStatementDelivery";
import { ReturnRefundObservation } from "./ReturnRefundObservation";
import styles from "./ReturnRentalForm.module.css";
import { SmartImage } from "../SmartImage";
import { capturedHoldRefundStatus, returnClaimLabel, returnClaimStatusMessage, returnInspectionCountLabel, returnOutcomeSummary } from "./returnOutcomeSummary";

import {isSavedCardRental,savedCardRentalValue} from "../../../shared/savedCardSecurity";

type ReturnClaimOutcome = { kind: "damage" | "late"; amount: number; status: string; message?: string };

export function canFinishCleanReturnStatement(booking: Parameters<typeof isZeroSecurityCleanReturn>[0] & {
  status: string;
  returnStatement?: unknown;
  returnStatementStored?: boolean;
  returnDecision?: Parameters<typeof isZeroSecurityCleanReturn>[1] & { lateClaimPolicyVersion?: string; capturedHoldRefunds?: unknown[] } | null;
}) {
  const decision = booking.returnDecision;
  return booking.status === "returned" && !booking.returnStatementStored && !booking.returnStatement &&
    !!decision && decision.lateClaimPolicyVersion === "owner-claim-v1" &&
    !decision.capturedHoldRefunds?.length && isZeroSecurityCleanReturn(booking, decision);
}

const localNow = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

const localSavedReturn = (timestamp: unknown): string | null => {
  if (typeof timestamp !== "number" || !Number.isSafeInteger(timestamp) || timestamp <= 0) return null;
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return null;
  const local = new Date(timestamp - date.getTimezoneOffset() * 60000);
  return Number.isFinite(local.getTime()) ? local.toISOString().slice(0, 16) : null;
};

export function ReturnRentalForm({ booking, token, onClose, initialDraft }: { booking: any; token: string; onClose: () => void; initialDraft?: AdminGafferReturnDraft | null }) {
  return <ScopedReturnRentalForm key={JSON.stringify([booking._id, token])} booking={booking} token={token} onClose={onClose} initialDraft={initialDraft} />;
}

function ScopedReturnRentalForm({ booking, token, onClose, initialDraft }: { booking: any; token: string; onClose: () => void; initialDraft?: AdminGafferReturnDraft | null }) {
  const alive = useRef(true);
  const returnInFlight = useRef<"preview" | "submit" | null>(null);
  const settlementAttempt = useRef(0);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const submit = useAction(api.checkout.markReturned);
  const review = useAction(api.checkout.previewReturned);
  const [reviewed, setReviewed] = useState<{ key: string; data: any } | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);
  const saved = booking.returnDecision;
  const statementAccountId = booking.documentAccountId ?? undefined;
  const refundablePolicy=hasCashDepositPolicy(booking.securityPolicyVersion);
  const savedCard=isSavedCardRental(booking);
  const manualHoldPolicy=!refundablePolicy&&!savedCard;
  const [depositKept,setDepositKept]=useState<number>(saved?.depositKept??0);
  const [scheduleRefreshKey, setScheduleRefreshKey] = useState(0);
  const [evidenceRefreshKey, setEvidenceRefreshKey] = useState(0);
  const { data: schedule, failed: scheduleQueryFailed } = useOptionalConvexQuery(api.returnInspections.schedule, {
    token, bookingId: booking._id, ...(scheduleRefreshKey ? { refreshKey: scheduleRefreshKey } : {}),
  });
  const { data: claimEvidenceOptions, failed: evidenceQueryFailed } = useOptionalConvexQuery(
    api.securityChargeState.evidenceOptions,
    savedCard || manualHoldPolicy
      ? { token, bookingId: booking._id, ...(evidenceRefreshKey ? { refreshKey: evidenceRefreshKey } : {}) }
      : "skip",
  );
  const scheduleTimedOut = useChatReadTimeout(schedule === undefined && !scheduleQueryFailed ? String(scheduleRefreshKey) : null);
  const evidenceTimedOut = useChatReadTimeout((savedCard || manualHoldPolicy) && claimEvidenceOptions === undefined && !evidenceQueryFailed ? String(evidenceRefreshKey) : null);
  const scheduleFailed = scheduleQueryFailed || scheduleTimedOut;
  const evidenceFailed = evidenceQueryFailed || evidenceTimedOut;
  const [conditions, setConditions] = useState<Record<string, InspectionInput>>(() => Object.fromEntries((saved?.inspection ?? []).map((i: InspectionInput) => [i.key, { key: i.key, condition: i.condition, details: i.details, openCase: i.openCase }])));
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);
  function closeInspection() {
    dialog.current?.close();
    onClose();
  }
  const savedMinute = saved ? localSavedReturn(saved.actualReturnedAt) : null;
  const [returnedAt, setReturnedAt] = useState(() => saved ? savedMinute ?? "" : localNow());
  const [useScheduledReturnEstimate, setUseScheduledReturnEstimate] = useState(() => !!saved?.returnTimeEstimate);
  const returnPricing = useMemo(() => returnCustodyPricing(booking, schedule?.lateClaimCustody), [booking, schedule?.lateClaimCustody]);
  const scheduledReturnEstimate = useMemo(() => scheduledReturnEstimateAt(returnPricing), [returnPricing]);
  const returnTimeEstimate = saved?.returnTimeEstimate ?? scheduledReturnEstimate;
  const [damage, setDamage] = useState(() => String(saved?.damageKept ?? 0));
  const [damageNote, setDamageNote] = useState(() => saved?.damageNote ?? "");
  const [chargeLate, setChargeLate] = useState(() => saved?.chargeLate ?? false);
  const [sendReviewRequest, setSendReviewRequest] = useState(() => saved?.sendReviewRequest ?? initialDraft?.sendReviewRequest ?? true);
  const waiverReason = saved?.lateWaiverReason ?? "";
  const [lateClaimReason, setLateClaimReason] = useState(() => saved?.lateClaimReason ?? "");
  const [ownerClaimToken, setOwnerClaimToken] = useState("");
  const legacyReturnDecision = !!saved && saved.lateClaimPolicyVersion !== "owner-claim-v1";
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [completedResult, setCompletedResult] = useState<{ released: number; kept: number; lateAmount: number; refundState?: string; holdRefundState?: string; claims?: ReturnClaimOutcome[] } | null>(null);
  const finishStatement = canFinishCleanReturnStatement(booking);
  const returnRecorded = !!completedResult || (!working && booking.status === "returned" && !finishStatement);
  const cashRefundTracked = refundablePolicy || !!saved?.legacyRefundTracked;
  const showCashRefundStatus = cashRefundTracked && (completedResult
    ? completedResult.released > 0 && completedResult.refundState !== "succeeded"
    : !!saved);
  const holdRefundNotice = capturedHoldRefundStatus(completedResult?.holdRefundState);
  const parsedAt = new Date(returnedAt).getTime();
  const at = saved && savedMinute !== null && returnedAt === savedMinute ? saved.actualReturnedAt : parsedAt;
  const quote = useMemo(() => {
    try { return Number.isFinite(at) ? lateFeeQuote(returnPricing.lineItems, returnPricing.returnTime, at) : null; }
    catch { return null; }
  }, [returnPricing, at]);
  const ambiguousLateRate = useMemo(() => {
    try { return Number.isFinite(at) && hasAmbiguousBookingLateRate(returnPricing, at); }
    catch { return false; }
  }, [returnPricing, at]);
  const damageAmount = Number(damage);
  const cardHoldPolicy=isCardHoldSecurityPolicy(booking.securityPolicyVersion);
  const setupIntentPolicy=isSetupIntentSecurityPolicy(booking.securityPolicyVersion);
  const [claimDamage,setClaimDamage]=useState(!!saved&&((saved.damageKept??0)>0||(saved.depositKept??0)>0));
  const [claimBasis,setClaimBasis]=useState<""|"loss"|"severe_cosmetic_damage">(saved?.claimBasis??"");
  const [claimItemKey,setClaimItemKey]=useState<string>(saved?.claimItemKey??"");
  const [claimEvidenceIds,setClaimEvidenceIds]=useState<string[]>(saved?.claimEvidenceIds??[]);
  const damageClaimNeeded=damageAmount>0||(refundablePolicy&&depositKept>0);
  const ownerClaimNeeded=(claimDamage&&(damageAmount>0||(refundablePolicy&&depositKept>0)))||(chargeLate&&(quote?.amount??0)>0);
  const immediateClaimPolicy=isImmediateClaimSecurityPolicy(booking.securityPolicyVersion);
  const issueItems=(schedule?.items??[]).filter((item:any)=>conditions[item.key]?.condition==="issue");
  const selectedClaimItemKey=saved?.claimItemKey||(claimItemKey && issueItems.some(item=>item.key===claimItemKey)?claimItemKey:"");
  const claimEvidenceRequired=savedCard&&((claimDamage&&damageAmount>(refundablePolicy?depositKept:0))||(chargeLate&&(quote?.amount??0)>0))||manualHoldPolicy&&claimDamage&&damageAmount>0;
  const mayAttachEvidenceToSavedLateClaim=!!saved&&saved.chargeLate&&(saved.damageKept??0)===0&&(saved.depositKept??0)===0&&!(saved.claimEvidenceIds?.length)&&Number.isSafeInteger(saved.ownerClaimAuthorizedAt);
  const mayAttachEvidenceToSavedHoldClaim=!!saved&&(manualHoldPolicy||(saved.capturedHoldDamagePence??0)>0)&&(saved.damageKept??0)>0&&!(saved.claimEvidenceIds?.length)&&Number.isSafeInteger(saved.ownerClaimAuthorizedAt);
  const mayAttachEvidenceToSavedClaim=mayAttachEvidenceToSavedLateClaim||mayAttachEvidenceToSavedHoldClaim;
  const earlierHold = savedCard && ((booking.depositHoldAmount ?? 0) > 0 ||
    (saved?.capturedHoldDamagePence ?? 0) > 0 ||
    ["held", "captured", "partially_refunded", "refund_pending", "refund_awaiting_approval", "refund_failed", "refunded", "released"].includes(booking.depositHoldStatus));
  const capturedHoldClaim = savedCard && claimDamage && damageAmount > (refundablePolicy ? depositKept : 0) &&
    ((saved?.capturedHoldDamagePence ?? 0) > 0 || booking.depositHoldStatus === "captured" || booking.depositHoldStatus === "partially_refunded");
  const selectableClaimEvidence = capturedHoldClaim
    ? (claimEvidenceOptions ?? []).filter(file => isChatImageType(file.contentType))
    : claimEvidenceOptions ?? [];
  const selectedClaimEvidence=selectableClaimEvidence.filter((file:any)=>claimEvidenceIds.includes(file.id));
  const selectedClaimEvidenceBytes=selectedClaimEvidence.reduce((total:number,file:any)=>total+file.size,0);
  let damageLimit=booking.depositAmount+(booking.depositHoldAmount??0);
  if(savedCard){try{damageLimit=savedCardRentalValue(booking);}catch{damageLimit=0;}}
  const legacyResume = !!saved && !saved.inspection;
  const inspectionValid = useMemo(() => {
    if (legacyResume) return true;
    if (!schedule) return false;
    try { normalizeReturnInspection(schedule.items, Object.values(conditions), damageAmount); return true; } catch { return false; }
  }, [legacyResume, schedule, conditions, damageAmount]);
  const valid = (!!quote || !chargeLate && !legacyReturnDecision) && (!chargeLate || !ambiguousLateRate || !!saved) && Number.isFinite(at) && at <= Date.now() + 60000 && Number.isFinite(damageAmount) && damageAmount >= 0 &&
    damageAmount <= damageLimit && (!refundablePolicy || (Number.isFinite(depositKept)&&depositKept>=0&&depositKept<=Math.min(booking.depositAmount??0,damageAmount))) &&
    (damageAmount === 0 || damageNote.trim().length >= 10) &&
    (!damageClaimNeeded || claimDamage) &&
    (!chargeLate || !quote?.amount || legacyReturnDecision || lateClaimReason.trim().length >= 10) &&
    (!setupIntentPolicy || damageAmount <= 0 || !claimDamage || claimBasis !== "") &&
    (!claimEvidenceRequired||(claimEvidenceIds.length>0&&selectedClaimEvidence.length===claimEvidenceIds.length)) &&
    selectedClaimEvidenceBytes<=12*1024*1024 &&
    (!claimDamage||damageAmount<=0||!!selectedClaimItemKey||savedCard&&!!saved&&!saved.claimItemKey) &&
    (!legacyReturnDecision || chargeLate || !quote?.amount || waiverReason.trim().length >= 5) && inspectionValid;
  const savedOwnerClaimAuthorized=Number.isSafeInteger(saved?.ownerClaimAuthorizedAt)&&saved.ownerClaimAuthorizedAt>0;
  const requiresOwnerClaimCode=ownerClaimNeeded&&!savedOwnerClaimAuthorized;
  const canSettle=valid&&(!requiresOwnerClaimCode||ownerClaimToken.trim().length>0);

  // The return action can lose its response after the saved decision arrives
  // on the live booking. Restore that decision before offering a fresh review.
  const loadedDecision = useRef(saved?.startedAt);
  useLayoutEffect(() => {
    if (!saved || saved.startedAt === loadedDecision.current) return;
    loadedDecision.current = saved.startedAt;
    setReturnedAt(localSavedReturn(saved.actualReturnedAt) ?? "");
    setUseScheduledReturnEstimate(!!saved.returnTimeEstimate);
    setConditions(Object.fromEntries((saved.inspection ?? []).map((item: InspectionInput) => [item.key, { key:item.key, condition:item.condition, details:item.details, openCase:item.openCase }])));
    setDamage(String(saved.damageKept ?? 0));
    setDepositKept(saved.depositKept ?? 0);
    setDamageNote(saved.damageNote ?? "");
    setChargeLate(saved.chargeLate);
    setClaimDamage((saved.damageKept ?? 0) > 0 || (saved.depositKept ?? 0) > 0);
    setClaimBasis(saved.claimBasis ?? "");
    setClaimItemKey(saved.claimItemKey ?? "");
    setClaimEvidenceIds(saved.claimEvidenceIds ?? []);
    setLateClaimReason(saved.lateClaimReason ?? "");
    setSendReviewRequest(saved.sendReviewRequest ?? true);
    setReviewed(null);
  }, [saved]);

  const selection = {
        token, bookingId: booking._id, actualReturnedAt: at,
        ...(useScheduledReturnEstimate && returnTimeEstimate ? { returnTimeEstimate } : {}),
        damageKept: claimDamage ? damageAmount : 0, ...(refundablePolicy?{depositKept:claimDamage?depositKept:0}:{}), ...(setupIntentPolicy&&damageAmount>0&&claimDamage&&claimBasis?{claimBasis}:{}), damageNote: claimDamage&&damageAmount ? damageNote.trim() : undefined,
        ...(claimDamage&&damageAmount>0&&selectedClaimItemKey?{claimItemKey:selectedClaimItemKey}:{}),...(claimEvidenceRequired&&claimEvidenceIds.length?{claimEvidenceIds:claimEvidenceIds as any}:{}),
        chargeLate, lateWaiverReason: legacyReturnDecision && !chargeLate ? waiverReason.trim() || undefined : undefined,
        lateClaimReason: chargeLate && quote?.amount ? lateClaimReason.trim() || undefined : undefined,
        inspection: legacyResume ? undefined : schedule?.items.map(i => conditions[i.key]), sendReviewRequest,
  };
  const decisionKey = JSON.stringify([booking.controlsSnapshot, schedule?.lateClaimCustody, selection]);
  const liveDecisionKey = useRef(decisionKey);
  liveDecisionKey.current = decisionKey;
  const staleReview = !!reviewed && reviewed.key !== decisionKey;
  const reviewData = reviewed?.key === decisionKey ? reviewed.data : null;
  async function inspectReview() {
    if (!valid || returnInFlight.current) return;
    returnInFlight.current = "preview";
    setReviewBusy(true); setError(null); setReviewed(null);
    try {
      const data = await withActionDeadline(review(selection), "The return review took too long. Review it again.");
      if (!alive.current) return;
      if (liveDecisionKey.current !== decisionKey) {
        setError("The inspection changed. Review the current return details again.");
        return;
      }
      if (typeof data?.snapshot !== "string" || !data.snapshot.trim())
        throw Error("The current rental details couldn’t be confirmed. Review the return again.");
      setReviewed({ key: decisionKey, data });
    }
    catch (e: any) {
      if (!alive.current) return;
      setError(liveDecisionKey.current === decisionKey
        ? e?.message ?? "Could not prepare the return statement. No settlement has been executed."
        : "The inspection changed. Review the current return details again.");
    }
    finally { returnInFlight.current = null; if (alive.current) setReviewBusy(false); }
  }

  async function finish() {
    const retrySavedClaim = savedCard && !!saved && ((saved.damageKept ?? 0) > (saved.depositKept ?? 0) || saved.chargeLate);
    if (!canSettle || returnInFlight.current || !reviewData || (reviewData.alreadySettled && !retrySavedClaim)) return;
    if (reviewData.alreadySettled && !window.confirm("This checks and may retry the previously authorised card claim. It can charge the renter's saved card. Continue?")) return;
    returnInFlight.current = "submit";
    const attempt = ++settlementAttempt.current;
    setWorking(true);
    setError(null);
    const validReceipt = (result: Awaited<ReturnType<typeof submit>>) =>
      result?.ok === true && [result.released, result.kept, result.lateAmount].every(amount => Number.isFinite(amount) && amount >= 0);
    try {
      const request = submit({...selection,expectedSnapshot:reviewData.snapshot,...(requiresOwnerClaimCode?{ownerClaimToken:ownerClaimToken.trim()}:{})});
      let result: Awaited<typeof request>;
      try {
        result = await withActionDeadline(request,"Return confirmation timed out");
      } catch (failure) {
        void request.then(late => {
          if (!alive.current || settlementAttempt.current !== attempt || !validReceipt(late)) return;
          setOwnerClaimToken("");
          setError(null);
          setCompletedResult(late);
        }, () => {});
        throw failure;
      }
      if (!alive.current) return;
      setOwnerClaimToken("");
      if (!validReceipt(result)) {
        throw Error("Return receipt unavailable.");
      }
      setCompletedResult(result);
    } catch (e: any) { if (alive.current) { setReviewed(null); setError(e?.data?.code === "DEPOSIT_REFUND_REVIEW" ? "The return is saved, but the deposit refund needs Stripe review. Use the refund status panel to open the existing approval; do not create another refund." : "The return outcome is unknown. Check the rental and payment status before reviewing it again."); } }
    finally { returnInFlight.current = null; if (alive.current) setWorking(false); }
  }

  function update(key: string, patch: Partial<InspectionInput>) { if(patch.condition==="good"&&claimItemKey===key)setClaimItemKey("");setConditions(previous => ({ ...previous, [key]: { key, condition: previous[key]?.condition ?? "issue", details: previous[key]?.details ?? "", openCase: previous[key]?.openCase ?? false, ...patch } })); }
  return <dialog ref={dialog} aria-labelledby="return-inspection-title" onCancel={e => { e.preventDefault(); if (!working) closeInspection(); }} className={styles.drawer}>
    <header className={styles.header}><div><h4 id="return-inspection-title">{returnRecorded ? "Return recorded" : finishStatement ? "Finish return statement" : "Mark rental returned"}</h4>{!returnRecorded && <p>{finishStatement ? "The equipment is marked returned. Review the saved inspection to finish the statement." : "Check the items and return time. No fee or deduction unless you make a claim."}</p>}</div><button type="button" disabled={working} onClick={closeInspection} aria-label="Close return inspection"><svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="none"><path d="m5 5 10 10M15 5 5 15" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg></button></header>
    {completedResult ? <section className={`${styles.body} space-y-3`} role="status" aria-live="polite">
      <div className="rounded-2xl border border-emerald-300/25 bg-emerald-300/[0.08] p-4">
        <p className="text-sm font-semibold text-emerald-100">✓ Return saved</p>
        <p className="mt-2 text-sm text-white/75">{returnOutcomeSummary(completedResult, refundablePolicy ? "cash" : cardHoldPolicy ? "hold" : savedCard ? "saved-card" : "other", formatGbp)}</p>
      </div>
      {showCashRefundStatus && <DepositRefundStatus token={token} bookingId={booking._id} />}
      {holdRefundNotice && <DepositRefundStatus token={token} bookingId={booking._id} capturedHold />}
      {completedResult.kept > 0 && <p className="text-sm text-white/70">Recorded deduction: <strong>{formatGbp(completedResult.kept)}</strong>. The itemised reason is in the return statement.</p>}
      {completedResult.claims?.map(claim => <div key={claim.kind} className="rounded-xl border border-white/10 bg-white/[0.035] p-3 text-sm">
        <p className="font-medium text-white">{returnClaimLabel(claim.kind, completedResult.lateAmount)} · {formatGbp(claim.amount)}</p>
        <p className="mt-1 text-white/65">{returnClaimStatusMessage(claim.status)}</p>
        {claim.status === "needs_attention" && claim.message && <p className="mt-1 text-amber-200">{claim.message}</p>}
      </div>)}
      {completedResult.claims?.some(claim => claim.status === "needs_attention") && <p className="text-sm text-amber-200">Close this window and check the rental’s card claim status before taking another action.</p>}
      {completedResult.lateAmount > 0 && !completedResult.claims?.some(claim => claim.kind === "late") && <p className="text-sm text-white/70">{completedResult.claims?.some(claim => claim.kind === "damage") ? "Late claim included above" : "Late claim recorded"}: <strong>{formatGbp(completedResult.lateAmount)}</strong>.</p>}
      <ReturnStatementDelivery bookingId={booking._id} token={token} expectedAccountId={statementAccountId} statementReady={!!booking.returnStatement} statementStored={booking.returnStatementStored} status={booking.returnStatementEmailStatus} ambiguous={booking.returnStatementEmailAmbiguous} />
      {!!saved && (booking.returnStatementStored || !!booking.returnStatement) && <ReturnRefundObservation token={token} bookingId={booking._id} />}
      <button type="button" onClick={closeInspection} className={styles.confirm}>Done</button>
    </section> : returnRecorded ? <section className={`${styles.body} space-y-3`} role="status">
      <div className="rounded-2xl border border-emerald-300/25 bg-emerald-300/[0.08] p-4">
        <p className="text-sm text-emerald-100">Check the payment and return statement status in this rental.</p>
      </div>
      {showCashRefundStatus && <DepositRefundStatus token={token} bookingId={booking._id} />}
      {!!saved?.capturedHoldRefunds?.length && <DepositRefundStatus token={token} bookingId={booking._id} capturedHold />}
      <ReturnStatementDelivery bookingId={booking._id} token={token} expectedAccountId={statementAccountId} statementReady={!!booking.returnStatement} statementStored={booking.returnStatementStored} status={booking.returnStatementEmailStatus} ambiguous={booking.returnStatementEmailAmbiguous} />
      {!!saved && (booking.returnStatementStored || !!booking.returnStatement) && <ReturnRefundObservation token={token} bookingId={booking._id} />}
      <button type="button" onClick={closeInspection} className={styles.confirm}>Done</button>
    </section> : <div className={styles.body}>
    {saved && (savedMinute === null ? <p role="alert" className="mt-2 text-amber-200">The saved return time is invalid. Settlement is blocked; ask the team to reconcile the original return record before retrying.</p> : !finishStatement && <p className="mt-2 text-amber-200">A return was started but settlement did not finish. The saved time and amounts are loaded so you can retry safely.</p>)}
    {refundablePolicy&&<DepositRefundStatus token={token} bookingId={booking._id}/>}
    {refundablePolicy&&(booking.depositAmount??0)>0&&<DepositSettlementControl paid={booking.depositAmount} kept={depositKept} disabled={working||reviewBusy||!!saved} onChange={value=>{setDepositKept(value);if(value>damageAmount)setDamage(String(value));}}/>}
    {legacyResume ? <p className="mt-3 text-amber-200">This older saved settlement has no individual inspection record. Resume its original financial decision; do not change the amounts during retry.</p> : <section className={styles.inspection}>
      <div className={styles.sectionHeading}>
        <div>
          <h5>Equipment condition</h5>
          {!scheduleFailed && <p>{schedule ? returnInspectionCountLabel(schedule.items.length, schedule.items.filter(item => !!conditions[item.key]).length) : "Loading reserved equipment…"}</p>}
        </div>
        {schedule && <button disabled={working || reviewBusy || !!saved} onClick={() => {
          setConditions(Object.fromEntries(schedule.items.map(item => [item.key, { key: item.key, condition: "good", details: "", openCase: false }])));
          setDamage("0"); setDepositKept(0); setDamageNote(""); setClaimDamage(false); setClaimBasis(""); setClaimItemKey(""); setClaimEvidenceIds([]); setReviewed(null);
        }}>{damageAmount > 0 || depositKept > 0 || damageNote.trim() ? "Mark all good and clear issues and damage claim" : issueItems.length ? "Mark all good and clear issue details" : "No issues found — Mark all good"}</button>}
      </div>
      {scheduleFailed && <div className="mt-3 rounded-xl border border-amber-100/20 bg-amber-100/[.055] p-3 text-xs text-amber-100">
        <p role="status">Couldn’t load the equipment list. Your choices are still here.</p>
        <button type="button" className="mt-1 min-h-11 rounded-lg border border-amber-100/25 px-3 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100" onClick={() => { setReviewed(null); setScheduleRefreshKey(current => current + 1); }}>Retry equipment list</button>
      </div>}
      {schedule?.legacy && <p className="mt-2 text-xs text-amber-200">This legacy rental has no physical inventory schedule. The booked listings and quantities are shown.</p>}
      <div className={styles.items}>{schedule?.items.map((item, index) => { const value = conditions[item.key]; return <article key={item.key} aria-label={item.title} data-condition={value?.condition ?? "pending"}>
        <div className={styles.itemHeading}><SmartImage fit="contain" src={item.imageSources?.[0]} fallbackSources={item.imageSources?.slice(1)} alt={item.title} className={styles.itemPhoto} imgClassName={styles.containedPhoto} /><div><h6>{item.title}</h6>{item.sku && <p className={styles.sku}>Inventory SKU · {item.sku}</p>}<p className={styles.itemIndex}>Inspection item {index + 1}</p></div></div>
        <div className={styles.condition} role="group" aria-label={`Condition for ${item.title}`}><button disabled={working || !!saved} aria-pressed={value?.condition === "good"} onClick={() => update(item.key, { condition: "good", details: "", openCase: false })}>✓ Good condition</button><button disabled={working || !!saved} aria-pressed={value?.condition === "issue"} onClick={() => update(item.key, { condition: "issue" })}>○ Issues found</button></div>
        {value?.condition === "issue" && <><label>Issue details (required)<textarea disabled={working || !!saved} maxLength={2000} rows={3} value={value.details} onChange={e => update(item.key, { details: e.target.value })} placeholder="Describe damage, loss and the evidence" /></label><label className={styles.case}><input type="checkbox" disabled={working || !!saved} checked={value.openCase} onChange={e => update(item.key, { openCase: e.target.checked })} /><span>Open damage case<small>Creates a rental/account case and preserves verification copies while it remains open.</small></span></label></>}
      </article>; })}</div>
    </section>}
    <label className="mt-4 flex items-start gap-3 rounded-xl border border-white/10 bg-white/[.03] p-3 text-sm text-white/80"><input type="checkbox" checked={sendReviewRequest} disabled={working || reviewBusy || !!saved} onChange={event => setSendReviewRequest(event.target.checked)} className="mt-1" /><span>Invite the renter to review<small className="mt-1 block text-xs text-white/45">Only sent after pickup, verification and settlement are confirmed.</small></span></label>
    <details className={styles.returnTiming}><summary>Return time · {ambiguousLateRate ? "Late rate needs review" : quote ? `Suggested late charge ${formatGbp(quote.amount)}` : "Late charge unavailable"}</summary>
    <p className="mt-1 text-white/45">Times use this device’s timezone. Late fees use the agreed London return time and each item’s daily rate.</p>
    {!saved && scheduledReturnEstimate && scheduledReturnEstimate.scheduledAt <= Date.now() + 60000 && <label className="mt-3 flex items-start gap-2 rounded-xl border border-amber-100/15 bg-amber-100/[.035] p-3 text-sm text-white/80"><input type="checkbox" aria-label="Use scheduled return time as an estimate" checked={useScheduledReturnEstimate} disabled={working || reviewBusy} onChange={event => { const checked = event.target.checked; setUseScheduledReturnEstimate(checked); setReturnedAt(checked ? localSavedReturn(scheduledReturnEstimate.scheduledAt) ?? "" : localNow()); setReviewed(null); }} className="mt-1" /><span>Use scheduled return time as an estimate<small className="mt-1 block text-xs text-white/50">It will be labeled as an estimate on the final statement.</small></span></label>}
    {!saved && !scheduledReturnEstimate && <p className="mt-3 rounded-xl border border-white/10 bg-white/[.025] p-3 text-xs text-white/55">A scheduled-time estimate is unavailable because the items do not share one exact London return slot.</p>}
    <label className="mt-3 block">{useScheduledReturnEstimate ? "Scheduled return time estimate" : "Actual physical return time"}<input type="datetime-local" disabled={working || reviewBusy || !!saved || useScheduledReturnEstimate} value={returnedAt} onChange={(e) => { setReturnedAt(e.target.value); setReviewed(null); }} className="input mt-1 w-full [color-scheme:dark]" /></label>
    <div className="mt-3 rounded-lg border border-white/10 p-2.5">
      <div className="font-semibold text-white">Suggested late charge · {ambiguousLateRate ? "Rate needs review" : quote ? formatGbp(quote.amount) : "—"}</div>
      {ambiguousLateRate && <p className="mt-1 text-amber-200">{saved ? "The saved decision is unchanged; its late rate needs reconciliation." : "The late rate needs reconciliation before a claim. You can still record the return without a late claim."}</p>}
      {!booking.returnTime && !booking.lineItems.some((li: { returnTime?: string | null }) => li.returnTime) && <p className="mt-1 text-amber-200">No agreed return time is stored for this booking, so no automatic late charge can be assessed.</p>}
      {!ambiguousLateRate && quote?.breakdown.map((line, i) => <div key={i} className="mt-1 grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-2">
        <span className="[overflow-wrap:anywhere]">{line.title} · {line.days} commenced day{line.days === 1 ? "" : "s"} × {formatGbp(line.dailyRate)}</span>
        <span className="whitespace-nowrap text-right tabular-nums">{formatGbp(line.amount)}</span>
      </div>)}
      {(!ambiguousLateRate || chargeLate) && quote && quote.amount > 0 && <label className="mt-2 flex items-center gap-2"><input type="checkbox" disabled={working || reviewBusy || !!saved} checked={chargeLate} onChange={(e) => setChargeLate(e.target.checked)} /> I am claiming this late amount</label>}
      {quote && quote.amount > 0 && chargeLate && <label className="mt-2 block">Reason for your claim<input disabled={working || reviewBusy || !!saved} value={lateClaimReason} onChange={(e) => setLateClaimReason(e.target.value)} className="input mt-1 w-full" placeholder="Explain the reason for claiming this amount" /></label>}
      {quote && quote.amount > 0 && !chargeLate && <p className="mt-2 text-emerald-200">No late fee will be claimed.</p>}
    </div>
    <p className="mt-3 text-white/45">{earlierHold ? "The return review checks earlier security before calculating any new card charge." : savedCard ? refundablePolicy ? "The cash deposit is settled separately. A card claim can cover only any eligible amount not covered by retained cash." : isSetupIntentSecurityPolicy(booking.securityPolicyVersion) ? "No claim means no card charge. Any claim needs an amount, itemised evidence and a reason." : "A saved-card claim follows this rental’s signed notice and dispute terms. No unclaimed amount is taken." : cardHoldPolicy ? "No claim means no amount is captured. Any unused card hold is released when the return is settled." : "A damage deduction requires an amount, itemised evidence and a reason. Otherwise, the full unused deposit is refunded."}</p>
    </details>
    {error && <p role="alert" className="mt-2 text-rose-300">{error}</p>}
    {staleReview && !error && !working && <p role="status" className="mt-2 text-amber-100">Details changed. Review the return again before confirming.</p>}
    {!inspectionValid && schedule && !legacyResume && <p className="mt-3 text-amber-200">Select a condition for every item and complete the required issue details. Any deduction must correspond to an item with an issue.</p>}
    <ReturnSettlementReview data={reviewData} busy={reviewBusy || working} enabled={valid} onReview={inspectReview} paymentSummary={<section className={styles.paymentSummary}><h4>Payment summary</h4><dl><div><dt>Paid refundable deposit</dt><dd>{formatGbp(booking.depositAmount ?? 0)}</dd></div>{booking.securityPolicyVersion!==ASSESSMENT_SECURITY_POLICY_VERSION&&<div><dt>{savedCard?"Saved-card collection limit · not held":"Original card authorisation"}</dt><dd>{formatGbp(savedCard?booking.savedCardLimit:booking.depositHoldAmount ?? 0)}</dd></div>}{earlierHold && <div><dt>Earlier card authorisation</dt><dd>{(booking.depositHoldAmount ?? 0) > 0 ? formatGbp(booking.depositHoldAmount) : "On record"}</dd></div>}</dl><p>{earlierHold ? "Any cash or captured hold kept for damage reduces the new claim." : savedCard ? refundablePolicy ? "The deposit decision controls the cash refund. An additional card claim uses only the amount not covered by retained cash." : "No security funds were held. A card payment is attempted only for an explicit, itemised claim." : "The review checks the current card balance and calculates the cash refund separately."}</p><label>{savedCard ? "Damage or loss amount to claim (£)" : "Documented damage or loss to retain (£)"}<input type="number" disabled={working || reviewBusy || !!saved} min="0" max={Number.isFinite(damageLimit)?damageLimit:undefined} step="0.01" value={damage} onChange={e => {setDamage(e.target.value);if(refundablePolicy)setDepositKept(previous=>Math.min(previous,Math.max(0,Number(e.target.value))));}} /></label>{damageClaimNeeded && <label className={styles.damageClaim}><input type="checkbox" disabled={working || reviewBusy || !!saved} checked={claimDamage} onChange={e => setClaimDamage(e.target.checked)} /><span>I am claiming this amount</span></label>}{damageAmount > 0 && <label>Itemised evidence and reason<textarea disabled={working || reviewBusy || !!saved} value={damageNote} onChange={e => setDamageNote(e.target.value)} rows={3} placeholder="Item, evidence and amount calculation" /></label>}{setupIntentPolicy && damageAmount > 0 && claimDamage && <label>Claim basis<select disabled={working || reviewBusy || !!saved} value={claimBasis} onChange={e => setClaimBasis(e.target.value as typeof claimBasis)} className="input mt-1 w-full"><option value="">Choose claim basis</option><option value="severe_cosmetic_damage">Severe permanent cosmetic damage</option><option value="loss">Lost / unreturned item</option></select></label>}</section>} />
    {claimDamage&&damageAmount>0&&<section className="mt-3 rounded-xl border border-white/10 bg-white/[.025] p-3"><label className="block text-xs text-white/75">Affected item<select value={selectedClaimItemKey} disabled={working||reviewBusy||!!saved&&!mayAttachEvidenceToSavedHoldClaim} onChange={e=>{setClaimItemKey(e.target.value);setReviewed(null);}} className="input mt-1 w-full" required><option value="" disabled>Select inspected item</option>{issueItems.map((item:any)=><option key={item.key} value={item.key}>{item.title}</option>)}</select></label></section>}
    {claimEvidenceRequired&&<section className="mt-3 rounded-xl border border-white/10 bg-white/[.025] p-3"><strong className="text-sm text-white">{capturedHoldClaim ? "Damage photos" : "Evidence to attach"}</strong><p className="mt-1 text-xs text-white/55">{capturedHoldClaim ? "Upload up to five photos to this rental chat, then select them for the return statement." : "Upload evidence to this rental chat, then select it for the affected item and invoice."}</p>{cardHoldPolicy&&claimDamage&&damageAmount>0&&<p className="mt-1 text-xs text-amber-100/75">The selected evidence is saved in the permanent rental case.</p>}{evidenceFailed ? <div className="mt-2 text-xs text-amber-100">
      <p role="status">Couldn’t load evidence. Retry to include it in this claim.</p>
      <button type="button" className="mt-1 min-h-11 rounded-lg border border-amber-100/25 px-3 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100" onClick={() => { setReviewed(null); setEvidenceRefreshKey(current => current + 1); }}>Retry evidence</button>
    </div> : claimEvidenceOptions === undefined ? <p role="status" className="mt-2 text-xs text-white/55">Loading the rental’s evidence…</p> : selectableClaimEvidence.length?selectableClaimEvidence.map((file:any)=><label key={file.id} className="mt-2 flex items-center gap-2 text-xs text-white/75"><input type="checkbox" checked={claimEvidenceIds.includes(file.id)} disabled={working||reviewBusy||(!!saved&&!mayAttachEvidenceToSavedClaim)} onChange={e=>{setClaimEvidenceIds(current=>e.target.checked?[...current.filter(id=>!capturedHoldClaim||selectableClaimEvidence.some(file=>file.id===id)),file.id]:current.filter(id=>id!==file.id));setReviewed(null);}}/><span>{file.name} · {file.uploadedBy} · {(file.size/1024/1024).toFixed(1)} MB</span></label>):<p className="mt-2 text-xs text-amber-200">{capturedHoldClaim ? "No photos in this rental chat yet." : "No files in this rental chat yet."}</p>}{selectedClaimEvidenceBytes>12*1024*1024&&<p className="mt-2 text-xs text-rose-200">Selected evidence must total 12 MB or less.</p>}</section>}
    {requiresOwnerClaimCode && <label className="mt-3 block rounded-xl border border-amber-200/15 bg-amber-100/[.035] p-3 text-xs text-white/70">Owner claim code<input type="password" autoComplete="off" aria-label="Owner return claim code" value={ownerClaimToken} onChange={event=>setOwnerClaimToken(event.target.value)} className="input mt-1 w-full" placeholder="Required to keep or charge money" /><span className="mt-1 block text-[10px] text-white/45">Clean returns need no code.</span></label>}
    {ownerClaimNeeded&&<p className="mt-2 text-xs text-amber-100">Confirming may keep the selected deposit or attempt the reviewed card claim.</p>}
    <button type="button" disabled={!canSettle || working || reviewBusy || !reviewData || (reviewData.alreadySettled && !(savedCard && !!saved && ((saved.damageKept ?? 0) > (saved.depositKept ?? 0) || saved.chargeLate)))} onClick={finish} className={styles.confirm}>{working ? "Settling…" : reviewData?.alreadySettled ? "Check or retry card claim" : finishStatement ? "Finish return statement" : ownerClaimNeeded ? "Confirm return & settle claim" : (booking.depositAmount??0)>0&&!booking.depositRefunded?"Confirm return & submit deposit refund":manualHoldPolicy&&(booking.depositHoldAmount??0)>0?"Confirm return & release card hold":"Confirm return"}</button>
    </div>}
  </dialog>;
}
