import type { ReactNode } from "react";
import { SmartImage } from "@/components/SmartImage";
import { ChatAperture } from "./ChatAperture";
import styles from "./RentalChangeMessageCard.module.css";

const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const requestDateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const money = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });

const refundCopy = {
  processing: { title: "Refund processing", badge: "With payment provider", description: "We’ll update you when the payment provider confirms the refund." },
  provider_confirmed: { title: "Refund confirmed", badge: "Confirmed by provider", description: "Your bank may take time to show the refund." },
  failed: { title: "Refund failed", badge: "Team checking", description: "The team is checking what happened with this refund." },
  needs_review: { title: "Refund needs review", badge: "Team checking", description: "The team is checking the payment provider’s latest update." },
} as const;

type RefundStatus = keyof typeof refundCopy;
type HandoverChange = { title: string; qty: number; date: string; fromTime?: string; toTime: string; imageSources: string[] };
type Outcome =
  | { kind: "handover"; leg: "pickup" | "return"; changes: HandoverChange[]; changeCount: number; unchangedListingCount: number }
  | { kind: "refund"; status: RefundStatus; amountPence: number; settledAmountPence?: number };
const requestDecisionCopy = {
  handover: { title: "Time change", pending: "Keep your original time until the team confirms the update.", unchanged: "Your rental times are unchanged." },
  dates: { title: "Date change", pending: "Keep your original dates until the team confirms the update.", unchanged: "Your rental dates are unchanged." },
  items: { title: "Equipment change", pending: "The team will prepare a quote. Your booked kit stays the same until the change is confirmed.", unchanged: "Your booked equipment is unchanged." },
  delivery: { title: "Delivery", pending: "The team will follow up about a quote. Keep your original handover plans until any change is confirmed.", unchanged: "Your handover plans are unchanged." },
  cancel: { title: "Cancellation", pending: "Check the latest booking status for confirmation and any refund or credit.", unchanged: "This request did not cancel your rental." },
  extension: { title: "Extension", pending: "Keep your original return time until the extension is confirmed.", unchanged: "This request did not change your return time." },
  refund: { title: "Refund", pending: "The team approved a follow-up. Any refund will be confirmed separately.", unchanged: "No refund was issued from this request." },
} as const;
type Decision = { kind: "decision"; request: keyof typeof requestDecisionCopy; status: "approved" | "declined" | "closed" };
type RequestedKit = {
  detail: string;
  count: number;
  items: { title: string; qty: number; end: number; returnTime: string | null; imageSources: string[] }[];
};

const deliveryRequestOptions = {
  one_way: "One-way delivery · return in person",
  round_trip: "Delivery and courier collection",
  collection_only: "Courier collection for your return",
} as const;

export function rentalChangeRequestSummary(metadata: unknown) {
  if (!metadata || typeof metadata !== "object") return null;
  const { type, kind, requestedStart, requestedEnd, requestedHandover, requestedDeliveryLegs, cancellationChoice, cancellationKindAtRequest } = metadata as Record<string, unknown>;
  if (type !== "rental_change_request") return null;
  if (kind === "dates" && typeof requestedStart === "number" && typeof requestedEnd === "number" &&
      Number.isFinite(new Date(requestedStart).getTime()) && Number.isFinite(new Date(requestedEnd).getTime()) &&
      requestedStart <= requestedEnd) {
    return { kind, title:"Rental date change requested", label:"Requested dates", value:requestDateFormat.formatRange(requestedStart, requestedEnd) };
  }
  if (kind === "handover" && requestedHandover && typeof requestedHandover === "object") {
    const { kind:leg, time, lineIndexes } = requestedHandover as Record<string, unknown>;
    if ((leg === "pickup" || leg === "return") && typeof time === "string" && clock.test(time) &&
        Array.isArray(lineIndexes) && lineIndexes.length > 0) {
      const count = new Set(lineIndexes.filter(index => Number.isSafeInteger(index) && index >= 0)).size;
      if (count !== lineIndexes.length) return null;
      return { kind, title:`${leg === "pickup" ? "Pickup" : "Return"} time change requested`, label:`Requested time · ${count} ${count === 1 ? "listing" : "listings"}`, value:`${time} London time` };
    }
  }
  if (kind === "delivery" && typeof requestedDeliveryLegs === "string" && Object.hasOwn(deliveryRequestOptions, requestedDeliveryLegs)) {
    return {
      kind,
      title: requestedDeliveryLegs === "collection_only" ? "Collection quote requested" : "Delivery quote requested",
      label: "Requested service",
      value: deliveryRequestOptions[requestedDeliveryLegs as keyof typeof deliveryRequestOptions],
      delivery: true,
    };
  }
  if (kind === "cancel") {
    const preference = cancellationChoice === "credit" ? "Account credit"
      : cancellationChoice === "refund" ? "Refund to the original payment"
      : cancellationKindAtRequest === "store_credit" ? "Account credit under your terms"
      : cancellationKindAtRequest === "no_refund" ? "No refund or credit under your terms" : null;
    return {
      kind,
      title: "Cancellation request received",
      label: preference ? "At the time of the request" : "Status",
      value: preference ?? "Sent to the team",
      financial: true,
      description: "The team will review your request under your rental terms and post the outcome here.",
    };
  }
  if (kind === "refund") {
    return {
      kind,
      title: "Refund review requested",
      label: "Status",
      value: "Sent to the team",
      financial: true,
      description: "If a refund is approved, its amount and payment status will appear separately in this chat.",
    };
  }
  return null;
}

const requestDecisionBadge = { approved: "Approved", declined: "Declined", closed: "Closed" } as const;

export function RentalChangeRequestCard({request, detail, onDecision, appliedUpdate, decision, rentalDates, rentalItems, rentalDetailsState}: {request:NonNullable<ReturnType<typeof rentalChangeRequestSummary>>; detail:ReactNode; onDecision?: () => void; appliedUpdate?:"dates" | "handover"; decision?: Decision["status"]; rentalDates?:string; rentalItems?: {title:string; qty:number; imageSources?:string[]; heroImage?:string | null}[]; rentalDetailsState?:"loading" | "unavailable"}) {
  const badge = appliedUpdate ? "Applied" : decision ? requestDecisionBadge[decision] : null;
  const declinedOrClosed = decision === "declined" || decision === "closed";
  const cancellation = request.kind === "cancel";
  return <section data-testid="rental-schedule-request-card" data-request-kind={request.kind} data-tone={appliedUpdate ? "success" : declinedOrClosed ? "attention" : undefined} className={styles.card} aria-label={request.title}>
    <header className={cancellation ? undefined : styles.header}>
      <div className={styles.heading}><h4>{request.title}</h4>{badge && !cancellation && <span className={styles.status}>{badge}</span>}</div>
      {!cancellation && <span className={styles.scheduleGlyph} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        {request.delivery
          ? <><path d="M3 16V6h11v10m0-7h4l3 4v3h-2M3 16h2m4 0h6M1 10h5m-4 3h4"/><circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/></>
          : request.financial ? <><path d="M8 8H4V4m.5 4a8 8 0 1 1-1 7"/><path d="M15 9h-2a2 2 0 0 0-2 2v3l-1 1h5m-6-3h5"/></>
          : <><path d="M7 3v4m10-4v4M4 10h16"/><rect x="4" y="5" width="16" height="15" rx="3"/><path d="M8 14h4m-2-2 2 2-2 2m4 .5h2"/></>}
      </svg></span>}
    </header>
    {cancellation && !onDecision && <p className={styles.description}>{request.description}</p>}
    {cancellation && <ol className={styles.requestTimeline} aria-label="Cancellation request progress" data-decision={decision}>
      <li data-stage="done" aria-current={!decision ? "step" : undefined}><span aria-hidden="true">✓</span>Request received</li>
      <li data-stage={decision ? "done" : undefined}><span aria-hidden="true">{decision && "✓"}</span>Team review</li>
      <li data-stage={decision ? "current" : undefined} aria-current={decision ? "step" : undefined}><span aria-hidden="true">{decision && "●"}</span>{decision ? declinedOrClosed ? badge : "Decision posted" : "Outcome"}</li>
    </ol>}
    <dl className={styles.schedule}>
      {cancellation && rentalDates && <><dt><span className={styles.cancellationGlyph} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><rect x="4" y="5" width="16" height="15" rx="3"/><path d="M8 3v4m8-4v4M4 10h16"/></svg></span>Rental dates</dt><dd>{rentalDates}</dd></>}
      <dt className={cancellation && rentalDates ? styles.secondaryChoice : undefined}>{cancellation && <span className={styles.cancellationGlyph} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none">
        {request.value === "Account credit" || request.value === "Account credit under your terms" ? <><path d="m12 3 8 4.5-8 4.5-8-4.5L12 3Z"/><path d="m4 12 8 4.5 8-4.5M4 16.5l8 4.5 8-4.5"/></>
          : request.value === "Refund to the original payment" ? <><path d="M4 5v6h6M4 11a8 8 0 1 1 1.8 6.5"/></>
          : <><rect x="4" y="5" width="16" height="16" rx="3"/><path d="M8 3v4m8-4v4M4 10h16"/></>}
      </svg></span>}{request.label}</dt><dd className={cancellation && rentalDates ? styles.secondaryValue : undefined}>{request.value}</dd>
    </dl>
    {cancellation && !!rentalItems?.length && <section className={styles.cancellationKit} aria-label="Items in this rental" data-testid="cancellation-rental-kit">
      <strong>Items in this rental</strong>
      <ul>{rentalItems.map((item, index) => {
        const sources = item.imageSources?.length ? item.imageSources : item.heroImage ? [item.heroImage] : [];
        return <li key={`${item.title}-${index}`}>
          {sources.length ? <SmartImage fit="contain" src={sources[0]} fallbackSources={sources.slice(1)} alt="" className={styles.cancellationKitImage} /> : <span className={styles.cancellationKitFallback} aria-hidden="true">—</span>}
          <span>{item.title}</span><small>×{item.qty}</small>
        </li>;
      })}</ul>
    </section>}
    {cancellation && rentalDetailsState && <p className={styles.description} role="status">{rentalDetailsState === "loading" ? "Loading rental details…" : "Rental details are unavailable. Open your rental to check them."}</p>}
    {!cancellation && !onDecision && <p className={styles.description}>{request.description ?? (request.delivery
      ? "The team will review your request. Your current handover stays in place until a change is confirmed."
      : "The booking changes only after the team confirms.")}</p>}
    {onDecision && <button type="button" className={styles.reply} onClick={onDecision}>{appliedUpdate === "dates" ? "See updated dates" : appliedUpdate === "handover" ? "See the applied time change" : declinedOrClosed ? "See why" : "See the team’s decision"} <span aria-hidden="true">→</span></button>}
    {detail && <details className={styles.details}><summary>Read the request</summary><div>{detail}</div></details>}
  </section>;
}

export function rentalKitRequest(metadata: unknown): RequestedKit | null {
  if (!metadata || typeof metadata !== "object") return null;
  const { type, kind, kitRequest } = metadata as Record<string, unknown>;
  if (type !== "rental_change_request" || kind !== "items" || !kitRequest || typeof kitRequest !== "object") return null;
  const { detail, count, items } = kitRequest as Record<string, unknown>;
  if (typeof detail !== "string" || !detail.trim() || typeof count !== "number" || !Number.isSafeInteger(count) ||
      !Array.isArray(items) || !items.length || items.length > 8 || count < items.length) return null;
  const rows: RequestedKit["items"] = [];
  for (const item of items) {
    if (!item || typeof item.title !== "string" || !item.title.trim() || !Number.isSafeInteger(item.qty) || item.qty < 1 ||
        typeof item.end !== "number" || !Number.isFinite(new Date(item.end).getTime())) return null;
    rows.push({
      title: item.title,
      qty: item.qty,
      end: item.end,
      returnTime: typeof item.returnTime === "string" && clock.test(item.returnTime) ? item.returnTime : null,
      imageSources: Array.isArray(item.imageSources) ? item.imageSources.filter((source: unknown): source is string => typeof source === "string").slice(0, 3) : [],
    });
  }
  return { detail, count, items: rows };
}

export function RentalKitRequestCard({ request, original }: { request: RequestedKit; original: ReactNode }) {
  return <section data-testid="rental-kit-request-card" className={styles.card} aria-label="Equipment-change request">
    <h4 className="text-xl font-semibold tracking-tight text-white sm:text-2xl">Equipment-change request</h4>
    <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-white/85 [overflow-wrap:anywhere]">{request.detail}</p>
    <ul className="mt-3 grid list-none gap-2 sm:has-[li:nth-child(2)]:grid-cols-2" aria-label="Selected equipment">
      {request.items.map((item, index) => <li key={index} className="flex min-w-0 items-center gap-3 rounded-xl border border-white/10 bg-white/[.04] p-2.5">
        {item.imageSources[0] && <SmartImage fit="contain" src={item.imageSources[0]} fallbackSources={item.imageSources.slice(1)} alt={`${item.title} listing photo`} className="h-14 w-[74px] shrink-0 rounded-lg bg-black/20" />}
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <strong className="block text-xs leading-snug text-white/90 sm:text-sm">{item.qty} × {item.title}</strong>
          <p className="mt-1 text-[11px] leading-snug text-white/65">Original return · {dateFormat.format(item.end)}{item.returnTime ? ` · ${item.returnTime} London time` : ""}</p>
        </div>
      </li>)}
    </ul>
    {request.count > request.items.length && <details className={styles.details}><summary>View all {request.count} selected items</summary><div>{original}</div></details>}
    <p className={styles.description}>Your current kit stays booked until the change completes.</p>
  </section>;
}

export function EquipmentAdditionEnquiryCard({ metadata, original, review, replacement = false }: { metadata: { gear?: unknown; gearCount?: unknown; detail?: unknown; resolution?: { decision?: unknown } }; original: ReactNode; review?: ReactNode; replacement?: boolean }) {
  const gear = Array.isArray(metadata.gear) && metadata.gear.length <= 8 ? metadata.gear : [];
  const usable = gear.length > 0 && gear.every(item => item && typeof item.title === "string" && item.title.trim() && Number.isSafeInteger(item.qty) && item.qty > 0 &&
    Number.isSafeInteger(item.start) && Number.isSafeInteger(item.end) && item.start <= item.end && Number.isFinite(new Date(item.start).getTime()) && Number.isFinite(new Date(item.end).getTime()));
  return <section data-testid={replacement ? "active-replacement-enquiry" : "equipment-addition-enquiry"} aria-label={replacement ? "Equipment replacement request" : "Equipment addition enquiry"} className={styles.card}>
    <h4 className="text-xl font-semibold tracking-tight text-white sm:text-2xl">{replacement ? "Replacement requested" : "Extra gear requested"}</h4>
    {usable ? <ul className="mt-3 grid list-none gap-2 sm:has-[li:nth-child(2)]:grid-cols-2" aria-label="Requested gear">
      {gear.map((item, index) => {
        const photos: string[] = Array.isArray(item.imageSources) ? item.imageSources.filter((source: unknown): source is string => typeof source === "string").slice(0, 3) : [];
        const dates = item.start === item.end ? dateFormat.format(item.start) : dateFormat.formatRange(item.start, item.end);
        return <li key={index} className="flex min-w-0 items-center gap-2.5 rounded-xl border border-white/10 bg-white/[.04] p-2.5">
          {photos[0] && <SmartImage fit="contain" src={photos[0]} fallbackSources={photos.slice(1)} alt={`${item.title} listing photo`} className="h-12 w-14 shrink-0 rounded-lg bg-black/20 sm:h-14 sm:w-[74px]" />}
          <div className="min-w-0 [overflow-wrap:anywhere]"><strong className="block text-xs leading-snug text-white/90 sm:text-sm">{item.qty} × {item.title}</strong><p className="mt-1 text-[11px] text-white/65">{dates}</p></div>
        </li>;
      })}
    </ul> : <div className="mt-2 text-sm text-white/85">{original}</div>}
    {usable && Number.isSafeInteger(metadata.gearCount) && Number(metadata.gearCount) > gear.length && <details className={styles.details}><summary>View all requested gear</summary><div>{original}</div></details>}
    {usable && replacement && typeof metadata.detail === "string" && <p className="mt-2 whitespace-pre-wrap text-sm text-white/85 [overflow-wrap:anywhere]">{metadata.detail}</p>}
    {usable && <p className={styles.description}>{replacement ? metadata.resolution?.decision === "declined" ? "Request declined" : metadata.resolution?.decision === "closed" ? "Request closed" : "The team will review your request." : "The team will check availability and send a quote."}</p>}
    {review}
  </section>;
}

export function rentalChangeMessageOutcome(metadata: unknown): Outcome | null {
  if (!metadata || typeof metadata !== "object") return null;
  const meta = metadata as Record<string, unknown>;
  if (meta.kind === "rental_refund_status" && typeof meta.status === "string" && Object.hasOwn(refundCopy, meta.status) &&
      typeof meta.amountPence === "number" && Number.isSafeInteger(meta.amountPence) && meta.amountPence > 0) {
    const settledAmountPence = typeof meta.settledAmountPence === "number" && Number.isSafeInteger(meta.settledAmountPence) &&
      meta.settledAmountPence > 0 && meta.settledAmountPence < meta.amountPence ? meta.settledAmountPence : undefined;
    return { kind: "refund", status: meta.status as RefundStatus, amountPence: meta.amountPence, settledAmountPence };
  }
  if (meta.kind !== "rental_handover_applied" || (meta.leg !== "pickup" && meta.leg !== "return") ||
      !Array.isArray(meta.changes) || meta.changes.length < 1 || meta.changes.length > 12) return null;
  const changes = [];
  for (const item of meta.changes) {
    if (!item || typeof item !== "object" || typeof item.title !== "string" || !item.title.trim() ||
        !Number.isSafeInteger(item.qty) || item.qty <= 0 ||
        typeof item.date !== "string" || !isoDate.test(item.date) ||
        typeof item.toTime !== "string" || !clock.test(item.toTime)) return null;
    const date = new Date(`${item.date}T00:00:00.000Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== item.date) return null;
    const fromTime = typeof item.fromTime === "string" && clock.test(item.fromTime) ? item.fromTime : undefined;
    const imageSources = Array.isArray(item.imageSources) ? item.imageSources.filter((source: unknown): source is string => typeof source === "string").slice(0, 3) : [];
    changes.push({ title: item.title, qty: item.qty, date: item.date, fromTime, toTime: item.toTime, imageSources });
  }
  const changeCount = typeof meta.changeCount === "number" && Number.isSafeInteger(meta.changeCount) &&
    meta.changeCount >= changes.length ? meta.changeCount : changes.length;
  const unchangedListingCount = typeof meta.unchangedListingCount === "number" &&
    Number.isSafeInteger(meta.unchangedListingCount) && meta.unchangedListingCount > 0 ? meta.unchangedListingCount : 0;
  return { kind: "handover", leg: meta.leg, changes, changeCount, unchangedListingCount };
}

export function rentalChangeMessageDecision(metadata: unknown): Decision | null {
  if (!metadata || typeof metadata !== "object") return null;
  const { type, requestKind, outcome, decision } = metadata as Record<string, unknown>;
  const status = outcome ?? decision;
  if (type !== "rental_change_decision" || typeof requestKind !== "string" || !Object.hasOwn(requestDecisionCopy, requestKind) ||
    (status !== "approved" && status !== "declined" && status !== "closed")) return null;
  return { kind: "decision", request: requestKind as Decision["request"], status };
}

export function rentalChangeUpdateKey(metadata: unknown, update: Outcome | Decision | null): string | undefined {
  if (!update || !metadata || typeof metadata !== "object") return;
  const { refundId, changeRequestId } = metadata as Record<string, unknown>;
  if (update.kind === "refund" && typeof refundId === "string" && refundId) return `refund:${refundId}`;
  if (update.kind === "decision" && typeof changeRequestId === "string" && changeRequestId) return `decision:${update.request}:${changeRequestId}`;
}

function decisionCopy(message: Decision) {
  const { title, pending, unchanged } = requestDecisionCopy[message.request];
  if (message.status === "closed") return { title: `${title} request closed`, badge: "Closed", description: unchanged };
  if (message.status === "declined") return { title: `${title} request declined`, badge: "Declined", description: unchanged };
  if (message.request === "refund") return { title: "Refund review", badge: "Follow-up only", description: pending };
  return { title: `${title} request`, badge: "Approved for arrangement", description: pending };
}

export function RentalChangeMessageCard({ message, detail, onReply, onLatestUpdate, bookingId }: { message: Outcome | Decision; detail: ReactNode; onReply?: () => void; onLatestUpdate?: () => void; bookingId?: string }) {
  const applied = message.kind === "handover";
  const refund = message.kind === "refund";
  const positive = applied || (refund && message.status === "provider_confirmed");
  const truncatedHandover = applied && message.changeCount > message.changes.length;
  const settledAmountPence = refund && message.status !== "provider_confirmed" ? message.settledAmountPence : undefined;
  const needsAttention = (message.kind === "decision" && message.status !== "approved") ||
    (refund && (message.status === "failed" || message.status === "needs_review"));
  const copy = applied
    ? { title: message.leg === "pickup" ? "Pickup time changed" : "Return time changed", badge: "Applied", description: "London time. Rental charges are unchanged." }
    : refund ? refundCopy[message.status] : decisionCopy(message);
  const eyebrow = refund ? "Request updated" : applied ? "Rental change" : "Request update";

  if (refund && onLatestUpdate) return <details data-testid="rental-change-message-card" data-outcome={message.status} className={styles.earlierRefund}>
    <summary><span>Earlier refund update</span><strong>{money.format(message.amountPence / 100)}</strong></summary>
    <div>
      <p>{copy.title}{settledAmountPence !== undefined && ` · ${money.format(settledAmountPence / 100)} confirmed at the time`}</p>
      {detail}
      <button type="button" className={styles.reply} onClick={onLatestUpdate}>See latest refund status <span aria-hidden="true">→</span></button>
    </div>
  </details>;
  if (message.kind === "decision" && onLatestUpdate) return <details data-testid="rental-change-message-card" data-outcome={message.status} className={styles.earlierRefund}>
    <summary><span>Earlier request decision</span></summary>
    <div>{detail}<button type="button" className={styles.reply} onClick={onLatestUpdate}>See latest decision <span aria-hidden="true">→</span></button></div>
  </details>;

  return <section data-testid="rental-change-message-card" data-outcome={applied ? "applied-handover" : message.status} data-tone={positive ? "success" : needsAttention ? "attention" : "neutral"} aria-label={copy.title} className={refund ? `${styles.card} ${styles.refund}` : styles.card}>
    <header className={styles.header}>
      <div className={styles.heading}>
        {refund ? <p>Refund update</p> : <p>{eyebrow}</p>}
        <h4 tabIndex={-1}>{copy.title}</h4>
        {refund ? <span className={styles.refundStatus}>
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="8.5" />
            {positive ? <path d="m8 12 2.5 2.5L16 9" /> : needsAttention ? <path d="M12 8v4.5m0 3h.01" /> : <path d="M12 7.5V12l3 2" />}
          </svg>{copy.badge}
        </span> : null}
        {!refund && <span className={styles.status}>{copy.badge}</span>}
      </div>
      <div className={styles.aperture} aria-hidden="true"><ChatAperture /></div>
    </header>
    {applied && <>
      <ul className={styles.changes} aria-label="Updated rental items">
        {message.changes.map((change, index) => <li key={index}>
          {change.imageSources[0] && <SmartImage fit="contain" src={change.imageSources[0]} fallbackSources={change.imageSources.slice(1)} alt={`${change.title} listing photo`} className={styles.changePhoto} />}
          <div className={styles.changeDetails}>
            <div className={styles.item}><strong>{change.qty}× {change.title}</strong><time dateTime={change.date}>{dateFormat.format(new Date(`${change.date}T00:00:00.000Z`))}</time></div>
            <div className={styles.times}>
              <span className={styles.original}>Original <strong>{change.fromTime ?? "To be confirmed"}</strong></span>
              <span aria-hidden="true" className={styles.arrow}>→</span>
              <span className={styles.updated}>Updated <strong>{change.toTime}</strong></span>
            </div>
          </div>
        </li>)}
      </ul>
      {truncatedHandover && <p className={styles.description}>Showing {message.changes.length} of {message.changeCount} changed listings.</p>}
      {message.unchangedListingCount > 0 && <p className={styles.description}>
        {message.unchangedListingCount === 1
          ? `1 listing keeps its previous ${message.leg} time.`
          : `${message.unchangedListingCount} listings keep their previous ${message.leg} times.`}
      </p>}
    </>}
    {refund && <div className={styles.refundPanel}>
      <div className={styles.refundTotal}>
        <span className={styles.refundCurrency} aria-hidden="true">£</span>
        <div className={styles.refundAmount}><span>{positive ? "Refund amount" : "Refund total"}</span><strong className={styles.refundValue}>{money.format(message.amountPence / 100)}</strong></div>
      </div>
      {settledAmountPence !== undefined && <>
        <div className={styles.refundBreakdown}>
          <p><span><i aria-hidden="true" />Confirmed so far</span><strong>{money.format(settledAmountPence / 100)}</strong></p>
          <p><span><i aria-hidden="true" />{message.status === "processing" ? "Still processing" : "Still needs review"}</span><strong>{money.format((message.amountPence - settledAmountPence) / 100)}</strong></p>
          <progress className={styles.settlementProgress} aria-label="Refund confirmed so far" aria-valuetext={`${money.format(settledAmountPence / 100)} confirmed of ${money.format(message.amountPence / 100)}`} value={settledAmountPence} max={message.amountPence} />
        </div>
      </>}
    </div>}
    <p className={styles.description}>{copy.description}</p>
    {refund && !needsAttention && bookingId && <a className={styles.reply} data-testid="refund-view-rental" href={`/account?rental=${encodeURIComponent(bookingId)}&view=rental#rentals`}>View rental <span aria-hidden="true">→</span></a>}
    {refund && needsAttention && onReply && <button type="button" onClick={onReply} className={styles.reply}>Ask about this refund <span aria-hidden="true">→</span></button>}
    {message.kind === "decision" && needsAttention && onReply && <button type="button" onClick={onReply} className={styles.reply}>Reply about this request <span aria-hidden="true">→</span></button>}
    {detail && <details className={styles.details}><summary>{truncatedHandover ? `View all ${message.changeCount} changed listings` : "Read full update"}</summary><div>{detail}</div></details>}
  </section>;
}
