import { action, internalAction, internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { internalMutation as fencedInternalMutation, mutation as fencedMutation } from "./fencedMutations";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { v } from "convex/values";
import { assertAdmin, checkAdminToken } from "./adminAuth";
import { automaticMarketingFields, isMarketingOnly, marketingRedirect } from "./lib/marketingInventory";
import { listingImages } from "./lib/catalogImages";
import { bumpCatalogRevision } from "./lib/catalogRevision";
import { queueOwnerNotification } from "./lib/adminPush";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";

const changeValidator = v.object({ listingId: v.id("listings"), marketingOnly: v.union(v.boolean(), v.null()), expectedUpdatedAt: v.optional(v.number()) });
const managerResultValidator = v.object({ productId: v.number(), marketingOnly: v.boolean(), mode: v.union(v.literal("automatic"), v.literal("manual")), updatedAt: v.number() });
type SaveConflict = { listingId: Id<"listings">; reason: "changed" | "removed"; latestUpdatedAt: number | null; marketingOnly: boolean | null };
type PreflightRejection = "conflict" | "source_identity" | "duplicate_product";
const rejectionMessage: Record<PreflightRejection, string> = {
  conflict: "A listing was removed or a tag changed in another session. Review the latest list before saving.",
  source_identity: "A manager listing is missing its source identity. Review the listing before saving.",
  duplicate_product: "The same manager listing occurs more than once. Review the list before saving.",
};
const MANAGER_MARKETING_BATCH_SIZE = 50;

function managerChunkRequestId(requestId: string, chunkIndex: number) {
  return `${requestId.slice(0, 24)}${chunkIndex.toString(16).padStart(12, "0")}`;
}

type ManagerChange = { productId: number; marketingOnly: boolean | null; expectedUpdatedAt?: number };
type ManagerResult = { productId: number; marketingOnly: boolean; mode: "automatic" | "manual"; updatedAt: number };

async function fetchManagerReceipts(requestId: string, managerChanges: ManagerChange[]): Promise<ManagerResult[]> {
  const configured = process.env.RMV2_WEBHOOK_URL, secret = process.env.RMV2_MARKETING_WRITE_SECRET;
  if (!configured || !secret) throw Error("The manager connection is not configured. Your choices are preserved; retry later.");
  let base: URL;
  try { base = new URL(configured); } catch { throw Error("The manager connection is invalid."); }
  if (base.protocol !== "https:" || !/^[a-z0-9-]+\.convex\.site$/.test(base.hostname) || base.username || base.password || base.port || base.search || base.hash || base.pathname !== "/dbcinema/booking-sync") throw Error("The manager connection is invalid.");
  const results: ManagerResult[] = [];
  for (let offset = 0; offset < managerChanges.length; offset += MANAGER_MARKETING_BATCH_SIZE) {
    const chunkIndex = offset / MANAGER_MARKETING_BATCH_SIZE;
    const changes = managerChanges.slice(offset, offset + MANAGER_MARKETING_BATCH_SIZE);
    const chunkRequestId = managerChunkRequestId(requestId, chunkIndex);
    const response = await fetch(new URL("/dbcinema/storefront-marketing-write", base), { method: "POST", redirect: "error", signal: AbortSignal.timeout(20000), headers: { "content-type": "application/json", "x-dbcinema-sync-token": secret }, body: JSON.stringify({ protocolVersion: 1, requestId: chunkRequestId, changes }) });
    if (!response.ok) throw Error("Rental Manager did not confirm the save. Your choices are preserved; retry or review conflicts.");
    const receipt = await response.json();
    if (receipt?.protocolVersion !== 1 || receipt.status !== "success" || receipt.requestId !== chunkRequestId || !Array.isArray(receipt.results) || receipt.results.length !== changes.length) throw Error("Rental Manager returned an incomplete receipt. Your choices are preserved.");
    results.push(...receipt.results);
  }
  return results;
}

export const list = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    if (!checkAdminToken(token)) return { authorized: false, items: [] };
    const rows = await ctx.db.query("listings").collect();
    return { authorized: true, items: rows.map(l => ({
      _id: l._id, title: l.title, category: l.category, active: l.active,
      heroImage: listingImages(l)[0] ?? null,
      marketingOnly: isMarketingOnly(l), source: l.marketingOnlySource ?? "auto",
      automaticMatch: !!marketingRedirect(l), updatedAt: l.marketingOnlyUpdatedAt,
    })).sort((a,b) => a.title.localeCompare(b.title)) };
  },
});

export const save = fencedMutation({
  args: { token: v.string(), changes: v.array(v.object({
    listingId: v.id("listings"), marketingOnly: v.union(v.boolean(), v.null()),
    expectedUpdatedAt: v.optional(v.number()),
  })) },
  handler: async (ctx, { token, changes }) => {
    await assertAdmin(ctx, token, "marketingAdmin.save");
    if (changes.length > 500 || new Set(changes.map(c => c.listingId)).size !== changes.length)
      throw Error("Choose up to 500 distinct listings per save.");
    const rows = await Promise.all(changes.map(async c => {
      const listing = await ctx.db.get(c.listingId);
      if (!listing) throw Error("A listing was removed. Discard changes and review the list again.");
      if ((listing.marketingOnlyUpdatedAt ?? 0) !== (c.expectedUpdatedAt ?? 0))
        throw Error("A tag changed in another session. Discard changes and review the latest list.");
      return { listing, change: c };
    }));
    if (rows.some(row => row.listing.marketingOnlySource === "rental_manager")) {
      await ctx.db.insert("marketing_saved_drafts", { changes, createdAt: Date.now() });
      return { saved: 0, draftSaved: true };
    }
    const at = rows.reduce((value, row) => Math.max(value, (row.listing.marketingOnlyUpdatedAt ?? 0) + 1), Date.now());
    for (const { listing, change } of rows) await ctx.db.patch(listing._id, {
      marketingOnly: change.marketingOnly ?? !!marketingRedirect(listing),
      marketingOnlySource: change.marketingOnly === null ? "auto" : "admin",
      marketingOnlyUpdatedAt: at,
    });
    if (rows.length) await bumpCatalogRevision(ctx);
    return { saved: rows.length };
  },
});

export const savedDrafts = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    if (!checkAdminToken(token)) return { authorized: false as const, drafts: [] };
    const drafts = await ctx.db.query("marketing_saved_drafts").withIndex("by_created", q => q).order("desc").take(10);
    return { authorized: true as const, drafts };
  },
});

export const removeSavedDraft = mutation({
  args: { token: v.string(), draftId: v.id("marketing_saved_drafts") },
  handler: async (ctx, { token, draftId }) => {
    await assertAdmin(ctx, token, "marketingAdmin.removeSavedDraft");
    if (await ctx.db.get(draftId)) await ctx.db.delete(draftId);
  },
});

export const prepareSave = internalMutation({
  args: { requestId: v.string(), changes: v.array(changeValidator), conflictRecovery: v.optional(v.boolean()) },
  handler: async (ctx, { requestId, changes, conflictRecovery }) => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) throw Error("Invalid save identifier.");
    if (!changes.length || changes.length > 500 || new Set(changes.map(change => change.listingId)).size !== changes.length) throw Error("Choose between 1 and 500 distinct listings.");
    const requestBody = JSON.stringify(changes);
    const existing = await ctx.db.query("marketing_save_operations").withIndex("by_request", q => q.eq("requestId", requestId)).unique();
    if (existing) {
      if (existing.requestBody !== requestBody) throw Error("This save identifier was already used for different choices.");
      return existing;
    }
    const reject = async (rejection: PreflightRejection, conflicts?: SaveConflict[]) => {
      if (!conflictRecovery) throw Error(rejectionMessage[rejection]);
      // Bind the terminal result to the request ID before allowing a new choice.
      const id = await ctx.db.insert("marketing_save_operations", { requestId, requestBody, changes, state: "rejected", rejection, ...(conflicts ? { conflicts } : {}), createdAt: Date.now() });
      return await ctx.db.get(id);
    };
    const listings = await Promise.all(changes.map(change => ctx.db.get(change.listingId)));
    const conflicts: SaveConflict[] = [];
    for (const [index, change] of changes.entries()) {
      const listing = listings[index];
      if (!listing) conflicts.push({ listingId: change.listingId, reason: "removed", latestUpdatedAt: null, marketingOnly: null });
      else if ((listing.marketingOnlyUpdatedAt ?? 0) !== (change.expectedUpdatedAt ?? 0)) conflicts.push({ listingId: change.listingId, reason: "changed", latestUpdatedAt: listing.marketingOnlyUpdatedAt ?? 0, marketingOnly: isMarketingOnly(listing) });
    }
    if (conflicts.length) {
      // The rejection is a durable result for this request ID. A later replay must
      // never become an external write, even if the listing changes again.
      return await reject("conflict", conflicts);
    }
    if (listings.some(listing => listing?.marketingOnlySource === "rental_manager" && (!Number.isSafeInteger(listing.hyggloProductId) || (listing.hyggloProductId ?? 0) <= 0))) return await reject("source_identity");
    const entries = changes.map((change, index) => {
      const listing = listings[index]!;
      if (listing.marketingOnlySource !== "rental_manager") return change;
      return { ...change, productId: listing.hyggloProductId! };
    });
    const productIds = entries.flatMap(entry => "productId" in entry && entry.productId ? [entry.productId] : []);
    if (new Set(productIds).size !== productIds.length) return await reject("duplicate_product");
    const now = Date.now();
    const id = await ctx.db.insert("marketing_save_operations", { requestId, requestBody, changes: entries, state: "pending", createdAt: now, ...(productIds.length ? { recoveryDueAt: now + 300_000, recoveryAttempts: 0, recoveryGeneration: 0 } : {}) });
    return await ctx.db.get(id);
  },
});

export const finishSave = fencedInternalMutation({
  args: { requestId: v.string(), results: v.array(managerResultValidator) },
  handler: async (ctx, { requestId, results }) => {
    const operation = await ctx.db.query("marketing_save_operations").withIndex("by_request", q => q.eq("requestId", requestId)).unique();
    if (!operation) throw Error("The saved request was not found.");
    if (operation.state === "complete") return { saved: operation.saved ?? 0 };
    if (operation.state === "rejected") throw Error("This save was rejected due to a conflict.");
    const manager = operation.changes.filter(change => change.productId !== undefined);
    if (results.length !== manager.length || new Set(results.map(result => result.productId)).size !== results.length) throw Error("The manager receipt is incomplete.");
    const resultById = new Map(results.map(result => [result.productId, result]));
    const listings = await Promise.all(operation.changes.map(async change => {
      const listing = await ctx.db.get(change.listingId);
      if (!listing) throw Error("A listing was removed while the save was in progress.");
      const result = change.productId === undefined ? undefined : resultById.get(change.productId);
      if (change.productId !== undefined && (!result || !Number.isSafeInteger(result.updatedAt) || result.updatedAt <= (change.expectedUpdatedAt ?? 0) || result.mode !== (change.marketingOnly === null ? "automatic" : "manual") || (change.marketingOnly !== null && result.marketingOnly !== change.marketingOnly))) throw Error("The manager receipt does not match the requested changes.");
      const alreadyApplied = result && listing.marketingOnlySource === "rental_manager" && listing.hyggloProductId === change.productId && listing.marketingOnlyUpdatedAt === result.updatedAt && listing.marketingOnly === result.marketingOnly && listing.marketingOnlyMode === result.mode;
      if (!alreadyApplied && ((listing.marketingOnlyUpdatedAt ?? 0) !== (change.expectedUpdatedAt ?? 0) || (change.productId === undefined ? listing.marketingOnlySource === "rental_manager" : listing.marketingOnlySource !== "rental_manager" || listing.hyggloProductId !== change.productId))) throw Error("A listing changed while the save was in progress. Review it before retrying.");
      return { listing, change, result };
    }));
    for (const { listing, change, result } of listings) {
      if (result) {
        const matches = await ctx.db.query("listings").withIndex("by_hyggloProductId", q => q.eq("hyggloProductId", result.productId)).take(21);
        if (matches.length > 20 || matches.some(item => item.marketingOnlySource === "rental_manager" && ((item.marketingOnlyUpdatedAt ?? 0) > result.updatedAt || item.marketingOnlyUpdatedAt === result.updatedAt && (item.marketingOnly !== result.marketingOnly || item.marketingOnlyMode !== result.mode)))) throw Error("A newer or conflicting manager tag needs review before the website can confirm this save.");
        for (const item of matches) await ctx.db.patch(item._id, { marketingOnly: result.marketingOnly, marketingOnlyMode: result.mode, marketingOnlySource: "rental_manager", marketingOnlyUpdatedAt: result.updatedAt });
      } else {
        await ctx.db.patch(listing._id, { marketingOnly: change.marketingOnly ?? !!marketingRedirect(listing), marketingOnlySource: change.marketingOnly === null ? "auto" : "admin", marketingOnlyUpdatedAt: Math.max(Date.now(), (listing.marketingOnlyUpdatedAt ?? 0) + 1) });
      }
    }
    if (listings.length) await bumpCatalogRevision(ctx);
    await ctx.db.patch(operation._id, { state: "complete", saved: listings.length, recoveryDueAt: undefined, recoveryLeaseUntil: undefined, recoveryError: undefined });
    return { saved: listings.length };
  },
});

export const checkpointManagerReceipt = internalMutation({
  args: { requestId: v.string(), results: v.array(managerResultValidator) },
  handler: async (ctx, { requestId, results }) => {
    const operation = await ctx.db.query("marketing_save_operations").withIndex("by_request", q => q.eq("requestId", requestId)).unique();
    if (!operation) throw Error("The saved request was not found.");
    if (operation.state === "complete") return;
    if (operation.state === "rejected") throw Error("This save was rejected due to a conflict.");
    const changes = operation.changes.filter(change => change.productId !== undefined);
    const byProduct = new Map(results.map(result => [result.productId, result]));
    if (!changes.length || results.length !== changes.length || byProduct.size !== results.length || changes.some(change => {
      const result = byProduct.get(change.productId!);
      return !result || !Number.isSafeInteger(result.updatedAt) || result.updatedAt <= (change.expectedUpdatedAt ?? 0) || result.mode !== (change.marketingOnly === null ? "automatic" : "manual") || change.marketingOnly !== null && result.marketingOnly !== change.marketingOnly;
    })) throw Error("The manager receipt does not match the requested changes.");
    if (operation.managerReceipt) {
      if (JSON.stringify(operation.managerReceipt) !== JSON.stringify(results)) throw Error("The saved manager receipt changed.");
      return;
    }
    await ctx.db.patch(operation._id, { managerReceipt: results, ...((operation.recoveryLeaseUntil ?? 0) > Date.now() ? {} : { recoveryDueAt: Date.now() }) });
  },
});

export const dueReceiptRecovery = internalQuery({
  args: {},
  handler: async ctx => ctx.db.query("marketing_save_operations").withIndex("by_recovery_due", q => q.gt("recoveryDueAt", 0).lte("recoveryDueAt", Date.now())).take(20),
});

export const claimReceiptRecovery = internalMutation({
  args: { requestId: v.string() },
  handler: async (ctx, { requestId }) => {
    const operation = await ctx.db.query("marketing_save_operations").withIndex("by_request", q => q.eq("requestId", requestId)).unique(), now = Date.now();
    if (!operation || operation.state !== "pending" || !operation.recoveryDueAt || operation.recoveryDueAt > now || (operation.recoveryLeaseUntil ?? 0) > now) return null;
    const changes = operation.changes.filter(change => change.productId !== undefined).map(change => ({ productId: change.productId!, marketingOnly: change.marketingOnly, ...(change.expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt: change.expectedUpdatedAt }) }));
    if (!changes.length) return null;
    const generation = (operation.recoveryGeneration ?? 0) + 1;
    await ctx.db.patch(operation._id, { recoveryGeneration: generation, recoveryLeaseUntil: now + 300_000, recoveryDueAt: now + 300_000 });
    return { requestId, generation, changes, results: operation.managerReceipt };
  },
});

export const finishReceiptRecovery = internalMutation({
  args: { requestId: v.string(), generation: v.number(), failed: v.boolean() },
  handler: async (ctx, { requestId, generation, failed }) => {
    const operation = await ctx.db.query("marketing_save_operations").withIndex("by_request", q => q.eq("requestId", requestId)).unique();
    if (!operation || operation.state === "rejected" || operation.recoveryGeneration !== generation) return;
    if (!failed || operation.state === "complete") {
      await ctx.db.patch(operation._id, { recoveryDueAt: undefined, recoveryLeaseUntil: undefined, recoveryError: undefined });
      return;
    }
    const attempts = (operation.recoveryAttempts ?? 0) + 1;
    const terminal = attempts >= 12;
    await ctx.db.patch(operation._id, { recoveryAttempts: attempts, recoveryLeaseUntil: undefined, recoveryDueAt: terminal ? undefined : Date.now() + Math.min(60, 2 ** Math.min(attempts, 6)) * 60_000, recoveryError: terminal ? "Manager receipt needs review." : "Manager receipt could not be applied; retrying." });
    if (terminal) await queueOwnerNotification(ctx, { eventKey: `marketing-receipt-recovery:${operation._id}`, kind: "checkout_failure", title: "Listing update needs review", body: "The saved listing update could not be reconciled with Rental Manager. Check its outcome before retrying." });
  },
});

export const recoverManagerReceipts = internalAction({
  args: {},
  handler: async ctx => {
    if (!backgroundJobsEnabled()) return;
    const due = await ctx.runQuery(internal.marketingAdmin.dueReceiptRecovery, {});
    for (const operation of due) {
      let claim;
      try { claim = await ctx.runMutation(internal.marketingAdmin.claimReceiptRecovery, { requestId: operation.requestId }); }
      catch { continue; }
      if (!claim) continue;
      let failed = false;
      try {
        const results = claim.results ?? await fetchManagerReceipts(claim.requestId, claim.changes);
        if (!claim.results) await ctx.runMutation(internal.marketingAdmin.checkpointManagerReceipt, { requestId: claim.requestId, results });
        await ctx.runMutation(internal.marketingAdmin.finishSave, { requestId: claim.requestId, results });
      }
      catch { failed = true; }
      try { await ctx.runMutation(internal.marketingAdmin.finishReceiptRecovery, { requestId: claim.requestId, generation: claim.generation, failed }); }
      catch { continue; }
    }
  },
});

export const saveThroughManager = action({
  args: { token: v.string(), requestId: v.string(), changes: v.array(changeValidator), conflictRecovery: v.optional(v.boolean()) },
  handler: async (ctx, { token, requestId, changes, conflictRecovery }): Promise<{ saved: number } | { status: "conflict"; conflicts: SaveConflict[] } | { status: "rejected"; message: string }> => {
    await ctx.runMutation(internal.adminAuth.assertAdminInternal, { token, fn: "marketingAdmin.saveThroughManager" });
    const operation = await ctx.runMutation(internal.marketingAdmin.prepareSave, { requestId, changes, ...(conflictRecovery ? { conflictRecovery: true } : {}) });
    if (!operation) throw Error("The save could not be prepared.");
    if (operation.state === "rejected") {
      const reason = operation.rejection ?? "conflict";
      if (!conflictRecovery) throw Error(rejectionMessage[reason]);
      if (reason === "conflict") {
        if (!operation.conflicts?.length) throw Error("The save rejection could not be verified. Retry the pending save.");
        return { status: "conflict", conflicts: operation.conflicts };
      }
      return { status: "rejected", message: rejectionMessage[reason] };
    }
    if (operation.state === "complete") return { saved: operation.saved ?? 0 };
    const managerChanges = operation.changes.filter(change => change.productId !== undefined).map(change => ({ productId: change.productId!, marketingOnly: change.marketingOnly, ...(change.expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt: change.expectedUpdatedAt }) }));
    const results = operation.managerReceipt ?? (managerChanges.length ? await fetchManagerReceipts(requestId, managerChanges) : []);
    if (managerChanges.length) await ctx.runMutation(internal.marketingAdmin.checkpointManagerReceipt, { requestId, results });
    return await ctx.runMutation(internal.marketingAdmin.finishSave, { requestId, results });
  },
});

/** Seed identified listings once; repeated runs preserve manual choices. */
export const seedIdentified = fencedInternalMutation({
  args: {}, handler: async ctx => {
    const rows = await ctx.db.query("listings").collect();
    let tagged = 0, updated = 0;
    for (const l of rows) {
      const fields = automaticMarketingFields(l, l);
      if (Object.keys(fields).length) { await ctx.db.patch(l._id, fields); updated++; }
      if (isMarketingOnly({ ...l, ...fields })) tagged++;
    }
    if (updated) await bumpCatalogRevision(ctx);
    return { tagged, updated, total: rows.length };
  },
});
