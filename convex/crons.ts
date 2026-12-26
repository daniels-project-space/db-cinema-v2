import { cronJobs } from "convex/server";
import { api, internal } from "./_generated/api";

const crons = cronJobs();
// Reconcile private, consented portrait references after retention or source changes.
crons.interval("reconcile-private-verification-portraits", { hours: 24 }, internal.privateVerificationPortrait.reconcile, {});
// Finish the normalized-email index migration automatically in bounded
// transactions; account creation remains fail-closed until it completes.
crons.interval("backfill-normalized-account-emails", { minutes: 1 }, internal.normalizedAccountEmailMigration.backfill, {});
crons.interval("purge-expired-basket-consents", { hours: 1 }, (internal as any).accountBasketSnapshot.purgeExpiredConsent, {});
crons.interval("recover-checkout-profile-photo-cleanup", { minutes: 5 }, (internal as any).checkoutPhotos.recoverDue, {});
crons.interval("recover-guest-rental-claims", { minutes: 5 }, (internal as any).guestRentalClaims.dispatchDue, {});
crons.interval("recover-didit-webhooks", { minutes: 5 }, (internal as any).diditWebhookInbox.dispatchDue, {});
crons.interval("purge-component-replacement-quotes", { hours: 1 }, (internal as any).componentReplacementQuoteState.purgeExpired, {});
crons.interval("recover-membership-refunds", { minutes: 5 }, (internal as any).membershipRefundJobs.dispatchDue, {});
crons.interval("reconcile-unmatched-refunds", { minutes: 5 }, (internal as any).cancellationRefundAlerts.dispatchUnmatched, {});

// Durable pickup scheduling recovery; requests only due/new-policy bookings.
crons.interval("pickup-rental-security-holds", { minutes: 5 }, internal.holdRenewal.pickupsDue, {});

// Release expired soft cart holds.
crons.interval("release-holds", { minutes: 5 }, internal.bookings.releaseExpiredHolds, {});
crons.interval("audit-orphan-inventory-holds", { hours: 24 }, internal.bookings.auditOrphanHolds, {});

// Reconcile paid checkouts when webhooks are delayed; retire only Stripe-confirmed unpaid ones.
crons.interval("reconcile-rental-checkouts", { minutes: 5 }, internal.checkout.reconcilePendingPayments, {});
crons.interval("reconcile-requested-cancellations", { minutes: 5 }, internal.checkout.reconcileCancellations, {});
crons.interval("reconcile-booking-stock-claims", { minutes: 1 }, (internal as any).bookingStockClaims.reconcile, {});

crons.interval("reconcile-rental-extensions",{minutes:5},internal.rentalExtensionPayments.reconcile,{});
crons.interval("reconcile-rental-prices",{minutes:5},internal.rentalPricePayments.reconcile,{});
crons.interval("audit-unlocked-price-refunds",{hours:24},internal.rentalPriceState.auditUnlockedRefunds,{});

crons.interval("reconcile-rental-additions",{minutes:5},internal.rentalAdditions.reconcile,{});
crons.interval("reconcile-legacy-addition-refunds",{minutes:5},internal.checkout.reconcileLegacyAddonRefunds,{});
crons.interval("audit-addition-stock-markers",{hours:24},(internal as any).additionStockAudit.audit,{});
crons.interval("reconcile-rental-delivery-quotes",{minutes:5},internal.rentalDelivery.reconcile,{});
crons.interval("reconcile-rental-item-swaps",{minutes:5},internal.rentalSwapPayments.reconcile,{});
crons.interval("recover-manager-marketing-receipts", { minutes: 5 }, (internal as any).marketingAdmin.recoverManagerReceipts, {});
crons.interval("reconcile-swap-stock-operations",{minutes:5},internal.swapStockOperations.reconcile,{});
crons.interval("recover-safe-legacy-swap-receipts",{minutes:5},internal.swapStockAudit.recoverSafeLegacyReceipts,{});
crons.interval("audit-converted-swap-stock",{minutes:5},internal.swapStockAudit.runDue,{});
crons.interval("backfill-converted-swap-audits",{minutes:5},internal.swapStockAudit.backfill,{});
crons.interval("restricted-identity-alerts", { minutes: 1 }, internal.restrictedIdentityAlerts.dispatchDue, {});
crons.interval("case-identity-alerts", { minutes: 2 }, (internal as any).caseIdentity.dispatchDue, {});
crons.interval("case-identity-backfill", { minutes: 5 }, (internal as any).caseIdentity.runBackfill, {});
crons.interval("retry-owner-telegram-alerts", { minutes: 2 }, internal.ownerTelegram.retryDue, {});
crons.interval("recover-gaffer-inquiry-alerts", { minutes: 5 }, internal.chat.recoverGafferAlerts, {});
crons.interval("recover-gaffer-auto-resume", { minutes: 2 }, internal.chat.recoverGafferAutoResume, {});
crons.interval("purge-rental-chat-reminder-metadata", { hours: 24 }, (internal as any).rentalChatReminders.purgeMetadata, {});
crons.interval("purge-gaffer-inquiry-alerts", { hours: 1 }, internal.chat.purgeGafferAlerts, {});
crons.interval("purge-gaffer-call-telemetry", { hours: 24 }, internal.analytics.purgeGafferCallTelemetry, {});
crons.interval("retry-rental-account-links", { minutes: 5 }, internal.accountAccess.retryRentalAccess, {});
crons.interval("recover-paid-account-bootstrap", { minutes: 5 }, (internal as any).accountClaims.recoverPaidBootstraps, {});

// Lapse membership perks with the real Stripe subscription (deactivates cancelled/unpaid members).
crons.interval("reconcile-memberships", { hours: 6 }, internal.checkout.reconcileMemberships, {});

// Expire old login sessions (enforces session TTL — queries can't read the clock).
crons.interval("sweep-sessions", { hours: 1 }, internal.accounts.sweepExpiredSessions, {});
crons.interval("purge-expired-account-verification-reuse", { hours: 24 }, internal.accounts.purgeExpiredRentalVerification, {});
crons.interval("sweep-orphan-avatar-uploads", { hours: 1 }, internal.accounts.sweepAvatarUploads, {});

// Pickup-tomorrow / return-today reminders (email + Telegram).
crons.interval("send-reminders", { hours: 12 }, internal.notify.sendReminders, {});
crons.interval("schedule-rental-chat-reminders", { hours: 1 }, (internal as any).rentalChatReminders.backfill, {});
crons.interval("recover-rental-chat-reminders", { minutes: 2 }, (internal as any).rentalChatReminders.recover, {});
crons.daily("review-story-prize-deadlines", { hourUTC: 8, minuteUTC: 15 }, internal.reviewPrize.maintenance, {});
crons.interval("settled-rental-review-emails", { hours: 12 }, internal.reviewFollowUp.processDue, {});
crons.interval("verify-archived-document-readability", { minutes: 5 }, internal.verificationArchive.scheduleReadProofs, {});
crons.interval("purge-verification-reuse-claims", { hours: 1 }, internal.verificationReuseClaimState.purgeExpired, {});
crons.interval("late-fee-notices-and-collection", { hours: 1 }, internal.lateFees.processDue, {});
// Provider reads only: an administrator must explicitly initiate each collection.
crons.interval("saved-card-charge-reconciliation", { minutes: 5 }, internal.securityCharges.processPending, {});
crons.interval("send-return-statements", { hours: 1 }, internal.invoice.retryReturnStatements, {});
// This is an expiry check, not a repeated charge. A hold is replaced only when it
// is within 24 hours of its issuer-provided expiry, so a six-hour cadence leaves
// several opportunities to resolve any authentication request for long rentals.
crons.interval("renew-rental-security-holds", { hours: 6 }, internal.holdRenewal.renewDue, {});
crons.interval("reconcile-rental-verifications", { hours: 1 }, internal.diditSweep.start, {});
crons.interval("retry-verification-reconcile-alerts", { minutes: 5 }, internal.diditSweep.retryFailureAlerts, {});
crons.interval("archive-verification-documents", { minutes: 5 }, internal.verificationArchiveWorker.retryDue, {});
crons.interval("retry-rental-manager-delivery", { minutes: 1 }, internal.rmv2_webhook.retryDue, {});
crons.interval("purge-expired-verification-documents", { hours: 24 }, internal.verificationArchive.purgeExpired, {});
crons.daily("auto-close-inactive-support-chats", { hourUTC: 3, minuteUTC: 20 }, internal.chatAttachments.closeInactiveSupportThreads, {});
crons.interval("purge-expired-chat-attachments", { hours: 1 }, internal.chatAttachments.purgeExpired, {});
crons.interval("monitor-chat-attachment-scanner", { minutes: 5 }, (internal as any).chatScannerMonitor.check, {});
crons.interval("purge-chat-attachment-audit-history", { hours: 24 }, internal.chatAttachments.purgeExpiredActionAudits, {});
crons.interval("backfill-legacy-case-chat-archives", { hours: 24 }, internal.lib.chatCaseArchive.backfillLegacyCaseArchives, {});

crons.interval("expire-rental-verifications", { hours: 1 }, internal.bookings.expireRentalVerifications, {});

// Expire store credit past its one-year window (Phase 3).
crons.interval("expire-credits", { hours: 24 }, internal.credits.expire, {});
crons.interval("purge-expired-shared-checkout-carts", { hours: 24 }, internal.checkoutCartData.purgeExpired, {});

// Keep the storefront catalog fresh from RMv2 (listings, pricing, images-source).
crons.interval("sync-rmv2-catalog", { minutes: 30 }, internal.sync.syncFromRmv2, {});

// Mirror all upstream shared stock, repair holds and owner blocks. Website
// reservations stay local; their manager copies are excluded to avoid duplication.
// Precise stock expires after five minutes: two-minute polling tolerates one
// missed refresh without making every intraday release fall back to whole days.
crons.interval(
  "sync-hygglo-reservations",
  { minutes: 2 },
  internal.sync.syncHyggloReservations,
  { force: true },
);

// Demand is historical analytics, not live availability. Recompute daily
// rather than rereading the history during every reservation sync.
crons.interval("refresh-rental-demand", { hours: 24 }, internal.sync.refreshDemandFromRmv2, {});

// Sweep stale API rate-limit rows.
crons.interval("sweep-rate-limits", { hours: 24 }, internal.rateLimit.sweep, {});

// Notify "tell me when it's free" waiters whose item has opened up for their dates.
crons.interval("waitlist-check", { minutes: 15 }, internal.waitlist.checkAndNotify, {});

crons.interval("automatic-basket-followups", { minutes: 1 }, internal.checkoutRecoveryMail.processDue, {});
crons.interval("recover-guest-basket-confirmations", { minutes: 1 }, internal.checkoutRecoveryMail.recoverGuestConfirmations, {});
crons.interval("purge-guest-basket-followups", { hours: 24 }, (internal as any).checkoutRecovery._purgeExpiredGuests, {});
crons.interval("consented-film-fund-opening", { minutes: 15 }, internal.filmFundNotifications.processOpeningAnnouncements, {});
crons.interval("reconcile-film-fund-refunds", { minutes: 5 }, internal.filmFundEntries.dispatchPendingRefunds, {});
crons.interval("backfill-film-fund-refund-recovery", { hours: 24 }, internal.filmFundEntries.backfillPendingRefunds, {});

crons.interval("expire-referral-vouchers",{hours:1},internal.referrals.expire,{});
crons.interval("reconcile-completed-referrals",{hours:1},internal.referrals.reconcile,{});
crons.interval("referral-campaign-delivery",{minutes:5},internal.referralMail.sendCampaign,{});
crons.interval("renter-push-recovery", { minutes: 2 }, internal.renterPushDelivery.retryDue, {});
crons.interval("admin-push-recovery", { minutes: 2 }, internal.adminPushDelivery.retryDue, {});
crons.interval("sweep-chat-attachment-uploads", { minutes: 5 }, internal.chatAttachments.sweep, {});
crons.interval("rental-email-recovery", { minutes: 1 }, internal.rentalEmailDelivery.dispatchDue, {});
crons.interval("rental-email-provider-status", { minutes: 5 }, internal.rentalEmailDelivery.checkProviderDue, {});
crons.interval("account-restriction-notices", { minutes: 1 }, internal.accountRestrictionNotice.dispatchDue, {});
// Pull Gmail history from one persistent cursor; Gaffer processing remains on
// the site API so incoming email uses the same claims, retries and handoff path.
crons.interval("sync-business-gmail", { minutes: 1 }, internal.gmailSync.sync, {});
// Resend status polling backs up generic inbox messages when outbound-status
// webhooks are not configured. Booking transactional mail has its own poller.
crons.interval("generic-email-provider-status", { minutes: 5 }, (internal as any).emailInbox.checkResendDeliveryDue, {});
// DCW-45 Creators Program: 24h/72h post persistence checks and branded mail.
crons.interval("creator-post-persistence", { hours: 1 }, internal.creatorChecks.checkPersistence, {});
crons.interval("creator-mail-dispatch", { minutes: 2 }, internal.creatorMail.processDue, {});
export default crons;
