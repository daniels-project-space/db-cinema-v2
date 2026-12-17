import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { accountForToken } from "./lib/rentalChat";
import { belongsToRentalAccount, hasVerifiedRentalEmail } from "./lib/rentalAccount";
import { hasValidPaidCheckoutTimestamp } from "../shared/renterRentalActionGate";
import { deletePrivateFile } from "./lib/privateStorage";
import { checkoutPhotoRetentionDeadline } from "./lib/checkoutPhotoRetention";

async function eligiblePhotoForAccount(ctx: any, account: any, bookingId: any) {
  if (!account || account.blockedAt != null || !hasVerifiedRentalEmail(account)) return null;
  const email = account.email.trim().toLowerCase();
  const booking = await ctx.db.get(bookingId);
  if (!booking || !belongsToRentalAccount(booking, account) || !hasValidPaidCheckoutTimestamp(booking) || !booking.stripeCheckoutSessionId || !["paid", "no_payment_required"].includes(booking.checkoutPaymentStatus) || booking.paidCheckoutRecipientEmail !== email || booking.guestEmail?.trim().toLowerCase() !== email) return null;
  if (!Number.isSafeInteger(booking.checkoutExpectedAmountPence) || !Number.isSafeInteger(booking.checkoutPaymentAmountPence) || booking.checkoutExpectedAmountPence !== booking.checkoutPaymentAmountPence || booking.checkoutPaymentCurrency?.toUpperCase() !== (booking.currency ?? "GBP").toUpperCase() || (booking.checkoutPaymentStatus === "paid" && (!booking.stripePaymentIntentId || booking.checkoutPaymentAmountPence <= 0)) || (booking.checkoutPaymentStatus === "no_payment_required" && (booking.checkoutPaymentAmountPence !== 0 || booking.stripePaymentIntentId))) return null;
  const photo = await ctx.db.query("checkout_profile_photos").withIndex("by_booking", (query: any) => query.eq("bookingId", bookingId)).unique();
  if (!photo || photo.email !== email || !photo.contentType || !photo.size) return null;
  const deadline = await checkoutPhotoRetentionDeadline(ctx, photo, booking);
  if (deadline !== undefined && deadline <= Date.now()) return null;
  const metadata = await ctx.db.system.get(photo.storageId);
  if (!metadata || metadata.contentType !== photo.contentType || metadata.size !== photo.size) return null;
  return { account, photo };
}

async function eligiblePhoto(ctx: any, token: string, bookingId: any) {
  return eligiblePhotoForAccount(ctx, await accountForToken(ctx, token), bookingId);
}

async function hasExistingOwnedPhoto(ctx: any, account: any) {
  return !!(account?.avatarStorageId && account.avatarStorageId === account.avatarOwnedStorageId && await ctx.db.system.get(account.avatarStorageId));
}

export async function adoptCheckoutPhotoAfterOwnership(ctx: any, accountId: any, bookingId: any) {
  const account = await ctx.db.get(accountId);
  const booking = await ctx.db.get(bookingId);
  if (!booking || booking.checkoutPhotoAutoAdopt !== true || booking.checkoutPhotoProfileConsent !== true) return false;
  if (booking.checkoutPhotoExpectedAvatarRevision !== undefined && booking.checkoutPhotoExpectedAvatarRevision !== (account?.avatarUploadRevision ?? 0)) return false;
  const found = await eligiblePhotoForAccount(ctx, account, bookingId);
  if (!found || await hasExistingOwnedPhoto(ctx, account)) return false;
  await ctx.db.patch(account._id, { avatarStorageId: found.photo.storageId, avatarOwnedStorageId: found.photo.storageId, avatarUploadRevision: (account.avatarUploadRevision ?? 0) + 1 });
  await ctx.db.delete(found.photo._id);
  return true;
}

export const autoAdopt = internalMutation({ args: { accountId: v.id("accounts"), bookingId: v.id("bookings") }, handler: async (ctx, { accountId, bookingId }) => adoptCheckoutPhotoAfterOwnership(ctx, accountId, bookingId) });

export const pending = query({ args: { token: v.string() }, handler: async (ctx, { token }) => {
  const account = await accountForToken(ctx, token);
  if (!account || account.blockedAt != null || !hasVerifiedRentalEmail(account) || await hasExistingOwnedPhoto(ctx, account)) return null;
  const bookings = await ctx.db.query("bookings").withIndex("by_account", query => query.eq("accountId", account._id)).order("desc").take(20);
  for (const booking of bookings) if (await eligiblePhoto(ctx, token, booking._id)) return { bookingId: booking._id };
  return null;
} });

export const preview = internalQuery({ args: { token: v.string(), bookingId: v.id("bookings") }, handler: async (ctx, args) => {
  const found = await eligiblePhoto(ctx, args.token, args.bookingId);
  return found ? { storageId: found.photo.storageId, contentType: found.photo.contentType, size: found.photo.size } : null;
} });

export const decide = mutation({ args: { token: v.string(), bookingId: v.id("bookings"), accept: v.boolean() }, handler: async (ctx, args) => {
  const found = await eligiblePhoto(ctx, args.token, args.bookingId);
  if (!found) throw Error("This photo is no longer available.");
  const { account, photo } = found;
  if (args.accept) {
    if (await hasExistingOwnedPhoto(ctx, account)) throw Error("You already have a profile photo. Manage it in Account settings.");
    await ctx.db.patch(account._id, { avatarStorageId: photo.storageId, avatarOwnedStorageId: photo.storageId, avatarUploadRevision: (account.avatarUploadRevision ?? 0) + 1 });
  } else {
    const [referenced, owned] = await Promise.all([
      ctx.db.query("accounts").withIndex("by_avatar", query => query.eq("avatarStorageId", photo.storageId)).first(),
      ctx.db.query("accounts").withIndex("by_owned_avatar", query => query.eq("avatarOwnedStorageId", photo.storageId)).first(),
    ]);
    if (referenced || owned) throw Error("This photo needs a check before removal.");
    await deletePrivateFile(ctx, photo.storageId);
  }
  await ctx.db.delete(photo._id);
  return { ok: true };
} });
