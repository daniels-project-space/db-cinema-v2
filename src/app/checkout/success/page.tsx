"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { IconTicket, IconArrowRight } from "@/components/icons";
import { useSearchParams } from "next/navigation";
import { useAction } from "convex/react";
import { api } from "@cvx/_generated/api";
import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import { PostBookingExtras } from "@/components/checkout/PostBookingExtras";
import { useCart } from "@/components/cart/CartProvider";
import { useAccount } from "@/components/account/AccountProvider";
import { VerificationProgress } from "@/components/rentals/VerificationProgress";
import { WhatHappensNext } from "@/components/checkout/WhatHappensNext";
import { tierByKey } from "@/lib/membership";
import { loadStripe } from "@stripe/stripe-js";
import { ANALYTICS_CONSENT_EVENT, trackPurchase } from "@/lib/analytics";
import { trackMetaPurchase } from "@/lib/metaPixel";
import { rentalPricingDays } from "../../../../shared/rentalDuration";
import { browserCheckoutStorage } from "@/lib/checkoutDraft";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { approvedStripeCheckoutUrl } from "@/lib/chatLinks";
import { checkoutPaymentBasket, clearCheckoutPayment, clearCheckoutResume, clearTerminalCheckoutPayment, clearPaidCheckoutDraft } from "@/lib/checkoutResume";
import { refreshBoundCheckoutPayment } from "@/lib/useBoundCheckoutPayment";
import { isStripeCheckoutReference } from "../../../../shared/stripeCheckoutReference";

const PAYMENT_CHECK_DELAY_MS = 12_000;
const PENDING_PAYMENT_RECHECK_MS = [2_000, 4_000, 8_000];

function SuccessInner() {
  const params = useSearchParams();
  const references = params.getAll("session_id");
  const sessionId = references.length === 1 && isStripeCheckoutReference(references[0]) ? references[0] : null;
  return <SuccessSession key={sessionId ?? "missing"} sessionId={sessionId} />;
}

function SuccessSession({sessionId}: {sessionId: string | null}) {
  const finalize = useAction(api.checkout.finalize);
  const syncAddition=useAction(api.rentalAdditions.sync);
  const [additionId,setAdditionId]=useState<string|null>(null);
  const syncHold = useAction(api.checkout.syncHold);
  const { hydrated, checkoutScope, items, clearIfCheckoutFingerprintAsync } = useCart();
  const account = useAccount();
  const activeCheckoutScope = useRef(checkoutScope);
  activeCheckoutScope.current = checkoutScope;

  const [state, setState] = useState<"working" | "paid" | "unpaid" | "expired" | "closed" | "returned" | "error">(
    "working",
  );
  const [bookingId, setBookingId] = useState<string | null>(null);
  const [membership, setMembership] = useState<string | null>(null);
  const [cardSaved, setCardSaved] = useState(false);
  const [inventoryReview, setInventoryReview] = useState(false);
  const [dateCorrectionRequired, setDateCorrectionRequired] = useState(false);
  const [dateStockTransferPending, setDateStockTransferPending] = useState(false);
  const [savedCardReview, setSavedCardReview] = useState(false);
  const [confirmationReview, setConfirmationReview] = useState<"credit" | "insurance" | null>(null);
  const [swapStatus, setSwapStatus] = useState<string | null>(null);
  const [deliveryStatus, setDeliveryStatus] = useState<"confirmed" | "review" | null>(null);
  const [extensionStatus, setExtensionStatus] = useState<"applied" | "not_applied" | null>(null);
  const [priceAdjustmentStatus, setPriceAdjustmentStatus] = useState<"applied" | "not_applied" | null>(null);
  const [holdStatus, setHoldStatus] = useState<string | null>(null);
  const [holdSecret, setHoldSecret] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [delayedPaymentCheck, setDelayedPaymentCheck] = useState(false);
  const [cleanupAttempt, setCleanupAttempt] = useState(0);
  const [cleanupNeedsAttention, setCleanupNeedsAttention] = useState(false);
  const [cleanupRetrying, setCleanupRetrying] = useState(false);
  const [originalRentalCheckout, setOriginalRentalCheckout] = useState(false);
  const [resumeUrl, setResumeUrl] = useState<string | null>(null);
  const [checkoutPaused, setCheckoutPaused] = useState(false);
  const [resumeReservationUnavailable, setResumeReservationUnavailable] = useState(false);
  const [unpaidReview, setUnpaidReview] = useState(false);
  const [unpaidReleasePending, setUnpaidReleasePending] = useState(false);
  const resumeOnAttempt = useRef<number | null>(null);
  const resumeCheckoutScope = useRef<string | null>(null);
  const requestedAttempt = useRef(0);
  const focusAfterCheck = useRef(false);
  const focusedPaymentStatus = useRef<HTMLElement | null>(null);
  const paymentResultRegion = useRef<HTMLDivElement>(null);
  const basketRefreshButton = useRef<HTMLButtonElement>(null);
  const pending = useRef<{attempt: number; scope: string | null; request: ReturnType<typeof finalize>; promise: ReturnType<typeof finalize>} | null>(null);
  const holdApproval = useRef<{secret: string; promise: Promise<string>} | null>(null);
  const [holdApprovalDelayed, setHoldApprovalDelayed] = useState(false);
  const swapAwaitingSettlement = swapStatus === "pending" || swapStatus === "exchange_pending" || swapStatus === "refund_pending";
  const additionAwaitingSettlement = !!additionId && (holdStatus === "needs_review" || holdStatus === "refund_pending");
  const bankApprovalNeedsCheck = (!!additionId || cardSaved) && holdStatus === "requires_action" && holdApprovalDelayed;

  useEffect(() => {
    if (!sessionId) return;
    let active = true;
    if (!pending.current || pending.current.attempt !== attempt) {
      const scope = activeCheckoutScope.current;
      const resumeUnpaid = !!scope && checkoutPaymentBasket(browserCheckoutStorage(), sessionId, Date.now(), scope) !== null;
      const request = finalize({ sessionId, ...(resumeUnpaid ? { resumeUnpaid: true } : {}) });
      pending.current = { attempt, scope, request, promise: withActionDeadline(request, "Payment status check timed out") };
    }
    const check = pending.current;
    const showResult = (r: Awaited<ReturnType<typeof finalize>>) => {
      if (!active || requestedAttempt.current !== attempt) return;
      if (typeof r?.paid !== "boolean") {
        setState("error");
        return;
      }
      if (r.paid) {
        if (r.closed && !r.additionId) {
          setBookingId(r.bookingId);
          setOriginalRentalCheckout(r.originalRentalCheckout === true);
          setState(r.rentalReturned ? "returned" : "closed");
          return;
        }
        setBookingId(r.bookingId);
        setCardSaved(!!r.cardSaved);
        setInventoryReview(!!r.inventoryReview);
        setDateCorrectionRequired(r.dateCorrectionRequired === true);
        setDateStockTransferPending(r.dateStockTransferPending === true);
        setSavedCardReview(r.savedCardReview === true);
        setConfirmationReview(r.confirmationReview ?? null);
        setSwapStatus(r.swapStatus ?? null);
        setDeliveryStatus(r.deliveryStatus ?? null);
        setExtensionStatus(r.extensionStatus ?? null);
        setPriceAdjustmentStatus(r.priceAdjustmentStatus ?? null);
        setAdditionId(r.additionId??null);
        setMembership((r as any).membership ?? null);
        const nextHoldStatus = r.holdStatus ?? null;
        const nextHoldSecret = r.holdClientSecret ?? null;
        setHoldStatus(nextHoldStatus);
        setHoldSecret(nextHoldSecret);
        if (nextHoldStatus !== "requires_action") setHoldApprovalDelayed(false);
        else if (holdApproval.current?.secret !== nextHoldSecret) setHoldApprovalDelayed(!nextHoldSecret);
        setOriginalRentalCheckout(r.originalRentalCheckout === true);
        setState("paid");
      } else if (r.expired) {
        setBookingId(r.bookingId);
        setOriginalRentalCheckout(r.originalRentalCheckout === true);
        setState("expired");
      } else {
        setCheckoutPaused(r.checkoutPaused === true);
        setResumeReservationUnavailable(r.resumeReservationUnavailable === true);
        setUnpaidReview(r.unpaidReview === true);
        setUnpaidReleasePending(r.unpaidReleasePending === true);
        const currentUrl = !r.checkoutPaused && !r.resumeReservationUnavailable && !r.unpaidReview && !r.unpaidReleasePending
          && activeCheckoutScope.current
          && pending.current?.scope === activeCheckoutScope.current
          && checkoutPaymentBasket(browserCheckoutStorage(), sessionId, Date.now(), activeCheckoutScope.current) !== null
          ? approvedStripeCheckoutUrl(r.resumeUrl, sessionId) : null;
        if (currentUrl && resumeOnAttempt.current === attempt && resumeCheckoutScope.current === activeCheckoutScope.current) {
          window.location.assign(currentUrl);
          return;
        }
        setResumeUrl(currentUrl);
        setState("unpaid");
      }
    };
    void check.promise.then(showResult).catch(() => {
      if (!active || requestedAttempt.current !== attempt) return;
      setState("error");
      void check.request.then(result => {
        if (result?.paid === true && check.scope === activeCheckoutScope.current) showResult(result);
      }).catch(() => {});
    });
    return () => { active = false; };
  }, [sessionId, attempt, finalize]);

  useEffect(() => {
    if (!sessionId || state !== "working") return;
    const timer = setTimeout(() => setDelayedPaymentCheck(true), PAYMENT_CHECK_DELAY_MS);
    return () => clearTimeout(timer);
  }, [sessionId, state, attempt]);

  const checkPaymentAgain = useCallback((resume = false) => {
    if (requestedAttempt.current !== attempt) return false;
    const nextAttempt = attempt + 1;
    requestedAttempt.current = nextAttempt;
    resumeOnAttempt.current = resume ? nextAttempt : null;
    resumeCheckoutScope.current = resume ? activeCheckoutScope.current : null;
    setDelayedPaymentCheck(false);
    setState("working");
    setAttempt(nextAttempt);
    return true;
  }, [attempt]);

  const checkFromAction = (resume = false) => {
    if (checkPaymentAgain(resume)) {
      focusAfterCheck.current = true;
      focusedPaymentStatus.current = null;
    }
  };

  useEffect(() => {
    if (!sessionId || !checkoutScope || state !== "unpaid" || pending.current?.scope === checkoutScope) return;
    if (checkoutPaymentBasket(browserCheckoutStorage(), sessionId, Date.now(), checkoutScope) !== null) checkPaymentAgain();
  }, [sessionId, checkoutScope, state, checkPaymentAgain]);

  useEffect(() => {
    if (!sessionId || !checkoutScope || !originalRentalCheckout ||
      (state !== "expired" && state !== "closed" && state !== "returned")) return;
    if (clearTerminalCheckoutPayment(browserCheckoutStorage(), sessionId, Date.now(), checkoutScope)) refreshBoundCheckoutPayment();
  }, [sessionId, checkoutScope, state, originalRentalCheckout]);

  useEffect(() => {
    if (!focusAfterCheck.current) return;
    const heading = document.getElementById(state === "working" && !delayedPaymentCheck
      ? "checkout-result-checking" : "checkout-result-heading") ?? paymentResultRegion.current;
    const activeElement = document.activeElement;
    if (activeElement !== document.body && activeElement !== focusedPaymentStatus.current) {
      focusAfterCheck.current = false;
    } else if (heading) {
      if (heading !== activeElement) heading.focus({ preventScroll: true });
      focusedPaymentStatus.current = heading;
    }
    if (state !== "working") {
      focusAfterCheck.current = false;
      focusedPaymentStatus.current = null;
    }
  }, [state, delayedPaymentCheck]);

  useEffect(() => {
    const openPayment = state === "unpaid" || state === "error" || (state === "working" && !!resumeUrl);
    const openReview = state === "paid" && ((!bookingId && !membership) || savedCardReview || dateStockTransferPending || dateCorrectionRequired || !!confirmationReview || inventoryReview
      || deliveryStatus === "review" || swapAwaitingSettlement || additionAwaitingSettlement || bankApprovalNeedsCheck);
    if (!openPayment && !openReview) return;
    const checkRestoredReceipt = (event: PageTransitionEvent) => {
      if (event.persisted) {
        resumeOnAttempt.current = null;
        checkPaymentAgain();
      }
    };
    window.addEventListener("pageshow", checkRestoredReceipt);
    return () => window.removeEventListener("pageshow", checkRestoredReceipt);
  }, [state, resumeUrl, bookingId, membership, savedCardReview, dateStockTransferPending, dateCorrectionRequired, confirmationReview, inventoryReview, deliveryStatus, swapAwaitingSettlement, additionAwaitingSettlement, bankApprovalNeedsCheck, checkPaymentAgain]);

  useEffect(() => {
    if (state !== "unpaid" || resumeUrl || checkoutPaused || resumeReservationUnavailable || unpaidReview || unpaidReleasePending) return;
    const delay = PENDING_PAYMENT_RECHECK_MS[attempt];
    if (delay === undefined) return;
    const timer = setTimeout(() => checkPaymentAgain(), delay);
    return () => clearTimeout(timer);
  }, [state, resumeUrl, checkoutPaused, resumeReservationUnavailable, unpaidReview, unpaidReleasePending, attempt, checkPaymentAgain]);

  useEffect(() => {
    if (!sessionId || state !== "paid" || !originalRentalCheckout || !hydrated || !checkoutScope) return;
    const storage = browserCheckoutStorage();
    const expected = checkoutPaymentBasket(storage, sessionId, Date.now(), checkoutScope);
    const finishRefresh = () => {
      if (document.activeElement === basketRefreshButton.current) {
        (document.getElementById("checkout-result-heading") ?? paymentResultRegion.current)?.focus();
      }
      setCleanupRetrying(false);
      setCleanupNeedsAttention(false);
    };
    if (!expected) {
      finishRefresh();
      return;
    }
    let active = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const isCurrent = () => checkoutPaymentBasket(storage, sessionId, Date.now(), checkoutScope) === expected;
    void clearIfCheckoutFingerprintAsync(expected, isCurrent, sessionId).then((cleared) => {
      if (isCurrent()) {
        if (cleared) clearPaidCheckoutDraft(storage, sessionId, checkoutScope);
        clearCheckoutPayment(storage);
        if (cleared) clearCheckoutResume(storage);
        refreshBoundCheckoutPayment();
      }
      if (active) finishRefresh();
    }).catch(() => {
      if (!active) return;
      if (!isCurrent()) finishRefresh();
      else if (cleanupAttempt < 6) retry = setTimeout(() => setCleanupAttempt(value => value + 1), Math.min(1000 * 2 ** cleanupAttempt, 16000));
      else {
        setCleanupRetrying(false);
        setCleanupNeedsAttention(true);
      }
    });
    return () => { active = false; if (retry) clearTimeout(retry); };
  }, [sessionId, state, originalRentalCheckout, hydrated, checkoutScope, items, clearIfCheckoutFingerprintAsync, cleanupAttempt]);

  useEffect(() => {
    if (state !== "paid" || !sessionId || !holdSecret || holdStatus !== "requires_action") return;
    const key = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
    if (!key) {
      setHoldApprovalDelayed(true);
      return;
    }
    let alive = true;
    const isCurrent = () => alive && requestedAttempt.current === attempt;
    if (holdApproval.current?.secret !== holdSecret) {
      const approval = loadStripe(key).then(async (stripe) => {
        if (!stripe) return "requires_action";
        const result = await stripe.confirmCardPayment(holdSecret);
        if (result.error) return "failed";
        const updated = additionId ? await syncAddition({ sessionId }) : await syncHold({ sessionId });
        return updated.status;
      });
      holdApproval.current = { secret: holdSecret, promise: approval };
    }
    const approval = holdApproval.current.promise;
    // The deadline changes the display. The original approval and its server reconciliation can still finish.
    void withActionDeadline(approval, "Hold approval check timed out").catch(() => {
      if (isCurrent()) setHoldApprovalDelayed(true);
    });
    void approval.then(status => {
      if (!isCurrent()) return;
      setHoldStatus(status);
      setHoldSecret(null);
      setHoldApprovalDelayed(status === "requires_action");
    }).catch(() => {
      if (!isCurrent()) return;
      setHoldApprovalDelayed(true);
      setHoldSecret(null);
    });
    return () => { alive = false; };
  }, [state, sessionId, holdSecret, holdStatus, syncHold, additionId, syncAddition, attempt]);

  const purchaseEligible = state === "paid" && originalRentalCheckout && !!bookingId && !!sessionId;
  const { data: purchaseBooking } = useOptionalConvexQuery(
    api.bookings.verificationProgress,
    purchaseEligible
      ? { bookingId: bookingId as any, checkoutSessionId: sessionId!, token: account.token ?? undefined, includePurchase: true }
      : "skip",
  );
  useEffect(() => {
    const purchase = purchaseBooking?.purchase;
    if (!purchaseEligible || !bookingId || !sessionId || !purchase) return;
    const items = purchase.items.map((line) => {
      const quantity = line.quantity > 0 ? line.quantity : 1;
      let rental_days: number | undefined;
      try {
        rental_days = rentalPricingDays(line.start, line.end, line.pickupTime, line.returnTime);
      } catch {
        rental_days = undefined;
      }
      return {
        item_id: line.itemId,
        item_name: line.title,
        price: line.total / quantity,
        quantity,
        rental_days,
      };
    });
    const send = () => {
      trackPurchase({
        transactionId: bookingId,
        dedupeId: sessionId,
        value: purchase.total,
        currency: purchase.currency,
        items,
      });
      trackMetaPurchase({ bookingId, value: purchase.total });
    };
    send();
    window.addEventListener(ANALYTICS_CONSENT_EVENT, send);
    return () => window.removeEventListener(ANALYTICS_CONSENT_EVENT, send);
  }, [purchaseEligible, sessionId, bookingId, purchaseBooking]);

  if (!sessionId)
    return <Msg title="Payment link unavailable" body="Open the payment link from your rental conversation or contact the team for help." contact />;
  if (state === "working") {
    if (delayedPaymentCheck) return (
      <Msg title="Payment check is taking longer" body="Check again for the latest result. If you already paid, please don’t make another payment." onRetry={() => checkFromAction()} contact supportReference={sessionId} />
    );
    return (
      <main aria-labelledby="checkout-result-checking" className="mx-auto max-w-xl px-6 py-24 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center">
          <span aria-hidden="true" className="h-10 w-10 motion-safe:animate-spin rounded-full border-2 border-accent-400/20 border-t-accent-400" />
        </div>
        <div role="status" aria-atomic="true">
          <h1 id="checkout-result-checking" tabIndex={-1} className="hud-label mt-6">Confirming payment</h1>
          <p className="mt-2 text-white/70">We’re checking your payment. Please don’t pay again.</p>
        </div>
      </main>
    );
  }
  if (state === "unpaid") {
    if (checkoutPaused) return <Msg title="Checkout is paused" body="You can check the same payment again here. Please wait before starting another checkout." onRetry={() => checkFromAction()} contact supportReference={sessionId} />;
    if (resumeReservationUnavailable) return <Msg title="We can’t reopen this checkout yet" body="We couldn’t verify the original equipment reservation. Check this payment again or contact the team before starting another checkout." onRetry={() => checkFromAction()} contact supportReference={sessionId} />;
    if (unpaidReleasePending) return <Msg title="Closing your expired checkout" body="Stripe confirmed this checkout ended unpaid. We’re releasing the equipment before you can start a new checkout." onRetry={() => checkFromAction()} contact supportReference={sessionId} />;
    if (unpaidReview) return <Msg title="Payment status needs checking" body="The checkout link has expired, but we’re still checking the original payment. Please wait before paying again. If you need help, contact the team." onRetry={() => checkFromAction()} contact supportReference={sessionId} />;
    if (resumeUrl && checkoutScope && checkoutPaymentBasket(browserCheckoutStorage(), sessionId, Date.now(), checkoutScope) !== null)
      return <Msg title="Your Stripe checkout is still open" body="Continue the same checkout to finish paying for this rental." onResume={() => checkFromAction(true)} onRetry={() => checkFromAction()} />;
    return (
      <Msg title="Payment not confirmed yet" body={attempt < PENDING_PAYMENT_RECHECK_MS.length ? "We’ll check again shortly. If you already paid, please wait before trying another payment." : "Check the payment status here or contact the team before trying again."} onRetry={() => checkFromAction()} contact supportReference={sessionId} />
    );
  }
  if (state === "expired")
    return <Msg title="Checkout link expired" body={bookingId ? "Open your rental conversation for the current details and payment options." : originalRentalCheckout ? "Return to your kit to review availability and start a new checkout." : "Contact the team if you need help getting a new checkout link."} cta={originalRentalCheckout} contact={!originalRentalCheckout && !bookingId} accountRental={bookingId} />;
  if (state === "returned")
    return <Msg title="Rental completed" body="The equipment has been marked as returned. Open your rental conversation for the booking details." accountRental={bookingId} contact={!bookingId} />;
  if (state === "closed")
    return <Msg title="This booking is closed" body="Please don’t pay again for this booking. Contact the team if you have a question about a charge or refund." accountRental={bookingId} contact />;
  if (state === "error")
    return <Msg title="We couldn’t check your payment" body="Please check again before making another payment. If you still need help, contact the team with your checkout reference." onRetry={() => checkFromAction()} contact supportReference={sessionId} />;

  const cleanupNotice = cleanupNeedsAttention && <div className="mx-auto mt-4 max-w-xl rounded-2xl border border-amber-300/30 bg-amber-300/5 p-4 text-sm text-amber-100">
    <p role="status">{cleanupRetrying ? "Refreshing the basket for this payment…" : "Your payment is recorded, but your basket hasn’t refreshed yet. Please don’t pay again."}</p>
    <button ref={basketRefreshButton} type="button" className="mt-1 min-h-11 underline aria-disabled:opacity-70" aria-disabled={cleanupRetrying} onClick={() => {
      if (cleanupRetrying) return;
      setCleanupRetrying(true);
      setCleanupAttempt(0);
    }}>{cleanupRetrying ? "Refreshing…" : "Retry basket refresh"}</button>
  </div>;
  if (dateStockTransferPending) return <><Msg title="Checking your new rental dates" body="Your payment is recorded. We’re checking equipment for the new dates. Wait for confirmation before collecting the kit." onRetry={() => checkFromAction()} accountRental={bookingId} contact={!bookingId} />{cleanupNotice}</>;
  if (dateCorrectionRequired) return <><Msg title="Pickup needs a new time" body="Your payment is recorded, but the scheduled pickup time has passed and the rental is still unconfirmed. Open your rental conversation to arrange a new time. Please don’t pay again." onRetry={() => checkFromAction()} accountRental={bookingId} contact={!bookingId} />{cleanupNotice}</>;
  if (savedCardReview) return <><Msg title="Payment received · card check" body="We’ve recorded your payment and are checking the card saved for this rental. Your booking is still unconfirmed. Please don’t pay again." onRetry={() => checkFromAction()} accountRental={bookingId} contact={!bookingId} />{cleanupNotice}</>;
  if (confirmationReview) return <><Msg
    title={confirmationReview === "credit" ? "Account credit under review" : "Insurance capacity under review"}
    body={confirmationReview === "credit"
      ? "Your checkout is recorded. We’re checking the account credit used for this rental. Your booking is still unconfirmed. Please don’t pay again."
      : "Your checkout is recorded. We’re checking insurance capacity for the equipment on your rental dates. Your booking is still unconfirmed. Please don’t pay again."}
    accountRental={bookingId} contact={!bookingId} onRetry={() => checkFromAction()}
  />{cleanupNotice}</>;
  if (inventoryReview) return <><Msg title="Payment received · stock review" body="Your rental is not confirmed yet. The team is checking equipment availability. Please do not pay again." onRetry={() => checkFromAction()} accountRental={bookingId} contact={!bookingId} />{cleanupNotice}</>;
  if (deliveryStatus === "confirmed") return <Msg title="Delivery confirmed" body="Your rental conversation has the updated delivery details." accountRental={bookingId} />;
  if (deliveryStatus === "review") return <Msg title="Delivery payment under review" body="Your payment was received. Delivery is not confirmed yet. Check your rental conversation for updates and please do not pay again." onRetry={() => checkFromAction()} accountRental={bookingId} />;
  if (extensionStatus === "applied") return <Msg title="Extension confirmed" body="Your rental conversation has the updated return dates and times for the items you extended." accountRental={bookingId} />;
  if (extensionStatus === "not_applied") return <Msg title="Extension not applied" body="Your original return times still apply. Check your rental conversation for the payment update and please do not pay again." accountRental={bookingId} />;
  if (priceAdjustmentStatus === "applied") return <Msg title="Rental price updated" body="See the updated price in your rental conversation." accountRental={bookingId} />;
  if (priceAdjustmentStatus === "not_applied") return <Msg title="Rental price change not applied" body="Your original price still applies. Check your rental conversation for the payment update and please do not pay again." accountRental={bookingId} />;

  if (swapStatus === "exchange_pending") return <Msg title="Equipment change payment received" body="Your existing rental remains in place while the team completes the exchange. Check your rental conversation before exchanging the equipment." onRetry={() => checkFromAction()} accountRental={bookingId} />;
  if (swapStatus === "refund_pending") return <Msg title="Equipment change not completed" body="The extra payment is being reconciled for a refund. Check your rental conversation for updates and please do not pay again." onRetry={() => checkFromAction()} accountRental={bookingId} />;
  if(swapStatus)return <Msg title={swapStatus === "applied" ? "Equipment change confirmed" : swapStatus === "refunded" ? "Equipment change not completed" : "Equipment change being checked"} body={swapStatus === "applied" ? "Your rental conversation now shows the updated equipment." : swapStatus === "refunded" ? "Your original equipment is unchanged and the extra payment has been refunded. Check your rental conversation for details." : "Your payment was received. We’re checking your equipment change. Please don’t pay again."} accountRental={bookingId} onRetry={swapAwaitingSettlement ? () => checkFromAction() : undefined} />;

  if(additionId){
    switch (holdStatus) {
      case "held":
      case "scheduled":
        return <Msg title="Items added to your rental" body="Your order and rental conversation now include the extra items." accountRental={bookingId} />;
      case "draft_applied":
        return <Msg title="Equipment update saved" body="Open your rental conversation to see the updated kit and any remaining booking steps." accountRental={bookingId} />;
      case "needs_review":
        return <Msg title="Equipment update under review" body="The team is checking equipment availability and your payment. Please do not pay again." accountRental={bookingId} onRetry={() => checkFromAction()} />;
      case "refund_pending":
        return <Msg title="Equipment update not applied" body="Your refund is processing. Check your rental conversation for updates." onRetry={() => checkFromAction()} accountRental={bookingId} />;
      case "expired":
        return <Msg title="Equipment update not applied" body="The payment link has closed. Check your rental conversation for the payment outcome before trying again." accountRental={bookingId} />;
      case "refunded":
        return <Msg title="Equipment update not applied" body="The extra payment has been refunded. Check your rental conversation for details." accountRental={bookingId} />;
      case "requires_action":
        return <Msg title={holdApprovalDelayed ? "Bank approval still being checked" : "Bank approval needed"}
          body={holdApprovalDelayed
            ? "We’ll update this page when we hear back from your bank. If needed, check the same payment again."
            : "Complete the bank approval to add these items. You can resume it in your rental conversation."}
          accountRental={bookingId} onRetry={bankApprovalNeedsCheck ? () => checkFromAction() : undefined} />;
      default:
        return <Msg title="Equipment update pending" body="The extra items are still pending. Check your rental conversation before trying another payment." accountRental={bookingId} />;
    }
  }

  if (cardSaved) {
    const needsAction = holdStatus === "requires_action";
    const failed = holdStatus === "failed";
    const body = needsAction
      ? holdApprovalDelayed
        ? "We couldn’t confirm the hold yet. Check the same approval again or open your rental conversation."
        : "Your bank needs you to approve the hold. Open your rental conversation for the next step."
      : failed
        ? "Your card was saved, but the hold could not be authorised. Open your rental conversation to resolve it before pickup."
        : holdStatus === "held"
          ? "Your rental card has been updated and the hold is authorised."
          : holdStatus === "scheduled" || holdStatus === "processing"
            ? "Your card was saved. The hold is scheduled or being checked. See the latest status in your rental conversation."
            : "Your rental card was updated. Check your rental conversation for its current security status.";
    return <Msg title={holdApprovalDelayed && needsAction ? "Bank approval still being checked" : needsAction ? "Bank approval needed" : failed ? "Card hold needs attention" : "Card saved"}
      body={body} accountRental={bookingId} contact={!bookingId} onRetry={bankApprovalNeedsCheck ? () => checkFromAction() : undefined} />;
  }

  // membership subscription confirmation
  if (membership && !bookingId) {
    const t = tierByKey(membership);
    return (
      <><SiteHeader /><main aria-labelledby="checkout-result-heading" className="mx-auto max-w-2xl px-6 py-16 text-center">
        <div className="page-in mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-amber-400/15 text-amber-300 shadow-[0_0_44px_-8px_rgba(251,191,36,0.5)]">
          <IconTicket className="h-8 w-8" />
        </div>
        <div role="status" aria-atomic="true">
          <h1 id="checkout-result-heading" tabIndex={-1} className="mt-5 font-display text-3xl font-bold text-white sm:text-4xl">
            Welcome to <span className="serif-accent gradient-text text-[1.06em]">{t?.name ?? "membership"}</span>
          </h1>
          <p className="mt-3 text-white/70">View your plan, rental credit and available benefits in your account.</p>
        </div>
        <Link href="/account#membership" className="btn-primary mt-8 inline-flex min-h-11 items-center gap-2 px-7 py-3">
          View membership
          <IconArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </main></>
    );
  }

  if (!bookingId) return <Msg title="Payment received" body="Your rental is still unconfirmed. Check the original payment again or contact the team. Please don’t pay again." onRetry={() => checkFromAction()} contact accountLink supportReference={sessionId} />;

  return <><div ref={paymentResultRegion} tabIndex={-1} role="region" aria-label="Rental verification">
    <VerificationProgress bookingId={bookingId} checkoutSessionId={sessionId} presentation="page" />
  </div><div className="px-6 pb-12"><WhatHappensNext bookingId={bookingId} checkoutSessionId={sessionId} /><PostBookingExtras bookingId={bookingId} checkoutSessionId={sessionId} /></div>{cleanupNotice}</>;
}

function Msg({
  title,
  body,
  cta,
  contact,
  onRetry,
  accountRental,
  accountLink,
  onResume,
  supportReference,
}: {
  title: string;
  body: string;
  cta?: boolean;
  contact?: boolean;
  onRetry?: () => void;
  accountRental?: string | null;
  accountLink?: boolean;
  onResume?: () => void;
  supportReference?: string;
}) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const manualReference = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (copyState === "failed") {
      manualReference.current?.focus();
      manualReference.current?.select();
    }
  }, [copyState]);
  async function copyReference() {
    if (!supportReference) return;
    try {
      await navigator.clipboard.writeText(supportReference);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }
  return (
    <><SiteHeader /><main aria-labelledby="checkout-result-heading" className="section-window mx-auto max-w-xl px-4 py-10 sm:px-6 sm:py-20">
      <div className="rounded-3xl border border-[#b99462]/35 bg-[radial-gradient(ellipse_at_0%_0%,#b58a5524,transparent_63%),linear-gradient(145deg,#222022,#151416)] px-4 py-6 text-center shadow-[0_20px_65px_#0005,inset_0_1px_0_#fff1] sm:px-8 sm:py-9">
      <div role="status" aria-atomic="true">
        <h1 id="checkout-result-heading" tabIndex={-1} className="font-display text-2xl font-bold text-white/90">{title}</h1>
        <p className="mx-auto mt-3 max-w-sm text-sm leading-relaxed text-white/70 sm:text-base">{body}</p>
      </div>
      {(onResume || onRetry || accountRental || accountLink || contact || cta) && <div className="mx-auto mt-6 flex w-full max-w-sm flex-col items-stretch justify-center gap-2 sm:max-w-none sm:flex-row sm:flex-wrap">
      {onResume && <button type="button" onClick={onResume} className="btn-primary inline-flex min-h-11 min-w-0 items-center justify-center px-4 py-3">Continue to Stripe</button>}
      {onRetry && (
        <button type="button" onClick={onRetry} className={`${onResume ? "btn-secondary" : "btn-primary"} inline-flex min-h-11 min-w-0 items-center justify-center px-4 py-3`}>
          Check payment again
        </button>
      )}
      {accountRental && <Link href={`/account?rental=${encodeURIComponent(accountRental)}#chat`} className={`${onRetry || onResume ? "btn-secondary" : "btn-primary"} inline-flex min-h-11 min-w-0 items-center justify-center px-4 py-3`}>Open rental conversation</Link>}
      {accountLink && <Link href="/account" className="btn-secondary inline-flex min-h-11 min-w-0 items-center justify-center px-4 py-3">Open your account</Link>}
      {contact && <Link href="/contact" className="inline-flex min-h-11 items-center justify-center px-4 text-accent-300 underline underline-offset-4">Contact the team</Link>}
      {cta && (
        <Link
          href="/cart"
          className="arrow-link inline-flex min-h-11 items-center justify-center gap-1 px-4 text-accent-400 hover:text-accent-300"
        >
          Back to kit <span className="arrow">→</span>
        </Link>
      )}
      </div>}
      {supportReference && <div className="mt-4">
        <button type="button" className="min-h-11 rounded-lg px-3 text-xs text-white/70 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-100" onClick={() => void copyReference()}>Copy checkout reference</button>
        <p role="status" className="text-xs text-white/65">{copyState === "copied" ? "Checkout reference copied." : copyState === "failed" ? "Select and copy the reference below." : ""}</p>
        {copyState === "failed" && <input ref={manualReference} aria-label="Checkout reference" className="input mt-2 w-full min-w-0 text-xs" readOnly value={supportReference} />}
      </div>}
      </div>
    </main></>
  );
}

export default function SuccessPage() {
  return <Suspense fallback={<Msg title="Loading…" body="" />}><SuccessInner /></Suspense>;
}
