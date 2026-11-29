import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { bookingStockLines, londonRentalInstant, rentalWindow } from "../shared/rentalWindow";
import { assertRentalAllocation } from "./lib/rentalAllocation";
import { assertRentalInventory } from "./lib/rentalInventory";
import { storedBookingComponents } from "./lib/bookingComponentAllocation";
import { hasBlockingRentalOperation } from "./lib/rentalOperationFence";
import { stockTimePrecision } from "./lib/stockWindows";
import { inventoryCapacity } from "./lib/inventoryCapacity";
import { reservationOccupancy } from "./lib/reservationOccupancy";
import { peak, overlappingIntervals } from "./availability";

const canonical = (value: any): any => Array.isArray(value) ? value.map(canonical) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;

async function prepareMapping(ctx: MutationCtx, args: { proposalId: Id<"active_exchange_proposals"> }) {
    if (process.env.ACTIVE_EXCHANGE_MAPPING_ENABLED !== "enabled") throw Error("Active exchange stock mapping is unavailable.");
    const proposal = await ctx.db.get(args.proposalId);
    const booking = proposal ? await ctx.db.get(proposal.bookingId) : null;
    if (!proposal || proposal.status !== "accepted" || !proposal.acceptedAt || !proposal.interestAcknowledgement || proposal.interestAcknowledgement.quoteSnapshot !== proposal.quoteSnapshot || proposal.interestAcknowledgement.acknowledgedAt !== proposal.acceptedAt || proposal.interestAcknowledgement.deltaPence !== proposal.quote?.deltaPence || !proposal.exchangeTime || !booking || booking.status !== "active" || booking.accountId !== proposal.accountId || hasBlockingRentalOperation(booking) || !Number.isSafeInteger(booking.rmv2Revision) || booking.rmv2Revision! < 1) throw Error("The active exchange needs review.");
    if (!await stockTimePrecision(ctx)) throw Error("The manager stock window is not fresh.");
    const lines = bookingStockLines<any>(booking);
    if (!Number.isSafeInteger(proposal.lineIndex) || JSON.stringify(canonical(lines[proposal.lineIndex])) !== JSON.stringify(canonical(proposal.oldLine)) || !proposal.replacementLineInstanceId || proposal.newLine?.lineInstanceId !== proposal.replacementLineInstanceId) throw Error("The exchange item identity changed.");
    if (proposal.newLine?.qty !== proposal.oldLine?.qty || ["start", "end", "pickupTime", "returnTime"].some(field => (proposal.newLine?.[field] ?? null) !== (proposal.oldLine?.[field] ?? null)) || String(proposal.newLine?.listingId) === String(proposal.oldLine?.listingId)) throw Error("The replacement item or rental window changed.");
    try {
      const quote = JSON.parse(proposal.quoteSnapshot);
      const listing = await ctx.db.get(proposal.newLine.listingId as Id<"listings">);
      if (!Array.isArray(quote) || quote.length !== 6 || !listing || JSON.stringify(canonical(quote[1])) !== JSON.stringify(canonical(listing.pricing)) || JSON.stringify(canonical(quote[2])) !== JSON.stringify(canonical(listing.components)) || JSON.stringify(canonical({ ...quote[3], lineInstanceId: proposal.replacementLineInstanceId })) !== JSON.stringify(canonical(proposal.newLine)) || JSON.stringify(canonical(quote[4])) !== JSON.stringify(canonical(proposal.quote)) || JSON.stringify(canonical(quote[5])) !== JSON.stringify(canonical(proposal.exchangeTime))) throw Error("mismatch");
    } catch { throw Error("The accepted exchange estimate changed."); }
    const exchangeAt = londonRentalInstant(proposal.exchangeTime.day, proposal.exchangeTime.time);
    const originalWindow = rentalWindow(proposal.oldLine, true);
    if (exchangeAt <= originalWindow.start || exchangeAt >= originalWindow.end) throw Error("The exchange time is outside the rental.");
    const stagedLines = lines.map((line,index) => index === proposal.lineIndex ? { ...proposal.newLine, start: proposal.exchangeTime!.day, pickupTime: proposal.exchangeTime!.time } : line);
    await assertRentalInventory(ctx, stagedLines, booking._id);
    const reservations = await ctx.db.query("reservations").withIndex("by_booking", query => query.eq("bookingId", booking._id)).take(501);
    if (reservations.length > 500 || reservations.some(row => row.status === "hold") || await assertRentalAllocation(ctx, booking, reservations) !== "precise") throw Error("The original allocation needs a precise stock check.");
    const managerUnits = new Map<string, Id<"inventory_units">>();
    type Item = { itemId: string; start: number; returnAt: number; quantity: number };
    const oldItems: Item[] = [], newItems: Item[] = [];
    const add = async (line: any, start: number, end: number, output: Item[], replacement: boolean) => {
      const listing = await ctx.db.get(line.listingId as Id<"listings">);
      if (!listing || replacement && (!listing.active || listing.suppressed || listing.marketingOnly)) throw Error("The equipment listing needs review.");
      const components = replacement ? listing.components : await storedBookingComponents(ctx, line, booking._id) ?? listing.components;
      if (!components?.length || !Number.isSafeInteger(line.qty) || line.qty < 1) throw Error("The equipment component mapping needs review.");
      for (const component of components) {
        const unit = await ctx.db.get(component.inventoryUnitId as Id<"inventory_units">);
        const itemId = unit?.rmv2ItemId;
        if (typeof itemId !== "string" || !itemId || !Number.isSafeInteger(component.qty) || component.qty < 1 || managerUnits.has(itemId) && managerUnits.get(itemId) !== component.inventoryUnitId) throw Error("The manager component mapping needs review.");
        managerUnits.set(itemId, component.inventoryUnitId as Id<"inventory_units">);
        const quantity = component.qty * line.qty;
        if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 20) throw Error("The equipment quantity needs review.");
        output.push({ itemId, start, returnAt: end, quantity });
      }
    };
    const lineWindows: Array<{lineIndex:number;oldLineInstanceId:string;replacementLineInstanceId?:string;oldItems:Item[];newItems:Item[]}> = [];
    for (const [index, line] of lines.entries()) {
      if(typeof line.lineInstanceId!=="string"||!line.lineInstanceId||lines.some((other,otherIndex)=>otherIndex!==index&&other.lineInstanceId===line.lineInstanceId))throw Error("The exchange line identity needs review.");
      const window = rentalWindow(line, true);
      const lineOld:Item[]=[],lineNew:Item[]=[];
      await add(line, window.start, window.end, lineOld, false);
      if (index === proposal.lineIndex) {
        await add(line, window.start, exchangeAt, lineNew, false);
        await add(proposal.newLine, exchangeAt, window.end, lineNew, true);
      } else await add(line, window.start, window.end, lineNew, false);
      oldItems.push(...lineOld);newItems.push(...lineNew);
      lineWindows.push({lineIndex:index,oldLineInstanceId:line.lineInstanceId,...(index===proposal.lineIndex?{replacementLineInstanceId:proposal.replacementLineInstanceId}:{}),oldItems:lineOld,newItems:lineNew});
    }
    const aggregate = (items: Item[]) => {
      const rows = new Map<string, Item>();
      for (const item of items) {
        const key = JSON.stringify([item.itemId,item.start,item.returnAt]), previous = rows.get(key);
        const quantity = item.quantity + (previous?.quantity ?? 0);
        if (!Number.isSafeInteger(quantity) || quantity > 20) throw Error("The equipment quantity needs review.");
        rows.set(key, { ...item, quantity });
      }
      return [...rows.values()].sort((left,right) => left.itemId.localeCompare(right.itemId) || left.start-right.start || left.returnAt-right.returnAt);
    };
    const mapping = { proposalId: proposal._id, bookingId: booking._id, bookingRevision: booking.rmv2Revision!, managerRequestId: `exchange_${proposal._id}`, exchangeAt, quoteSnapshot: proposal.quoteSnapshot, oldItems: aggregate(oldItems), newItems: aggregate(newItems), lineWindows:lineWindows.map(row=>({...row,oldItems:aggregate(row.oldItems),newItems:aggregate(row.newItems)})), unitBindings: [...managerUnits].map(([itemId,inventoryUnitId])=>({itemId,inventoryUnitId})).sort((left,right)=>left.itemId.localeCompare(right.itemId)), state: "mapping_only" as const };
    const prior = await ctx.db.query("active_exchange_stock_mappings").withIndex("by_proposal", query => query.eq("proposalId", proposal._id)).unique();
    if (prior) {
      const { _id, _creationTime, createdAt, ...saved } = prior;
      if (JSON.stringify(canonical(saved)) !== JSON.stringify(canonical(mapping))) throw Error("The saved exchange stock mapping changed.");
      return { id: _id, replayed: true, stockReserved: false as const };
    }
    const id = await ctx.db.insert("active_exchange_stock_mappings", { ...mapping, createdAt: Date.now() });
    return { id, replayed: false, stockReserved: false as const };
}

export const prepare = internalMutation({ args: { proposalId: v.id("active_exchange_proposals") }, handler: prepareMapping });

export const claimLocal = internalMutation({
  args: { proposalId: v.id("active_exchange_proposals") },
  handler: async (ctx, args) => {
    if (process.env.ACTIVE_EXCHANGE_LOCAL_CLAIM_ENABLED !== "enabled") throw Error("Active exchange local claims are unavailable.");
    const prior = await ctx.db.query("active_exchange_local_claims").withIndex("by_proposal", query => query.eq("proposalId", args.proposalId)).unique();
    if (prior) {
      const booking = await ctx.db.get(prior.bookingId);
      const mapping = await ctx.db.get(prior.mappingId);
      const proposal = await ctx.db.get(args.proposalId);
      const rows = await Promise.all(prior.reservationIds.map(id => ctx.db.get(id)));
      if (!booking || !mapping || !proposal || proposal.status !== "accepted" || proposal.bookingId !== prior.bookingId || mapping.proposalId !== args.proposalId || mapping.bookingId !== prior.bookingId || mapping.quoteSnapshot !== proposal.quoteSnapshot || booking.rmv2Revision !== mapping.bookingRevision || booking.activeExchangeProposalId !== args.proposalId || rows.length !== prior.reservationSnapshot.length || rows.some((row,index) => !row || row.status !== "active" || row.source !== "site" || row.endExclusive !== true || row.turnaroundBufferMinutes !== 60 || row.externalRef !== `active-exchange:${args.proposalId}` || row.bookingId !== prior.bookingId || row.inventoryUnitId !== prior.reservationSnapshot[index].inventoryUnitId || row.start !== prior.reservationSnapshot[index].start || row.end !== prior.reservationSnapshot[index].end || row.qty !== prior.reservationSnapshot[index].qty)) throw Error("The local stock claim needs review.");
      return { id: prior._id, replayed: true, localStockReserved: true as const, managerStockReserved: false as const };
    }
    const prepared = await prepareMapping(ctx, args);
    const mapping = await ctx.db.get(prepared.id);
    const proposal = await ctx.db.get(args.proposalId);
    const booking = mapping ? await ctx.db.get(mapping.bookingId) : null;
    if (!mapping || !proposal || !booking || hasBlockingRentalOperation(booking) || booking.rmv2Revision !== mapping.bookingRevision) throw Error("The active exchange needs review.");
    const returns=(proposal.evidence??[]).filter(row=>row.kind==="old_return"&&row.lineInstanceId===proposal.oldLine?.lineInstanceId);
    const originalStart=rentalWindow(proposal.oldLine,true).start;
    if (!returns.length || returns.some(row=>!Number.isSafeInteger(row.quantity)||row.quantity<1||!Number.isSafeInteger(row.occurredAt)||row.occurredAt<originalStart||row.occurredAt>mapping.exchangeAt||row.occurredAt>Date.now()) || returns.reduce((sum,row)=>sum+row.quantity,0)!==proposal.oldLine?.qty) throw Error("The original equipment return needs review.");
    const claims: Array<{ itemId: string; start: number; end: number; quantity: number }> = [];
    for (const itemId of new Set([...mapping.oldItems, ...mapping.newItems].map(item => item.itemId))) {
      const rows = [...mapping.oldItems, ...mapping.newItems].filter(item => item.itemId === itemId);
      const boundaries = [...new Set(rows.flatMap(item => [item.start,item.returnAt + 3600000]))].sort((left,right)=>left-right);
      for (let index=0; index<boundaries.length-1; index++) {
        const start=boundaries[index],end=boundaries[index+1];
        const total=(items:typeof mapping.oldItems)=>items.filter(item=>item.itemId===itemId&&item.start<=start&&item.returnAt+3600000>start).reduce((sum,item)=>sum+item.quantity,0);
        const quantity=total(mapping.newItems)-total(mapping.oldItems);
        if(quantity>0)claims.push({itemId,start,end,quantity});
      }
    }
    if (!claims.length || claims.length>256) throw Error("The incremental exchange stock needs review.");
    for (const binding of mapping.unitBindings) {
      const requested=claims.filter(row=>row.itemId===binding.itemId);
      if(!requested.length)continue;
      const unit=await ctx.db.get(binding.inventoryUnitId), owned=inventoryCapacity(unit);
      if(owned===null)throw Error("The replacement stock needs review.");
      const rows=await ctx.db.query("reservations").withIndex("by_unit",query=>query.eq("inventoryUnitId",binding.inventoryUnitId)).take(1001);
      if(rows.length>1000)throw Error("The replacement stock history needs review.");
      const existing=(await Promise.all(rows.map(row=>reservationOccupancy(ctx,row)))).filter((row):row is NonNullable<typeof row>=>row!==null);
      const proposed=requested.map(row=>({start:row.start,end:row.end,qty:row.quantity,endExclusive:true}));
      if(proposed.some(row=>peak(overlappingIntervals([...existing,...proposed],row.start,row.end,true))>owned))throw Error("The replacement stock is no longer available.");
    }
    const reservationIds: Id<"reservations">[]=[];
    const reservationSnapshot: Array<{inventoryUnitId:Id<"inventory_units">;start:number;end:number;qty:number}>=[];
    for(const row of claims){
      const binding=mapping.unitBindings.find(value=>value.itemId===row.itemId);
      if(!binding)throw Error("The manager component mapping needs review.");
      reservationIds.push(await ctx.db.insert("reservations",{bookingId:booking._id,listingId:proposal.newLine.listingId,inventoryUnitId:binding.inventoryUnitId,start:row.start,end:row.end,qty:row.quantity,endExclusive:true,turnaroundBufferMinutes:60,source:"site",status:"active",externalRef:`active-exchange:${args.proposalId}`}));
      reservationSnapshot.push({inventoryUnitId:binding.inventoryUnitId,start:row.start,end:row.end,qty:row.quantity});
    }
    await ctx.db.patch(booking._id,{activeExchangeProposalId:args.proposalId});
    const id=await ctx.db.insert("active_exchange_local_claims",{proposalId:args.proposalId,bookingId:booking._id,mappingId:mapping._id,reservationIds,reservationSnapshot,createdAt:Date.now()});
    if(process.env.ACTIVE_EXCHANGE_MANAGER_DISPATCH_ENABLED==="enabled"){
      const operationId=await ctx.db.insert("active_exchange_manager_operations",{proposalId:args.proposalId,bookingId:booking._id,mappingId:mapping._id,localClaimId:id,state:"evidence",attempts:0,createdAt:Date.now(),updatedAt:Date.now()});
      await ctx.scheduler.runAfter(0,(internal as any).activeExchangeManagerDispatch.run,{operationId});
    }
    return {id,replayed:false,localStockReserved:true as const,managerStockReserved:false as const};
  },
});
