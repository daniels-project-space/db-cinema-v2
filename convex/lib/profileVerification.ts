import { belongsToRentalAccount, hasUniqueVerifiedRentalEmail } from "./rentalAccount";
import { retainVerificationArchiveLink } from "./verificationArchiveLink";
import { queueRmv2Sync } from "./rmv2SyncQueue";
import { verificationDetail, verificationUpdateMessage } from "./verificationReuse";
import { nextVerificationEvidenceRevision } from "../../shared/verificationEvidenceRevision";
import { SOURCE_LEVEL_FENCE_READY } from "../../shared/verificationSourceRollout";

export async function revokeChangedProfileVerification(ctx: any, account: any, name: unknown) {
  if (SOURCE_LEVEL_FENCE_READY) return false;
  if (verificationDetail(name) === verificationDetail(account.name)) return false;
  const uniqueLegacyOwner = await hasUniqueVerifiedRentalEmail(ctx, account);
  const [linked, legacy] = await Promise.all([
    ctx.db.query("bookings").withIndex("by_account_status", (q: any) => q.eq("accountId", account._id).eq("status", "pending_verification")).take(101),
    uniqueLegacyOwner ? ctx.db.query("bookings").withIndex("by_guestEmail_status", (q: any) => q.eq("guestEmail", account.email).eq("status", "pending_verification")).take(101) : Promise.resolve([]),
  ]);
  if (linked.length > 100 || legacy.length > 100) throw Error("Too many open rentals to update this profile automatically. Contact the team.");
  const bookings = [...new Map([...linked, ...legacy].filter(booking => (booking.accountId || uniqueLegacyOwner) && belongsToRentalAccount(booking, account)).map(booking => [booking._id, booking])).values()] as any[];
  for (const booking of bookings) {
    if (!booking.verificationReusedFrom) continue;
    const previousStatus = booking.idVerifyStatus;
    await retainVerificationArchiveLink(ctx, booking);
    await ctx.db.patch(booking._id, {
      idVerifyStatus: "requires_input", verificationEvidenceRevision: nextVerificationEvidenceRevision(booking), verificationReusedFrom: undefined, verificationExpiresAt: undefined,
      verificationNote: "Your account details changed. Complete a new identity and address check before handover.",
    });
    await verificationUpdateMessage(ctx, booking._id, previousStatus, "requires_input");
    await queueRmv2Sync(ctx, booking._id);
  }
  return true;
}
