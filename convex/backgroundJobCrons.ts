import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";

/** Cron-only entry points for jobs that checkout or account flows also call directly. */
export const reconcileBookingStockClaims = internalAction({
  args: {},
  handler: async (ctx): Promise<void> => {
    if (!backgroundJobsEnabled()) return;
    await ctx.runAction((internal as any).bookingStockClaims.reconcile, {});
  },
});

export const reconcileRentalExtensions = internalAction({
  args: {},
  handler: async (ctx): Promise<void> => {
    if (!backgroundJobsEnabled()) return;
    await ctx.runAction(internal.rentalExtensionPayments.reconcile, {});
  },
});

export const reconcileRentalAdditions = internalAction({
  args: {},
  handler: async (ctx): Promise<void> => {
    if (!backgroundJobsEnabled()) return;
    await ctx.runAction(internal.rentalAdditions.reconcile, {});
  },
});

export const reconcileRentalDelivery = internalAction({
  args: {},
  handler: async (ctx): Promise<void> => {
    if (!backgroundJobsEnabled()) return;
    await ctx.runAction(internal.rentalDelivery.reconcile, {});
  },
});

export const reconcileRentalSwaps = internalAction({
  args: {},
  handler: async (ctx): Promise<void> => {
    if (!backgroundJobsEnabled()) return;
    await ctx.runAction(internal.rentalSwapPayments.reconcile, {});
  },
});

export const reconcileSwapStock = internalAction({
  args: {},
  handler: async (ctx): Promise<void> => {
    if (!backgroundJobsEnabled()) return;
    await ctx.runAction(internal.swapStockOperations.reconcile, {});
  },
});

export const syncSharedStock = internalAction({
  args: { force: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<void> => {
    if (!backgroundJobsEnabled()) return;
    await ctx.runAction(internal.sync.syncHyggloReservations, args);
  },
});

export const processFilmFundOpening = internalAction({
  args: {},
  handler: async (ctx): Promise<void> => {
    if (!backgroundJobsEnabled()) return;
    await ctx.runAction(internal.filmFundNotifications.processOpeningAnnouncements, {});
  },
});

export const sendReferralCampaigns = internalAction({
  args: {},
  handler: async (ctx): Promise<void> => {
    if (!backgroundJobsEnabled()) return;
    await ctx.runAction(internal.referralMail.sendCampaign, {});
  },
});
