"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useAction, useConvex } from "convex/react";
import { api } from "@cvx/_generated/api";
import { SmartImage } from "@/components/SmartImage";
import { Calendar } from "@/components/booking/Calendar";
import { useCart } from "@/components/cart/CartProvider";
import { dayMs } from "@/lib/dates";
import { datedListingHref } from "@/lib/datedListingHref";
import { formatGbp } from "@/lib/pricing";
import { withCheckoutReadDeadline } from "@/lib/withCheckoutReadDeadline";
import { sameVisibleReplacementOffers } from "../../../shared/cartReplacementOffer";

type Listing = {
  _id: string;
  title: string;
  displayOnly?: boolean;
  bookable?: boolean;
};

type Alternative = {
  listingId: string;
  slug: string;
  title: string;
  heroImage: string | null;
  imageSources: string[];
  days: number;
  perDay: number;
  total: number;
  deposit: number;
  included: string[];
  verifiedComponentContents: string[];
};

type Results =
  | { status: "refresh_required"; reason?: "retained_mapping" }
  | { status: "expired" }
  | { status: "ready"; keys: string[]; requested: number; options: { id: string; total: number; items: Alternative[] }[]; singles: Alternative[]; searchLimited: boolean; coverage?: "partial" | "review_required" }
  | null;

const validWindow = (start: string | null, end: string | null) => {
  if (!start || !end || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || end < start) return false;
  const startMs = dayMs(start), endMs = dayMs(end);
  return startMs > 0 && endMs >= startMs && endMs - startMs <= 365 * 86400000;
};

export function GearDetailAlternatives({
  listing,
  start,
  end,
  month,
  onPick,
  onMonthChange,
}: {
  listing: Listing;
  start: string | null;
  end: string | null;
  month: Date;
  onPick: (date: string) => void;
  onMonthChange: (date: Date) => void;
}) {
  const convex = useConvex();
  const refreshStock = useAction(api.sync.refreshCartDurationStock);
  const cart = useCart();
  const [selectedSourceKey, setSelectedSourceKey] = useState("");
  const latestCartItems = useRef(cart.items);
  latestCartItems.current = cart.items;
  const latestSelection = useRef("");
  latestSelection.current = JSON.stringify([listing._id, listing.bookable, listing.displayOnly, start, end, selectedSourceKey]);
  const [result, setResult] = useState<Results>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState("");
  const [added, setAdded] = useState("");
  const inFlight = useRef(false);

  const sourceInCart = cart.items.some((item) => item.listingId === listing._id);
  const dateWindowReady = validWindow(start, end);
  const sourceGroups = new Map<string, typeof cart.items>();
  for (const item of cart.items.filter(item => item.listingId === listing._id && item.start === start && item.end === end)) {
    const timeKey = JSON.stringify([item.pickupTime ?? null, item.returnTime ?? null]);
    sourceGroups.set(timeKey, [...(sourceGroups.get(timeKey) ?? []), item]);
  }
  const groups = [...sourceGroups.values()];
  const matchingSources = (groups.length === 1 ? groups[0] : groups.find(group => group.some(item => item.key === selectedSourceKey))) ?? [];
  const canReplace = matchingSources.length > 0 && matchingSources.every(item => !!item.pickupTime === !!item.returnTime);
  const mustChooseExistingWindow = groups.length > 0 && !canReplace;
  const args = useMemo(() => {
    if (!dateWindowReady || !start || !end) return null;
    return {
      items: [
        ...cart.items.map((item) => ({
          key: item.key,
          listingId: item.listingId as any,
          start: dayMs(item.start),
          end: dayMs(item.end),
          pickupTime: item.pickupTime,
          returnTime: item.returnTime,
          qty: 1,
        })),
        ...(!canReplace ? [{
          key: `detail-${listing._id}`,
          listingId: listing._id as any,
          start: dayMs(start),
          end: dayMs(end),
          qty: 1,
        }] : []),
      ],
      sourceKey: canReplace ? matchingSources[0].key : `detail-${listing._id}`,
      limit: 3,
    };
  }, [cart.items, canReplace, dateWindowReady, end, listing._id, selectedSourceKey, start]);

  useEffect(() => {
    let current = true;
    if (listing.displayOnly || listing.bookable !== false || mustChooseExistingWindow || !args || (!canReplace && cart.items.length >= 100)) {
      setResult(null);
      setLoading(false);
      setError("");
      return () => { current = false; };
    }
    setResult(null);
    setError("");
    setLoading(true);
    void withCheckoutReadDeadline(convex.query(api.cartReplacements.sets, args))
      .then((value) => {
        if (!current) return;
        if (!value) {
          setError("We couldn’t find a live quote for this listing. Try again or ask Gaffer.");
          return;
        }
        setResult(value as Results);
      })
      .catch(() => { if (current) setError("Couldn’t check these dates. Try again."); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [args, canReplace, cart.items.length, convex, listing.bookable, listing.displayOnly, mustChooseExistingWindow, retry]);

  if (listing.displayOnly || listing.bookable !== false) return null;

  async function retrySharedStock() {
    if (!args || refreshing) return;
    const selection = latestSelection.current;
    const lineIndex = args.items.findIndex(item => item.key === args.sourceKey);
    setRefreshing(true);
    setError("");
    try {
      await withCheckoutReadDeadline(refreshStock({ items: args.items.map(({ key: _key, ...item }) => item), lineIndex }));
      if (latestSelection.current === selection) setRetry(value => value + 1);
    } catch {
      if (latestSelection.current === selection) setError("Couldn’t refresh stock. Please try again.");
    } finally {
      setRefreshing(false);
    }
  }


  const requestDates = (choice: Alternative[]) => choice.map((item) => ({
    listingId: item.listingId,
    slug: item.slug,
    title: item.title,
    heroImage: item.heroImage,
    imageSources: item.imageSources,
    start: start!,
    end: end!,
    days: item.days,
    perDay: item.perDay,
    total: item.total,
    deposit: item.deposit,
    ...(canReplace ? { pickupTime: matchingSources[0].pickupTime, returnTime: matchingSources[0].returnTime } : {}),
  }));

  const blockReason = (choices: Alternative[]) => {
    if (cart.items.length - (canReplace ? matchingSources.length : 0) + choices.length > 100) return "Your kit is full";
    const ids = choices.map((choice) => choice.listingId);
    if (!canReplace && new Set(ids).size !== ids.length) return "This set needs the same listing more than once";
    if (!canReplace && choices.some((choice) => cart.items.some((item) => item.listingId === choice.listingId && item.start === start && item.end === end))) return "Already in your kit for these dates";
    return "";
  };

  async function addFreshOption(id: string, single = false) {
    if (!args || !start || !end || loading || inFlight.current) return;
    inFlight.current = true;
    const expectedBasket = JSON.stringify(latestCartItems.current);
    const expectedSelection = latestSelection.current;
    setLoading(true);
    setError("");
    setAdded("");
    try {
      const fresh = await withCheckoutReadDeadline(convex.query(api.cartReplacements.sets, args))
        .catch(() => { throw Error("Couldn’t check that alternative. Please try again."); }) as Results;
      if (latestSelection.current !== expectedSelection) throw Error("Your selected dates changed. Check the alternatives again.");
      if (fresh?.status !== "ready") {
        setResult(fresh);
        if (fresh?.status === "expired") return;
        if (fresh?.reason !== "retained_mapping") setError(fresh?.status === "refresh_required" ? "Shared stock is refreshing. Check again shortly." : "This option changed. Refresh the results.");
        return;
      }
      setResult(fresh);
      if (JSON.stringify(latestCartItems.current) !== expectedBasket) throw Error("Your kit changed. Check these dates again.");
      if (fresh.coverage && single) throw Error("Open the listing to book this item separately.");
      const choice = single
        ? fresh.singles.find((item) => item.listingId === id)
        : fresh.options.find((option) => option.id === id)?.items;
      const choices = choice ? (Array.isArray(choice) ? choice : [choice]) : [];
      if (!choices.length) throw Error("That alternative is no longer available. Choose another option.");
      const shownOption = result?.status === "ready" ? result.options.find(option => option.id === id) : undefined;
      const freshOption = fresh.options.find(option => option.id === id);
      const shownChoices = result?.status !== "ready" ? undefined : single ? result.singles.filter(item => item.listingId === id) : shownOption?.items;
      if (!sameVisibleReplacementOffers(shownChoices, choices) || (!single && shownOption?.total !== freshOption?.total)) throw Error("The price or included equipment changed. Review the updated alternative before choosing it.");
      if (canReplace && single) throw Error("Choose a complete alternative set to replace this request.");
      const reason = blockReason(choices);
      if (reason) throw Error(reason);
      if (canReplace) {
        const expectedKeys = matchingSources.map(item => item.key).sort();
        if (!Array.isArray(fresh.keys) || JSON.stringify([...fresh.keys].sort()) !== JSON.stringify(expectedKeys)) throw Error("Your kit changed. Check the alternatives again.");
        await cart.switchSetAsync(expectedBasket, expectedKeys, requestDates(choices));
      } else if (!await cart.addManyAsync(requestDates(choices))) throw Error("Could not add these alternatives. Check your basket and try again.");
      setAdded(canReplace ? cart.items.filter(item => item.listingId === listing._id).length > matchingSources.length ? "Selected rental replaced; your other requests remain in your kit." : "Your unavailable request was replaced with the selected alternative." : choices.length === 1 ? `${choices[0].title} added to your kit.` : `${choices.length} available alternatives added to your kit.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Couldn’t add this alternative. Try again.");
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }

  const displayResult = result;
  const options = displayResult?.status === "ready" ? displayResult.options : [];
  const hasAddableOption = options.some((option) => !blockReason(option.items));
  const singles = displayResult?.status === "ready" && !hasAddableOption && (!canReplace || displayResult.coverage === "partial") ? displayResult.singles : [];

  return (
    <section data-testid="gear-detail-alternatives" className="overflow-hidden rounded-2xl border border-white/10 bg-white/[0.035] shadow-[0_18px_50px_rgba(0,0,0,.24)] backdrop-blur-xl">
      <div className="border-b border-white/[0.08] px-4 py-4 sm:px-5">
        <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[.16em] text-accent-200/80">
          <span aria-hidden="true" className="grid h-7 w-7 place-items-center rounded-full border border-accent-300/25 bg-accent-300/[.08] text-sm">↗</span>
          <span>Availability</span>
        </div>
        <h2 className="mt-3 font-display text-lg font-semibold text-white">Find a live alternative</h2>
        <p className="mt-1 text-xs leading-5 text-white/55">Choose dates to see compatible gear, real stock and pricing.</p>
      </div>

      <div className="space-y-3 p-3 sm:p-4">
        <div role="group" aria-label="Select rental dates" data-testid="gear-alternative-calendar">
          <Calendar month={month} onMonthChange={onMonthChange} start={start} end={end} unavailable={new Set()} onPick={onPick} touchFriendly />
        </div>
        <p className="rounded-xl border border-white/[.07] bg-black/20 px-3 py-2.5 text-[11px] leading-4 text-white/55">{canReplace && matchingSources[0].pickupTime ? `Your ${matchingSources[0].pickupTime} pickup and ${matchingSources[0].returnTime} return stay the same.` : groups.length > 1 ? "Choose an existing rental time to keep it unchanged." : sourceInCart && !groups.length && dateWindowReady ? "Your existing rental dates stay in your kit. Any item added here uses the dates shown above." : "Exact pickup and return times are chosen at checkout."}</p>
        {groups.length > 1 && <div role="group" aria-label="Choose which rental time to replace" className="space-y-2 rounded-xl border border-white/[.07] bg-white/[.025] p-3">
          <p className="text-xs font-medium text-white/80">Choose which rental to replace</p>
          {groups.map(group => {
            const item = group[0];
            const incomplete = !!item.pickupTime !== !!item.returnTime;
            const selected = group.some(candidate => candidate.key === selectedSourceKey);
            return <button key={item.key} type="button" aria-pressed={selected} disabled={incomplete} onClick={() => setSelectedSourceKey(item.key)} className={`min-h-11 w-full rounded-lg border px-3 text-left text-xs hover:border-accent-200/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-200 disabled:opacity-45 ${selected ? "border-accent-300/70 bg-accent-300/10 text-accent-100" : "border-white/10 text-white/75"}`}>
              {incomplete ? "Finish choosing times in your kit" : item.pickupTime ? `${item.pickupTime} pickup · ${item.returnTime} return` : "Times not selected"}{group.length > 1 ? ` · ${group.length} items` : ""}
            </button>;
          })}
        </div>}

        {mustChooseExistingWindow ? (
          <div role="status" className="rounded-xl border border-amber-200/20 bg-amber-200/[.06] p-3 text-xs leading-5 text-amber-100/80">
            {groups.length > 1 ? "Choose a rental time above to see its alternatives." : "Finish choosing this item's times in your kit first."} <a href="/cart" className="ml-1 underline underline-offset-2">Review your kit</a>.
          </div>
        ) : !dateWindowReady ? (
          <p className="rounded-xl border border-white/[.07] bg-white/[.025] px-3 py-3 text-xs text-white/55" role="status">{start && end ? "Choose dates no more than 365 days apart." : start ? "Choose an end date to check alternatives." : "Choose dates to check current availability and price."}</p>
        ) : !canReplace && cart.items.length >= 100 ? (
          <p role="status" className="rounded-xl border border-amber-200/20 bg-amber-200/[.06] p-3 text-xs text-amber-100/80">Your kit is full. Remove an item before adding alternatives.</p>
        ) : loading ? (
          <div role="status" aria-live="polite" className="rounded-xl border border-accent-200/15 bg-accent-200/[.05] p-3 text-xs text-white/65">Checking live stock and price…</div>
        ) : displayResult?.status === "expired" ? (
          <p role="status" className="text-xs text-white/70">Choose new dates to see alternatives.</p>
        ) : displayResult?.status === "refresh_required" ? (
          <div className="rounded-xl border border-amber-200/20 bg-amber-200/[.05] p-3">
            {displayResult.reason === "retained_mapping" ? <p role="status" className="text-xs text-amber-100/80">Stock for another item in this rental window needs a team check. <a href="/contact" className="underline underline-offset-4">Contact the team</a>.</p> : <>
              <p role="status" className="text-xs text-amber-100/80">Live stock is refreshing. No availability is shown yet.</p>
              {error && <p role="alert" className="mt-2 text-xs text-amber-100/80">{error}</p>}
              <button type="button" disabled={refreshing} onClick={() => void retrySharedStock()} className="mt-3 min-h-11 rounded-full border border-amber-100/25 px-4 text-xs font-medium text-amber-50 hover:bg-amber-100/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 disabled:opacity-50">{refreshing ? "Checking stock…" : "Check again"}</button>
            </>}
          </div>
        ) : error ? (
          <div className="rounded-xl border border-amber-200/20 bg-amber-200/[.05] p-3">
            <p role="alert" className="text-xs text-amber-100/80">{error}</p>
            <button type="button" onClick={() => setRetry((value) => value + 1)} className="mt-3 min-h-11 rounded-full border border-amber-100/25 px-4 text-xs font-medium text-amber-50 hover:bg-amber-100/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">Retry check</button>
          </div>
        ) : displayResult?.status === "ready" ? (
          <div aria-live="polite" className="space-y-3">
            {options.length ? options.map((option, index) => {
              const reason = blockReason(option.items);
              const previousTotal = canReplace && matchingSources.every(item => Number.isFinite(item.total)) ? matchingSources.reduce((sum, item) => sum + item.total, 0) : null;
              const difference = previousTotal === null ? null : Math.round((option.total - previousTotal) * 100) / 100;
              return (
                <article key={option.id} data-testid="alternative-option" className="rounded-xl border border-white/10 bg-gradient-to-br from-white/[.065] to-white/[.02] p-3 shadow-inner shadow-white/[.015]">
                  <div className="flex items-start justify-between gap-3">
                    <div><p className="text-[10px] uppercase tracking-[.12em] text-accent-200/75">{index ? "Available match" : "Closest available match"}</p><p className="mt-1 text-sm font-semibold text-white">{option.items.length === 1 ? option.items[0].title : `${option.items.length} items · complete alternative set`}</p></div>
                    <div className="shrink-0 text-right"><p className="text-sm font-semibold text-white">{formatGbp(option.total)}</p><p className="text-[10px] text-white/45">{option.items[0]?.days} days</p></div>
                  </div>
                  {difference !== null && <p className="mt-2 text-[11px] text-white/55">Estimated item change: {difference > 0 ? "+" : difference < 0 ? "−" : ""}{formatGbp(Math.abs(difference))} before checkout savings.</p>}
                  <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                    {option.items.map((item, itemIndex) => <div key={`${item.listingId}-${itemIndex}`} className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-white/[.07] bg-black/20 p-2">
                      <SmartImage fit="contain" src={item.heroImage} fallbackSources={item.imageSources} alt={item.title} className="h-14 w-16 shrink-0 rounded-md bg-black/30" />
                      <div className="min-w-0"><p className="line-clamp-2 text-[11px] leading-4 text-white/85">{item.title}</p><p className="mt-1 text-[10px] text-white/45">{formatGbp(item.total)} · {item.days} days</p></div>
                    </div>)}
                  </div>
                  <button type="button" data-testid="add-available-alternative" disabled={loading || !!reason} onClick={() => void addFreshOption(option.id)} className="mt-3 min-h-11 w-full rounded-xl bg-gradient-to-r from-accent-400 to-accent-300 px-4 text-xs font-semibold text-charcoal-950 shadow-[0_6px_22px_rgba(225,165,100,.18)] transition hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-200 disabled:cursor-not-allowed disabled:opacity-45">{loading ? "Refreshing quote…" : reason || (canReplace ? "Replace item in kit" : option.items.length > 1 ? "Add this available set" : "Add alternative to kit")}</button>
                </article>
              );
            }) : singles.length ? (
              <div className="space-y-2">
                <div data-testid="kit-coverage" className="rounded-xl border border-accent-200/20 bg-accent-200/[.05] p-3">
                  <p className="text-xs font-semibold text-accent-100">Available separately</p>
                  <p className="mt-1 text-[11px] leading-4 text-white/65">{displayResult.coverage === "partial" ? "A complete replacement kit still needs a check." : "These items can be booked individually."}</p>
                </div>
                {singles.map((item) => {
                  const reason = blockReason([item]);
                  return <article key={item.listingId} className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[.035] p-3">
                    <SmartImage fit="contain" src={item.heroImage} fallbackSources={item.imageSources} alt={item.title} className="h-16 w-20 shrink-0 rounded-lg bg-black/30" />
                    <div className="min-w-0 flex-1"><p className="line-clamp-2 text-xs font-medium text-white/90">{item.title}</p><p className="mt-1 text-[10px] text-emerald-200">Available · {formatGbp(item.total)} for {item.days} days</p></div>
                    {displayResult.coverage === "partial"
                      ? <a href={datedListingHref(item.slug, start, end)} aria-label={`Check dates for ${item.title}`} className="inline-flex min-h-11 shrink-0 items-center rounded-lg border border-accent-200/30 px-3 text-xs font-semibold text-accent-100 hover:bg-accent-200/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-200">Check dates</a>
                      : <button type="button" disabled={loading || !!reason} onClick={() => void addFreshOption(item.listingId, true)} className="min-h-11 shrink-0 rounded-lg border border-white/15 px-3 text-[10px] font-semibold text-white hover:border-accent-200/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-200 disabled:opacity-40">{loading ? "Checking…" : reason || "Add one"}</button>}
                  </article>;
                })}
              </div>
            ) : <div className="rounded-xl border border-white/[.07] bg-white/[.025] p-3"><p className="text-xs text-white/65">{displayResult.coverage ? "A complete replacement kit needs a team check. Ask Gaffer or try other dates." : displayResult.searchLimited ? "No complete match found. Try another date range or ask Gaffer." : "No compatible alternatives are available for these dates. Try another date range."}</p></div>}
            {added && <p data-testid="alternative-added" role="status" className="rounded-xl border border-emerald-200/20 bg-emerald-200/[.06] p-3 text-xs text-emerald-100">{added} <a href="/cart" className="ml-1 underline underline-offset-2">Review kit</a></p>}
            {error && <p role="alert" className="rounded-lg bg-amber-200/[.06] p-3 text-xs text-amber-100/80">{error}</p>}
            <button type="button" onClick={() => setRetry((value) => value + 1)} className="min-h-11 w-full rounded-lg border border-white/[.09] text-[11px] text-white/55 hover:border-white/20 hover:text-white/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-200">Refresh availability</button>
          </div>
        ) : error ? (
          <div className="rounded-xl border border-amber-200/20 bg-amber-200/[.05] p-3"><p role="alert" className="text-xs text-amber-100/80">{error}</p><button type="button" onClick={() => setRetry((value) => value + 1)} className="mt-3 min-h-10 rounded-full border border-amber-100/25 px-4 text-xs text-amber-50">Retry check</button></div>
        ) : null}
      </div>
    </section>
  );
}
