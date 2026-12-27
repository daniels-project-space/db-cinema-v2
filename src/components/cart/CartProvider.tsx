"use client";

import { withActionDeadline } from "@/lib/withActionDeadline";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useRef,
  useCallback,
  ReactNode, SetStateAction,
} from "react";
import { useAction, useConvex, useMutation, useQueries, type RequestForQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@cvx/_generated/api";
import { useAccount } from "@/components/account/AccountProvider";
import { useCheckoutStatus } from "./CheckoutStatus";
import { quoteWhileRentalCheckoutEnabled } from "../../../shared/checkoutQuoteGate";
import { checkoutQuoteError } from "../../../shared/checkoutQuoteError";
import { refreshMissingCartValue } from "@/lib/cartListingRefresh";
import { rentalDayMs as dayMs, daysInclusive } from "@/lib/dates";
import { rentalTitle } from "@/lib/rentalPresentation";
import { rentalPricingDays } from "../../../shared/rentalDuration";
import {
  restoreMembershipSelection,
  type MembershipSelection,
} from "../../../shared/membershipSelection";
import { trackFirstPartyEvent } from "@/lib/firstPartyAnalytics";
import { trackAddToCart } from "@/lib/analytics";
import { switchCartSet, addCartReplacement, cartReplacementSnapshot, assertReplacementSnapshot } from "../../../shared/cartReplacementSet";
import { planCartAdditions } from "../../../shared/cartAdditions";
import { CHECKOUT_ACCESSORY_OFFER } from "../../../shared/checkoutAccessoryOffer";
import { applySharedTimePair, repairDuplicateCartKeys, uniqueCheckoutTimeKey } from "../../../shared/checkoutTimeSelection";
import { recoveryConsentVersion } from "../../../shared/recoveryConsentVersion";
import { recoveryBasketSnapshot, recoveryBasketVersion } from "../../../shared/recoveryBasketVersion";
import { assertCheckoutPricingSnapshot, checkoutBasketFingerprint, checkoutPaymentFingerprint } from "@/lib/checkoutResume";
import { createCartMutationQueue } from "@/lib/cartMutationQueue";
import { assertCartMutationCurrent, createAuthoritativeCartMutations } from "@/lib/authoritativeCartMutations";
import { hydrateVersionedBasket } from "@/lib/hydrateVersionedBasket";
import { CART_LISTING_CHECK_TIMEOUT_MS, cartRemovalMessage } from "@/lib/cartListingRepair";
import { ensureVersionedBasketSession, existingVersionedBasketCapability } from "@/lib/versionedBasketSession";
import { readLegacyBasketState, runLegacyFencedBasketOperation } from "@/lib/guestBasketLegacyFence";
import { BasketOperationUncertain } from "@/lib/guestBasketLegacyFence";

type VersionedLine = { key: string; listingId: string; start: string; end: string; pickupTime?: string; returnTime?: string; offerType?: string };
type VersionedBasket = { revision: number; fingerprint: string; snapshot: { items: VersionedLine[]; promo: string | null; membership: { tier: string; intro: string } | null }; checkoutResolution?: { sessionId: string; outcome: "paid" | "expired"; resolvedRevision: number } };
const AUTHORITATIVE_CART_MUTATION_CUTOVER: boolean = false;
type VersionedCommand = { type: "add"; line: VersionedLine } | { type: "remove"; key: string } | { type: "replace"; items: VersionedLine[] } | { type: "promo"; promo: string | null } | { type: "membership"; membership: VersionedBasket["snapshot"]["membership"] } | { type: "clear" } | { type: "commit"; snapshot: VersionedBasket["snapshot"] } | { type: "recover"; source: "legacy" | "server"; fingerprint: string; snapshot: VersionedBasket["snapshot"] };

export type CartItem = {
  key: string;
  listingId: string;
  slug: string;
  title: string;
  heroImage: string | null;
  imageSources?: string[];
  marketingOnly?: boolean;
  minimumRentalDays?: number;
  start: string;
  end: string;
  pickupTime?: string;
  returnTime?: string;
  days: number;
  perDay: number;
  total: number;
  deposit: number;
  offerType?: string; // legacy saved-basket marker; no pricing or promo effect
};

type DateUpdateOptions = { preserveMembership?: boolean; expectedBasket?: string; expectedPricing?: string; isCurrent?: () => boolean };
type ScopedCartSnapshot = { basket: string; scope: string };

type CartCtx = {
  guestTransferRequired: boolean;
  previewGuestTransfer: () => Promise<{guest: CartItem[]; account: CartItem[]; guestPromo:string|null; accountPromo:string|null}>;
  confirmGuestTransfer: () => Promise<void>;
  keepAccountBasketFromTransfer: () => Promise<void>;
  basketRecoveryEnabled: boolean;
  previewBasketRecovery: () => Promise<{ legacy: CartItem[]; server: CartItem[]; legacyPromo: string | null; serverPromo: string | null }>;
  chooseBasketRecovery: (source: "legacy" | "server") => Promise<void>;
  hydrated: boolean;
  storageRecoveryWarning: boolean;
  acknowledgeStorageRecovery: () => void;
  checkoutBasketIsCurrent: (items: CartItem[]) => boolean;
  checkoutScope: string | null;
  membership: MembershipSelection | null;
  setMembership: (selection: MembershipSelection | null) => void;
  items: CartItem[];
  add: (item: Omit<CartItem, "key">) => boolean;
  addAsync: (item: Omit<CartItem, "key">, isCurrent?: () => boolean) => Promise<boolean>;
  addMany: (items: Omit<CartItem, "key">[]) => boolean;
  addManyAsync: (items: Omit<CartItem, "key">[], isCurrent?: () => boolean) => Promise<boolean>;
  replace: (items: CartItem[]) => void;
  replaceAsync: (items: CartItem[], options?: { clearMembership?: boolean; expectedBasket?: string; isCurrent?: () => boolean }) => Promise<void>;
  switchItem: (key: string, item: Omit<CartItem, "key">, expected?: string) => void;
  switchItemAsync: (key: string, item: Omit<CartItem, "key">, expected?: string, isCurrent?: () => boolean) => Promise<void>;
  switchSet: (expected: string, keys: string[], replacements: Omit<CartItem, "key">[]) => void;
  switchSetAsync: (expected: string, keys: string[], replacements: Omit<CartItem, "key">[], isCurrent?: () => boolean) => Promise<void>;
  addReplacement: (expected: string, sourceKey: string, replacement: Omit<CartItem, "key">) => void;
  addReplacementAsync: (expected: string, sourceKey: string, replacement: Omit<CartItem, "key">, isCurrent?: () => boolean) => Promise<void>;
  duplicateItem: (key: string) => void;
  duplicateItemAsync: (key: string, expectedBasket?: string, isCurrent?: () => boolean) => Promise<void>;
  updateDates: (key: string, start: string, end: string, total: number, pickupTime?: string, returnTime?: string, notice?: string, options?: DateUpdateOptions) => void;
  updateDatesAsync: (key: string, start: string, end: string, total: number, pickupTime?: string, returnTime?: string, notice?: string, options?: DateUpdateOptions) => Promise<void>;
  updateAllTimes: (pickupTime: string, returnTime: string, totals: number[], notice: string | undefined, expectedBasket: string) => void;
  updateAllTimesAsync: (pickupTime: string, returnTime: string, totals: number[], notice: string | undefined, expectedBasket: string) => Promise<void>;
  shiftItemDates: (key: string, expectedBasket: string, expected: { start: string; end: string; pickupTime?: string; returnTime?: string }, start: string, end: string, total: number, pickupTime: string, returnTime: string, notice: string) => void;
  shiftItemDatesAsync: (key: string, expectedBasket: string, expected: { start: string; end: string; pickupTime?: string; returnTime?: string }, start: string, end: string, total: number, pickupTime: string, returnTime: string, notice: string) => Promise<void>;
  recoveryError: string | null;
  recoveryConflict: boolean;
  recoveryNeedsConsent: boolean;
  recoveryStopPending: boolean;
  recoveryStopFailed: boolean;
  retryRecoveryStop: () => void;
  recoveryFollowupConsent: boolean;
  recoveryFollowupConsentReady: boolean;
  setRecoveryFollowupConsent: (enabled: boolean) => void;
  resolveRecoveryConflict: () => void;
  remove: (key: string) => void;
  removeAsync: (key: string, isCurrent?: () => boolean) => Promise<void>;
  removeManyAsync: (keys: string[], expected?: ScopedCartSnapshot, isCurrent?: () => boolean) => Promise<void>;
  clear: () => void;
  clearAsync: () => Promise<void>;
  loadVersionedBasket: (capability: string, options?: { restoreMembership?: boolean }) => Promise<{ basket: VersionedBasket; items: CartItem[] }>;
  prepareVersionedBasket: (options?: { restoreMembership?: boolean }) => Promise<{ capability: string; basket: VersionedBasket; items: CartItem[] }>;
  executeVersionedBasket: (capability: string, revision: number, requestId: string, command: VersionedCommand, isCurrent?: () => boolean) => Promise<{ basket: VersionedBasket; items: CartItem[] }>;
  clearIfCheckoutFingerprint: (expectedBasket: string) => boolean;
  clearIfCheckoutFingerprintAsync: (expectedBasket: string, isCurrent: () => boolean, sessionId: string) => Promise<boolean>;
  has: (listingId: string) => boolean;
  count: number;
  subtotal: number; // all rental lines
  eligibleSubtotal: number; // ordinary rental lines eligible for promos
  depositTotal: number | null;
  promo: string | null;
  setPromo: (code: string | null) => void;
  setPromoAsync: (code: string | null, isCurrent?: () => boolean) => Promise<void>;
  isOpen: boolean;
  open: () => void;
  close: () => void;
  toast: string | null;
  clearToast: () => void;
};

const Ctx = createContext<CartCtx | null>(null);
const KEY = "dbc_cart_v1";
const RECOVERY_KEY = "dbc_cart_recovery_v1";
const PKEY = "dbc_promo_v1";
const MKEY = "dbc_membership_selection_v1";

function recoveryBasketKey(lines: Array<{ listingId: string; start: number; end: number; qty: number }>) {
  const counts = new Map<string, number>();
  for (const line of lines) {
    const key = `${line.listingId}|${line.start}|${line.end}`;
    counts.set(key, (counts.get(key) ?? 0) + line.qty);
  }
  return JSON.stringify([...counts].sort(([left], [right]) => left.localeCompare(right)));
}

function daysForCartSelection(start: string, end: string, pickupTime?: string, returnTime?: string) {
  // Keep invalid same-day choices editable and reload-safe; checkout still
  // blocks payment until the customer chooses a later return time.
  if (start === end && pickupTime && returnTime && returnTime <= pickupTime) return daysInclusive(start, end);
  return rentalPricingDays(dayMs(start), dayMs(end), pickupTime, returnTime);
}

function restoreStoredBasket(raw: string | null) {
  const saved: unknown = raw === null ? [] : JSON.parse(raw);
  if (!Array.isArray(saved)) throw Error("Invalid saved basket.");
  const valid = saved.filter((item: unknown): item is CartItem => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return false;
    const row = item as Record<string, unknown>;
    return [row.listingId, row.slug, row.title, row.start, row.end].every(value => typeof value === "string" && value.trim().length > 0) &&
      typeof row.start === "string" && typeof row.end === "string" && dayMs(row.start) > 0 && dayMs(row.end) >= dayMs(row.start) && dayMs(row.end) - dayMs(row.start) <= 365 * 86400000 &&
      typeof row.days === "number" && Number.isSafeInteger(row.days) && row.days > 0 && row.days <= 366 &&
      [row.perDay, row.total].every(value => typeof value === "number" && Number.isFinite(value) && value >= 0 && Number.isSafeInteger(Math.round(value * 100))) &&
      (row.deposit === undefined || typeof row.deposit === "number" && Number.isFinite(row.deposit) && row.deposit >= 0 && Number.isSafeInteger(Math.round(row.deposit * 100))) &&
      (row.qty === undefined || typeof row.qty === "number" && Number.isSafeInteger(row.qty) && row.qty > 0 && row.qty <= 100);
  });
  const reservedKeys = new Set(valid.flatMap(item => typeof item.key === "string" && item.key.trim() ? [item.key] : []));
  const items = repairDuplicateCartKeys(valid.map((storedItem: CartItem, index: number) => {
    const key = typeof storedItem.key === "string" && storedItem.key.trim() ? storedItem.key : uniqueCheckoutTimeKey(`restored|${storedItem.listingId}|${storedItem.start}|${index}`, reservedKeys);
    reservedKeys.add(key);
    const item = { ...storedItem, key, start: new Date(dayMs(storedItem.start)).toISOString().slice(0, 10), end: new Date(dayMs(storedItem.end)).toISOString().slice(0, 10) };
    const start = dayMs(item.start), end = dayMs(item.end);
    if (!start || !end || end < start) return item;
    try {
      const days = daysForCartSelection(item.start, item.end, item.pickupTime, item.returnTime);
      return { ...item, days, perDay: Math.round(item.total / days * 100) / 100 };
    } catch { return item; }
  }));
  return { items, incomplete: valid.length !== saved.length };
}

function switchCartItem(items: CartItem[], key: string, replacement: Omit<CartItem, "key">, expected?: string) {
  if (expected !== undefined) assertReplacementSnapshot(items, expected);
  const original = items.find(item => item.key === key);
  if (!original || original.start !== replacement.start || original.end !== replacement.end ||
      original.pickupTime !== replacement.pickupTime || original.returnTime !== replacement.returnTime)
    throw Error("Your basket changed. Choose an alternative for the current dates.");
  const sameRental = items.some(item => item.key !== key && item.listingId === replacement.listingId &&
    item.start === replacement.start && item.end === replacement.end &&
    item.pickupTime === replacement.pickupTime && item.returnTime === replacement.returnTime);
  // Only callers that rechecked stock for the whole basket supply this snapshot.
  if (sameRental && expected === undefined) throw Error("That alternative is already in your basket for these dates.");
  const nextKey = `${replacement.listingId}|${replacement.start}|${replacement.days}||${replacement.pickupTime ?? ""}|${replacement.returnTime ?? ""}`;
  const uniqueKey = sameRental || items.some(item => item.key !== key && item.key === nextKey)
    ? `${nextKey}|${crypto.randomUUID()}`
    : nextKey;
  return items.map(item => item.key === key ? { ...replacement, key: uniqueKey } : item);
}

export function CartProvider({ children }: { children: ReactNode }) {
  const mutationQueue = useRef<ReturnType<typeof createCartMutationQueue> | null>(null);
  if (!mutationQueue.current) mutationQueue.current = createCartMutationQueue();
  const authoritativeQueue = useRef<ReturnType<typeof createCartMutationQueue> | null>(null);
  if (!authoritativeQueue.current) authoritativeQueue.current = createCartMutationQueue();
  const [membership, setMembershipState] = useState<MembershipSelection | null>(
    null,
  );
  const latestMembership = useRef<MembershipSelection | null>(membership);
  latestMembership.current = membership;
  const setMembership = useCallback((value: SetStateAction<MembershipSelection | null>) => {
    const next = typeof value === "function" ? value(latestMembership.current) : value;
    latestMembership.current = next;
    setMembershipState(next);
  }, []);
  const [items, setItemsState] = useState<CartItem[]>([]);
  const storageRestoreFailed = useRef(false);
  const storedBasketRaw = useRef<string | null>(null);
  const unsavedBasket = useRef(false);
  const listingIdsKey = [...new Set(items.map(item => item.listingId))].filter(id => typeof id === "string" && /^[a-z0-9]{32}$/.test(id)).sort().slice(0, 100).join(",");
  const listingQueries = useMemo((): RequestForQueries => listingIdsKey
    ? { listings: { query: api.catalog.listingsByIds, args: { ids: listingIdsKey.split(",") } } }
    : {}, [listingIdsKey]);
  // Catalogue enrichment is optional. Checkout still runs its own price and stock checks.
  const { listings: listingResult } = useQueries(listingQueries);
  const listings = Array.isArray(listingResult) ? listingResult as FunctionReturnType<typeof api.catalog.listingsByIds> : [];
  const media = new Map(listings.map(listing => [listing._id, listing]));
  const displayedItems = items.map(item => {
    const listing = media.get(item.listingId);
    const sources = listing?.imageSources ?? [];
    const refreshed = refreshMissingCartValue(item, listing);
    return listing ? { ...refreshed, ...(sources.length ? { heroImage: sources[0], imageSources: sources } : {}), marketingOnly: listing.marketingOnly, minimumRentalDays: listing.minimumRentalDays } : refreshed;
  });
  const latestItems = useRef(items);
  const [promo, setPromoState] = useState<string | null>(null);
  const latestPromo = useRef<string | null>(promo);
  latestPromo.current = promo;
  const [isOpen, setOpen] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [storageRecoveryWarning, setStorageRecoveryWarning] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const track = useMutation(api.analytics.track);
  const account = useAccount();
  const accountGeneration = useRef(0);
  const previousAccountToken = useRef(account.token);
  const guestTransferPending = useRef(false);
  const [guestTransferRequired, setGuestTransferRequired] = useState(false);
  const guestTransferReview = useRef<{generation:number; token:string; capability:string; source:VersionedBasket; target:VersionedBasket; baseline:ReturnType<typeof readLegacyBasketState>; requestId:string; keepRequestId:string} | null>(null);
  const basketRecovery = useRef<{ capability: string; generation: number; baseline: ReturnType<typeof readLegacyBasketState>; basket: VersionedBasket; legacy: CartItem[]; server: CartItem[]; requestIds: Record<"legacy" | "server", string> } | null>(null);
  const acceptedLegacyBaseline = useRef<{ generation: number; baseline: ReturnType<typeof readLegacyBasketState> } | null>(null);
  useEffect(() => {
    if (!previousAccountToken.current && account.token && latestItems.current.length) { guestTransferPending.current = true; setGuestTransferRequired(true); }
    if (AUTHORITATIVE_CART_MUTATION_CUTOVER && previousAccountToken.current && previousAccountToken.current !== account.token && !guestTransferPending.current) {
      latestItems.current = []; setItemsState([]); latestPromo.current = null; setPromoState(null); setMembership(null);
    }
    if (!account.token) { guestTransferPending.current = false; setGuestTransferRequired(false); }
    previousAccountToken.current = account.token; accountGeneration.current += 1; acceptedLegacyBaseline.current = null; basketRecovery.current = null; guestTransferReview.current = null;
  }, [account.token, account.me?._id, account.loading, setMembership]);
  const convex = useConvex();
  const checkout = useCheckoutStatus();
  const quoteVersionedBasket = useAction(api.checkout.priceQuote);
  const quoteVersionedBasketWhenEnabled = useCallback((args: Parameters<typeof quoteVersionedBasket>[0]) =>
    quoteWhileRentalCheckoutEnabled(checkout.enabled, async () => {
      try {
        return await quoteVersionedBasket(args);
      } catch (error) {
        const fallback = "Could not refresh this basket price. Please try again.";
        if (checkoutQuoteError(error, fallback) === fallback) throw new Error(fallback);
        throw error;
      }
    }),
  [checkout.enabled, quoteVersionedBasket]);
  const readAccountBasket = useMutation((api as any).accountBasketSnapshot.read);
  const executeAccountBasket = useMutation((api as any).accountBasketSnapshot.execute);
  const copyGuestBasket = useMutation((api as any).accountBasketSnapshot.copyGuestBasket);
  const loadVersionedBasket = useCallback(async (capability: string, options?: { restoreMembership?: boolean }) => {
    if (account.loading || (account.token && !account.me)) throw Error("Your basket account is not ready.");
    if (account.token && capability !== "") throw Error("An account cannot open a guest basket.");
    if (!account.token && !capability) throw Error("Your guest basket session is unavailable.");
    const generation = accountGeneration.current;
    async function request(body: Record<string, unknown>): Promise<VersionedBasket> {
      let value: any;
      if (account.token) {
        if (body.type === "read") value = await readAccountBasket({ token: account.token });
        else if (body.type === "execute") value = await executeAccountBasket({ token: account.token, expectedRevision: body.expectedRevision, requestId: body.requestId, command: body.command });
        else throw Error("Your basket could not be safely refreshed.");
      } else {
        const response = await fetch("/api/basket-v2", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
        if (!response.ok) throw Error("Your basket could not be safely refreshed. Try again.");
        value = await response.json();
      }
      if (!value || !Number.isSafeInteger(value.revision) || value.revision < 0 || typeof value.fingerprint !== "string" || !value.snapshot || !Array.isArray(value.snapshot.items)) throw Error("Your basket could not be safely refreshed. Try again.");
      return value as VersionedBasket;
    }
    let basket = await request({ type: "read", capability });
    if (basket.snapshot.membership && options?.restoreMembership !== false) {
      basket = await request({ type: "execute", capability, expectedRevision: basket.revision, requestId: crypto.randomUUID(), command: { type: "restore" } });
    }
    const lines = basket.snapshot.items;
    if (!lines.length) {
      const latest = await request({ type: "read", capability });
      if (latest.revision !== basket.revision || latest.fingerprint !== basket.fingerprint || generation !== accountGeneration.current) throw Error("Your basket changed while refreshing. Review it and try again.");
      return { basket, items: [] };
    }
    const listings = await convex.query(api.catalog.listingsByIds, { ids: [...new Set(lines.map(line => line.listingId))] });
    const byId = new Map(listings.map(listing => [String(listing._id), listing]));
    const quote = await quoteVersionedBasketWhenEnabled({
      items: lines.map(line => {
        const listing = byId.get(line.listingId);
        if (!listing || typeof listing.depositAmount !== "number") throw Error("An item needs a fresh listing check. Your basket is unchanged.");
        return { listingId: line.listingId as any, title: listing.title, start: dayMs(line.start), end: dayMs(line.end), qty: 1, total: 0, deposit: listing.depositAmount, ...(line.pickupTime ? { pickupTime: line.pickupTime } : {}), ...(line.returnTime ? { returnTime: line.returnTime } : {}), ...(line.offerType ? { offerType: line.offerType } : {}) };
      }),
      token: account.token && account.me ? account.token : undefined,
      customerEmail: account.me?.email ?? "",
      fulfilment: "pickup",
      promoCode: basket.snapshot.promo ?? undefined,
      protection: "verify",
    });
    const items = hydrateVersionedBasket(lines, listings, quote.items);
    const latest = await request({ type: "read", capability });
    if (latest.revision !== basket.revision || latest.fingerprint !== basket.fingerprint || generation !== accountGeneration.current) throw Error("Your basket changed while refreshing. Review it and try again.");
    return { basket, items };
  }, [account.token, account.me, account.loading, convex, quoteVersionedBasketWhenEnabled, readAccountBasket, executeAccountBasket]);
  const prepareVersionedBasket = useCallback(async (options?: { restoreMembership?: boolean }) => {
    if (!hydrated || storageRestoreFailed.current || account.loading || (account.token && !account.me)) throw Error("Your basket is not ready to synchronize.");
    if (account.token && (guestTransferPending.current || (!previousAccountToken.current && latestItems.current.length > 0))) throw Error("Your guest basket is not transferred automatically. Sign out to review it before continuing.");
    const canonical = (rows: CartItem[]) => rows.map(item => ({ key: item.key, listingId: item.listingId, start: item.start, end: item.end, ...(item.pickupTime ? { pickupTime: item.pickupTime } : {}), ...(item.returnTime ? { returnTime: item.returnTime } : {}), ...(item.offerType ? { offerType: item.offerType } : {}) }));
    const baseline = readLegacyBasketState(localStorage);
    const generation = accountGeneration.current;
    let stored: unknown;
    try { stored = JSON.parse(baseline.basket ?? "[]"); }
    catch { throw Error("Your saved basket needs review before synchronization."); }
    const accepted = acceptedLegacyBaseline.current;
    if (accepted) {
      if (accepted.generation !== accountGeneration.current) throw Error("Your account changed. Compare the basket versions again.");
      if (JSON.stringify(accepted.baseline) !== JSON.stringify(baseline)) throw Error("Your saved basket changed. Compare the basket versions again.");
    } else if (!Array.isArray(stored) || JSON.stringify(canonical(stored as CartItem[])) !== JSON.stringify(canonical(latestItems.current)) || baseline.promo !== latestPromo.current) throw Error(account.token ? "Your guest basket is not transferred automatically. Sign out to review it before continuing." : "Your basket changed. Compare the saved versions before continuing.");
    const acceptMatchingBaseline = (result: { basket: VersionedBasket; items: CartItem[] }) => {
      if (generation !== accountGeneration.current || JSON.stringify(readLegacyBasketState(localStorage)) !== JSON.stringify(baseline)) throw Error("Your basket or account changed. Review it again.");
      if (!accepted) {
        if (JSON.stringify(result.basket.snapshot.items) !== JSON.stringify(canonical(stored as CartItem[])) || result.basket.snapshot.promo !== baseline.promo) throw Error("Your saved baskets differ. Compare them before continuing.");
        acceptedLegacyBaseline.current = { generation, baseline };
      }
      return result;
    };
    if (account.token) {
      const basket = await readAccountBasket({ token: account.token });
      if (basket.revision === 0) {
        if (latestItems.current.length || latestPromo.current) throw Error("Review your saved basket before moving it to this account.");
        if (!navigator.locks || !crypto.randomUUID) throw Error("This browser cannot safely synchronize your basket. Your saved basket is unchanged.");
        await navigator.locks.request(`dbc-account-basket-v2-${account.me!._id}`, async () => {
          const current = await readAccountBasket({ token: account.token! });
          if (current.revision === 0) {
            await runLegacyFencedBasketOperation(localStorage, baseline, () => executeAccountBasket({ token: account.token!, expectedRevision: 0, requestId: crypto.randomUUID(), command: { type: "bootstrap", snapshot: { items: canonical(latestItems.current), promo: latestPromo.current, membership: null } } }));
          }
        });
      }
      const result = acceptMatchingBaseline(await loadVersionedBasket("", options));
      return { capability: "", ...result };
    }
    const capability = await ensureVersionedBasketSession(localStorage, navigator.locks, { items: canonical(latestItems.current), promo: latestPromo.current, membership: null }, baseline);
    const result = acceptMatchingBaseline(await loadVersionedBasket(capability, options));
    return { capability, ...result };
  }, [hydrated, account.loading, account.token, account.me, loadVersionedBasket, readAccountBasket, executeAccountBasket]);
  const executeVersionedBasket = useCallback((capability: string, revision: number, requestId: string, command: VersionedCommand, isCurrent?: () => boolean) => mutationQueue.current!(async () => {
    assertCartMutationCurrent(isCurrent);
    if (account.loading || (account.token && (!account.me || capability !== "")) || (!account.token && !capability)) throw Error("Your basket account is not ready.");
    let committed: VersionedBasket;
    try {
      if (account.token) committed = await executeAccountBasket({ token: account.token, expectedRevision: revision, requestId, command });
      else {
        const response = await fetch("/api/basket-v2", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "execute", capability, expectedRevision: revision, requestId, command }), cache: "no-store" });
        if (!response.ok) throw Error("Basket update response was not successful.");
        committed = await response.json();
      }
    } catch (error) { throw new BasketOperationUncertain(error); }
    if (!committed || !Number.isSafeInteger(committed.revision) || committed.revision !== revision + 1 || typeof committed.fingerprint !== "string") throw new BasketOperationUncertain(new Error("Invalid basket response."));
    let refreshed: { basket: VersionedBasket; items: CartItem[] };
    try { refreshed = await loadVersionedBasket(capability, { restoreMembership: false }); }
    catch (error) { throw new BasketOperationUncertain(error); }
    if (refreshed.basket.revision !== committed.revision || refreshed.basket.fingerprint !== committed.fingerprint) throw Error("Your basket changed while updating. Review it before continuing.");
    return refreshed;
  }), [account.loading, account.token, account.me, executeAccountBasket, loadVersionedBasket]);
  const previewBasketRecovery = useCallback(async () => {
    if (!AUTHORITATIVE_CART_MUTATION_CUTOVER || !hydrated || storageRestoreFailed.current || account.loading || (account.token && !account.me)) throw Error("Basket recovery is not available.");
    const generation = accountGeneration.current;
    const baseline = readLegacyBasketState(localStorage);
    const rows = JSON.parse(baseline.basket ?? "[]");
    if (!Array.isArray(rows) || rows.length > 100 || rows.some(row => !row || typeof row !== "object" || [row.key,row.listingId,row.start,row.end].some(value => typeof value !== "string" || !value.trim()) || !/^\d{4}-\d{2}-\d{2}$/.test(row.start) || !/^\d{4}-\d{2}-\d{2}$/.test(row.end) || (row.pickupTime !== undefined && (typeof row.pickupTime !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(row.pickupTime))) || (row.returnTime !== undefined && (typeof row.returnTime !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(row.returnTime))) || (row.offerType !== undefined && row.offerType !== CHECKOUT_ACCESSORY_OFFER))) throw Error("Your saved basket needs review before it can be restored.");
    const lines: VersionedLine[] = rows.map(({key,listingId,start,end,pickupTime,returnTime,offerType}) => ({key,listingId,start,end,...(pickupTime?{pickupTime}:{}),...(returnTime?{returnTime}:{}),...(offerType?{offerType}:{})}));
    if (account.token && (guestTransferPending.current || (!previousAccountToken.current && latestItems.current.length > 0))) throw Error("Your guest basket is not transferred automatically. Sign out to review it before continuing.");
    let legacy: CartItem[] = [];
    if (lines.length) {
      const listings = await convex.query(api.catalog.listingsByIds, { ids: [...new Set(lines.map(line => line.listingId))] as any });
      const byId = new Map(listings.map(listing => [String(listing._id), listing]));
      const quote = await quoteVersionedBasketWhenEnabled({ items: lines.map(line => {
        const listing = byId.get(line.listingId);
        if (!listing || typeof listing.depositAmount !== "number") throw Error("An item needs a fresh listing check. Your basket is unchanged.");
        return { listingId: line.listingId as any, title: listing.title, start: dayMs(line.start), end: dayMs(line.end), qty: 1, total: 0, deposit: listing.depositAmount, ...(line.pickupTime ? { pickupTime: line.pickupTime } : {}), ...(line.returnTime ? { returnTime: line.returnTime } : {}), ...(line.offerType ? { offerType: line.offerType } : {}) };
      }), token: account.token && account.me ? account.token : undefined, customerEmail: account.me?.email ?? "", fulfilment: "pickup", promoCode: baseline.promo ?? undefined, protection: "verify" });
      legacy = hydrateVersionedBasket(lines, listings, quote.items);
    }
    const capability = account.token ? "" : await ensureVersionedBasketSession(localStorage, navigator.locks, { items: lines, promo: baseline.promo, membership: null }, baseline);
    if (account.token) await readAccountBasket({ token: account.token });
    const result = await loadVersionedBasket(capability, { restoreMembership: false });
    if (generation !== accountGeneration.current || JSON.stringify(readLegacyBasketState(localStorage)) !== JSON.stringify(baseline)) throw Error("Your basket or account changed. Review it again.");
    basketRecovery.current = { capability, generation, baseline, basket: result.basket, legacy, server: result.items, requestIds: { legacy: crypto.randomUUID(), server: crypto.randomUUID() } };
    return { legacy, server: result.items, legacyPromo: baseline.promo, serverPromo: result.basket.snapshot.promo };
  }, [hydrated, account.loading, account.token, account.me, convex, quoteVersionedBasketWhenEnabled, readAccountBasket, loadVersionedBasket]);
  const chooseBasketRecovery = useCallback(async (source: "legacy" | "server") => {
    const review = basketRecovery.current;
    if (!AUTHORITATIVE_CART_MUTATION_CUTOVER || !review || review.generation !== accountGeneration.current || JSON.stringify(readLegacyBasketState(localStorage)) !== JSON.stringify(review.baseline)) throw Error("Your basket or account changed. Review it again.");
    const items = source === "legacy" ? review.legacy.map(({key,listingId,start,end,pickupTime,returnTime,offerType}) => ({key,listingId,start,end,...(pickupTime?{pickupTime}:{}),...(returnTime?{returnTime}:{}),...(offerType?{offerType}:{})})) : review.basket.snapshot.items;
    const snapshot = { items, promo: source === "legacy" ? review.baseline.promo : review.basket.snapshot.promo, membership: null };
    const result = await executeVersionedBasket(review.capability, review.basket.revision, review.requestIds[source], { type: "recover", source, fingerprint: review.basket.fingerprint, snapshot });
    if (review.generation !== accountGeneration.current || JSON.stringify(readLegacyBasketState(localStorage)) !== JSON.stringify(review.baseline)) throw Error("Your basket changed during recovery. Refresh and review it again.");
    basketRecovery.current = null;
    acceptedLegacyBaseline.current = { generation: review.generation, baseline: review.baseline };
    setMembership(null);
    latestItems.current = result.items;
    setItems(result.items);
    latestPromo.current = result.basket.snapshot.promo;
    setPromoState(result.basket.snapshot.promo);
  }, [executeVersionedBasket, setMembership]);
  const previewGuestTransfer = useCallback(async () => {
    if (!AUTHORITATIVE_CART_MUTATION_CUTOVER || !guestTransferPending.current || !account.token || !account.me || account.loading) throw Error("Guest basket transfer is unavailable.");
    const token = account.token, generation = accountGeneration.current, capability = existingVersionedBasketCapability(localStorage), baseline = readLegacyBasketState(localStorage);
    const readGuest = async (): Promise<VersionedBasket> => {
      const response = await fetch("/api/basket-v2", { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({type:"read",capability}), cache:"no-store" });
      if (!response.ok) throw Error("Could not read your guest basket. Try again.");
      const basket = await response.json();
      if (!basket || !Number.isSafeInteger(basket.revision) || typeof basket.fingerprint !== "string" || !Array.isArray(basket.snapshot?.items)) throw Error("Could not read your guest basket. Try again.");
      return basket;
    };
    const source = await readGuest();
    const target = await loadVersionedBasket("", {restoreMembership:false});
    let guest: CartItem[] = [];
    if (source.snapshot.items.length) {
      const listings = await convex.query(api.catalog.listingsByIds, {ids:[...new Set(source.snapshot.items.map(line=>line.listingId))] as any});
      const byId = new Map(listings.map(listing=>[String(listing._id),listing]));
      const quote = await quoteVersionedBasketWhenEnabled({items:source.snapshot.items.map(line=>{const listing=byId.get(line.listingId);if(!listing || typeof listing.depositAmount!=="number")throw Error("An item needs a fresh listing check.");return {listingId:line.listingId as any,title:listing.title,start:dayMs(line.start),end:dayMs(line.end),qty:1,total:0,deposit:listing.depositAmount,...(line.pickupTime?{pickupTime:line.pickupTime}:{}),...(line.returnTime?{returnTime:line.returnTime}:{}),...(line.offerType?{offerType:line.offerType}:{})};}),token,customerEmail:account.me.email??"",fulfilment:"pickup",promoCode:source.snapshot.promo??undefined,protection:"verify"});
      guest = hydrateVersionedBasket(source.snapshot.items,listings,quote.items);
    }
    const latest = await readGuest();
    if (generation!==accountGeneration.current || latest.revision!==source.revision || latest.fingerprint!==source.fingerprint || JSON.stringify(readLegacyBasketState(localStorage))!==JSON.stringify(baseline)) throw Error("Your basket changed. Compare both versions again.");
    guestTransferReview.current={generation,token,capability,source,target:target.basket,baseline,requestId:crypto.randomUUID(),keepRequestId:crypto.randomUUID()};
    return {guest,account:target.items,guestPromo:source.snapshot.promo,accountPromo:target.basket.snapshot.promo};
  }, [account.token,account.me,account.loading,convex,quoteVersionedBasketWhenEnabled,loadVersionedBasket]);
  const confirmGuestTransfer = useCallback(async () => {
    const review=guestTransferReview.current;
    if (!AUTHORITATIVE_CART_MUTATION_CUTOVER || !review || review.generation!==accountGeneration.current || review.token!==account.token || JSON.stringify(readLegacyBasketState(localStorage))!==JSON.stringify(review.baseline)) throw Error("Your account or basket changed. Compare both versions again.");
    await copyGuestBasket({token:review.token,guestCapability:review.capability,guestRevision:review.source.revision,guestFingerprint:review.source.fingerprint,accountRevision:review.target.revision,accountFingerprint:review.target.fingerprint,requestId:review.requestId});
    const result=await loadVersionedBasket("",{restoreMembership:false});
    if (review.generation!==accountGeneration.current || review.token!==account.token || JSON.stringify(readLegacyBasketState(localStorage))!==JSON.stringify(review.baseline) || result.basket.revision!==review.target.revision+1 || JSON.stringify(result.basket.snapshot)!==JSON.stringify({...review.source.snapshot,membership:null})) throw Error("Your basket changed during transfer. Review it again.");
    guestTransferReview.current=null; guestTransferPending.current=false; setGuestTransferRequired(false); acceptedLegacyBaseline.current={generation:review.generation,baseline:review.baseline}; setMembership(null); latestItems.current=result.items; setItems(result.items); latestPromo.current=result.basket.snapshot.promo; setPromoState(result.basket.snapshot.promo);
  }, [account.token,copyGuestBasket,loadVersionedBasket,setMembership]);
  const keepAccountBasketFromTransfer = useCallback(async () => {
    const review=guestTransferReview.current;
    if (!AUTHORITATIVE_CART_MUTATION_CUTOVER || !review || review.generation!==accountGeneration.current || review.token!==account.token || JSON.stringify(readLegacyBasketState(localStorage))!==JSON.stringify(review.baseline)) throw Error("Your account or basket changed. Compare both versions again.");
    const result=await executeVersionedBasket("",review.target.revision,review.keepRequestId,{type:"recover",source:"server",fingerprint:review.target.fingerprint,snapshot:{...review.target.snapshot,membership:null}});
    if (review.generation!==accountGeneration.current || review.token!==account.token || JSON.stringify(readLegacyBasketState(localStorage))!==JSON.stringify(review.baseline)) throw Error("Your account or basket changed. Compare both versions again.");
    guestTransferReview.current=null; guestTransferPending.current=false; setGuestTransferRequired(false); acceptedLegacyBaseline.current={generation:review.generation,baseline:review.baseline}; setMembership(null); latestItems.current=result.items; setItems(result.items); latestPromo.current=result.basket.snapshot.promo; setPromoState(result.basket.snapshot.promo);
  }, [account.token,executeVersionedBasket,setMembership]);
  const recoveryAccountToken=useRef(account.token);
  recoveryAccountToken.current=account.token;
  const checkoutScope = account.loading || (account.token && !account.me) ? null : account.me ? `account:${account.me._id}` : "guest";
  const latestCheckoutScope = useRef(checkoutScope);
  latestCheckoutScope.current = checkoutScope;
  const recoveryLines = JSON.stringify(
    items.map((i) => ({
      listingId: i.listingId,
      start: dayMs(i.start),
      end: dayMs(i.end),pickupTime:i.pickupTime,returnTime:i.returnTime,...(i.offerType===CHECKOUT_ACCESSORY_OFFER?{offerType:CHECKOUT_ACCESSORY_OFFER}:{}),
      qty: 1,
    })),
  );
  const renderedRecoveryLines=useRef("");
  renderedRecoveryLines.current=recoveryBasketSnapshot(JSON.parse(recoveryLines));
  const renderedRecoveryBasket=useRef("");
  renderedRecoveryBasket.current=recoveryBasketKey(JSON.parse(recoveryLines));
  const syncRecovery = useMutation(api.checkoutRecovery.sync);
  const recoveryToken = account.me ? account.token : null;
  const recoveryQueries = useMemo((): RequestForQueries => {
    if (!recoveryToken) return {};
    return { recovery: { query: api.checkoutRecovery.mine, args: { token: recoveryToken } } };
  }, [recoveryToken]);
  const { recovery } = useQueries(recoveryQueries);
  const currentRecovery = recovery instanceof Error ? undefined : recovery as FunctionReturnType<typeof api.checkoutRecovery.mine> | undefined;
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [recoveryConflict,setRecoveryConflict] = useState(false);
  const [recoveryNeedsConsent,setRecoveryNeedsConsent] = useState(false);
  const [recoveryStopPending,setRecoveryStopPending] = useState(false);
  const [recoveryStopFailed,setRecoveryStopFailed] = useState(false);
  const [recoveryResolution,setRecoveryResolution] = useState(0);
  const recoveryBaseline = useRef<string | null>(null);
  const recoveryOptInPending = useRef(false);
  const recoveryStopLines = useRef<{listingId:string;start:number;end:number;pickupTime?:string;returnTime?:string;qty:number}[] | null>(null);
  const retryRecoveryStop = () => {
    const token=recoveryAccountToken.current,lines=recoveryStopLines.current;
    if(!token||!lines)return;
    setRecoveryStopPending(true);setRecoveryStopFailed(false);
    void syncRecovery({token,lines:[],emailFollowupConsent:false}).then(()=>{if(recoveryAccountToken.current===token){setRecoveryStopPending(false);setRecoveryError(null);}}).catch(()=>{if(recoveryAccountToken.current===token){setRecoveryStopFailed(true);setRecoveryError("Could not stop basket reminders. Please try again.");}});
  };
  const recoverySnapshot = useRef<{version:string;lines:string;active:boolean}|null>(null);
  recoverySnapshot.current = currentRecovery === undefined ? null : {version:recoveryBasketVersion(currentRecovery),lines:recoveryBasketSnapshot(currentRecovery?.lines??[]),active:Boolean(currentRecovery?.emailFollowupConsentAt&&currentRecovery.followupStage!=="complete")};
  const setItems = (next:CartItem[]) => {
    const snapshot=recoverySnapshot.current;
    const nextLines=next.map(item=>({listingId:item.listingId,start:dayMs(item.start),end:dayMs(item.end),pickupTime:item.pickupTime,returnTime:item.returnTime,...(item.offerType===CHECKOUT_ACCESSORY_OFFER?{offerType:CHECKOUT_ACCESSORY_OFFER}:{}),qty:1}));
    if(recoveryOptInPending.current && recoveryBasketKey(nextLines)!==renderedRecoveryBasket.current){
      recoveryOptInPending.current=false;
      setRecoveryConsentOverride(false);
      setRecoveryNeedsConsent(true);
      recoveryStopLines.current=nextLines;retryRecoveryStop();
    }
    if (snapshot?.active && recoveryBaseline.current === null) {
      const previous=renderedRecoveryLines.current;
      if (snapshot.lines===previous) recoveryBaseline.current=snapshot.version;
      else {setRecoveryConflict(true);setRecoveryError("Your saved basket is different. Review before updating it.");}
    }
    if (!AUTHORITATIVE_CART_MUTATION_CUTOVER) {
      unsavedBasket.current = true;
      try {
        if (!storageRestoreFailed.current) {
          const raw = JSON.stringify(next);
          localStorage.setItem(KEY, raw);
          storedBasketRaw.current = raw;
          unsavedBasket.current = false;
        }
      } catch {
        setRecoveryError("Your basket could not be saved on this device.");
        setToast("Your basket could not be saved on this device.");
      }
    }
    latestItems.current = next;
    setItemsState(next);
  };
  const resolveRecoveryConflict = () => {
    if (!recoverySnapshot.current) return;
    recoveryBaseline.current=recoverySnapshot.current.version;
    recoveryOptInPending.current=true;
    setRecoveryConsentOverride(true);
    setRecoveryNeedsConsent(false);
    setRecoveryConflict(false);
    setRecoveryError(null);
    setRecoveryResolution(value=>value+1);
  };
  const [recoveryConsentOverride, setRecoveryConsentOverride] = useState<boolean | null>(null);
  const recoveryMatchesBasket = Boolean(currentRecovery && items.length && recoveryBasketKey(currentRecovery.lines) === recoveryBasketKey(JSON.parse(recoveryLines)));
  const recoveryFollowupConsent = recoveryConsentOverride ?? Boolean(recoveryMatchesBasket && currentRecovery?.emailFollowupConsentAt && currentRecovery.followupStage !== "complete");
  const recoveryFollowupConsentReady = Boolean(account.token && account.me && currentRecovery !== undefined);
  useEffect(()=>{
    if(!recoveryConflict&&recoverySnapshot.current?.lines===renderedRecoveryLines.current)recoveryBaseline.current=null;
  },[currentRecovery,recoveryLines,recoveryConflict]);
  const hadBasket = useRef({ token: "", value: false });
  useEffect(() => {
    setRecoveryConsentOverride(null);
    recoveryBaseline.current=null;
    recoveryOptInPending.current=false;
    setRecoveryConflict(false);
    setRecoveryNeedsConsent(false);
    setRecoveryStopPending(false);
    setRecoveryStopFailed(false);
    recoveryStopLines.current=null;
  }, [account.token]);

  useEffect(() => {
    const remotelyEnabled = Boolean(currentRecovery?.emailFollowupConsentAt && currentRecovery.followupStage !== "complete");
    if (recoveryConsentOverride !== null && currentRecovery !== undefined && (recoveryConsentOverride ? remotelyEnabled && recoveryMatchesBasket && recoverySnapshot.current?.lines===renderedRecoveryLines.current : !remotelyEnabled&&!recoveryStopPending)) {
      recoveryOptInPending.current=false;
      setRecoveryConsentOverride(null);
    }
  }, [currentRecovery, recoveryConsentOverride, recoveryMatchesBasket,recoveryStopPending]);

  useEffect(()=>{
    if(items.length && currentRecovery?.emailFollowupConsentAt && currentRecovery.followupStage!=="complete" && !recoveryMatchesBasket && recoveryConsentOverride!==true)setRecoveryNeedsConsent(true);
    if(!items.length)setRecoveryNeedsConsent(false);
  },[items.length,currentRecovery,recoveryMatchesBasket,recoveryConsentOverride]);

  const setRecoveryFollowupConsent = useCallback((enabled: boolean) => {
    recoveryOptInPending.current=enabled;
    if(enabled&&recoverySnapshot.current){recoveryBaseline.current=recoverySnapshot.current.version;setRecoveryConflict(false);}
    if(enabled)setRecoveryNeedsConsent(false);
    setRecoveryConsentOverride(enabled);
    setRecoveryError(null);
    if(!enabled && account.token && currentRecovery !== undefined && items.length){
      recoveryStopLines.current=JSON.parse(recoveryLines);
      retryRecoveryStop();
    }
  }, [account.token,currentRecovery,items.length,recoveryLines,syncRecovery]);

  useEffect(() => {
    if (!hydrated || !account.token || !account.me) return;
    if (hadBasket.current.token !== account.token)
      hadBasket.current = { token: account.token, value: false };
    if (items.length) hadBasket.current.value = true;
    if (currentRecovery === undefined) return;
    if (!items.length) {
      if (!hadBasket.current.value) return;
      hadBasket.current.value = false;
      setRecoveryConsentOverride(false);
      void syncRecovery({ token: account.token, lines: [], emailFollowupConsent: false })
        .then(() => setRecoveryError(null))
        .catch(() => {
          hadBasket.current.value = true;
          setRecoveryConsentOverride(null);
          setRecoveryError("Could not stop basket reminders. Please try again.");
        });
      return;
    }
    if(recoveryConsentOverride === false)return;
    if(recoveryConflict)return;
    if (!recoveryFollowupConsent && (!currentRecovery?.emailFollowupConsentAt || currentRecovery.followupStage === "complete")) return;
    let lastActivitySync = 0;
    let timer: ReturnType<typeof setTimeout>;
    const save = () => {
      lastActivitySync = Date.now();
      const snapshot=recoverySnapshot.current;
      if(snapshot?.active&&snapshot.lines!==recoveryBasketSnapshot(JSON.parse(recoveryLines))&&recoveryBaseline.current===null){setRecoveryConflict(true);setRecoveryError("Your saved basket is different. Review before updating it.");return;}
      void syncRecovery({ token: account.token!, lines: JSON.parse(recoveryLines), emailFollowupConsent: recoveryFollowupConsent, basketVersion:recoveryBaseline.current??snapshot?.version,
        ...(recoveryConsentOverride === true ? {optInVersion:recoveryConsentVersion(currentRecovery)} : {}) })
        .then(() => setRecoveryError(null))
        .catch((error: unknown) => {
          setRecoveryConsentOverride(null);
          if(error instanceof Error && /saved basket changed|refresh the page/i.test(error.message)) {setRecoveryConflict(true);setRecoveryError("Your saved basket changed. Review before updating it.");return;}
          setRecoveryError(error instanceof Error && error.message.includes("Basket reminder consent changed")
            ? "Reminder settings changed. Please choose again."
            : "Could not save your basket for later. Check the rental dates or try again.");
        });
    };
    timer = setTimeout(save, 700);
    const activity = () => {
      if (!items.length || document.visibilityState !== "visible" || Date.now() - lastActivitySync < 60_000) return;
      clearTimeout(timer);
      save();
    };
    window.addEventListener("pointerdown", activity);
    window.addEventListener("keydown", activity);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointerdown", activity);
      window.removeEventListener("keydown", activity);
    };
  }, [hydrated, account.token, account.me, recoveryLines, syncRecovery, currentRecovery, recoveryFollowupConsent, recoveryConsentOverride,recoveryConflict,recoveryResolution]);
  const refreshStoredBasket = useCallback(() => {
    if (AUTHORITATIVE_CART_MUTATION_CUTOVER) return true;
    let raw: string | null;
    // A browser that disables local storage can still use its in-memory basket.
    try { raw = localStorage.getItem(KEY); } catch { return true; }
    try {
      // The event payload may precede a write already made in this tab.
      if (raw === storedBasketRaw.current) return true;
      if (unsavedBasket.current) {
        setRecoveryError("This tab has unsaved basket edits and another tab changed the saved basket. Review both before continuing.");
        return false;
      }
      const restored = restoreStoredBasket(raw);
      if (restored.incomplete) throw Error("Incomplete saved basket.");
      storedBasketRaw.current = raw;
      latestItems.current = restored.items;
      setItemsState(restored.items);
      return true;
    } catch {
      setRecoveryError("Your saved basket could not be safely refreshed. It has not been overwritten.");
      return false;
    }
  }, []);

  const replace = useCallback((next: CartItem[]) => {
    if (!refreshStoredBasket()) throw Error("Your saved basket could not be refreshed. Review it and try again.");
    latestItems.current = next;
    setItems(next);
    latestPromo.current = null;
    setPromoState(null);
    if (!AUTHORITATIVE_CART_MUTATION_CUTOVER) {
      try { localStorage.removeItem(PKEY); }
      catch { setRecoveryError("Your promo code could not be saved on this device."); setToast("Your promo code could not be saved on this device."); return; }
    }
    setToast("Your whole kit is ready to review");
  }, [refreshStoredBasket]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      storedBasketRaw.current = raw;
      if (localStorage.getItem(RECOVERY_KEY)) setStorageRecoveryWarning(true);
      if (raw) {
        const restored = restoreStoredBasket(raw);
        if (restored.incomplete) {
          setStorageRecoveryWarning(true);
          try {
            const existingBackup = localStorage.getItem(RECOVERY_KEY);
            if (!existingBackup) localStorage.setItem(RECOVERY_KEY, raw);
            else if (existingBackup !== raw) storageRestoreFailed.current = true;
          } catch { storageRestoreFailed.current = true; }
        }
        latestItems.current = restored.items;
        setItemsState(restored.items);
        if (!AUTHORITATIVE_CART_MUTATION_CUTOVER && !storageRestoreFailed.current) {
          const repaired = JSON.stringify(restored.items);
          if (repaired !== raw && localStorage.getItem(KEY) === raw) {
            localStorage.setItem(KEY, repaired);
            storedBasketRaw.current = repaired;
          }
        }
      }
    } catch { storageRestoreFailed.current = true; setStorageRecoveryWarning(true); }
    try {
      const referral=new URLSearchParams(window.location.search).get("ref");
      // DCW-45: creator affiliate codes are stored lowercase (promo codes are lowercase).
      const restoredPromo = referral&&/^DBC-[A-Z0-9]{14}$/i.test(referral)
        ? referral.toUpperCase()
        : referral&&/^CREATOR-[A-Z0-9-]{1,40}$/i.test(referral)
          ? referral.toLowerCase()
          : localStorage.getItem(PKEY);
      latestPromo.current = restoredPromo;
      setPromoState(restoredPromo);
    } catch {}
    try {
      setMembership(
        restoreMembershipSelection(
          JSON.parse(localStorage.getItem(MKEY) ?? "null"),
        ),
      );
    } catch {}
    if (storageRestoreFailed.current) {
      setRecoveryError("Your saved basket could not be safely restored. It has not been overwritten.");
      setToast("Your saved basket could not be safely restored on this device.");
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (AUTHORITATIVE_CART_MUTATION_CUTOVER) return;
    function handleStorage(event: StorageEvent) {
      if (event.storageArea === localStorage && (event.key === KEY || event.key === null)) refreshStoredBasket();
    }
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [refreshStoredBasket]);
  const checkoutBasketIsCurrent = useCallback((visibleItems: CartItem[]) =>
    refreshStoredBasket() && checkoutBasketFingerprint(visibleItems) === checkoutBasketFingerprint(latestItems.current),
  [refreshStoredBasket]);
  useEffect(() => {
    if (hydrated && !items.length) setMembership(null);
  }, [hydrated, items.length]);
  useEffect(() => {
    if (!hydrated || AUTHORITATIVE_CART_MUTATION_CUTOVER) return;
    try {
      if (membership)
        localStorage.setItem(
          MKEY,
          JSON.stringify({ tier: membership.tier, intro: membership.intro }),
        );
      else localStorage.removeItem(MKEY);
    } catch {
      setRecoveryError("Your membership selection could not be saved on this device.");
      setToast("Your membership selection could not be saved on this device.");
    }
  }, [membership, hydrated]);
  useEffect(() => {
    if (account.me?.membershipActive) {
      setMembership(null);
      return;
    }
    if (account.me?.membershipIntroUsed)
      setMembership((v) =>
        v?.intro === "trial"
          ? null
          : v,
      );
  }, [account.me?.membershipActive, account.me?.membershipIntroUsed]);
  useEffect(() => {
    setMembership(null);
  }, [account.token]);
  const setPromo = useCallback((code: string | null) => {
    latestPromo.current = code;
    setPromoState(code);
    if (!AUTHORITATIVE_CART_MUTATION_CUTOVER) {
      try {
        if (code) localStorage.setItem(PKEY, code);
        else localStorage.removeItem(PKEY);
      } catch {
        setRecoveryError("Your promo code could not be saved on this device.");
        setToast("Your promo code could not be saved on this device.");
      }
    }
  }, []);
  const authoritativeMutation = <Result,>(operation: (items: CartItem[], snapshot: VersionedBasket["snapshot"]) => { items: CartItem[]; result: Result; unchanged?: boolean; clearBasket?: boolean; clearMembership?: boolean; promo?: string | null }, isCurrent?: () => boolean) => createAuthoritativeCartMutations<VersionedLine, CartItem, VersionedBasket["snapshot"]["membership"]>({
    prepare: () => prepareVersionedBasket({ restoreMembership: false }),
    execute: executeVersionedBasket,
    line: item => ({ key: item.key, listingId: item.listingId, start: item.start, end: item.end, ...(item.pickupTime ? { pickupTime: item.pickupTime } : {}), ...(item.returnTime ? { returnTime: item.returnTime } : {}), ...(item.offerType ? { offerType: item.offerType } : {}) }),
    install: result => { latestItems.current = result.items; setItems(result.items); latestPromo.current = result.basket.snapshot.promo; setPromoState(result.basket.snapshot.promo); if (!result.basket.snapshot.membership) setMembership(null); },
    requestId: () => crypto.randomUUID(),
    enqueue: authoritativeQueue.current!,
  })(operation, isCurrent);
  const setPromoAsync = useCallback((code: string | null, isCurrent?: () => boolean) => AUTHORITATIVE_CART_MUTATION_CUTOVER
    ? authoritativeMutation(items => ({ items, promo: code, result: undefined }), isCurrent)
    : mutationQueue.current!(() => {
        assertCartMutationCurrent(isCurrent);
        setPromo(code);
      }), [setPromo, prepareVersionedBasket, executeVersionedBasket]);
  const replaceAsync = useCallback((items: CartItem[], options?: { clearMembership?: boolean; expectedBasket?: string; isCurrent?: () => boolean }) => {
    const checkBasket = (current: CartItem[]) => {
      if (options?.expectedBasket !== undefined) assertReplacementSnapshot(current, options.expectedBasket, "Your basket changed. Review it before replacing.");
    };
    return AUTHORITATIVE_CART_MUTATION_CUTOVER
      ? authoritativeMutation(current => {
          checkBasket(current);
          return {items,promo:null,clearMembership:options?.clearMembership,result:undefined};
        }, options?.isCurrent)
      : mutationQueue.current!(() => {
          assertCartMutationCurrent(options?.isCurrent);
          if (options?.expectedBasket !== undefined && !refreshStoredBasket()) throw Error("Couldn’t read your current basket.");
          checkBasket(latestItems.current);
          replace(items);
          if (options?.clearMembership) setMembership(null);
        });
  }, [replace, refreshStoredBasket, prepareVersionedBasket, executeVersionedBasket]);

  const addMany = useCallback(
    (incoming: Omit<CartItem, "key">[]) => {
      if (!refreshStoredBasket()) return false;
      const current = latestItems.current;
      const plan = planCartAdditions(current, incoming);
      if (!plan.ok) { if (plan.reason === "limit") setToast("Your basket can contain up to 100 items. Remove items and try again."); else if (plan.reason === "duplicate") setToast("An item is already in your basket for these dates."); return false; }
      const additions = plan.lines;
      const next = [...current, ...additions];
      latestItems.current = next;
      setItems(next);
      setToast(additions.length === 1 ? `${rentalTitle(additions[0].title).slice(0, 40)} added to your kit` : `${additions.length} items added to your kit`);
      for (const item of additions) {
        trackAddToCart({ item_id: item.listingId, item_name: item.title, price: item.total, quantity: 1, rental_days: item.days });
        void trackFirstPartyEvent(track, {
          type: "add_to_cart",
          path: item.slug,
          listingId: item.listingId,
          title: item.title,
          qty: 1,
        }).catch(() => {});
      }
      return true;
    },
    [track, refreshStoredBasket],
  );
  const add = useCallback((item: Omit<CartItem, "key">) => addMany([item]), [addMany]);
  const addManyAsync = useCallback((incoming: Omit<CartItem, "key">[], isCurrent?: () => boolean) => AUTHORITATIVE_CART_MUTATION_CUTOVER
    ? authoritativeMutation(items => {
        const plan = planCartAdditions(items, incoming);
        if (!plan.ok) return { items, result: false, unchanged: true };
        return { items: [...items, ...plan.lines], result: true };
      }, isCurrent)
    : mutationQueue.current!(() => {
        assertCartMutationCurrent(isCurrent);
        return addMany(incoming);
      }), [addMany, prepareVersionedBasket, executeVersionedBasket]);
  const addAsync = useCallback((item: Omit<CartItem, "key">, isCurrent?: () => boolean) => addManyAsync([item], isCurrent), [addManyAsync]);

  const switchItem = useCallback((key: string, replacement: Omit<CartItem, "key">, expected?: string) => {
    if (!refreshStoredBasket()) throw Error("Your saved basket could not be refreshed. Review it and try again.");
    const next = switchCartItem(latestItems.current, key, replacement, expected);
    latestItems.current = next;
    setItems(next);
    setMembership(null);
    setToast("Gear switched — your rental dates are unchanged");
  }, [refreshStoredBasket]);

  const switchSet = useCallback((expected: string, keys: string[], replacements: Omit<CartItem, "key">[]) => {
    if (!refreshStoredBasket()) throw Error("Your saved basket could not be refreshed. Review it and try again.");
    const next = switchCartSet(latestItems.current, expected, keys, replacements.map(i => ({ ...i, key: `${i.listingId}|${i.start}|${i.days}|${crypto.randomUUID()}` })));
    latestItems.current = next;
    setItems(next);
    setMembership(null);
    setToast("Replacement set added — your rental dates are unchanged");
  }, [refreshStoredBasket]);
  const switchItemAsync = useCallback((key: string, replacement: Omit<CartItem, "key">, expected?: string, isCurrent?: () => boolean) => AUTHORITATIVE_CART_MUTATION_CUTOVER ? authoritativeMutation(items => {
    return {items:switchCartItem(items, key, replacement, expected),result:undefined,clearMembership:true};
  }, isCurrent) : mutationQueue.current!(() => {
    assertCartMutationCurrent(isCurrent);
    switchItem(key, replacement, expected);
  }), [switchItem, prepareVersionedBasket, executeVersionedBasket]);
  const switchSetAsync = useCallback((expected: string, keys: string[], replacements: Omit<CartItem, "key">[], isCurrent?: () => boolean) => AUTHORITATIVE_CART_MUTATION_CUTOVER ? authoritativeMutation(items => ({
    items: switchCartSet(items, expected, keys, replacements.map(item => ({ ...item, key: `${item.listingId}|${item.start}|${item.days}|${crypto.randomUUID()}` }))),
    result: undefined,
    clearMembership: true,
  }), isCurrent) : mutationQueue.current!(() => {
    assertCartMutationCurrent(isCurrent);
    switchSet(expected, keys, replacements);
  }), [switchSet, prepareVersionedBasket, executeVersionedBasket]);
  const duplicateItem = useCallback((key: string, expectedBasket?: string, isCurrent?: () => boolean) => {
    if (!refreshStoredBasket()) {
      if (expectedBasket) throw Error("Your saved basket could not be refreshed. Review it and try again.");
      return;
    }
    assertCartMutationCurrent(isCurrent);
    if (expectedBasket) assertReplacementSnapshot(latestItems.current, expectedBasket, "Your basket changed. Check availability again.");
    const original = latestItems.current.find(i => i.key === key);
    if (!original || latestItems.current.length >= 100) return;
    const next = [...latestItems.current, { ...original, key: `${original.listingId}|${original.start}|${original.days}|${crypto.randomUUID()}` }];
    latestItems.current = next; setItems(next);
    setToast("Quantity increased — availability will be checked for the whole kit");
  }, [refreshStoredBasket]);
  const duplicateItemAsync = useCallback((key: string, expectedBasket?: string, isCurrent?: () => boolean) => AUTHORITATIVE_CART_MUTATION_CUTOVER ? authoritativeMutation(items => {
    if (expectedBasket) assertReplacementSnapshot(items, expectedBasket, "Your basket changed. Check availability again.");
    const original = items.find(item => item.key === key);
    if (!original || items.length >= 100) throw Error("This item can’t be added again. Review your basket.");
    return { items:[...items, { ...original, key:`${original.listingId}|${original.start}|${original.days}|${crypto.randomUUID()}` }], result:undefined };
  }, isCurrent) : mutationQueue.current!(() => duplicateItem(key, expectedBasket, isCurrent)), [duplicateItem, prepareVersionedBasket, executeVersionedBasket]);

  const addReplacement = useCallback((expected: string, sourceKey: string, replacement: Omit<CartItem, "key">) => {
    if (!refreshStoredBasket()) throw Error("Your saved basket could not be refreshed. Review it and try again.");
    const next = addCartReplacement(latestItems.current, expected, sourceKey, { ...replacement, key: `${replacement.listingId}|${replacement.start}|${replacement.days}|${crypto.randomUUID()}` });
    latestItems.current = next; setItems(next);
    setToast("Alternative added — remove the unavailable request when you have chosen your kit");
  }, [refreshStoredBasket]);
  const addReplacementAsync = useCallback((expected: string, sourceKey: string, replacement: Omit<CartItem, "key">, isCurrent?: () => boolean) => AUTHORITATIVE_CART_MUTATION_CUTOVER ? authoritativeMutation(items => ({
    items: addCartReplacement(items, expected, sourceKey, { ...replacement, key: `${replacement.listingId}|${replacement.start}|${replacement.days}|${crypto.randomUUID()}` }),
    result: undefined,
  }), isCurrent) : mutationQueue.current!(() => {
    assertCartMutationCurrent(isCurrent);
    addReplacement(expected, sourceKey, replacement);
  }), [addReplacement, prepareVersionedBasket, executeVersionedBasket]);

  const remove = useCallback((key: string) => {
    if (!refreshStoredBasket()) return;
    const next = latestItems.current.filter(item => item.key !== key);
    latestItems.current = next;
    setItems(next);
  }, [refreshStoredBasket]);
  const removeManyAsync = useCallback((keys: string[], expected?: ScopedCartSnapshot, isCurrent?: () => boolean) => {
    const removeKeys = (items: CartItem[]) => {
      if (expected) {
        if (latestCheckoutScope.current !== expected.scope) throw Error("Your checkout session changed. Review your basket and try again.");
        assertReplacementSnapshot(items, expected.basket);
      }
      const removed = new Set(keys);
      return items.filter(item => !removed.has(item.key));
    };
    return AUTHORITATIVE_CART_MUTATION_CUTOVER ? authoritativeMutation(items => {
      const next = removeKeys(items);
      return { items: next, result: undefined, unchanged: next.length === items.length };
    }, isCurrent) : mutationQueue.current!(() => {
      assertCartMutationCurrent(isCurrent);
      if (!refreshStoredBasket()) throw Error("Your saved basket could not be refreshed. Review it and try again.");
      const next = removeKeys(latestItems.current);
      latestItems.current = next;
      setItems(next);
    });
  }, [prepareVersionedBasket, executeVersionedBasket, refreshStoredBasket]);
  const removeAsync = useCallback((key: string, isCurrent?: () => boolean) => removeManyAsync([key], undefined, isCurrent), [removeManyAsync]);
  const updateDates = useCallback((key: string, start: string, end: string, total: number, pickupTime?: string, returnTime?: string, notice?: string, options?: DateUpdateOptions) => {
    if (!refreshStoredBasket()) throw Error("Your saved basket could not be refreshed. Check the dates again.");
    const current = latestItems.current;
    if (options?.isCurrent && !options.isCurrent()) throw Error("Your pricing options changed. Check the dates again.");
    if (options?.expectedBasket !== undefined) assertReplacementSnapshot(current, options.expectedBasket, "Your basket changed. Check the times again.");
    if (options?.expectedPricing !== undefined && (!latestCheckoutScope.current || checkoutPaymentFingerprint(current, latestMembership.current, latestPromo.current, latestCheckoutScope.current) !== options.expectedPricing)) throw Error("Your pricing options changed. Check the dates again.");
    const item = current.find(i => i.key === key);
    if (!item) throw Error("This item is no longer in your kit.");
    if (!dayMs(start) || !dayMs(end) || end < start || !Number.isFinite(total) || total < 0) throw Error("Invalid rental dates or price.");
    const days = daysForCartSelection(start, end, pickupTime, returnTime);
    const baseKey = `${item.listingId}|${start}|${days}|${item.offerType ?? ""}|${pickupTime??""}|${returnTime??""}`;
    const nextKey = uniqueCheckoutTimeKey(baseKey, current.filter(i => i.key !== key).map(i => i.key));
    const next = current.map(i => i.key === key ? { ...i, key: nextKey, start, end, pickupTime, returnTime, days, total, perDay: Math.round(total / days * 100) / 100 } : i);
    latestItems.current = next;
    setItems(next);
    if((start!==item.start||end!==item.end)&&!options?.preserveMembership)setMembership(null);
    setToast(notice ?? (start===item.start&&end===item.end?"Collection times saved":"Rental dates and price updated"));
  }, [refreshStoredBasket]);
  const updateAllTimes = useCallback((pickupTime: string, returnTime: string, totals: number[], notice: string | undefined, expectedBasket: string) => {
    if (!refreshStoredBasket()) throw Error("Your saved basket could not be refreshed. Review it and try again.");
    const current = latestItems.current;
    assertReplacementSnapshot(current, expectedBasket, "Your basket changed. Check the times again.");
    const next = applySharedTimePair(current, totals, pickupTime, returnTime);
    latestItems.current = next;
    setItems(next);
    setToast(notice ?? `All items set to ${pickupTime} pickup and ${returnTime} return`);
  }, [refreshStoredBasket]);
  const shiftItemDates = useCallback((key: string, expectedBasket: string, expected: { start: string; end: string; pickupTime?: string; returnTime?: string }, start: string, end: string, total: number, pickupTime: string, returnTime: string, notice: string) => {
    if (!refreshStoredBasket()) throw Error("Your saved basket could not be refreshed. Review it and try again.");
    const current = latestItems.current;
    assertReplacementSnapshot(current, expectedBasket, "Your basket changed while checking this time. Review the refreshed availability and try again.");
    const item = current.find((candidate) => candidate.key === key);
    if (!item || item.start !== expected.start || item.end !== expected.end || item.pickupTime !== expected.pickupTime || item.returnTime !== expected.returnTime)
      throw Error("This item changed while checking availability. Review the refreshed option and try again.");
    if (!dayMs(start) || !dayMs(end) || end < start || !Number.isFinite(total) || total < 0 || !pickupTime || !returnTime)
      throw Error("Invalid rental dates or collection times.");
    const days = rentalPricingDays(dayMs(start), dayMs(end), pickupTime, returnTime);
    const baseKey = `${item.listingId}|${start}|${days}|${item.offerType ?? ""}|${pickupTime}|${returnTime}`;
    const isDuplicateRental = current.some((candidate) => candidate.key !== key && candidate.listingId === item.listingId && candidate.start === start && candidate.end === end && candidate.pickupTime === pickupTime && candidate.returnTime === returnTime && candidate.offerType === item.offerType);
    const shifted = { ...item, key: isDuplicateRental ? `${baseKey}|${crypto.randomUUID()}` : baseKey, start, end, pickupTime, returnTime, days, total, perDay: Math.round(total / days * 100) / 100 };
    const next = current.map((candidate) => candidate.key === key ? shifted : candidate);
    latestItems.current = next;
    setItems(next);
    if (start !== item.start || end !== item.end) setMembership(null);
    setToast(notice);
  }, [refreshStoredBasket]);
  const updateDatesAsync = useCallback((key: string, start: string, end: string, total: number, pickupTime?: string, returnTime?: string, notice?: string, options?: DateUpdateOptions) => AUTHORITATIVE_CART_MUTATION_CUTOVER ? authoritativeMutation((items, snapshot) => {
    if (options?.isCurrent && !options.isCurrent()) throw Error("Your pricing options changed. Check the dates again.");
    if (options?.expectedBasket !== undefined) assertReplacementSnapshot(items, options.expectedBasket, "Your basket changed. Check the times again.");
    if (options?.expectedPricing !== undefined && (!latestCheckoutScope.current || checkoutPaymentFingerprint(items, latestMembership.current, latestPromo.current, latestCheckoutScope.current) !== options.expectedPricing)) throw Error("Your pricing options changed. Check the dates again.");
    if (options?.expectedPricing !== undefined) assertCheckoutPricingSnapshot(items, snapshot.membership, snapshot.promo, latestCheckoutScope.current, options.expectedPricing);
    const item = items.find(line=>line.key===key);
    if (!item) throw Error("This item is no longer in your kit.");
    if (!dayMs(start) || !dayMs(end) || end < start || !Number.isFinite(total) || total < 0) throw Error("Invalid rental dates or price.");
    const days = daysForCartSelection(start,end,pickupTime,returnTime);
    const nextKey=uniqueCheckoutTimeKey(`${item.listingId}|${start}|${days}|${item.offerType??""}|${pickupTime??""}|${returnTime??""}`,items.filter(line=>line.key!==key).map(line=>line.key));
    return {items:items.map(line=>line.key===key?{...line,key:nextKey,start,end,pickupTime,returnTime,days,total,perDay:Math.round(total/days*100)/100}:line),result:undefined,clearMembership:(start!==item.start||end!==item.end)&&!options?.preserveMembership};
  }, options?.isCurrent) : mutationQueue.current!(() => updateDates(key,start,end,total,pickupTime,returnTime,notice,options)), [updateDates,prepareVersionedBasket,executeVersionedBasket]);
  const updateAllTimesAsync = useCallback((pickupTime:string,returnTime:string,totals:number[],notice:string|undefined,expectedBasket:string) => AUTHORITATIVE_CART_MUTATION_CUTOVER ? authoritativeMutation(items => {
    assertReplacementSnapshot(items,expectedBasket,"Your basket changed. Check the times again.");
    return {items:applySharedTimePair(items,totals,pickupTime,returnTime),result:undefined};
  }) : mutationQueue.current!(() => updateAllTimes(pickupTime,returnTime,totals,notice,expectedBasket)), [updateAllTimes,prepareVersionedBasket,executeVersionedBasket]);
  const shiftItemDatesAsync = useCallback((key:string,expectedBasket:string,expected:{start:string;end:string;pickupTime?:string;returnTime?:string},start:string,end:string,total:number,pickupTime:string,returnTime:string,notice:string) => AUTHORITATIVE_CART_MUTATION_CUTOVER ? authoritativeMutation(items => {
    assertReplacementSnapshot(items,expectedBasket,"Your basket changed while checking this time. Review the refreshed availability and try again.");
    const item=items.find(line=>line.key===key);
    if (!item || item.start!==expected.start || item.end!==expected.end || item.pickupTime!==expected.pickupTime || item.returnTime!==expected.returnTime) throw Error("This item changed while checking availability. Review the refreshed option and try again.");
    if (!dayMs(start)||!dayMs(end)||end<start||!Number.isFinite(total)||total<0||!pickupTime||!returnTime) throw Error("Invalid rental dates or collection times.");
    const days=rentalPricingDays(dayMs(start),dayMs(end),pickupTime,returnTime),baseKey=`${item.listingId}|${start}|${days}|${item.offerType??""}|${pickupTime}|${returnTime}`;
    const duplicate=items.some(line=>line.key!==key&&line.listingId===item.listingId&&line.start===start&&line.end===end&&line.pickupTime===pickupTime&&line.returnTime===returnTime&&line.offerType===item.offerType);
    return {items:items.map(line=>line.key===key?{...line,key:duplicate?`${baseKey}|${crypto.randomUUID()}`:baseKey,start,end,pickupTime,returnTime,days,total,perDay:Math.round(total/days*100)/100}:line),result:undefined,clearMembership:start!==item.start||end!==item.end};
  }) : mutationQueue.current!(() => shiftItemDates(key,expectedBasket,expected,start,end,total,pickupTime,returnTime,notice)), [shiftItemDates,prepareVersionedBasket,executeVersionedBasket]);

  const clear = useCallback(() => {
    latestItems.current = [];
    setItems([]);
    setMembership(null);
    setPromo(null);
  }, [setPromo]);
  const clearAsync = useCallback(() => AUTHORITATIVE_CART_MUTATION_CUTOVER ? authoritativeMutation(() => ({ items: [], result: undefined, clearBasket: true })) : mutationQueue.current!(() => clear()), [clear, prepareVersionedBasket, executeVersionedBasket]);
  const clearIfCheckoutFingerprint = useCallback((expectedBasket: string) => {
    if (!refreshStoredBasket() || !checkoutScope || checkoutPaymentFingerprint(latestItems.current, latestMembership.current, latestPromo.current, checkoutScope) !== expectedBasket) return false;
    clear();
    return true;
  }, [clear, checkoutScope, refreshStoredBasket]);
  const clearIfCheckoutFingerprintAsync = useCallback((expectedBasket: string, isCurrent: () => boolean, sessionId: string) => {
    const generation = accountGeneration.current;
    return mutationQueue.current!(async () => {
    if (!isCurrent() || generation !== accountGeneration.current) return false;
    if (AUTHORITATIVE_CART_MUTATION_CUTOVER) {
      if (!checkoutScope || checkoutPaymentFingerprint(latestItems.current, latestMembership.current, latestPromo.current, checkoutScope) !== expectedBasket) return false;
      const capability = account.token ? "" : existingVersionedBasketCapability(localStorage);
      const result = await withActionDeadline(
        loadVersionedBasket(capability, { restoreMembership: false }),
        "Your paid basket is taking too long to refresh.",
      );
      const resolution = result.basket.checkoutResolution;
      if (!isCurrent() || generation !== accountGeneration.current) throw Error("Your checkout or account changed. Review your basket.");
      if (checkoutPaymentFingerprint(latestItems.current, latestMembership.current, latestPromo.current, checkoutScope) !== expectedBasket) return false;
      if (!resolution || resolution.outcome !== "paid" || resolution.sessionId !== sessionId || resolution.resolvedRevision !== result.basket.revision || result.items.length || result.basket.snapshot.promo !== null || result.basket.snapshot.membership !== null) throw Error("Basket payment reconciliation is not ready.");
      setMembership(null); latestItems.current = []; setItems([]); latestPromo.current = null; setPromoState(null);
      return true;
    }
    return clearIfCheckoutFingerprint(expectedBasket);
    });
  }, [clearIfCheckoutFingerprint, checkoutScope, account.token, loadVersionedBasket, setMembership]);
  const has = useCallback(
    (listingId: string) => items.some((i) => i.listingId === listingId),
    [items],
  );

  const subtotal = items.reduce((n, i) => n + i.total, 0);
  const eligibleSubtotal = items.reduce((sum,item)=>sum+(item.offerType===CHECKOUT_ACCESSORY_OFFER?0:item.total),0);
  const rawDepositTotal = displayedItems.every(item => typeof item.deposit === "number" && Number.isFinite(item.deposit) && item.deposit >= 0)
    ? displayedItems.reduce((total, item) => total + item.deposit, 0) : null;
  const depositTotal = rawDepositTotal !== null && Number.isFinite(rawDepositTotal) && Number.isSafeInteger(Math.round(rawDepositTotal * 100)) ? rawDepositTotal : null;

  // Self-healing basket: lines whose listing was deleted, hidden or belongs to another
  // deployment are dropped before checkout ever sends them to a v.id("listings") validator.
  const cartListingKey = [...new Set(items.map(item => item.listingId))].sort().slice(0, 100).join(",");
  const cartResolutionQueries = useMemo((): RequestForQueries => hydrated && cartListingKey
    ? { cartListings: { query: api.catalog.resolveCartListings, args: { listingIds: cartListingKey.split(",") } } }
    : {}, [hydrated, cartListingKey]);
  const { cartListings: cartResolutionResult } = useQueries(cartResolutionQueries);
  const cartResolutionFailed = cartResolutionResult instanceof Error;
  const cartResolution = cartResolutionFailed ? undefined : cartResolutionResult as FunctionReturnType<typeof api.catalog.resolveCartListings> | undefined;
  const [cartListingsChecked, setCartListingsChecked] = useState(false);
  const [cartRemovalNotice, setCartRemovalNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!hydrated || cartListingsChecked) return;
    if (!cartListingKey || cartResolution !== undefined || cartResolutionFailed) { setCartListingsChecked(true); return; }
    // A slow lookup must not hold the basket hostage; checkout's server checks still apply.
    const timer = setTimeout(() => setCartListingsChecked(true), CART_LISTING_CHECK_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [hydrated, cartListingsChecked, cartListingKey, cartResolution, cartResolutionFailed]);
  const droppedListingIds = useMemo(() => new Set(Array.isArray(cartResolution?.droppedIds) ? cartResolution.droppedIds : []), [cartResolution]);
  const handledCartResolution = useRef<unknown>(null);
  useEffect(() => {
    if (!cartResolution || handledCartResolution.current === cartResolution) return;
    handledCartResolution.current = cartResolution;
    const keys = latestItems.current.filter(item => droppedListingIds.has(item.listingId)).map(item => item.key);
    if (keys.length) removeManyAsync(keys).then(() => setCartRemovalNotice(cartRemovalMessage(keys.length)), () => {});
  }, [cartResolution, droppedListingIds, removeManyAsync]);
  const cartItems = cartListingsChecked ? displayedItems.filter(item => !droppedListingIds.has(item.listingId)) : [];

  return (
    <Ctx.Provider
      value={{
        guestTransferRequired: AUTHORITATIVE_CART_MUTATION_CUTOVER && guestTransferRequired,
        previewGuestTransfer,
        confirmGuestTransfer,
        keepAccountBasketFromTransfer,
        basketRecoveryEnabled: AUTHORITATIVE_CART_MUTATION_CUTOVER,
        previewBasketRecovery,
        chooseBasketRecovery,
        hydrated: hydrated && cartListingsChecked,
        storageRecoveryWarning,
        acknowledgeStorageRecovery: () => setStorageRecoveryWarning(false),
        checkoutBasketIsCurrent,
        checkoutScope,
        membership,
        setMembership,
        items: cartItems,
        add,
        addAsync,
        addMany,
        addManyAsync,
        replace,
        replaceAsync,
        updateDates,
        updateDatesAsync,
        updateAllTimes,
        updateAllTimesAsync,
        shiftItemDates,
        shiftItemDatesAsync,
        switchItem,
        switchItemAsync,
        switchSet,
        switchSetAsync,
        addReplacement,
        addReplacementAsync,
        duplicateItem,
        duplicateItemAsync,
        recoveryError,
        recoveryConflict,
        recoveryNeedsConsent,
        recoveryStopPending,
        recoveryStopFailed,
        retryRecoveryStop,
        recoveryFollowupConsent,
        recoveryFollowupConsentReady,
        setRecoveryFollowupConsent,
        resolveRecoveryConflict,
        remove,
        removeAsync,
        removeManyAsync,
        clear,
        clearAsync,
        loadVersionedBasket,
        prepareVersionedBasket,
        executeVersionedBasket,
        clearIfCheckoutFingerprint,
        clearIfCheckoutFingerprintAsync,
        has,
        count: items.length,
        subtotal,
        eligibleSubtotal,
        depositTotal,
        promo,
        setPromo,
        setPromoAsync,
        isOpen,
        open: () => setOpen(true),
        close: () => setOpen(false),
        toast,
        clearToast: () => setToast(null),
      }}
    >
      {children}
      {cartRemovalNotice && (
        <div role="status" className="fixed inset-x-4 bottom-4 z-[60] mx-auto flex max-w-md items-start gap-3 rounded-2xl border border-amber-300/30 bg-charcoal-950/95 p-4 text-sm text-amber-100 shadow-raised">
          <span className="flex-1">{cartRemovalNotice}</span>
          <button type="button" onClick={() => setCartRemovalNotice(null)} className="shrink-0 underline underline-offset-4 hover:text-amber-50">Dismiss</button>
        </div>
      )}
    </Ctx.Provider>
  );
}

export function useCart() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useCart must be used within CartProvider");
  return c;
}
