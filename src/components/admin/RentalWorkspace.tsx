"use client";
import { useEffect, useRef, useState } from "react";
import { useQuery, useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { RentalKit } from "@/components/rentals/RentalKit";
import { RentalOrderTools } from "./RentalOrderTools";
import {
  rentalTitle,
  rentalDate,
  RENTAL_STAGE_LABELS,
} from "@/lib/rentalPresentation";
import { formatGbp } from "@/lib/pricing";
import { AdminDroneLicence } from "@/components/rentals/DroneLicence";
import { RentalVerificationSummary } from "@/components/rentals/RentalVerificationSummary";
import { rentalStageLabel } from "../../../shared/rentalReadiness";
import { AccountDocuments } from "./AccountDocuments";
import { rentalWorkspaceTabs } from "../../../shared/diditReviewTab";
import { staleVerificationReuseNote } from "../../../shared/verificationProgress";
import type { RentalWorkspaceAction } from "../../../shared/ownerConversationRoute";
import { MANUAL_BOOKING_VERIFICATION_READY } from "../../../shared/renterRentalActionGate";
import { ManualBookingVerification } from "./ManualBookingVerification";
import { RentalFulfilmentDetails } from "./RentalFulfilmentDetails";
import { DepositRefundStatus } from "./DepositRefundStatus";
import { ReturnRefundObservation } from "./ReturnRefundObservation";
import { RentalManagerDelivery } from "./RentalManagerDelivery";

function identityStatusText(status?: string | null, providerPending = false) {
  if (providerPending) return "Checking latest result";
  const labels: Record<string, string> = {
    required: "Verification required",
    processing: "In progress",
    manual_review: "Needs review",
    requires_input: "More information needed",
    rejected: "Not approved",
    verified: "Marked approved",
    not_required: "Not required",
    canceled: "Session cancelled",
    cancelled: "Session cancelled",
  };
  return labels[status ?? "required"] ?? "Status unavailable";
}

function identityStatusHint(status?: string | null, providerPending = false) {
  if (providerPending) return "Waiting for the latest provider result.";
  switch (status) {
    case "requires_input": return "The renter needs to complete the requested step.";
    case "manual_review": return "Review the provider’s decision and available next steps.";
    case "rejected": return "Check the provider result and available next steps.";
    case "processing": return "The provider is checking the submitted details.";
    case "verified": return "The saved status is approved.";
    case "not_required": return "No identity check is recorded as required.";
    case "canceled": case "cancelled": return "Check the provider result before starting another session.";
    case "required": case null: case undefined: return "The renter completes the verification steps in their account.";
    default: return "Check the current provider result.";
  }
}

export function RentalWorkspace({
  token,
  bookingId,
  onClose,
  onChat,
  onOpenAccountDocuments,
  initialAction,
}: {
  token: string;
  bookingId: string;
  onClose: () => void;
  onChat: () => void;
  onOpenAccountDocuments?: (account: { accountId: string; email: string; bookingId: string; controlId: string }) => void;
  initialAction?: RentalWorkspaceAction;
}) {
  const b = useQuery(api.rentalOperations.details, {
    token,
    bookingId: bookingId as any,
  });
  const setIdentity = useMutation(api.bookings.adminSetIdStatus),
    reverify = useMutation(api.bookings.adminRequireReverification),
    suspendReuse = useMutation(api.bookings.adminSuspendVerificationReuse);
  const [section, setSection] = useState("order"),
    [note, setNote] = useState(""),
    [reuseReason, setReuseReason] = useState(""),
    [reuseStatus, setReuseStatus] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null);
  const recoveryCard = useRef<HTMLElement>(null);
  const [copyStatus, setCopyStatus] = useState("");
  const emailUncertain = b?.rentalAccessEmailUncertain === true;
  useEffect(() => {
    setCopyStatus("");
    if (initialAction === "rental-access-email" && emailUncertain) {
      recoveryCard.current?.focus({ preventScroll: true });
      recoveryCard.current?.scrollIntoView({ block: "nearest" });
    }
  }, [bookingId, initialAction, emailUncertain]);
  const tabs = rentalWorkspaceTabs(b);
  const showDiditReviewTab = tabs.length > 1;
  const showDepositRefund = initialAction === "deposit-refund-status" || initialAction === "captured-refund-status";
  const showManagerSync = initialAction === "manager-sync";
  const showStockReview = initialAction === "stock-review";
  const showPickupRecord = initialAction === "record-pickup";
  useEffect(() => {
    if (showDiditReviewTab && initialAction !== "handover" && !showDepositRefund && !showManagerSync && !showStockReview && !showPickupRecord) setSection("verification");
    else setSection((current) => current === "verification" ? "order" : current);
  }, [bookingId, initialAction, showDepositRefund, showManagerSync, showStockReview, showPickupRecord, showDiditReviewTab]);
  async function execute(operation: () => Promise<unknown>, onSaved = () => setNote("")) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await operation();
      onSaved();
    } catch (e: any) {
      setError(e.message ?? "The change could not be saved.");
    } finally {
      setBusy(false);
    }
  }
  async function suspendVerificationReuse(id: Parameters<typeof suspendReuse>[0]["bookingId"]) {
    const reason = reuseReason.trim();
    if (busy || reason.length < 10) return;
    setReuseStatus("");
    await execute(() => suspendReuse({ token, bookingId: id, reason }), () => {
      setReuseReason("");
      setReuseStatus("Verification reuse suspended.");
    });
  }
  if (b === undefined)
    return (
      <div
        role="status"
        className="mt-6 rounded-3xl border border-white/10 p-8 text-white/50"
      >
        Loading rental…
      </div>
    );
  if (!b) return <p className="mt-6 text-white/50">Rental unavailable.</p>;
  const recoveryHref = `/account?rental=${encodeURIComponent(b._id)}&next=verification`;
  const start = Math.min(...b.lineItems.map((x) => x.start)),
    end = Math.max(...b.lineItems.map((x) => x.end));
  const recheckNeedsReconciliation = b.diditCreationUnknown === true || !!b.diditRecoveredUnusedSessionId ||
    b.diditProviderPendingRevision != null || b.diditReviewClaim?.outcomeUnknown ||
    (b.diditSessionClaim?.leaseUntil ?? 0) > Date.now() ||
    !!b.diditReviewClaim && Date.now() - b.diditReviewClaim.startedAt < 90_000;
  const verificationTools = (
    <div className="mt-6">
      {b.documentAccountId ? <div className="mb-8"><h3 className="mb-4 text-sm font-semibold text-white">Saved verification documents</h3>
        {onOpenAccountDocuments && b.documentAccountEmail ? <button type="button" data-testid="rental-open-customer-documents" onClick={() => onOpenAccountDocuments({ accountId: String(b.documentAccountId), email: b.documentAccountEmail!, bookingId, controlId: "documents" })} className="rounded-xl border border-amber-200/25 bg-amber-200/5 px-4 py-3 text-sm text-amber-100 hover:bg-amber-200/10">Open customer documents →</button>
          : <AccountDocuments token={token} accountId={b.documentAccountId} verified={b.idVerifyStatus === "verified" && b.diditProviderPendingRevision == null} verificationExpiresAt={b.verificationExpiresAt ?? null} embedded />}</div> : <p className="mb-4 text-sm text-amber-200">No customer account is linked to these documents. Check the account before importing.</p>}
      <AdminDroneLicence token={token} bookingId={bookingId} />
      <h3 className="text-sm font-medium text-white">Identity & address · {identityStatusText(b.idVerifyStatus, b.diditProviderPendingRevision != null)}</h3>
      <p className="mt-2 text-sm text-white/50">{(staleVerificationReuseNote(b.verificationNote, b.idVerifyStatus, b.diditProviderPendingRevision != null) ? null : b.verificationNote) ?? identityStatusHint(b.idVerifyStatus, b.diditProviderPendingRevision != null)}</p>
      {b.diditSessionId && <a href="https://business.didit.me" target="_blank" rel="noreferrer" aria-label="Open Didit Business Console" className="mt-4 inline-flex max-w-full flex-col gap-1 rounded-xl border border-white/10 bg-white/[.025] px-3 py-2 text-xs text-accent-300 transition hover:border-white/20 hover:bg-white/[.045]"><span>Open Didit console ↗</span><span className="text-[11px] text-white/45">Identity verification → User verifications · search this ID</span><span className="break-all font-mono text-white/70">Session ID · {b.diditSessionId}</span></a>}
      {b.diditSessionId && <details className="mt-4 rounded-xl border border-white/10 p-3">
        <summary className="cursor-pointer text-xs font-medium text-white/70">Verification controls</summary>
        <label className="mt-3 block text-xs text-white/50">Reason to stop using this verification
          <textarea value={reuseReason} disabled={busy} onChange={event => { setReuseReason(event.target.value); setReuseStatus(""); }} rows={2} className="input mt-2 w-full" />
        </label>
        <button disabled={busy || reuseReason.trim().length < 10} onClick={() => void suspendVerificationReuse(b._id)} className="mt-3 rounded-full border border-amber-300/20 px-4 py-2 text-xs text-amber-200 disabled:opacity-30">Suspend verification reuse</button>
        <p className="mt-2 text-xs text-white/40">Stops reuse for future rentals; it does not delete saved documents.</p>
        {reuseStatus && <p role="status" data-testid="verification-reuse-suspension-status" className="mt-2 text-xs text-emerald-200">{reuseStatus}</p>}
      </details>}
      {MANUAL_BOOKING_VERIFICATION_READY && showDiditReviewTab && b.verificationProvider === "didit" && <ManualBookingVerification key={bookingId} token={token} booking={b} />}
      {b.status === "confirmed" && b.idVerifyStatus === "verified" && <div className="mt-4 rounded-xl border border-white/10 p-3"><p className="text-xs text-white/45">{b.verificationExpiresAt ? `Valid until ${new Date(b.verificationExpiresAt).toLocaleDateString("en-GB")}` : "Booking-specific approval"}{b.verificationReusedFrom ? " · reused automatic check" : ""}</p><p className="mt-2 text-xs text-amber-100/70">Requires a new check for this rental before handover. A chat message and email are queued.</p>{recheckNeedsReconciliation && <p role="status" className="mt-2 text-xs text-amber-100">Reconcile the current Didit operation before requesting a fresh check.</p>}<label className="mt-3 block text-xs text-white/50">Reason for a new check · team only<textarea value={note} onChange={e=>setNote(e.target.value)} rows={2} className="input mt-2 w-full" /></label><button disabled={busy || recheckNeedsReconciliation || note.trim().length < 10} onClick={()=>void execute(()=>reverify({token,bookingId:b._id,note}))} className="mt-3 rounded-full border border-amber-300/20 px-4 py-2 text-xs text-amber-200 disabled:opacity-30">Ask renter to verify again</button></div>}
      {b.idVerifyStatus !== "verified" && b.verificationProvider !== "didit" && <><label className="mt-5 block text-xs text-white/50">Evidence and decision reason · visible to the renter<textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} className="input mt-2 w-full" /></label><button disabled={busy || note.trim().length < 10} onClick={() => void execute(() => setIdentity({token, bookingId:b._id, status:"verified", note}))} className="mt-3 rounded-full border border-white/10 px-4 py-2 text-xs text-white/70 disabled:opacity-30">Approve verification on website</button></>}
    </div>
  );
  return (
    <section
      className="mt-6 rounded-3xl border border-white/[0.08] bg-[#141414] p-5 sm:p-7"
      aria-label="Rental workspace"
    >
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs text-accent-300">
            {rentalStageLabel(b)}
          </p>
          <h2 className="mt-2 font-display text-xl font-semibold text-white">
            {rentalTitle(b.lineItems[0]?.title ?? "Rental")}
          </h2>
          <p className="mt-2 break-all text-sm text-white/50">{b.guestEmail}</p>
          <p className="mt-1 text-xs text-white/40">
            {rentalDate(start, end)} · {formatGbp(b.total)}
          </p>
        </div>
        <div className="flex items-center gap-4">
          <button
            onClick={onChat}
            className="rounded-full bg-white px-4 py-2 text-xs font-medium text-black"
          >
            Open rental conversation →
          </button>
          <button
            onClick={onClose}
            aria-label="Close rental workspace"
            className="text-white/45"
          >
            ✕
          </button>
        </div>
      </header>
      {!showDiditReviewTab && <RentalVerificationSummary key={bookingId} bookingId={bookingId} token={token} admin/>}
      {emailUncertain && <section ref={recoveryCard} tabIndex={-1} aria-labelledby="rental-sign-in-help" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300/20 bg-gradient-to-br from-amber-200/10 to-white/[0.03] p-4">
        <div className="min-w-0">
          <h3 id="rental-sign-in-help" className="text-sm font-semibold text-amber-100">Rental sign-in help</h3>
          <p className="mt-1 text-xs leading-relaxed text-white/70">The original email may still arrive. Share the sign-in page if the renter needs help.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a className="rounded-full border border-white/15 px-3 py-2 text-xs text-white/90" href={recoveryHref} target="_blank" rel="noopener noreferrer">Open sign-in page</a>
          <button type="button" className="rounded-full border border-amber-300/30 bg-amber-200/10 px-3 py-2 text-xs text-amber-100" onClick={async () => {
            try {
              await navigator.clipboard.writeText(new URL(recoveryHref, window.location.origin).href);
              setCopyStatus("Link copied");
            } catch {
              setCopyStatus("Open the sign-in page to copy its address.");
            }
          }}>Copy link</button>
          <span role="status" className="text-xs text-white/65">{copyStatus}</span>
        </div>
      </section>}
      {b.identityRiskNotice && <p role="alert" className="mt-4 rounded-xl border border-amber-300/20 bg-amber-300/5 p-3 text-sm text-amber-100">Team notice: {b.identityRiskNotice}</p>}
      <nav aria-label="Rental workspace sections" className="mt-6 flex gap-2 overflow-x-auto border-b border-white/[0.06] pb-4">
        {tabs.map(([key, label]) => (
          <button
            key={key}
            aria-current={key === section ? "page" : undefined}
            aria-label={showDiditReviewTab && key === "verification" ? "Verification review needed" : label}
            onClick={() => {
              setSection(key);
              setError(null);
            }}
            className={`whitespace-nowrap rounded-full px-4 py-2 text-xs ${key === section ? "bg-white/10 text-white" : "text-white/40 hover:text-white"}`}
          >
            <span className="inline-flex items-center gap-2">
              {showDiditReviewTab && key === "verification" && <span aria-hidden="true" className="relative inline-flex h-2 w-2"><span className="absolute inline-flex h-full w-full rounded-full bg-amber-300 opacity-70 motion-safe:animate-ping" /><span className="relative inline-flex h-2 w-2 rounded-full bg-amber-300" /></span>}
              {label}
            </span>
          </button>
        ))}
      </nav>
      {error && (
        <p
          role="alert"
          className="mt-4 rounded-xl bg-rose-500/10 p-3 text-sm text-rose-200"
        >
          {error}
        </p>
      )}
      {section === "order" && showManagerSync && <RentalManagerDelivery token={token} bookingId={bookingId} />}
      {section === "order" && (
        <div className="mt-5 grid gap-6 lg:grid-cols-[1fr_1fr]">
          <div>
            <RentalKit items={b.lineItems} prices allPhotos />
            <RentalFulfilmentDetails booking={b} token={token} />
            <dl className="mt-5 grid grid-cols-2 gap-4 rounded-2xl bg-white/[0.025] p-4 text-xs">
              <div>
                <dt className="text-white/35">Refundable security</dt>
                <dd className="mt-1 text-white/75">
                  {formatGbp(b.depositAmount)}
                  {b.depositRefunded
                    ? ` · refunded ${formatGbp(b.depositRefundAmount ?? 0)}`
                    : ""}
                </dd>
              </div>
              <div>
                <dt className="text-white/35">Card hold</dt>
                <dd className="mt-1 text-white/75">
                  {formatGbp(b.depositHoldAmount ?? 0)} ·{" "}
                  {b.depositHoldStatus ?? "Unavailable"}
                </dd>
              </div>
              <div>
                <dt className="text-white/35">Agreement</dt>
                <dd className="mt-1 text-white/75">
                  {b.agreementName ? "Signed" : "Awaiting signature"}
                </dd>
              </div>
            </dl>
          </div>
          <div>
            {showDepositRefund && <DepositRefundStatus token={token} bookingId={bookingId} capturedHold={initialAction === "captured-refund-status"} />}
            {showDepositRefund && b.status === "returned" && !!b.returnDecision && (b.returnStatementStored || !!b.returnStatement) && <ReturnRefundObservation token={token} bookingId={bookingId} />}
            <RentalOrderTools token={token} bookingId={bookingId} showBookingContext={false} showManagerDelivery={!showManagerSync} showReturn={!showDepositRefund} showPriceTools focusStockReview={showStockReview} focusPickupRecord={showPickupRecord} initialMode={initialAction==="change"?"add":initialAction==="dates"?"reschedule":initialAction==="refund"||initialAction==="discount"?"refund":undefined} />
          </div>
          {!showDiditReviewTab && <div className="lg:col-span-2">
            <details className="rounded-2xl border border-white/[.08] bg-white/[.02] px-4 py-3">
              <summary className="cursor-pointer text-xs font-medium text-white/70">Verification files & controls</summary>
              {verificationTools}
            </details>
          </div>}
        </div>
      )}
      {section === "verification" && showDiditReviewTab && <div className="mt-6"><RentalVerificationSummary key={bookingId} bookingId={bookingId} token={token} admin/>{verificationTools}</div>}
    </section>
  );
}
