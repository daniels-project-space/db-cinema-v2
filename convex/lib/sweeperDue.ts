import { internal } from "../_generated/api";

type Probe = {
  worker: any;
  due: (ctx: any, now: number) => Promise<boolean>;
};

async function takeDue(query: Promise<unknown[]>) {
  return (await query).length > 0;
}

async function indexedDue(
  ctx: any,
  table: string,
  index: string,
  apply: (q: any) => any,
) {
  return takeDue(ctx.db.query(table).withIndex(index, apply).take(1));
}

/** Cheap due probes for recovery workers. Each probe reads at most a few index rows. */
export const SWEEPER_PROBES: Probe[] = [
  {
    worker: internal.rentalEmailDelivery.dispatchDue,
    due: async (ctx, now) => {
      for (const state of ["pending", "sending"] as const) {
        if (await indexedDue(ctx, "rental_email_deliveries", "by_state_due", (q) => q.eq("state", state).lte("dueAt", now))) return true;
      }
      return false;
    },
  },
  {
    worker: internal.rentalEmailDelivery.checkProviderDue,
    due: (ctx, now) => indexedDue(ctx, "rental_email_deliveries", "by_provider_check", (q) => q.eq("state", "sent").gte("providerCheckDueAt", 0).lte("providerCheckDueAt", now)),
  },
  {
    worker: internal.restrictedIdentityAlerts.dispatchDue,
    due: async (ctx, now) =>
      await indexedDue(ctx, "restricted_identity_alert_jobs", "by_state_due", (q) => q.eq("state", "pending").lte("dueAt", now))
      || await indexedDue(ctx, "restricted_identity_recheck_jobs", "by_state_due", (q) => q.eq("state", "pending").lte("dueAt", now)),
  },
  {
    worker: internal.accountRestrictionNotice.dispatchDue,
    due: async (ctx, now) => {
      for (const state of ["pending", "sending", "delivering"] as const) {
        if (await indexedDue(ctx, "account_restriction_notices", "by_state_due", (q) => q.eq("state", state).lte("dueAt", now))) return true;
      }
      return false;
    },
  },
  {
    worker: (internal as any).caseIdentity.dispatchDue,
    due: async (ctx, now) => {
      for (const table of ["rental_case_identity_jobs", "rental_case_identity_rechecks", "rental_case_identity_scans", "rental_case_identity_cleanups"] as const) {
        if (await indexedDue(ctx, table, "by_state_due", (q) => q.eq("state", "pending").lte("dueAt", now))) return true;
      }
      return false;
    },
  },
  {
    worker: internal.ownerTelegram.retryDue,
    due: async (ctx, now) => {
      for (const status of ["queued", "sending"] as const) {
        if (await indexedDue(ctx, "admin_notifications", "by_telegram_due", (q) => q.eq("telegramStatus", status).lte("telegramDueAt", now))) return true;
      }
      return false;
    },
  },
  {
    worker: internal.adminPushDelivery.retryDue,
    due: async (ctx, now) => {
      for (const status of ["queued", "retry", "delivering"] as const) {
        if (await indexedDue(ctx, "admin_push_deliveries", "by_status_due", (q) => q.eq("status", status).lte("nextAttemptAt", now))) return true;
      }
      return false;
    },
  },
  {
    worker: internal.renterPushDelivery.retryDue,
    due: async (ctx, now) => {
      for (const status of ["queued", "retry", "provider_retry", "claimed", "delivering"] as const) {
        if (await indexedDue(ctx, "renter_push_deliveries", "by_status_due", (q) => q.eq("status", status).lte("nextAttemptAt", now))) return true;
      }
      return false;
    },
  },
  {
    worker: (internal as any).guestRentalClaims.dispatchDue,
    due: (ctx, now) => indexedDue(ctx, "guest_rental_claim_jobs", "by_state_due", (q) => q.eq("state", "pending").lte("nextAttemptAt", now)),
  },
  {
    worker: (internal as any).diditWebhookInbox.dispatchDue,
    due: async (ctx, now) => {
      for (const status of ["pending", "processing"] as const) {
        if (await indexedDue(ctx, "didit_webhook_inbox", "by_status_due", (q) => q.eq("status", status).lte("dueAt", now))) return true;
      }
      return false;
    },
  },
  {
    worker: (internal as any).membershipRefundJobs.dispatchDue,
    due: (ctx, now) => indexedDue(ctx, "membership_refund_jobs", "by_state_due", (q) => q.eq("state", "pending").lte("retryAt", now)),
  },
  {
    worker: internal.checkoutRecoveryMail.processDue,
    due: (ctx, now) => indexedDue(ctx, "checkout_recoveries", "by_state_due", (q) => q.eq("state", "waiting").lte("dueAt", now)),
  },
  {
    worker: internal.checkoutRecoveryMail.recoverGuestConfirmations,
    due: (ctx, now) => indexedDue(ctx, "checkout_recoveries", "by_guest_confirmation_due", (q) => q.eq("state", "pending_confirmation").gte("guestConfirmationDueAt", 0).lte("guestConfirmationDueAt", now)),
  },
];
