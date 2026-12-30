import { internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { bump } from "./rateLimit";
import { droneDocumentType } from "./lib/droneDocument";
import { deletePrivateFile } from "./lib/privateStorage";
import { hasVerifiedRentalEmail } from "./lib/rentalAccount";
import { adoptCheckoutPhotoAfterOwnership } from "./checkoutPhotoAdoption";
import { checkoutPhotoRetentionDeadline } from "./lib/checkoutPhotoRetention";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";

const MAX_BYTES = 5 * 1024 * 1024;
const STAGE_LIFETIME = 24 * 60 * 60_000;

export const reserveUpload = internalMutation({ args: { email: v.string() }, handler: async (ctx, { email }) => {
  const normalized = email.trim().toLowerCase();
  if (normalized.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) throw Error("Enter a valid email address.");
  const individual = await bump(ctx, `checkout-photo:${normalized}`, 8, 60 * 60_000);
  const global = await bump(ctx, "checkout-photo:global", 500, 60 * 60_000);
  return individual.allowed && global.allowed;
} });

export const stage = internalMutation({ args: { capabilityHash: v.string(), email: v.string(), contentType: v.string(), chunks: v.array(v.bytes()) }, handler: async (ctx, args) => {
  const email = args.email.trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(args.capabilityHash) || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !args.chunks.length || args.chunks.length > 10 || args.chunks.some(chunk => chunk.byteLength < 1 || chunk.byteLength > 512 * 1024)) throw Error("Invalid photo.");
  if ((await ctx.db.query("checkout_profile_photos").withIndex("by_capability", q => q.eq("capabilityHash", args.capabilityHash)).unique())) throw Error("Invalid photo.");
  const size = args.chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
  if (size > MAX_BYTES) throw Error("Invalid photo.");
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of args.chunks) { bytes.set(new Uint8Array(chunk), offset); offset += chunk.byteLength; }
  const contentType = droneDocumentType(bytes, args.contentType);
  if (!["image/jpeg", "image/png", "image/webp"].includes(contentType)) throw Error("Invalid photo.");
  const storageId = await ctx.storage.store(new Blob([bytes], { type: contentType }));
  const expiresAt = Date.now() + STAGE_LIFETIME;
  const id = await ctx.db.insert("checkout_profile_photos", { capabilityHash: args.capabilityHash, email, storageId, contentType, size, expiresAt, cleanupDueAt: expiresAt });
  await ctx.scheduler.runAt(expiresAt, (internal as any).checkoutPhotos.expire, { id, storageId });
  return { id, expiresAt };
} });

export const expire = internalMutation({ args: { id: v.id("checkout_profile_photos"), storageId: v.id("_storage"), attempt: v.optional(v.number()) }, handler: async (ctx, { id, storageId, attempt = 0 }) => {
  const photo = await ctx.db.get(id);
  const now = Date.now();
  if (!photo || photo.storageId !== storageId || photo.expiresAt > now) return;
  if (photo.bookingId) {
    const booking = await ctx.db.get(photo.bookingId);
    if (booking?.checkoutPhotoAutoAdopt === true && booking.accountId && await adoptCheckoutPhotoAfterOwnership(ctx, booking.accountId, booking._id)) return;
    const owner = await ctx.db.query("accounts").withIndex("by_avatar", q => q.eq("avatarStorageId", storageId)).first();
    const owned = await ctx.db.query("accounts").withIndex("by_owned_avatar", q => q.eq("avatarOwnedStorageId", storageId)).first();
    const deadline = await checkoutPhotoRetentionDeadline(ctx, photo, booking, now);
    if (owner || owned || deadline === undefined || deadline > now) {
      const account = booking?.accountId ? await ctx.db.get(booking.accountId) : null;
      const ownedAvatar = account?.avatarStorageId && account.avatarStorageId === account.avatarOwnedStorageId && await ctx.db.system.get(account.avatarStorageId);
      const adoptionRetry = booking?.checkoutPhotoAutoAdopt === true && booking.checkoutPhotoProfileConsent === true && account && !ownedAvatar && hasVerifiedRentalEmail(account) && !account.blockedAt && ["paid", "no_payment_required"].includes(booking.checkoutPaymentStatus ?? "");
      await ctx.db.patch(id, { cleanupDueAt: adoptionRetry ? now + STAGE_LIFETIME : deadline ? Math.max(now + STAGE_LIFETIME, deadline) : now + STAGE_LIFETIME });
      return;
    }
  }
  try { await deletePrivateFile(ctx, storageId); }
  catch (error) {
    if (attempt >= 5) throw error;
    await ctx.scheduler.runAfter(Math.min(60 * 60_000, 30_000 * 2 ** attempt), (internal as any).checkoutPhotos.expire, { id, storageId, attempt: attempt + 1 });
    return;
  }
  await ctx.db.delete(id);
} });

export const recoverDue = internalMutation({ args: {}, handler: async ctx => {
    if (!backgroundJobsEnabled()) return;
  const now = Date.now();
  const rows = await ctx.db.query("checkout_profile_photos").withIndex("by_cleanup_due", q => q.gte("cleanupDueAt", 0).lte("cleanupDueAt", now)).take(100);
  for (const row of rows) {
    await ctx.db.patch(row._id, { cleanupDueAt: now + STAGE_LIFETIME });
    if (row.bookingId) {
      const booking = await ctx.db.get(row.bookingId);
      const account = booking?.accountId ? await ctx.db.get(booking.accountId) : null;
      if (booking?.checkoutPhotoAutoAdopt === true && booking.checkoutPhotoProfileConsent === true && account && hasVerifiedRentalEmail(account) && !account.blockedAt && ["paid", "no_payment_required"].includes(booking.checkoutPaymentStatus ?? "") && await adoptCheckoutPhotoAfterOwnership(ctx, account._id, booking._id)) continue;
    }
    await ctx.scheduler.runAfter(0, (internal as any).checkoutPhotos.expire, { id: row._id, storageId: row.storageId });
  }
} });
