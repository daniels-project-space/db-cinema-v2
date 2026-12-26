"use client";
import { PayerLinkButton } from "@/components/account/PayerLinkButton";
import { RentalExtensionPanel } from "@/components/rentals/RentalExtensionPanel";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAction } from "convex/react";
import { api } from "@cvx/_generated/api";
import { RentalKit } from "@/components/rentals/RentalKit";
import { VerificationLink } from "@/components/rentals/VerificationProgress";
import { formatGbp } from "@/lib/pricing";
import { rentalTitle } from "@/lib/rentalPresentation";
import { renterFacingError } from "@/lib/renterFacingError";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { assertUnpaidCancellationReceipt } from "@/lib/unpaidCancellationReceipt";
import { BookingReview } from "@/components/account/BookingReview";
import { StatusPill } from "@/components/account/StatusPill";
import { CancelButton } from "@/components/account/CancelButton";
import { BookingProgress } from "@/components/account/BookingProgress";
import { PickupHold } from "@/components/account/PickupHold";
import { HoldRenewal } from "@/components/account/HoldRenewal";
import { RentalAdditionApproval } from "@/components/rentals/RentalAdditionApproval";
import { LateFeeApproval } from "@/components/account/LateFeeApproval";
import { AuthenticatedBookingDownload } from "@/components/account/AuthenticatedBookingDownload";
import { ProductionBillingSummary } from "@/components/checkout/ProductionBillingFields";
import { ForgotEssentialsStrip } from "@/components/rentals/ForgotEssentialsStrip";
import { useQuery } from "convex/react";
import { type EnrichedBooking, groupOf, fmtRange, rentalDays, countdown, rentalReceiptAvailable } from "@/lib/bookingDisplay";
import { laterPickupBlocked } from "../../../shared/rentalHandover";
import { isCardHoldSecurityPolicy, isSetupIntentSecurityPolicy } from "../../../shared/rentalSecurity";

type BookingTileProps = {
  booking: EnrichedBooking;
  token: string;
  onOpenChat?: (bookingId?: string) => void;
  featured?: boolean;
};

export function BookingTile(props: BookingTileProps) {
  return <BookingTileContent key={JSON.stringify([props.token, props.booking._id])} {...props} />;
}

function BookingTileContent({ booking, token, onOpenChat, featured = false }: BookingTileProps) {
  const searchParams = useSearchParams();
  const now = Date.now();
  const group = groupOf(booking);
  const reviewRequested = searchParams.get("rental") === booking._id && searchParams.get("review") === "1" && group === "past" && booking.status === "returned";
  const first = booking.lineItems[0];
  const isHistory = group === "past";
  const start = booking.start ?? first?.start ?? null;
  const end = booking.end ?? first?.end ?? null;
  const days = start != null && end != null ? rentalDays(start, end) : null;
  const showVerify = booking.status !== "pending_payment" && (group === "upcoming" || group === "active");
  const tip = booking.lineItems.find((li) => li.tip)?.tip ?? null;
  const isPending = group === "pending";
  const setupIntentPolicy = isSetupIntentSecurityPolicy(booking.securityPolicyVersion);
  const cardHoldPolicy = isCardHoldSecurityPolicy(booking.securityPolicyVersion);
  const hasPriceDetails =
    booking.subtotal != null && Math.round(booking.subtotal * 100) !== Math.round(booking.total * 100) ||
    (booking.discount ?? 0) > 0 || (booking.creditApplied ?? 0) > 0 || (booking.deliveryFee ?? 0) > 0 ||
    (booking.lateFeeAmount ?? 0) > 0 ||
    (!featured && setupIntentPolicy) ||
    (!featured && !setupIntentPolicy && !cardHoldPolicy && booking.depositAmount > 0) ||
    (!featured && (booking.depositHoldAmount ?? 0) > 0);

  const del = useAction(api.checkout.cancelUnpaidByCustomer);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [unpaidCancelled, setUnpaidCancelled] = useState(false);
  const cancelling = useRef(false);
  const cancelAttempt = useRef(0);
  const reviewTarget = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => () => { cancelAttempt.current++; }, [booking.status]);

  useEffect(() => {
    if (!reviewRequested) return;
    const frame = window.requestAnimationFrame(() => {
      const target = reviewTarget.current;
      if (!target) return;
      target.focus({ preventScroll: true });
      target.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
        block: "center",
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [booking._id, reviewRequested]);

  function chat() {
    if (onOpenChat) onOpenChat(booking._id);
    else document.getElementById("renter-chat")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  async function abort() {
    if (cancelling.current || unpaidCancelled) return;
    cancelling.current = true;
    const attempt = ++cancelAttempt.current;
    setBusy(true);
    setErr(null);
    try {
      const request = del({ token, bookingId: booking._id as any }).then(receipt => {
        assertUnpaidCancellationReceipt(receipt);
        if (cancelAttempt.current !== attempt) return;
        setUnpaidCancelled(true);
        setErr(null);
      });
      await withActionDeadline(request, "Unpaid cancellation timed out");
    } catch (error) {
      if (cancelAttempt.current !== attempt) return;
      const fallback = "Check your rental status or message the team before trying again.";
      const message = renterFacingError(error, fallback);
      setErr(message === fallback ? fallback : `${message} ${fallback}`);
    } finally {
      cancelling.current = false;
      setBusy(false);
    }
  }

  const pickupBlocked = laterPickupBlocked(booking.laterPickupStatus);
  const logistics = booking.status === "no_handover_closed" ? "The equipment was not collected." : pickupBlocked
    ? booking.returnTime ? `Return ${booking.returnTime}` : "Return details in Messages"
    : (booking.fulfilment === "delivery"
      ? `Delivery${booking.address ? ` · ${booking.address}` : ""}`
      : "Collection") +
      (booking.pickupTime || booking.returnTime
        ? ` · ${booking.pickupTime ? `pickup ${booking.pickupTime}` : ""}${booking.pickupTime && booking.returnTime ? " / " : ""}${booking.returnTime ? `return ${booking.returnTime}` : ""}`
        : "");

  return (
    <article data-rental-featured={featured || undefined} className="management-rental-card overflow-hidden rounded-3xl border border-white/[0.08] bg-[#131313] p-5 sm:p-6">

      {showVerify && !featured && <VerificationLink booking={booking} />}
      <RentalAdditionApproval token={token} bookingId={booking._id}/>

      <div data-rental-layout={featured || undefined} className={featured ? "grid gap-6 xl:grid-cols-[minmax(0,.9fr)_minmax(0,1.1fr)]" : ""}>
      {featured && <RentalKit items={booking.lineItems} showcase prices hideHeroTitle schedulePending={booking.status === "pending_payment" || booking.status === "pending_verification"} />}
      <div className="min-w-0">
      <header className={featured ? "grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3" : "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3"}>
        <div className={featured ? "contents" : "min-w-0"}>
          <div className="min-w-0">{unpaidCancelled && isPending ? <StatusPill status="cancelled" /> : <StatusPill status={booking.status} booking={booking} />}</div>
          {featured && <h2 className="col-span-2 mt-4 max-w-[30ch] break-words font-display text-lg leading-tight text-white sm:text-3xl">{rentalTitle(first?.title ?? "Your rental")}</h2>}
          {start != null && end != null && <h3 className={`${featured ? "col-span-2 " : ""}mt-3 font-display text-sm font-semibold text-white/90`}>{fmtRange(start, end)}</h3>}
          <p className={`${featured ? "col-span-2 " : ""}mt-1 text-xs text-white/40`}>{isHistory && start != null ? new Date(start).getUTCFullYear() : days != null ? `${days} ${days === 1 ? "day" : "days"}` : "Dates to be confirmed"}
            {!isHistory && !isPending && start != null && <span className="ml-2 text-accent-300">{group === "active" && end != null ? `Return ${countdown(end, now)}` : countdown(start, now)}</span>}
          </p>
        </div>
        <div className={featured ? "col-start-2 row-start-1 text-right" : "text-right"}>
          <p className="font-display text-lg font-semibold text-white/90">{formatGbp(booking.total)}</p>
          <p className="mt-1 text-[10px] text-white/35">{unpaidCancelled && isPending ? "Original quote" : isPending ? "Awaiting payment" : "Rental total"}</p>
        </div>
      </header>
      {!featured && <div className="mt-5"><RentalKit items={booking.lineItems} compact={isHistory} prices schedulePending={booking.status === "pending_payment" || booking.status === "pending_verification"} /></div>}
      {featured && <>
        {!isPending && <p className="mt-4 break-words text-xs leading-5 text-white/50">{logistics}</p>}
        {booking.status !== "no_handover_closed" && <div data-rental-progress className="mt-6 border-t border-white/10 pt-5"><BookingProgress booking={booking} detailed /></div>}
        {!setupIntentPolicy && <dl data-rental-security className="mt-6 grid gap-3 border-t border-white/10 pt-5 sm:grid-cols-2">
          {cardHoldPolicy ? <div className="sm:col-span-2"><dt className="text-xs text-white/45">Temporary card hold</dt><dd className="mt-1 font-display text-xl text-white">{formatGbp(booking.depositHoldAmount ?? 0)}</dd><p className="mt-1 text-[10px] text-white/45">{(booking.depositHoldAmount ?? 0) > 0 ? `${booking.depositHoldStatus ?? "Pending"} · not a payment` : "No hold required under the accepted quote"}. An issue-free return cancels the hold; your bank controls when funds are available.</p></div> : <>
            <div><dt className="text-xs text-white/45">Refundable deposit</dt><dd className="mt-1 font-display text-xl text-white">{formatGbp(booking.depositAmount)}</dd><p className="mt-1 text-[10px] text-white/45">{booking.depositRefunded ? "Contact the team for refund status" : isPending ? "Due with payment" : "Charged separately from the card hold"}</p></div>
            <div><dt className="text-xs text-white/45">Card authorisation</dt><dd className="mt-1 font-display text-xl text-white">{formatGbp(booking.depositHoldAmount ?? 0)}</dd><p className="mt-1 text-[10px] text-white/45">{(booking.depositHoldAmount ?? 0) > 0 ? `${booking.depositHoldStatus ?? "Pending"} · not a payment` : "No card hold requested"}</p></div>
          </>}
        </dl>}
      </>}
      {err && isPending && <div role="alert" className="mt-1 text-[11px] text-rose-300">{err}</div>}
      {unpaidCancelled && isPending && <p role="status" className="mt-1 text-xs text-emerald-300">Unpaid checkout cancelled.</p>}

      {token && token !== "preview" && !setupIntentPolicy && <PickupHold bookingId={booking._id} token={token} policy={booking.securityHoldPolicyVersion} status={booking.depositHoldStatus} dueAt={booking.securityHoldDueAt} />}
      {token && token !== "preview" && !setupIntentPolicy && <HoldRenewal bookingId={booking._id} token={token} status={booking.depositHoldRenewalStatus} expiresAt={booking.depositHoldExpiresAt} releasePending={booking.depositHoldReleasePending} />}
      {token && token !== "preview" && <LateFeeApproval bookingId={booking._id} token={token} status={booking.lateFeeStatus} amount={booking.lateFeeAmount} />}

      {token && token !== "preview" && !isHistory && ["confirmed", "active"].includes(booking.status) && <div data-testid="extend-rental" className="mt-5 border-t border-white/[0.06] pt-4"><p className="mb-2 text-xs font-medium text-white/70">Extend rental</p><RentalExtensionPanel token={token} bookingId={booking._id} compact /></div>}
      {token && token !== "preview" && booking.status === "pending_payment" && <PayerLinkButton token={token} bookingId={booking._id} />}
      <div data-rental-actions className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-4">
        {showVerify && featured && <VerificationLink booking={booking} compact />}
        <button onClick={chat} className={`${isHistory ? "text-white/65 hover:text-white" : "rounded-full bg-accent-500 px-5 py-2.5 text-white hover:bg-accent-400"} text-xs font-medium`}>Open rental chat</button>
        {isHistory && <Link href={`/plan?booking=${booking._id}`} className="rounded-full bg-white/[0.06] px-4 py-2 text-xs text-white/75 hover:bg-white/10">Rent this kit again ↗</Link>}
        {isPending && booking.canCancelUnpaidCheckout !== false && !unpaidCancelled && <button onClick={abort} disabled={busy} className="text-xs text-white/40 hover:text-rose-300 disabled:opacity-30">{busy ? "Cancelling unpaid checkout…" : "Cancel unpaid checkout"}</button>}
      </div>
      <details open={reviewRequested} className="mt-4 border-t border-white/[0.06] pt-3">
        <summary className="cursor-pointer text-xs font-medium text-white/55 hover:text-white">View rental details and options</summary>
        {!featured && booking.status !== "no_handover_closed" && <div className="mt-4"><BookingProgress booking={booking}/></div>}
      {/* price breakdown */}
      {hasPriceDetails && <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-white/40">
        {booking.subtotal != null && Math.round(booking.subtotal * 100) !== Math.round(booking.total * 100) && <span>Subtotal {formatGbp(booking.subtotal)}</span>}
        {(booking.discount ?? 0) > 0 && <span className="text-emerald-300/70">−{formatGbp(booking.discount!)}</span>}
        {(booking.creditApplied ?? 0) > 0 && <span className="text-amber-300/70">Credit −{formatGbp(booking.creditApplied!)}</span>}
        {(booking.deliveryFee ?? 0) > 0 && <span>Delivery {formatGbp(booking.deliveryFee!)}</span>}
        {!featured && !setupIntentPolicy && !cardHoldPolicy && booking.depositAmount > 0 && (
          <span>
            Refundable security payment {formatGbp(booking.depositAmount)}
          </span>
        )}
        {!featured && cardHoldPolicy && (booking.depositHoldAmount ?? 0) > 0 && <span>Temporary card hold {formatGbp(booking.depositHoldAmount!)} · {booking.depositHoldStatus ?? "pending"}</span>}
        {!featured && !setupIntentPolicy && !cardHoldPolicy && (booking.depositHoldAmount ?? 0) > 0 && <span>Separate card hold {formatGbp(booking.depositHoldAmount!)} · {booking.depositHoldStatus ?? "pending"}</span>}
        {(booking.lateFeeAmount ?? 0) > 0 && <span className="text-amber-200">Separate late charge {formatGbp(booking.lateFeeAmount!)} · {booking.lateFeeStatus}</span>}
      </div>}

      {/* logistics */}
      {!featured && !isPending && <div className="mt-3 text-xs leading-5 text-white/45">{logistics}</div>}

      {/* useful tip for this listing */}
      {tip && (
        <div className="mt-2 flex gap-1.5 rounded-lg bg-accent-400/[0.06] px-2.5 py-1.5 text-[11px] leading-snug text-white/55">
          <span className="shrink-0 font-medium text-accent-300">Tip</span>
          <span className="min-w-0">{tip}</span>
        </div>
      )}

      {/* actions */}
      <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-white/[0.06] pt-2.5 text-xs">
        <CancelButton booking={booking} />
        {!isHistory && booking.lineItems.length > 0 && (
          <Link href={`/plan?booking=${booking._id}`} className="font-medium text-white/55 hover:text-white">
            Rent this kit again
          </Link>
        )}
        {rentalReceiptAvailable(booking) && token && token !== "preview" && (
          <>
          <BookingBilling bookingId={String(booking._id)} token={token} billing={(booking as any).productionBilling} />
          <AuthenticatedBookingDownload bookingId={booking._id} token={token} kind="invoice" label="Invoice" className="font-medium text-white/55 hover:text-white" />
          </>
        )}
        {["confirmed", "active"].includes(booking.status) && token && token !== "preview" && (
          <ForgotEssentialsStrip bookingId={String(booking._id)} />
        )}
        {booking.hasReturnStatement && token && token !== "preview" && (
          <AuthenticatedBookingDownload bookingId={booking._id} token={token} kind="return" label="Return statement" className="font-medium text-white/55 hover:text-white" />
        )}
        {["confirmed", "active"].includes(booking.status) && token && token !== "preview" && (
          <AuthenticatedBookingDownload bookingId={booking._id} token={token} kind="calendar" label="Add to calendar" className="font-medium text-white/55 hover:text-white" />
        )}
        {group === "past" && booking.status === "returned" && (
          <div ref={reviewTarget} id={`rental-review-${booking._id}`} tabIndex={-1} role="group" aria-label="Rental review" className="min-w-0 w-full scroll-mt-24 rounded-2xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">
            <BookingReview key={booking._id} bookingId={booking._id} reviewed={booking.reviewed} token={token} inline={reviewRequested} />
          </div>
        )}
      </div>
      </details>
      </div>
      </div>
    </article>
  );
}

function BookingBilling({ bookingId, token, billing }: { bookingId: string; token: string; billing?: any }) {
  const loaded = useQuery(api.productionBilling.forBooking, token && token !== "preview" ? { bookingId: bookingId as any, token } : "skip");
  return <ProductionBillingSummary billing={loaded ?? billing} />;
}
