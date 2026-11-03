import { queueOwnerNotification } from "./adminPush";
import { accountForRental } from "./rentalAccount";

export async function updateRenterBlacklist(ctx: any, account: any, active: boolean, reason: string) {
  const rows = await ctx.db
    .query("renter_blacklist")
    .withIndex("by_account_active", (q: any) => q.eq("accountId", account._id).eq("active", true))
    .take(10);
  if (!active) {
    for (const row of rows) await ctx.db.patch(row._id, { active: false, deactivatedAt: Date.now(), updatedAt: Date.now() });
    return;
  }
  if (!account.renterPersonKey) return;
  const existing = rows[0];
  if (existing) {
    await ctx.db.patch(existing._id, { personKey: account.renterPersonKey, reason, updatedAt: Date.now() });
    return;
  }
  await ctx.db.insert("renter_blacklist", {
    accountId: account._id,
    personKey: account.renterPersonKey,
    reason,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    active: true,
  });
}

export async function recordRenterBlacklistIdentity(ctx: any, booking: any, personKey: string) {
  const account = await accountForRental(ctx, booking);
  if (!account) return;
  if (account.blockedAt != null) {
    await updateRenterBlacklist(ctx, { ...account, renterPersonKey: personKey }, true, account.blockedReason ?? "Restricted account");
    return;
  }
  const matches = await ctx.db
    .query("renter_blacklist")
    .withIndex("by_person_active", (q: any) => q.eq("personKey", personKey).eq("active", true))
    .take(100);
  for (const match of matches) {
    if (match.accountId === account._id) continue;
    const previous = await ctx.db
      .query("renter_blacklist_alerts")
      .withIndex("by_booking_blacklist", (q: any) => q.eq("bookingId", booking._id).eq("blacklistId", match._id))
      .first();
    if (previous) continue;
    const alertId = await ctx.db.insert("renter_blacklist_alerts", {
      attemptedAccountId: account._id,
      blockedAccountId: match.accountId,
      bookingId: booking._id,
      blacklistId: match._id,
      createdAt: Date.now(),
      status: "open",
    });
    try {
      const notificationId = await queueOwnerNotification(ctx, {
        eventKey: `renter-blacklist-match:${alertId}`,
        kind: "blacklist_match",
        accountId: account._id,
        bookingId: booking._id,
        title: "Possible identity match — review needed",
        body: "A renter verification matches an active restricted account. No account or rental was blocked. Please review both accounts.",
      });
      await ctx.db.patch(alertId, { notificationId });
    } catch {
      console.error("Blacklist match saved; staff notification needs recovery");
    }
  }
}
