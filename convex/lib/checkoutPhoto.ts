export async function claimCheckoutPhoto(ctx: any, args: { capabilityHash: string; email: string; bookingId: any; now: number }) {
  const email = args.email.trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(args.capabilityHash) || !email || !Number.isSafeInteger(args.now)) throw Error("Your profile photo needs to be uploaded again.");
  const photo = await ctx.db.query("checkout_profile_photos").withIndex("by_capability", (query: any) => query.eq("capabilityHash", args.capabilityHash)).unique();
  const booking = await ctx.db.get(args.bookingId);
  if (!photo || !booking || photo.email !== email || booking.guestEmail?.trim().toLowerCase() !== email || (photo.bookingId && String(photo.bookingId) !== String(args.bookingId))) throw Error("Your profile photo needs to be uploaded again.");
  if (!photo.bookingId && (photo.expiresAt <= args.now || booking.status !== "pending_payment")) throw Error("Your profile photo needs to be uploaded again.");
  if (!await ctx.db.system.get(photo.storageId)) throw Error("Your profile photo needs to be uploaded again.");
  if (!photo.bookingId) await ctx.db.patch(photo._id, { bookingId: args.bookingId });
  return photo._id;
}
