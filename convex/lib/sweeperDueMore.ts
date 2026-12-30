import { internal } from "../_generated/api";

type Probe = {
  worker: any;
  due: (ctx: any, now: number) => Promise<boolean>;
};

async function indexedDue(ctx: any, table: string, index: string, apply: (q: any) => any) {
  return (await ctx.db.query(table).withIndex(index, apply).take(1)).length > 0;
}

export const SWEEPER_PROBES_MORE: Probe[] = [
  {
    worker: (internal as any).bookingStockClaims.reconcile,
    due: async (ctx, now) => {
      for (const state of ["acquiring", "prepared", "executing", "executed"] as const) {
        if (await indexedDue(ctx, "booking_stock_claims", "by_state_due", (q) => q.eq("state", state).gte("retryAt", 0).lte("retryAt", now))) return true;
      }
      return indexedDue(ctx, "booking_stock_claims", "by_state_due", (q) => q.eq("state", "review"));
    },
  },
  {
    worker: internal.rmv2_webhook.retryDue,
    due: async (ctx, now) => {
      if (await indexedDue(ctx, "bookings", "by_rmv2_sync_due", (q) => q.eq("rmv2SyncStatus", "pending").lte("rmv2SyncDueAt", now))) return true;
      for (const status of ["queued", "sending"] as const) {
        if (await indexedDue(ctx, "admin_notifications", "by_manager_due", (q) => q.eq("managerStatus", status).lte("managerDueAt", now))) return true;
      }
      const stock = await ctx.db.query("manager_checkout_stock").withIndex("by_key", (q: any) => q.eq("key", "website")).unique();
      return !!stock && stock.deliveredRevision !== stock.revision && (stock.dueAt ?? 0) <= now;
    },
  },
  {
    worker: internal.bookings.releaseExpiredHolds,
    due: (ctx, now) => indexedDue(ctx, "reservations", "by_status_expiry", (q) => q.eq("status", "hold").gte("holdExpiresAt", 0).lte("holdExpiresAt", now)),
  },
  {
    worker: internal.accountAccess.retryRentalAccess,
    due: (ctx, now) => indexedDue(ctx, "bookings", "by_account_access_retry", (q) => q.gt("accountAccessEmailRetryAt", 0).lte("accountAccessEmailRetryAt", now)),
  },
  {
    worker: (internal as any).accountClaims.recoverPaidBootstraps,
    due: (ctx, now) => indexedDue(ctx, "bookings", "by_account_bootstrap_due", (q) => q.gte("accountBootstrapDueAt", 0).lte("accountBootstrapDueAt", now)),
  },
  {
    worker: internal.chat.recoverGafferAutoResume,
    due: async (ctx, now) =>
      await indexedDue(ctx, "chat_threads", "by_escalated_resume_recovery", (q) => q.eq("escalated", true).eq("gafferResumeRecoveryAt", undefined))
      || await indexedDue(ctx, "chat_threads", "by_escalated_resume_recovery", (q) => q.eq("escalated", true).gte("gafferResumeRecoveryAt", 0).lte("gafferResumeRecoveryAt", now)),
  },
  {
    worker: internal.chat.recoverGafferAlerts,
    due: (ctx, now) => indexedDue(ctx, "gaffer_alert_jobs", "by_state_check", (q) => q.eq("state", "pending").gte("checkAt", 0).lte("checkAt", now)),
  },
  {
    worker: (internal as any).rentalChatReminders.recover,
    due: async (ctx, now) =>
      await indexedDue(ctx, "rental_chat_reminders", "by_state_recover", (q) => q.eq("state", "scheduled").lte("recoverAt", now))
      || await indexedDue(ctx, "rental_chat_reminders", "by_pickup_alert_recover", (q) => q.gt("pickupAlertRecoverAt", 0).lte("pickupAlertRecoverAt", now)),
  },
  {
    worker: internal.checkout.reconcileCancellations,
    due: (ctx, now) => indexedDue(ctx, "rental_cancellations", "by_retry", (q) => q.gt("retryAt", 0).lte("retryAt", now)),
  },
  {
    worker: (internal as any).cancellationRefundAlerts.dispatchUnmatched,
    due: (ctx, now) => indexedDue(ctx, "cancellation_unmatched_refund_observations", "by_next_attempt", (q) => q.lte("nextAttemptAt", now)),
  },
  {
    worker: internal.verificationArchiveWorker.retryDue,
    due: async (ctx, now) => {
      if ((await ctx.db.query("verification_archives").withIndex("by_status_due", (q: any) => q.eq("status", "pending").lte("dueAt", now)).take(1)).length) return true;
      return (await ctx.db.query("verification_archives").withIndex("by_supplemental_due", (q: any) => q.eq("supplementalStatus", "pending").lte("supplementalDueAt", now)).take(1)).length > 0;
    },
  },
  {
    worker: (internal as any).checkoutPhotos.recoverDue,
    due: (ctx, now) => indexedDue(ctx, "checkout_profile_photos", "by_cleanup_due", (q) => q.gte("cleanupDueAt", 0).lte("cleanupDueAt", now)),
  },
  {
    worker: internal.filmFundEntries.dispatchPendingRefunds,
    due: (ctx, now) => indexedDue(ctx, "film_fund_entries", "by_state_refund_check", (q) => q.eq("state", "refund_pending").gte("refundNextCheckAt", 0).lte("refundNextCheckAt", now)),
  },
  {
    worker: internal.swapStockAudit.runDue,
    due: (ctx, now) => indexedDue(ctx, "swap_stock_applied_receipts", "by_audit_due", (q) => q.gte("auditDueAt", 0).lte("auditDueAt", now)),
  },
  {
    worker: internal.normalizedAccountEmailMigration.backfill,
    due: async (ctx) => {
      const state = await ctx.db.query("normalized_account_email_migrations").withIndex("by_key", (q: any) => q.eq("key", "accounts-v1")).first();
      return !state?.complete;
    },
  },
  {
    worker: (internal as any).caseIdentity.runBackfill,
    due: async (ctx) => {
      const state = await ctx.db.query("rental_case_identity_backfill").withIndex("by_key", (q: any) => q.eq("key", "v1")).unique();
      return !state?.completedAt && !state?.attentionAt;
    },
  },
];
