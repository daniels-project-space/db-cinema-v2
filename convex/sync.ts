import { renterError } from "../shared/renterErrors";
import { validPairedProjection } from "./lib/pairedStockProjection";
import { calendarStockRequest, stockRequest, validateCalendarStockRequest, validateCartStockItems } from "./lib/stockRequest";
import { action, internalAction, internalMutation, internalQuery, mutation } from "./_generated/server";
import { internalMutation as fencedInternalMutation, mutation as fencedMutation } from "./fencedMutations";
import { internal, api } from "./_generated/api";
import { v, ConvexError } from "convex/values";
import { deriveItemType, deriveSpecs, DELIVERY_BY_TYPE, categoryFor, isGenuineBundle } from "./lib/taxonomy";
import { assertAdmin } from "./adminAuth";
import { automaticMarketingFields, conflictsWithCurrentManagerTag } from "./lib/marketingInventory";
import { inventoryCapacity } from "./lib/inventoryCapacity";
import { CART_STOCK_SYNC_MAX_AGE_MS, hasCurrentStockGeneration, isSharedStockSnapshotFresh, isSharedStockSyncFresh, sharedStockGenerationEnabled } from "./lib/shared_stock_sync";
import { bumpCatalogRevision } from "./lib/catalogRevision";
import { reapplyAdminCatalogOverrides } from "./lib/adminCatalogOverride";
import { applyWebsitePriceFactors, websitePriceFactorsForPolicy, WEBSITE_PRICE_POLICY_VERSION } from "./lib/websitePricing";
import { componentReplacementEvidenceValidator, validatedComponentReplacementEvidence } from "./lib/componentReplacementEvidence";
import { readStockQuarantine, stockQuarantineEnabled } from "./lib/sharedStockQuarantine";
import { readSharedStockState } from "./lib/shared_stock_sync";
import type { ActionCtx } from "./_generated/server";
import type { FunctionArgs, FunctionReturnType } from "convex/server";

/**
 * Canonical camera-MODEL identity for inventory reconciliation against the rental
 * manager. Disambiguates look-alikes (fx3 ≠ fx30, a7iii ≠ a7iv, a7 ≠ a7r) so a
 * catalogue listing for a body the shop doesn't physically own (per RMv2 items)
 * can be flagged as a phantom. Returns null when no camera model is recognised.
 */
function camModel(s: string): string | null {
  let t = " " + String(s || "").toLowerCase().replace(/cannon/g, "canon") + " ";
  t = t.replace(/[^a-z0-9]+/g, " ");
  if (/\bvenice\b/.test(t)) return "venice";
  if (/\balexa\b|\bamira\b/.test(t)) return "alexa";
  if (/\bfx ?30\b/.test(t)) return "fx30";
  if (/\bfx ?3\b/.test(t)) return "fx3";
  if (/\bfx ?6\b/.test(t)) return "fx6";
  if (/\bfx ?9\b/.test(t)) return "fx9";
  if (/\ba7s ?(iii|3)\b/.test(t)) return "a7siii";
  if (/\ba7s ?(ii|2)\b/.test(t)) return "a7sii";
  if (/\ba7 ?r\b|\ba7r\b/.test(t)) return "a7r"; // any A7R (not owned)
  if (/\ba7 ?(iv|4)\b/.test(t) || /\ba7iv\b/.test(t)) return "a7iv";
  if (/\ba7 ?(iii|3)\b/.test(t)) return "a7iii";
  if (/\ba7 ?(v|5)\b/.test(t)) return "a7v";
  if (/\ba7 ?(ii|2)\b/.test(t)) return "a7ii";
  if (/\ba6\d00\b/.test(t)) return "a6x00";
  if (/\ba1\b/.test(t)) return "a1";
  if (/\ba9\b/.test(t)) return "a9";
  if (/\bc ?70\b/.test(t)) return "c70";
  if (/\bc ?(100|200|300|500)\b/.test(t)) return "c-cine";
  if (/\br5c\b/.test(t)) return "r5c";
  if (/\br ?5\b/.test(t)) return "r5";
  if (/\br ?6\b/.test(t)) return "r6";
  if (/komodo/.test(t)) return "komodo";
  if (/raptor|\bred ?(helium|gemini|monstro|raven|v ?raptor)/.test(t)) return "red-other";
  if (/bmpcc ?4k|pocket ?4k|bmpcc4k/.test(t)) return "bmpcc4k"; // 4K (shop owns the 6K, not 4K)
  if (/bmpcc|pocket cinema|6k ?pro|6k ?g2/.test(t)) return "bmpcc";
  if (/\bs5\b|s5 ?ii|s1h|\bgh ?[567]\b/.test(t)) return "s5";
  if (/x100|\bx-?t\d\b/.test(t)) return "x100";
  if (/osmo|gopro|hero|insta ?360|action/.test(t)) return "actioncam";
  if (/ronin 4d/.test(t)) return "ronin4d";
  if (/mavic ?4|air ?4/.test(t)) return "drone-new"; // newer drones not in the owned list
  if (/inspire|mavic|air ?3|mini ?4|avata|\bdrone\b|fpv|\bneo\b/.test(t)) return "drone";
  return null;
}

/** Rental Manager is the stock/catalogue source. Server credentials are sent
 * only to its configured Convex site endpoint, never to anonymous public queries.
 * Sync owns sourceImages; accepted R2 imagery remains untouched. */
const ACCOUNT = "dbcinema";

const CATALOG_FINGERPRINT_KEY = "catalog-payload-v12-exact-duration-pricing";

async function rmv2Query(path: string, args: Record<string, unknown>): Promise<any[]>;
async function rmv2Query(path: string, args: Record<string, unknown>, fingerprint: string | undefined): Promise<any[] | { unchanged: true }>;
async function rmv2Query(path: string, args: Record<string, unknown>, fingerprint?: string): Promise<any[] | { unchanged: true }> {
  const configured = process.env.RMV2_WEBHOOK_URL;
  const secret = process.env.RMV2_WEBHOOK_SECRET;
  if (!configured || !secret) throw Error("Rental Manager inventory connection is not configured");
  let base: URL;
  try { base = new URL(configured); } catch { throw Error("Invalid Rental Manager inventory connection"); }
  if (base.protocol !== "https:" || !/^[a-z0-9-]+\.convex\.site$/.test(base.hostname) ||
      base.username || base.password || base.port || base.search || base.hash || base.pathname !== "/dbcinema/booking-sync")
    throw Error("Invalid Rental Manager inventory connection");
  const res = await fetch(new URL("/dbcinema/storefront-read", base).href, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(20000),
    headers: { "content-type": "application/json", "x-dbcinema-sync-token": secret },
    body: JSON.stringify(fingerprint ? { path, args, fingerprint } : { path, args }),
  });
  if (!res.ok) throw Error(`Rental Manager inventory read rejected (HTTP ${res.status})`);
  const json = await res.json();
  if (fingerprint && json?.unchanged === true) {
    if ((json.protocolVersion !== undefined && json.protocolVersion !== 1) || (json.path !== undefined && json.path !== path) || (json.status !== undefined && json.status !== "success"))
      throw Error("Invalid Rental Manager inventory receipt");
    return { unchanged: true };
  }
  if (json.protocolVersion !== 1 || json.status !== "success" || json.path !== path || !Array.isArray(json.value))
    throw Error("Invalid Rental Manager inventory receipt");
  return json.value;
}

// Category is derived from the HERO item (deriveItemType → CATEGORY_OF) via
// taxonomy.categoryFor — the single source of truth. The old hand-rolled regex
// (which dumped every camera *kit* into "Packages") is gone: a camera kit now
// lives in Cameras, a lens set in Lenses, and only GENUINE cross-department
// bundles land in Packages (see taxonomy.isGenuineBundle).

const cleanTitle = (name: string) => name.replace(/\s+/g, " ").trim();
// Title-derived specs as a clean object (drops nulls) — written on INSERT so new
// inventory gets mount/tier/lensClass automatically (was migration-only; D1 fix).
function cleanSpecs(title: string, itemType: string): any {
  const sp: any = deriveSpecs(title, itemType as any);
  const c: any = { includesLens: sp.includesLens };
  if (sp.mount) c.mount = sp.mount;
  if (sp.filterThreadMm) c.filterThreadMm = sp.filterThreadMm;
  if (sp.batteryType) c.batteryType = sp.batteryType;
  if (sp.lensFocal) c.lensFocal = sp.lensFocal;
  if (sp.tier) c.tier = sp.tier;
  if (sp.lensClass) c.lensClass = sp.lensClass;
  if (sp.hasAutofocus !== null && sp.hasAutofocus !== undefined) c.hasAutofocus = sp.hasAutofocus;
  if (sp.coverage) c.coverage = sp.coverage;
  return c;
}
const slugify = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

type RawProduct = {
  productId: number;
  copySourceFingerprint?: string;
  name?: string;
  isPublished?: boolean;
  isMarketingOnly?: boolean;
  marketingOnlyMode?: "automatic" | "manual";
  marketingOnlyUpdatedAt?: number;
  valuation?: number;
  minimumRentalDays?: number;
  prices?: { days?: number; pricePerDay?: number; price?: number }[];
  images?: { fullSizeUrl?: string; thumbnailUrl?: string }[];
  unavailableDates?: unknown[];
  listings?: { slug?: string; publicUrl?: string }[];
  masterItemId?: string;
  stockMapping?: {version:number;complete:boolean;owned:boolean|null;components:{masterItemId:string;name:string;qty:number;quantityOwned:number;active:boolean;replacementCost:number}[];inventoryFacts?:{version:1;contents:string[];optionalContents:string[];reviewRequired:boolean;owned:boolean|null}};
  componentReplacementEvidence?: unknown;
};

export const storefrontFingerprint = internalQuery({
  args: {},
  handler: async (ctx) => {
    const state = await ctx.db.query("rmv2_sync_state").withIndex("by_key", (q) => q.eq("key", CATALOG_FINGERPRINT_KEY)).first();
    return typeof state?.cursor === "string" ? state.cursor : null;
  },
});

export const syncFromRmv2 = internalAction({
  args: {},
  handler: async (ctx): Promise<{ listings: number; units: number }> => {
    const storedFingerprint = await ctx.runQuery(internal.sync.storefrontFingerprint, {});
    const previousFingerprint = typeof storedFingerprint === "string" ? storedFingerprint : undefined;
    const receipt = await rmv2Query("hygglo_products:catalogueForStorefront", {
      accountSlug: ACCOUNT,
    }, previousFingerprint);
    if (!Array.isArray(receipt)) return { listings: 0, units: 0 };
    const products: RawProduct[] = receipt;
    // Keep priced offerings browsable, including marketing-only demand items.
    // Physical quantities come exclusively from valid, active owned master
    // records; listing titles and manual marketing exemptions create no stock.
    const live = products.filter(
      (p) => p.name && (p.prices ?? []).some((x) => (x.pricePerDay ?? x.price ?? 0) > 0),
    );

    const payload = live.map((p) => {
      if (typeof p.isMarketingOnly !== "boolean" ||
          (p.marketingOnlyMode !== "automatic" && p.marketingOnlyMode !== "manual") ||
          !Number.isSafeInteger(p.marketingOnlyUpdatedAt) || (p.marketingOnlyUpdatedAt ?? -1) < 0)
        throw Error("Rental Manager catalogue lacks the verified marketing-only tag state");
      if (!/^v1:[a-f0-9]{64}$/.test(p.copySourceFingerprint??""))
        throw Error("Rental Manager catalogue lacks verified seller-copy identity");
      const mapping = p.stockMapping;
      if (!mapping || mapping.version !== 1 || typeof mapping.complete !== "boolean" ||
          !(mapping.owned === null || typeof mapping.owned === "boolean") || !Array.isArray(mapping.components))
        throw Error("Rental Manager catalogue lacks verified component mapping");
      const prices = p.prices ?? [];
      const pick = (d: number) => {
        const row = prices.find((x) => x.days === d);
        return row?.pricePerDay ?? row?.price;
      };
      const daily = pick(1) ?? prices[0]?.pricePerDay ?? 0;
      const sourceImages = (p.images ?? [])
        .map((i) => i.fullSizeUrl ?? i.thumbnailUrl)
        .filter((u): u is string => !!u);
      const firstListing = (p.listings ?? [])[0];
      const title = cleanTitle(p.name!);
      const unavailable = (p.unavailableDates ?? []).map((d) =>
        typeof d === "string" ? d : JSON.stringify(d),
      );
      const componentReplacementEvidence = validatedComponentReplacementEvidence(p.componentReplacementEvidence, mapping.components);
      const itemType = deriveItemType(title);
      const spec = DELIVERY_BY_TYPE[itemType];
      return {
        hyggloProductId: p.productId,
        copySourceFingerprint: p.copySourceFingerprint,
        stockComponents: mapping.components,
        ...(componentReplacementEvidence ? { componentReplacementEvidence } : {}),
        ...(mapping.inventoryFacts?{inventoryFacts:mapping.inventoryFacts}:{}),
        stockMappingStatus: mapping.complete && mapping.owned === true && mapping.components.length > 0 ? "complete" as const : mapping.owned === false ? "not_owned" as const : "incomplete" as const,
        marketingOnly: p.isMarketingOnly,
        marketingOnlyMode: p.marketingOnlyMode,
        marketingOnlyUpdatedAt: p.marketingOnlyUpdatedAt,
        slug: `${slugify(title)}-${p.productId}`,
        title,
        category: categoryFor(title),
        itemType,
        specs: cleanSpecs(title, itemType),
        sizeScore: spec.sizeScore,
        weightKg: spec.weightKg,
        sourceImages,
        pricing: {
          daily,
          day3: pick(3),
          day7: pick(7),
          day14: pick(14),
          day30: pick(30),
        },
        depositAmount: p.valuation ?? 0,
        minimumRentalDays: p.minimumRentalDays ?? 1,
        hyggloListingSlug: firstListing?.slug,
        publicUrl: firstListing?.publicUrl,
        unavailableDates: unavailable,
      };
    });

    const encoded = new TextEncoder().encode(JSON.stringify(payload));
    const digest = await crypto.subtle.digest("SHA-256", encoded);
    const fingerprint = Array.from(
      new Uint8Array(digest),
      (b) => b.toString(16).padStart(2, "0"),
    ).join("");
    return await ctx.runMutation(internal.sync.applyCatalog, { items: payload, fingerprint });
  },
});

export const applyCatalog = fencedInternalMutation({
  args: {
    fingerprint: v.optional(v.string()),
    items: v.array(
      v.object({
        hyggloProductId: v.number(),
        copySourceFingerprint: v.optional(v.string()),
        inventoryFacts: v.optional(v.object({version:v.literal(1),contents:v.array(v.string()),optionalContents:v.array(v.string()),reviewRequired:v.boolean(),owned:v.union(v.boolean(),v.null())})),
        stockMappingStatus: v.union(v.literal("complete"),v.literal("incomplete"),v.literal("not_owned")),
        stockComponents: v.array(v.object({masterItemId:v.string(),name:v.string(),qty:v.number(),quantityOwned:v.number(),active:v.boolean(),replacementCost:v.number()})),
        componentReplacementEvidence: v.optional(componentReplacementEvidenceValidator),
        marketingOnly: v.optional(v.boolean()),
        marketingOnlyMode: v.optional(v.union(v.literal("automatic"),v.literal("manual"))),
        marketingOnlyUpdatedAt: v.optional(v.number()),
        slug: v.string(),
        title: v.string(),
        category: v.string(),
        itemType: v.string(),
        specs: v.optional(v.any()),
        sizeScore: v.number(),
        weightKg: v.number(),
        sourceImages: v.array(v.string()),
        pricing: v.object({
          daily: v.number(),
          day3: v.optional(v.number()),
          day7: v.optional(v.number()),
          day14: v.optional(v.number()),
          day30: v.optional(v.number()),
        }),
        depositAmount: v.number(),
        minimumRentalDays: v.number(),
        hyggloListingSlug: v.optional(v.string()),
        publicUrl: v.optional(v.string()),
        unavailableDates: v.array(v.string()),
      }),
    ),
  },
  handler: async (ctx, { items, fingerprint }) => {
    const stateKey = CATALOG_FINGERPRINT_KEY;
    const state = fingerprint
      ? await ctx.db
          .query("rmv2_sync_state")
          .withIndex("by_key", (q) => q.eq("key", stateKey))
          .first()
      : null;
    if (fingerprint && state?.cursor === fingerprint) {
      return { listings: 0, units: 0, deactivated: 0, skipped: true };
    }
    // Validate the complete source batch before mutating any stock. Listing
    // contents describe demand, never evidence that we own that many units.
    for (const item of items) {
      if (item.copySourceFingerprint!==undefined&&!/^v1:[a-f0-9]{64}$/.test(item.copySourceFingerprint))throw Error("Invalid seller-copy identity");
      if (!Array.isArray(item.stockComponents) || !["complete","incomplete","not_owned"].includes(item.stockMappingStatus))
        throw Error("Incomplete source stock mapping contract");
      const seen = new Set<string>();
      for (const component of item.stockComponents) {
        if (!component.masterItemId.trim() || !component.name.trim() || seen.has(component.masterItemId) ||
            !Number.isSafeInteger(component.qty) || component.qty < 1 ||
            !Number.isSafeInteger(component.quantityOwned) || component.quantityOwned < 0 ||
            !Number.isFinite(component.replacementCost) || component.replacementCost < 0)
          throw Error("Invalid source component mapping");
        seen.add(component.masterItemId);
      }
      if (item.stockMappingStatus === "complete" && !item.stockComponents.length)
        throw Error("A complete stock mapping requires physical components");
    }
    const physical = new Map<string,string>();
    const physicalFacts = new Map<string, { name: string; quantityOwned: number; active: boolean; replacementCost: number }>();
    for (const item of items) for (const component of item.stockComponents ?? []) {
      const value = JSON.stringify([component.name,component.quantityOwned,component.active,component.replacementCost]);
      if (physical.has(component.masterItemId) && physical.get(component.masterItemId) !== value)
        throw Error("Conflicting source physical pool records");
      physical.set(component.masterItemId,value);
      physicalFacts.set(component.masterItemId, component);
    }
    let unitCount = 0;
    let listingCount = 0;
    const unitCache = new Map<string, string>();
    type ReviewedPool = { masterItemId: string; name: string; quantityOwned: number; replacementCost: number };
    const reviewedPools = new Map<string, ReviewedPool | null>();
    const reviewedEvidence = new Map<number, NonNullable<ReturnType<typeof validatedComponentReplacementEvidence>>>();
    const eligibleReviewedPoolIds = new Set<string>();
    for (const item of items) {
      const evidence = validatedComponentReplacementEvidence(item.componentReplacementEvidence, item.stockComponents);
      if (!evidence) continue;
      const rules = evidence.reviewedSubstitutions.filter(rule => {
        const inventory = rule.replacementInventory;
        const physical = physicalFacts.get(inventory.masterItemId);
        // A reviewed substitute may also be a normal catalogue component.
        // Its evidence must agree with that authoritative physical pool.
        if (physical && (physical.active !== inventory.active || physical.quantityOwned !== inventory.quantityOwned ||
            physical.replacementCost !== inventory.replacementCost ||
            (inventory.name !== undefined && physical.name !== inventory.name))) return false;
        return !inventory.name || item.copySourceFingerprint && item.marketingOnly === false &&
          (item.stockMappingStatus === "complete" || rule.declaredMissingOriginal);
      });
      if (!rules.length) continue;
      reviewedEvidence.set(item.hyggloProductId, { ...evidence, reviewedSubstitutions: rules });
      for (const { replacementInventory } of rules) {
        const { masterItemId, name, quantityOwned, replacementCost } = replacementInventory;
        if (!name || physical.has(masterItemId)) continue;
        const prior = reviewedPools.get(masterItemId);
        if (!reviewedPools.has(masterItemId)) reviewedPools.set(masterItemId, { masterItemId, name, quantityOwned, replacementCost });
        else if (prior && (prior.name !== name || prior.quantityOwned !== quantityOwned || prior.replacementCost !== replacementCost)) reviewedPools.set(masterItemId, null);
      }
    }
    // Once shared stock is established it owns physical capacity. A slower
    // catalogue response may update descriptions/BOM, never restore old stock.
    const sharedStock = await readSharedStockState(ctx);
    let stockMappingChanged = false;

    async function ensureUnit(
      key: string,
      sku: string,
      name: string,
      qty: number,
      replacementCost: number,
      rmv2ItemId: string | undefined,
      hyggloProductId: number | undefined,
      active = true,
      reviewedOnly = false,
    ): Promise<string> {
      if (unitCache.has(key)) return unitCache.get(key)!;
      const [managerMatches, skuMatches] = await Promise.all([
        rmv2ItemId
          ? ctx.db.query("inventory_units").withIndex("by_rmv2ItemId", (q: any) => q.eq("rmv2ItemId", rmv2ItemId)).take(2)
          : Promise.resolve([]),
        ctx.db.query("inventory_units").withIndex("by_sku", (q: any) => q.eq("sku", sku)).take(2),
      ]);
      if (managerMatches.length > 1) throw Error(`RMv2 item ID ${rmv2ItemId} is not unique across inventory units`);
      if (skuMatches.length > 1) throw Error(`Inventory SKU ${sku} is not unique`);
      const byManagerId = managerMatches[0];
      const bySku = skuMatches[0];
      if (byManagerId && bySku && byManagerId._id !== bySku._id)
        throw Error(`RMv2 item ID ${rmv2ItemId} and inventory SKU ${sku} map to different physical units`);
      if (bySku?.rmv2ItemId && rmv2ItemId && bySku.rmv2ItemId !== rmv2ItemId)
        throw Error(`Inventory SKU ${sku} already belongs to RMv2 item ID ${bySku.rmv2ItemId}`);
      // The manager's stable item ID is authoritative. Reuse its one existing
      // local pool even if a legacy/custom SKU differs; never create a second
      // physical unit for the same owner record.
      const existing = byManagerId ?? bySku;
      let id: string;
      if (existing) {
        const awaitingSharedCapacity = !!sharedStock && !!rmv2ItemId && existing.rmv2ItemId !== rmv2ItemId;
        stockMappingChanged ||= awaitingSharedCapacity;
        await ctx.db.patch(existing._id, {
          name,
          quantityOwned: awaitingSharedCapacity ? 0 : sharedStock || reviewedOnly ? existing.quantityOwned : qty,
          replacementCost,
          rmv2ItemId,
          ...(reviewedOnly ? {} : { hyggloProductId, reviewedSubstituteOnly: undefined }),
          active: awaitingSharedCapacity ? false : sharedStock || reviewedOnly ? existing.active : active,
        });
        id = existing._id;
      } else {
        stockMappingChanged ||= !!sharedStock && !!rmv2ItemId;
        id = await ctx.db.insert("inventory_units", {
          sku,
          name,
          quantityOwned: sharedStock || reviewedOnly ? 0 : qty,
          replacementCost,
          rmv2ItemId,
          ...(reviewedOnly ? { reviewedSubstituteOnly: true as const } : {}),
          ...(hyggloProductId === undefined ? {} : { hyggloProductId }),
          active: sharedStock || reviewedOnly ? false : active,
        });
        unitCount++;
      }
      unitCache.set(key, id);
      return id;
    }

    const liveListingIds = new Set<string>();
    const seenProductIds = new Set<number>();
    const seenSlugs = new Set<string>();
    for (const it of items) {
      if (seenProductIds.has(it.hyggloProductId) || seenSlugs.has(it.slug)) throw Error("Duplicate source listing identity");
      seenProductIds.add(it.hyggloProductId);
      seenSlugs.add(it.slug);
      const slugMatches = await ctx.db
        .query("listings")
        .withIndex("by_slug", (q) => q.eq("slug", it.slug))
        .take(2);
      if (slugMatches.length > 1) throw Error("Ambiguous source listing slug");
      const slugMatch = slugMatches[0];
      if (slugMatch && slugMatch.hyggloProductId !== it.hyggloProductId) throw Error("Source listing slug belongs to another product");
      const matching = await ctx.db.query("listings")
        .withIndex("by_hyggloProductId", q => q.eq("hyggloProductId", it.hyggloProductId)).take(11);
      const activeMatches = matching.filter(row => row.active);
      if (matching.length > 10 || activeMatches.length > 1) throw Error("Ambiguous source listing identity");
      const existing = activeMatches[0] ?? slugMatch ?? (matching.length === 1 ? matching[0] : null);
      if (!existing && matching.length > 1) throw Error("Ambiguous archived source listing identity");
      const sourceTag = typeof it.marketingOnly === "boolean" && it.marketingOnlyMode && it.marketingOnlyUpdatedAt !== undefined
        ? { marketingOnly: it.marketingOnly, marketingOnlyMode: it.marketingOnlyMode, marketingOnlyUpdatedAt: it.marketingOnlyUpdatedAt }
        : undefined;
      // A stale tag and its mapping came from the same Manager read. Keep
      // the entire current offer until a fresh read can update both together.
      if (existing && sourceTag && conflictsWithCurrentManagerTag(existing, sourceTag)) {
        liveListingIds.add(String(existing._id));
        continue;
      }
      const components: {inventoryUnitId:any;qty:number}[] = [];
      for (const component of it.stockComponents) {
        const unitId = await ensureUnit(component.masterItemId, `mi-${component.masterItemId}`,
          component.name, component.quantityOwned, component.replacementCost,
          component.masterItemId, it.hyggloProductId, component.active);
        components.push({inventoryUnitId:unitId,qty:component.qty});
      }
      const importedReview = reviewedEvidence.get(it.hyggloProductId);
      const substitutions = importedReview?.reviewedSubstitutions.filter(rule => reviewedPools.get(rule.replacementMasterItemId) !== null) ?? [];
      const componentReplacementEvidence = importedReview && substitutions.length
        ? { ...importedReview, reviewedSubstitutions: substitutions }
        : undefined;
      if (!existing?.suppressed) for (const { replacementInventory } of substitutions) {
        if (replacementInventory.name) eligibleReviewedPoolIds.add(replacementInventory.masterItemId);
      }
      const priceState = existing?.suppressed
        ? {
            pricing: existing.pricing,
            ...((existing as any).websitePriceFactors ? { websitePriceFactors: (existing as any).websitePriceFactors } : {}),
            ...((existing as any).websitePricePolicyVersion !== undefined ? { websitePricePolicyVersion: (existing as any).websitePricePolicyVersion } : {}),
          }
        : (() => {
            const priceFactors = websitePriceFactorsForPolicy(
              it.pricing,
              (existing as any)?.websitePriceFactors,
              (existing as any)?.websitePricePolicyVersion,
              (existing as any)?.pricing,
            );
            return {
              pricing: applyWebsitePriceFactors(it.pricing, priceFactors),
              websitePriceFactors: priceFactors,
              websitePricePolicyVersion: WEBSITE_PRICE_POLICY_VERSION,
            };
          })();

      // shared fields synced from RMv2 every run
      const synced = {
        // These facts belong to the current source snapshot. Omission must
        // clear the previous facts rather than certify an obsolete packing list.
        inventoryFacts: it.inventoryFacts,
        slug: existing?.slug ?? it.slug,
        ...(it.copySourceFingerprint?{copySourceFingerprint:it.copySourceFingerprint}:{}),
        title: it.title,
        category: it.category,
        // The recommendation index requires every active listing to have an
        // effective type. Legacy/unclassified source rows are accessories in
        // recommendation semantics, so materialize that same default here.
        itemType: it.itemType ?? "accessory",
        sizeScore: it.sizeScore,
        weightKg: it.weightKg,
        sourceImages: it.sourceImages,
        ...priceState,
        quietDeal: undefined,
        depositAmount: it.depositAmount,
        components,
        componentReplacementEvidence,
        stockMappingStatus: it.stockMappingStatus,
        ...(sourceTag ? {
          ...sourceTag,
          marketingOnlySource: "rental_manager" as const,
        } : {}),
        hyggloListingSlug: it.hyggloListingSlug,
        hyggloProductId: it.hyggloProductId,
        unavailableDates: it.unavailableDates,
        publicUrl: it.publicUrl,
        minimumRentalDays: it.minimumRentalDays,
        active: true,
      };

      if (existing) {
        // never overwrite r2Images OR specs here — the migration/manual fixes own specs
        // (the 12 MANUAL mounts must survive every sync); only NEW listings get derived specs.
        // A locally-suppressed listing (marketing-only override) stays INACTIVE even though it's
        // in the live set — so the bot/assemble/storefront never show it.
        const patch: any = (existing as any).suppressed ? { ...synced, active: false } : synced;
        // A category correction must not change an existing offer's courier
        // estimate. Physical projector/package dimensions need separate review.
        if (it.itemType === "projector") {
          if (typeof existing.sizeScore === "number") patch.sizeScore = existing.sizeScore;
          if (typeof existing.weightKg === "number") patch.weightKg = existing.weightKg;
        }
        // A retitled/replaced configuration must not inherit the old package's packing list.
        const identity = (components: {inventoryUnitId:any;qty:number}[]) => JSON.stringify(components.map(c => [String(c.inventoryUnitId),c.qty]).sort((a,b) => String(a[0]).localeCompare(String(b[0]))));
        const sameSellerCopy=!!existing.copySourceFingerprint && existing.copySourceFingerprint===it.copySourceFingerprint;
        const sellerCopyChanged=!!existing.copySourceFingerprint && !sameSellerCopy;
        const review = existing.copyReview;
        // Older reviews may carry the exact seller-copy digest without its title.
        // Recover the alias only from the same authenticated copy the review used.
        const canRestoreSourceTitle = review && review.sourceTitle === undefined &&
          sameSellerCopy && review.sourceFingerprint === it.copySourceFingerprint;
        const sourceTitle = review?.sourceTitle ?? (canRestoreSourceTitle ? it.title : existing.title);
        // Canonical stock repairs do not replace the seller's offer. A verified
        // unchanged title/description digest preserves reviewed prose across
        // mapping changes. Legacy rows still require equal component identity
        // until their first unchanged sync establishes a source baseline.
        if (sourceTitle !== it.title || existing.hyggloProductId !== it.hyggloProductId || sellerCopyChanged ||
            identity(existing.components) !== identity(synced.components) && !sameSellerCopy){
          patch.rentalContents = undefined;
          // A genuinely changed offer needs fresh picture review; preserve
          // private originals without showing a stale confirmed configuration.
          if(existing.reviewedImageUrls!==undefined)patch.reviewedImageUrls=[];
          // Reviewed facts belong to the exact offer, including its packing list.
          // A new configuration cannot inherit the former kit's description.
          if (existing.copyReview) {
            patch.copyReview = undefined;
            if (!existing.copyReview.titleOnly) {
              patch.description = undefined;
              patch.knowledge = undefined;
            }
          }
        }else if(existing.copyReview){
          // The source offer is unchanged; preserve its reviewed public spelling/configuration.
          patch.title=existing.title;
          if (canRestoreSourceTitle) patch.copyReview = { ...review, sourceTitle: it.title };
        }
        await ctx.db.patch(existing._id, { ...patch, ...automaticMarketingFields(synced, existing) });
        liveListingIds.add(String(existing._id));
      } else {
        const id = await ctx.db.insert("listings", { ...synced, ...automaticMarketingFields(synced), specs: it.specs ?? {} });
        liveListingIds.add(String(id));
        listingCount++;
      }
    }

    // PRUNE: deactivate sync-managed listings no longer priced/named or removed at source so the storefront mirrors the shop's real inventory. Reversible — if an
    // item is un-retired upstream it re-enters `live` and is re-activated next sync.
    // Review evidence can introduce a master ID and its display metadata.
    // Only the shared stock receipt can activate a replacement-only pool.
    for (const masterItemId of eligibleReviewedPoolIds) {
      const pool = reviewedPools.get(masterItemId);
      if (!pool) continue;
      const sku = `mi-${pool.masterItemId}`;
      const matches = await ctx.db.query("inventory_units")
        .withIndex("by_rmv2ItemId", q => q.eq("rmv2ItemId", pool.masterItemId)).take(2);
      const canonical = await ctx.db.query("inventory_units").withIndex("by_sku", q => q.eq("sku", sku)).take(2);
      if (matches.length > 1 || canonical.length > 1 ||
          canonical.some(unit => unit.rmv2ItemId !== pool.masterItemId) ||
          (matches.length && canonical.length && matches[0]._id !== canonical[0]._id)) continue;
      await ensureUnit(pool.masterItemId, matches[0]?.sku ?? sku, pool.name, 0, pool.replacementCost,
        pool.masterItemId, undefined, false, true);
    }

    const activeRows = await ctx.db
      .query("listings")
      .withIndex("by_active", (q) => q.eq("active", true))
      .collect();
    let deactivated = 0;
    for (const l of activeRows) {
      if ((l as any).hyggloProductId != null && !liveListingIds.has(String(l._id))) {
        await ctx.db.patch(l._id, { active: false });
        deactivated++;
      }
    }

    if (fingerprint) {
      const next = {
        key: stateKey,
        lastSyncedAt: Date.now(),
        status: "ok",
        cursor: fingerprint,
        note: `${listingCount} listings / ${unitCount} units / ${deactivated} deactivated`,
      };
      if (state) await ctx.db.patch(state._id, next);
      else await ctx.db.insert("rmv2_sync_state", next);
    }
    if (sharedStock && stockMappingChanged && !sharedStock.stockMappingRefreshRequired)
      await ctx.db.patch(sharedStock._id, { stockMappingRefreshRequired: true });
    await reapplyAdminCatalogOverrides(ctx);
    await bumpCatalogRevision(ctx);
    return { listings: listingCount, units: unitCount, deactivated, skipped: false };
  },
});

/** Immediate, authenticated write-through from the Rental Manager tag tool.
 * Periodic catalogue sync remains the recovery path if this push cannot run. */
export const applyManagerMarketingTags = fencedInternalMutation({
  args: {
    changes: v.array(v.object({
      productId: v.number(),
      marketingOnly: v.boolean(),
      mode: v.union(v.literal("automatic"), v.literal("manual")),
      updatedAt: v.number(),
    })),
  },
  handler: async (ctx, { changes }) => {
    if (changes.length < 1 || changes.length > 50 ||
        new Set(changes.map(change => change.productId)).size !== changes.length ||
        changes.some(change => !Number.isSafeInteger(change.productId) || change.productId <= 0 ||
          !Number.isSafeInteger(change.updatedAt) || change.updatedAt < 0))
      throw Error("Choose up to 50 distinct, valid listing changes.");

    let changed = false;
    let acknowledged = 0;
    let missing = 0;
    let stale = 0;
    for (const change of changes) {
      const listings = await ctx.db.query("listings")
        .withIndex("by_hyggloProductId", q => q.eq("hyggloProductId", change.productId))
        .collect();
      if (!listings.length) { missing++; continue; }
      const managerListings = listings.filter(listing => listing.hyggloProductId === change.productId);
      if (managerListings.some(listing => conflictsWithCurrentManagerTag(listing, {
        marketingOnly: change.marketingOnly, marketingOnlyMode: change.mode, marketingOnlyUpdatedAt: change.updatedAt,
      }))) {
        stale++;
        continue;
      }
      for (const listing of managerListings) {
        if (listing.marketingOnlySource === "rental_manager" &&
            listing.marketingOnlyUpdatedAt === change.updatedAt &&
            listing.marketingOnly === change.marketingOnly &&
            listing.marketingOnlyMode === change.mode) continue;
        await ctx.db.patch(listing._id, {
          marketingOnly: change.marketingOnly,
          marketingOnlyMode: change.mode,
          marketingOnlySource: "rental_manager",
          marketingOnlyUpdatedAt: change.updatedAt,
        });
        changed = true;
      }
      acknowledged++;
    }
    if (changed) await bumpCatalogRevision(ctx);
    return { protocolVersion: 1 as const, acknowledged, missing, stale };
  },
});

// ──────────────────────────────────────────────────────────────────────────
//  Demand intelligence — map the rental HISTORY (canonical items rented N times,
//  e.g. "sony gm 24-70mm f2.8" 234x) onto each listing's title, so the bot can
//  recommend what's genuinely in demand. Title-matched because demand is per
//  canonical item while listings are product bundles (no shared id).
// ──────────────────────────────────────────────────────────────────────────
const DEMAND_STOP = new Set(["sony", "canon", "nikon", "set", "lens", "lenses", "mic", "mics", "camera", "body", "kit", "pro", "full", "frame", "padded", "case", "pouch", "panels", "panel", "light", "lights", "mount", "zoom", "with", "and", "the", "f2", "f1", "f4", "ii", "iii"]);
const THIRD_PARTY = ["sigma", "tamron", "samyang", "rokinon", "viltrox", "7artisans"];
/** A demand item's matchable signature: focal ranges (despaced, contiguous), whether it's
 * GM/native glass, a third-party brand if any, and distinctive brand/model words. */
function demandSig(name: string) {
  const lower = name.toLowerCase().replace(/—[^|]*$/, "").replace(/\[[^\]]*\]/g, "").trim();
  const ranges = (lower.match(/\d{2,3}\s*-\s*\d{2,3}/g) || []).map((r) => r.replace(/[^0-9]/g, ""));
  const requireGm = /\bgm\b|g.?master/.test(lower);
  const third = THIRD_PARTY.find((b) => lower.includes(b)) ?? null;
  const words = (lower.match(/[a-z0-9]+/g) || []).filter((t) => t.length >= 4 && !DEMAND_STOP.has(t) && !/^\d/.test(t));
  return { ranges, requireGm, third, words };
}
/** Total rental demand attributable to a listing title (sum of matched item counts). */
function titleDemand(title: string, demand: { name: string; count: number }[]): number {
  const lower = String(title || "").toLowerCase();
  const tj = lower.replace(/[^a-z0-9]/g, "");
  const toks = new Set(lower.match(/[a-z0-9]+/g) || []);
  const titleHasGm = /\bgm\b|g.?master|gmaster/.test(lower);
  const titleThird = THIRD_PARTY.find((b) => lower.includes(b)) ?? null;
  let score = 0;
  for (const { name, count } of demand) {
    const s = demandSig(name);
    if (s.ranges.length && !s.ranges.every((r) => tj.includes(r))) continue;          // focal must match (24-70 ≠ 16-35)
    if (s.requireGm && !titleHasGm) continue;                                          // native GM glass
    if (titleThird && titleThird !== s.third) continue;                                // a Sigma title ≠ a Sony-GM demand item
    const wordHits = s.words.filter((w) => toks.has(w) || tj.includes(w)).length;
    if (s.words.length && wordHits / s.words.length < 0.5) continue;                   // distinctive words mostly present
    if (!s.ranges.length && !wordHits) continue;                                       // skip items with no specific signal matched
    score += count;
  }
  return score;
}

/** Recompute per-listing demandScore from the rental-history name→count map. */
export const applyDemand = internalMutation({
  args: { demand: v.array(v.object({ name: v.string(), count: v.number() })) },
  handler: async (ctx, { demand }) => {
    const listings = await ctx.db.query("listings").collect();
    let updated = 0, withDemand = 0;
    for (const l of listings) {
      const score = titleDemand(l.title, demand);
      if (score > 0) withDemand++;
      if (((l as any).demandScore ?? 0) !== score) {
        await ctx.db.patch(l._id, { demandScore: score } as any);
        updated++;
      }
    }
    if (updated) await bumpCatalogRevision(ctx);
    return { updated, withDemand, listings: listings.length };
  },
});

// ──────────────────────────────────────────────────────────────────────────
//  Shared stock mirror — all upstream accounts, repairs and owner blocks.
//  Website reservations stay local; their manager copies are excluded upstream.
// ──────────────────────────────────────────────────────────────────────────

export const sharedStockSyncFreshness = internalQuery({
  args: { maxAgeMs: v.number() },
  handler: async (ctx, { maxAgeMs }) => {
    if (!Number.isSafeInteger(maxAgeMs) || maxAgeMs < 1) return null;
    const state = await readSharedStockState(ctx);
    if (stockQuarantineEnabled()) return null;
    if (!state || state.status !== "ok" || state.stockMappingRefreshRequired || !Number.isSafeInteger(state.lastSyncedAt)) return null;
    const now = Date.now();
    let cursor;
    try { cursor = JSON.parse(state.cursor ?? "null"); } catch { return null; }
    const sourceCheckedAt = cursor?.checkedAt;
    if (!hasCurrentStockGeneration(cursor) || !isSharedStockSnapshotFresh(sourceCheckedAt, now, maxAgeMs)) return null;
    return isSharedStockSyncFresh(state.lastSyncedAt, now, maxAgeMs)
      ? { checkedAt: sourceCheckedAt as number }
      : null;
  },
});

export const syncHyggloReservations = internalAction({
  // Foreground cart/calendar checks can reuse a recent mirror for at most five minutes.
  // Checkout and the reliability cron explicitly force a current source read.
  args: { force: v.optional(v.boolean()) },
  handler: async (ctx, { force }): Promise<{ mirrored: number; rows: number; checkedAt: number; cached?: boolean }> => {
    if (force === false) {
      const fresh = await ctx.runQuery(internal.sync.sharedStockSyncFreshness, {
        maxAgeMs: CART_STOCK_SYNC_MAX_AGE_MS,
      });
      if (fresh) return { mirrored: 0, rows: 0, checkedAt: fresh.checkedAt, cached: true };
    }
    const leaseOwner = force === false ? crypto.randomUUID() : undefined;
    if (leaseOwner && !await ctx.runMutation(internal.sync.acquireForegroundStockLease, {owner:leaseOwner})) throw Error("Stock refresh already in progress");
    let checkSequence: number | undefined;
    let failed = true;
    try {
      checkSequence = stockQuarantineEnabled() ? await ctx.runMutation(internal.sync.beginSharedStockCheck, {}) : undefined;
      const value:any[] = await rmv2Query("items:sharedStockForStorefront", {});
      if(value.length!==1 || ![1,2].includes(value[0]?.version) || !Number.isSafeInteger(value[0].checkedAt) || !Array.isArray(value[0].units))
        throw Error("Invalid Rental Manager shared stock snapshot");
      if (!isSharedStockSnapshotFresh(value[0].checkedAt, Date.now(), CART_STOCK_SYNC_MAX_AGE_MS))
        throw Error("Rental Manager shared stock snapshot is stale");
      const applied = await ctx.runMutation(internal.sync.applySharedStock, {snapshot:value[0], ...(checkSequence === undefined ? {} : {checkSequence}), ...(leaseOwner ? {leaseOwner} : {})});
      failed = false;
      return { ...applied, checkedAt: value[0].checkedAt, cached: false };
    } catch (error) {
      if (checkSequence !== undefined) await ctx.runMutation(internal.sync.invalidateSharedStock, { checkSequence });
      throw error;
    } finally {
      if (leaseOwner) await ctx.runMutation(internal.sync.releaseForegroundStockLease, {owner:leaseOwner,failed});
    }
  },
});

export const acquireForegroundStockLease = internalMutation({
  args:{owner:v.string()}, handler:async(ctx,{owner})=>{
    const state=await readSharedStockState(ctx); const now=Date.now();
    if((state?.foregroundLeaseUntil && state.foregroundLeaseUntil>now) || (state?.foregroundRetryAfter && state.foregroundRetryAfter>now)) return false;
    const lease={foregroundLeaseOwner:owner,foregroundLeaseUntil:now+30000};
    if(state) await ctx.db.patch(state._id,lease);
    else await ctx.db.insert('rmv2_sync_state',{key:'shared-stock-v1',lastSyncedAt:0,status:'error',...lease});
    return true;
  },
});
export const releaseForegroundStockLease = internalMutation({
  args:{owner:v.string(),failed:v.optional(v.boolean())}, handler:async(ctx,{owner,failed})=>{
    const state=await readSharedStockState(ctx);
    if(state?.foregroundLeaseOwner===owner) await ctx.db.patch(state._id,{foregroundLeaseOwner:undefined,foregroundLeaseUntil:undefined,foregroundRetryAfter:failed ? Date.now()+3000 : undefined});
  },
});

export const beginSharedStockCheck = internalMutation({
  args: {},
  handler: async ctx => {
    const state = await readSharedStockState(ctx);
    const previous = state?.stockCheckSequence ?? 0;
    if (!Number.isSafeInteger(previous) || previous < 0 || !Number.isSafeInteger(previous + 1)) throw Error("Invalid stock check sequence");
    const checkSequence = previous + 1;
    const quarantine = stockQuarantineEnabled() ? await readStockQuarantine(ctx) : null;
    const generation = quarantine ? { stockCheckGeneration: quarantine.generation, stockCheckGenerationSequence: checkSequence } : {};
    if (state) await ctx.db.patch(state._id, { stockCheckSequence: checkSequence, ...generation });
    else await ctx.db.insert("rmv2_sync_state", { key: "shared-stock-v1", lastSyncedAt: 0, status: "error", stockCheckSequence: checkSequence, ...generation });
    return checkSequence;
  },
});

export const invalidateSharedStock = internalMutation({
  args: { checkSequence: v.number() },
  handler: async (ctx, { checkSequence }) => {
    const state = await readSharedStockState(ctx);
    if (!state || !Number.isSafeInteger(checkSequence) || checkSequence < 1 || checkSequence > (state.stockCheckSequence ?? 0)) throw Error("Invalid stock check sequence");
    if (checkSequence > (state.stockCheckSuccessSequence ?? 0) && checkSequence > (state.stockCheckFailureSequence ?? 0))
      await ctx.db.patch(state._id, { status: "error", stockCheckFailureSequence: checkSequence });
  },
});

/** A cart visit reads current shared stock before offering checkout. The query
 * after the atomic import also includes website/subscription reservations. */
async function refreshCartStockProjection(ctx: ActionCtx, items: FunctionArgs<typeof api.availability.forCartLines>["items"]): Promise<{
  checkedAt: number;
  projection: FunctionReturnType<typeof api.availability.forCartLines>;
}> {
  const stock = await ctx.runAction(internal.sync.syncHyggloReservations, { force: false });
  const projection = await ctx.runQuery(api.availability.forCartLines, { items });
  return { checkedAt: stock.checkedAt, projection };
}

function cartStockUnavailable() {
  return new ConvexError({ code: "STOCK_CHECK_UNAVAILABLE", message: "We couldn't check equipment availability. Please try again before checkout." });
}

export const refreshCartStock = action({
  args:{items:v.array(stockRequest)},
  handler:async(ctx,{items}):Promise<{checkedAt:number;availability:Record<string,{available:number;demanded:number;ok:boolean}>;lines:Array<{available:number;demanded:number;ok:boolean}>}>=>{
    try { validateCartStockItems(items, false); } catch { throw renterError("BASKET_INVALID", undefined, "Invalid basket stock request"); }
    try {
      const { checkedAt, projection } = await refreshCartStockProjection(ctx, items);
      const availability=projection.grouped;
      const confirmedAvailability: Record<string,{available:number;demanded:number;ok:boolean}> = {};
      for (const [listingId, item] of Object.entries(availability)) {
        if (typeof item.ok !== "boolean" || item.stockStatus === "refresh_required")
          throw Error("Rental Manager stock is not fresh enough to confirm availability");
        confirmedAvailability[listingId] = { available: item.available, demanded: item.demanded, ok: item.ok };
      }
      const lines=projection.lines.map(item=>{
        if (typeof item.ok !== "boolean" || item.stockStatus === "refresh_required") throw Error("Rental Manager stock is not fresh enough to confirm availability");
        return {available:item.available,demanded:item.demanded,ok:item.ok};
      });
      return {checkedAt,availability:confirmedAvailability,lines};
    } catch {
      throw cartStockUnavailable();
    }
  },
});

export const refreshCartDurationStock = action({
  args: { items: v.array(stockRequest), lineIndex: v.number() },
  handler: async (ctx, { items, lineIndex }): Promise<{ checkedAt: number; available: boolean; otherUnconfirmedIndices: number[] }> => {
    try { validateCartStockItems(items, false); } catch { throw renterError("BASKET_INVALID", undefined, "Invalid basket stock request"); }
    if (!Number.isSafeInteger(lineIndex) || lineIndex < 0 || lineIndex >= items.length)
      throw renterError("BASKET_INVALID", undefined, "Invalid basket stock line");
    try {
      const { checkedAt, projection } = await refreshCartStockProjection(ctx, items);
      const selected = projection.lines[lineIndex];
      if (typeof selected?.ok !== "boolean" || selected.stockStatus === "refresh_required")
        throw cartStockUnavailable();
      const otherUnconfirmedIndices = projection.lines.flatMap((line, index) =>
        index !== lineIndex && line.ok !== true ? [index] : []);
      return { checkedAt, available: selected.ok, otherUnconfirmedIndices };
    } catch {
      throw cartStockUnavailable();
    }
  },
});

/** Demand changes slowly; refresh it daily instead of during every 15-minute
 * availability mirror. This keeps recommendation quality while removing the
 * largest repeated cross-project history read. */
export const refreshDemandFromRmv2 = internalAction({
  args: {},
  handler: async (ctx) => {
    const all: any[] = await rmv2Query("reservations:listForReconcile", {
      account_slug: ACCOUNT,
    });
    const byName = new Map<string, number>();
    for (const r of all) {
      if (r.is_obsolete || ["cancelled", "canceled", "declined"].includes(String(r.status)) || r.order_step === "CANCELED") continue;
      const its = Array.isArray(r.resolved_items) && r.resolved_items.length ? r.resolved_items : (Array.isArray(r.items) ? r.items : []);
      for (const i of its) {
        const n = String(i.item_name_canonical || i.item_name || "").replace(/\s*\[[^\]]*\]\s*/g, "").trim().toLowerCase();
        if (n) byName.set(n, (byName.get(n) ?? 0) + Math.round(i.qty || 1));
      }
    }
    await ctx.runMutation(internal.sync.applyDemand, {
      demand: [...byName.entries()].map(([name, count]) => ({ name, count })),
    });
    return { reservations: all.length, items: byName.size };
  },
});

function sharedStockSnapshotFingerprint(snapshot: {
  version: number;
  turnaroundBufferMinutes?: number;
  units: { masterItemId: string; active: boolean; quantityOwned: number; windows: { start: number; end: number; qty: number }[] }[];
}) {
  return JSON.stringify({
    version: snapshot.version,
    turnaroundBufferMinutes: snapshot.turnaroundBufferMinutes,
    units: [...snapshot.units].sort((a, b) => a.masterItemId < b.masterItemId ? -1 : a.masterItemId > b.masterItemId ? 1 : 0)
      .map(({ masterItemId, active, quantityOwned, windows }) => ({
        masterItemId, active, quantityOwned, windows: windows.map(({ start, end, qty }) => ({ start, end, qty })),
      })),
  });
}

function matchesSharedStockFingerprint(previous: unknown, current: string) {
  if (previous === current) return true;
  if (typeof previous !== "string") return false;
  try { return sharedStockSnapshotFingerprint(JSON.parse(previous)) === current; }
  catch { return false; }
}

/** Atomically replace shared occupancy and current capacity. Older parallel
 * responses cannot erase a newer source snapshot or release its held units. */
export const applySharedStock = fencedInternalMutation({
  args:{snapshot:v.object({version:v.number(),turnaroundBufferMinutes:v.optional(v.number()),checkedAt:v.number(),stockReviewEpoch:v.optional(v.number()),stockGeneration:v.optional(v.number()),pairedProjection:v.optional(v.any()),units:v.array(v.object({masterItemId:v.string(),active:v.boolean(),quantityOwned:v.number(),windows:v.array(v.object({start:v.number(),end:v.number(),qty:v.number()}))}))}),checkSequence:v.optional(v.number()),leaseOwner:v.optional(v.string())},
  handler:async(ctx,{snapshot,checkSequence,leaseOwner})=>{
    if(leaseOwner){const lease=await readSharedStockState(ctx);if(lease?.foregroundLeaseOwner!==leaseOwner || !lease.foregroundLeaseUntil || lease.foregroundLeaseUntil<=Date.now())throw Error('Stock refresh lease expired');}
    const key="shared-stock-v1", seen=new Set<string>();
    const generationContract = sharedStockGenerationEnabled();
    if (generationContract && (!Number.isSafeInteger(snapshot.stockGeneration) || snapshot.stockGeneration! < 1)) throw Error("Invalid shared stock generation");
    if((snapshot.version===2&&snapshot.turnaroundBufferMinutes!==60)||![1,2].includes(snapshot.version) || !isSharedStockSnapshotFresh(snapshot.checkedAt, Date.now(), CART_STOCK_SYNC_MAX_AGE_MS))
      throw Error("Invalid shared stock snapshot time");
    if ((snapshot.stockReviewEpoch !== undefined && (!Number.isSafeInteger(snapshot.stockReviewEpoch) || snapshot.stockReviewEpoch < 0)) ||
        (stockQuarantineEnabled() && snapshot.stockReviewEpoch === undefined)) throw Error("Invalid shared stock review epoch");
    for(const unit of snapshot.units) {
      if(!unit.masterItemId.trim() || seen.has(unit.masterItemId) || !Number.isSafeInteger(unit.quantityOwned) || unit.quantityOwned<0 || (!unit.active&&unit.quantityOwned!==0))
        throw Error("Invalid shared physical pool");
      seen.add(unit.masterItemId);let priorEnd=-Infinity;
      for(const window of unit.windows) {
        if(!Number.isSafeInteger(window.start)||!Number.isSafeInteger(window.end)||window.end<=window.start||window.start<priorEnd||!Number.isSafeInteger(window.qty)||window.qty<1)
          throw Error("Invalid shared occupancy windows");
        priorEnd=window.end;
      }
    }
    if (snapshot.pairedProjection !== undefined &&
        (snapshot.version !== 2 || JSON.stringify(snapshot.pairedProjection).length > 250000 || !validPairedProjection(snapshot.pairedProjection, snapshot.units, snapshot.checkedAt)))
      throw Error("Invalid paired stock projection");
    const fingerprint = sharedStockSnapshotFingerprint(snapshot), state = await readSharedStockState(ctx);
    if (stockQuarantineEnabled() && (!state || !Number.isSafeInteger(checkSequence) || checkSequence! < 1 || checkSequence! > (state.stockCheckSequence ?? 0) || checkSequence! <= (state.stockCheckFailureSequence ?? 0)))
      throw Error("A newer stock check failed; refresh availability again.");
    const quarantine = stockQuarantineEnabled() ? await readStockQuarantine(ctx) : null;
    if (quarantine && (state?.stockCheckGenerationSequence !== checkSequence || state.stockCheckGeneration !== quarantine.generation || quarantine.blocked))
      throw Error("This stock check has already been superseded by a quarantine change.");
    if (quarantine && snapshot.stockReviewEpoch! < (quarantine.minimumManagerEpoch ?? 0))
      throw Error("Rental Manager stock predates the required recovery epoch.");
    const prior=state?.cursor?JSON.parse(state.cursor):null;
    const sameStock = matchesSharedStockFingerprint(prior?.fingerprint, fingerprint);
    const priorGeneration = prior?.maxStockGeneration ?? prior?.stockGeneration;
    const priorGenerationFingerprint = prior?.maxStockGenerationFingerprint ??
      (prior?.stockGeneration !== undefined ? prior.fingerprint : undefined);
    if (generationContract && priorGeneration !== undefined) {
      if (!Number.isSafeInteger(priorGeneration) || priorGeneration < 1 || snapshot.stockGeneration! < priorGeneration)
        throw Error("Stale shared stock generation");
      if (snapshot.stockGeneration === priorGeneration && !matchesSharedStockFingerprint(priorGenerationFingerprint, fingerprint))
        throw Error("Conflicting shared stock generation");
    }
    if (stockQuarantineEnabled() && checkSequence! <= (state!.stockCheckSuccessSequence ?? 0)) {
      if (checkSequence !== state!.stockCheckSuccessSequence || state!.status !== "ok" ||
          !prior || prior.checkedAt !== snapshot.checkedAt || !sameStock || prior.stockReviewEpoch !== snapshot.stockReviewEpoch)
        throw Error("This stock check has already been superseded.");
    }
    const priorEpoch = prior?.maxStockReviewEpoch ?? prior?.stockReviewEpoch;
    if (snapshot.stockReviewEpoch !== undefined && Number.isSafeInteger(priorEpoch) && snapshot.stockReviewEpoch < priorEpoch)
      throw Error("Stale shared stock review epoch");
    if(prior && snapshot.checkedAt<prior.checkedAt)throw Error("Stale shared stock snapshot");
    if(prior && snapshot.checkedAt===prior.checkedAt) {
      if(!sameStock || JSON.stringify(prior.pairedProjection ?? null) !== JSON.stringify(snapshot.pairedProjection ?? null) || prior.stockReviewEpoch !== snapshot.stockReviewEpoch || (generationContract && prior.stockGeneration !== snapshot.stockGeneration))throw Error("Conflicting shared stock snapshot");
    }
    const cursor = JSON.stringify({
      checkedAt: snapshot.checkedAt,
      ...(snapshot.pairedProjection ? { pairedProjection: snapshot.pairedProjection } : {}),
      version: snapshot.version,
      turnaroundBufferMinutes: snapshot.turnaroundBufferMinutes,
      fingerprint,
      stockReviewEpoch: snapshot.stockReviewEpoch,
      maxStockReviewEpoch: snapshot.stockReviewEpoch ?? priorEpoch,
      ...(generationContract ? { stockGeneration: snapshot.stockGeneration } : {
        maxStockGeneration: priorGeneration,
        maxStockGenerationFingerprint: priorGenerationFingerprint,
      }),
      ...(quarantine ? { quarantineGeneration: quarantine.generation } : {}),
    });
    // The snapshot fingerprint does not include stockGeneration. When both
    // already match the stored receipt, local pools and occupancy are the
    // receipt we wrote last time. Skip those rows. A newer checkedAt still
    // advances only this state row. stockMappingRefreshRequired stays on the
    // full path so a newly mapped pool is still filled from the cached receipt.
    const generationMatches = !generationContract || prior?.stockGeneration === snapshot.stockGeneration;
    if (prior && sameStock && generationMatches && state?.status === "ok" && !state.stockMappingRefreshRequired && prior.stockReviewEpoch === snapshot.stockReviewEpoch) {
      const needsCursorWrite = prior.fingerprint !== fingerprint || JSON.stringify(prior.pairedProjection ?? null) !== JSON.stringify(snapshot.pairedProjection ?? null) || snapshot.checkedAt !== prior.checkedAt || checkSequence !== undefined || (quarantine && prior.quarantineGeneration !== quarantine.generation);
      if (needsCursorWrite) await ctx.db.patch(state!._id, { lastSyncedAt: Date.now(), status: "ok", cursor, stockMappingRefreshRequired: undefined, ...(checkSequence === undefined ? {} : { stockCheckSuccessSequence: Math.max(checkSequence, state!.stockCheckSuccessSequence ?? 0) }) });
      return { mirrored: 0, rows: snapshot.units.length, alreadyApplied: true };
    }
    // Collect inventory once. The previous path did one indexed document read
    // per shared pool and then read the whole table again to find removed
    // pools, duplicating every matched unit on every stock receipt.
    const inventory=await ctx.db.query("inventory_units").collect();
    const unitByRmv2ItemId=new Map<string,typeof inventory[number]>();
    const duplicateRmv2ItemIds=new Set<string>();
    for(const unit of inventory) {
      const id=unit.rmv2ItemId;
      if(id===undefined)continue;
      if(unitByRmv2ItemId.has(id))duplicateRmv2ItemIds.add(id);
      else unitByRmv2ItemId.set(id,unit);
    }
    const resolved=[];
    for(const source of snapshot.units) {
      // Preserve the indexed `.unique()` safety check: duplicate mappings for
      // any pool present in this provider snapshot still abort reconciliation.
      if(duplicateRmv2ItemIds.has(source.masterItemId))
        throw Error(`RMv2 item ID ${source.masterItemId} is not unique across inventory units`);
      const unit=unitByRmv2ItemId.get(source.masterItemId);
      if(unit)resolved.push({source,unit});
    }
    const removed=inventory.filter(unit=>unit.rmv2ItemId&&!seen.has(unit.rmv2ItemId));
    const old=await ctx.db.query("reservations").withIndex("by_source",q=>q.eq("source","hygglo")).collect();
    const signature = (rows: { inventoryUnitId: unknown; start: number; end: number; qty: number; endExclusive?: boolean;
      stockWindowVersion?: number; turnaroundBufferMinutes?: number; status: string; externalRef?: string;
      bookingId?: unknown; extensionRequestId?: unknown }[]) => JSON.stringify(rows.map(row => JSON.stringify([
      String(row.inventoryUnitId), row.start, row.end, row.qty, row.endExclusive === true, row.stockWindowVersion ?? 1,
      row.turnaroundBufferMinutes ?? 0, row.status, row.externalRef, row.bookingId, row.extensionRequestId,
    ])).sort());
    const expected = resolved.flatMap(({ source, unit }) => source.windows.map((window, index) => ({
      inventoryUnitId: unit._id,
      ...window,
      endExclusive: true,
      stockWindowVersion: snapshot.version,
      turnaroundBufferMinutes: snapshot.turnaroundBufferMinutes,
      status: "confirmed" as const,
      externalRef: `shared:${source.masterItemId}:${index}`,
    })));
    const intact=signature(old)===signature(expected)&&resolved.every(({source,unit})=>unit.quantityOwned===source.quantityOwned&&unit.active===source.active)&&removed.every(unit=>unit.quantityOwned===0&&unit.active===false);
    if(prior&&sameStock&&intact){
      // A fresh identical provider receipt must not churn hundreds of physical
      // reservations. Advance freshness only after verifying every stored pool
      // and window; a newly mapped pool or corrupt ledger still repairs below.
      if(prior.fingerprint !== fingerprint || snapshot.checkedAt!==prior.checkedAt || state!.status!=="ok" || state!.stockMappingRefreshRequired || checkSequence !== undefined || (generationContract && prior.stockGeneration !== snapshot.stockGeneration))await ctx.db.patch(state!._id,{lastSyncedAt:Date.now(),status:"ok",cursor,stockMappingRefreshRequired:undefined,...(checkSequence === undefined ? {} : {stockCheckSuccessSequence:Math.max(checkSequence,state!.stockCheckSuccessSequence ?? 0)})});
      return {mirrored:0,rows:snapshot.units.length,alreadyApplied:true};
    }
    for(const row of old)await ctx.db.delete(row._id);
    for(const unit of removed)await ctx.db.patch(unit._id,{quantityOwned:0,active:false});
    for (const { source, unit } of resolved)
      await ctx.db.patch(unit._id, { quantityOwned: source.quantityOwned, active: source.active });
    for (const row of expected) await ctx.db.insert("reservations", { ...row, source: "hygglo" });
    const mirrored = expected.length;
    const record={key,lastSyncedAt:Date.now(),status:"ok",cursor,...(checkSequence === undefined ? {} : {stockCheckSuccessSequence:Math.max(checkSequence,state?.stockCheckSuccessSequence ?? 0)})};
    if(state)await ctx.db.patch(state._id,{...record, stockMappingRefreshRequired:undefined});else await ctx.db.insert("rmv2_sync_state",record);
    await reapplyAdminCatalogOverrides(ctx);
    return {mirrored,rows:snapshot.units.length};
  },
});

/** Mark listings as marketing-only (locally suppressed) by title regex or exact slug — they
 * are deactivated now and STAY inactive through every sync. Pass suppressed:false to restore. */
export const setSuppressed = fencedInternalMutation({
  // onlyNeverRented: SAFETY — when suppressing, skip any item that has real rental
  // demand (demandScore > 0) so a broad brand pattern can never hide proven inventory.
  args: { match: v.string(), suppressed: v.boolean(), onlyNeverRented: v.optional(v.boolean()) },
  handler: async (ctx, { match, suppressed, onlyNeverRented }) => {
    const all = await ctx.db.query("listings").collect();
    let re: RegExp | null = null;
    try { re = new RegExp(match, "i"); } catch {}
    let updated = 0;
    const skipped: string[] = [];
    for (const l of all) {
      if (l.slug === match || (re && re.test(l.title))) {
        if (suppressed && onlyNeverRented && ((l as any).demandScore ?? 0) > 0) { skipped.push(l.title); continue; }
        await ctx.db.patch(l._id, suppressed ? { suppressed: true, active: false } : { suppressed: false });
        updated++;
      }
    }
    if (updated) await bumpCatalogRevision(ctx);
    return { updated, skipped };
  },
});

export const suppressByIds = fencedInternalMutation({
  args: { ids: v.array(v.id("listings")), suppressed: v.boolean() },
  handler: async (ctx, { ids, suppressed }) => {
    for (const id of ids) await ctx.db.patch(id, suppressed ? { suppressed: true, active: false } : { suppressed: false });
    if (ids.length) await bumpCatalogRevision(ctx);
    return { updated: ids.length };
  },
});

/**
 * Reconcile the storefront camera catalogue against the rental manager's REAL items
 * (RMv2 items:listForReconcile = the gear the shop physically owns). Any camera-body
 * listing whose model isn't owned (e.g. FX30, A7 IV, A7R — the shop has A7 II/III/V/SIII
 * but not those) is a phantom → suppressed. `apply:false` (default) is a dry run.
 * This is the durable, data-driven "what exists vs what doesn't" check.
 */
export const reconcileCameras = action({
  args: { apply: v.optional(v.boolean()), token: v.string() },
  handler: async (ctx, { apply, token }): Promise<any> => {
    await ctx.runMutation(internal.adminAuth.assertAdminInternal, { token, fn: "sync.reconcileCameras" });
    const items: any[] = await rmv2Query("items:listForReconcile", {});
    const owned = new Set<string>();
    for (const i of items) { const m = camModel(i.name); if (m) owned.add(m); }
    const cams: any[] = await ctx.runQuery(internal.catalog.byItemTypeInternal, { types: ["camera-body"] });
    const phantom = cams.filter((x) => { const m = camModel(x.title); return m != null && !owned.has(m); });
    const ids = phantom.map((p) => p._id);
    if (apply && ids.length) await ctx.runMutation(internal.sync.suppressByIds, { ids, suppressed: true });
    return {
      owned: [...owned].sort(),
      phantomCount: phantom.length,
      phantom: phantom.map((p) => `${camModel(p.title)} | ${String(p.title).slice(0, 48)}`),
      applied: !!apply,
    };
  },
});

// apply vision-validated itemType corrections (one-off, from scripts/vision-cat.mjs)
export const setItemTypes = fencedMutation({
  args: { token: v.string(), updates: v.array(v.object({ id: v.id("listings"), itemType: v.string() })) },
  handler: async (ctx, { token, updates }) => {
    await assertAdmin(ctx, token, "sync.setItemTypes");
    for (const u of updates) await ctx.db.patch(u.id, { itemType: u.itemType });
    if (updates.length) await bumpCatalogRevision(ctx);
    return { updated: updates.length };
  },
});

export const reclassify = fencedMutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    await assertAdmin(ctx, token, "sync.reclassify");
    const ls = await ctx.db.query("listings").collect();
    let n = 0;
    for (const l of ls) {
      const t = deriveItemType(l.title);
      if ((l as any).itemType !== t) {
        await ctx.db.patch(l._id, { itemType: t });
        n++;
      }
    }
    if (n) await bumpCatalogRevision(ctx);
    return { updated: n, total: ls.length };
  },
});


// Re-derive storefront category + isPackage for every listing from the hero item
// (taxonomy.categoryFor / isGenuineBundle). One-time purge of the old mis-categories;
// the 30-min sync keeps them correct afterwards via applyCatalog.
export const recategorize = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    await assertAdmin(ctx, token, "sync.recategorize");
    const ls = await ctx.db.query("listings").collect();
    let n = 0;
    for (const l of ls) {
      const cat = categoryFor(l.title);
      const pkg = isGenuineBundle(l.title);
      if (l.category !== cat || (l as any).isPackage !== pkg) {
        await ctx.db.patch(l._id, { category: cat, isPackage: pkg });
        n++;
      }
    }
    if (n) await bumpCatalogRevision(ctx);
    return { updated: n, total: ls.length };
  },
});

export const respec = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    await assertAdmin(ctx, token, "sync.respec");
    const ls = await ctx.db.query("listings").collect();
    let n = 0;
    for (const l of ls) {
      const it = ((l as any).itemType || deriveItemType(l.title)) as any;
      const sp = deriveSpecs(l.title, it);
      const clean: any = { includesLens: sp.includesLens };
      if (sp.mount) clean.mount = sp.mount;
      if (sp.filterThreadMm) clean.filterThreadMm = sp.filterThreadMm;
      if (sp.batteryType) clean.batteryType = sp.batteryType;
      if (sp.lensFocal) clean.lensFocal = sp.lensFocal;
      if (sp.tier) clean.tier = sp.tier;
      if (sp.lensClass) clean.lensClass = sp.lensClass;
      if (sp.hasAutofocus !== null && sp.hasAutofocus !== undefined) clean.hasAutofocus = sp.hasAutofocus;
      if (sp.coverage) clean.coverage = sp.coverage;
      await ctx.db.patch(l._id, { specs: clean });
      n++;
    }
    return { respecced: n };
  },
});


export const applyClassification = fencedMutation({
  args: { token: v.string(), items: v.array(v.object({ id: v.id("listings"), itemType: v.string(), category: v.string(), isPackage: v.boolean(), specs: v.any() })) },
  handler: async (ctx, { token, items }) => {
    await assertAdmin(ctx, token, "sync.applyClassification");
    let n = 0;
    for (const it of items) { await ctx.db.patch(it.id, { itemType: it.itemType, category: it.category, isPackage: it.isPackage, specs: it.specs }); n++; }
    if (n) await bumpCatalogRevision(ctx);
    return { updated: n };
  },
});


/** Legacy maintenance name retained for callers, but listing demand cannot
 * manufacture physical stock. Report shortages for owner reconciliation. */
export const fixUnitQty = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    await assertAdmin(ctx, token, "sync.fixUnitQty");
    const listings = await ctx.db.query("listings").collect();
    const shortages: { listingId: string; inventoryUnitId: string; required: number; owned: number | null }[] = [];
    for (const listing of listings) for (const component of listing.components) {
      const unit = await ctx.db.get(component.inventoryUnitId);
      const owned = inventoryCapacity(unit);
      if (owned === null || !Number.isSafeInteger(component.qty) || component.qty < 1 || owned < component.qty)
        shortages.push({ listingId: String(listing._id), inventoryUnitId: String(component.inventoryUnitId), required: component.qty, owned });
    }
    return { bumped: 0, shortages };
  },
});


export const applyKnowledge = mutation({
  args: { token: v.string(), items: v.array(v.object({ id: v.id("listings"), knowledge: v.any() })) },
  handler: async (ctx, { token, items }) => {
    await assertAdmin(ctx, token, "sync.applyKnowledge");
    if(items.length>50)throw Error("Knowledge import batch limit is 50");
    let n = 0;
    for (const it of items) {const listing=await ctx.db.get(it.id);if(listing?.copyReview&&!listing.copyReview.titleOnly)throw Error("Reviewed catalog copy needs a source-backed review update");await ctx.db.patch(it.id, { knowledge: it.knowledge }); n++; }
    return { updated: n };
  },
});

/** One upstream refresh for a calendar scope, never one refresh per day. */
export const refreshCalendarStock = action({
  args: calendarStockRequest,
  handler:async(ctx,args):Promise<{checkedAt:number;days:Record<string,{ok:boolean;available:number;partial?:boolean;pickupSlots?:string[];returnSlots?:string[];precision?:boolean;stockStatus?:"refresh_required"}>}>=>{
    validateCalendarStockRequest(args);
    try{
      const stock = await ctx.runAction(internal.sync.syncHyggloReservations,{force:false});
      const days=await ctx.runQuery(api.availability.forCalendar,args);
      return {checkedAt:stock.checkedAt,days};
    }catch{throw new ConvexError({code:"STOCK_CHECK_UNAVAILABLE",message:"We couldn't check these dates. Please retry."});}
  },
});
