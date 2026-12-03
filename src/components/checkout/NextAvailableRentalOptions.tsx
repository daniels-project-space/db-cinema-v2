"use client";

import { useState } from "react";
import { useAction, useConvex, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { rentalDayMs as dayMs } from "@/lib/dates";
import { useCart, type CartItem } from "@/components/cart/CartProvider";
import { SmartImage } from "@/components/SmartImage";
import { cartReplacementSnapshot } from "../../../shared/cartReplacementSet";
import { checkoutPaymentFingerprint } from "@/lib/checkoutResume";
import { useAccount } from "@/components/account/AccountProvider";
import { useCheckoutStatus } from "@/components/cart/CheckoutStatus";
import { quoteWhileRentalCheckoutEnabled } from "../../../shared/checkoutQuoteGate";

type Suggestion = { start: number; end: number; pickupTime: string; returnTime: string };
type Result = { lineIndex: number; currentlyAvailable: boolean; suggestion: Suggestion | null; searchedDays: number; stockStatus?: "refresh_required" | "listing_unconfirmed" };
type RentalGroup = { key: string; lineIndices: number[]; item: CartItem };

function dateLabel(day: number) {
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Europe/London",
  }).format(new Date(day));
}

function sameSuggestion(a: Suggestion | null | undefined, b: Suggestion | null | undefined) {
  if (!a || !b) return !a && !b;
  return a.start === b.start && a.end === b.end && a.pickupTime === b.pickupTime && a.returnTime === b.returnTime;
}

function rentalGroupKey(item: CartItem) {
  return JSON.stringify([
    item.listingId,
    item.start,
    item.end,
    item.pickupTime || "",
    item.returnTime || "",
    item.offerType ?? "",
  ]);
}

export function NextAvailableRentalOptions({ lineIndices }: {
  lineIndices: number[];
}) {
  const cart = useCart();
  const account = useAccount();
  const checkout = useCheckoutStatus();
  const convex = useConvex();
  const priceQuote = useAction(api.checkout.priceQuote);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const groupsByKey = new Map<string, RentalGroup>();
  for (const lineIndex of lineIndices) {
    const item = cart.items[lineIndex];
    if (!item) continue;
    const key = rentalGroupKey(item);
    const group = groupsByKey.get(key);
    if (group) group.lineIndices.push(lineIndex);
    else groupsByKey.set(key, { key, lineIndices: [lineIndex], item });
  }
  const groups = [...groupsByKey.values()];
  const stockItems = cart.items.map((item) => ({
    listingId: item.listingId as any,
    start: dayMs(item.start),
    end: dayMs(item.end),
    pickupTime: item.pickupTime || undefined,
    returnTime: item.returnTime || undefined,
  }));
  const args = lineIndices.length ? { items: stockItems, lineIndices } : "skip";
  const results = useQuery(api.availability.nextAvailableForCart, args) as Result[] | undefined;
  const byIndex = new Map((results ?? []).map((result) => [result.lineIndex, result]));

  async function shift(group: RentalGroup, expected: Suggestion) {
    if (busyKey || !checkout.enabled) return;
    setBusyKey(group.key);
    setErrors((current) => ({ ...current, [group.key]: "" }));
    const expectedBasket = cartReplacementSnapshot(cart.items);
    const expectedPricing = cart.checkoutScope && checkoutPaymentFingerprint(cart.items, cart.membership, cart.promo, cart.checkoutScope);
    const targetIndex = group.lineIndices[0];
    try {
      if (!expectedPricing || account.loading || (account.token && !account.me)) throw Error("Your account is still loading. Please try again.");
      const currentItems = cart.items.map((entry) => ({
        listingId: entry.listingId as any,
        start: dayMs(entry.start),
        end: dayMs(entry.end),
        pickupTime: entry.pickupTime || undefined,
        returnTime: entry.returnTime || undefined,
      }));
      const fresh = await convex.query(api.availability.nextAvailableForCart, { items: currentItems, lineIndices: [targetIndex] }) as Result[];
      const freshByIndex = new Map(fresh.map((result) => [result.lineIndex, result]));
      const currentSuggestion = freshByIndex.get(targetIndex);
      if (!currentSuggestion || currentSuggestion.currentlyAvailable || !sameSuggestion(currentSuggestion.suggestion, expected))
        throw Error("Availability changed while you were reviewing this option. Check the refreshed time and try again.");

      const item = cart.items[targetIndex];
      if (!item) throw Error("Your basket changed. Refresh checkout and try again.");
      const quote = await quoteWhileRentalCheckoutEnabled(checkout.enabled, () => priceQuote({
        items: cart.items.map((line, index) => ({
          listingId: line.listingId as any,
          title: line.title,
          start: index === targetIndex ? expected.start : dayMs(line.start),
          end: index === targetIndex ? expected.end : dayMs(line.end),
          pickupTime: index === targetIndex ? expected.pickupTime : line.pickupTime,
          returnTime: index === targetIndex ? expected.returnTime : line.returnTime,
          qty: 1,
          total: line.total,
          deposit: line.deposit,
          offerType: line.offerType,
        })),
        customerEmail: account.me?.email ?? "",
        token: account.token && account.me ? account.token : undefined,
        selectedMembership: cart.membership ? { tier: cart.membership.tier, intro: cart.membership.intro } : undefined,
        promoCode: cart.promo ?? undefined,
        fulfilment: "pickup",
        protection: "verify",
      }));
      if (quote.items?.length !== cart.items.length) throw Error("The updated price does not match your basket. Please try again.");
      const total = quote.items[targetIndex]?.total;
      if (!Number.isFinite(total) || (total as number) < 0) throw Error("Could not update this rental’s price. Please try again.");
      await cart.updateDatesAsync(
        item.key,
        new Date(expected.start).toISOString().slice(0, 10),
        new Date(expected.end).toISOString().slice(0, 10),
        total as number,
        expected.pickupTime,
        expected.returnTime,
        `Moved one ${group.item.title} rental to ${dateLabel(expected.start)} at ${expected.pickupTime}. The full basket will be checked again.`,
        { preserveMembership: true, expectedBasket, expectedPricing },
      );
    } catch (error) {
      setErrors((current) => ({ ...current, [group.key]: error instanceof Error ? error.message : "Could not move this rental. Please try again." }));
    } finally {
      setBusyKey(null);
    }
  }

  if (!lineIndices.length) return null;
  return <ul aria-label="Next available rental times" className="mt-3 space-y-3">
    {groups.map((group) => {
      const groupResults = group.lineIndices.map((lineIndex) => byIndex.get(lineIndex));
      const result = groupResults[0];
      const allLoaded = groupResults.every((entry) => !!entry);
      const sameOutcome = allLoaded && groupResults.every((entry) => entry!.currentlyAvailable === result!.currentlyAvailable && entry!.stockStatus === result!.stockStatus && sameSuggestion(entry!.suggestion, result!.suggestion));
      const error = errors[group.key];
      return <li key={group.key} className="rounded-lg border border-white/10 bg-black/15 p-3" data-testid="next-availability-group">
        <div className="flex items-start gap-3">
          <div data-testid="next-availability-thumbnail" className="h-14 w-14 shrink-0">
            <SmartImage
              fit="contain"
              src={group.item.heroImage}
              fallbackSources={group.item.imageSources}
              alt={group.item.title}
              className="h-full w-full rounded-lg"
            />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-white/85">{group.item.title}</p>
            {group.lineIndices.length > 1 && <p className="mt-0.5 text-[11px] text-white/50">{group.lineIndices.length} identical rentals in your basket; this time applies to one copy</p>}
            {!allLoaded ? <p className="mt-1 text-xs text-white/55" role="status">Checking the next available pickup and return times…</p> : !sameOutcome ?
              <p className="mt-1 text-xs text-white/55" role="status">The copies now have different availability. Review the updated basket before moving them.</p> : result!.stockStatus === "refresh_required" ?
                <p className="mt-1 text-xs leading-5 text-white/65" role="status">Availability is updating. Please try again shortly.</p> : result!.stockStatus === "listing_unconfirmed" ?
                <p className="mt-1 text-xs leading-5 text-white/65" role="status">Online availability cannot be confirmed for this item. Please choose an alternative.</p> : result!.currentlyAvailable ?
                <p className="mt-1 text-xs text-white/55">This rental fits its selected time; another item in the basket is causing the stock warning.</p> : result!.suggestion ? <>
                  <p className="mt-1 text-xs leading-5 text-white/65">
                    Next available pickup: <span className="font-medium text-white/85">{dateLabel(result!.suggestion!.start)} at {result!.suggestion!.pickupTime}</span>
                    <br />Return: {dateLabel(result!.suggestion!.end)} at {result!.suggestion!.returnTime}
                  </p>
                  <button
                    type="button"
                    onClick={() => void shift(group, result!.suggestion!)}
                    disabled={!!busyKey || !checkout.enabled}
                    title={!checkout.enabled ? "Checkout is temporarily paused" : undefined}
                    aria-label={`Shift one ${group.item.title} rental${group.lineIndices.length > 1 ? ` of ${group.lineIndices.length}` : ""} to ${dateLabel(result!.suggestion!.start)} at ${result!.suggestion!.pickupTime}`}
                    className="btn-ghost mt-2 min-h-9 w-full !px-3 !py-2 text-xs disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {busyKey === group.key ? "Updating rental…" : group.lineIndices.length > 1 ? `Shift one of ${group.lineIndices.length} rentals to this time` : "Shift this rental to this time"}
                  </button>
                </> : <p className="mt-1 text-xs leading-5 text-white/55" role="status">No matching pickup time was found in the next {result!.searchedDays} days. Your basket has not changed.</p>}
          </div>
        </div>
        {error && <p role="alert" className="mt-2 text-xs text-red-300">{error}</p>}
      </li>;
    })}
  </ul>;
}
