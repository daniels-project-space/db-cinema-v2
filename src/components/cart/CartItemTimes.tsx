"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useAction, useConvex } from "convex/react";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { CHECKOUT_READ_TIMEOUT_MS, withCheckoutReadDeadline } from "@/lib/withCheckoutReadDeadline";
import { api } from "@cvx/_generated/api";
import { rentalDayMs as dayMs, daysInclusive } from "@/lib/dates";
import { rentalTitle } from "@/lib/rentalPresentation";
import { rentalPricingDays } from "../../../shared/rentalDuration";
import { checkoutTimeDurationNotice } from "../../../shared/checkoutTimeDurationNotice";
import { TimeSlotPicker } from "../checkout/TimeSlotPicker";
import { useCart, type CartItem } from "./CartProvider";
import { SmartImage } from "@/components/SmartImage";
import { useAccount } from "@/components/account/AccountProvider";
import { assertCheckoutTimeMode, checkoutSameDayPickupBoundary, needsClockRepair, selectSharedTimePair, validBasketClocks } from "../../../shared/checkoutTimeSelection";
import { cartReplacementSnapshot } from "../../../shared/cartReplacementSet";
import { quoteWhileRentalCheckoutEnabled } from "../../../shared/checkoutQuoteGate";
import { checkoutQuoteError } from "../../../shared/checkoutQuoteError";
import { accessoryOfferRecovery, type AccessoryOfferRecovery } from "../../../shared/checkoutAccessoryOffer";
import { CheckoutAccessoryRecovery } from "../checkout/CheckoutAccessoryRecovery";
import { HOURS_LABEL } from "../../../shared/rentalWindow";
import { londonDateKey } from "../../../shared/sameDayRentalFee";

type CommonTimeSlots = {
  pickupSlots?: string[];
  returnSlots?: string[];
  pickupBoundarySlots?: string[];
  returnBoundarySlots?: string[];
  validPairs?: Array<{ pickupTime: string; returnTime: string }>;
  stockStatus?: "fresh" | "refresh_required";
};

type ScheduledQuoteLine = { listingId: string; start: number; end: number; pickupTime?: string | null; returnTime?: string | null; offerType?: string | null };

function matchesScheduledQuote(
  priced: Array<ScheduledQuoteLine & { total: number }>,
  requested: ScheduledQuoteLine[],
) {
  return priced.length === requested.length && priced.every((line, index) => {
    const expected = requested[index];
    return line.listingId === expected.listingId && line.start === expected.start && line.end === expected.end &&
      (line.pickupTime ?? "") === (expected.pickupTime ?? "") && (line.returnTime ?? "") === (expected.returnTime ?? "") &&
      (line.offerType ?? "") === (expected.offerType ?? "") && Number.isFinite(line.total) && line.total >= 0;
  });
}

/** Checkout can set one stock-checked pickup/return pair for the full kit. */
export function CartItemTimes({ item, delivery = false, deliveryLegs, initiallyExpanded = false, onNotice, useSharedTimes = false, commonSlots, pickupClockHour, clockRepairCutoff, firstClockRepairKey, onSharedTimeSelected, defaultTimes, unavailable = false, alternativesHref = "/cart", customerEmail, quoteEnabled = false }: { item: CartItem; delivery?: boolean; deliveryLegs?: "one_way" | "round_trip"; initiallyExpanded?: boolean; onNotice?: (notice: string | null) => void; useSharedTimes?: boolean; commonSlots?: CommonTimeSlots; pickupClockHour?: number; clockRepairCutoff?: number; firstClockRepairKey?: string; onSharedTimeSelected?: (field: "pickup" | "return", pair: { pickupTime: string; returnTime: string }) => void; defaultTimes?: { pickupTime: string; returnTime: string } | null; unavailable?: boolean; alternativesHref?: string; customerEmail?: string; quoteEnabled?: boolean }) {
  const cart = useCart(), account = useAccount(), id = useId(), priceQuote = useAction(api.checkout.priceQuote), convex = useConvex();
  const pricingEmail = customerEmail || account.me?.email || "";
  const pricingContext = JSON.stringify([pricingEmail, account.token && account.me ? account.token : null, cart.membership?.tier, cart.membership?.intro, cart.promo]);
  const latestPricingContext = useRef(pricingContext);
  latestPricingContext.current = pricingContext;
  const quoteEnabledRef = useRef(quoteEnabled);
  quoteEnabledRef.current = quoteEnabled;
  const [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const [accessoryRecovery, setAccessoryRecovery] = useState<AccessoryOfferRecovery | null>(null);
  const [timeNotice, setTimeNotice] = useState<string | null>(null);
  const [retryDefault, setRetryDefault] = useState(0);
  const attemptedDefault = useRef("");
  const attemptedClockRepair = useRef("");
  const [retryRepair, setRetryRepair] = useState(0);
  const latestDefault = useRef({ defaultTimes, useSharedTimes });
  latestDefault.current = { defaultTimes, useSharedTimes };
  const timeMode = useRef({ shared: useSharedTimes, version: 0 });
  if (timeMode.current.shared !== useSharedTimes) timeMode.current = { shared: useSharedTimes, version: timeMode.current.version + 1 };
  const [expanded, setExpanded] = useState(false);
  const rowButton = useRef<HTMLButtonElement>(null);
  const timeControls = useRef<HTMLDivElement>(null);
  const restoreFocusAfterSave = useRef(false);
  const clocks = validBasketClocks(item, clockRepairCutoff);
  const pickupTime = clocks.pickupTime || "";
  const returnTime = clocks.returnTime || "";
  const { invalidOrder, pickupExpired } = clocks;
  const lineNeedsClockRepair = needsClockRepair(item, clockRepairCutoff);
  const previousSchedule = useRef({ pickupTime: item.pickupTime || "", returnTime: item.returnTime || "" });
  useEffect(() => {
    const previous = previousSchedule.current;
    const next = { pickupTime: item.pickupTime || "", returnTime: item.returnTime || "" };
    previousSchedule.current = next;
    if (previous.pickupTime === next.pickupTime && previous.returnTime === next.returnTime) return;
    if (next.pickupTime && next.returnTime && !lineNeedsClockRepair) {
      const focused = document.activeElement;
      if (timeControls.current?.contains(focused) ||
          (restoreFocusAfterSave.current && focused === document.body)) {
        rowButton.current?.focus({ preventScroll: true });
      }
      setExpanded(false);
    }
    restoreFocusAfterSave.current = false;
  }, [item.pickupTime, item.returnTime, lineNeedsClockRepair]);
  const isFirstBasketItem = cart.items[0]?.key === item.key;
  const sameDay = item.start === item.end;
  const pickupDatePassed = clockRepairCutoff !== undefined && item.start < londonDateKey(clockRepairCutoff);
  const sameDayPickupBoundary = checkoutSameDayPickupBoundary(useSharedTimes ? cart.items : [item], pickupTime);
  const billableDays = invalidOrder ? daysInclusive(item.start, item.end) : rentalPricingDays(dayMs(item.start), dayMs(item.end), pickupTime, returnTime);
  const minimumDays = item.minimumRentalDays ?? 1;
  const beneathMinimum = Number.isSafeInteger(minimumDays) && minimumDays > billableDays;

  useEffect(() => { if (lineNeedsClockRepair) setExpanded(true); }, [lineNeedsClockRepair]);
  useEffect(() => { if (initiallyExpanded) setExpanded(true); }, [initiallyExpanded]);

  const [slotReadAttempt, setSlotReadAttempt] = useState(0);
  const [pendingSlotRefresh, setPendingSlotRefresh] = useState<object | null>(null);
  const refreshSlotStock = useAction(api.sync.refreshCartDurationStock);
  const slotQueryArgs = useSharedTimes || firstClockRepairKey ? null : {
    listingId: item.listingId as any,
    start: dayMs(item.start),
    end: dayMs(item.end),
    pickupTime: pickupTime || undefined,
    returnTime: returnTime || undefined,
    pickupClockHour,
    items: cart.items.filter(i => i.key !== item.key).map(i => ({
      listingId: i.listingId as any,
      start: dayMs(i.start),
      end: dayMs(i.end),
      pickupTime: i.pickupTime || undefined,
      returnTime: i.returnTime || undefined,
    })),
  };
  const slotScopeKey = JSON.stringify([slotQueryArgs, quoteEnabled, item.key]);
  const slotScope = useMemo(() => ({}), [slotScopeKey]);
  const currentSlotScope = useRef(slotScope);
  currentSlotScope.current = slotScope;
  const slotFlight = useRef<object | null>(null);
  const refreshingSlots = pendingSlotRefresh === slotScope;
  const slotQuery = slotQueryArgs ? { ...slotQueryArgs, ...(slotReadAttempt ? { readAttempt: slotReadAttempt } : {}) } : "skip";
  const { data: slots, failed: slotQueryFailed } = useOptionalConvexQuery(api.availability.forTimeSlots, slotQuery);
  const pendingSlotRequest = slotQuery !== "skip" && slots === undefined && !slotQueryFailed ? JSON.stringify(slotQuery) : null;
  const [timedOutSlotRequest, setTimedOutSlotRequest] = useState<string | null>(null);
  const slotReadFailed = slotQueryFailed || pendingSlotRequest !== null && timedOutSlotRequest === pendingSlotRequest;
  useEffect(() => {
    setTimedOutSlotRequest(null);
    if (pendingSlotRequest === null) return;
    const timer = setTimeout(() => setTimedOutSlotRequest(pendingSlotRequest), CHECKOUT_READ_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [pendingSlotRequest]);
  async function retrySlots() {
    if (slotFlight.current === slotScope || !quoteEnabled || !slotQueryArgs) return;
    slotFlight.current = slotScope;
    setPendingSlotRefresh(slotScope);
    try {
      if (!slotReadFailed) {
        await withCheckoutReadDeadline(refreshSlotStock({
          lineIndex: 0,
          items: [
            { listingId: slotQueryArgs.listingId, start: slotQueryArgs.start, end: slotQueryArgs.end, qty: 1 },
            ...slotQueryArgs.items.map(line => ({ ...line, qty: 1 })),
          ],
        }));
      }
    } catch {
      // The slot read still decides whether stock can be confirmed.
    } finally {
      if (slotFlight.current === slotScope) slotFlight.current = null;
      if (currentSlotScope.current === slotScope) {
        setSlotReadAttempt(attempt => attempt + 1);
        setPendingSlotRefresh(null);
      }
    }
  }

  const defaultSnapshot = cartReplacementSnapshot(cart.items);
  useEffect(() => {
    if (!quoteEnabled) { attemptedDefault.current = ""; return; }
    if (firstClockRepairKey || useSharedTimes || !defaultTimes || needsClockRepair({ ...item, ...defaultTimes }, clockRepairCutoff) ||
        item.pickupTime || item.returnTime || busy) return;
    const attempt = JSON.stringify([defaultSnapshot, item.key, defaultTimes.pickupTime, defaultTimes.returnTime, pricingContext, retryDefault]);
    if (attemptedDefault.current === attempt) return;
    attemptedDefault.current = attempt;
    const lines = cart.items;
    const index = lines.findIndex(line => line.key === item.key);
    if (index < 0) return;
    const pickup = defaultTimes.pickupTime, returned = defaultTimes.returnTime;
    const modeVersion = timeMode.current.version;
    setBusy(true);
    setError(null);
    setAccessoryRecovery(null);
    void (async () => {
      try {
        const availability = await withCheckoutReadDeadline(convex.query(api.availability.forTimeSlots, {
          listingId: item.listingId as any, start: dayMs(item.start), end: dayMs(item.end), pickupTime: pickup, returnTime: returned, pickupClockHour,
          items: lines.filter(line => line.key !== item.key).map(line => ({ listingId: line.listingId as any, start: dayMs(line.start), end: dayMs(line.end), pickupTime: line.pickupTime || undefined, returnTime: line.returnTime || undefined })),
        }), "Checking default times took too long. Choose a time or retry.");
        if (!quoteEnabledRef.current) return;
        if (availability?.stockStatus !== "fresh" || !availability.available || !availability.validPairs?.some(pair => pair.pickupTime === pickup && pair.returnTime === returned))
          throw new Error("The default times are unavailable for this item. Choose another time or retry.");
        const quoteItems = lines.map((line, lineIndex) => ({ listingId: line.listingId as any, title: line.title, start: dayMs(line.start), end: dayMs(line.end), pickupTime: lineIndex === index ? pickup : line.pickupTime, returnTime: lineIndex === index ? returned : line.returnTime, qty: 1, total: line.total, deposit: line.deposit, offerType: line.offerType }));
        const quote = await quoteWhileRentalCheckoutEnabled(quoteEnabledRef.current, () => withCheckoutReadDeadline(priceQuote({
          items: quoteItems,
          customerEmail: pricingEmail, token: account.token && account.me ? account.token : undefined,
          selectedMembership: cart.membership ? { tier: cart.membership.tier, intro: cart.membership.intro } : undefined,
          promoCode: cart.promo ?? undefined, fulfilment: "pickup", protection: "verify",
        }), "Checking the price took too long. Your times are unchanged."));
        if (!quoteEnabledRef.current) return;
        if (!matchesScheduledQuote(quote.items, quoteItems)) throw new Error("Could not check the default times. Choose another time or retry.");
        if (latestDefault.current.useSharedTimes || latestDefault.current.defaultTimes?.pickupTime !== pickup || latestDefault.current.defaultTimes?.returnTime !== returned)
          throw new Error("Default times changed. Choose a time or retry.");
        if (latestPricingContext.current !== pricingContext) throw new Error("Your checkout details changed. Choose a time or retry.");
        assertCheckoutTimeMode(modeVersion, timeMode.current.version);
        await cart.updateDatesAsync(item.key, item.start, item.end, quote.items[index].total, pickup, returned, "Default times applied to the new item.", { expectedBasket: defaultSnapshot });
      } catch (reason) {
        if (quoteEnabledRef.current) {
          setAccessoryRecovery(accessoryOfferRecovery(reason, lines, cart.checkoutScope));
          setError(checkoutQuoteError(reason, "Could not check the default times. Choose another time or retry."));
        }
      } finally { setBusy(false); }
    })();
  }, [defaultSnapshot, defaultTimes?.pickupTime, defaultTimes?.returnTime, item.key, item.pickupTime, item.returnTime, useSharedTimes, retryDefault, busy, pricingContext, quoteEnabled, pickupClockHour, clockRepairCutoff, firstClockRepairKey]);

  async function choose(first: string, last: string, notice?: string, prefer: "pickup" | "return" = "pickup") {
    if (!quoteEnabled || busy || firstClockRepairKey) return;
    restoreFocusAfterSave.current = !!timeControls.current?.contains(document.activeElement);
    setBusy(true);
    setError(null);
    setAccessoryRecovery(null);
    setTimeNotice(null);
    onNotice?.(null);
    const modeVersion = timeMode.current.version;
    try {
      let pickup = first, returned = last;
      if (useSharedTimes) {
        if (commonSlots?.stockStatus !== "fresh") throw new Error("Checking live availability for one time that fits the whole kit. Try again in a moment.");
        const pairs = commonSlots.validPairs ?? [];
        const requestedPickup = first || pickupTime;
        const requestedReturn = last || returnTime;
        const pair = selectSharedTimePair(pairs, requestedPickup || undefined, requestedReturn || undefined, prefer);
        if (!pair) throw new Error("That time is unavailable for the whole kit. Choose another time or change a date.");
        pickup = pair.pickupTime;
        returned = pair.returnTime;
      }
      const invalidSameDayOrder = item.start === item.end && !!pickup && !!returned && returned <= pickup;
      if (invalidSameDayOrder) {
        const message = "Return must be later than pickup on the same day. Choose a later return time or change the return date.";
        setTimeNotice(message);
        onNotice?.(message);
        return;
      }
      if (!pickup || !returned) {
        await cart.updateDatesAsync(item.key, item.start, item.end, item.total, pickup || undefined, returned || undefined, "Choose both valid times to update your price.", { expectedBasket: cartReplacementSnapshot(cart.items) });
        if (notice) {
          setTimeNotice(notice);
          onNotice?.(notice);
        }
        return;
      }
      const pricedIndex = cart.items.findIndex(entry => entry.key === item.key);
      if (pricedIndex < 0) throw new Error("This basket item changed. Refresh checkout and try again.");
      const quoteItems = cart.items.map((entry, index) => ({
        listingId: entry.listingId as any,
        title: entry.title,
        start: dayMs(entry.start),
        end: dayMs(entry.end),
        pickupTime: useSharedTimes || index === pricedIndex ? pickup : entry.pickupTime,
        returnTime: useSharedTimes || index === pricedIndex ? returned : entry.returnTime,
        qty: 1,
        total: entry.total,
        deposit: entry.deposit,
        offerType: entry.offerType,
      }));
      const expectedBasket = cartReplacementSnapshot(cart.items);
      const quote = await quoteWhileRentalCheckoutEnabled(quoteEnabledRef.current, () => withCheckoutReadDeadline(priceQuote({
        items: quoteItems,
        customerEmail: pricingEmail,
        token: account.token && account.me ? account.token : undefined,
        selectedMembership: cart.membership ? { tier: cart.membership.tier, intro: cart.membership.intro } : undefined,
        promoCode: cart.promo ?? undefined,
        fulfilment: "pickup",
        protection: "verify",
      }), "Checking the price took too long. Your times are unchanged."));
      if (!quoteEnabledRef.current) return;
      if (!matchesScheduledQuote(quote.items, quoteItems)) throw new Error("The updated price does not match the items in your kit. Try again.");
      if (latestPricingContext.current !== pricingContext) throw new Error("Your checkout details changed. Choose a time or retry.");
      assertCheckoutTimeMode(modeVersion, timeMode.current.version);
      const durationNotice = checkoutTimeDurationNotice(cart.items.map(entry => ({
        title: rentalTitle(entry.title), start: dayMs(entry.start), end: dayMs(entry.end),
        pickupTime: entry.pickupTime, returnTime: entry.returnTime,
      })), quoteItems.map(entry => ({ ...entry, title: rentalTitle(entry.title) })));
      const updatedNotice = durationNotice ?? notice;
      if (useSharedTimes) {
        const changed = cart.items.some(entry => entry.pickupTime !== pickup || entry.returnTime !== returned);
        await cart.updateAllTimesAsync(pickup, returned, quote.items.map(line => line.total), changed ? `All items set to ${pickup} pickup and ${returned} return.` : notice, expectedBasket);
        onSharedTimeSelected?.(prefer, { pickupTime: pickup, returnTime: returned });
      } else {
        await cart.updateDatesAsync(item.key, item.start, item.end, quote.items[pricedIndex].total, pickup, returned, notice, { expectedBasket });
      }
      if (updatedNotice) onNotice?.(updatedNotice);
    } catch (e) {
      restoreFocusAfterSave.current = false;
      if (quoteEnabledRef.current) {
        setAccessoryRecovery(accessoryOfferRecovery(e, cart.items, cart.checkoutScope));
        setError(checkoutQuoteError(e, "Could not update this rental time."));
      }
    } finally {
      setBusy(false);
    }
  }

  function choosePickup(time: string) {
    if (sameDay && returnTime && time >= returnTime) {
      const pairs = useSharedTimes ? commonSlots?.validPairs : slots?.validPairs;
      const next = pairs?.filter(pair => pair.pickupTime === time && pair.returnTime > time).map(pair => pair.returnTime).sort()[0];
      if (next) {
        void choose(time, next, `Pickup saved at ${time}. Return moved to ${next} so it is later than pickup.`);
        return;
      }
      if (!useSharedTimes) {
        void choose(time, "", `Pickup saved at ${time}. No return time is available later that day; change the return date.`);
        return;
      }
    }
    void choose(time, returnTime);
  }

  function chooseReturn(time: string) {
    if (sameDayPickupBoundary && time <= sameDayPickupBoundary) {
      const message = "Choose a return time later than pickup. Your current times were kept.";
      setError(null);
      setTimeNotice(message);
      onNotice?.(message);
      return;
    }
    void choose(pickupTime, time, undefined, "return");
  }

  useEffect(() => {
    if (!lineNeedsClockRepair || !quoteEnabled) {
      attemptedClockRepair.current = "";
      return;
    }
    // Let the first affected line commit before attempting the next one.
    // A changed basket invalidates the snapshot and is retried from fresh data.
    if (busy || firstClockRepairKey !== item.key) return;
    const repairKey = JSON.stringify([defaultSnapshot, item.key, retryRepair]);
    if (attemptedClockRepair.current === repairKey) return;
    attemptedClockRepair.current = repairKey;
    const message = pickupExpired
      ? "Your pickup time has passed. Choose a new pickup time."
      : invalidOrder
        ? "An earlier return time was cleared. Choose a return time later than pickup or change the return date."
        : `An old time outside our London hours was cleared. Choose a new time within our opening hours (${HOURS_LABEL}).`;
    setError(null);
    setBusy(true);
    void cart.updateDatesAsync(item.key, item.start, item.end, item.total, pickupTime || undefined, returnTime || undefined, message, { expectedBasket: defaultSnapshot })
      .then(() => { setTimeNotice(message); onNotice?.(message); })
      .catch(reason => setError(checkoutQuoteError(reason, "Could not clear the old rental time.")))
      .finally(() => setBusy(false));
  }, [lineNeedsClockRepair, quoteEnabled, busy, firstClockRepairKey, defaultSnapshot, retryRepair, pickupExpired, invalidOrder, item.key, item.start, item.end, item.total, pickupTime, returnTime, cart.updateDatesAsync, onNotice]);

  const dateLabel = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Europe/London" });
  const status = pickupDatePassed ? "Change dates" : invalidOrder ? "Fix return time" : lineNeedsClockRepair ? "Times needed" : beneathMinimum ? `${minimumDays}-day minimum` : pickupTime && returnTime ? `${pickupTime} → ${returnTime}` : "Times needed";
  const returnBoundarySlots = useSharedTimes
    ? commonSlots?.returnBoundarySlots ?? commonSlots?.returnSlots ?? []
    : slots?.returnBoundarySlots ?? slots?.returnSlots ?? [];
  const allowedReturnSlots = sameDayPickupBoundary
    ? returnBoundarySlots.filter(time => time > sameDayPickupBoundary)
    : returnBoundarySlots;
  const noLaterSameDayReturn = !beneathMinimum && !!sameDayPickupBoundary && (useSharedTimes ? commonSlots?.stockStatus : slots?.stockStatus) === "fresh" && !allowedReturnSlots.length;
  const noAvailablePickup = !beneathMinimum && !useSharedTimes && slots?.stockStatus === "fresh" &&
    !(slots.pickupBoundarySlots ?? slots.pickupSlots)?.length;

  return <div className="py-2.5" data-checkout-item-times={item.key}>
      {(item.marketingOnly || unavailable) && <div role="status" className="mb-2 rounded-xl border border-amber-300/20 bg-amber-300/[.05] p-3 text-xs leading-5 text-amber-100"><p>{item.marketingOnly ? "This item can’t be included in this booking." : "Unavailable for these dates."}</p><p className="mt-1 text-white/65">{item.marketingOnly ? "Choose an available alternative below or remove this item." : "Choose a checked replacement or change dates."}</p><Link href={alternativesHref} className="mt-2 inline-flex min-h-[46px] items-center justify-center rounded-lg border border-amber-200/30 bg-amber-100/[.08] px-3 font-semibold text-amber-100 transition hover:bg-amber-100/[.14] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">View checked alternatives</Link></div>}
    <button
      ref={rowButton}
      type="button"
      className="flex min-h-10 w-full items-center justify-between gap-3 rounded-lg px-2 text-left transition-colors hover:bg-white/[.035]"
      aria-expanded={expanded}
      aria-controls={`${id}-controls`}
      onClick={() => setExpanded(value => !value)}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2.5">
        <span data-testid="checkout-item-thumbnail" className="h-10 w-10 shrink-0 overflow-hidden rounded-lg border border-white/10 shadow-sm shadow-black/25">
          <SmartImage src={item.heroImage} fallbackSources={item.imageSources ?? []} alt="" className="h-full w-full" fit="cover" />
        </span>
        <span className="min-w-0 flex-1">
          <span title={rentalTitle(item.title)} className="block text-xs font-medium leading-snug text-white/85 sm:text-sm" style={{ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: 2, overflow: "hidden" }}>{rentalTitle(item.title)}</span>
          <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 text-[11px]">
            <span className="text-white/45">{dateLabel(item.start)}{item.start !== item.end ? ` – ${dateLabel(item.end)}` : ""}</span>
            <span className={`${pickupTime && returnTime && !pickupDatePassed && !invalidOrder && !beneathMinimum ? "text-accent-200/80" : "text-amber-200/75"}`}>{status}</span>
          </span>
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        <svg data-testid="checkout-times-chevron" className={`h-4 w-4 text-white/45 transition-transform duration-300 ease-out motion-reduce:transition-none ${expanded ? "rotate-180" : ""}`} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m5 7.5 5 5 5-5"/></svg>
      </span>
    </button>
    {expanded && <div ref={timeControls} id={`${id}-controls`} className="mt-2 rounded-lg border border-white/10 bg-white/[.02] p-2.5">
      <div className="grid grid-cols-2 gap-2 sm:gap-3">
        <TimeSlotPicker id={`${id}-pickup`} label={`${delivery ? "Delivery" : "Pickup"} · ${dateLabel(item.start)}`} value={pickupTime} onChange={choosePickup} disabled={!quoteEnabled || !!firstClockRepairKey || (useSharedTimes ? commonSlots?.stockStatus !== "fresh" || !commonSlots.validPairs?.length || busy : slots?.stockStatus !== "fresh" || busy)} allowedSlots={useSharedTimes ? commonSlots?.pickupBoundarySlots ?? commonSlots?.pickupSlots : slots?.pickupBoundarySlots ?? slots?.pickupSlots ?? []} />
        <TimeSlotPicker id={`${id}-return`} label={`${delivery && deliveryLegs !== "one_way" ? "Collection" : "Return"} · ${dateLabel(item.end)}`} value={returnTime} onChange={chooseReturn} disabled={!quoteEnabled || !!firstClockRepairKey || (useSharedTimes ? commonSlots?.stockStatus !== "fresh" || !commonSlots.validPairs?.length || busy : slots?.stockStatus !== "fresh" || busy || !allowedReturnSlots.length)} allowedSlots={allowedReturnSlots} />
      </div>
      {!useSharedTimes && (slotReadFailed || slots?.stockStatus === "refresh_required" || refreshingSlots) && <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200" role="status">
        <span>{slotReadFailed ? "Couldn’t load pickup and return times." : "Check stock before choosing times."}</span>
        <button type="button" disabled={!quoteEnabled || refreshingSlots} className="min-h-11 underline underline-offset-4" onClick={() => void retrySlots()}>{refreshingSlots ? "Checking stock…" : "Retry times"}</button>
      </div>}
      {!beneathMinimum && useSharedTimes && commonSlots?.stockStatus === "fresh" && !commonSlots.validPairs?.length && <p className="mt-2 text-xs text-amber-200" role="status">No pickup and return pair fits every item. Change a date or turn off shared times.</p>}
      {(pickupDatePassed || noAvailablePickup) && <p className="mt-2 text-xs text-amber-200" role="status">{pickupDatePassed ? "This pickup date has passed." : "No pickup time is available on these dates."} <Link href="/cart" className="underline underline-offset-4">Change dates in your basket</Link>.</p>}
      {beneathMinimum && <p className="mt-2 text-xs text-amber-200" role="status">Choose a rental of at least {minimumDays} days. Adjust the times or <Link href="/cart" className="underline underline-offset-4">change dates in your basket</Link>.</p>}
      {pickupTime && returnTime && !invalidOrder && !beneathMinimum && <p className="mt-2 text-[11px] leading-relaxed text-accent-200/75" aria-live="polite">{billableDays} rental day{billableDays === 1 ? "" : "s"}{isFirstBasketItem ? " · Each started 24 hours adds a day. Your total updates with your times." : ""}</p>}
      {invalidOrder && <p role="alert" className="mt-2 text-xs text-amber-200">Return must be later than pickup on the same day. Choose a later return time or change the return date.</p>}
      {!beneathMinimum && !useSharedTimes && pickupTime && returnTime && slots?.stockStatus === "fresh" && !slots.available && !invalidOrder && <p className="mt-2 text-xs text-amber-200">No time is available for this item on these dates. Your basket is saved; change the date above or choose a replacement below.</p>}
      {busy && <p className="mt-2 text-xs text-white/55" role="status">Updating rental duration and price…</p>}
      {timeNotice && <p className="mt-2 text-xs text-amber-200" role="status">{timeNotice}</p>}
      {noLaterSameDayReturn && <p className="mt-2 text-xs text-amber-200" role="status">No return time is available later that day. Change the return date.</p>}
      {error && <p role="alert" className="mt-2 text-xs text-red-300">{error}</p>}
      {error && <CheckoutAccessoryRecovery recovery={accessoryRecovery} items={cart.items} scope={cart.checkoutScope} removeMany={cart.removeManyAsync} onRemoved={() => { setError(null); setAccessoryRecovery(null); }} />}
      {error && lineNeedsClockRepair && <button type="button" onClick={() => setRetryRepair(value => value + 1)} className="mt-2 text-xs text-accent-200 underline">Retry clearing old times</button>}
      {error && !lineNeedsClockRepair && defaultTimes && !pickupTime && !returnTime && <button type="button" onClick={() => setRetryDefault(value => value + 1)} className="mt-2 text-xs text-accent-200 underline">Retry default times</button>}
    </div>}
    {!expanded && error && <p role="alert" className="ml-2 mt-1 text-xs text-red-300">{error}</p>}
  </div>;
}
