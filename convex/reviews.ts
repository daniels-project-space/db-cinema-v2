import { query, mutation } from "./_generated/server";
import { ConvexError, v } from "convex/values";
import { accountForToken, ownedBooking } from "./lib/rentalChat";
import { accountForRental } from "./lib/rentalAccount";
import { customerReviewGate, reviewSettlementFingerprint } from "./lib/reviewEligibility";
import { reviewContext } from "./lib/reviewContext";
import { loyaltyProgress, unlockLoyalty } from "./lib/loyalty";
import { assertAdmin, checkAdminToken } from "./adminAuth";
import type { Doc } from "./_generated/dataModel";
import { displayListingTitle } from "../shared/verifiedRentalCopy";
import { consentedReviewAvatar, uploadedReviewAvatar } from "./lib/reviewAvatar";

export const listPublished = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => {
    const count = Math.min(50, Math.max(1, Math.floor(limit ?? 30)));
    const latestTextBySource = async (source: "native" | "hygglo") => {
      const pageSize = Math.max(40, count);
      const ordered = () => ctx.db
        .query("reviews")
        .withIndex("by_published_source_date", (q) =>
          q.eq("published", true).eq("source", source),
        )
        .order("desc");
      const isPublic = (review: Doc<"reviews">) => !!review.text && review.text.trim().length > 8 &&
        Number.isInteger(review.rating) && review.rating >= 1 && review.rating <= 5 && (
        (source === "native" && (review.moderationStatus === undefined || review.moderationStatus === "approved")) ||
        (source === "hygglo" && review.sourceRatingVerified === true && review.sourceRating === 5 &&
          review.rating === 5 && review.sourcePhotoVerified === true &&
          review.authorImage?.startsWith("https://hygglo.imgix.net/"))
      );
      const first = await ordered().take(pageSize);
      let selected = first.filter(isPublic);
      // Avoid multiple paginations in one Convex query. Bound the fallback
      // when legacy or unverified rows displace eligible public reviews.
      if (selected.length < count && first.length === pageSize) {
        selected = (await ordered().take(500)).filter(isPublic);
      }
      return selected.slice(0, count);
    };
    const [native, imported] = await Promise.all([
      latestTextBySource("native"),
      latestTextBySource("hygglo"),
    ]);
    // Reserve one card per desktop page for website reviews while both sources
    // have content. Fill unused places from either source; never filter ratings.
    const selected: (typeof native)[number][] = [];
    let n = 0, h = 0;
    while (selected.length < count && (n < native.length || h < imported.length)) {
      const useNative = n < native.length && (selected.length % 3 === 0 || h >= imported.length);
      selected.push(useNative ? native[n++] : imported[h++]);
    }
    return Promise.all(selected.map(async (r) => {
      const account = r.source === "native" && r.authorImageStorageId && r.authorAccountId ? await ctx.db.get(r.authorAccountId) : null;
      const photo = await consentedReviewAvatar(ctx, account, r);
      return ({
      _id: r._id,
      source: r.source,
      author: r.author,
      authorImage: r.source === "native" ? photo : r.authorImage ?? null,
      rating: r.rating,
      incentivized: r.incentivized ?? false,encoreReward:r.encoreReward??false,prizeEntry:r.prizeEntry === true,
      text: r.text,
      product: displayListingTitle(r.product) ?? null,
    }); }));
  },
});

export const listVerifiedHyggloHighlights = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => {
    const count = Math.min(100, Math.max(1, Math.floor(limit ?? 100)));
    const ordered = () => ctx.db
      .query("reviews")
      .withIndex("by_published_source_verified_date", (q) =>
        q.eq("published", true)
          .eq("source", "hygglo")
          .eq("sourceRating", 5)
          .eq("sourceRatingVerified", true)
          .eq("sourcePhotoVerified", true),
      )
      .order("desc");
    const displayable = (review: Doc<"reviews">) =>
        review.sourceRatingVerified === true &&
        review.sourceRating === review.rating &&
        review.rating === 5 &&
        review.sourcePhotoVerified === true &&
        !!review.text && review.text.trim().length > 8 &&
        !!review.authorImage && review.authorImage.startsWith("https://hygglo.imgix.net/");
    const candidates = await ordered().take(200);
    let eligible = candidates.filter(displayable);
    // Older imported rows can have verified flags but no usable public text.
    if (eligible.length < count && candidates.length === 200) {
      eligible = (await ordered().take(500)).filter(displayable);
    }
    return eligible
      .slice(0, count)
      .map((review) => ({
        _id: review._id,
        author: review.author,
        authorImage: review.authorImage!,
        rating: review.rating,
        text: review.text!,
        product: displayListingTitle(review.product) ?? null,
      }));
  },
});

export const listNativePublished = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => {
    const count = Math.min(100, Math.max(1, Math.floor(limit ?? 18)));
    const ordered = () => ctx.db
      .query("reviews")
      .withIndex("by_published_source_date", (q) =>
        q.eq("published", true).eq("source", "native"),
      )
      .order("desc");
    const isDisplayable = (review: Doc<"reviews">) =>
      review.source === "native" &&
      (review.moderationStatus === undefined || review.moderationStatus === "approved") &&
      !!review.text &&
      review.text.trim().length > 8 &&
      Number.isInteger(review.rating) &&
      review.rating >= 1 &&
      review.rating <= 5;
    // Legacy published rows can lack usable text or a valid rating. Expand
    // the bounded read when they displace displayable reviews.
    const rows = await ordered().take(count);
    let withText = rows.filter(isDisplayable);
    if (withText.length < count && rows.length === count) {
      withText = (await ordered().take(500)).filter(isDisplayable);
    }
    return Promise.all(withText.slice(0, count).map(async (review) => {
      const account = review.authorImageStorageId && review.authorAccountId ? await ctx.db.get(review.authorAccountId) : null;
      const photo = await consentedReviewAvatar(ctx, account, review);
      return {
        _id: review._id,
        source: review.source,
        author: review.author,
        authorImage: photo,
        rating: review.rating,
        incentivized: review.incentivized ?? false,
        encoreReward: review.encoreReward ?? false,
        prizeEntry: review.prizeEntry === true,
        text: review.text,
        product: displayListingTitle(review.product) ?? null,
      };
    }));
  },
});

export const stats = query({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("reviews")
      .withIndex("by_published", (q) => q.eq("published", true))
      .collect();
    const ordinary = rows.filter(r => Number.isInteger(r.rating) && r.rating >= 1 && r.rating <= 5 && (
      (r.source === "native" && (r.moderationStatus === undefined || r.moderationStatus === "approved") && (!r.incentivized || (r.encoreReward === true && r.prizeEntry !== true))) ||
      (r.source === "hygglo" && r.sourceRatingVerified === true && r.sourceRating === r.rating)
    ));
    if (ordinary.length === 0) return { count: 0, average: 0, withText: 0 };
    const sum = ordinary.reduce((n, r) => n + r.rating, 0);
    return {
      count: ordinary.length,
      average: Math.round((sum / ordinary.length) * 100) / 100,
      withText: ordinary.filter((r) => r.text && r.text.trim().length > 8).length,
    };
  },
});

export const insertChunk = mutation({
  args: {
    token: v.string(),
    items: v.array(
      v.object({
        hyggloReviewId: v.number(),
        author: v.string(),
        authorImage: v.string(),
        rating: v.number(),
        sourceRating: v.number(),
        sourcePhotoVerified: v.boolean(),
        text: v.string(),
        product: v.optional(v.string()),
        listingSlug: v.optional(v.string()),
        date: v.number(),
      }),
    ),
  },
  handler: async (ctx, { token, items }) => {
    await assertAdmin(ctx, token, "reviews.insertChunk");
    const seenIds = new Set<number>();
    const verifiedAt = Date.now();
    let upserted = 0;
    for (const it of items) {
      if (!Number.isSafeInteger(it.hyggloReviewId) || it.hyggloReviewId <= 0 || seenIds.has(it.hyggloReviewId)) throw Error("Each source review ID must be unique and positive.");
      seenIds.add(it.hyggloReviewId);
      if (it.rating !== 5 || it.sourceRating !== it.rating) throw Error("A verified source rating must exactly match five stars.");
      if (!it.text.trim() || it.text.trim().length <= 8) throw Error("An eligible source review must contain text.");
      if (!it.sourcePhotoVerified || !it.authorImage.startsWith("https://hygglo.imgix.net/")) throw Error("An eligible source review must have a verified profile photo.");
      if (!Number.isFinite(it.date) || !it.author.trim()) throw Error("Source review details are invalid.");
      const review = {
        source: "hygglo" as const,
        hyggloReviewId: it.hyggloReviewId,
        author: it.author,
        authorImage: it.authorImage,
        rating: it.rating,
        sourceRating: it.sourceRating,
        text: it.text,
        product: it.product,
        listingSlug: it.listingSlug,
        date: it.date,
        published: true,
        sourceRatingVerified: true,
        sourceRatingVerifiedAt: verifiedAt,
        sourcePhotoVerified: true,
        sourcePhotoVerifiedAt: verifiedAt,
      };
      const existing = await ctx.db
        .query("reviews")
        .withIndex("by_source_hygglo_review_id", (q) =>
          q.eq("source", "hygglo").eq("hyggloReviewId", it.hyggloReviewId),
        )
        .unique();
      if (existing) await ctx.db.patch(existing._id, review);
      else await ctx.db.insert("reviews", review);
      upserted++;
    }
    return { upserted };
  },
});

export const adminPendingNative = query({
  args: { token: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, { token, limit }) => {
    if (!checkAdminToken(token)) return { authorized: false as const, items: [] };
    const count = Math.min(80, Math.max(1, Math.floor(limit ?? 40)));
    const rows = await ctx.db.query("reviews")
      .withIndex("by_moderation_status_date", (q) => q.eq("source", "native").eq("moderationStatus", "pending"))
      .order("desc")
      .take(count);
    return {
      authorized: true as const,
      items: rows.map((review) => ({
        _id: review._id,
        bookingId: review.verifiedBookingId ?? null,
        author: review.author,
        rating: review.rating,
        text: review.text ?? "",
        product: displayListingTitle(review.product) ?? null,
        date: review.date,
        incentivized: review.incentivized === true,
        encoreReward: review.encoreReward === true,
        prizeEntry: review.prizeEntry === true,
      })),
    };
  },
});

export const adminNativeModerationStatus = query({
  args: { token: v.string(), reviewId: v.id("reviews"), submissionDate: v.number(), readAttempt: v.number() },
  handler: async (ctx, { token, reviewId, submissionDate }) => {
    if (!checkAdminToken(token)) return { status: "unauthorized" as const };
    const review = await ctx.db.get(reviewId);
    if (!review || review.source !== "native" || review.date !== submissionDate)
      return { status: "changed" as const };
    if (review.moderationStatus === "approved" && review.published) return { status: "approved" as const };
    if (review.moderationStatus === "rejected" && !review.published)
      return { status: "rejected" as const, noteShared: review.moderationNoteShared === true };
    if (review.moderationStatus === "pending" && !review.published) return { status: "pending" as const };
    return { status: "changed" as const };
  },
});

export const moderateNative = mutation({
  args: {
    token: v.string(),
    reviewId: v.id("reviews"),
    submissionDate: v.optional(v.number()),
    decision: v.union(v.literal("approve"), v.literal("reject")),
    note: v.optional(v.string()),
    shareNoteWithRenter: v.optional(v.boolean()),
  },
  handler: async (ctx, { token, reviewId, submissionDate, decision, note, shareNoteWithRenter }) => {
    await assertAdmin(ctx, token, "reviews.moderateNative");
    const review = await ctx.db.get(reviewId);
    if (!review || review.source !== "native" || review.moderationStatus !== "pending" || review.published ||
      (submissionDate !== undefined && review.date !== submissionDate))
      throw Error("This review is no longer waiting for moderation.");
    const moderationNote = note?.trim();
    if (moderationNote && moderationNote.length > 500) throw Error("Moderation note is too long.");
    if (decision === "reject" && (!moderationNote || moderationNote.length < 5))
      throw Error("Add a short reason before rejecting this review.");
    if (decision === "approve") {
      if (!review.verifiedBookingId || !Number.isInteger(review.rating) || review.rating < 1 || review.rating > 5 ||
          !review.text || review.text.trim().length < 10 || review.text.trim().length > 2000)
        throw Error("This review is missing valid rental or review details.");
      const booking = await ctx.db.get(review.verifiedBookingId);
      if (!booking) throw Error("The linked rental could not be found.");
      const context = await reviewContext(ctx, booking);
      const owner = await accountForRental(ctx, booking);
      if (!owner || !review.authorAccountId || owner._id !== review.authorAccountId)
        throw Error("The review owner no longer matches the linked rental.");
      if (customerReviewGate(context) || booking.reviewEligibilityFingerprint !== reviewSettlementFingerprint(context))
        throw Error("The rental is no longer eligible for public review display.");
    }
    const approved = decision === "approve";
    await ctx.db.patch(reviewId, {
      published: approved,
      moderationStatus: approved ? "approved" : "rejected",
      moderationAt: Date.now(),
      moderationNote: moderationNote || undefined,
      moderationNoteShared: !approved && shareNoteWithRenter === true && moderationNote ? true : undefined,
    });
    return { status: approved ? "approved" as const : "rejected" as const };
  },
});

/** A logged-in customer leaves a verified review for one of their bookings. */
export const submitNative = mutation({
  args: { token: v.string(), bookingId: v.id("bookings"), rating: v.number(), text: v.string(), showProfilePhoto: v.optional(v.boolean()), profilePhotoId: v.optional(v.id("_storage")), revisionOf: v.optional(v.number()) },
  handler: async (ctx, { token, bookingId, rating, text, showProfilePhoto, profilePhotoId, revisionOf }) => {
    const acct = await accountForToken(ctx, token);
    if (!acct) throw new Error("Please sign in to review.");
    const b = await ownedBooking(ctx, acct, bookingId);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new Error("Rating must be 1-5.");
    if (text.trim().length < 10 || text.trim().length > 2000) throw Error("Write a review between 10 and 2,000 characters.");
    const context = await reviewContext(ctx, b);
    if (customerReviewGate(context) || b.reviewEligibilityFingerprint !== reviewSettlementFingerprint(context))
      throw Error("A review is available after the rental is returned and its refundable security is fully settled.");
    const priorLoyalty = await loyaltyProgress(ctx, acct);
    const existing = await ctx.db.query("reviews").withIndex("by_booking", q => q.eq("verifiedBookingId", bookingId)).first();
    if (existing && (existing.authorAccountId !== acct._id || existing.moderationStatus !== "rejected"))
      throw new Error("You've already reviewed this booking.");
    if (revisionOf !== existing?.date)
      throw new ConvexError({ message: "A newer review revision is available. Load the latest review before resending." });
    // Never silently submit a different photo choice if the upload changed or
    // became unavailable between the renter's selection and submission.
    if (showProfilePhoto === true && (!profilePhotoId || profilePhotoId !== acct.avatarOwnedStorageId || !await uploadedReviewAvatar(ctx, acct)))
      throw new ConvexError({ message: "Your profile photo changed or is unavailable. Check your photo choice and send your review again." });
    const authorImageStorageId = showProfilePhoto === true ? profilePhotoId : undefined;
    const review = {
      source: "native" as const,
      author: acct.name ?? acct.email.split("@")[0],
      authorAccountId: acct._id,
      authorImagePublic: authorImageStorageId !== undefined,
      authorImageStorageId,
      authorImageRevision: (existing?.authorImageRevision ?? 0) + 1,
      rating,
      text: text.trim(),
      product: b.lineItems[0]?.title,
      listingId: b.lineItems[0]?.listingId,
      verifiedBookingId: bookingId,
      date: existing ? Math.max(Date.now(), existing.date + 1) : Date.now(),
      published: false,
      moderationStatus: "pending" as const,
      moderationAt: undefined,
      moderationNote: undefined,
      moderationNoteShared: undefined,
      incentivized: false,
      encoreReward: false,
    };
    const reviewId = existing ? existing._id : await ctx.db.insert("reviews", review);
    if (existing) await ctx.db.patch(reviewId, review);
    const earnedLoyalty = await unlockLoyalty(ctx, acct);
    const earnedEncoreReward = earnedLoyalty.completed !== null && earnedLoyalty.earnedLevel > (priorLoyalty.earnedLevel ?? 0);
    if (earnedEncoreReward) await ctx.db.patch(reviewId, { incentivized: true, encoreReward: true });
    return { ok: true, status: "pending" as const };
  },
});

export const withdrawNativePhoto = mutation({
  args: { token: v.string(), bookingId: v.id("bookings") },
  handler: async (ctx, { token, bookingId }) => {
    const account = await accountForToken(ctx, token, true);
    if (!account) throw Error("Sign in again to manage your review photo.");
    const review = await ctx.db.query("reviews").withIndex("by_booking", q => q.eq("verifiedBookingId", bookingId)).first();
    if (!review || review.source !== "native" || review.authorAccountId !== account._id)
      throw Error("This review is not available to your account.");
    if (review.authorImagePublic === true || review.authorImageStorageId)
      await ctx.db.patch(review._id, { authorImagePublic: false, authorImageStorageId: undefined, authorImageRevision: (review.authorImageRevision ?? 0) + 1 });
    return { photoPublic: false as const };
  },
});

/** Share only the currently uploaded account photo, with explicit per-review consent. */
export const shareNativePhoto = mutation({
  args: { token: v.string(), bookingId: v.id("bookings"), profilePhotoId: v.id("_storage"), reviewDate: v.number(), photoRevision: v.number() },
  handler: async (ctx, { token, bookingId, profilePhotoId, reviewDate, photoRevision }) => {
    const account = await accountForToken(ctx, token, true);
    if (!account) throw Error("Sign in again to manage your review photo.");
    await ownedBooking(ctx, account, bookingId);
    const review = await ctx.db.query("reviews").withIndex("by_booking", q => q.eq("verifiedBookingId", bookingId)).first();
    if (!review || review.source !== "native" || review.authorAccountId !== account._id || (review.moderationStatus ?? (review.published ? "approved" : "pending")) === "rejected")
      throw Error("This review is not available to your account.");
    if (review.date !== reviewDate || (review.authorImageRevision ?? 0) !== photoRevision)
      throw new ConvexError({ message: "This review changed. Reload before sharing a photo." });
    if (profilePhotoId !== account.avatarOwnedStorageId || !await uploadedReviewAvatar(ctx, account))
      throw new ConvexError({ message: "Your uploaded profile photo changed or is unavailable. Try again." });
    await ctx.db.patch(review._id, { authorImagePublic: true, authorImageStorageId: profilePhotoId, authorImageRevision: photoRevision + 1 });
    return { photoPublic: true as const };
  },
});
