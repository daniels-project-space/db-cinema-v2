"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useRef,
  useCallback,
  ReactNode,
} from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useAccount } from "@/components/account/AccountProvider";
import { dayMs, daysInclusive } from "@/lib/dates";
import { rentalPricingDays } from "../../../shared/rentalDuration";
import {
  restoreMembershipSelection,
  type MembershipSelection,
} from "../../../shared/membershipSelection";
import { getSessionId } from "@/lib/session";
import { trackAddToCart } from "@/lib/analytics";
import { switchCartSet, addCartReplacement } from "../../../shared/cartReplacementSet";

export type CartItem = {
  key: string;
  listingId: string;
  slug: string;
  title: string;
  heroImage: string | null;
  imageSources?: string[];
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

type CartCtx = {
  membership: MembershipSelection | null;
  setMembership: (selection: MembershipSelection | null) => void;
  items: CartItem[];
  add: (item: Omit<CartItem, "key">) => void;
  replace: (items: CartItem[]) => void;
  switchItem: (key: string, item: Omit<CartItem, "key">) => void;
  switchSet: (expected: string, keys: string[], replacements: Omit<CartItem, "key">[]) => void;
  addReplacement: (expected: string, sourceKey: string, replacement: Omit<CartItem, "key">) => void;
  duplicateItem: (key: string) => void;
  updateDates: (key: string, start: string, end: string, total: number, pickupTime?: string, returnTime?: string, notice?: string) => void;
  shiftItemDates: (key: string, expectedBasketKeys: string[], expected: { start: string; end: string; pickupTime?: string; returnTime?: string }, start: string, end: string, total: number, pickupTime: string, returnTime: string, notice: string) => void;
  recoveryError: string | null;
  remove: (key: string) => void;
  clear: () => void;
  has: (listingId: string) => boolean;
  count: number;
  subtotal: number; // all rental lines
  eligibleSubtotal: number; // ordinary rental lines eligible for promos
  depositTotal: number;
  promo: string | null;
  setPromo: (code: string | null) => void;
  isOpen: boolean;
  open: () => void;
  close: () => void;
  toast: string | null;
  clearToast: () => void;
};

const Ctx = createContext<CartCtx | null>(null);
const KEY = "dbc_cart_v1";
const PKEY = "dbc_promo_v1";
const MKEY = "dbc_membership_selection_v1";

function daysForCartSelection(start: string, end: string, pickupTime?: string, returnTime?: string) {
  // Keep invalid same-day choices editable and reload-safe; checkout still
  // blocks payment until the customer chooses a later return time.
  if (start === end && pickupTime && returnTime && returnTime <= pickupTime) return daysInclusive(start, end);
  return rentalPricingDays(dayMs(start), dayMs(end), pickupTime, returnTime);
}

export function CartProvider({ children }: { children: ReactNode }) {
  const [membership, setMembership] = useState<MembershipSelection | null>(
    null,
  );
  const [items, setItems] = useState<CartItem[]>([]);
  const listingIds = [...new Set(items.map(item => item.listingId))].filter(id => typeof id === "string" && /^[a-z0-9]{32}$/.test(id)).sort().slice(0, 100);
  const listings = useQuery(api.catalog.listingsByIds, listingIds.length ? { ids: listingIds as any } : "skip");
  const media = new Map<string, string[]>((listings ?? []).map(listing => [listing._id, listing.imageSources ?? []]));
  const displayedItems = items.map(item => {
    const sources = media.get(item.listingId);
    return sources?.length ? { ...item, heroImage: sources[0], imageSources: sources } : item;
  });
  const latestItems = useRef(items);
  latestItems.current = items;
  const [promo, setPromoState] = useState<string | null>(null);
  const [isOpen, setOpen] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const track = useMutation(api.analytics.track);
  const account = useAccount();
  const syncRecovery = useMutation(api.checkoutRecovery.sync);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const hadBasket = useRef({ token: "", value: false });
  const recoveryLines = JSON.stringify(
    items.map((i) => ({
      listingId: i.listingId,
      start: dayMs(i.start),
      end: dayMs(i.end),pickupTime:i.pickupTime,returnTime:i.returnTime,
      qty: 1,
    })),
  );
  useEffect(() => {
    if (!hydrated || !account.token || !account.me) return;
    if (hadBasket.current.token !== account.token)
      hadBasket.current = { token: account.token, value: false };
    if (!items.length && !hadBasket.current.value) return;
    if (items.length) hadBasket.current.value = true;
    let lastActivitySync = 0;
    let timer: ReturnType<typeof setTimeout>;
    const save = () => {
      lastActivitySync = Date.now();
      void syncRecovery({ token: account.token!, lines: JSON.parse(recoveryLines) })
        .then(() => setRecoveryError(null))
        .catch(() => setRecoveryError("Could not save your basket for later. Check the rental dates or try again."));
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
  }, [hydrated, account.token, account.me, recoveryLines, syncRecovery]);
  const replace = useCallback((next: CartItem[]) => {
    setItems(next);
    setPromoState(null);
    localStorage.removeItem(PKEY);
    setToast("Your whole kit is ready to review");
  }, []);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        if (Array.isArray(saved)) setItems(saved.map((item: CartItem) => {
          const start = dayMs(item.start), end = dayMs(item.end);
          if (!start || !end || end < start) return item;
          try {
            const days = daysForCartSelection(item.start, item.end, item.pickupTime, item.returnTime);
            return { ...item, days, perDay: Math.round(item.total / days * 100) / 100 };
          } catch { return item; }
        }));
      }
      const referral=new URLSearchParams(window.location.search).get("ref");
      setPromoState(referral&&/^DBC-[A-Z0-9]{14}$/i.test(referral)?referral.toUpperCase():localStorage.getItem(PKEY));
      setMembership(
        restoreMembershipSelection(
          JSON.parse(localStorage.getItem(MKEY) ?? "null"),
        ),
      );
    } catch {}
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (hydrated) localStorage.setItem(KEY, JSON.stringify(items));
  }, [items, hydrated]);

  useEffect(() => {
    if (hydrated && !items.length) setMembership(null);
  }, [hydrated, items.length]);
  useEffect(() => {
    if (!hydrated) return;
    if (membership)
      localStorage.setItem(
        MKEY,
        JSON.stringify({ tier: membership.tier, intro: membership.intro }),
      );
    else localStorage.removeItem(MKEY);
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
    setPromoState(code);
    if (code) localStorage.setItem(PKEY, code);
    else localStorage.removeItem(PKEY);
  }, []);

  const add = useCallback(
    (item: Omit<CartItem, "key">) => {
      const key = `${item.listingId}|${item.start}|${item.days}|${item.offerType ?? ""}|${item.pickupTime??""}|${item.returnTime??""}`;
      const duplicate = latestItems.current.some((p) => p.listingId === item.listingId && p.start === item.start && p.end === item.end && p.pickupTime === item.pickupTime && p.returnTime === item.returnTime && p.offerType === item.offerType);
      setItems((prev) =>
        prev.some((p) => p.listingId === item.listingId && p.start === item.start && p.end === item.end && p.pickupTime === item.pickupTime && p.returnTime === item.returnTime && p.offerType === item.offerType)
          ? prev
          : [...prev, { ...item, key }],
      );
      if (!duplicate) {
        trackAddToCart({
          item_id: item.listingId,
          item_name: item.title,
          price: item.total,
          quantity: 1,
          rental_days: item.days,
        });
      }
      setToast(`${item.title.slice(0, 40)} added to your kit`);
      track({
        type: "add_to_cart",
        path: item.slug,
        listingId: item.listingId,
        title: item.title,
        qty: 1,
        sessionId: getSessionId(),
      }).catch(() => {});
    },
    [track],
  );

  const switchItem = useCallback((key: string, replacement: Omit<CartItem, "key">) => {
    const original = latestItems.current.find(i => i.key === key);
    if (!original || original.start !== replacement.start || original.end !== replacement.end || original.pickupTime!==replacement.pickupTime || original.returnTime!==replacement.returnTime)
      throw Error("Your basket changed. Choose an alternative for the current dates.");
    if (latestItems.current.some(i => i.key !== key && i.listingId === replacement.listingId && i.start === replacement.start && i.end === replacement.end && i.pickupTime===replacement.pickupTime && i.returnTime===replacement.returnTime))
      throw Error("That alternative is already in your basket for these dates.");
    const nextKey = `${replacement.listingId}|${replacement.start}|${replacement.days}||${replacement.pickupTime??""}|${replacement.returnTime??""}`;
    setItems(prev => {
      const original = prev.find(i => i.key === key);
      if (!original || original.start !== replacement.start || original.end !== replacement.end || original.pickupTime!==replacement.pickupTime || original.returnTime!==replacement.returnTime || prev.some(i => i.key !== key && i.listingId === replacement.listingId && i.start === replacement.start && i.end === replacement.end && i.pickupTime===replacement.pickupTime && i.returnTime===replacement.returnTime)) return prev;
      return prev.map(i => i.key === key ? { ...replacement, key: nextKey } : i);
    });
    setMembership(null);
    setToast("Gear switched — your rental dates are unchanged");
  }, []);

  const switchSet = useCallback((expected: string, keys: string[], replacements: Omit<CartItem, "key">[]) => {
    const next = switchCartSet(latestItems.current, expected, keys, replacements.map(i => ({ ...i, key: `${i.listingId}|${i.start}|${i.days}|${crypto.randomUUID()}` })));
    latestItems.current = next;
    setItems(next);
    setToast("Replacement set added — your rental dates are unchanged");
  }, []);
  const duplicateItem = useCallback((key: string) => {
    const original = latestItems.current.find(i => i.key === key);
    if (!original || latestItems.current.length >= 100) return;
    const next = [...latestItems.current, { ...original, key: `${original.listingId}|${original.start}|${original.days}|${crypto.randomUUID()}` }];
    latestItems.current = next; setItems(next);
    setToast("Quantity increased — availability will be checked for the whole kit");
  }, []);

  const addReplacement = useCallback((expected: string, sourceKey: string, replacement: Omit<CartItem, "key">) => {
    const next = addCartReplacement(latestItems.current, expected, sourceKey, { ...replacement, key: `${replacement.listingId}|${replacement.start}|${replacement.days}|${crypto.randomUUID()}` });
    latestItems.current = next; setItems(next);
    setToast("Alternative added — remove the unavailable request when you have chosen your kit");
  }, []);

  const remove = useCallback(
    (key: string) => setItems((prev) => prev.filter((p) => p.key !== key)),
    [],
  );
  const updateDates = useCallback((key: string, start: string, end: string, total: number, pickupTime?: string, returnTime?: string, notice?: string) => {
    const item = items.find(i => i.key === key);
    if (!item) throw Error("This item is no longer in your kit.");
    if (!dayMs(start) || !dayMs(end) || end < start || !Number.isFinite(total) || total < 0) throw Error("Invalid rental dates or price.");
    if (items.some(i => i.key !== key && i.listingId === item.listingId && i.start === start && i.end === end && i.pickupTime===pickupTime && i.returnTime===returnTime && i.offerType === item.offerType)) throw Error("This item is already in your kit for those dates.");
    const days = daysForCartSelection(start, end, pickupTime, returnTime);
    setItems(prev => prev.map(i => i.key === key ? { ...i, key: `${i.listingId}|${start}|${days}|${i.offerType ?? ""}|${pickupTime??""}|${returnTime??""}`, start, end, pickupTime, returnTime, days, total, perDay: Math.round(total / days * 100) / 100 } : i));
    if(start!==item.start||end!==item.end)setMembership(null);
    setToast(notice ?? (start===item.start&&end===item.end?"Collection times saved":"Rental dates and price updated"));
  }, [items]);
  const shiftItemDates = useCallback((key: string, expectedBasketKeys: string[], expected: { start: string; end: string; pickupTime?: string; returnTime?: string }, start: string, end: string, total: number, pickupTime: string, returnTime: string, notice: string) => {
    const current = latestItems.current;
    if (current.length !== expectedBasketKeys.length || current.some((item, index) => item.key !== expectedBasketKeys[index]))
      throw Error("Your basket changed while checking this time. Review the refreshed availability and try again.");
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
  }, []);

  const clear = useCallback(() => {
    setItems([]);
    setMembership(null);
    setPromo(null);
  }, [setPromo]);
  const has = useCallback(
    (listingId: string) => items.some((i) => i.listingId === listingId),
    [items],
  );

  const subtotal = items.reduce((n, i) => n + i.total, 0);
  const eligibleSubtotal = subtotal;
  const depositTotal = items.reduce((n, i) => n + i.deposit, 0);

  return (
    <Ctx.Provider
      value={{
        membership,
        setMembership,
        items: displayedItems,
        add,
        replace,
        updateDates,
        shiftItemDates,
        switchItem,
        switchSet,
        addReplacement,
        duplicateItem,
        recoveryError,
        remove,
        clear,
        has,
        count: items.length,
        subtotal,
        eligibleSubtotal,
        depositTotal,
        promo,
        setPromo,
        isOpen,
        open: () => setOpen(true),
        close: () => setOpen(false),
        toast,
        clearToast: () => setToast(null),
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useCart() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useCart must be used within CartProvider");
  return c;
}
