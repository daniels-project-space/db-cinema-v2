import React, { useId, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { BookingPanel } from "@/components/booking/BookingPanel";
import { Calendar } from "@/components/booking/Calendar";
import { CartItemTimes } from "@/components/cart/CartItemTimes";
import { pickRentalDates } from "@/lib/dateSelection";
import { londonCalendarMonth } from "@/lib/dates";
import { validateCalendarStockRequest } from "../../convex/lib/stockRequest";
import { planCartAdditions } from "../../shared/cartAdditions";
import { assertReplacementSnapshot } from "../../shared/cartReplacementSet";

let version = 0;
let basket: any[] = [];
let addMode: "normal" | "fail" | "wait" = "normal";
let releaseAdd: (() => void) | null = null;
async function fixtureAdd(item: any, isCurrent?: () => boolean) {
  if (addMode === "fail") throw Error("Add failed");
  if (addMode === "wait") await new Promise<void>(resolve => { releaseAdd = resolve; });
  if (isCurrent && !isCurrent()) throw Error("Your selected dates changed");
  const plan = planCartAdditions(basket, [item]);
  if (!plan.ok) return false;
  basket = [...basket, ...plan.lines];
  notify();
  return true;
}
async function fixtureDuplicate(key: string, expectedBasket: string, isCurrent?: () => boolean) {
  if (addMode === "wait") await new Promise<void>(resolve => { releaseAdd = resolve; });
  if (isCurrent && !isCurrent()) throw Error("Your selected dates changed");
  assertReplacementSnapshot(basket, expectedBasket);
  const original = basket.find(item => item.key === key);
  if (!original) throw Error("The original basket line is missing");
  basket = [...basket, {...original, key: crypto.randomUUID()}];
  notify();
}
const listeners = new Set<() => void>();
const notify = () => { version++; listeners.forEach(listener => listener()); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); };
const listing = {
  _id: "listing-date-only-fixture",
  slug: "date-only-fixture",
  title: "Sony FX3 Camera Kit",
  heroImage: null,
  pricing: { daily: 100, day3Total: 270 },
  depositAmount: 50,
  minimumRentalDays: 1,
  marketingOnly: false,
  bookable: true,
};

export function useFixtureQuery(path: any, args: any) {
  useSyncExternalStore(subscribe, () => version, () => version);
  if (args === "skip") return undefined;
  const key = String(path);
  (window as any).fixture.queryLog.push({ key, args });
  if (key === "settings.get") return fixtureBookingPolicy();
  if (key === "availability.forCalendar") {
    if ((window as any).fixture.calendarQueryFailure) throw Error("Injected calendar query failure");
    return fixtureCalendarDays(args);
  }
  if (key === "availability.forCart" || key === "availability.forCartLines") {
    return fixtureCartStock(key, args);
  }
  if (key === "availability.forTimeSlots") return fixtureTimeSlots(args);
  throw Error(`Unexpected fixture query ${key}`);
}

function fixtureBookingPolicy() {
  const { bookingPolicyState } = (window as any).fixture;
  if (bookingPolicyState === "failed") throw Error("Injected booking policy query failure");
  if (bookingPolicyState === "waiting") return undefined;
  return { setupIntentSecurityEnabled: false, cardHoldSecurityEnabled: false, assessmentSecurityEnabled: false, refundableDepositEnabled: false };
}

function fixtureTimeSlots(args: any) {
  if ((window as any).fixture.timeSlotReadFails && !args.readAttempt) throw Error("Injected time slot read failure");
  if ((window as any).fixture.timeSlotStockStale) return { stockStatus: "refresh_required", available: 0 };
  return {
    stockStatus: "fresh",
    available: 3,
    pickupSlots: ["09:00", "10:00", "18:00", "21:00"],
    returnSlots: ["10:00", "11:00", "19:00", "22:00"],
    pickupBoundarySlots: ["09:00", "10:00", "18:00", "21:00"],
    returnBoundarySlots: ["10:00", "11:00", "19:00", "22:00"],
    validPairs: [{ pickupTime: "09:00", returnTime: "10:00" }, { pickupTime: "18:00", returnTime: "19:00" }],
  };
}

function fixtureCartStock(key: string, args: any) {
  if ((window as any).fixture.cartQueryFailure) throw Error("Injected gear stock query failure");
  if ((window as any).fixture.selectionStock === "checking") return undefined;
  const lines = args.items.map((item: any) => {
    if (item.start === Date.UTC(2035, 0, 1)) return { available: 0, ok: false };
    if ((window as any).fixture.selectionStock === "unknown") return {available:0,ok:null,stockStatus:"refresh_required"};
    if ((window as any).fixture.selectionStock === "unavailable") return {available:0,ok:false};
    if ((window as any).fixture.copyLimit && args.items.filter((line: any) =>
      line.listingId === item.listingId && line.start <= item.end && line.end >= item.start).length > (window as any).fixture.copyLimit)
      return {available:(window as any).fixture.copyLimit,ok:false};
    const extendsToThreeDays = item.end - item.start >= 2 * 86400000;
    const extensionState = (window as any).fixture.extensionAvailable;
    if (extendsToThreeDays && extensionState === "refresh") {
      return { available: 0, ok: null, stockStatus: "refresh_required" };
    }
    const ok = !extendsToThreeDays || extensionState !== false;
    return { available: ok ? 3 : 0, ok };
  });
  const grouped = { [listing._id]: lines.find((line: any) => line.ok !== true) ?? lines.at(-1) };
  return key === "availability.forCartLines" ? { lines, grouped } : grouped;
}

export function useFixtureQueries(requests: Record<string, {query:any; args:any}>) {
  useSyncExternalStore(subscribe, () => version, () => version);
  const subscription = useId();
  const query = requests.calendar;
  const fixture = (window as any).fixture;
  if (query) fixture.calendarSubscriber = subscription;
  if (fixture.calendarSubscriber === subscription) fixture.calendarSubscriptions.push(Boolean(query));
  return Object.fromEntries(Object.entries(requests).map(([name, { query, args }]) => {
    const key = String(query);
    (window as any).fixture.queryLog.push({key, args});
    try {
      if (key === "settings.get") return [name, fixtureBookingPolicy()];
      if (key === "availability.forCalendar") {
        if ((window as any).fixture.calendarQueryFailure) throw Error("Injected calendar query failure");
        if (fixture.stalledCalendarReadAttempt === (args.readAttempt ?? 0)) return [name, undefined];
        return [name, fixtureCalendarDays(args)];
      }
      if (key === "availability.forTimeSlots") {
        return [name, fixtureTimeSlots(args)];
      }
      if (key === "availability.forCartLines" && fixture.stalledStockReads[name] === (args.readAttempt ?? 0)) {
        return [name, undefined];
      }
      return [name, fixtureCartStock(key, args)];
    } catch (reason) {
      return [name, reason];
    }
  }));
}

function fixtureCalendarDays(args: {monthStart:number; rangeStart?:number}) {
  const count = validateCalendarStockRequest({items:[], ...args});
  return Object.fromEntries(Array.from({ length:count }, (_, index) => {
    const day = args.monthStart + index * 86400000;
    const isoDay = new Date(day).toISOString().slice(0, 10);
    if ((window as any).fixture.unknownStockDate === isoDay)
      return [isoDay, { ok:false, available:0, stockStatus:"refresh_required" }];
    if ((window as any).fixture.occupiedStockDate === isoDay)
      return [isoDay, { ok:false, available:0 }];
    const ok = !args.rangeStart || Math.abs(day - args.rangeStart) / 86400000 + 1 >= listing.minimumRentalDays;
    return [isoDay, { ok, available:ok ? 3 : 0 }];
  }));
}

async function fixtureRefreshCalendar(args: {monthStart:number; rangeStart?:number}) {
  const fixture = (window as any).fixture;
  fixture.calendarRequests.push(args);
  const days = fixtureCalendarDays(args);
  if (fixture.pauseNextCalendarRefresh) {
    fixture.pauseNextCalendarRefresh = false;
    await new Promise<void>(resolve => { fixture.finishCalendarRefresh = resolve; });
  }
  return { days };
}

const fixtureRefreshSlotStock = async (args: unknown) => {
  const fixture = (window as any).fixture;
  fixture.slotStockRefresh = args;
  if (fixture.pauseNextSlotRefresh) {
    fixture.pauseNextSlotRefresh = false;
    await new Promise<void>(resolve => { fixture.finishSlotRefresh = resolve; });
  }
  fixture.timeSlotStockStale = false;
  return {checkedAt:Date.now(),available:true,otherUnconfirmedIndices:[]};
};

export function useFixtureAction(path: any) {
  if (String(path) === "sync.refreshCalendarStock") return fixtureRefreshCalendar;
  if (String(path) === "sync.refreshCartDurationStock") return fixtureRefreshSlotStock;
  return async (args: any) => {
    if (String(path) === "checkout.priceQuote") return { items: args.items.map((item: any) => ({ total: item.total })) };
    throw Error(`Unexpected fixture action ${String(path)}`);
  };
}

export function useFixtureMutation(path: any) {
  return async (args: any) => {
    const fixture = (window as any).fixture;
    if (String(path) === "analytics.track") fixture.events.push(args);
    if (String(path) === "waitlist.add") {
      (fixture.waitlistCalls ??= []).push(args);
      if (fixture.stallWaitlist) await new Promise(resolve => { fixture.finishWaitlist = resolve; });
      return {ok:true};
    }
    return null;
  };
}
export function useFixtureConvex() { return { query: async () => ({}) }; }
export const useFixtureAccount = () => ({ me: null, token: null });

export function useFixtureCart() {
  useSyncExternalStore(subscribe, () => version, () => version);
  return {
    items: basket,
    membership: null,
    promo: null,
    add: (item: any) => { basket = [...basket, { ...item, key: item.key ?? `${item.listingId}|${item.start}|${item.days}` }]; notify(); },
    addAsync: fixtureAdd,
    duplicateItemAsync: fixtureDuplicate,
    updateDates: () => {},
    updateAllTimes: () => {},
  };
}

(window as any).fixture = {
  queryLog: [] as Array<{ key: string; args: any }>,
  bookingPolicyState: "ready",
  setBookingPolicy(value: string) { this.bookingPolicyState = value; notify(); },
  calendarRequests: [] as Array<{ monthStart: number; rangeStart?: number }>,
  calendarSubscriptions: [] as boolean[],
  calendarSubscriber: null as string | null,
  selectionStock: "checked",
  setSelectionStock(value: string) { this.selectionStock = value; notify(); },
  unknownStockDate: null as string | null,
  occupiedStockDate: null as string | null,
  setOccupiedStockDate(value: string | null) { this.occupiedStockDate = value; notify(); },
  calendarQueryFailure: false,
  stalledStockReads: {} as Record<string, number>,
  stallSelectedStockReads(names: string[]) {
    const lastQuery = this.queryLog.findLast((entry: any) => entry.key === "availability.forCartLines");
    this.stalledStockReads = Object.fromEntries(names.map(name => [name, lastQuery?.args.readAttempt ?? 0]));
    notify();
  },
  stalledCalendarReadAttempt: null as number | null,
  stallCurrentCalendarRead() {
    const lastCalendarQuery = this.queryLog.findLast((entry: any) => entry.key === "availability.forCalendar");
    this.stalledCalendarReadAttempt = lastCalendarQuery?.args.readAttempt ?? 0;
    notify();
  },
  setCalendarQueryFailure(value: boolean) { this.calendarQueryFailure = value; notify(); },
  cartQueryFailure: false,
  setCopyLimit(value: number) { this.copyLimit = value; notify(); },
  setCartQueryFailure(value: boolean) { this.cartQueryFailure = value; notify(); },
  setUnknownStockDate(value: string | null) { this.unknownStockDate = value; notify(); },
  events: [] as any[],
  extensionAvailable: true,
  setMinimumDays(value: number) { listing.minimumRentalDays = value; notify(); },
  setThreeDayTotal(value: number) { listing.pricing = { ...listing.pricing, day3Total: value }; notify(); },
  setAddMode(value: "normal" | "fail" | "wait") { addMode = value; },
  releaseAdd() { releaseAdd?.(); releaseAdd = null; },
  setMarketingOnly(value: boolean) { listing.marketingOnly = value; listing.bookable = !value; notify(); },
  clearBasket() { basket = []; notify(); },
  setExtensionAvailable(value: boolean | "refresh") { this.extensionAvailable = value; notify(); },
  addUnavailablePeriod() {
    basket = [{ key: "prior-request", listingId: listing._id, start: "2035-01-01", end: "2035-01-01" }];
    notify();
  },
  getBasket: () => basket,
  removeLastCopy() { basket = basket.slice(0, -1); notify(); },
  getCart: () => ({
    items: basket,
    membership: null,
    promo: null,
    add: (item: any) => { basket = [...basket, { ...item, key: item.key ?? `${item.listingId}|${item.start}|${item.days}` }]; notify(); },
    addAsync: fixtureAdd,
    duplicateItemAsync: fixtureDuplicate,
    updateDates: () => {},
    updateAllTimes: () => {},
  }),
};

function App() {
  useSyncExternalStore(subscribe, () => version, () => version);
  const [page, setPage] = useState<"browse" | "cart" | "checkout">("browse");
  const [start, setStart] = useState<string | null>(null);
  const [end, setEnd] = useState<string | null>(null);
  const [pricesReady, setPricesReady] = useState(true);
  (window as any).fixture.setPricesReady = setPricesReady;
  (window as any).fixture.setSelectedDates = (from: string, to: string) => { setStart(from); setEnd(to); };
  const [month, setMonth] = useState(londonCalendarMonth);
  (window as any).fixture.setCalendarMonth = (year: number, month: number) => setMonth(new Date(year, month - 1, 1));
  const pick = (date: string) => { const next = pickRentalDates(start, end, date); setStart(next.start); setEnd(next.end); };
  if (new URLSearchParams(location.search).has("strict-stock")) {
    return <Calendar month={new Date(2030,6,1)} onMonthChange={setMonth} start="2030-07-03" end="2030-07-03" unavailable={new Set()} unconfirmed={new Set(["2030-07-05"])} onPick={pick} touchFriendly />;
  }
  return <main>
    <nav aria-label="Fixture navigation">
      <button data-testid="open-browse" onClick={() => setPage("browse")}>Browse</button>
      <button data-testid="open-cart" onClick={() => setPage("cart")}>Open kit</button>
      <button data-testid="open-checkout" onClick={() => setPage("checkout")}>Continue to checkout</button>
    </nav>
    {page === "browse" && <BookingPanel listing={listing as any} start={start} end={end} month={month} onPick={pick} onEndChange={setEnd} onMonthChange={setMonth} unavailable={new Set()} touchFriendlyCalendar pricesReady={pricesReady} />}
    {page === "cart" && <section aria-label="Kit review">{basket.map(item => <article key={item.key} data-testid="cart-line">{item.title} · {item.start} – {item.end}</article>)}</section>}
    {page === "checkout" && <section aria-label="Checkout times">{basket.map(item => <CartItemTimes key={item.key} item={item} quoteEnabled />)}</section>}
  </main>;
}

createRoot(document.getElementById("root")!).render(<App />);
