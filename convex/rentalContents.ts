import { mutation, query } from './_generated/server';
import type { Doc } from './_generated/dataModel';
import { v } from 'convex/values';
import { assertAdmin, checkAdminToken } from './adminAuth';
import {canonicalCatalogValue,catalogCopyFingerprint} from '../shared/catalogCopy';
import { bumpCatalogRevision } from './lib/catalogRevision';

/** Read-only Hygglo acquisition is performed by the maintenance script. Only
 * this authenticated boundary can attach its evidence to an exact product. */
export const apply = mutation({
  args:{token:v.string(),requestId:v.optional(v.string()),items:v.array(v.object({productId:v.number(),listingTitle:v.string(),reviewedCopy:v.optional(v.object({expectedFingerprint:v.string(),title:v.optional(v.string()),description:v.string(),knowledge:v.object({summary:v.string(),features:v.array(v.string()),limits:v.array(v.string()),bestFor:v.array(v.string()),tips:v.array(v.string()),pairsWith:v.array(v.string())}),review:v.object({sourceAccount:v.string(),sourceProductId:v.number(),identityReview:v.string(),firstFactReview:v.string(),secondFactReview:v.string(),ownerCorrections:v.optional(v.string())})})),contents:v.object({
    included:v.array(v.string()),optional:v.array(v.string()),excluded:v.array(v.string()),notes:v.array(v.string()),
    status:v.union(v.literal('documented'),v.literal('unknown')),
    sources:v.array(v.object({account:v.string(),productId:v.number(),url:v.string(),checkedAt:v.number(),excerpt:v.string()})),
  })}))},
  handler:async(ctx,{token,items,requestId})=>{
    if(!checkAdminToken(token)) throw new Error('Unauthorized');
    if(items.length>50) throw new Error('Batch limit is 50');
    if(items.some(item=>item.reviewedCopy)&&(!requestId||! /^[a-zA-Z0-9-]{16,80}$/.test(requestId)))throw Error('Reviewed copy needs a stable publishing request identity');
    const fingerprint=requestId?canonicalCatalogValue(items):null;
    if(requestId){const receipt=await ctx.db.query('catalog_copy_batches').withIndex('by_request',q=>q.eq('requestId',requestId)).unique();if(receipt){if(receipt.inputFingerprint!==fingerprint)throw Error('This copy publishing request has different particulars');return {updated:receipt.updated,replayed:true};}}
    let updated=0;
    for(const item of items){
      const listing=await ctx.db.query('listings').withIndex('by_hyggloProductId',q=>q.eq('hyggloProductId',item.productId)).unique();
      if(!listing) throw new Error('Source product is not in the storefront');
      if(listing.title!==item.listingTitle) throw new Error('Listing configuration changed; reacquire its contents before applying');
      if(!item.contents.sources.every(s=>['diogo','dbcinema'].includes(s.account)&&/^https:\/\/(?:www\.)?hygglo\.com\//.test(s.url))) throw new Error('Invalid contents source');
      if(item.contents.status==='documented'&&!item.contents.sources.length) throw new Error('Documented contents need evidence');
      const copy=item.reviewedCopy;
      if(listing.copyReview&&!listing.copyReview.titleOnly&&!copy)throw Error('Reviewed catalog copy cannot be overwritten by an unreviewed contents import');
      if(copy){
        if(catalogCopyFingerprint(listing)!==copy.expectedFingerprint)throw Error('Listing copy or kit identity changed; review the current record before publishing');
        if(copy.title!==undefined&&(copy.title.trim().length<10||copy.title.length>200||copy.title!==copy.title.trim()))throw Error('A clear reviewed listing title is required');
        if(copy.description.trim().length<20||copy.description.length>3000||copy.knowledge.summary.trim().length<10||copy.knowledge.summary.length>500)throw Error('A concise, reviewed description and summary are required');
        if(![copy.review.identityReview,copy.review.firstFactReview,copy.review.secondFactReview].every(s=>s.trim().length>=20&&s.length<=3000))throw Error('Both fact reviews and the exact offer identity review must be recorded');
        if(!item.contents.sources.some(s=>s.account===copy.review.sourceAccount&&s.productId===copy.review.sourceProductId))throw Error('The copy review must reference its attached seller evidence');
        await ctx.db.patch(listing._id,{title:copy.title??listing.title,description:copy.description,knowledge:copy.knowledge,rentalContents:item.contents,copyReview:{...copy.review,sourceTitle:listing.copyReview?.sourceTitle??listing.title,...(listing.copySourceFingerprint?{sourceFingerprint:listing.copySourceFingerprint}:{}),...(!copy.title&&listing.copyReview?.titleEvidence?{titleEvidence:listing.copyReview.titleEvidence}:{}),reviewedAt:Date.now()}});
      }else await ctx.db.patch(listing._id,{rentalContents:item.contents});updated++;
    }
    if(updated)await bumpCatalogRevision(ctx);
    if(requestId)await ctx.db.insert('catalog_copy_batches',{requestId,inputFingerprint:fingerprint!,updated,appliedAt:Date.now()});
    return {updated};
  },
});

async function reviewDigest(value: unknown): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
  return 'v1:' + Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

const titleSnapshotFingerprint = (listing: Doc<'listings'>) =>
  reviewDigest(['catalogue-title-snapshot', catalogCopyFingerprint(listing), listing.copyReview?.titleEvidence ?? null]);

function requireTitleProductIds(productIds: number[]) {
  if (!productIds.length || productIds.length > 50 || new Set(productIds).size !== productIds.length ||
    productIds.some(id => !Number.isSafeInteger(id) || id <= 0)) throw Error('A title batch must have 1–50 distinct products');
}

/** Supplies the maintenance client with exact product snapshots for title review. */
export const titleReviewTargets = query({
  args: { token: v.string(), productIds: v.array(v.number()) },
  handler: async (ctx, { token, productIds }) => {
    if (!checkAdminToken(token)) throw Error('Unauthorized');
    requireTitleProductIds(productIds);
    return await Promise.all(productIds.map(async productId => {
      const listing = await ctx.db.query('listings').withIndex('by_hyggloProductId', q => q.eq('hyggloProductId', productId)).unique();
      if (!listing) throw Error('Source product is not in the storefront');
      return {
        productId, slug: listing.slug, title: listing.title, sourceTitle: listing.copyReview?.sourceTitle ?? listing.title,
        sourceFingerprint: listing.copySourceFingerprint ?? null, expectedFingerprint: await titleSnapshotFingerprint(listing),
      };
    }));
  },
});

function verifiedSellerUrl(value: string) {
  if (value.length > 1000) throw Error('A Hygglo seller listing URL is required');
  const url = new URL(value);
  if (url.protocol !== 'https:' || !['hygglo.com', 'www.hygglo.com'].includes(url.hostname) ||
    url.username || url.password || url.port || url.search || url.hash || !/^\/(?:uk\/)?i\/[^/]+\/?$/.test(url.pathname))
    throw Error('A Hygglo seller listing URL is required');
  return url.href;
}

/** Review the displayed equipment name separately from the packing list. */
export const applyTitles = mutation({
  args: {
    token: v.string(), requestId: v.string(), items: v.array(v.object({
      productId: v.number(), title: v.string(), expectedFingerprint: v.string(),
      source: v.object({ productId: v.number(), title: v.string(), description: v.union(v.string(), v.null()), url: v.string(), checkedAt: v.number() }),
      identityReview: v.string(), firstFactReview: v.string(), secondFactReview: v.string(),
    })),
  },
  handler: async (ctx, { token, requestId, items }) => {
    if (!checkAdminToken(token)) throw Error('Unauthorized');
    if (!/^[a-zA-Z0-9-]{16,80}$/.test(requestId)) throw Error('Reviewed titles need a stable publishing request identity');
    requireTitleProductIds(items.map(item => item.productId));
    const fingerprint = await reviewDigest(['reviewed-listing-titles', canonicalCatalogValue(items)]);
    const receipt = await ctx.db.query('catalog_copy_batches').withIndex('by_request', q => q.eq('requestId', requestId)).unique();
    if (receipt) {
      if (receipt.inputFingerprint !== fingerprint) throw Error('This copy publishing request has different particulars');
      return { updated: receipt.updated, replayed: true };
    }
    const now = Date.now();
    const patches = [];
    for (const { productId, title, source, expectedFingerprint, identityReview, firstFactReview, secondFactReview } of items) {
      if (title.trim() !== title || title.length < 10 || title.length > 200 || /[\u0000-\u001f\u007f<>]/.test(title))
        throw Error('A clear reviewed listing title is required');
      if (![identityReview, firstFactReview, secondFactReview].every(note => note.trim().length >= 20 && note.length <= 3000))
        throw Error('The exact equipment identity and both title fact reviews must be recorded');
      if (!Number.isSafeInteger(productId) || productId <= 0 || source.productId !== productId ||
        !Number.isSafeInteger(source.checkedAt) || source.checkedAt <= 0 || source.checkedAt > now ||
        source.title.length > 4096 || (source.description?.length ?? 0) > 40000)
        throw Error('The review must use the current seller record for this exact product');
      const sourceUrl = verifiedSellerUrl(source.url);
      const listing = await ctx.db.query('listings').withIndex('by_hyggloProductId', q => q.eq('hyggloProductId', productId)).unique();
      if (!listing || await titleSnapshotFingerprint(listing) !== expectedFingerprint)
        throw Error('Listing copy or kit identity changed; review the current record before publishing');
      // Rental Manager hashes the original seller name and whole description in this order.
      // Recompute the digest without saving or publishing the raw description.
      const sourceFingerprint = await reviewDigest([1, 'dbcinema', productId, source.title, source.description]);
      const sourceTitle = source.title.replace(/\s+/g, ' ').trim();
      if (listing.copySourceFingerprint !== sourceFingerprint || listing.copyReview?.sourceTitle && listing.copyReview.sourceTitle !== sourceTitle ||
        !listing.copyReview && listing.title !== sourceTitle)
        throw Error('The review must use the current seller record for this exact product');
      const notes = { identityReview, firstFactReview, secondFactReview };
      const copyReview = listing.copyReview ?? { sourceAccount: 'dbcinema', sourceProductId: productId, ...notes, titleOnly: true as const };
      patches.push({ id: listing._id, title, copyReview: {
        ...copyReview, reviewedAt: now, sourceTitle, sourceFingerprint,
        titleEvidence: { sourceUrl, checkedAt: source.checkedAt, ...notes },
      } });
    }
    await assertAdmin(ctx, token, 'rentalContents.applyTitles', { entityId: requestId });
    for (const { id, ...patch } of patches) await ctx.db.patch(id, patch);
    await bumpCatalogRevision(ctx);
    await ctx.db.insert('catalog_copy_batches', { requestId, inputFingerprint: fingerprint, updated: patches.length, appliedAt: now });
    return { updated: patches.length };
  },
});
