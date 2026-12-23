import { query } from "./_generated/server";
import { v } from "convex/values";
import { stockRequest } from "./lib/stockRequest";
import { mayShareStockWindow, stockTimePrecision, stockWindow } from "./lib/stockWindows";
import { assertRentalInventory, RentalInventoryUnavailableError, type RentalInventoryCache } from "./lib/rentalInventory";
import { hasFreshSharedStock, readSharedStockState } from "./lib/shared_stock_sync";
import { rentalUnavailable } from "./lib/marketingInventory";
import { hasUnknownBasketInventory, isPubliclyBookable } from "./lib/bookability";
import { listingImages } from "./lib/catalogImages";
import { quote } from "./lib/pricing";
import { verifiedKitEvidence } from "./lib/compatibilityEvidence";
import { effectiveLensSpecs } from "../shared/opticalFacts";
import { alreadySupplied, recommendationCompatible, rentableCandidate } from "../shared/recommendationPolicy";
import { lensPriority } from "../shared/recommendationRanking";
import { bundleContentSimilarity } from "../shared/verifiedRentalCopy";
import { isAllowedReturnTime } from "../shared/rentalWindow";
import { rentalPricingDays } from "../shared/rentalDuration";
import { createPublicListingCopy } from "./lib/publicListingCopy";
import { parseMounts } from "./lib/mount";
import { deriveItemType } from "./lib/taxonomy";
import { CHECKOUT_ACCESSORY_OFFER, CHECKOUT_ACCESSORY_OFFER_LIMIT, checkoutAccessoryAlreadySupplied, checkoutAccessoryCompatible, checkoutAccessoryPercent, checkoutAccessoryTotals, isCheckoutAccessory } from "../shared/checkoutAccessoryOffer";
import { accessoryReviewReadBudget, reviewedAccessoryOnly } from "./lib/checkoutAccessoryReview";

const group = v.object({ key: v.string(), types: v.optional(v.array(v.string())), listingId: v.optional(v.id("listings")),
  start: v.optional(v.number()), end: v.optional(v.number()), pickupTime: v.optional(v.string()), returnTime: v.optional(v.string()),
  replaceListingId: v.optional(v.id("listings")) });
const MULTI = new Set(["lens", "light", "nd-filter", "battery", "wireless-mic"]);
const DAY = 86400000;
const describe = (l: any) => ({ _id:l._id, listingId:l._id, slug:l.slug, title:l.title, itemType:l.itemType??"accessory", category:l.category,
  specs:effectiveLensSpecs(l), mount:effectiveLensSpecs(l)?.mount??null, components:l.components??[], inventoryFacts:l.inventoryFacts??null,
  rentalContents:l.rentalContents?{...l.rentalContents}:null, verifiedComponentContents:l.verifiedComponentContents??[], pricing:l.pricing, depositAmount:l.depositAmount,
  minimumRentalDays:l.minimumRentalDays??1,
  heroImage:listingImages(l)[0]??null, image:listingImages(l)[0]??null, imageSources:listingImages(l),
  role:l.itemType==="camera-body"?"camera":l.itemType==="lens"?"lens":"other", demandScore:l.demandScore??0,
  bookable:isPubliclyBookable(l)&&rentableCandidate(l), marketingOnly:!!l.marketingOnly, displayOnly:!!l.suppressed });

/** One reactive read for the visible choices. Indexed type/physical-pool reads
 * subscribe to listings, quantities, bookings and shared stock imports. The
 * current owned catalogue is 405 offers; at most 16 type groups/100 basket lines,
 * 36 cards per group, and one query-local inventory cache. No provider/model calls. */
export const options = query({
  args: { groups:v.array(group), basket:v.array(stockRequest), selectedIds:v.optional(v.array(v.id("listings"))), refresh:v.optional(v.number()) },
  handler:async(ctx,{groups,basket,selectedIds=[]})=>{
    if(groups.length>16||basket.length+selectedIds.length>100||new Set(groups.map(g=>g.key)).size!==groups.length)throw Error("Too many recommendation choices");
    for(const item of basket){
      stockWindow({start:item.start,end:item.end},false);
      if(!Number.isSafeInteger(item.qty??1)||(item.qty??1)<1||(item.qty??1)>100)throw Error("Invalid rental quantity");
    }
    const stockFresh = await hasFreshSharedStock(ctx);
    const records=new Map<string,any>();
    for(const id of new Set([...basket.map(i=>String(i.listingId)),...selectedIds.map(String),...groups.flatMap(g=>g.listingId?[String(g.listingId)]:[])]))records.set(id,await ctx.db.get(id as any));
    const decoratePublic=createPublicListingCopy(ctx),displayById=new Map<string,any>();
    const displayedRecords=await decoratePublic([...records.values()].filter(Boolean));
    for(const listing of displayedRecords)displayById.set(String(listing._id),listing);
    const typeCache=new Map<string,any[]>();
    const evidence=await verifiedKitEvidence(ctx);
    const cache:RentalInventoryCache={records:new Map(records),reservations:new Map<string,any[]>()};
    const precise = await (cache.precision ??= stockTimePrecision(ctx));
    const basketRecords=basket.map(line=>records.get(String(line.listingId))).filter(Boolean);
    const selection=selectedIds.map(id=>records.get(String(id))).filter(Boolean);
    const validWindow=(g:typeof groups[number])=>Number.isSafeInteger(g.start)&&Number.isSafeInteger(g.end)&&g.start!%DAY===0&&g.end!%DAY===0&&g.end!>=g.start!&&g.end!-g.start!<=365*DAY&&
      isAllowedReturnTime(g.pickupTime ?? "")&&isAllowedReturnTime(g.returnTime ?? "")&&(g.start!==g.end||g.returnTime!>g.pickupTime!);
    const sharedWindow = groups.find(validWindow);
    const selectedWindows = new Map(groups.filter(group => group.listingId).map(group => [String(group.listingId), group]));
    const selectedDemand = (listing: any, fallback = sharedWindow) => {
      const window = selectedWindows.get(String(listing._id)) ?? fallback;
      return window && validWindow(window) ? {
        listingId:listing._id,start:window.start!,end:window.end!,pickupTime:window.pickupTime,returnTime:window.returnTime,qty:1,
      } : null;
    };
    const result:Record<string,any>={};
    for(const g of groups){
      if([g.start,g.end].some(value=>value!==undefined&&(!Number.isSafeInteger(value)||value%DAY!==0||!Number.isFinite(new Date(value).getTime()))))throw Error("Invalid recommendation dates");
      const preferred=g.listingId?records.get(String(g.listingId)):null;
      const types=[...new Set(g.types??(preferred?[preferred.itemType??"accessory"]:[]))];
      if(types.length>16||types.some(t=>!/^[a-z-]{1,40}$/.test(t)))throw Error("Invalid recommendation type");
      const candidates=new Map<string,any>();
      for(const type of types){
        if(!typeCache.has(type))typeCache.set(type,await ctx.db.query("listings").withIndex("by_active_itemType",q=>q.eq("active",true).eq("itemType",type as any)).collect());
        for(const l of typeCache.get(type)!)if(isPubliclyBookable(l)&&rentableCandidate(l))candidates.set(String(l._id),l);
      }
      if(preferred)candidates.set(String(preferred._id),preferred);
      for(const l of selection)if(types.includes(l.itemType??"accessory"))candidates.set(String(l._id),l);
      const displayedCandidates=await decoratePublic([...candidates.values()]);
      for(const listing of displayedCandidates)displayById.set(String(listing._id),listing);
      const preferredDisplay=preferred?displayById.get(String(preferred._id))??preferred:null;
      const candidateDisplays=new Map(displayedCandidates.map((listing:any)=>[String(listing._id),listing]));
      const ready=validWindow(g),days=Number.isSafeInteger(g.start)&&Number.isSafeInteger(g.end)&&g.end!>=g.start!
        ?rentalPricingDays(g.start!,g.end!,g.pickupTime,g.returnTime):1;
      const selectedFor=(candidate:any)=>selection.filter(l=>l._id!==candidate._id&&(MULTI.has(candidate.itemType)||l.itemType!==candidate.itemType));
      const sourceLines = g.replaceListingId === undefined ? [] : basket.filter(line =>
        line.listingId === g.replaceListingId && line.start === g.start && line.end === g.end &&
        (line.pickupTime || null) === (g.pickupTime || null) && (line.returnTime || null) === (g.returnTime || null));
      const source = sourceLines.length === 1 && (sourceLines[0].qty ?? 1) === 1 ? sourceLines[0] : null;
      const replacementSourceUnconfirmed = !!g.replaceListingId && !source;
      const retainedBasket=basket.filter(line=>line!==source);
      const contextBasket=retainedBasket.map(line=>records.get(String(line.listingId))).filter(Boolean);
      const rankingContext=[...contextBasket,...selection,...(preferred?[preferred]:[])];
      const cameraMounts=[...new Set(rankingContext.filter((item:any)=>item.itemType==="camera-body").flatMap((item:any)=>parseMounts(item.specs?.mount)))];
      const options=[];
      for(const l of candidates.values()){
        const publicListing=candidateDisplays.get(String(l._id))??l;
        cache.records.set(String(l._id),l);
        const chosen=selectedFor(l),context=[...contextBasket,...chosen];
        let available:boolean|null=null;
        if(replacementSourceUnconfirmed||!isPubliclyBookable(l)||!rentableCandidate(l))available=false;
        else if(ready&&stockFresh){
          const units=new Set((l.components??[]).map((c:any)=>String(c.inventoryUnitId)));
          const candidateDemand = {listingId:l._id,start:g.start!,end:g.end!,pickupTime:g.pickupTime,returnTime:g.returnTime,qty:1};
          const overlappingBasket = retainedBasket.filter(line => mayShareStockWindow(line,candidateDemand,precise));
          const unknownDemand = overlappingBasket.some(line => hasUnknownBasketInventory(records.get(String(line.listingId))));
          const retained = overlappingBasket.filter(line => records.get(String(line.listingId))?.components?.some((c:any)=>units.has(String(c.inventoryUnitId))));
          const other=chosen.filter(r=>(r.components??[]).some((c:any)=>units.has(String(c.inventoryUnitId))))
            .map(r=>selectedDemand(r,g))
            .filter(demand => !demand || mayShareStockWindow(demand,candidateDemand,precise));
          if (!unknownDemand && other.every(demand => demand !== null)) {
            try{await assertRentalInventory(ctx,[...retained.map(line=>({...line,qty:line.qty??1})),...other,candidateDemand],undefined,cache);available=days>=(l.minimumRentalDays??1);}
            catch(error){available=error instanceof RentalInventoryUnavailableError ? false : null;}
          }
        }
        const price=quote(l.pricing,days),total=price.total;
        const requestCompatible=recommendationCompatible(l,context,evidence);
        options.push({...describe(publicListing),bookable:isPubliclyBookable(l)&&rentableCandidate(l),available,availabilityStatus:stockFresh&&(!ready||available!==null)?"checked":"refresh_required",needsTimes:!ready,requestCompatible,automaticEligible:isPubliclyBookable(l)&&rentableCandidate(l)&&requestCompatible,
          start:g.start===undefined?null:new Date(g.start).toISOString().slice(0,10),end:g.end===undefined?null:new Date(g.end).toISOString().slice(0,10),
          pickupTime:g.pickupTime??null,returnTime:g.returnTime??null,days,perDay:Math.round(total/days*100)/100,total,deposit:l.depositAmount??0});
      }
      options.sort((a,b)=>Number(b.available===true&&b.automaticEligible)-Number(a.available===true&&a.automaticEligible)||Number(b.automaticEligible)-Number(a.automaticEligible)||bundleContentSimilarity(preferredDisplay,b)-bundleContentSimilarity(preferredDisplay,a)||lensPriority(b.title,cameraMounts)-lensPriority(a.title,cameraMounts)||b.demandScore-a.demandScore||a.total-b.total||String(a._id).localeCompare(String(b._id)));
      result[g.key]={options:options.slice(0,36),selection:options.filter(o=>selectedIds.includes(o._id)),preferred:options.find(o=>o._id===g.listingId)??null,ready,replacementSourceUnconfirmed};
    }
    let selectionOk:boolean|null=selection.length===0?true:null;
    const selectionDemands = selection.map(listing => selectedDemand(listing));
    if(selection.length && stockFresh && selectionDemands.every(demand => demand !== null)){
      try{await assertRentalInventory(ctx,[...basket.map(line=>({...line,qty:line.qty??1})),...selectionDemands],undefined,cache);selectionOk=true;}
      catch(error){selectionOk=error instanceof RentalInventoryUnavailableError ? false : null;}
    }
    // Wall-clock expiry alone does not invalidate a reactive query. Tell the
    // visible client exactly when an expiring hold needs a fresh evaluation.
    let nextRefreshAt=Date.now()+5*60000;
    for(const rows of cache.reservations.values())for(const row of rows)if(row.status==="hold"&&row.holdExpiresAt>Date.now())nextRefreshAt=Math.min(nextRefreshAt,row.holdExpiresAt+50);
    const stockState=await readSharedStockState(ctx);
    try{const checkedAt=JSON.parse(stockState?.cursor??"null")?.checkedAt,precise=cache.precision?await cache.precision:false;if(Number.isSafeInteger(checkedAt)&&(checkedAt+5*60000>Date.now()||precise))nextRefreshAt=Math.min(nextRefreshAt,checkedAt+5*60000+50);}catch{}
    return {groups:result,basket:basketRecords.map(l=>describe(displayById.get(String(l._id))??l)),selected:selection.map(l=>describe(displayById.get(String(l._id))??l)),compatibilityKits:evidence,selectionOk,stockStatus:stockFresh?"fresh":"refresh_required",nextRefreshAt};
  },
});

const checkoutAccessoryLine = v.object({
  listingId: v.id("listings"), start: v.number(), end: v.number(),
  pickupTime: v.optional(v.string()), returnTime: v.optional(v.string()),
  offerType: v.optional(v.string()),
});
const CHECKOUT_ACCESSORY_CATALOG_LIMIT = 500;

/** The checkout accessory shelf only returns fresh, physically available matches.
 * It is advisory; checkout recalculates the ladder and rechecks inventory before payment. */
export const checkoutAccessoryOffers = query({
  args: { items: v.array(checkoutAccessoryLine), readAttempt: v.optional(v.number()) },
  handler: async (ctx, { items }) => {
    if (!items.length || items.length > 100) throw Error("Refresh your basket before viewing accessory offers.");
    const offerCount = items.filter(item => item.offerType === CHECKOUT_ACCESSORY_OFFER).length;
    if (offerCount > CHECKOUT_ACCESSORY_OFFER_LIMIT) throw Error("Choose up to three checkout accessories.");
    const validWindow = (item: typeof items[number]) => Number.isSafeInteger(item.start) && Number.isSafeInteger(item.end) &&
      Number.isFinite(new Date(item.start).getTime()) && Number.isFinite(new Date(item.end).getTime()) &&
      item.start % DAY === 0 && item.end % DAY === 0 && item.end >= item.start && item.end - item.start <= 365 * DAY &&
      isAllowedReturnTime(item.pickupTime ?? "") && isAllowedReturnTime(item.returnTime ?? "") &&
      (item.start !== item.end || item.returnTime! > item.pickupTime!);
    if (items.some(item => !validWindow(item))) return { offers: [], status: "times_needed" as const, percent: null };

    const stockFresh = await hasFreshSharedStock(ctx);
    if (!stockFresh) return { offers: [], status: "refresh_required" as const, percent: null };

    const records = new Map<string, any>();
    for (const item of items) records.set(String(item.listingId), await ctx.db.get(item.listingId));
    if ([...records.values()].some(hasUnknownBasketInventory))
      return { offers: [], status: "refresh_required" as const, percent: null };
    if ([...records.values()].some(row => !isPubliclyBookable(row)))
      return { offers: [], status: "not_eligible" as const, percent: null };
    const reviewBudget = accessoryReviewReadBudget();
    for (const item of items.filter(item => item.offerType === CHECKOUT_ACCESSORY_OFFER)) {
      const row = records.get(String(item.listingId));
      if (!isCheckoutAccessory({ ...row, catalogItemType: row.itemType ?? null }) ||
          !await reviewedAccessoryOnly(ctx, row, reviewBudget))
        return { offers: [], status: reviewBudget.exhausted ? "refresh_required" as const : "not_eligible" as const, percent: null };
    }
    const baseLines = items.flatMap(item => {
      if (item.offerType === CHECKOUT_ACCESSORY_OFFER) return [];
      const row = records.get(String(item.listingId));
      const listing = { ...row, itemType: row.itemType ?? deriveItemType(row.title), catalogItemType: row.itemType ?? null, _id: String(row._id), listingId: String(row._id) };
      return [{ item, listing }];
    });
    const baseSubtotal = baseLines.reduce((sum, line) => {
      const days = rentalPricingDays(line.item.start, line.item.end, line.item.pickupTime, line.item.returnTime);
      return sum + quote(line.listing.pricing, days).total;
    }, 0);
    const percent = checkoutAccessoryPercent(baseSubtotal);
    if (percent === null || !baseLines.length || offerCount >= CHECKOUT_ACCESSORY_OFFER_LIMIT)
      return { offers: [], status: "not_eligible" as const, percent };

    const evidence = await verifiedKitEvidence(ctx);
    const base = baseLines.map(line => line.listing);
    const usedIds = new Set(items.filter(item => item.offerType === CHECKOUT_ACCESSORY_OFFER).map(item => String(item.listingId)));
    const candidateRows = await ctx.db.query("listings").withIndex("by_active", q => q.eq("active", true)).take(CHECKOUT_ACCESSORY_CATALOG_LIMIT + 1);
    if (candidateRows.length > CHECKOUT_ACCESSORY_CATALOG_LIMIT)
      return { offers: [], status: "refresh_required" as const, percent: null };
    const candidates = candidateRows.flatMap(row => {
      const listing = { ...row, itemType: row.itemType ?? deriveItemType(row.title), catalogItemType: row.itemType ?? null, _id: String(row._id), listingId: String(row._id) };
      if (!isCheckoutAccessory(listing) || usedIds.has(String(row._id)) || rentalUnavailable(row) || !rentableCandidate(listing) ||
          !listingImages(row).length || !checkoutAccessoryCompatible(listing, base, evidence)) return [];
      const windows = baseLines.flatMap(matching => {
        if (!checkoutAccessoryCompatible(listing, [matching.listing], evidence) || checkoutAccessoryAlreadySupplied(listing, matching.item, baseLines)) return [];
        const days = rentalPricingDays(matching.item.start, matching.item.end, matching.item.pickupTime, matching.item.returnTime);
        if (days < (row.minimumRentalDays ?? 1)) return [];
        return [{ matching, days, total: quote(row.pricing, days).total }];
      });
      return windows.length ? [{ row, listing, windows }] : [];
    }).sort((left, right) => (right.row.demandScore ?? 0) - (left.row.demandScore ?? 0) || left.windows[0].total - right.windows[0].total || String(left.row._id).localeCompare(String(right.row._id)));

    const cache: RentalInventoryCache = { records: new Map(records), reservations: new Map() };
    const selected = items.map(item => ({ listingId: item.listingId, start: item.start, end: item.end, pickupTime: item.pickupTime, returnTime: item.returnTime, qty: 1 }));
    try { await assertRentalInventory(ctx, selected, undefined, cache); }
    catch (error) {
      return { offers: [], status: error instanceof RentalInventoryUnavailableError ? "not_eligible" as const : "refresh_required" as const, percent: null };
    }
    const offers: any[] = [];
    let stockReadFailed = false;
    for (const candidate of candidates) {
      if (offers.length >= CHECKOUT_ACCESSORY_OFFER_LIMIT - offerCount) break;
      // The listing's type/title alone cannot prove that a mixed kit excludes cameras or lenses.
      if (!await reviewedAccessoryOnly(ctx, candidate.row, reviewBudget)) {
        if (reviewBudget.exhausted) { stockReadFailed = true; break; }
        continue;
      }
      cache.records.set(String(candidate.row._id), candidate.row);
      let availableWindow: typeof candidate.windows[number] | undefined;
      for (const window of candidate.windows) {
        try {
          await assertRentalInventory(ctx, [...selected, { listingId: candidate.row._id, start: window.matching.item.start,
            end: window.matching.item.end, pickupTime: window.matching.item.pickupTime,
            returnTime: window.matching.item.returnTime, qty: 1 }], undefined, cache);
          availableWindow = window;
          break;
        } catch (error) {
          if (!(error instanceof RentalInventoryUnavailableError)) stockReadFailed = true;
        }
      }
      if (!availableWindow) continue;
      const { matching, days, total } = availableWindow;
      const images = listingImages(candidate.row);
      const discounted = checkoutAccessoryTotals(total, percent);
      offers.push({ listingId: candidate.row._id, slug: candidate.row.slug, title: candidate.row.title,
        itemType: candidate.listing.itemType, heroImage: images[0], imageSources: images,
        start: new Date(matching.item.start).toISOString().slice(0, 10),
        end: new Date(matching.item.end).toISOString().slice(0, 10),
        pickupTime: matching.item.pickupTime, returnTime: matching.item.returnTime,
        days, perDay: Math.round(discounted.total / days * 100) / 100,
        originalTotal: total, total: discounted.total, saving: discounted.saving, percent,
        deposit: candidate.row.depositAmount ?? 0,
        availabilityStatus: "checked" as const });
      usedIds.add(String(candidate.row._id));
    }
    if (!offers.length && stockReadFailed) return { offers: [], status: "refresh_required" as const, percent: null };
    return { offers, status: "ready" as const, percent };
  },
});
