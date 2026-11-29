import { v } from "convex/values";
import { stockWindow } from "./stockWindows";
export const stockRequestFields={listingId:v.id("listings"),start:v.number(),end:v.number(),pickupTime:v.optional(v.union(v.string(),v.null())),returnTime:v.optional(v.union(v.string(),v.null())),qty:v.optional(v.number())};
export const stockRequest=v.object(stockRequestFields);
export function validateCartStockItems(items: Array<{start:number;end:number;qty?:number}>, allowEmpty = true) {
  if ((!allowEmpty && !items.length) || items.length > 100) throw Error("Invalid basket stock request");
  for (const item of items) {
    if (!Number.isSafeInteger(item.qty ?? 1) || (item.qty ?? 1) < 1 || (item.qty ?? 1) > 100) throw Error("Invalid rental quantity");
    if (!Number.isSafeInteger(item.start) || !Number.isSafeInteger(item.end) || item.end - item.start > 365 * 86400000) throw Error("Invalid basket stock request");
    stockWindow({start:item.start,end:item.end},false);
  }
}
