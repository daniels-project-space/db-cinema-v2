import { action, internalAction, internalMutation, internalQuery } from "./_generated/server";
import { api, internal } from "./_generated/api";
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { normalizeDeliveryPostcode } from "../shared/deliveryPostcode";
import { groupDeliveryItems, TIMED_DELIVERY_PRICING_VERSION, type DeliveryDateGroup } from "../shared/deliveryGroups";
import { normalizeRentalLineTimes } from "../shared/rentalLineTimes";
import { priceScheduledDeliveryGroups } from "../shared/deliveryTripPricing";
import { issueDeliveryPreviewProof } from "../shared/deliveryPreviewProof";
import { accountForToken } from "./lib/rentalChat";
import { bump } from "./rateLimit";

// Delivery-zone pricing starts from the agreed Trafalgar Square collection area.
// These coordinates are a pricing origin, not a promise of a precise meeting pin.
const ORIGIN = { lat: 51.5095, lng: -0.1281 };
const MAX_KM = 30;
const POSTCODE_LOOKUP_TIMEOUT_MS = 4_000;
const POSTCODE_LOOKUP_UNAVAILABLE = "Postcode lookup is temporarily unavailable. Try again or choose pickup.";

// v1 zone × vehicle ONE-WAY bands (£ min/max).
const PRICING: Record<string, [number, number][]> = {
  // index by zone: 0:core 1:central 2:inner 3:mid 4:outer 5:greater
  motorcycle: [[15, 20], [20, 27], [28, 38], [35, 48], [42, 55], [50, 68]],
  car: [[21, 28], [28, 38], [39, 53], [49, 67], [59, 77], [70, 95]],
  van: [[45, 65], [55, 75], [70, 95], [80, 105], [90, 115], [105, 140]],
};
const ZONE_MAX = [3, 5, 10, 15, 20, 30];
// load span per vehicle for interpolating WITHIN the band (light→full)
const LOAD_SPAN: Record<string, [number, number]> = {
  motorcycle: [1, 6],
  car: [3, 16],
  van: [8, 42],
};

function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

export function priceDeliveryLoad(groupSpecs: { sizeScore: number; weightKg: number; itemType: string }[], zoneIdx: number, marginPct: number) {
  if (!groupSpecs.length || !Number.isSafeInteger(zoneIdx) || zoneIdx < 0 || zoneIdx >= ZONE_MAX.length || !Number.isFinite(marginPct) ||
      groupSpecs.some(spec => !Number.isFinite(spec.sizeScore) || spec.sizeScore < 0 || !Number.isFinite(spec.weightKg) || spec.weightKg < 0))
    throw Error("Delivery equipment details need a fresh check.");
  const totalScore = groupSpecs.reduce((n, spec) => n + spec.sizeScore, 0);
  const totalWeight = groupSpecs.reduce((n, spec) => n + spec.weightKg, 0);
  const maxScore = Math.max(1, ...groupSpecs.map(spec => spec.sizeScore));
  const bigItems = groupSpecs.filter(spec => spec.sizeScore >= 4 || spec.weightKg >= 5).length;
  const hasDJ = groupSpecs.some(spec => spec.itemType === "dj-deck");
  const hasSpeaker = groupSpecs.some(spec => spec.itemType === "speaker");
  const vehicle = (hasDJ && hasSpeaker) || bigItems >= 2 || totalWeight > 20 || totalScore >= 10 ? "van"
    : maxScore <= 2 && bigItems === 0 && totalWeight <= 8 && groupSpecs.length <= 3 ? "motorcycle" : "car";
  const vehicleLabel = vehicle === "van" ? "Large van" : vehicle === "car" ? "Small car courier" : "Motorcycle courier";
  const [lo, hi] = PRICING[vehicle][zoneIdx];
  const load = totalScore + totalWeight * 0.25;
  const [ls, le] = LOAD_SPAN[vehicle];
  const oneWay = Math.round(lo + (hi - lo) * clamp01((load - ls) / (le - ls)));
  const margin = 1 + marginPct / 100;
  return { oneWay, oneWayFee: Math.round(oneWay * margin), roundTripFee: Math.round(oneWay * 2 * margin), vehicle, vehicleLabel, load: Math.round(load) };
}

export const specsFor = internalQuery({
  args: { ids: v.array(v.id("listings")) },
  handler: async (ctx, { ids }) => {
    const out = [];
    for (const id of ids) {
      const l = await ctx.db.get(id);
      if (l)
        out.push({
          listingId: l._id,
          sizeScore: l.sizeScore ?? 2,
          weightKg: l.weightKg ?? 1,
          itemType: l.itemType ?? "accessory",
        });
    }
    return out;
  },
});

const deliveryArgs = {
  postcode: v.string(),
  groups: v.array(v.object({
    start: v.number(),
    end: v.number(),
    listingIds: v.array(v.id("listings")),
    itemClocks: v.optional(v.array(v.object({ pickupTime: v.optional(v.string()), returnTime: v.optional(v.string()) }))),
  })),
  deliveryLegs: v.optional(v.union(v.literal("one_way"), v.literal("round_trip"))),
};

async function quoteDelivery(
    ctx: any,
    { postcode, groups, deliveryLegs = "round_trip" }: { postcode: string; groups: DeliveryDateGroup<Id<"listings">, number>[]; deliveryLegs?: "one_way" | "round_trip" },
    overrides: {groupIndex:number;itemIndex:number;sizeScore:number;weightKg:number;itemType:string}[] = [],
  ): Promise<
    | { ok: true; fee: number; deliveryLegs: "one_way" | "round_trip"; pricingVersion?: typeof TIMED_DELIVERY_PRICING_VERSION; oneWay: number; vehicle: string; vehicleLabel: string; km: number; load: number; isLondon: boolean; pricingSettings: {marginPct:number;maxKm:number}; groups: Array<{ start: number; end: number; fee: number; oneWayFee: number; roundTripFee: number; oneWay: number; vehicle: string; vehicleLabel: string; km: number; load: number }> }
    | { ok: false; reason: string; retryable?: true }
  > {
    if (!groups.length || groups.length > 100 || groups.reduce((total,group)=>total+group.listingIds.length,0)>100 || groups.some(group => !group.listingIds.length || !Number.isSafeInteger(group.start) || !Number.isSafeInteger(group.end) || group.end < group.start || (group.itemClocks && group.itemClocks.length !== group.listingIds.length)))
      return { ok: false, reason: "Add valid rental dates and equipment before quoting delivery." };
    const pc = normalizeDeliveryPostcode(postcode);
    if (!pc) return { ok: false, reason: "Enter a full UK postcode" };
    let res: any;
    try {
      const r = await fetch(`https://api.postcodes.io/postcodes/${encodeURIComponent(pc)}`, { signal: AbortSignal.timeout(POSTCODE_LOOKUP_TIMEOUT_MS) });
      if (r.status === 404) return { ok: false, reason: "We couldn't find that postcode" };
      if (!r.ok) return { ok: false, reason: POSTCODE_LOOKUP_UNAVAILABLE, retryable: true };
      res = (await r.json())?.result;
    } catch {
      return { ok: false, reason: POSTCODE_LOOKUP_UNAVAILABLE, retryable: true };
    }
    if (typeof res?.latitude !== "number" || !Number.isFinite(res.latitude) || Math.abs(res.latitude) > 90 ||
        typeof res?.longitude !== "number" || !Number.isFinite(res.longitude) || Math.abs(res.longitude) > 180)
      return { ok: false, reason: "We couldn't find that postcode" };

    const cfg: any = await ctx.runQuery(api.settings.get, {});
    const maxKm = cfg.deliveryMaxKm ?? MAX_KM;
    const km = haversineKm(ORIGIN, { lat: res.latitude, lng: res.longitude });
    if (km > maxKm)
      return {
        ok: false,
        reason: `That's ~${Math.round(km)}km from us — beyond our ${maxKm}km delivery range. Please choose pickup.`,
      };

    const ids = [...new Set(groups.flatMap(group => group.listingIds))];
    const specs: any[] = await ctx.runQuery(internal.delivery.specsFor, { ids });
    const specsById = new Map(specs.map(spec => [String(spec.listingId), spec]));
    if (specsById.size !== ids.length) return { ok: false, reason: "We couldn't calculate delivery for every item. Please refresh your basket." };
    const zoneIdx = ZONE_MAX.findIndex((m) => km <= m);
    if (zoneIdx < 0) return { ok: false, reason: "Delivery is outside the available pricing zones. Please choose pickup." };

    if (overrides.length > 100 || overrides.some(row => !Number.isSafeInteger(row.groupIndex) || !Number.isSafeInteger(row.itemIndex) || row.groupIndex < 0 || row.itemIndex < 0 || row.groupIndex >= groups.length || row.itemIndex >= groups[row.groupIndex].listingIds.length) ||
        new Set(overrides.map(row => `${row.groupIndex}:${row.itemIndex}`)).size !== overrides.length)
      return { ok: false, reason: "Delivery equipment details need a fresh check." };
    const marginPct = cfg.deliveryMarginPct ?? 10;
    const specsByPosition = groups.map((group, groupIndex) => group.listingIds.map((id, itemIndex) =>
      overrides.find(row => row.groupIndex === groupIndex && row.itemIndex === itemIndex) ?? specsById.get(String(id))!));
    let timedPrices: ReturnType<typeof priceScheduledDeliveryGroups<ReturnType<typeof priceDeliveryLoad>>>;
    try {
      timedPrices = priceScheduledDeliveryGroups(groups, cargo =>
        priceDeliveryLoad(cargo.map(line => specsByPosition[line.groupIndex][line.itemIndex]), zoneIdx, marginPct));
    } catch {
      return { ok: false, reason: "Check the pickup and return times before quoting delivery." };
    }
    const pricedGroups = groups.map((group, groupIndex) => {
      const {oneWay, oneWayFee, roundTripFee, vehicle, vehicleLabel, load} = timedPrices?.[groupIndex] ??
        priceDeliveryLoad(specsByPosition[groupIndex], zoneIdx, marginPct);
      const fee = deliveryLegs === "one_way" ? oneWayFee : roundTripFee;
      return { start: group.start, end: group.end, fee, oneWayFee, roundTripFee, oneWay, vehicle, vehicleLabel, km: Math.round(km * 10) / 10, load };
    });
    const first = pricedGroups[0];
    return {
      ok: true,
      fee: pricedGroups.reduce((total, group) => total + group.fee, 0),
      deliveryLegs,
      ...(timedPrices ? { pricingVersion: TIMED_DELIVERY_PRICING_VERSION } : {}),
      oneWay: first.oneWay,
      vehicle: first.vehicle,
      vehicleLabel: first.vehicleLabel,
      isLondon: res.region === "London",
      pricingSettings: { marginPct, maxKm },
      km: first.km,
      load: first.load,
      groups: pricedGroups,
    };
}

export const quote = action({
  args: deliveryArgs,
  handler: async (ctx, args) => {
    const quote = await quoteDelivery(ctx, args);
    const secret = process.env.DELIVERY_PREVIEW_SECRET;
    if (!quote.ok || !secret || secret.length < 32) return quote;
    const postcode = normalizeDeliveryPostcode(args.postcode);
    if (!postcode) return quote;
    try {
      const previewProof = await issueDeliveryPreviewProof(secret, { postcode, groups:args.groups.map(group=>({
        start:group.start,end:group.end,listingIds:group.listingIds.map(String),
        ...(group.itemClocks ? {itemClocks:group.itemClocks.map(clock=>({
          ...(clock.pickupTime ? {pickupTime:clock.pickupTime} : {}),
          ...(clock.returnTime ? {returnTime:clock.returnTime} : {}),
        }))} : {}),
      })), pricedGroups:quote.groups.map(group=>({start:group.start,end:group.end,oneWayFee:group.oneWayFee,roundTripFee:group.roundTripFee})), isLondon:quote.isLondon, issuedAt:Date.now() });
      return {...quote,previewProof};
    } catch { return quote; }
  },
});

export const allowBenefitPreview = internalMutation({
  args:{token:v.string()},
  handler:async(ctx,{token})=>{
    const account=await accountForToken(ctx,token,true);
    return !!account && (await bump(ctx,`delivery-benefit-preview:${account._id}`,20,60_000)).allowed;
  },
});

export const quoteReplacement = action({
  args: { postcode: v.string(), deliveryLegs: v.optional(v.union(v.literal("one_way"), v.literal("round_trip"))), deliveryPricingVersion: v.optional(v.literal(TIMED_DELIVERY_PRICING_VERSION)), items: v.array(v.object({ listingId: v.id("listings"), start: v.number(), end: v.number(), pickupTime: v.optional(v.string()), returnTime: v.optional(v.string()), componentReplacementOptionId: v.optional(v.string()) })) },
  handler: async (ctx, { postcode, deliveryLegs, deliveryPricingVersion, items: basket }) => {
    if (process.env.COMPONENT_REPLACEMENT_CUSTOMER_QUOTES_ENABLED !== "true") throw Error("Replacement delivery quotes are unavailable.");
    if (!basket.length || basket.length > 100) throw Error("The basket needs a fresh check.");
    const items = normalizeRentalLineTimes(basket, {});
    const indexes = items.flatMap((item, index) => item.componentReplacementOptionId ? [index] : []);
    if (indexes.length !== 1) throw Error("Choose one replacement for this quote.");
    const index = indexes[0], line = items[index];
    const selection = await ctx.runQuery((internal as any).componentReplacementPreview.resolveOption, { listingId: line.listingId, optionId: line.componentReplacementOptionId! });
    const resolved: any = await ctx.runQuery((internal as any).componentReplacementPreview.resolveForPricing, {
      listingId: line.listingId, ...selection, start: line.start, end: line.end, quantity: 1,
      ...(line.pickupTime ? { pickupTime: line.pickupTime } : {}), ...(line.returnTime ? { returnTime: line.returnTime } : {}),
      otherItems: items.filter((_, otherIndex) => otherIndex !== index).map(item => ({ listingId: item.listingId, start: item.start, end: item.end, qty: 1, ...(item.pickupTime ? { pickupTime: item.pickupTime } : {}), ...(item.returnTime ? { returnTime: item.returnTime } : {}) })),
    });
    if (!resolved?.kitStockAvailable || !resolved.providedBasketStockAvailable || !resolved.deliverySpec) throw Error("The changed kit needs a fresh delivery and stock check.");
    const groups = groupDeliveryItems(items, deliveryPricingVersion === TIMED_DELIVERY_PRICING_VERSION);
    const groupIndex = groups.findIndex(group => group.start === line.start && group.end === line.end);
    const itemIndex = items.slice(0, index).filter(item => item.start === line.start && item.end === line.end).length;
    if (groupIndex < 0) throw Error("The changed kit needs a fresh delivery check.");
    return quoteDelivery(ctx, { postcode, groups, deliveryLegs }, [{ groupIndex, itemIndex, ...resolved.deliverySpec }]);
  },
});

export const quoteResolved = internalAction({
  args: { ...deliveryArgs, overrides: v.array(v.object({ groupIndex: v.number(), itemIndex: v.number(), sizeScore: v.number(), weightKg: v.number(), itemType: v.string() })) },
  handler: (ctx, { overrides, ...args }) => quoteDelivery(ctx, args, overrides),
});
