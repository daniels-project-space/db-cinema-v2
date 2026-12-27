import { depositReturnReceipt } from "./lib/depositReturnReceipt";
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { inspectionRecord } from "./lib/returnInspectionFields";
import { cancellationReceipt } from "./lib/cancellationFields";
import { replacementCatalogItems, replacementStockSelection, replacementCustomerOffer } from "./lib/componentReplacementQuoteFields";
import { renterPushNoticeValidator } from "./lib/renterPushFields";
import { componentReplacementEvidenceValidator } from "./lib/componentReplacementEvidence";
import { customerProfileFields } from "./lib/customerMemoryValidator";

const componentAllocation = v.object({ version: v.literal("component-allocation-v1"), id: v.string(), replacementValuePence: v.number(), extensionAdjustmentPence: v.optional(v.array(v.number())), components: v.array(v.object({ inventoryUnitId: v.id("inventory_units"), qty: v.number() })), substitution: v.optional(v.object({originalName:v.string(),replacementName:v.string(),priceAdjustmentPence:v.number(),weightGrams:v.number()})) });

/**
 * Db Cinema Rentals v2 — standalone storefront schema.
 *
 * Three-layer availability model (SPEC §2):
 *   inventory_units (physical, quantity truth)
 *     ← listings (buyable bundles draw on units via a BOM)
 *       ← reservations (the single availability ledger; every hold from any
 *          source — site bookings, subscriptions, and Hygglo/RMv2 mirror)
 *
 * RMv2 (hearty-oyster-600) is the upstream availability source of truth; its
 * Hygglo reservations are mirrored into `reservations` (source:"hygglo") by a
 * Trigger sync job through an httpAction bridge. `rmv2_sync_state` tracks it.
 */
export default defineSchema({
  replacement_stock_reservations: defineTable({
    bookingId:v.id("bookings"), bookingRevision:v.number(),
    items:v.array(v.object({itemId:v.string(),start:v.number(),returnAt:v.number(),quantity:v.number()})),
    state:v.union(v.literal("reserving"),v.literal("reserved"),v.literal("binding"),v.literal("bound"),v.literal("releasing"),v.literal("released")),
    fingerprint:v.optional(v.string()), sessionId:v.optional(v.string()), releasedAt:v.optional(v.number()),
    createdAt:v.number(), updatedAt:v.number(),
  }).index("by_booking",["bookingId"]),
  rental_no_handover_evidence: defineTable({ bookingId:v.id("bookings"), bookingRevision:v.number(), requestId:v.string(), observedAt:v.number(), recordedAt:v.number(), reason:v.string(), ingestedAt:v.number() }).index("by_booking_revision",["bookingId","bookingRevision"]).index("by_request",["requestId"]),
  account_basket_revisions: defineTable({ accountId:v.id("accounts"), revision:v.number(), fingerprint:v.string(), lastRequestId:v.string(), lastExpectedRevision:v.number(), updatedAt:v.number() }).index("by_account", ["accountId"]),
  account_basket_consents: defineTable({ accountId:v.id("accounts"), requestId:v.string(), revision:v.number(), fingerprint:v.string(), quoteProofHash:v.string(), termsVersion:v.string(), tier:v.string(), intro:v.string(), leaseId:v.string(), expiresAt:v.number(), usedLeaseId:v.optional(v.string()), usedGeneration:v.optional(v.number()) }).index("by_account_request",["accountId","requestId"]).index("by_expiry",["expiresAt"]),
  guest_basket_revisions: defineTable({ capabilityHash:v.string(), revision:v.number(), fingerprint:v.string(), lastRequestId:v.string(), lastExpectedRevision:v.number(), updatedAt:v.number(), expiresAt:v.number() }).index("by_capability",["capabilityHash"]).index("by_expiry",["expiresAt"]),
  guest_basket_snapshots: defineTable({ capabilityHash:v.string(), revision:v.number(), fingerprint:v.string(), snapshot:v.any(), lastRequestId:v.string(), lastExpectedRevision:v.number(), lastCommandHash:v.string(), updatedAt:v.number(), expiresAt:v.number(), checkoutLeaseGeneration:v.optional(v.number()), checkoutLease:v.optional(v.object({id:v.string(),generation:v.number(),revision:v.number(),fingerprint:v.string(),bookingId:v.optional(v.id("bookings")),sessionId:v.optional(v.string())})), lastCheckoutResolution:v.optional(v.object({id:v.string(),bookingId:v.id("bookings"),sessionId:v.string(),outcome:v.union(v.literal("paid"),v.literal("expired")),resolvedRevision:v.optional(v.number())})), migratedTo:v.optional(v.object({targetHash:v.string(),requestId:v.string(),sourceRevision:v.number(),sourceFingerprint:v.string(),targetRevision:v.number(),targetFingerprint:v.string()})) }).index("by_capability",["capabilityHash"]).index("by_expiry",["expiresAt"]).index("by_checkout_booking",["checkoutLease.bookingId"]),
  checkout_profile_photos: defineTable({capabilityHash:v.string(),email:v.string(),storageId:v.id("_storage"),contentType:v.optional(v.string()),size:v.optional(v.number()),expiresAt:v.number(),cleanupDueAt:v.optional(v.number()),bookingId:v.optional(v.id("bookings"))}).index("by_capability",["capabilityHash"]).index("by_expiry",["expiresAt"]).index("by_cleanup_due",["cleanupDueAt"]).index("by_booking",["bookingId"]),
  didit_webhook_inbox: defineTable({
    eventId:v.string(), sessionId:v.string(), vendorData:v.string(), sourceBookingId:v.optional(v.id("bookings")), eventAt:v.number(), payloadDigest:v.string(), chunkCount:v.number(), receivedAt:v.number(),
    status:v.union(v.literal("pending"),v.literal("processing"),v.literal("done"),v.literal("failed")), dueAt:v.number(), attempts:v.number(), generation:v.number(),
    leaseUntil:v.optional(v.number()), completedAt:v.optional(v.number()), payloadPurgedAt:v.optional(v.number()), archiveRequired:v.optional(v.boolean()), archiveState:v.optional(v.union(v.literal("pending"),v.literal("captured"))), archiveGeneration:v.optional(v.number()),
  }).index("by_event",["eventId"]).index("by_vendor",["vendorData"]).index("by_source_booking",["sourceBookingId"]).index("by_source_vendor",["sourceBookingId","vendorData"]).index("by_session_time",["sessionId","eventAt"]).index("by_session_status",["sessionId","status"]).index("by_source_session_vendor_status_purged_completed",["sourceBookingId","sessionId","vendorData","status","payloadPurgedAt","completedAt"]).index("by_source_session_vendor_status_purged_completed_received",["sourceBookingId","sessionId","vendorData","status","payloadPurgedAt","completedAt","receivedAt"]).index("by_status_due",["status","dueAt"]),
  didit_webhook_inbox_chunks: defineTable({ inboxId:v.id("didit_webhook_inbox"), ordinal:v.number(), ciphertext:v.string() }).index("by_inbox_ordinal",["inboxId","ordinal"]),
  didit_inbox_reconciliation_audits: defineTable({ inboxId:v.id("didit_webhook_inbox"), archiveId:v.id("verification_archives"), bookingId:v.id("bookings"), accountId:v.id("accounts"), reason:v.string(), actorHash:v.string(), createdAt:v.number() }).index("by_inbox",["inboxId"]),
  didit_shadow_verifications: defineTable({
    bookingId:v.id("bookings"),accountId:v.id("accounts"),sessionId:v.optional(v.string()),snapshot:v.string(),createdAt:v.number(),
    state:v.union(v.literal("reserved"),v.literal("unknown"),v.literal("open"),v.literal("stale"),v.literal("promoted")),
    attemptId:v.optional(v.string()),leaseUntil:v.optional(v.number()),dispatchedAt:v.optional(v.number()),contactEmail:v.optional(v.string()),proposalStart:v.optional(v.number()),
    candidateBinding:v.optional(v.string()),
    providerStatus:v.optional(v.string()),providerEventId:v.optional(v.string()),providerEventAt:v.optional(v.number()),providerEventRevision:v.optional(v.number()),
    needsReconciliation:v.optional(v.boolean()),reconciledAt:v.optional(v.number()),decisionAt:v.optional(v.number()),reviewAlertRevision:v.optional(v.number()),
    mappedStatus:v.optional(v.union(v.literal("processing"),v.literal("manual_review"),v.literal("requires_input"),v.literal("rejected"),v.literal("verified"))),
    checks:v.optional(v.object({identity:v.string(),selfie:v.string(),address:v.string()})),
    promotedAt:v.optional(v.number()),
    projectionGeneration:v.optional(v.number()),projectionRevision:v.optional(v.number()),projectionCursor:v.optional(v.union(v.string(),v.null())),projectionCompletedAt:v.optional(v.number()),projectionDueAt:v.optional(v.number()),projectionAttempts:v.optional(v.number()),
    revocationGeneration:v.optional(v.number()),revocationRevision:v.optional(v.number()),revocationCursor:v.optional(v.union(v.string(),v.null())),revocationDueAt:v.optional(v.number()),revocationAttempts:v.optional(v.number()),
    qualification:v.optional(v.object({archiveId:v.id("verification_archives"),generation:v.number(),proofGeneration:v.number(),readVerifiedAt:v.number(),eventRevision:v.number(),checkedAt:v.number(),decisionAt:v.number(),candidateBinding:v.optional(v.string()),personKey:v.optional(v.string()),documentExpiresAt:v.optional(v.number())})),
  }).index("by_booking",["bookingId"]).index("by_session",["sessionId"]),
  didit_shadow_events: defineTable({
    shadowId:v.id("didit_shadow_verifications"),sessionId:v.string(),eventId:v.string(),eventAt:v.number(),providerStatus:v.string(),receivedAt:v.number(),
  }).index("by_shadow_event",["shadowId","eventId"]).index("by_shadow_time",["shadowId","eventAt"]),
  didit_later_handover_claims: defineTable({
    bookingId:v.id("bookings"),accountId:v.id("accounts"),attemptId:v.string(),snapshot:v.string(),contactEmail:v.string(),
    state:v.union(v.literal("reserved"),v.literal("unknown"),v.literal("open"),v.literal("stale"),v.literal("promoted")),createdAt:v.number(),leaseUntil:v.number(),dispatchedAt:v.optional(v.number()),
    sessionId:v.optional(v.string()),providerEventId:v.optional(v.string()),providerEventAt:v.optional(v.number()),providerEventRevision:v.optional(v.number()),needsReconciliation:v.optional(v.boolean()),
    providerStatus:v.optional(v.string()),mappedStatus:v.optional(v.union(v.literal("processing"),v.literal("manual_review"),v.literal("requires_input"),v.literal("rejected"),v.literal("verified"))),
    decisionAt:v.optional(v.number()),checks:v.optional(v.object({identity:v.string(),selfie:v.string(),address:v.string()})),personKey:v.optional(v.string()),
    archiveId:v.optional(v.id("verification_archives")),archiveEventRevision:v.optional(v.number()),
    qualification:v.optional(v.object({archiveId:v.id("verification_archives"),generation:v.number(),proofGeneration:v.number(),readVerifiedAt:v.number(),eventRevision:v.number(),sessionId:v.string(),attemptId:v.string(),snapshot:v.string(),decisionAt:v.number()})),
    originalSource:v.optional(v.object({bookingId:v.id("bookings"),sessionId:v.string(),verifiedAt:v.number(),archiveId:v.id("verification_archives")})),
    originalRecheckGeneration:v.optional(v.number()),originalRecheckLedgerId:v.optional(v.id("verification_source_sessions")),originalRecheckRevision:v.optional(v.number()),originalRecheckDueAt:v.optional(v.number()),originalRecheckAttempts:v.optional(v.number()),originalRecheckLeaseUntil:v.optional(v.number()),originalRecheckLeaseGeneration:v.optional(v.number()),originalRecheckFailedAt:v.optional(v.number()),
    reconcileGeneration:v.optional(v.number()),reconcileDueAt:v.optional(v.number()),reconcileAttempts:v.optional(v.number()),reconcileLeaseUntil:v.optional(v.number()),reconcileLeaseGeneration:v.optional(v.number()),reconcileFailedAt:v.optional(v.number()),
    revocationRevision:v.optional(v.number()),revocationGeneration:v.optional(v.number()),revocationCursor:v.optional(v.union(v.string(),v.null())),revocationDueAt:v.optional(v.number()),revocationAttempts:v.optional(v.number()),
    projectionRevision:v.optional(v.number()),projectionGeneration:v.optional(v.number()),projectionCursor:v.optional(v.union(v.string(),v.null())),projectionDueAt:v.optional(v.number()),projectionAttempts:v.optional(v.number()),
  }).index("by_account",["accountId"]).index("by_booking",["bookingId"]).index("by_session",["sessionId"]),
  didit_later_handover_events: defineTable({claimId:v.id("didit_later_handover_claims"),sessionId:v.string(),eventId:v.string(),eventAt:v.number(),providerStatus:v.string(),receivedAt:v.number()})
    .index("by_claim_event",["claimId","eventId"]).index("by_session_event",["sessionId","eventId"]),
  verification_source_sessions: defineTable({bookingId:v.id("bookings"),accountId:v.id("accounts"),sessionId:v.string(),archiveId:v.id("verification_archives"),verifiedAt:v.number(),createdAt:v.number(),personKey:v.optional(v.string()),bookingVendorEmail:v.optional(v.string()),providerClaimId:v.optional(v.id("didit_later_handover_claims")),providerObservation:v.optional(v.object({status:v.string(),checkedAt:v.number(),eventRevision:v.number(),decisionAt:v.optional(v.number()),checks:v.optional(v.object({identity:v.string(),selfie:v.string(),address:v.string()}))})),eventRevision:v.optional(v.number()),needsReconciliation:v.optional(v.boolean()),reconcileGeneration:v.optional(v.number()),reconcileDueAt:v.optional(v.number()),reconcileAttempts:v.optional(v.number()),reconcileLeaseUntil:v.optional(v.number()),reconcileLeaseGeneration:v.optional(v.number()),reconcileFailedAt:v.optional(v.number()),revocationRevision:v.optional(v.number()),revocationGeneration:v.optional(v.number()),revocationCursor:v.optional(v.union(v.string(),v.null())),revocationDueAt:v.optional(v.number()),revocationAttempts:v.optional(v.number()),projectionRevision:v.optional(v.number()),projectionGeneration:v.optional(v.number()),projectionPending:v.optional(v.boolean()),projectionCursor:v.optional(v.union(v.string(),v.null())),projectionDueAt:v.optional(v.number()),projectionAttempts:v.optional(v.number())})
    .index("by_session",["sessionId"]).index("by_booking_session",["bookingId","sessionId"]),
  verification_source_events: defineTable({ledgerId:v.id("verification_source_sessions"),sessionId:v.string(),eventId:v.string(),eventAt:v.number(),providerStatus:v.string(),receivedAt:v.number()}).index("by_ledger_event",["ledgerId","eventId"]).index("by_session_event",["sessionId","eventId"]),
  manual_verification_decisions: defineTable({
    bookingId: v.id("bookings"), requestId: v.string(), kind: v.union(v.literal("approve"), v.literal("revoke")),
    principalId: v.string(), reason: v.string(), decidedAt: v.number(), sessionId: v.string(),
    expectedRevision: v.number(), evidenceRevision: v.number(), expectedEventId: v.union(v.string(), v.null()), expectedStatus: v.string(),
  }).index("by_booking_request", ["bookingId", "requestId"]),
  gmail_connections: defineTable({
    email: v.string(), encryptedRefreshToken: v.string(), historyId: v.string(),
    senderAliasEmail: v.optional(v.string()), senderAliasVerifiedAt: v.optional(v.number()),
    connectedAt: v.number(), updatedAt: v.number(), lastSyncAt: v.optional(v.number()),
    lastCompletedInboundSyncAt: v.optional(v.number()),
    lastSyncError: v.optional(v.string()), syncLeaseUntil: v.optional(v.number()),
    syncGeneration: v.optional(v.number()), credentialGeneration: v.optional(v.number()),
    syncStartHistoryId: v.optional(v.string()), syncPageToken: v.optional(v.string()),
    syncPendingMessageIds: v.optional(v.array(v.string())), syncTargetHistoryId: v.optional(v.string()),
    syncFailures: v.optional(v.number()), syncRetryAt: v.optional(v.number()),
    backfillRequired: v.optional(v.boolean()), backfillHistoryId: v.optional(v.string()),
    backfillPageToken: v.optional(v.string()), backfillPendingMessageIds: v.optional(v.array(v.string())),
    sentDeferredStart: v.optional(v.string()), sentReplayActive: v.optional(v.boolean()), sentReplayDirty: v.optional(v.boolean()),
    sentReplayLoaded: v.optional(v.boolean()), sentReplayPageToken: v.optional(v.string()), sentReplayPendingIds: v.optional(v.array(v.string())),
    sentReplayGap: v.optional(v.string()), inboundHistoryGap: v.optional(v.boolean()), disconnectGeneration: v.optional(v.number()), disconnectLeaseUntil: v.optional(v.number()),
  }),
  gmail_send_attempts: defineTable({
    keyDigest: v.string(), payloadDigest: v.string(), messageId: v.string(), privacyClass: v.optional(v.literal("account_security")), signInLinkId: v.optional(v.id("account_access_links")), verificationDeliveryId:v.optional(v.id("rental_email_deliveries")),verificationGeneration:v.optional(v.number()),verificationSecretHash:v.optional(v.string()),
    ownerReplyContentDigest: v.optional(v.string()),
    returnStatement: v.optional(v.object({ bookingId: v.id("bookings"), generation: v.number(), statementSnapshot: v.string(), replyDigest: v.string(), textDigest: v.string(), pdfDigest: v.string(), pdfFilename: v.string(), pdfSize: v.number() })),
    state: v.union(v.literal("claimed"), v.literal("dispatching"), v.literal("failed_before_dispatch"), v.literal("uncertain"), v.literal("accepted")),
    generation: v.number(), owner: v.string(), leaseUntil: v.number(), credentialConnectionId: v.optional(v.id("gmail_connections")), credentialGeneration: v.optional(v.number()),
    createdAt: v.number(), updatedAt: v.number(), providerMessageId: v.optional(v.string()), providerThreadId: v.optional(v.string()),
  }).index("by_key", ["keyDigest"]).index("by_state_lease", ["state", "leaseUntil"]),
  gmail_sent_staging: defineTable({ mailbox: v.string(), messageId: v.string(), stagedAt: v.number(), historical: v.optional(v.boolean()), dueAt: v.optional(v.number()), attempts: v.optional(v.number()), retryStartedAt: v.optional(v.number()), triageReason: v.optional(v.string()) })
    .index("by_mailbox_message", ["mailbox", "messageId"]).index("by_mailbox_due", ["mailbox", "dueAt"]),
  gmail_sent_staging_counts: defineTable({ mailbox: v.string(), count: v.number() })
    .index("by_mailbox", ["mailbox"]),
  gmail_sent_dispositions: defineTable({ mailbox: v.string(), messageId: v.string(), stagedAt: v.number(), reason: v.string(), disposedAt: v.number() })
    .index("by_mailbox_message", ["mailbox", "messageId"]),
  gmail_sent_replay_gaps: defineTable({ mailbox: v.string(), start: v.string(), reason: v.string(), at: v.number() }).index("by_mailbox_at", ["mailbox", "at"]),
  gmail_inbound_quarantine: defineTable({ mailbox: v.string(), messageId: v.string(), threadId: v.optional(v.string()), reason: v.string(), historical: v.boolean(), createdAt: v.number(), reviewedAt: v.optional(v.number()) }).index("by_mailbox_message", ["mailbox", "messageId"]).index("by_mailbox_reviewed", ["mailbox", "reviewedAt"]),
  gmail_sent_replay_debts: defineTable({ mailbox: v.string(), historyId: v.string(), start: v.optional(v.string()), active: v.optional(v.boolean()), dirty: v.optional(v.boolean()), loaded: v.optional(v.boolean()), pageToken: v.optional(v.string()), pendingIds: v.optional(v.array(v.string())), gap: v.optional(v.string()), inboundHistoryGap: v.optional(v.boolean()), syncStartHistoryId: v.optional(v.string()), syncPageToken: v.optional(v.string()), syncPendingMessageIds: v.optional(v.array(v.string())), syncTargetHistoryId: v.optional(v.string()), backfillRequired: v.optional(v.boolean()), backfillHistoryId: v.optional(v.string()), backfillPageToken: v.optional(v.string()), backfillPendingMessageIds: v.optional(v.array(v.string())) }).index("by_mailbox", ["mailbox"]),
  gmail_sync_generations: defineTable({ mailbox: v.string(), generation: v.number() })
    .index("by_mailbox", ["mailbox"]),
  guest_rental_claim_jobs: defineTable({accountId:v.id("accounts"),expectedEmail:v.string(),state:v.union(v.literal("pending"),v.literal("done"),v.literal("review")),cursor:v.union(v.string(),v.null()),attempts:v.number(),generation:v.number(),nextAttemptAt:v.number(),conflicts:v.number(),updatedAt:v.number()}).index("by_account",["accountId"]).index("by_state_due",["state","nextAttemptAt"]),
  normalized_account_email_migrations: defineTable({key:v.string(),cursor:v.union(v.string(),v.null()),complete:v.boolean(),updatedAt:v.number()}).index("by_key",["key"]),
  rental_chat_reminders: defineTable({bookingId:v.id("bookings"),key:v.string(),kind:v.union(v.literal("pickup"),v.literal("halfway"),v.literal("return")),dueAt:v.number(),createdAt:v.number(),pickupAlertScheduledAt:v.optional(v.number()),pickupAlertRecoverAt:v.optional(v.number()),lateReadyAt:v.optional(v.number()),verificationSuppressed:v.optional(v.boolean()),state:v.union(v.literal("scheduled"),v.literal("sent"),v.literal("suppressed"),v.literal("failed")),recoverAt:v.optional(v.number()),attempts:v.optional(v.number()),finishedAt:v.optional(v.number()),messageId:v.optional(v.id("messages"))}).index("by_booking",["bookingId"]).index("by_booking_key",["bookingId","key"]).index("by_booking_kind_state",["bookingId","kind","state"]).index("by_state_due",["state","dueAt"]).index("by_state_recover",["state","recoverAt"]).index("by_pickup_alert_recover",["pickupAlertRecoverAt"]).index("by_state_finished",["state","finishedAt"]),
  rental_handover_receipts: defineTable({bookingId:v.id("bookings"),requestId:v.string(),items:v.array(v.object({lineInstanceId:v.string(),quantity:v.number()})),lineSnapshots:v.optional(v.array(v.object({lineInstanceId:v.string(),listingId:v.id("listings"),title:v.string(),lineQuantity:v.number()}))),actor:v.string(),createdAt:v.number(),correctionReason:v.optional(v.string()),managerExpectedRevision:v.optional(v.number())}).index("by_booking",["bookingId"]).index("by_booking_request",["bookingId","requestId"]).index("by_request",["requestId"]),
  rental_line_return_observations: defineTable({ bookingId:v.id("bookings"), bookingRevision:v.number(), requestId:v.string(), actorHash:v.string(), observedAt:v.number(), recordedAt:v.number(), sequence:v.number(), lines:v.array(v.object({lineInstanceId:v.string(), handedOver:v.number(), physicallyReturned:v.number(), missing:v.number()})) }).index("by_booking",["bookingId"]).index("by_request",["requestId"]),
  manager_handover_commands: defineTable({requestId:v.string(),bookingId:v.id("bookings"),expectedRevision:v.number(),items:v.array(v.object({lineInstanceId:v.string(),quantity:v.number()})),status:v.union(v.literal("recorded"),v.literal("cancelled")),recordedAt:v.optional(v.number()),createdAt:v.number()}).index("by_request",["requestId"]),
  rental_chat_reminder_migrations: defineTable({key:v.string(),status:v.union(v.literal("confirmed"),v.literal("active"),v.literal("complete")),cursor:v.union(v.string(),v.null())}).index("by_key",["key"]),
  rental_chat_reminder_plans: defineTable({bookingId:v.id("bookings"),state:v.union(v.literal("pending"),v.literal("done"),v.literal("failed")),recoverAt:v.number(),attempts:v.number(),finishedAt:v.optional(v.number())}).index("by_booking",["bookingId"]).index("by_state_recover",["state","recoverAt"]).index("by_state_finished",["state","finishedAt"]),
  component_replacement_quotes: defineTable({ ownerKey: v.string(), requestId: v.string(), pricingDigest: v.string(), offer: v.optional(replacementCustomerOffer), acceptedAt: v.optional(v.number()), acceptedOfferFingerprint: v.optional(v.string()), bookingAgreementRequestId: v.optional(v.string()), guestBoundAccountId: v.optional(v.id("accounts")), guestBoundMembershipCheckoutId: v.optional(v.id("membership_checkouts")), guestBoundAgreementRequestId: v.optional(v.string()), acceptedAllocation: v.optional(componentAllocation), stockInput: replacementStockSelection, stockFingerprint: v.string(), catalogItems: replacementCatalogItems, catalogFingerprint: v.string(), replacementIndex: v.number(), securityPolicyVersion: v.string(), replacementValuePence: v.number(), savedCardLimitPence: v.number(), creditAccountId: v.optional(v.id("accounts")), creditRefundPence: v.number(), creditEarnedPence: v.number(), membershipFingerprint: v.string(), studioMonth: v.optional(v.string()), studioAvailable: v.optional(v.boolean()), deliverySettings: v.optional(v.object({ marginPct: v.number(), maxKm: v.number() })), createdAt: v.number(), expiresAt: v.number() })
    .index("by_owner_request", ["ownerKey", "requestId"]).index("by_expiry", ["expiresAt"]),
  marketing_saved_drafts: defineTable({
    changes: v.array(v.object({ listingId: v.id("listings"), marketingOnly: v.union(v.boolean(), v.null()), expectedUpdatedAt: v.optional(v.number()) })),
    createdAt: v.number(),
  }).index("by_created", ["createdAt"]),
  marketing_save_operations: defineTable({
    requestId: v.string(), requestBody: v.string(), createdAt: v.number(),
    state: v.union(v.literal("pending"), v.literal("complete"), v.literal("rejected")),
    changes: v.array(v.object({ listingId: v.id("listings"), marketingOnly: v.union(v.boolean(), v.null()), expectedUpdatedAt: v.optional(v.number()), productId: v.optional(v.number()) })),
    conflicts: v.optional(v.array(v.object({ listingId: v.id("listings"), reason: v.union(v.literal("changed"), v.literal("removed")), latestUpdatedAt: v.union(v.number(), v.null()), marketingOnly: v.union(v.boolean(), v.null()) }))),
    rejection: v.optional(v.union(v.literal("conflict"), v.literal("source_identity"), v.literal("duplicate_product"))),
    saved: v.optional(v.number()),
    managerReceipt: v.optional(v.array(v.object({ productId: v.number(), marketingOnly: v.boolean(), mode: v.union(v.literal("automatic"), v.literal("manual")), updatedAt: v.number() }))),
    recoveryDueAt: v.optional(v.number()), recoveryLeaseUntil: v.optional(v.number()), recoveryGeneration: v.optional(v.number()), recoveryAttempts: v.optional(v.number()), recoveryError: v.optional(v.string()),
  }).index("by_request", ["requestId"]).index("by_recovery_due", ["recoveryDueAt"]),
  catalog_copy_batches:defineTable({requestId:v.string(),inputFingerprint:v.string(),updated:v.number(),appliedAt:v.number()}).index("by_request",["requestId"]),
  operator_cancellation_offers:defineTable({
    bookingId:v.id("bookings"),accountId:v.id("accounts"),recipientEmail:v.string(),reason:v.string(),
    state:v.union(v.literal("waiting"),v.literal("email_pending"),v.literal("offered"),v.literal("chosen"),v.literal("settled"),v.literal("review")),
    cancelledAt:v.number(),decisionAfter:v.number(),pickupAt:v.number(),choiceDeadline:v.optional(v.number()),choiceLinkVersion:v.optional(v.number()),
    dueAt:v.optional(v.number()),generation:v.number(),attempts:v.number(),leaseUntil:v.number(),updatedAt:v.number(),
    restrictionRevisionAtStart:v.optional(v.number()),
    choice:v.optional(v.union(v.literal("refund"),v.literal("credit"))),choiceAt:v.optional(v.number()),
    cashRemainingPence:v.optional(v.number()),securityRemainingPence:v.optional(v.number()),spentCreditPence:v.optional(v.number()),
    emailDeliveryId:v.optional(v.id("rental_email_deliveries")),lastError:v.optional(v.string()),
  }).index("by_booking",["bookingId"]).index("by_due",["dueAt"]),
  rental_email_deliveries: defineTable({
    bookingId: v.id("bookings"), kind: v.union(v.literal("payment"),v.literal("paid_verification"),v.literal("verification_reminder"),v.literal("receipt"),v.literal("verification"),v.literal("cancellation"),v.literal("review"),v.literal("cancellation_choice"),v.literal("time_change"),v.literal("refund_invoice"),v.literal("price_adjustment_invoice"),v.literal("pickup_reminder"),v.literal("return_reminder")),
    key: v.string(), sequence: v.number(), verificationStatus: v.optional(v.string()), verificationRevision:v.optional(v.number()), verificationSchedule:v.optional(v.string()), confirmationSendStartedGeneration:v.optional(v.number()), reminderDay:v.optional(v.string()), reminderSchedule:v.optional(v.string()),
    refundId:v.optional(v.id("rental_refunds")),
    priceAdjustmentId:v.optional(v.id("rental_price_adjustments")),
    mode: v.optional(v.string()), refundAmount: v.optional(v.number()), creditAmount: v.optional(v.number()),
    changeDetail:v.optional(v.string()), changeSchedule:v.optional(v.string()), changeKind:v.optional(v.union(v.literal("pickup"),v.literal("return"))),
    state: v.union(v.literal("pending"),v.literal("sending"),v.literal("sent"),v.literal("skipped"),v.literal("failed"),v.literal("uncertain")),
    attempts: v.number(), generation: v.number(), dueAt: v.number(), createdAt: v.number(), updatedAt: v.number(), sentAt: v.optional(v.number()), dispatchFailures:v.optional(v.number()),
    lastError: v.optional(v.string()), payloadStorageId:v.optional(v.id("_storage")), recipientEmail:v.optional(v.string()), confirmationRecipient:v.optional(v.object({accountId:v.union(v.id("accounts"),v.null()),email:v.string()})), preparedPromotional:v.optional(v.boolean()),preparedCleanReturnRequired:v.optional(v.boolean()), reviewChatCompanion: v.optional(v.boolean()), privateVerificationPayloadVersion:v.optional(v.literal(1)),privateVerificationGmailKey:v.optional(v.string()),plainTextVersion:v.optional(v.literal(1)),
    transport:v.optional(v.union(v.literal("resend"),v.literal("gmail"))),gmailMessageId:v.optional(v.string()),gmailThreadId:v.optional(v.string()),gmailRfcMessageId:v.optional(v.string()),
    providerMessageId:v.optional(v.string()),providerRfcMessageId:v.optional(v.string()),providerDeliveryStatus:v.optional(v.string()),providerCheckDueAt:v.optional(v.number()),providerCheckGeneration:v.optional(v.number()),
  }).index("by_key",["key"]).index("by_booking_kind",["bookingId","kind"]).index("by_booking_kind_day",["bookingId","kind","reminderDay"]).index("by_refund",["refundId"]).index("by_state_due",["state","dueAt"]).index("by_provider_check",["state","providerCheckDueAt"]),
  rental_time_changes:defineTable({bookingId:v.id("bookings"),requestId:v.string(),fingerprint:v.string(),detail:v.string(),createdAt:v.number()}).index("by_request",["bookingId","requestId"]),
  rental_cancellations: defineTable({ bookingId: v.id("bookings"), accountId: v.optional(v.id("accounts")),
    adminReason: v.optional(v.string()), legacy: v.boolean(), status: v.union(v.literal("processing"), v.literal("attention"), v.literal("succeeded")),
    receipts: v.array(cancellationReceipt), generation: v.number(), leaseUntil: v.number(), retryAt: v.optional(v.number()), updatedAt: v.number(),
  }).index("by_booking", ["bookingId"]).index("by_retry", ["retryAt"]),
  admin_cancellation_settlements: defineTable({
    bookingId:v.id("bookings"), accountId:v.optional(v.id("accounts")), requestId:v.string(), reason:v.string(),
    choice:v.union(v.literal("refund"),v.literal("credit"),v.literal("split"),v.literal("no_refund")),
    requestedRefundPence:v.optional(v.number()), requestedCreditPence:v.optional(v.number()),
    rentalRefundPence:v.optional(v.number()), securityRefundPence:v.optional(v.number()), creditPence:v.optional(v.number()),
    currency:v.optional(v.string()), state:v.union(v.literal("quoting"),v.literal("accepted"),v.literal("refund_pending"),v.literal("attention"),v.literal("settled")),
    creditStatus:v.union(v.literal("pending"),v.literal("issued"),v.literal("not_required")),
    providerStatus:v.union(v.literal("not_started"),v.literal("pending"),v.literal("awaiting_approval"),v.literal("attention"),v.literal("succeeded")),
    holdStatus:v.union(v.literal("not_started"),v.literal("released"),v.literal("pending"),v.literal("attention")),
    creditIssueRequestId:v.optional(v.string()), createdAt:v.number(), updatedAt:v.number(),
  }).index("by_booking",["bookingId"]).index("by_request",["requestId"]).index("by_state_updated",["state","updatedAt"]),
  payer_links: defineTable({
    bookingId: v.id("bookings"), accountId: v.optional(v.id("accounts")), createdByAdmin: v.optional(v.boolean()), tokenHash: v.string(),
    createdAt: v.number(), expiresAt: v.number(), revokedAt: v.optional(v.number()), paidAt: v.optional(v.number()),
    acceptedAt: v.optional(v.number()), payerName: v.optional(v.string()), payerEmail: v.optional(v.string()),
  }).index("by_token", ["tokenHash"]).index("by_booking", ["bookingId"]),
  case_evidence_packs: defineTable({
    bookingId: v.id("bookings"), caseId: v.optional(v.id("rental_damage_cases")), accountId: v.optional(v.id("accounts")),
    markdown: v.string(), json: v.string(), generatedAt: v.number(), revision: v.number(),
  }).index("by_case", ["caseId"]).index("by_booking", ["bookingId"]).index("by_account", ["accountId"]),
  rental_damage_cases: defineTable({
    bookingId: v.id("bookings"), accountId: v.optional(v.id("accounts")),
    itemKey: v.string(), title: v.string(), inventoryUnitId: v.optional(v.id("inventory_units")),
    caseType: v.optional(v.union(v.literal("damage"), v.literal("loss"), v.literal("theft"), v.literal("insurance_follow_up"), v.literal("other"))),
    details: v.string(), status: v.union(v.literal("open"), v.literal("closed")),
    openedAt: v.number(), closedAt: v.optional(v.number()), resolution: v.optional(v.string()), requestId: v.optional(v.string()), lifecycleVersion:v.optional(v.number()),
    claimAmountPence:v.optional(v.number()), claimReason:v.optional(v.string()), claimBasis:v.optional(v.union(v.literal("loss"),v.literal("severe_cosmetic_damage"))), claimEvidenceIds:v.optional(v.array(v.id("chat_attachment_attempts"))),
    mediationEmail:v.optional(v.object({ to:v.string(), subject:v.string(), text:v.string(), html:v.string(), queuedAt:v.number(), state:v.union(v.literal("queued"),v.literal("sent"),v.literal("failed"),v.literal("skipped")), sentAt:v.optional(v.number()), error:v.optional(v.string()) })),
    mediationDowntimeDays:v.optional(v.number()), mediationEvidencedExtraCostsPence:v.optional(v.number()), mediationDailyRatePence:v.optional(v.number()),
    mediationOutcome:v.optional(v.union(v.literal("resolved"),v.literal("unresolved"))), mediationClosedAt:v.optional(v.number()), mediationCloseReason:v.optional(v.string()), mediationClosedEarly:v.optional(v.boolean()),
    mediationFeePence:v.optional(v.number()), mediationDowntimePence:v.optional(v.number()), mediationTotalPence:v.optional(v.number()),
    mediationPayToken:v.optional(v.string()), mediationPaidAt:v.optional(v.number()), mediationPaySessionId:v.optional(v.string()),
  }).index("by_booking", ["bookingId"]).index("by_account", ["accountId"]).index("by_booking_account", ["bookingId", "accountId"]).index("by_booking_request", ["bookingId", "requestId"]).index("by_booking_item", ["bookingId", "itemKey"]).index("by_opened", ["openedAt"]).index("by_mediation_pay_token", ["mediationPayToken"]),
  rental_case_identity_links: defineTable({ caseId:v.id("rental_damage_cases"), bookingId:v.id("bookings"), personKey:v.string(), verifiedAt:v.number(), source:v.union(v.literal("didit"),v.literal("reused_didit")), revokedAt:v.optional(v.number()), createdAt:v.number() }).index("by_case", ["caseId"]).index("by_person", ["personKey"]),
  rental_case_identity_jobs: defineTable({ bookingId:v.id("bookings"), state:v.union(v.literal("pending"),v.literal("complete"),v.literal("attention")), generation:v.number(), attempts:v.number(), dueAt:v.number(), cursor:v.optional(v.string()), createdAt:v.number(), updatedAt:v.number() }).index("by_booking", ["bookingId"]).index("by_state_due", ["state", "dueAt"]),
  rental_case_identity_rechecks: defineTable({ linkId:v.id("rental_case_identity_links"), personKey:v.string(), state:v.union(v.literal("pending"),v.literal("complete"),v.literal("attention")), generation:v.number(), attempts:v.number(), dueAt:v.number(), stage:v.number(), cursor:v.optional(v.string()), createdAt:v.number(), updatedAt:v.number() }).index("by_link", ["linkId"]).index("by_state_due", ["state", "dueAt"]),
  rental_case_identity_scans: defineTable({ bookingId:v.id("bookings"), personKey:v.string(), state:v.union(v.literal("pending"),v.literal("complete"),v.literal("attention")), generation:v.number(), attempts:v.number(), dueAt:v.number(), cursor:v.optional(v.string()), found:v.boolean(), hadMatch:v.optional(v.boolean()), alertEventKey:v.optional(v.string()), round:v.optional(v.number()), createdAt:v.number(), updatedAt:v.number() }).index("by_booking", ["bookingId"]).index("by_state_due", ["state", "dueAt"]),
  rental_case_identity_cleanups: defineTable({ bookingId:v.id("bookings"), personKey:v.string(), state:v.union(v.literal("pending"),v.literal("attention")), generation:v.number(), attempts:v.number(), dueAt:v.number(), cursor:v.optional(v.string()), createdAt:v.number(), updatedAt:v.number() }).index("by_booking_person", ["bookingId", "personKey"]).index("by_state_due", ["state", "dueAt"]),
  rental_case_identity_match_states: defineTable({ bookingId:v.id("bookings"), linkId:v.id("rental_case_identity_links"), active:v.boolean(), generation:v.number(), eventKey:v.optional(v.string()), updatedAt:v.number() }).index("by_booking_link", ["bookingId", "linkId"]),
  rental_case_identity_backfill: defineTable({ key:v.string(), cursor:v.optional(v.string()), completedAt:v.optional(v.number()), generation:v.optional(v.number()), attempts:v.optional(v.number()), attentionAt:v.optional(v.number()), updatedAt:v.number() }).index("by_key", ["key"]),
  chat_case_archives: defineTable({caseId:v.id("rental_damage_cases"),bookingId:v.id("bookings"),accountId:v.optional(v.id("accounts")),threadId:v.optional(v.id("chat_threads")),archivedAt:v.number()}).index("by_case",["caseId"]).index("by_booking",["bookingId"]).index("by_booking_account",["bookingId","accountId"]).index("by_account",["accountId"]).index("by_booking_thread_account",["bookingId","threadId","accountId"]),
  chat_case_archive_backfill: defineTable({key:v.string(),cursor:v.optional(v.string()),completedAt:v.optional(v.number()),updatedAt:v.number()}).index("by_key",["key"]),
  rental_case_updates: defineTable({caseId:v.id("rental_damage_cases"),bookingId:v.id("bookings"),details:v.string(),fingerprint:v.string(),requestId:v.optional(v.string()),addedAt:v.number()}).index("by_case",["caseId"]).index("by_case_fingerprint",["caseId","fingerprint"]).index("by_case_request",["caseId","requestId"]),
  rental_case_reopens: defineTable({caseId:v.id("rental_damage_cases"),bookingId:v.id("bookings"),requestId:v.string(),reason:v.string(),previousClosedAt:v.number(),previousResolution:v.string(),previousVersion:v.number(),reopenedAt:v.number()}).index("by_case",["caseId"]).index("by_case_request",["caseId","requestId"]),
  verification_archives: defineTable({ bookingId: v.id("bookings"), accountId: v.optional(v.id("accounts")), sessionId: v.string(), email: v.string(), shadowId:v.optional(v.id("didit_shadow_verifications")),shadowAttemptId:v.optional(v.string()),laterHandoverClaimId:v.optional(v.id("didit_later_handover_claims")),laterHandoverAttemptId:v.optional(v.string()),laterHandoverApprovedAt:v.optional(v.number()),retentionApprovedAt:v.optional(v.number()), source: v.optional(v.union(v.literal("didit"),v.literal("drone"))), status: v.string(), attempts: v.number(), dueAt: v.number(), createdAt: v.number(), completedAt: v.optional(v.number()), error: v.optional(v.string()), retentionHoldReason: v.optional(v.string()), retentionHoldRevision: v.optional(v.number()), retentionReviewStartedAt: v.optional(v.number()), deletedAt: v.optional(v.number()),latePayloadReviewAfter:v.optional(v.number()),generation:v.optional(v.number()),leaseUntil:v.optional(v.number()),readVerifiedAt:v.optional(v.number()),readProofVersion:v.optional(v.number()),readProofDueAt:v.optional(v.number()),readProofGeneration:v.optional(v.number()),readProofActiveGeneration:v.optional(v.number()),readProofFailures:v.optional(v.number()),rmv2ReadinessRevision:v.optional(v.number()),rmv2ProofExpiryScheduledAt:v.optional(v.number()),rmv2ProofExpiryHandledAt:v.optional(v.number()), supplementalAssetsPending:v.optional(v.boolean()),supplementalCheckVersion:v.optional(v.number()),supplementalStatus:v.optional(v.string()),supplementalAttempts:v.optional(v.number()),supplementalDueAt:v.optional(v.number()),supplementalGeneration:v.optional(v.number()),supplementalLeaseUntil:v.optional(v.number()),supplementalError:v.optional(v.string()) }).index("by_booking", ["bookingId"]).index("by_shadow", ["shadowId"]).index("by_session", ["sessionId"]).index("by_account", ["accountId"]).index("by_status_due", ["status", "dueAt"]).index("by_status_error_due", ["status", "error", "dueAt"]).index("by_status_read_proof",["status","readProofDueAt"]).index("by_status_read_version",["status","readProofVersion"]).index("by_status_read_version_due",["status","readProofVersion","readProofDueAt"]).index("by_supplemental_due",["supplementalStatus","supplementalDueAt"]),
  verification_documents: defineTable({ archiveId: v.id("verification_archives"), bookingId: v.id("bookings"), accountId: v.optional(v.id("accounts")), sessionId: v.string(), kind: v.string(), storageId: v.id("_storage"), sha256: v.string(), size: v.number(), contentType: v.string(), savedAt: v.number() }).index("by_archive", ["archiveId"]).index("by_account", ["accountId"]),
  verification_archive_links: defineTable({ sourceBookingId:v.id("bookings"), bookingId:v.id("bookings"), sourceSessionId:v.optional(v.string()), createdAt:v.number() }).index("by_source_booking",["sourceBookingId","bookingId"]).index("by_source_session_booking",["sourceBookingId","sourceSessionId","bookingId"]).index("by_booking",["bookingId"]),
  verification_retention_revisions: defineTable({ scopeKey:v.string(), revision:v.number(), updatedAt:v.number() }).index("by_scope",["scopeKey"]),
  verification_archive_retention_reviews: defineTable({ archiveId:v.id("verification_archives"), accountId:v.optional(v.id("accounts")), scopeKey:v.string(), generation:v.number(), revision:v.number(), algorithmVersion:v.optional(v.number()), state:v.union(v.literal("running"),v.literal("needs_link"),v.literal("attention"),v.literal("complete"),v.literal("stale")), stage:v.union(v.literal("source"),v.literal("reused"),v.literal("links"),v.literal("cases"),v.literal("done")), sourceCursor:v.optional(v.string()), linkCursor:v.optional(v.string()), rentalCursor:v.optional(v.string()), caseCursor:v.optional(v.string()), caseBookingId:v.optional(v.id("bookings")), sourceBookingId:v.optional(v.id("bookings")), missingBookingId:v.optional(v.id("bookings")), orphanLinkId:v.optional(v.id("verification_archive_links")), linkedRentals:v.number(), casesScanned:v.number(), activeRentals:v.number(), openCases:v.number(), unknownRentalStatuses:v.number(), unknownCaseStatuses:v.number(), missingRentalClosure:v.optional(v.boolean()), closureNeedsReview:v.boolean(), latestRentalClosureAt:v.optional(v.number()), latestCaseClosureAt:v.optional(v.number()), reviewDetails:v.optional(v.object({bookingId:v.id("bookings"),caseId:v.id("rental_damage_cases"),openedAt:v.union(v.number(),v.null()),closedAt:v.union(v.number(),v.null())})), error:v.optional(v.string()), reason:v.string(), actorHash:v.string(), createdAt:v.number(), updatedAt:v.number() }).index("by_archive",["archiveId"]).index("by_scope_state",["scopeKey","state"]),
  verification_archive_retention_review_rentals: defineTable({ archiveId:v.id("verification_archives"), generation:v.number(), bookingId:v.id("bookings"), addedAt:v.number() }).index("by_archive_generation_booking",["archiveId","generation","bookingId"]).index("by_archive_generation",["archiveId","generation"]),
  verification_archive_retention_links: defineTable({ archiveId:v.id("verification_archives"), accountId:v.id("accounts"), missingBookingId:v.id("bookings"), orphanLinkId:v.optional(v.id("verification_archive_links")), replacementBookingId:v.id("bookings"), caseId:v.optional(v.id("rental_damage_cases")), reason:v.string(), revision:v.number(), actorHash:v.string(), createdAt:v.number() }).index("by_archive",["archiveId"]).index("by_orphan_link",["orphanLinkId"]).index("by_archive_missing",["archiveId","missingBookingId"]),
  verification_retention_audits: defineTable({ archiveId:v.id("verification_archives"), accountId:v.optional(v.id("accounts")), generation:v.number(), event:v.union(v.literal("scan_started"),v.literal("scan_completed"),v.literal("scan_restarted"),v.literal("history_linked"),v.literal("scan_needs_link"),v.literal("scan_attention"),v.literal("closure_recorded")), reason:v.string(), actorHash:v.string(), missingBookingId:v.optional(v.id("bookings")), orphanLinkId:v.optional(v.id("verification_archive_links")), replacementBookingId:v.optional(v.id("bookings")), caseId:v.optional(v.id("rental_damage_cases")), bookingId:v.optional(v.id("bookings")), closedAt:v.optional(v.number()), createdAt:v.number() }).index("by_archive",["archiveId","createdAt"]).index("by_account",["accountId","createdAt"]),
  verification_retention_closure_evidence: defineTable({ bookingId:v.id("bookings"), accountId:v.id("accounts"), status:v.union(v.literal("returned"),v.literal("cancelled")), closedAt:v.number(), reason:v.string(), actorHash:v.string(), createdAt:v.number() }).index("by_booking",["bookingId"]),
  verification_retention_case_closure_evidence: defineTable({ caseId:v.id("rental_damage_cases"), bookingId:v.id("bookings"), accountId:v.id("accounts"), openedAt:v.number(), lifecycleVersion:v.optional(v.number()), closedAt:v.number(), reason:v.string(), actorHash:v.string(), createdAt:v.number() }).index("by_case",["caseId"]),
  verification_archive_sweeps: defineTable({ key:v.string(), active:v.boolean(), generation:v.number(), cursor:v.optional(v.string()), updatedAt:v.number() }).index("by_key",["key"]),
  restricted_identity_alert_jobs: defineTable({ bookingId: v.id("bookings"), sessionId: v.string(), eventId: v.string(), state: v.union(v.literal("pending"), v.literal("complete"), v.literal("attention")), generation: v.number(), attempts: v.number(), dueAt: v.number(), createdAt: v.number(), updatedAt: v.number(), expiresAt: v.number() }).index("by_booking", ["bookingId"]).index("by_state_due", ["state", "dueAt"]).index("by_expiry", ["expiresAt"]).index("by_state_expiry", ["state", "expiresAt"]),
  restricted_identity_recheck_jobs: defineTable({accountId:v.id("accounts"),blockedAt:v.number(),state:v.union(v.literal("pending"),v.literal("complete"),v.literal("attention")),generation:v.number(),attempts:v.number(),stage:v.number(),cursor:v.optional(v.string()),dueAt:v.number(),createdAt:v.number(),updatedAt:v.number(),expiresAt:v.number()}).index("by_account_block",["accountId","blockedAt"]).index("by_state_due",["state","dueAt"]).index("by_expiry",["expiresAt"]).index("by_state_expiry",["state","expiresAt"]),
  // ── Layer 1: physical stock (quantity truth) ──────────────────
  inventory_units: defineTable({
    sku: v.string(),
    name: v.string(),
    quantityOwned: v.number(),
    replacementCost: v.number(), // for deposit / value-cap math
    condition: v.optional(v.string()),
    category: v.optional(v.string()),
    rmv2ItemId: v.optional(v.string()), // link back to RMv2 items table
    // An explicit staff review of this exact physical unit, not a listing title.
    checkoutAccessoryReview: v.optional(v.object({
      kind: v.union(v.literal("accessory"), v.literal("not_accessory")),
      sku: v.string(), name: v.string(), rmv2ItemId: v.optional(v.string()),
      reviewedAt: v.number(), reviewedBy: v.string(), reason: v.string(),
    })),
    hyggloProductId: v.optional(v.number()),
    reviewedSubstituteOnly: v.optional(v.literal(true)),
    notes: v.optional(v.string()),
    // Staff edits from /admin Catalog. Re-applied after every catalog/stock sync.
    adminOverride: v.optional(v.object({
      name: v.optional(v.string()), category: v.optional(v.string()), quantityOwned: v.optional(v.number()),
      replacementCost: v.optional(v.number()), active: v.optional(v.boolean()), updatedAt: v.number(),
    })),
    active: v.boolean(),
  })
    .index("by_sku", ["sku"])
    .index("by_rmv2ItemId", ["rmv2ItemId"])
    .index("by_hyggloProductId", ["hyggloProductId"]),

  checkout_accessory_unit_reviews: defineTable({
    unitId: v.id("inventory_units"), kind: v.union(v.literal("accessory"), v.literal("not_accessory")),
    sku: v.string(), name: v.string(), rmv2ItemId: v.optional(v.string()),
    reviewedAt: v.number(), reviewedBy: v.string(), reason: v.string(),
  }).index("by_unit", ["unitId", "reviewedAt"]),

  // ── Layer 2: buyable bundles (the product) ────────────────────
  listings: defineTable({
    slug: v.string(),
    title: v.string(),
    description: v.optional(v.string()),
    copySourceFingerprint:v.optional(v.string()),
    reviewedImageUrls:v.optional(v.array(v.string())),
    copyReview:v.optional(v.object({
      reviewedAt:v.number(),sourceTitle:v.optional(v.string()),sourceFingerprint:v.optional(v.string()),sourceAccount:v.string(),sourceProductId:v.number(),identityReview:v.string(),firstFactReview:v.string(),secondFactReview:v.string(),ownerCorrections:v.optional(v.string()),
      titleOnly:v.optional(v.literal(true)),
      titleEvidence:v.optional(v.object({sourceUrl:v.string(),checkedAt:v.number(),identityReview:v.string(),firstFactReview:v.string(),secondFactReview:v.string()})),
    })),
    category: v.string(),
    itemType: v.optional(v.string()),
    isPackage: v.optional(v.boolean()),
    knowledge: v.optional(v.any()),
    inventoryFacts: v.optional(v.object({version:v.literal(1),contents:v.array(v.string()),optionalContents:v.array(v.string()),reviewRequired:v.boolean(),owned:v.union(v.boolean(),v.null())})),
    rentalContents: v.optional(v.object({
      included:v.array(v.string()), optional:v.array(v.string()), excluded:v.array(v.string()), notes:v.array(v.string()),
      status:v.union(v.literal("documented"),v.literal("unknown")),
      sources:v.array(v.object({account:v.string(),productId:v.number(),url:v.string(),checkedAt:v.number(),excerpt:v.string()})),
    })),
    specs: v.optional(v.object({ mount: v.optional(v.string()), filterThreadMm: v.optional(v.number()), batteryType: v.optional(v.string()), includesLens: v.optional(v.boolean()), lensFocal: v.optional(v.string()), tier: v.optional(v.string()), lensClass: v.optional(v.string()), hasAutofocus: v.optional(v.boolean()), coverage: v.optional(v.string()) })),
    sizeScore: v.optional(v.number()),
    weightKg: v.optional(v.number()),
    heroImageR2Key: v.optional(v.string()),
    gallery: v.optional(v.array(v.string())),
    sourceImages: v.optional(v.array(v.string())),
    r2Images: v.optional(v.array(v.string())),
    pricing: v.object({
      daily: v.number(),
      day3: v.optional(v.number()),
      day3Total: v.optional(v.number()),
      day7: v.optional(v.number()),
      day7Total: v.optional(v.number()),
      day14: v.optional(v.number()),
      day30: v.optional(v.number()),
    }),
    websitePriceFactors: v.optional(v.object({
      daily: v.optional(v.number()),
      day3: v.optional(v.number()),
      day3Total: v.optional(v.number()),
      day7: v.optional(v.number()),
      day7Total: v.optional(v.number()),
      day14: v.optional(v.number()),
      day30: v.optional(v.number()),
    })),
    websitePricePolicyVersion: v.optional(v.number()),
    depositAmount: v.number(),
    stockMappingStatus: v.optional(v.union(v.literal("complete"), v.literal("incomplete"), v.literal("not_owned"))),
    componentReplacementEvidence: v.optional(componentReplacementEvidenceValidator),
    // bill-of-materials: which physical units this bundle consumes
    components: v.array(
      v.object({
        inventoryUnitId: v.id("inventory_units"),
        qty: v.number(),
      }),
    ),
    hyggloListingSlug: v.optional(v.string()),
    hyggloProductId: v.optional(v.number()),
    demandScore: v.optional(v.number()), // rental-history demand (set by sync.applyDemand)
    quietDeal: v.optional(v.number()), // Legacy field retained for existing documents; storefront pricing ignores it.
    suppressed: v.optional(v.boolean()), // local marketing-only override — kept inactive every sync
    marketingOnly: v.optional(v.boolean()),
    marketingOnlySource: v.optional(v.union(v.literal("auto"), v.literal("admin"), v.literal("rental_manager"))),
    marketingOnlyMode: v.optional(v.union(v.literal("automatic"), v.literal("manual"))),
    marketingOnlyUpdatedAt: v.optional(v.number()),
    unavailableDates: v.optional(v.array(v.string())),
    publicUrl: v.optional(v.string()),
    minimumRentalDays: v.optional(v.number()),
    featured: v.optional(v.boolean()),
    // Staff edits from /admin Catalog. Re-applied after every catalog sync.
    adminOverride: v.optional(v.object({
      title: v.optional(v.string()), category: v.optional(v.string()), description: v.optional(v.string()),
      included: v.optional(v.array(v.string())), mount: v.optional(v.string()),
      pricing: v.optional(v.object({
        daily: v.number(), day3: v.optional(v.number()), day3Total: v.optional(v.number()), day7: v.optional(v.number()),
        day7Total: v.optional(v.number()), day14: v.optional(v.number()), day30: v.optional(v.number()),
      })),
      depositAmount: v.optional(v.number()), active: v.optional(v.boolean()), updatedAt: v.number(),
    })),
    active: v.boolean(),
  })
    .index("by_slug", ["slug"])
    .index("by_category", ["category"])
    .index("by_category_slug", ["category", "slug"])
    .index("by_category_active_demand", ["category", "active", "demandScore"])
    .index("by_active", ["active"])
    .index("by_active_itemType", ["active", "itemType"])
    .index("by_hyggloProductId", ["hyggloProductId"])
    .searchIndex("search_title", { searchField: "title", filterFields: ["active", "category"] })
    .searchIndex("search_source_title", { searchField: "copyReview.sourceTitle", filterFields: ["active", "category"] }),

  // ── Layer 3: the availability ledger (double-booking guard) ───
  rental_change_requests: defineTable({
    requestId: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings"),
    kind: v.union(v.literal("dates"), v.literal("items"), v.literal("extension"), v.literal("cancel"), v.literal("handover"), v.literal("refund"), v.literal("delivery")),
    detail: v.string(), messageId: v.id("messages"), createdAt: v.number(),
    cancellationKindAtRequest: v.optional(v.union(v.literal("full_refund"), v.literal("store_credit"), v.literal("no_refund"))),
    cancellationTermsVersion: v.optional(v.string()),
    cancellationChoice: v.optional(v.union(v.literal("refund"), v.literal("credit"))),
    creditOfferId: v.optional(v.id("rental_credit_offers")),
    requestedStart: v.optional(v.number()),
    requestedEnd: v.optional(v.number()),
    requestedSnapshot: v.optional(v.string()),
    requestedItems: v.optional(v.object({
      lineIndexes: v.array(v.number()),
      selections: v.optional(v.array(v.object({
        originalIndex: v.number(), listingId: v.id("listings"), title: v.string(), qty: v.number(), snapshotKey: v.optional(v.string()),
        start: v.number(), end: v.number(), lineTotal: v.number(), dailyRate: v.optional(v.number()),
        pickupTime: v.optional(v.union(v.string(), v.null())), returnTime: v.optional(v.union(v.string(), v.null())),
      }))),
    })),
    requestedHandover: v.optional(v.object({ lineIndexes: v.array(v.number()), kind: v.union(v.literal("pickup"), v.literal("return")), time: v.string() })),
    requestedHandoverItems: v.optional(v.array(v.object({ title: v.string(), qty: v.number() }))),
    expectedItemKeys: v.optional(v.array(v.string())),
    requestedAlternativeListingId: v.optional(v.id("listings")),
    requestedAlternativeMessageId: v.optional(v.id("messages")),
    requestedDeliveryLegs: v.optional(v.union(v.literal("one_way"), v.literal("round_trip"), v.literal("collection_only"))),
    status: v.optional(v.union(v.literal("pending"), v.literal("approved"), v.literal("declined"))),
    decisionNote: v.optional(v.string()), decidedAt: v.optional(v.number()), decisionMessageId: v.optional(v.id("messages")),
    execution: v.optional(v.object({ operation: v.union(v.literal("reschedule"), v.literal("cancellation"), v.literal("handover")), operationKey: v.string(), status: v.union(v.literal("processing"), v.literal("applied")), startedAt: v.number(), appliedAt: v.optional(v.number()), detail: v.optional(v.string()) })),
  }).index("by_request", ["requestId"]).index("by_account", ["accountId"]).index("by_booking", ["bookingId"])
    .index("by_message", ["messageId"]),
  manager_checkout_stock: defineTable({key:v.string(),revision:v.number(),payload:v.string(),generatedAt:v.optional(v.number()),deliveredRevision:v.optional(v.number()),attempts:v.number(),dueAt:v.number(),error:v.optional(v.string()),leaseToken:v.optional(v.string()),leaseUntil:v.optional(v.number())}).index("by_key",["key"]),
  reservations: defineTable({
    inventoryUnitId: v.id("inventory_units"),
    listingId: v.optional(v.id("listings")),
    lineInstanceId: v.optional(v.string()),
    bookingId: v.optional(v.id("bookings")),
    subscriptionId: v.optional(v.id("subscriptions")),
    start: v.number(), // epoch ms (UTC)
    end: v.number(),
    endExclusive: v.optional(v.boolean()), // exact half-open reservation windows
    stockWindowVersion: v.optional(v.number()),
    turnaroundBufferMinutes:v.optional(v.number()), // v2 upstream uses confirmed London instants
    qty: v.number(),
    source: v.union(
      v.literal("site"),
      v.literal("subscription"),
      v.literal("hygglo"),
    ),
    status: v.union(
      v.literal("hold"), // soft cart TTL hold
      v.literal("confirmed"),
      v.literal("active"),
      v.literal("returned"),
      v.literal("cancelled"),
    ),
    holdExpiresAt: v.optional(v.number()),
    orphanAlertActive: v.optional(v.boolean()),
    orphanAlertGeneration: v.optional(v.number()),
    extensionRequestId: v.optional(v.id("booking_change_requests")),
    externalRef: v.optional(v.string()), // Hygglo order id when source=hygglo
  })
    .index("by_unit", ["inventoryUnitId"])
    .index("by_unit_status", ["inventoryUnitId", "status"])
    .index("by_unit_and_start", ["inventoryUnitId", "start"])
    .index("by_unit_and_end", ["inventoryUnitId", "end"])
    .index("by_booking", ["bookingId"])
    .index("by_source", ["source"])
    .index("by_source_status", ["source", "status"])
    .index("by_status", ["status"]).index("by_status_expiry",["status","holdExpiresAt"]),

  // ── Commerce ──────────────────────────────────────────────────
  carts: defineTable({
    customerId: v.optional(v.id("customers")),
    guestToken: v.optional(v.string()), // anonymous cart key (cookie)
    lineItems: v.array(
      v.object({
        listingId: v.id("listings"),
        start: v.number(),
        end: v.number(),
        qty: v.number(),
      }),
    ),
    expiresAt: v.number(),
  })
    .index("by_customer", ["customerId"])
    .index("by_guestToken", ["guestToken"]),

  bookings: defineTable({
    accountId: v.optional(v.id("accounts")),
    guestName: v.optional(v.string()),
    guestPhone: v.optional(v.string()),
    pricingVersion: v.optional(v.string()),discountAllocationVersion:v.optional(v.string()),benefitKind:v.optional(v.string()),weekendSaving:v.optional(v.number()),weekendCapUsedPence:v.optional(v.number()),
    swapBenefitRule:v.optional(v.object({version:v.literal("encore-percent-v1"),percent:v.number()})),
    refundCreditApplied:v.optional(v.number()),earnedCreditApplied:v.optional(v.number()),
    useAccountCredit:v.optional(v.boolean()),
    creditAllocations:v.optional(v.array(v.object({creditId:v.id("credits"),amount:v.number(),kind:v.union(v.literal("refund"),v.literal("earned"))}))),
    referralCode:v.optional(v.string()),referralRedemptionId:v.optional(v.id("referral_redemptions")),referralRewardId:v.optional(v.id("referral_rewards")),referralPaymentHash:v.optional(v.string()),
    membershipCheckoutId: v.optional(v.id("membership_checkouts")),
    rentalPaidPence: v.optional(v.number()),
    accountCreatedAtCheckout: v.optional(v.boolean()),
    checkoutPhotoAutoAdopt: v.optional(v.boolean()),
    checkoutPhotoProfileConsent: v.optional(v.boolean()),
    checkoutPhotoExpectedAvatarRevision: v.optional(v.number()),
    accountBootstrapDueAt: v.optional(v.number()),
    accountBootstrapAttempts: v.optional(v.number()),
    accountAccessEmailSentAt: v.optional(v.number()),
    accountAccessEmailAttempts: v.optional(v.number()),
    accountAccessEmailRetryAt: v.optional(v.number()),
    accountAccessEmailLeaseUntil: v.optional(v.number()),
    accountAccessEmailClaimId: v.optional(v.id("account_access_links")),
    accountAccessRequired: v.optional(v.boolean()),
    accountAccessEmailVerifiedAt: v.optional(v.number()),
    deliveryBenefitAccountId: v.optional(v.id("accounts")),
    deliveryBenefitMonth: v.optional(v.string()),
    deliveryBenefitConsumed: v.optional(v.boolean()),
    securityWaiverReason: v.optional(v.string()),
    repeatSourceBookingId: v.optional(v.id("bookings")),
    repeatSourceFingerprint: v.optional(v.string()),
    pickedUpAt: v.optional(v.number()),
    checkoutExpiredAt: v.optional(v.number()),
    checkoutCreationRejectedAt: v.optional(v.number()),
    checkoutLocalStockStatus: v.optional(v.union(v.literal("allocated_local"),v.literal("capacity_conflict"),v.literal("unknown"))),
    checkoutReplacementTimingRetrySince: v.optional(v.number()),
    activeAdditionId:v.optional(v.id("rental_additions")),
    activeDeliveryQuoteId:v.optional(v.id("rental_delivery_quotes")),
    activeExtensionId:v.optional(v.id("booking_change_requests")),
    activePriceAdjustmentId:v.optional(v.id("rental_price_adjustments")),
    activeItemSwapId:v.optional(v.id("rental_item_swaps")),
    activeDateStockTransferId:v.optional(v.string()),
    activeExchangeProposalId:v.optional(v.id("active_exchange_proposals")),
    fundingIdentityVersion:v.optional(v.literal("line-id-v1")),
    draftCreditSettlement:v.optional(v.object({version:v.literal(1),additionId:v.id("rental_additions"),reservationId:v.id("rental_credit_reservations"),sessionId:v.string(),paymentIntentId:v.optional(v.string()),amountTotalPence:v.number(),creditAppliedPence:v.number(),state:v.union(v.literal("reserved"),v.literal("spent")),createdAt:v.number(),settledAt:v.optional(v.number())})),
    checkoutLineFunding:v.optional(v.array(v.object({lineInstanceId:v.optional(v.string()),listingId:v.id("listings"),start:v.number(),end:v.number(),qty:v.number(),gross:v.number(),discount:v.number(),membershipCredit:v.number(),accountCredit:v.number(),card:v.number()}))),
    itemPaymentLedgerVersion:v.optional(v.literal(1)),
    itemPaymentLedger:v.optional(v.array(v.object({listingId:v.id("listings"),qty:v.number(),sources:v.array(v.object({paymentIntentId:v.string(),amountPence:v.number()}))}))),
    itemPaymentLedgerRefundIds:v.optional(v.array(v.id("rental_refunds"))),
    checkoutLineCreditSources:v.optional(v.array(v.object({lineIndex:v.number(),creditId:v.id("credits"),amount:v.number(),kind:v.union(v.literal("refund"),v.literal("earned"))}))),
    priceAdjustmentCharges:v.optional(v.array(v.object({id:v.id("rental_price_adjustments"),title:v.string(),start:v.number(),end:v.number(),qty:v.number(),lineTotal:v.number(),invoice:v.optional(v.object({
      number:v.string(),originalInvoiceNumber:v.string(),currency:v.literal("GBP"),issuedAt:v.number(),amountPence:v.number(),customerName:v.optional(v.string()),description:v.optional(v.string()),
    }))}))),
    extensionCharges:v.optional(v.array(v.object({requestId:v.id("booking_change_requests"),title:v.string(),start:v.number(),end:v.number(),qty:v.number(),lineTotal:v.number(),returnTime:v.optional(v.string())}))),
    chatConfirmationMessageId: v.optional(v.id("messages")),
    chatUpdatedAt:v.optional(v.number()),chatUnreadOwner:v.optional(v.number()),chatUnreadRenter:v.optional(v.number()),
    cancellationDecision:v.optional(v.object({
      kind:v.union(v.literal("full_refund"),v.literal("store_credit"),v.literal("no_refund")),createdAt:v.number(),
      unpaidCustomerCheckout:v.optional(v.literal(true)),
      unpaidCheckoutRecoveryNeedsReview:v.optional(v.literal(true)),
      customerChoice:v.optional(v.union(v.literal("refund"),v.literal("credit"))),
      inventoryConflictRefund:v.optional(v.boolean()),
      inventoryConflictReason:v.optional(v.string()),
      fullCreditOfferId: v.optional(v.id("rental_credit_offers")),
      operatorOfferId:v.optional(v.id("operator_cancellation_offers")),
      adminSettlementId:v.optional(v.id("admin_cancellation_settlements")),
      changeRequestId: v.optional(v.id("rental_change_requests")),
      quote:v.optional(v.object({mode:v.union(v.literal("none"),v.literal("refund"),v.literal("credit"),v.literal("no_refund")),refundAmount:v.number(),creditAmount:v.number(),bonusCreditAmount:v.optional(v.number()),paymentIntentId:v.optional(v.string()),sourceVersion:v.optional(v.union(v.literal(1),v.literal(2))),allocations:v.optional(v.array(v.object({paymentIntentId:v.string(),amountPence:v.number()})))})),
    })),
    customerId: v.optional(v.id("customers")),
    guestEmail: v.optional(v.string()),
    checkoutRecipientEmail: v.optional(v.string()), paidCheckoutRecipientEmail: v.optional(v.string()),
    status: v.union(
      v.literal("pending_payment"),
      v.literal("pending_verification"),
      v.literal("confirmed"),
      v.literal("active"),
      v.literal("returned"),
      v.literal("cancelled"),
      v.literal("no_handover_closed"),
    ),
    noHandoverClosureFence: v.optional(v.object({
      decisionId: v.string(), decidedAt: v.number(),
      evidence: v.optional(v.object({
        candidateDigest: v.string(), bookingRevision: v.number(), managerMirrorId: v.string(), allocationFingerprint: v.string(),
        providerSessionId: v.string(), providerStatus: v.union(v.literal("Declined"), v.literal("Expired"), v.literal("Abandoned")),
        providerReadStartedAt: v.number(), observationRequestId: v.string(), reason: v.string(),
        items: v.array(v.object({ itemId: v.string(), start: v.number(), returnAt: v.number(), quantity: v.number() })),
      })),
      releasedAt: v.optional(v.number()),
    })),
    lineItems: v.array(
      v.object({
        listingId: v.id("listings"),
        title: v.string(),
        start: v.number(),
        end: v.number(),
        qty: v.number(),
        lineTotal: v.number(),
        lineInstanceId: v.optional(v.string()),
        dailyRate: v.optional(v.number()),
        lateRateBasis: v.optional(v.union(v.literal("unit-v1"), v.literal("line-v1"))),
        pickupTime: v.optional(v.union(v.string(), v.null())),
        returnTime: v.optional(v.union(v.string(), v.null())),
        checkoutAccessoryOffer: v.optional(v.boolean()),
        checkoutAccessoryOfferPercent: v.optional(v.number()),
        checkoutAccessoryOfferOriginalTotal: v.optional(v.number()),
        checkoutAccessoryOfferSaving: v.optional(v.number()),
        physicalAllocation: v.optional(componentAllocation),
      }),
    ),
    retiredLineInstanceIds: v.optional(v.array(v.string())),
    exchangeRetiredLineSnapshots: v.optional(v.array(v.object({lineInstanceId:v.string(),qty:v.number()}))),
    kitReplacements: v.optional(v.array(v.object({ requestId:v.string(), lineIndex:v.number(), oldListingId:v.id("listings"), newListingId:v.id("listings"), qty:v.number(), start:v.number(), end:v.number(), appliedAt:v.number() }))),
    removedItems: v.optional(v.array(v.object({ listingId: v.id("listings"), title: v.string(), start: v.number(), end: v.number(), qty: v.number(), lineTotal: v.number(),pickupTime:v.optional(v.union(v.string(),v.null())),returnTime:v.optional(v.union(v.string(),v.null())), removedAt: v.number(), reason: v.string(), requestId: v.string() }))),
    stockHoldFingerprint:v.optional(v.string()),
    initialHandoverAllocationManifest:v.optional(v.object({version:v.literal(1),capturedAt:v.number(),stockHoldFingerprint:v.string(),lines:v.array(v.object({lineInstanceId:v.string(),listingId:v.id("listings"),quantity:v.number(),start:v.number(),end:v.number(),pickupTime:v.string(),returnTime:v.string(),allocationSnapshot:v.string()})),rows:v.array(v.object({lineInstanceId:v.string(),listingId:v.id("listings"),inventoryUnitId:v.id("inventory_units"),managerItemId:v.string(),quantity:v.number(),start:v.number(),end:v.number()}))})),
    replacementManagerStockFingerprint:v.optional(v.string()),
    checkoutSubstitutionStockPending:v.optional(v.boolean()),
    replacementManagerStockUnits:v.optional(v.array(v.object({inventoryUnitId:v.id("inventory_units"),rmv2ItemId:v.string()}))),
    cancellationPolicyStart: v.optional(v.number()),
    fulfilment: v.union(v.literal("pickup"), v.literal("delivery")),
    deliveryLegs: v.optional(v.union(v.literal("one_way"), v.literal("round_trip"))),
    deliveryQuoteId: v.optional(v.id("rental_delivery_quotes")),
    address: v.optional(v.string()),
    billingAddress: v.optional(v.string()),
    billingPostcode: v.optional(v.string()),
    deliveryFee: v.number(),
    sameDayFee: v.optional(v.number()),
    subtotal: v.number(),
    promoCode: v.optional(v.string()),
    discount: v.number(),
    depositAmount: v.number(),
    depositHoldAmount: v.optional(v.number()),
    savedCardLimit: v.optional(v.number()),
    securityAmendments:v.optional(v.array(v.object({additionId:v.id("rental_additions"),accountId:v.id("accounts"),acceptedAt:v.number(),priorDeposit:v.number(),depositAmount:v.number(),priorLimit:v.number(),savedCardLimit:v.number(),consentText:v.string(),replacementValuePence:v.number(),sessionId:v.optional(v.string()),paymentIntentId:v.optional(v.string()),draftReplacement:v.boolean()}))),
    savedCardStatus: v.optional(v.string()),
    savedCardCustomerId: v.optional(v.string()),
    savedCardPaymentMethodId: v.optional(v.string()),
    savedCardSessionId: v.optional(v.string()),
    savedCardConsentText: v.optional(v.string()),
    savedCardChargeReservedPence: v.optional(v.number()),
    savedCardChargePaidPence: v.optional(v.number()),
    savedCardDamageAssessed: v.optional(v.number()),
    depositHoldStatus: v.optional(v.string()),
    depositHoldRefundAmount: v.optional(v.number()),
    depositHoldRefundState: v.optional(v.string()),
    depositHoldReturnReceipts: v.optional(v.array(depositReturnReceipt)),
    depositHoldReturnReceiptHistory: v.optional(v.array(depositReturnReceipt)),
    securityHoldPolicyVersion: v.optional(v.string()),
    securityHoldDueAt: v.optional(v.number()),
    securityHoldPickupAt: v.optional(v.number()),
    securityHoldPickupRenewedForAt: v.optional(v.number()),
    securityHoldPickupRenewalJobId: v.optional(v.id("_scheduled_functions")),
    securityHoldGeneration: v.optional(v.number()),
    securityHoldJobId: v.optional(v.id("_scheduled_functions")),
    securityHoldLeaseUntil: v.optional(v.number()),
    securityHoldAttempts: v.optional(v.number()),
    securityHoldPrepareAttempts: v.optional(v.number()),
    securityHoldRetryAt: v.optional(v.number()),
    securityHoldCustomerId: v.optional(v.string()),
    securityHoldPaymentMethodId: v.optional(v.string()),
    securityHoldRecoverySessionId: v.optional(v.string()),
    securityHoldRecoveredSessionId: v.optional(v.string()),
    securityHoldRecoveryGeneration: v.optional(v.number()),
    securityHoldRecoveryReleasedIntentId: v.optional(v.string()),
    securityHoldRecoveryRenewalIntentId: v.optional(v.string()),
    securityHoldFailureCode: v.optional(v.string()),
    depositHoldExpiresAt: v.optional(v.number()),
    depositHoldRenewalIntentId: v.optional(v.string()),
    depositHoldRenewalStatus: v.optional(v.string()),
    depositHoldRenewalAt: v.optional(v.number()),
    depositHoldPreviousIntentIds: v.optional(v.array(v.string())),
    total: v.number(),
    currency: v.string(), // "GBP"
    stripePaymentIntentId: v.optional(v.string()),
    stripeDisputedAt: v.optional(v.number()),
    stripeDisputeId: v.optional(v.string()), stripeDisputeStatus: v.optional(v.string()), stripeDisputeReason: v.optional(v.string()),
    stripeDisputeEventId: v.optional(v.string()), stripeDisputeUpdatedAt: v.optional(v.number()),
    rentalPaymentDisputeProjection: v.optional(v.object({ version: v.literal(1), paymentIntentId: v.optional(v.string()), observedState: v.union(v.literal("clear"), v.literal("review"), v.literal("unknown")), observedCases: v.number(), complete: v.literal(false), updatedAt: v.number() })),
    paidConfirmedAt:v.optional(v.number()),
    invoiceSnapshot:v.optional(v.any()),
    checkoutPaidAt:v.optional(v.number()), // Verified Checkout receipt; distinct from booking confirmation/handover eligibility.
    checkoutPaymentAmountPence:v.optional(v.number()),
    checkoutPaymentCurrency:v.optional(v.string()),
    checkoutPaymentStatus:v.optional(v.union(v.literal("paid"),v.literal("no_payment_required"))),
    checkoutExpectedAmountPence:v.optional(v.number()),
    stripeCheckoutSessionId: v.optional(v.string()),
    stripeDepositIntentId: v.optional(v.string()),
    renterPersonKey: v.optional(v.string()),
    identityMatchSameAccountSourceBookingId: v.optional(v.id("bookings")),
    replacementValues: v.optional(v.array(v.object({ listingId: v.id("listings"), unitPence: v.number(), version: v.optional(v.literal("line-v1")), lineInstanceId: v.optional(v.string()) }))),
    verificationChecks: v.optional(v.object({ identity: v.string(), selfie: v.string(), address: v.string() })),
    diditProviderCheckDiscrepancies: v.optional(v.array(v.object({ feature: v.union(v.literal("identity"), v.literal("selfie"), v.literal("address")), state: v.string() }))),
    diditSessionId: v.optional(v.string()),
    diditShadowSourceId: v.optional(v.id("didit_shadow_verifications")),
    diditLaterHandoverSourceId: v.optional(v.id("didit_later_handover_claims")),
    diditProviderPendingRevision: v.optional(v.number()),
    diditProviderStatus: v.optional(v.string()),
    diditPersonKeySessionId: v.optional(v.string()),
    diditSessionClaim: v.optional(v.object({ claimId: v.string(), leaseUntil: v.number(), protocolVersion: v.optional(v.literal(1)) })),
    diditRestartIntent: v.optional(v.object({ sessionId:v.string(), eventId:v.union(v.string(),v.null()), eventAt:v.union(v.number(),v.null()), reason:v.string(), requestedAt:v.number() })),
    diditCreationAttemptId: v.optional(v.string()),
    diditCreationUnknown: v.optional(v.boolean()),
    diditCreationRecoveryRequestedAt: v.optional(v.number()),
    diditRecoveredUnusedSessionId: v.optional(v.string()),
    verificationReuseBlockReason: v.optional(v.string()),
    verificationReuseBlockedSessionId: v.optional(v.string()),
    verificationReuseRevocationGeneration: v.optional(v.number()),
    verificationReuseRevocation: v.optional(v.object({ generation:v.number(), cursor:v.union(v.string(),v.null()), dueAt:v.optional(v.number()), attempts:v.number() })),
    verificationFreshRequired: v.optional(v.boolean()),
    verificationRenewalProposal: v.optional(v.object({start:v.number(),snapshot:v.string(),createdAt:v.number()})),
    verificationReuseOwnershipAccountId: v.optional(v.id("accounts")),
    verificationReuseOwnershipSessionId: v.optional(v.string()),
    verificationReuseOwnershipDigest: v.optional(v.string()),
    diditEventId: v.optional(v.string()),
    diditEventAt: v.optional(v.number()),
    diditArchiveEventSessionId: v.optional(v.string()),
    diditArchiveRecentEventIds: v.optional(v.array(v.string())),
    diditSessionApprovalSeen: v.optional(v.boolean()),
    diditSessionApprovedAtTrusted: v.optional(v.boolean()),
    diditConfirmedUndatedApproval: v.optional(v.boolean()),
    diditSessionApprovedAt: v.optional(v.number()),
    diditDecisionAt: v.optional(v.number()),
    verificationEvidenceRevision: v.optional(v.number()),
    manualVerificationDecision: v.optional(v.object({ kind: v.literal("approve"), principalId: v.string(), reason: v.string(), decidedAt: v.number(), sessionId: v.string(), evidenceRevision: v.number() })),
    diditManualDecisionAt: v.optional(v.number()),
    diditManualApprovalAt: v.optional(v.number()),
    diditManualApprovalEventId: v.optional(v.string()),
    diditManualApprovalSessionId: v.optional(v.string()),
    diditReviewClaim: v.optional(v.object({ requestId: v.string(), sessionId: v.string(), decision: v.string(), startedAt: v.number(), outcomeUnknown: v.optional(v.boolean()), auditMarker: v.optional(v.string()) })),
    diditRetryWindowAt: v.optional(v.number()),
    diditRetryAttempts: v.optional(v.number()),
    diditAutoAudit: v.optional(v.object({ sessionId: v.string(), eventId: v.string(), outcome: v.string(), issues: v.array(v.string()), riskCodes: v.array(v.string()), at: v.number() })),
    diditReconciledAt: v.optional(v.number()),
    diditProgressReadAt: v.optional(v.number()),
    diditReadGeneration: v.optional(v.number()),
    diditSuccessfulReadGeneration: v.optional(v.number()),
    diditSuccessfulReadSessionId: v.optional(v.string()),
    diditMissingEmailSessionId: v.optional(v.string()),
    diditMissingEmailGeneration: v.optional(v.number()),
    verificationProvider: v.optional(v.string()),
    verificationNote: v.optional(v.string()),
    identityRiskNotice: v.optional(v.string()),
    verificationUpdatedAt: v.optional(v.number()),
    verificationLateOverrideAt: v.optional(v.number()),
    verificationLateOverrideReason: v.optional(v.string()),
    verificationLateBlockedAt: v.optional(v.number()),
    verificationLateBlockedEventAt: v.optional(v.number()),
    verificationLateBlockedDecisionAt: v.optional(v.number()),
    verificationLateBlockedEventId: v.optional(v.string()),
    verificationLateBlockedProviderStatus: v.optional(v.string()),
    idVerifyStatus: v.optional(v.string()),
    verificationConfirmationIssue: v.optional(v.union(v.literal("inventory_unavailable"),v.literal("manager_capacity_conflict"),v.literal("provider_confirmation_failed"),v.literal("credit_reconciliation"),v.literal("rental_window_expired"),v.literal("renter_exposure_review"))),
    verificationExposureReviewScope: v.optional(v.union(v.literal("account"), v.literal("account_person"), v.literal("person"))),
    verificationConfirmationRetryAvailableAt: v.optional(v.number()),
    verificationConfirmationRetryRequestedAt: v.optional(v.number()),
    droneLicenceStorageId: v.optional(v.id("_storage")),
    droneLicenceDocumentId: v.optional(v.id("verification_documents")),
    droneLicenceStatus: v.optional(v.union(v.literal("review"), v.literal("approved"), v.literal("requires_input"))),
    droneLicenceNote: v.optional(v.string()),
    droneLicenceReviewedAt: v.optional(v.number()),
    droneLicenceUploadedAt: v.optional(v.number()),
    idVerificationSource: v.optional(v.string()),
    idVerifiedAt: v.optional(v.number()),
    verificationExpiresAt: v.optional(v.number()),
    documentExpiresAt: v.optional(v.number()),
    verificationReusedFrom: v.optional(v.id("bookings")),
    verificationReusedSourceSessionId: v.optional(v.string()),
    verificationInProgressFrom: v.optional(v.id("bookings")),
    depositRefunded: v.optional(v.boolean()),
    agreementSignedAt: v.optional(v.number()),
    agreementSnapshot: v.optional(v.string()),
    cancellationProtectionEnabled:v.optional(v.boolean()),
    agreementRequestId: v.optional(v.string()),
    agreementRequestFingerprint: v.optional(v.string()),
    checkoutInputFingerprint: v.optional(v.string()),
    basketLeaseFingerprint: v.optional(v.string()),
    basketLeaseId: v.optional(v.string()),
    basketLeaseGeneration: v.optional(v.number()),
    basketReconciliation: v.optional(v.object({leaseId:v.string(),sessionId:v.string(),outcome:v.union(v.literal("paid"),v.literal("expired"))})),
    securityHoldConsentAt: v.optional(v.number()),
    securityPolicyVersion: v.optional(v.string()),
    laterChargeConsentAt: v.optional(v.number()),
    lossTheftSavedCardConsent: v.optional(v.boolean()),
    lossTheftSavedCardConsentAt: v.optional(v.number()),
    lossTheftSavedCardConsentText: v.optional(v.string()),
    acceptanceAudit: v.optional(v.object({ ip: v.optional(v.string()), userAgent: v.optional(v.string()), deviceFingerprint: v.optional(v.string()), accountId: v.optional(v.string()), acceptedAt: v.number(), agreementVersion: v.string(), signerName: v.string() })),
    payerAcceptances: v.optional(v.array(v.object({ payerName: v.string(), payerEmail: v.string(), acceptedAt: v.number(), agreementVersion: v.string(), lossTheftSavedCardConsent: v.boolean(), ip: v.optional(v.string()), userAgent: v.optional(v.string()), stripeSessionId: v.optional(v.string()), threeDSecureResult: v.optional(v.string()) }))),
    agreementName: v.optional(v.string()),
    agreementDocs: v.optional(
      v.array(v.object({ kind: v.string(), version: v.string() })),
    ),
    stripeIdentitySessionId: v.optional(v.string()),
    remindedPickup: v.optional(v.boolean()),
    remindedReturn: v.optional(v.boolean()),
    remindedReview: v.optional(v.boolean()),
    reviewFollowUpStatus: v.optional(v.string()),
    reviewFollowUpReason: v.optional(v.string()),
    reviewFollowUpCheckedAt: v.optional(v.number()),
    reviewRefundConfirmedAt: v.optional(v.number()),
    reviewEligibilityFingerprint: v.optional(v.string()),
    reviewEligibilityCheckedAt: v.optional(v.number()),
    reviewInvitationMessageId: v.optional(v.id("messages")),
    reviewFollowUpDueAt: v.optional(v.number()),
    reviewFollowUpSentAt: v.optional(v.number()),
    protection: v.optional(v.string()),
    pickupTime: v.optional(v.string()),
    returnTime: v.optional(v.string()),
    // customer self-service cancellation bookkeeping (Phase 3)
    cancelledAt: v.optional(v.number()),
    adminCancellationReason: v.optional(v.string()),
    refundAmount: v.optional(v.number()),
    creditIssuedId: v.optional(v.id("credits")),
    cancellationCreditSettlement: v.optional(v.object({ issuedPence: v.number(), offsetPence: v.number() })),
    creditApplied: v.optional(v.number()), // store credit redeemed at checkout (decremented on confirm)
    checkoutCreditState: v.optional(v.union(v.literal("unspent"), v.literal("spent"))),
    membershipCreditApplied: v.optional(v.number()), // first paid invoice credit spent in this checkout
    membershipCreditGrantId: v.optional(v.id("membership_credit_grants")),
    membershipSignupOfferSaving: v.optional(v.number()),
    starterOfferSaving: v.optional(v.number()), // accepted legacy receipts
    depositKept: v.optional(v.number()), // portion of the deposit retained for damage on return
    depositRefundAmount: v.optional(v.number()),
    depositHoldCapturedForDamage: v.optional(v.number()),
    depositDeductionNote: v.optional(v.string()),
    damageNoticeSentAt: v.optional(v.number()),
    returnedAt: v.optional(v.number()), // when the rental was closed
    actualReturnedAt: v.optional(v.number()),
    depositReturnReceipts: v.optional(v.array(depositReturnReceipt)),
    depositReturnReceiptHistory:v.optional(v.array(depositReturnReceipt)),
    returnDecision: v.optional(v.object({
      actualReturnedAt: v.number(), damageKept: v.number(), depositKept: v.optional(v.number()), claimBasis: v.optional(v.union(v.literal("loss"), v.literal("severe_cosmetic_damage"))), expectedSnapshot: v.optional(v.string()),
      damageNote: v.optional(v.string()), claimItemKey:v.optional(v.string()), claimEvidenceIds:v.optional(v.array(v.id("chat_attachment_attempts"))), claimCaseId:v.optional(v.id("rental_damage_cases")), chargeLate: v.boolean(),
      lateWaiverReason: v.optional(v.string()), lateClaimReason: v.optional(v.string()), lateClaimPolicyVersion: v.optional(v.string()),
      lateClaimCustody: v.optional(v.array(v.object({ lineInstanceId: v.string(), handedOver: v.number() }))),
      capturedHoldDamagePence: v.optional(v.number()),
      capturedHoldRefunds: v.optional(v.array(v.object({ paymentIntentId: v.string(), amountPence: v.number() }))),
      /** Explicit provenance when the admin records the accepted London return slot as an estimate. */
      returnTimeEstimate: v.optional(v.object({ source: v.literal("scheduled_return"), scheduledAt: v.number() })),
      /** Timestamp receipt that the owner-only claim token was checked before freezing a money claim. Never stores the token. */
      ownerClaimAuthorizedAt: v.optional(v.number()), startedAt: v.number(),
      legacyRefundTracked: v.optional(v.boolean()), legacyRefundPence: v.optional(v.number()), sendReviewRequest: v.optional(v.boolean()),
      inspection: v.optional(v.array(inspectionRecord)),
    })),
    rmv2Revision: v.optional(v.number()),
    rmv2ArchiveSyncMarker: v.optional(v.string()),
    rmv2DeliveredRevision: v.optional(v.number()),
    rmv2SyncStatus: v.optional(v.union(v.literal("pending"), v.literal("delivered"), v.literal("attention"))),
    rmv2SyncAttempts: v.optional(v.number()), rmv2SyncDueAt: v.optional(v.number()),
    rmv2SyncIncidentGeneration: v.optional(v.number()),
    rmv2SyncError: v.optional(v.string()), rmv2SyncDeliveredAt: v.optional(v.number()),
    rmv2SyncLeaseUntil: v.optional(v.number()),
    rmv2SyncLeaseGeneration: v.optional(v.number()),
    // SHA-256 of the Manager projection at the last queued revision (unchanged rentals keep their revision).
    rmv2ProjectionFingerprint: v.optional(v.string()),
    rmv2RevenueEvidencePending: v.optional(v.boolean()),
    lateFeeAmount: v.optional(v.number()),
    lateFeeWaivedAmount: v.optional(v.number()),
    lateFeeWaiverReason: v.optional(v.string()),
    lateFeeStatus: v.optional(v.string()),
    lateFeeNoticeAt: v.optional(v.number()),
    lateFeeNoticeAttemptAt: v.optional(v.number()),
    lateFeeChargingAt: v.optional(v.number()),
    lateFeeIntentId: v.optional(v.string()),
    lateFeePaidFromHold: v.optional(v.number()),
    lateFeePaidFromCard: v.optional(v.number()),
    lateFeeReceiptEmailStatus: v.optional(v.string()),
    lateFeeReceiptEmailAttemptAt: v.optional(v.number()),
    lateFeeReceiptEmailedAt: v.optional(v.number()),
    lateFeeNote: v.optional(v.string()),
    lateFeeClaimReason: v.optional(v.string()),
    lateFeeBreakdown: v.optional(v.array(v.object({ title: v.string(), days: v.number(), dailyRate: v.number(), amount: v.number() }))),
    returnStatement: v.optional(v.object({
      number: v.string(), issuedAt: v.number(), actualReturnedAt: v.number(),
      returnTimeEstimate: v.optional(v.object({ source: v.literal("scheduled_return"), scheduledAt: v.number() })),
      agreedReturnTime: v.optional(v.string()),
      supplierName: v.string(), supplierAddress: v.optional(v.string()),
      customerName: v.optional(v.string()), customerEmail: v.string(), billingAddress: v.optional(v.string()),
      lineItems: v.array(v.object({ title: v.string(), start: v.number(), end: v.number(), qty: v.number(), lineTotal: v.number(), returnTime: v.optional(v.string()) })),
      subtotal: v.number(), discount: v.number(), deliveryFee: v.number(), sameDayFee:v.optional(v.number()), creditApplied: v.number(),
      checkoutPaid: v.number(), rentalRefunded:v.optional(v.number()), securityPaid: v.number(), securityRefunded: v.number(),
      holdStatus: v.optional(v.string()), holdAmount: v.optional(v.number()), holdRefundAmount:v.optional(v.number()), holdRefundState:v.optional(v.string()),
      damageTotal: v.number(), damageFromHold: v.number(), damageNote: v.optional(v.string()),
      securityPolicyVersion:v.optional(v.string()),savedCardLimit:v.optional(v.number()),damageAssessed:v.optional(v.number()),depositRefundState:v.optional(v.string()),securityRefundedConfirmed:v.optional(v.number()),
      inspection: v.optional(v.array(inspectionRecord)),
      lateAssessed: v.number(), lateWaived: v.number(), lateClaimReason: v.optional(v.string()),
      lateBreakdown: v.array(v.object({ title: v.string(), days: v.number(), dailyRate: v.number(), amount: v.number() })),
    })),
    returnStatementEmailStatus: v.optional(v.string()),
    returnStatementEmailAttemptAt: v.optional(v.number()),
    returnStatementEmailGeneration: v.optional(v.number()),
    returnStatementEmailIdempotencyStartedAt: v.optional(v.number()),
    returnStatementEmailAmbiguous: v.optional(v.boolean()),
    returnStatementEmailUnknownAt: v.optional(v.number()),
    returnStatementEmailedAt: v.optional(v.number()),
    productionBilling: v.optional(v.object({
      companyName: v.string(),
      billingAddress: v.string(),
      poNumber: v.string(),
      vatNumber: v.optional(v.string()),
      accountsEmail: v.optional(v.string()),
    })),
    pickupReminder24hSentAt: v.optional(v.number()),
  })
    .index("by_customer", ["customerId"])
    .index("by_chat_updated",["chatUpdatedAt"])
    .index("by_rmv2_sync_due", ["rmv2SyncStatus", "rmv2SyncDueAt"])
    .index("by_status_chat_updated",["status","chatUpdatedAt"])
    .index("by_guest_chat_updated",["guestEmail","chatUpdatedAt"])
    .index("by_account_chat_updated",["accountId","chatUpdatedAt"])
    .index("by_account_guest_chat_updated",["accountId","guestEmail","chatUpdatedAt"])
    .index("by_owner_unread_updated",["chatUnreadOwner","chatUpdatedAt"])
    .index("by_status", ["status"])
    .index("by_checkout_paid_at", ["checkoutPaidAt"])
    .index("by_status_checkout_paid_at", ["status", "checkoutPaidAt"])
    .index("by_status_stock_review_paid_at", ["status", "checkoutLocalStockStatus", "checkoutPaidAt"])
    .index("by_security_hold_due", ["securityHoldPolicyVersion", "securityHoldRetryAt"])
    .index("by_verificationProvider_status", ["verificationProvider", "status"])
    .index("by_verificationProvider_status_returnedAt", ["verificationProvider", "status", "returnedAt"])
    .index("by_verification_reused", ["verificationReusedFrom"])
    .index("by_didit_session", ["diditSessionId"])
    .index("by_verification_in_progress_from", ["verificationInProgressFrom"])
    .index("by_agreement_request", ["agreementRequestId"])
    .index("by_stripePaymentIntentId", ["stripePaymentIntentId"])
    .index("by_guestEmail", ["guestEmail"])
    .index("by_guestEmail_status", ["guestEmail", "status"])
    .index("by_guestEmail_account_status", ["guestEmail", "accountId", "status"])
    .index("by_account_status",["accountId","status"])
    .index("by_account_guest_didit_status",["accountId","accountAccessRequired","verificationProvider","status"])
    .index("by_account_guest_proof", ["accountId", "accountAccessRequired", "accountAccessEmailVerifiedAt"])
    .index("by_account_verification_review",["accountId","idVerifyStatus","verificationProvider","status"])
    .index("by_account_person_approval_source",["accountId","renterPersonKey","idVerificationSource","idVerifyStatus"])
    .index("by_guest_verification_review",["guestEmail","accountId","idVerifyStatus","verificationProvider","status"])
    .index("by_person_status", ["renterPersonKey", "status"])
    .index("by_account", ["accountId"])
    .index("by_account_guestEmail", ["accountId", "guestEmail"])
    .index("by_account_access_retry", ["accountAccessEmailRetryAt"])
    .index("by_account_bootstrap_due", ["accountBootstrapDueAt"])
    .index("by_review_check", ["status", "reviewFollowUpCheckedAt"])
    .index("by_status_return_statement_email_attempt", ["status", "returnStatementEmailStatus", "returnStatementEmailAttemptAt"]),

  customers: defineTable({
    email: v.string(),
    name: v.optional(v.string()),
    phone: v.optional(v.string()),
    savedAddress: v.optional(v.string()),
    idVerified: v.optional(v.boolean()),
    stripeCustomerId: v.optional(v.string()),
  }).index("by_email", ["email"]),

  // ── Reviews (Hygglo seed + native post-rental) ────────────────
  reviews: defineTable({
    listingId: v.optional(v.id("listings")),
    source: v.union(v.literal("hygglo"), v.literal("native")),
    author: v.string(),
    authorImage: v.optional(v.string()),
    authorAccountId: v.optional(v.id("accounts")),
    product: v.optional(v.string()),
    hyggloReviewId: v.optional(v.number()),
    listingSlug: v.optional(v.string()),
    rating: v.number(),
    text: v.optional(v.string()),
    date: v.number(),
    verifiedBookingId: v.optional(v.id("bookings")),
    published: v.boolean(),
    moderationStatus: v.optional(v.union(v.literal("pending"), v.literal("approved"), v.literal("rejected"))),
    moderationAt: v.optional(v.number()),
    moderationNote: v.optional(v.string()),
    moderationNoteShared: v.optional(v.boolean()),
    sourceRatingVerified: v.optional(v.boolean()),
    sourceRating: v.optional(v.number()),
    sourceRatingVerifiedAt: v.optional(v.number()),
    sourcePhotoVerified: v.optional(v.boolean()),
    sourcePhotoVerifiedAt: v.optional(v.number()),
    authorImagePublic: v.optional(v.boolean()),
    authorImageStorageId: v.optional(v.id("_storage")),
    authorImageRevision: v.optional(v.number()),
    incentivized: v.optional(v.boolean()),encoreReward:v.optional(v.boolean()),prizeEntry:v.optional(v.boolean()),
  })
    .index("by_listing", ["listingId"])
    .index("by_booking", ["verifiedBookingId"])
    .index("by_author_account_source", ["authorAccountId", "source"])
    .index("by_published", ["published"])
    .index("by_moderation_status_date", ["source", "moderationStatus", "date"])
    .index("by_published_source_date", ["published", "source", "date"])
    .index("by_published_source_rating_date", ["published", "source", "rating", "date"])
    .index("by_source_hygglo_review_id", ["source", "hyggloReviewId"])
    .index("by_published_source_verified_date", ["published", "source", "sourceRating", "sourceRatingVerified", "sourcePhotoVerified", "date"]),

  // ── Crew for hire (booked THROUGH us — first name only, keep the middleman) ──
  review_prize_evidence: defineTable({storageId:v.id("_storage"),accountId:v.id("accounts"),claimedAt:v.number()}).index("by_storage",["storageId"]),
  review_prize_entries: defineTable({
    accountId:v.id("accounts"),bookingId:v.id("bookings"),reviewId:v.id("reviews"),roundKey:v.string(),
    story:v.string(),socialHandle:v.string(),postUrl:v.string(),evidenceStorageId:v.id("_storage"),
    status:v.string(),termsVersion:v.string(),followDeclared:v.boolean(),disclosureDeclared:v.boolean(),
    submittedAt:v.number(),updatedAt:v.number(),socialVerifiedAt:v.optional(v.number()),verificationNote:v.optional(v.string()),
    originality:v.optional(v.number()),craft:v.optional(v.number()),clarity:v.optional(v.number()),judgeName:v.optional(v.string()),judgingNote:v.optional(v.string()),judgedAt:v.optional(v.number()),
  }).index("by_round",["roundKey"]).index("by_booking",["bookingId"]).index("by_account",["accountId"]).index("by_post",["postUrl"]),
  review_prize_rounds: defineTable({
    key:v.string(),deadline:v.number(),announceBy:v.number(),payBy:v.number(),status:v.string(),
    winnerEntryId:v.optional(v.id("review_prize_entries")),selectedAt:v.optional(v.number()),winnerNotifiedAt:v.optional(v.number()),
    paidAt:v.optional(v.number()),paymentReference:v.optional(v.string()),
    reminderStage:v.optional(v.string()),mailLeaseUntil:v.optional(v.number()),mailAttempts:v.optional(v.number()),mailNextAt:v.optional(v.number()),
  }).index("by_key",["key"]),

  // ── Crew for hire (booked THROUGH us — first name only, keep the middleman) ──
  operators: defineTable({
    role: v.string(), // "cinematographer"
    roleLabel: v.string(), // "Cinematographer"
    firstName: v.string(),
    years: v.number(),
    age: v.optional(v.number()),
    tagline: v.string(),
    bio: v.optional(v.string()), // a few sentences for the expanded profile card
    tags: v.optional(v.array(v.string())), // quick descriptor chips
    headshot: v.optional(v.string()), // profile photo URL
    skills: v.array(v.string()),
    rateHourly: v.optional(v.number()),
    rateHalfDay: v.optional(v.number()),
    rateDay: v.optional(v.number()),
    portfolioUrl: v.optional(v.string()), // looping showreel preview (falls back to role clip)
    neon: v.string(), // hue key for the neon tile
    order: v.number(),
    active: v.boolean(),
  }).index("by_order", ["order"]),

  // ── Pricing / promos ──────────────────────────────────────────
  promo_codes: defineTable({
    code: v.string(),
    type: v.union(v.literal("percent"), v.literal("fixed")),
    value: v.number(),
    expiry: v.optional(v.number()),
    maxUses: v.optional(v.number()),
    usedCount: v.number(),
    memberOnly: v.optional(v.boolean()),
    minTier: v.optional(v.string()),
    onceOnly: v.optional(v.boolean()),
    firstOrderOnly: v.optional(v.boolean()),
    monthly: v.optional(v.boolean()),
    minSubtotal: v.optional(v.number()),
    active: v.boolean(),
    // DCW-45 Creators Program affiliate codes.
    creatorUserId: v.optional(v.id("accounts")),
    source: v.optional(v.string()),
    status: v.optional(v.string()),
    endedAt: v.optional(v.number()),
  }).index("by_code", ["code"]),

  // ── Subscriptions (value-cap tiers) ───────────────────────────
  subscription_tiers: defineTable({
    name: v.string(), // Indie / Pro / Studio
    monthlyPrice: v.number(),
    valueCapReplacement: v.number(),
    maxItems: v.optional(v.number()),
    perDayDiscountPct: v.number(),
    perks: v.array(v.string()),
    stripePriceId: v.optional(v.string()),
    active: v.boolean(),
  }).index("by_name", ["name"]),

  subscriptions: defineTable({
    customerId: v.id("customers"),
    tierId: v.id("subscription_tiers"),
    status: v.union(
      v.literal("active"),
      v.literal("past_due"),
      v.literal("cancelled"),
    ),
    currentPeriodStart: v.number(),
    currentPeriodEnd: v.number(),
    stripeSubscriptionId: v.optional(v.string()),
    depositIntentId: v.optional(v.string()),
  })
    .index("by_customer", ["customerId"])
    .index("by_status", ["status"]),

  subscription_selections: defineTable({
    subscriptionId: v.id("subscriptions"),
    listingIds: v.array(v.id("listings")),
    periodStart: v.number(),
    locked: v.boolean(),
  }).index("by_subscription", ["subscriptionId"]),

  // ── Contact + legal ───────────────────────────────────────────
  contact_messages: defineTable({
    name: v.string(),
    email: v.string(),
    message: v.string(),
    clientRequestId: v.optional(v.string()),
    routedTo: v.optional(v.string()),
    handled: v.boolean(),
  }).index("by_handled", ["handled"]).index("by_client_request", ["clientRequestId"]),

  legal_docs: defineTable({
    kind: v.union(
      v.literal("terms"),
      v.literal("rental"),
      v.literal("privacy"),
      v.literal("cancellation"),
    ),
    version: v.number(),
    body: v.string(),
    publishedAt: v.optional(v.number()),
  }).index("by_kind", ["kind"]),

  // ── Creative Collective applications (gear providers + professionals) ──
  // Nothing here is public until an admin approves it. Approving a
  // professional creates an `operators` row (first-name-only, booked through us).
  collective_applications: defineTable({
    kind: v.union(v.literal("gear-provider"), v.literal("professional")),
    status: v.union(v.literal("pending"), v.literal("approved"), v.literal("rejected")),
    // contact — internal only, never published
    fullName: v.string(),
    email: v.string(),
    phone: v.optional(v.string()),
    // professional profile
    role: v.optional(v.string()),
    roleLabel: v.optional(v.string()),
    firstName: v.optional(v.string()),
    years: v.optional(v.number()),
    age: v.optional(v.number()),
    tagline: v.optional(v.string()),
    bio: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    headshotStorageId: v.optional(v.id("_storage")),
    skills: v.optional(v.array(v.string())),
    rateHourly: v.optional(v.number()),
    rateHalfDay: v.optional(v.number()),
    rateDay: v.optional(v.number()),
    portfolio: v.optional(v.string()),
    // gear provider
    gearList: v.optional(v.string()),
    gearValue: v.optional(v.string()),
    agreementAccepted: v.optional(v.boolean()),
    // agreement + KYC (filled in onboarding / member profile)
    termsAgreed: v.optional(v.boolean()),
    bankAccountName: v.optional(v.string()),
    bankSortCode: v.optional(v.string()),
    bankAccountNumber: v.optional(v.string()),
    idStorageId: v.optional(v.id("_storage")),
    idStatus: v.optional(v.union(v.literal("none"), v.literal("submitted"), v.literal("verified"))),
    // shared
    notes: v.optional(v.string()),
    reviewedAt: v.optional(v.number()),
    // complimentary membership grant (applied on approval — see convex/accounts.ts)
    grantedTier: v.optional(v.string()), // "pro" (professional) or "plus" (gear-provider)
    grantActive: v.optional(v.boolean()), // false once an admin deactivates the member
    operatorId: v.optional(v.id("operators")), // back-link to the roster row (professionals only)
  })
    .index("by_operator", ["operatorId"])
    .index("by_status", ["status"])
    .index("by_email", ["email"])
    .index("by_email_status", ["email", "status"]),

  // ── RMv2 availability bridge state ────────────────────────────
  avatar_upload_ledger: defineTable({ accountId: v.id("accounts"), storageId: v.id("_storage"), revision: v.number(), uploadKey: v.string(), dueAt: v.number() }).index("by_storage", ["storageId"]).index("by_due", ["dueAt"]).index("by_account", ["accountId"]),
  accounts: defineTable({
    renterPersonKey: v.optional(v.string()),
    blockedAt: v.optional(v.number()),
    lastRestrictedAt: v.optional(v.number()),
    restrictionClass: v.optional(v.union(v.literal("access_only"), v.literal("identity_safety_blacklist"))),
    // Legacy field retained for schema compatibility; it no longer controls retention.
    verificationRetentionPermanentAt: v.optional(v.number()),
    // Once an account is identity-blacklisted, keep its saved verification
    // archive for admin-only repeat-identity review even if access is restored.
    identitySafetyRetentionAt: v.optional(v.number()),
    restrictionRevision: v.optional(v.number()),
    restrictionNoticeId: v.optional(v.id("account_restriction_notices")),
    blockedReason: v.optional(v.string()),
    adminMembershipTier: v.optional(v.union(v.literal("standard"), v.literal("plus"), v.literal("pro"), v.literal("studio"))),
    adminEncoreLevel: v.optional(v.union(v.literal(1), v.literal(2), v.literal(3))),
    adminEncoreRevision: v.optional(v.number()),
    adminEncoreRequestId: v.optional(v.string()),
    adminEncoreRequestFingerprint: v.optional(v.string()),
    adminStarred: v.optional(v.boolean()),
    adminStarRevision: v.optional(v.number()),
    adminStarRequestId: v.optional(v.string()),
    membershipSignupOfferUsed: v.optional(v.boolean()),
    membershipPerksPendingBookingId: v.optional(v.id("bookings")),
    referralCode:v.optional(v.string()),referralFirstUsedAt:v.optional(v.number()),firstRentalPaidAt:v.optional(v.number()),firstCleanRentalCompletedAt:v.optional(v.number()),referralRewardGrantedAt:v.optional(v.number()),referralRewardUsedAt:v.optional(v.number()),paymentIdentityHashes:v.optional(v.array(v.string())),
    loyaltyPolicyVersion:v.optional(v.string()),
    loyaltyLevel:v.optional(v.number()),loyaltyHistoricalLevel:v.optional(v.number()),loyaltyCelebratedLevel:v.optional(v.number()),
    loyaltyUnlockedAt: v.optional(v.number()),
    loyaltyCelebratedAt: v.optional(v.number()),
    starterRentalOfferUsed: v.optional(v.boolean()), // accepted legacy receipts
    email: v.string(),
    normalizedEmail: v.optional(v.string()),
    salt: v.optional(v.string()), // optional: Google-only accounts have no password
    emailVerificationRequired: v.optional(v.boolean()),
    emailVerifiedAt: v.optional(v.number()),
    hash: v.optional(v.string()),
    passwordSignInWindowStartedAt: v.optional(v.number()),
    passwordSignInAttemptCount: v.optional(v.number()),
    googleId: v.optional(v.string()), // linked Google account (the OIDC `sub`)
    googleAvatarUrl: v.optional(v.string()), // Google profile photo, fallback when no uploaded avatar
    googleAvatarRemoved: v.optional(v.boolean()),
    name: v.optional(v.string()),
    phone: v.optional(v.string()),
    address: v.optional(v.string()),
    marketingEmails: v.optional(v.boolean()),
    profileWriteRevision: v.optional(v.number()),
    accountTermsVersion: v.optional(v.string()),
    accountTermsAcceptedAt: v.optional(v.number()),
    privacyNoticeVersion: v.optional(v.string()),
    privacyNoticeAcknowledgedAt: v.optional(v.number()),
    favorites: v.optional(v.array(v.string())),
    avatarStorageId: v.optional(v.id("_storage")), // profile photo (Convex storage)
    avatarOwnedStorageId: v.optional(v.id("_storage")),
    avatarUploadTimes: v.optional(v.array(v.number())),
    avatarUploadRevision: v.optional(v.number()),
    avatarBoundDigest: v.optional(v.string()),
    avatarBoundRevision: v.optional(v.number()),
    privateVerificationPortraitNoticeVersion: v.optional(v.string()),
    privateVerificationPortraitNotifiedAt: v.optional(v.number()),
    privateVerificationPortraitConsentVersion: v.optional(v.string()),
    privateVerificationPortraitConsentedAt: v.optional(v.number()),
    privateVerificationPortraitPreferenceRevision: v.optional(v.number()),
    privateVerificationPortraitPromptVersion: v.optional(v.string()),
    privateVerificationPortraitDocumentId: v.optional(v.id("verification_documents")),
    privateVerificationPortraitActivatedAt: v.optional(v.number()),
    privateVerificationPortraitActivatedRevision: v.optional(v.number()),
    idVerified: v.optional(v.boolean()),
    rentalVerification: v.optional(v.object({ sourceBookingId: v.id("bookings"), sourceSessionId:v.optional(v.string()), name: v.string(), address: v.string(), verifiedAt: v.number(), expiresAt: v.number() })),
    activeDiditVerification: v.optional(v.object({ bookingId: v.id("bookings"), claimId: v.optional(v.string()), leaseUntil: v.optional(v.number()), sessionId: v.optional(v.string()), protocolVersion: v.optional(v.literal(1)) })),
    activeDiditShadow: v.optional(v.id("didit_shadow_verifications")),
    activeDiditLaterHandover: v.optional(v.string()),
    idSessionId: v.optional(v.string()), // Stripe Identity session (account-level verification)
    stripeCustomerId: v.optional(v.string()),
    membershipTier: v.optional(v.string()),
    membershipActive: v.optional(v.boolean()),
    membershipStatus: v.optional(v.string()),
    membershipSubscriptionCreatedAt: v.optional(v.number()),
    membershipTrialFirstRentalCompletedAt: v.optional(v.number()),
    checkoutSeedHash: v.optional(v.string()),
    membershipCreditDebtPence: v.optional(v.number()),
    membershipPaidThrough: v.optional(v.number()),
    membershipTrialEnd: v.optional(v.number()),
    membershipCancelAtPeriodEnd: v.optional(v.boolean()),
    membershipIntroUsed: v.optional(v.boolean()),
    membershipIntroChoice: v.optional(v.string()),
    membershipSource: v.optional(v.string()), // "collective-comp" = free grant from Creative Collective approval; undefined = real Stripe subscription
    freeAccessoryMonth: v.optional(v.string()),
    freeAccessoryUsed: v.optional(v.number()),
    stripeSubscriptionId: v.optional(v.string()),
    defaultProductionBilling: v.optional(v.object({
      companyName: v.string(),
      billingAddress: v.string(),
      poNumber: v.string(),
      vatNumber: v.optional(v.string()),
      accountsEmail: v.optional(v.string()),
    })),
    renterRole: v.optional(v.union(v.literal("student"), v.literal("professional"), v.literal("creator"))),
    workType: v.optional(v.string()),
    heardAboutUs: v.optional(v.string()),
    onboardingCompletedAt: v.optional(v.number()),
    createdAt: v.number(),
  }).index("by_email", ["email"]).index("by_normalized_email", ["normalizedEmail"]).index("by_google_id", ["googleId"]).index("by_person_restricted", ["renterPersonKey", "blockedAt"]).index("by_person_restriction_class", ["renterPersonKey", "restrictionClass", "blockedAt"]).index("by_referral_code",["referralCode"]).index("by_subscription", ["stripeSubscriptionId"]).index("by_avatar", ["avatarStorageId"]).index("by_owned_avatar", ["avatarOwnedStorageId"]).index("by_rental_verification_expiry", ["rentalVerification.expiresAt"]).index("by_rental_verification_approved", ["rentalVerification.verifiedAt"]).index("by_private_portrait_consent", ["privateVerificationPortraitConsentVersion"]),

  account_admin_notes: defineTable({ accountId: v.id("accounts"), text: v.string(), at: v.number(), requestId: v.optional(v.string()), bookingId: v.optional(v.id("bookings")) }).index("by_account", ["accountId"]).index("by_request", ["requestId"]),
  account_restriction_notices: defineTable({
    accountId: v.id("accounts"), blockedAt: v.number(), recipient: v.string(), reason: v.optional(v.string()),
    transport:v.optional(v.union(v.literal("resend"),v.literal("gmail"))),
    state: v.union(v.literal("pending"), v.literal("sending"), v.literal("delivering"), v.literal("sent"), v.literal("skipped"), v.literal("attention")),
    dueAt: v.number(), createdAt: v.number(), updatedAt: v.number(), sentAt: v.optional(v.number()),
  }).index("by_state_due", ["state", "dueAt"]).index("by_account", ["accountId"]),
  account_admin_changes: defineTable({
    accountId: v.id("accounts"), at: v.number(),
    kind: v.union(v.literal("level"), v.literal("encore_level"), v.literal("profile_update"), v.literal("block"), v.literal("unblock"), v.literal("restriction_reclassify"), v.literal("identity_retention_hold"),v.literal("credit_grant"),v.literal("credit_grant_acknowledged")),
    before: v.string(), after: v.string(), reason: v.string(),
  }).index("by_account", ["accountId"]),

  sessions: defineTable({
    token: v.string(),
    accountId: v.id("accounts"),
    createdAt: v.optional(v.number()),
    expiresAt: v.optional(v.number()), // sessions past this are swept by cron (Convex queries can't read the clock)
  }).index("by_token", ["token"]).index("by_expiry", ["expiresAt"]).index("by_account",["accountId"]),

  messages: defineTable({
    accountId: v.id("accounts"),
    bookingId: v.optional(v.id("bookings")),
    clientRequestId: v.optional(v.string()),
    sender: v.union(v.literal("renter"), v.literal("bot"), v.literal("system"), v.literal("owner")),
    text: v.string(),
    meta: v.optional(v.any()),
    at: v.number(),
    readByOwner: v.optional(v.boolean()),
    threadCounted: v.optional(v.boolean()),
  })
    .index("by_account", ["accountId"])
    .index("by_unread", ["sender", "readByOwner"])
    .index("by_booking_at", ["bookingId", "at"])
    .index("by_booking_sender_kind_at", ["bookingId", "sender", "meta.kind", "at"])
    .index("by_booking_sender_kind_request", ["bookingId", "sender", "meta.kind", "meta.requestId"])
    .index("by_booking_sender_kind_leg_at", ["bookingId", "sender", "meta.kind", "meta.leg", "at"])
    .index("by_booking_account_replacement_open", ["bookingId", "accountId", "meta.replacementOpenLineKey"])
    .index("by_booking_verification_revision", ["bookingId", "meta.verificationRevision"])
    .index("by_booking_account_at", ["bookingId", "accountId", "at"])
    .index("by_booking_account_sender_at", ["bookingId", "accountId", "sender", "at"])
    .index("by_account_at", ["accountId", "at"])
    .index("by_account_sender_at", ["accountId", "sender", "at"])
    .index("by_account_client_request", ["accountId", "clientRequestId"])
    .searchIndex("search_text", { searchField: "text" }),

  chat_send_abandonments: defineTable({ accountId: v.id("accounts"), requestId: v.string(), bookingId: v.optional(v.id("bookings")), sender: v.union(v.literal("renter"), v.literal("owner")), createdAt: v.number() })
    .index("by_account_request", ["accountId", "requestId"]),
  chat_send_attempts: defineTable({ accountId: v.id("accounts"), bookingId: v.optional(v.id("bookings")), sender: v.union(v.literal("renter"), v.literal("owner")), requestId: v.string(), textDigest: v.string(), renterAction: v.optional(v.object({ kind: v.union(v.literal("items"), v.literal("replacement"), v.literal("dates"), v.literal("handover"), v.literal("delivery"), v.literal("cancel"), v.literal("refund"), v.literal("extension")), handoverKind: v.optional(v.union(v.literal("pickup"), v.literal("return"))) })), state: v.union(v.literal("pending"), v.literal("sent")), messageId: v.optional(v.id("messages")), separateFromEmailMessageId: v.optional(v.id("email_messages")), createdAt: v.number() })
    .index("by_scope", ["accountId", "bookingId", "sender"])
    .index("by_account_request", ["accountId", "requestId"]),

  telegram_reply_receipts: defineTable({ botId: v.string(), updateId: v.number(), recordedAt: v.number() })
    .index("by_bot_update", ["botId", "updateId"]),

  renter_push_subscriptions: defineTable({
    accountId: v.id("accounts"), sessionId: v.id("sessions"), deviceId: v.string(), endpoint: v.string(), p256dh: v.string(), auth: v.string(),
    enabled: v.boolean(), messagesEnabled: v.boolean(), bookingEnabled: v.boolean(), createdAt: v.number(), updatedAt: v.number(), lastError: v.optional(v.string()),
    messagesGeneration: v.optional(v.number()), bookingGeneration: v.optional(v.number()),
  }).index("by_device", ["deviceId"]).index("by_endpoint", ["endpoint"]).index("by_account_enabled", ["accountId", "enabled"]).index("by_session", ["sessionId"]),
  renter_notifications: defineTable({
    eventKey: v.string(), kind: v.union(v.literal("messages"), v.literal("booking")), accountId: v.id("accounts"), bookingId: v.optional(v.id("bookings")),
    notice: v.optional(renterPushNoticeValidator),
    createdAt: v.number(), messageAt: v.number(), messageId: v.optional(v.id("messages")), reminderDueAt: v.optional(v.number()),
  }).index("by_event", ["eventKey"]),
  renter_push_deliveries: defineTable({
    notificationId: v.id("renter_notifications"), subscriptionId: v.id("renter_push_subscriptions"), subscriptionUpdatedAt: v.number(),
    preferenceGeneration: v.optional(v.number()),
    status: v.string(), attempts: v.number(), nextAttemptAt: v.number(), updatedAt: v.number(), claimId: v.optional(v.string()), claimedAt: v.optional(v.number()), lastError: v.optional(v.string()),
  }).index("by_status_due", ["status", "nextAttemptAt"]),

  admin_push_subscriptions: defineTable({
    label: v.optional(v.string()), humanRequests: v.optional(v.boolean()), renterMessages: v.optional(v.boolean()),
    deviceId: v.string(), endpoint: v.string(), p256dh: v.string(), auth: v.string(),
    enabled: v.boolean(), createdAt: v.number(), updatedAt: v.number(), lastError: v.optional(v.string()),
  }).index("by_device", ["deviceId"]).index("by_endpoint", ["endpoint"]).index("by_enabled", ["enabled"]),
  cancellation_refund_observations: defineTable({
    bookingId: v.id("bookings"), paymentIntentId: v.string(), refundId: v.string(), status: v.string(), createdAt: v.number(), updatedAt: v.number(),
  }).index("by_refund", ["refundId"]).index("by_booking", ["bookingId"]),
  cancellation_unmatched_refund_observations: defineTable({
    paymentIntentId: v.string(), refundId: v.string(), status: v.string(), createdAt: v.number(), updatedAt: v.number(),
    bookingHint:v.optional(v.string()), sourceHints:v.optional(v.array(v.object({table:v.union(v.literal("rental_additions"),v.literal("booking_change_requests"),v.literal("rental_price_adjustments"),v.literal("rental_delivery_quotes"),v.literal("rental_item_swaps")),id:v.string()}))),
    firstObservedAt:v.number(), nextAttemptAt:v.number(),
    stripeSuccess: v.optional(v.object({eventId:v.string(),succeededAt:v.number(),amountPence:v.number(),livemode:v.boolean()})),
  }).index("by_refund", ["refundId"]).index("by_payment_intent", ["paymentIntentId"]).index("by_next_attempt", ["nextAttemptAt"]).index("by_first_observed", ["firstObservedAt"]),
  admin_notifications: defineTable({
    eventKey: v.string(), kind: v.string(), accountId: v.optional(v.id("accounts")), bookingId: v.optional(v.id("bookings")), emailThreadId: v.optional(v.id("email_threads")),
    title: v.string(), body: v.string(), createdAt: v.number(), read: v.boolean(),
    diditReviewEventId: v.optional(v.string()),
    income: v.optional(v.object({ gross: v.number(), net: v.number(), currency: v.string() })),
    managerStatus: v.optional(v.string()), managerAttempts: v.optional(v.number()),
    managerDueAt: v.optional(v.number()), managerGeneration: v.optional(v.number()),
    managerPayload: v.optional(v.string()), managerLastError: v.optional(v.string()), managerOutcomeUncertain: v.optional(v.boolean()),
    telegramStatus: v.optional(v.string()), telegramAttempts: v.optional(v.number()),
    telegramDueAt: v.optional(v.number()), telegramGeneration: v.optional(v.number()),
    telegramLastError: v.optional(v.string()), telegramMessageId: v.optional(v.number()), telegramOutcomeUncertain: v.optional(v.boolean()), handoffGeneration: v.optional(v.number()),
  }).index("by_event", ["eventKey"]).index("by_read_created", ["read", "createdAt"])
    .index("by_kind_read_created", ["kind", "read", "createdAt"])
    .index("by_kind_read_title_created", ["kind", "read", "title", "createdAt"])
    .index("by_account_booking_read", ["accountId", "bookingId", "read"])
    .index("by_account_booking_kind_read_created", ["accountId", "bookingId", "kind", "read", "createdAt"])
    .index("by_booking_kind_read_created", ["bookingId", "kind", "read", "createdAt"])
    .index("by_booking_kind_read_title_created", ["bookingId", "kind", "read", "title", "createdAt"])
    .index("by_manager_due", ["managerStatus", "managerDueAt"])
    .index("by_telegram_due", ["telegramStatus", "telegramDueAt"]),
  admin_push_deliveries: defineTable({
    notificationId: v.id("admin_notifications"), subscriptionId: v.id("admin_push_subscriptions"),
    status: v.string(), attempts: v.number(), nextAttemptAt: v.number(), updatedAt: v.number(),
    claimId: v.optional(v.string()), claimedAt: v.optional(v.number()), lastError: v.optional(v.string()), outcomeUncertain:v.optional(v.boolean()),
    subscriptionUpdatedAt: v.optional(v.number()),
  }).index("by_status_due", ["status", "nextAttemptAt"]).index("by_notification_subscription", ["notificationId", "subscriptionId"]),

  promo_redemptions: defineTable({
    accountId: v.optional(v.id("accounts")),
    email: v.string(),
    code: v.string(),
    at: v.number(),
    bookingId: v.optional(v.id("bookings")),
    state: v.optional(v.union(v.literal("reserved"), v.literal("paid"), v.literal("released"))),
  }).index("by_email", ["email"]).index("by_email_code", ["email", "code"]),

  member_offers: defineTable({
    title: v.string(),
    blurb: v.string(),
    badge: v.string(),
    code: v.string(),
    active: v.boolean(),
  }),

  events: defineTable({
    type: v.string(),
    path: v.optional(v.string()),
    sessionId: v.optional(v.string()),
    listingId: v.optional(v.string()), // for add_to_cart: which item
    title: v.optional(v.string()), // item name at add time (incl. marketing-only items)
    qty: v.optional(v.number()), // units added
    at: v.number(),
  }).index("by_type", ["type"]).index("by_at", ["at"]).index("by_type_at", ["type", "at"]),

  gaffer_call_telemetry: defineTable({
    callKey: v.string(),
    conversationId: v.optional(v.string()),
    firstEventAt: v.number(),
    lastEventAt: v.number(),
    expiresAt: v.number(),
    eventCount: v.number(),
    highestSequence: v.number(),
    counts: v.object({
      connected: v.number(),
      conversationMetadata: v.number(),
      interruption: v.number(),
      agentCorrection: v.number(),
      agentResponseStart: v.number(),
      agentResponseStop: v.number(),
      agentSpeakingStart: v.number(),
      agentSpeakingStop: v.number(),
      disconnected: v.number(),
    }),
    events: v.array(v.object({
      sequence: v.number(),
      kind: v.union(
        v.literal("connected"),
        v.literal("conversation_metadata"),
        v.literal("interruption"),
        v.literal("agent_correction"),
        v.literal("agent_response_start"),
        v.literal("agent_response_stop"),
        v.literal("agent_speaking_start"),
        v.literal("agent_speaking_stop"),
        v.literal("disconnected"),
      ),
      at: v.number(),
      providerEventId: v.optional(v.number()),
      agentWasSpeaking: v.optional(v.boolean()),
      originalResponseChars: v.optional(v.number()),
      correctedResponseChars: v.optional(v.number()),
    })),
  })
    .index("by_call_key", ["callKey"])
    .index("by_conversation_id", ["conversationId"])
    .index("by_expiry", ["expiresAt"]),

  settings: defineTable({
    deliveryMarginPct: v.optional(v.number()),
    deliveryMaxKm: v.optional(v.number()),
    openingHours: v.optional(v.string()),
    acceptingOrders: v.optional(v.boolean()),
    googleReviewUrl: v.optional(v.string()),
    businessAddress: v.optional(v.string()),
    businessPhone: v.optional(v.string()),
    // /admin Holiday Hours control. Unset fields fall back to the built-in src/lib/holidayHours.ts values.
    holidayBannerEnabled: v.optional(v.boolean()),
    holidayBannerText: v.optional(v.string()),
    holidayClosedDates: v.optional(v.array(v.string())),
    holidayAutoHideAfter: v.optional(v.string()),
    holidayCheckoutNotice: v.optional(v.string()),
  }),

  rmv2_sync_state: defineTable({
    key: v.string(), // e.g. "hygglo-availability"
    lastSyncedAt: v.number(),
    status: v.string(),
    cursor: v.optional(v.string()),
    note: v.optional(v.string()),
    stockMappingRefreshRequired: v.optional(v.boolean()),
    stockCheckSequence: v.optional(v.number()),
    stockCheckFailureSequence: v.optional(v.number()),
    stockCheckSuccessSequence: v.optional(v.number()),
    stockCheckGeneration: v.optional(v.number()),
    stockCheckGenerationSequence: v.optional(v.number()),
    foregroundLeaseOwner: v.optional(v.string()),
    foregroundLeaseUntil: v.optional(v.number()),
    foregroundRetryAfter: v.optional(v.number()),
  }).index("by_key", ["key"]),

  shared_stock_quarantine: defineTable({
    bookingId: v.id("bookings"), revision: v.number(), generation: v.number(),
    state: v.union(v.literal("open"), v.literal("resolved")), evidenceFingerprint: v.optional(v.string()), evidenceConflict: v.optional(v.boolean()), updatedAt: v.number(),
  }).index("by_booking", ["bookingId"]).index("by_state", ["state"]),

  shared_stock_quarantine_generation: defineTable({
    key: v.string(), generation: v.number(), minimumManagerEpoch: v.optional(v.number()),
  }).index("by_key", ["key"]),

  shared_stock_release_write_fence: defineTable({
    key: v.string(), state: v.union(v.literal("open"), v.literal("locked")), generation: v.number(), updatedAt: v.number(),
  }).index("by_key", ["key"]),

  shared_stock_recovery_receipts: defineTable({
    bookingId: v.id("bookings"), revision: v.number(), quarantineGeneration: v.number(), managerEpoch: v.number(),
    warningRevision: v.number(), warningFingerprint: v.string(), evidenceFingerprint: v.string(), basisFingerprint: v.optional(v.string()), bookingStatus: v.optional(v.string()), stockFingerprint: v.string(), receivedAt: v.number(),
  }).index("by_booking", ["bookingId"]),

  // ── Store credit (Phase 3) — issued on late cancellation, one-year expiry ──
  rental_credit_offers: defineTable({
    accountId: v.id("accounts"), bookingId: v.id("bookings"),
    amountPence: v.number(), fingerprint: v.string(), createdAt: v.number(), expiresAt: v.number(),
    status: v.union(v.literal("offered"), v.literal("accepted")),
    acceptedAt: v.optional(v.number()),
  }).index("by_booking", ["bookingId"]),
  credit_issues: defineTable({requestId:v.string(),accountId:v.id("accounts"),creditId:v.id("credits"),bookingId:v.optional(v.id("bookings")),summaryRequestId:v.optional(v.string()),amountPence:v.number(),bonusPence:v.optional(v.number()),lineAllocation:v.optional(v.object({lineIndex:v.number(),listingId:v.id("listings"),start:v.number(),end:v.number(),qty:v.number(),paymentIntentId:v.string(),cardPence:v.number()})),reason:v.string(),createdAt:v.number(),expiresAt:v.number()}).index("by_request",["requestId"]).index("by_account_created",["accountId","createdAt"]).index("by_booking",["bookingId"]),
  admin_credit_grant_states: defineTable({accountId:v.id("accounts"),revision:v.number(),pendingIssueId:v.optional(v.id("credit_issues"))}).index("by_account",["accountId"]),
  credit_expiry_state: defineTable({key:v.string(),cursor:v.union(v.string(),v.null()),cutoffAt:v.optional(v.number()),updatedAt:v.number()}).index("by_key",["key"]),
  extension_credit_expiry_jobs: defineTable({requestId:v.id("booking_change_requests"),attempt:v.number(),status:v.union(v.literal("queued"),v.literal("done"),v.literal("attention")),leaseUntil:v.number(),updatedAt:v.number()}).index("by_request",["requestId"]),
  credits: defineTable({
    accountId: v.id("accounts"),
    amount: v.number(), // original issued (GBP)
    remaining: v.number(), // after partial redemption
    currency: v.string(),
    kind:v.optional(v.union(v.literal("refund"),v.literal("earned"))),
    reason: v.string(), // e.g. "late_cancellation:<bookingId>"
    membershipInvoiceId: v.optional(v.string()),
    membershipGrantId: v.optional(v.id("membership_credit_grants")),
    revokedAmount: v.optional(v.number()),
    revokedPendingPence: v.optional(v.number()),
    bookingId: v.optional(v.id("bookings")),
    createdAt: v.number(),
    expiresAt: v.number(), // createdAt + 365d
    status: v.union(v.literal("active"), v.literal("spent"), v.literal("expired")),
  })
    .index("by_account", ["accountId"]).index("by_account_status",["accountId","status"]).index("by_status_expiry",["status","expiresAt"])
    .index("by_status", ["status"]),

  rental_credit_reservations: defineTable({
    accountId:v.id("accounts"),bookingId:v.id("bookings"),operationType:v.union(v.literal("addition"),v.literal("extension"),v.literal("delivery"),v.literal("swap")),operationId:v.string(),checkoutFundingBookingId:v.optional(v.id("bookings")),
    state:v.union(v.literal("reserved"),v.literal("consumed"),v.literal("released"),v.literal("restored")),requestedPence:v.optional(v.number()),amountPence:v.number(),bindingProtocol:v.optional(v.number()),
    allocations:v.array(v.object({creditId:v.id("credits"),amountPence:v.number(),kind:v.union(v.literal("refund"),v.literal("earned")),membershipGrantId:v.optional(v.id("membership_credit_grants")),membershipInvoiceId:v.optional(v.string())})),
    createdAt:v.number(),updatedAt:v.number(),expiresAt:v.optional(v.number()),consumedAt:v.optional(v.number()),releasedAt:v.optional(v.number()),restoredAt:v.optional(v.number()),restoredPence:v.optional(v.number()),restoredAllocations:v.optional(v.array(v.object({creditId:v.id("credits"),amountPence:v.number()}))),
  }).index("by_account_state",["accountId","state"]).index("by_booking",["bookingId"]).index("by_operation",["operationType","operationId"]),

  referral_redemptions:defineTable({referrerAccountId:v.id("accounts"),friendAccountId:v.id("accounts"),bookingId:v.id("bookings"),code:v.string(),discount:v.number(),state:v.union(v.literal("reserved"),v.literal("paid"),v.literal("qualified"),v.literal("void")),createdAt:v.number(),paidAt:v.optional(v.number()),qualifiedAt:v.optional(v.number()),paymentHash:v.optional(v.string()),rejectionReason:v.optional(v.string())}).index("by_friend",["friendAccountId"]).index("by_booking",["bookingId"]).index("by_referrer",["referrerAccountId"]).index("by_state",["state"]),
  referral_rewards:defineTable({accountId:v.id("accounts"),redemptionId:v.id("referral_redemptions"),percent:v.number(),state:v.union(v.literal("available"),v.literal("used"),v.literal("expired")),createdAt:v.number(),expiresAt:v.number(),reservedBookingId:v.optional(v.id("bookings")),usedBookingId:v.optional(v.id("bookings")),usedAt:v.optional(v.number())}).index("by_account",["accountId"]).index("by_state_expiry",["state","expiresAt"]),
  referral_campaigns:defineTable({createdAt:v.number(),enqueuedAt:v.optional(v.number()),status:v.union(v.literal("queued"),v.literal("complete"),v.literal("stopped")),recipientCount:v.number(),sent:v.number(),failed:v.number()}),
  referral_campaign_messages:defineTable({campaignId:v.id("referral_campaigns"),accountId:v.id("accounts"),state:v.union(v.literal("pending"),v.literal("sending"),v.literal("sent"),v.literal("stopped")),dueAt:v.number(),attempts:v.number(),leaseUntil:v.optional(v.number()),sentAt:v.optional(v.number())}).index("by_campaign_account",["campaignId","accountId"]).index("by_state_due",["state","dueAt"]),
  rental_additions:defineTable({
    bookingId:v.id("bookings"),requestId:v.string(),enquiryMessageId:v.optional(v.id("messages")),reviewQuote:v.optional(v.string()),requestedComplimentary:v.optional(v.boolean()),requestIdentityVersion:v.optional(v.number()),requestStart:v.optional(v.number()),requestEnd:v.optional(v.number()),listingId:v.id("listings"),title:v.string(),
    start:v.number(),end:v.number(),qty:v.number(),dailyRate:v.optional(v.number()),lateRateBasis:v.optional(v.union(v.literal("unit-v1"),v.literal("line-v1"))),lineTotal:v.number(),undiscountedLineTotal:v.optional(v.number()),benefitKind:v.optional(v.string()),benefitLabel:v.optional(v.string()),benefitSaving:v.optional(v.number()),
    complimentary:v.optional(v.boolean()),draftReplacement:v.optional(v.boolean()),baseTotal:v.optional(v.number()),baseSecurity:v.optional(v.number()),baseSessionId:v.optional(v.string()),
    quoteAcceptance:v.optional(v.object({version:v.literal(1),snapshot:v.string(),accountId:v.id("accounts"),acceptedAt:v.number()})),
    membershipCheckoutId:v.optional(v.id("membership_checkouts")),membershipFee:v.optional(v.number()),membershipSessionParams:v.optional(v.string()),
    creditOptIn:v.optional(v.boolean()),creditReservationId:v.optional(v.id("rental_credit_reservations")),creditAppliedPence:v.optional(v.number()),cardDuePence:v.optional(v.number()),cardPaidPence:v.optional(v.number()),
    securityCharge:v.number(),securityPolicyVersion:v.optional(v.string()),proposedSavedCardLimit:v.optional(v.number()),replacementValuePence:v.optional(v.number()),priorSavedCardLimit:v.optional(v.number()),customerAcceptedAt:v.optional(v.number()),customerAccountId:v.optional(v.id("accounts")),customerConsentText:v.optional(v.string()),holdTotal:v.number(),oldHoldId:v.optional(v.string()),
    status:v.string(),reason:v.string(),createdAt:v.number(),updatedAt:v.number(),
    sessionId:v.optional(v.string()),previousPaymentSessionId:v.optional(v.string()),paymentUrl:v.optional(v.string()),paymentIntentId:v.optional(v.string()),checkoutProtocolVersion:v.optional(v.number()),sessionCreationPending:v.optional(v.boolean()),membershipLineProtocol:v.optional(v.number()),recoveryNeedsReview:v.optional(v.boolean()),paidRecoveryAlertedAt:v.optional(v.number()),
    creditReviewReceipt:v.optional(v.object({sessionId:v.string(),paymentIntentId:v.optional(v.string()),amountTotalPence:v.number(),paymentStatus:v.union(v.literal("paid"),v.literal("no_payment_required"))})),
    draftPaymentReceipt:v.optional(v.object({sessionId:v.string(),paymentIntentId:v.optional(v.string()),amountTotalPence:v.number(),paymentStatus:v.union(v.literal("paid"),v.literal("no_payment_required"))})),
    draftFundingPreflight:v.optional(v.object({version:v.literal(1),amountTotalPence:v.number(),creditAppliedPence:v.number(),createdAt:v.number(),sessionId:v.optional(v.string())})),
    withdrawalRequestedAt:v.optional(v.number()),withdrawalRefundAttemptWindowStartedAt:v.optional(v.number()),withdrawalRefundExactAmount:v.optional(v.boolean()),withdrawalRefundId:v.optional(v.string()),withdrawalRefundStatus:v.optional(v.string()),
    legacyRefundReceipt:v.optional(v.object({paymentIntentId:v.string(),amountPence:v.number(),attemptedAt:v.number(),stripeRefundId:v.optional(v.string()),approvalRequestId:v.optional(v.string()),approvalUrl:v.optional(v.string()),status:v.union(v.literal("unknown"),v.literal("awaiting_approval"),v.literal("pending"),v.literal("succeeded"),v.literal("failed"))})),
    legacyRefundDueAt:v.optional(v.number()),legacyRefundAttempts:v.optional(v.number()),legacyRefundLeaseUntil:v.optional(v.number()),legacyRefundCurrency:v.optional(v.literal("gbp")),
    withdrawalMembershipSubscriptionId:v.optional(v.string()),
    securityCreationPending:v.optional(v.boolean()),securityCreationPreparedAt:v.optional(v.number()),securityCreationParams:v.optional(v.string()),
    holdIntentId:v.optional(v.string()),holdExpiresAt:v.optional(v.number()),
    managerAdditionStock:v.optional(v.object({
      sourceRevision:v.number(), fundingSnapshot:v.string(), requestJson:v.string(),
      fingerprint:v.optional(v.string()), sessionId:v.optional(v.string()),
      settlementJson:v.optional(v.string()), acknowledgedAt:v.optional(v.number()),
    })),
    managerCreditSwitchSessionId:v.optional(v.string()),
    supplementalInvoice:v.optional(v.object({
      version:v.literal(1),bookingId:v.id("bookings"),additionId:v.id("rental_additions"),number:v.string(),issuedAt:v.number(),originalInvoiceNumber:v.optional(v.string()),currency:v.literal("GBP"),
      customerName:v.optional(v.string()),customerEmail:v.optional(v.string()),billingAddress:v.optional(v.string()),
      title:v.string(),qty:v.number(),start:v.number(),end:v.number(),rentalAmountPence:v.number(),undiscountedRentalAmountPence:v.number(),discountPence:v.number(),accountCreditAppliedPence:v.number(),cardPaidPence:v.number(),rentalPaidByCardPence:v.number(),
      securityChargePence:v.number(),securityAuthorizationPence:v.number(),securityAuthorizationStatus:v.union(v.literal("held"),v.literal("scheduled"),v.literal("not_required")),membershipFeePence:v.number(),totalDuePence:v.number(),paymentIntentId:v.optional(v.string()),sessionId:v.optional(v.string()),
    })),
  }).index("by_booking",["bookingId"]).index("by_request",["requestId"]).index("by_session",["sessionId"]).index("by_payment_intent",["paymentIntentId"]).index("by_draft_receipt_intent",["draftPaymentReceipt.paymentIntentId"]).index("by_credit_receipt_intent",["creditReviewReceipt.paymentIntentId"]).index("by_status",["status"]).index("by_status_updated",["status","updatedAt"]).index("by_status_recovery_updated",["status","recoveryNeedsReview","updatedAt"]).index("by_legacy_refund_due",["status","legacyRefundDueAt"]),

  rental_delivery_quotes: defineTable({
    bookingId:v.id("bookings"),accountId:v.id("accounts"),requestId:v.string(),deliveryLegs:v.union(v.literal("one_way"),v.literal("round_trip"),v.literal("collection_only")),
    deliveryAddress:v.string(),postcode:v.string(),baseAmountPence:v.number(),discountPence:v.number(),amountPence:v.number(),membershipTier:v.optional(v.string()),benefitMonth:v.optional(v.string()),
    bookingFingerprint:v.string(),priorDeliveryEvidence:v.optional(v.string()),deliveryRequestSnapshot:v.optional(v.union(v.string(),v.null())),checkoutParams:v.optional(v.string()),checkoutExpiresAt:v.optional(v.number()),recoveryAutoCheckedAt:v.optional(v.number()),
    isStudioBenefit:v.boolean(),status:v.union(v.literal("awaiting_acceptance"),v.literal("creating_checkout"),v.literal("checkout_open"),v.literal("paid"),v.literal("failed"),v.literal("expired"),v.literal("declined")),
    termsVersion:v.string(),termsText:v.string(),createdAt:v.number(),updatedAt:v.number(),expiresAt:v.number(),acceptedAt:v.optional(v.number()),
    checkoutSessionId:v.optional(v.string()),paymentUrl:v.optional(v.string()),paymentIntentId:v.optional(v.string()),paidAt:v.optional(v.number()),paymentMessageId:v.optional(v.id("messages")),paymentReviewRequired:v.optional(v.boolean()),
    creditOptIn:v.optional(v.boolean()),creditReservationId:v.optional(v.id("rental_credit_reservations")),creditAppliedPence:v.optional(v.number()),cardDuePence:v.optional(v.number()),cardPaidPence:v.optional(v.number()),
  }).index("by_booking",["bookingId"]).index("by_booking_account_status_expiry",["bookingId","accountId","status","expiresAt"]).index("by_request",["bookingId","requestId"]).index("by_payment_intent",["paymentIntentId"]).index("by_payment_message",["paymentMessageId"]).index("by_status_updated",["status","updatedAt"]).index("by_status_recovery_updated",["status","recoveryAutoCheckedAt","updatedAt"]),

  rental_delivery_receipts: defineTable({
    quoteId:v.id("rental_delivery_quotes"),bookingId:v.id("bookings"),accountId:v.id("accounts"),recipientEmail:v.optional(v.string()),
    issuedAt:v.number(),originalInvoiceNumber:v.optional(v.string()),deliveryLegs:v.union(v.literal("one_way"),v.literal("round_trip"),v.literal("collection_only")),
    amountPence:v.number(),cardPaidPence:v.number(),creditAppliedPence:v.number(),
    emailState:v.union(v.literal("pending"),v.literal("sent"),v.literal("review")),lastAttemptAt:v.number(),sentAt:v.optional(v.number()),emailAttempts:v.optional(v.number()),emailReviewGeneration:v.optional(v.number()),
  }).index("by_quote",["quoteId"]).index("by_booking",["bookingId"]).index("by_email_state_attempt",["emailState","lastAttemptAt"]),

  rental_refund_abandoned_attempts: defineTable({ bookingId: v.id("bookings"), requestId: v.string(), createdAt: v.number() }).index("by_request", ["requestId"]),
  rental_refunds: defineTable({
    bookingId:v.id("bookings"),expectedAccountId:v.optional(v.id("accounts")),expectedRecipientEmail:v.optional(v.string()),requestId:v.string(),amountPence:v.number(),reason:v.string(),
    itemTitle: v.optional(v.string()),
    lineAllocation:v.optional(v.object({lineIndex:v.number(),listingId:v.id("listings"),start:v.number(),end:v.number(),qty:v.number(),paymentIntentId:v.string(),amountPence:v.number(),sourceCaps:v.optional(v.array(v.object({paymentIntentId:v.string(),amountPence:v.number()})))})),
    status:v.union(v.literal("prepared"),v.literal("pending"),v.literal("succeeded"),v.literal("failed")),
    refundReceipts:v.optional(v.array(depositReturnReceipt)),
    allocations:v.optional(v.array(v.object({paymentIntentId:v.string(),amountPence:v.number()}))),
    allocationPolicy:v.optional(v.literal("rental_only_v1")),
    parts:v.optional(v.array(v.object({paymentIntentId:v.string(),stripeRefundId:v.string(),status:v.string(),amountPence:v.number(),attemptKey:v.optional(v.string())}))),
    retryHistory:v.optional(v.array(v.object({requestId:v.string(),reason:v.string(),startedAt:v.number(),failedParts:v.array(v.object({paymentIntentId:v.string(),failedRefundId:v.string(),attemptKey:v.string(),failureBalanceTransactionId:v.optional(v.string()),failureBalanceVerifiedAt:v.optional(v.number())}))}))),
    refundAmbiguity:v.optional(v.object({paymentIntentId:v.string(),successfulRefundId:v.string(),successfulAttemptKey:v.optional(v.string()),retryAttemptKey:v.string(),detectedAt:v.number()})),
    refundStatusConflict:v.optional(v.boolean()),
    refundAmbiguityResolution:v.optional(v.object({resolvedAt:v.number(),reason:v.string(),successfulRefundId:v.string(),successfulAttemptKey:v.optional(v.string())})),
    stripeRefundId:v.optional(v.string()),createdAt:v.number(),updatedAt:v.number(),
  }).index("by_booking",["bookingId"]).index("by_request",["requestId"]),

  // ── Reschedule / item-level extend requests (Phase 3b) ──────────
  rental_price_adjustments:defineTable({
    bookingId:v.id("bookings"),accountId:v.id("accounts"),requestId:v.string(),baseSnapshot:v.string(),
    currentTotal:v.number(),newTotal:v.number(),delta:v.number(),note:v.optional(v.string()),renterNote:v.optional(v.string()),
    status:v.union(v.literal("awaiting_acceptance"),v.literal("accepted"),v.literal("awaiting_payment"),v.literal("applied"),v.literal("withdrawn"),v.literal("expired"),v.literal("refund_review"),v.literal("refund_pending"),v.literal("refunded"),v.literal("payment_review")),
    createdAt:v.number(),updatedAt:v.number(),expiresAt:v.number(),reconcileAfter:v.optional(v.number()),reconcileAttempts:v.optional(v.number()),reconcileError:v.optional(v.string()),acceptedAt:v.optional(v.number()),acceptedEmail:v.optional(v.string()),acceptanceText:v.optional(v.string()),
    refundLockAlertOpen:v.optional(v.boolean()),refundLockAlertGeneration:v.optional(v.number()),refundLockAlertContext:v.optional(v.union(v.literal("booking"),v.literal("orphan"))),
    sessionId:v.optional(v.string()),paymentUrl:v.optional(v.string()),paymentIntentId:v.optional(v.string()),paidAt:v.optional(v.number()),refundReceipt:v.optional(depositReturnReceipt),expiredSessionEvidence:v.optional(v.object({sessionId:v.string(),status:v.literal("expired"),paymentStatus:v.literal("unpaid"),amountPence:v.number(),currency:v.literal("gbp"),checkedAt:v.number()})),
  }).index("by_booking",["bookingId"]).index("by_request",["bookingId","requestId"]).index("by_payment_intent",["paymentIntentId"]).index("by_status",["status"]).index("by_status_due",["status","reconcileAfter"]),

  active_exchange_proposals: defineTable({
    bookingId:v.id("bookings"),accountId:v.id("accounts"),requestId:v.string(),quoteSnapshot:v.string(),lineIndex:v.number(),exchangeTime:v.optional(v.object({day:v.number(),time:v.string()})),oldLine:v.any(),newLine:v.any(),quote:v.any(),replacementLineInstanceId:v.string(),settlementPlan:v.optional(v.any()),status:v.union(v.literal("draft"),v.literal("sent"),v.literal("accepted")),createdAt:v.number(),sentAt:v.optional(v.number()),expiresAt:v.optional(v.number()),acceptedAt:v.optional(v.number()),interestAcknowledgement:v.optional(v.object({quoteSnapshot:v.string(),deltaPence:v.number(),acknowledgedAt:v.number()})),evidence:v.optional(v.array(v.object({requestId:v.string(),kind:v.union(v.literal("old_return"),v.literal("replacement_pickup")),lineInstanceId:v.string(),quantity:v.number(),occurredAt:v.number(),description:v.string(),recordedAt:v.number()}))),
  }).index("by_booking_request",["bookingId","requestId"]).index("by_booking_created",["bookingId","createdAt"]),

  active_exchange_stock_mappings: defineTable({
    proposalId:v.id("active_exchange_proposals"),bookingId:v.id("bookings"),bookingRevision:v.number(),
    managerRequestId:v.string(),exchangeAt:v.number(),quoteSnapshot:v.string(),oldItems:v.array(v.object({itemId:v.string(),start:v.number(),returnAt:v.number(),quantity:v.number()})),newItems:v.array(v.object({itemId:v.string(),start:v.number(),returnAt:v.number(),quantity:v.number()})),
    lineWindows:v.optional(v.array(v.object({lineIndex:v.number(),oldLineInstanceId:v.string(),replacementLineInstanceId:v.optional(v.string()),oldItems:v.array(v.object({itemId:v.string(),start:v.number(),returnAt:v.number(),quantity:v.number()})),newItems:v.array(v.object({itemId:v.string(),start:v.number(),returnAt:v.number(),quantity:v.number()}))}))),
    unitBindings:v.array(v.object({itemId:v.string(),inventoryUnitId:v.id("inventory_units")})),
    state:v.literal("mapping_only"),createdAt:v.number(),
  }).index("by_proposal",["proposalId"]),

  active_exchange_local_claims: defineTable({proposalId:v.id("active_exchange_proposals"),bookingId:v.id("bookings"),mappingId:v.id("active_exchange_stock_mappings"),reservationIds:v.array(v.id("reservations")),reservationSnapshot:v.array(v.object({inventoryUnitId:v.id("inventory_units"),start:v.number(),end:v.number(),qty:v.number()})),createdAt:v.number()}).index("by_proposal",["proposalId"]),
  active_exchange_downgrade_operations: defineTable({proposalId:v.id("active_exchange_proposals"),bookingId:v.id("bookings"),accountId:v.id("accounts"),bookingRevision:v.number(),consentId:v.id("active_exchange_settlement_consents"),quoteSnapshot:v.string(),planSnapshot:v.string(),refundPence:v.number(),refundSources:v.array(v.object({paymentIntentId:v.string(),amountPence:v.number()})),creditRestoredPence:v.number(),handoverReceipt:v.optional(v.string()),managerDecision:v.optional(v.string()),refundIntent:v.optional(v.object({key:v.string(),amountPence:v.number(),sources:v.array(v.object({paymentIntentId:v.string(),amountPence:v.number()})),createdAt:v.number()})),refundAttempts:v.optional(v.array(v.object({paymentIntentId:v.string(),amountPence:v.number(),attemptedAt:v.number(),stripeRefundId:v.optional(v.string()),approvalRequestId:v.optional(v.string()),approvalUrl:v.optional(v.string()),status:v.union(v.literal("unknown"),v.literal("awaiting_approval"),v.literal("pending"),v.literal("succeeded"),v.literal("failed"))}))),state:v.union(v.literal("prepared"),v.literal("applied")),conversionQueuedAt:v.optional(v.number()),conversionReviewAt:v.optional(v.number()),conversionGeneration:v.optional(v.number()),conversionLeaseUntil:v.optional(v.number()),refundId:v.optional(v.id("rental_refunds")),appliedAt:v.optional(v.number()),appliedBookingRevision:v.optional(v.number()),conversionReceipt:v.optional(v.string()),createdAt:v.number()}).index("by_proposal",["proposalId"]),
  active_exchange_downgrade_conversion_staging:defineTable({
    operationId:v.id("active_exchange_downgrade_operations"),stockRevision:v.number(),snapshot:v.string(),
    windows:v.array(v.object({managerItemId:v.string(),start:v.number(),end:v.number(),quantity:v.number()})),
    receipt:v.optional(v.string()),signature:v.optional(v.string()),stagedAt:v.number(),receiptAt:v.optional(v.number())
  }).index("by_operation",["operationId"]),
  active_exchange_funding_evidence:defineTable({operationId:v.id("active_exchange_downgrade_operations"),snapshot:v.string(),fingerprint:v.string(),evidence:v.string(),observedAt:v.number()}).index("by_operation",["operationId"]),
  active_exchange_downgrade_reconciliation_jobs: defineTable({operationId:v.id("active_exchange_downgrade_operations"),sourceIndex:v.number(),generation:v.number(),attempts:v.number(),state:v.union(v.literal("scheduled"),v.literal("running"),v.literal("complete"),v.literal("review")),dueAt:v.number(),leaseUntil:v.optional(v.number()),lastStatus:v.optional(v.string())}).index("by_operation_source",["operationId","sourceIndex"]),
  active_exchange_downgrade_attempt_plans: defineTable({operationId:v.id("active_exchange_downgrade_operations"),sourceIndex:v.number(),paymentIntentId:v.string(),amountPence:v.number(),idempotencyKey:v.string(),quoteSnapshot:v.string(),managerDecision:v.string(),createdAt:v.number()}).index("by_operation_source",["operationId","sourceIndex"]),
  active_exchange_downgrade_conflicts: defineTable({operationId:v.id("active_exchange_downgrade_operations"),managerDecision:v.string(),observedAt:v.number()}).index("by_operation",["operationId"]),
  active_exchange_downgrade_manager_execution: defineTable({operationId:v.id("active_exchange_downgrade_operations"),sourceIndex:v.number(),executionReceipt:v.string(),needsReview:v.boolean(),recordedAt:v.number()}).index("by_operation_source",["operationId","sourceIndex"]),
  active_exchange_settlement_consents: defineTable({proposalId:v.id("active_exchange_proposals"),bookingId:v.id("bookings"),accountId:v.id("accounts"),quoteSnapshot:v.string(),deltaPence:v.number(),restoredPence:v.number(),acceptedAt:v.number()}).index("by_proposal",["proposalId"]),
  active_exchange_checkout_attempts: defineTable({proposalId:v.id("active_exchange_proposals"),bookingId:v.id("bookings"),accountId:v.id("accounts"),consentId:v.id("active_exchange_settlement_consents"),quoteSnapshot:v.string(),amountPence:v.number(),managerRequestId:v.string(),managerFingerprint:v.string(),bookingRevision:v.number(),email:v.string(),expiresAt:v.number(),createdAt:v.number(),state:v.union(v.literal("prepared"),v.literal("creating"),v.literal("created"),v.literal("paid"),v.literal("unpaid_terminal")),settlementDecision:v.optional(v.union(v.literal("apply"),v.literal("compensate"))),compensationFenceReceipt:v.optional(v.string()),compensationHandoverReview:v.optional(v.boolean()),compensationRefund:v.optional(v.object({paymentIntentId:v.string(),amountPence:v.number(),attemptedAt:v.number(),stripeRefundId:v.optional(v.string()),approvalRequestId:v.optional(v.string()),approvalUrl:v.optional(v.string()),status:v.union(v.literal("unknown"),v.literal("awaiting_approval"),v.literal("pending"),v.literal("succeeded"),v.literal("failed"))})),startedAt:v.optional(v.number()),sessionId:v.optional(v.string()),url:v.optional(v.string()),paymentIntentId:v.optional(v.string()),paidObservedAt:v.optional(v.number()),revenueEvidenceRetry:v.optional(v.object({attempts:v.number(),state:v.union(v.literal("pending"),v.literal("complete"),v.literal("exhausted"))})),terminalReason:v.optional(v.union(v.literal("expired"),v.literal("failed"))),terminalObservedAt:v.optional(v.number())}).index("by_proposal",["proposalId"]).index("by_payment_intent",["paymentIntentId"]),
  active_exchange_settlement_operations: defineTable({proposalId:v.id("active_exchange_proposals"),bookingId:v.id("bookings"),consentId:v.id("active_exchange_settlement_consents"),mappingId:v.id("active_exchange_stock_mappings"),localClaimId:v.id("active_exchange_local_claims"),managerOperationId:v.id("active_exchange_manager_operations"),checkoutAttemptId:v.optional(v.id("active_exchange_checkout_attempts")),paymentSessionId:v.optional(v.string()),paymentIntentId:v.optional(v.string()),accountingPlanSnapshot:v.optional(v.string()),appliedBookingRevision:v.optional(v.number()),appliedAt:v.optional(v.number()),managerConversionReceipt:v.optional(v.string()),fullHandoverReceipt:v.optional(v.string()),quoteSnapshot:v.string(),deltaPence:v.number(),restoredPence:v.number(),bookingRevision:v.number(),handoverReceipt:v.string(),state:v.union(v.literal("prepared"),v.literal("applied")),createdAt:v.number()}).index("by_proposal",["proposalId"]),
  active_exchange_downgrade_adjustment_receipts: defineTable({operationId:v.id("active_exchange_downgrade_operations"),proposalId:v.id("active_exchange_proposals"),bookingId:v.id("bookings"),accountId:v.id("accounts"),refundId:v.id("rental_refunds"),issuedAt:v.number(),currency:v.literal("GBP"),cardRefundPence:v.number(),originalInvoiceNumber:v.string(),documentNumber:v.string(),oldTitle:v.string(),newTitle:v.string(),quantity:v.number(),oldLineTotalPence:v.number(),newLineTotalPence:v.number(),managerConversionReceipt:v.string(),emailState:v.union(v.literal("pending"),v.literal("sent")),lastAttemptAt:v.optional(v.number()),sentAt:v.optional(v.number())}).index("by_operation",["operationId"]).index("by_email_state_attempt",["emailState","lastAttemptAt"]),
  active_exchange_adjustment_receipts: defineTable({proposalId:v.id("active_exchange_proposals"),settlementId:v.id("active_exchange_settlement_operations"),bookingId:v.id("bookings"),accountId:v.id("accounts"),issuedAt:v.number(),currency:v.literal("GBP"),cardChargePence:v.number(),originalInvoiceNumber:v.string(),documentNumber:v.string(),oldTitle:v.string(),newTitle:v.string(),quantity:v.number(),oldLineTotalPence:v.number(),newLineTotalPence:v.number(),managerConversionReceipt:v.string(),emailState:v.optional(v.union(v.literal("pending"),v.literal("sent"))),lastAttemptAt:v.optional(v.number()),sentAt:v.optional(v.number())}).index("by_proposal",["proposalId"]).index("by_email_state_attempt",["emailState","lastAttemptAt"]),
  active_exchange_manager_operations: defineTable({proposalId:v.id("active_exchange_proposals"),bookingId:v.id("bookings"),mappingId:v.id("active_exchange_stock_mappings"),localClaimId:v.id("active_exchange_local_claims"),state:v.union(v.literal("evidence"),v.literal("acquire"),v.literal("confirmed"),v.literal("review")),handoverState:v.optional(v.union(v.literal("pending"),v.literal("confirmed"),v.literal("review"))),handoverReceipt:v.optional(v.string()),attestationIds:v.optional(v.array(v.string())),fingerprint:v.optional(v.string()),leaseToken:v.optional(v.string()),leaseUntil:v.optional(v.number()),attempts:v.number(),createdAt:v.number(),updatedAt:v.number()}).index("by_proposal",["proposalId"]),

  rental_item_swaps: defineTable({
    bookingId:v.id("bookings"),accountId:v.id("accounts"),requestId:v.string(),
    linkedChangeRequestId:v.optional(v.string()),
    replacementIdentity:v.optional(v.object({version:v.literal(1),lines:v.array(v.object({lineIndex:v.number(),lineInstanceId:v.string()}))})),
    baseSnapshot:v.string(),quoteSnapshot:v.string(),lineIndex:v.number(),oldListingId:v.id("listings"),newListingId:v.id("listings"),
    oldLine:v.any(),newLine:v.any(),changes:v.optional(v.array(v.object({lineIndex:v.number(),action:v.optional(v.union(v.literal("replace"),v.literal("remove"))),oldListingId:v.id("listings"),newListingId:v.id("listings"),oldLine:v.any(),newLine:v.any()}))),quote:v.any(),status:v.union(v.literal("awaiting_acceptance"),v.literal("accepted"),v.literal("awaiting_payment"),v.literal("refund_pending"),v.literal("refund_compensating"),v.literal("review"),v.literal("applied"),v.literal("refunded"),v.literal("withdrawn"),v.literal("declined"),v.literal("expired")),
    createdAt:v.number(),updatedAt:v.number(),expiresAt:v.number(),acceptedAt:v.optional(v.number()),acceptanceText:v.optional(v.string()),acceptedEmail:v.optional(v.string()),creditOptIn:v.optional(v.boolean()),creditReservationId:v.optional(v.id("rental_credit_reservations")),creditAppliedPence:v.optional(v.number()),cardDuePence:v.optional(v.number()),
    sessionId:v.optional(v.string()),paymentUrl:v.optional(v.string()),paymentIntentId:v.optional(v.string()),paymentConfirmedAt:v.optional(v.number()),paymentSessionState:v.optional(v.union(v.literal("not_started"),v.literal("creating"),v.literal("created"),v.literal("closed"))),paymentSessionCreateStartedAt:v.optional(v.number()),expiredSessionEvidence:v.optional(v.object({sessionId:v.string(),status:v.literal("expired"),paymentStatus:v.literal("unpaid"),checkedAt:v.number(),expiresAt:v.number()})),asyncPaymentFailureAt:v.optional(v.number()),asyncPaymentFailureResolvedAt:v.optional(v.number()),asyncPaymentFailureEvidence:v.optional(v.object({sessionId:v.string(),sessionStatus:v.literal("complete"),paymentStatus:v.literal("unpaid"),paymentIntentId:v.string(),paymentIntentStatus:v.literal("canceled"),amountPence:v.number(),amountReceivedPence:v.literal(0),currency:v.literal("gbp"),checkedAt:v.number()})),settlementPlan:v.optional(v.any()),refundJobId:v.optional(v.id("rental_refunds")),stockAppliedAt:v.optional(v.number()),creditsRestoredAt:v.optional(v.number()),compensationStartedAt:v.optional(v.number()),compensationReason:v.optional(v.string()),compensationReceipt:v.optional(depositReturnReceipt),reconcileAfter:v.optional(v.number()),reconcileAttempts:v.optional(v.number()),reconcileError:v.optional(v.string()),
  }).index("by_booking",["bookingId"]).index("by_booking_status",["bookingId","status"]).index("by_booking_account",["bookingId","accountId"]).index("by_request",["bookingId","requestId"]).index("by_linked_request_status",["bookingId","linkedChangeRequestId","status"]).index("by_payment_intent",["paymentIntentId"]).index("by_status_due",["status","reconcileAfter"]).index("by_status_error_due",["status","reconcileError","reconcileAfter"]),

  rental_schedule_audits: defineTable({
    bookingId: v.id("bookings"), operationId: v.optional(v.string()),
    requestId: v.optional(v.string()),
    kind: v.optional(v.union(v.literal("dates"), v.literal("pickup"), v.literal("return"))),
    actor: v.union(v.literal("admin_shared_credential"), v.literal("admin_session"), v.literal("legacy_approval"), v.literal("unknown_legacy")),
    actorDigest: v.optional(v.string()),
    previous: v.array(v.object({ listingId: v.id("listings"), lineInstanceId: v.optional(v.string()), qty: v.optional(v.number()), start: v.number(), end: v.number(), pickupTime: v.optional(v.union(v.string(), v.null())), returnTime: v.optional(v.union(v.string(), v.null())) })),
    next: v.array(v.object({ listingId: v.id("listings"), lineInstanceId: v.optional(v.string()), qty: v.optional(v.number()), start: v.number(), end: v.number(), pickupTime: v.optional(v.union(v.string(), v.null())), returnTime: v.optional(v.union(v.string(), v.null())) })),
    createdAt: v.number(),
  }).index("by_booking_created", ["bookingId", "createdAt"]),

  rental_date_stock_transfers: defineTable({
    bookingId:v.id("bookings"), operationId:v.string(), requestKey:v.string(), sourceRevision:v.number(), targetRevision:v.number(),
    scheduleAuditActor:v.optional(v.union(v.literal("admin_shared_credential"),v.literal("admin_session"),v.literal("legacy_approval"))),
    scheduleAuditActorDigest:v.optional(v.string()),
    sourceSnapshot:v.string(), sourceLineItemsJson:v.string(), sourceReservationsJson:v.string(), targetLineItemsJson:v.string(), targetBookingJson:v.string(), changeOperationKey:v.optional(v.string()), reason:v.string(),
    targetStart:v.number(), targetEnd:v.number(), allocationMode:v.union(v.literal("legacy"),v.literal("precise"),v.literal("day")),
    oldWindows:v.array(v.object({itemId:v.string(),start:v.number(),end:v.number(),quantity:v.number()})),
    newWindows:v.array(v.object({itemId:v.string(),start:v.number(),end:v.number(),quantity:v.number()})),
    localOldWindows:v.array(v.object({itemId:v.string(),start:v.number(),end:v.number(),quantity:v.number()})),
    localNewWindows:v.array(v.object({itemId:v.string(),start:v.number(),end:v.number(),quantity:v.number()})),
    deltaWindows:v.array(v.object({itemId:v.string(),start:v.number(),end:v.number(),quantity:v.number()})),
    targetReservationRows:v.array(v.object({inventoryUnitId:v.id("inventory_units"),listingId:v.id("listings"),lineInstanceId:v.optional(v.string()),start:v.number(),end:v.number(),endExclusive:v.optional(v.boolean()),stockWindowVersion:v.optional(v.number()),turnaroundBufferMinutes:v.optional(v.number()),qty:v.number(),status:v.union(v.literal("hold"),v.literal("confirmed"))})),
    status:v.union(v.literal("pending_prepare"),v.literal("preparing"),v.literal("prepared"),v.literal("applying"),v.literal("commit_pending"),v.literal("committing"),v.literal("aborting"),v.literal("review"),v.literal("committed"),v.literal("aborted")),
    phase:v.union(v.literal("prepare"),v.literal("commit"),v.literal("abort")),
    receipt:v.optional(v.object({version:v.union(v.literal(1),v.literal(2),v.literal(3),v.literal(4)),managerSourceRevision:v.optional(v.number()),state:v.union(v.literal("prepared"),v.literal("committed"),v.literal("aborted")),operationId:v.string(),sourceRevision:v.number(),bookingRevision:v.number(),oldFingerprint:v.string(),newFingerprint:v.string(),paidClaimFingerprint:v.optional(v.string())})),
    safeError:v.optional(v.union(v.literal("manager_conflict"),v.literal("manager_unavailable"),v.literal("manager_not_prepared"),v.literal("manager_terminal"),v.literal("receipt_mismatch"),v.literal("source_changed"),v.literal("stock_hold_missing"),v.literal("verification_expired"),v.literal("stale_snapshot"),v.literal("transport_error"))),
    paidDateRecovery:v.optional(v.object({managerSourceRevision:v.number(),sourceClaimFingerprint:v.string()})),
    changeRequestId:v.optional(v.id("rental_change_requests")), legacyRequestId:v.optional(v.id("booking_change_requests")), paidDiditDateCorrection:v.optional(v.boolean()), checkoutClaimSnapshot:v.optional(v.string()), sourcePaidEvidence:v.optional(v.string()),
    activeReturn:v.optional(v.object({custodySnapshot:v.string(),updates:v.array(v.object({id:v.id("reservations"),start:v.number(),end:v.number(),turnaroundBufferMinutes:v.optional(v.number())}))})),
    handover:v.optional(v.object({ requestId:v.string(), fingerprint:v.string(), kind:v.union(v.literal("pickup"),v.literal("return")), time:v.string(),
      lineIndexes:v.array(v.number()), detail:v.string(), pickupTime:v.optional(v.string()), returnTime:v.optional(v.string()), legacyPickup:v.optional(v.boolean()) })),
    attempts:v.number(), dueAt:v.number(), leaseToken:v.optional(v.string()), leaseUntil:v.optional(v.number()), lastAttemptAt:v.optional(v.number()),
    createdAt:v.number(), updatedAt:v.number(), completedAt:v.optional(v.number()),
  }).index("by_operation_id",["operationId"]).index("by_booking_created",["bookingId","createdAt"]).index("by_booking_request_key",["bookingId","requestKey"]).index("by_status_due",["status","dueAt"]),

  rental_swap_adjustment_receipts: defineTable({
    swapId:v.id("rental_item_swaps"),bookingId:v.id("bookings"),accountId:v.id("accounts"),recipientEmail:v.optional(v.string()),
    documentType:v.optional(v.union(v.literal("supplementary_invoice"),v.literal("credit_note"),v.literal("account_adjustment"))),documentNumber:v.optional(v.string()),
    originalInvoiceNumber:v.optional(v.string()),issuedAt:v.number(),currency:v.literal("GBP"),
    changes:v.array(v.object({lineIndex:v.number(),oldTitle:v.string(),newTitle:v.string(),oldQty:v.number(),newQty:v.number(),oldLineTotalPence:v.number(),newLineTotalPence:v.number()})),
    cardChargePence:v.number(),cardRefundPence:v.number(),accountCreditRestoredPence:v.number(),accountCreditAppliedPence:v.optional(v.number()),requiresStockAck:v.boolean(),
    emailState:v.union(v.literal("pending"),v.literal("sent")),lastAttemptAt:v.number(),sentAt:v.optional(v.number()),
  }).index("by_swap",["swapId"]).index("by_email_state_attempt",["emailState","lastAttemptAt"]),

  booking_stock_claims: defineTable({
    bookingId:v.id("bookings"),sessionId:v.string(),paymentIntentId:v.optional(v.string()),items:v.array(v.object({itemId:v.string(),start:v.number(),returnAt:v.number(),quantity:v.number()})),
    state:v.union(v.literal("acquiring"),v.literal("prepared"),v.literal("executing"),v.literal("executed"),v.literal("applied"),v.literal("review")),
    managerRequestId:v.optional(v.string()),fingerprint:v.optional(v.string()),leaseToken:v.optional(v.string()),leaseUntil:v.optional(v.number()),
    reviewPendingPhase:v.optional(v.union(v.literal("acquiring"),v.literal("executing"))),reviewRemoteState:v.optional(v.union(v.literal("prepared"),v.literal("execution_started"))),
    bookingRevision:v.optional(v.number()),appliedAt:v.optional(v.number()),acknowledgedAt:v.optional(v.number()),
    windows:v.optional(v.array(v.object({reservationId:v.id("reservations"),inventoryUnitId:v.id("inventory_units"),managerItemId:v.string(),start:v.number(),end:v.number(),quantity:v.number(),endExclusive:v.boolean(),turnaroundBufferMinutes:v.number()}))),
    attempts:v.number(),retryAt:v.optional(v.number()),createdAt:v.number(),updatedAt:v.number(),
  }).index("by_booking",["bookingId"]).index("by_payment_intent",["paymentIntentId"]).index("by_state_due",["state","retryAt"]),

  swap_stock_operations: defineTable({
    swapId:v.id("rental_item_swaps"), operation:v.union(v.literal("acquire"),v.literal("beginExecution"),v.literal("releasePrepared"),v.literal("releaseCompensated")),
    request:v.any(), state:v.union(v.literal("pending"),v.literal("confirmed"),v.literal("capacity_conflict"),v.literal("review")),
    receipt:v.optional(v.any()), leaseToken:v.optional(v.string()), leaseUntil:v.optional(v.number()), reconcileAfter:v.optional(v.number()), reconcileAttempts:v.optional(v.number()), reconcileError:v.optional(v.string()), createdAt:v.number(), updatedAt:v.number(),
  }).index("by_swap_operation",["swapId","operation"]).index("by_state_due",["state","reconcileAfter"]),

  swap_stock_applied_receipts: defineTable({
    swapId:v.id("rental_item_swaps"),bookingId:v.id("bookings"),bookingRevision:v.number(),managerRequestId:v.string(),fingerprint:v.string(),executionKey:v.string(),appliedAt:v.number(),deliveryState:v.optional(v.union(v.literal("pending"),v.literal("acknowledged"))),acknowledgedAt:v.optional(v.number()),
    windows:v.array(v.object({reservationId:v.id("reservations"),inventoryUnitId:v.id("inventory_units"),managerItemId:v.optional(v.string()),start:v.number(),end:v.number(),quantity:v.number(),endExclusive:v.optional(v.boolean()),turnaroundBufferMinutes:v.optional(v.number())})),
    auditDueAt:v.optional(v.number()),auditInitializedAt:v.optional(v.number()),auditLeaseToken:v.optional(v.string()),auditLeaseUntil:v.optional(v.number()),auditRevision:v.optional(v.number()),auditIdentity:v.optional(v.string()),auditAttempts:v.optional(v.number()),confirmationSentAt:v.optional(v.number()),stockRisk:v.optional(v.boolean()),
  }).index("by_swap",["swapId"]).index("by_booking_revision",["bookingId","bookingRevision"]).index("by_booking_delivery",["bookingId","deliveryState","bookingRevision"]).index("by_booking_stock_risk",["bookingId","stockRisk"]).index("by_audit_due",["auditDueAt"]).index("by_delivery_state",["deliveryState"]),

  swap_stock_audit_backfill: defineTable({key:v.string(),cursor:v.union(v.string(),v.null()),complete:v.boolean(),updatedAt:v.number()}).index("by_key",["key"]),

  telegram_extension_reviews: defineTable({
    token: v.string(), requestId: v.id("booking_change_requests"), snapshot: v.string(),
    botId: v.string(), chatId: v.string(), text: v.string(), messageId: v.optional(v.number()), createdAt: v.number(),
  }).index("by_token", ["token"]).index("by_request", ["requestId"]),

  duplicate_checkout_refunds: defineTable({
    bookingId:v.id("bookings"), sessionId:v.string(), paymentIntentId:v.string(), amountPence:v.number(),
    customerId:v.string(), livemode:v.boolean(), sessionMode:v.union(v.literal("payment"),v.literal("subscription")),
    recoveryAttempts:v.optional(v.number()), recoveryLeaseUntil:v.optional(v.number()),
    attemptedAt:v.number(), status:v.union(v.literal("unknown"),v.literal("awaiting_approval"),v.literal("pending"),v.literal("succeeded"),v.literal("failed")),
    stripeRefundId:v.optional(v.string()), approvalRequestId:v.optional(v.string()), approvalUrl:v.optional(v.string()),
  }).index("by_session",["sessionId"]).index("by_payment",["paymentIntentId"]),
  booking_change_requests: defineTable({
    bookingId: v.id("bookings"),
    accountId: v.id("accounts"),
    type: v.union(v.literal("reschedule"), v.literal("extend")),
    // which line items the change targets (empty/undefined = whole booking). Other items unchanged.
    lineItemIndexes: v.optional(v.array(v.number())),
    requestedStart: v.optional(v.number()), // reschedule
    requestedEnd: v.optional(v.number()), // reschedule
    extraDays: v.optional(v.number()), // extend
    note: v.optional(v.string()),
    status: v.union(
      v.literal("pending"), // awaiting admin
      v.literal("approved"), // reschedule applied directly
      v.literal("awaiting_payment"), // extend — pay-link issued
      v.literal("declined"),
      v.literal("applied"), // extend paid + applied
      v.literal("expired"),
      v.literal("withdrawn"),
      v.literal("refund_pending"),
      v.literal("refunded"),
    ),
    requestKey:v.optional(v.string()),
    baseLines:v.optional(v.string()),
    requestedReturnTime:v.optional(v.string()),
    approvedReturnTime:v.optional(v.string()),
    quoteItems:v.optional(v.array(v.object({lineIndex:v.number(),listingId:v.id("listings"),title:v.string(),start:v.number(),end:v.number(),qty:v.number(),dailyRate:v.number(),lineTotal:v.number()}))),
    adminLateTerms:v.optional(v.object({lateDays:v.number(),targetEnd:v.number(),requestedReturnTime:v.string(),manualRates:v.array(v.object({lineIndex:v.number(),dailyPence:v.number(),confirmed:v.literal(true)})),customFee:v.optional(v.object({description:v.string(),amountPence:v.number()})),entries:v.array(v.object({lineIndex:v.number(),listingId:v.id("listings"),title:v.string(),qty:v.number(),coveredEnd:v.number(),coveredTime:v.string(),targetEnd:v.number(),extensionDays:v.number(),lateDailyPence:v.number(),lateRateSource:v.union(v.literal("manual"),v.literal("booking")),latePence:v.number(),extensionPence:v.number(),weekendSavingPence:v.number()})),latePence:v.number(),extensionPence:v.number(),discountPence:v.number(),totalPence:v.number(),quoteFingerprint:v.string()})),
    adminLateAcceptedAt:v.optional(v.number()),
    adminLateAcceptedFingerprint:v.optional(v.string()),
    benefitKind:v.optional(v.string()),
    benefitLabel:v.optional(v.string()),
    benefitSaving:v.optional(v.number()),
    approvedAt:v.optional(v.number()),
    approvalReason:v.optional(v.string()),
    sessionCreateTrackingVersion:v.optional(v.literal(1)),
    sessionCreateAttemptAt:v.optional(v.number()),
    sessionDiscoveryAttentionAt:v.optional(v.number()),
    managerExtensionStock: v.optional(v.object({
      sourceRevision: v.number(), fundingSnapshot: v.string(), requestJson: v.string(),
      fingerprint: v.optional(v.string()), sessionId: v.optional(v.string()),
      settlementJson: v.optional(v.string()), acknowledgedAt: v.optional(v.number()),
    })),
    expiresAt:v.optional(v.number()),
    paymentIntentId:v.optional(v.string()),
    refundId:v.optional(v.string()),
    refundEvidence:v.optional(v.object({refundId:v.string(),paymentIntentId:v.string(),amountPence:v.number(),currency:v.literal("gbp"),status:v.literal("succeeded")})),
    refundCreateAttemptAt:v.optional(v.number()),
    refundCreatePaymentIntentId:v.optional(v.string()),
    refundExpectedPence:v.optional(v.number()),
    refundCreateExactAmount:v.optional(v.boolean()),
    refundCreateTrackingVersion:v.optional(v.number()),
    paidSettlementReviewAt:v.optional(v.number()),
    stockConflictNotifiedAt:v.optional(v.number()),
    priceDelta: v.optional(v.number()),
    stripePaymentLinkId: v.optional(v.string()),
    paymentLinkUrl: v.optional(v.string()),
    ownershipInvalidatedAt: v.optional(v.number()),
    invalidatedDiscoveryAttempts: v.optional(v.number()),
    invalidatedDiscoveryAttention: v.optional(v.boolean()),
    invalidatedDiscoveryGeneration: v.optional(v.number()),
    invalidatedDiscoveryCursor: v.optional(v.string()),
    invalidatedDiscoveryCandidate: v.optional(v.string()),
    invalidatedDiscoveryLeaseUntil: v.optional(v.number()),
    invalidatedDiscoveryClaim: v.optional(v.number()),
    useAccountCredit:v.optional(v.boolean()),creditReservationId:v.optional(v.id("rental_credit_reservations")),creditAppliedPence:v.optional(v.number()),cardDuePence:v.optional(v.number()),cardPaidPence:v.optional(v.number()),
    paidAt: v.optional(v.number()),
    settlementKind: v.optional(v.union(v.literal("stripe"), v.literal("approved_zero"),v.literal("account_credit"))),
    settledAt: v.optional(v.number()),
    supplementalInvoice:v.optional(v.object({
      bookingId:v.string(),extensionId:v.string(),number:v.string(),issuedAt:v.number(),originalInvoiceNumber:v.optional(v.string()),currency:v.literal("GBP"),
      customerName:v.optional(v.string()),customerEmail:v.optional(v.string()),billingAddress:v.optional(v.string()),
      lines:v.array(v.object({title:v.string(),qty:v.number(),start:v.number(),end:v.number(),amountPence:v.number()})),
      totalDuePence:v.number(),cardPaidPence:v.number(),accountCreditAppliedPence:v.number(),securityAuthorizationPence:v.number(),
      securityAuthorizationStatus:v.string(),
      paymentIntentId:v.optional(v.string()),sessionId:v.optional(v.string()),
    })),
    createdAt: v.number(),
    resolvedAt: v.optional(v.number()),
  })
    .index("by_booking", ["bookingId"])
    .index("by_booking_type_status", ["bookingId", "type", "status"])
    .index("by_type_status", ["type", "status"])
    .index("by_type_status_expiry", ["type", "status", "expiresAt"])
    .index("by_booking_requestKey", ["bookingId", "requestKey"])
    .index("by_payment_intent", ["paymentIntentId"])
    .index("by_refund_create_intent", ["refundCreatePaymentIntentId"])
    .index("by_status", ["status"])
    .index("by_status_expiry", ["status", "expiresAt"]),

  chat_attachment_attempts: defineTable({
    accountId: v.id("accounts"),
    bookingId: v.optional(v.id("bookings")),
    admin: v.boolean(),
    requestKey: v.string(),
    marker: v.string(),
    createdAt: v.number(),
    recentAttemptTimes: v.optional(v.array(v.number())),
    status: v.union(v.literal("pending"), v.literal("scanned"), v.literal("published"), v.literal("failed"), v.literal("removed")),
    sha256: v.optional(v.string()),
    contentType: v.optional(v.string()),
    size: v.optional(v.number()),
    engine: v.optional(v.string()),
    pdfPolicy: v.optional(v.literal("static-pdf-v1")),
    signatureVersion: v.optional(v.string()),
    signatureUpdatedAt: v.optional(v.number()),
    storageId: v.optional(v.id("_storage")),
    messageId: v.optional(v.id("messages")),
    name: v.optional(v.string()),
    retentionHoldReason: v.optional(v.string()),
    retentionHoldRevision: v.optional(v.number()),
    retentionNeedsReview: v.optional(v.boolean()),
    removedAt: v.optional(v.number()),
  }).index("by_account_created", ["accountId", "createdAt"]).index("by_booking_created", ["bookingId", "createdAt"]).index("by_marker", ["marker"]).index("by_scope_request", ["accountId", "bookingId", "admin", "requestKey"]).index("by_status_created", ["status", "createdAt"]),

  chat_attachment_sweep: defineTable({ key: v.string(), watermark: v.number(), cutoff: v.optional(v.number()), cursor: v.optional(v.string()) }).index("by_key", ["key"]),
  chat_scanner_monitor: defineTable({ key: v.string(), generation: v.number(), leaseUntil: v.number(), failures: v.number(), incident: v.optional(v.number()), recovered: v.optional(v.number()), healthy: v.optional(v.boolean()), pdfFailures: v.optional(v.number()), pdfIncident: v.optional(v.number()), pdfRecovered: v.optional(v.number()), pdfHealthy: v.optional(v.boolean()), checkedAt: v.optional(v.number()) }).index("by_key", ["key"]),
  chat_attachment_retention_sweep: defineTable({key:v.string(),cursor:v.optional(v.string()),completedAt:v.optional(v.number()),updatedAt:v.number()}).index("by_key",["key"]),
  chat_attachment_actions: defineTable({attachmentId:v.id("chat_attachment_attempts"),accountId:v.id("accounts"),bookingId:v.optional(v.id("bookings")),action:v.union(v.literal("hold_added"),v.literal("hold_removed"),v.literal("removed"),v.literal("retention_removed")),reason:v.string(),at:v.number(),purgeAfter:v.optional(v.number())}).index("by_attachment",["attachmentId"]).index("by_at",["at"]).index("by_purge_after",["purgeAfter"]),

  // ── Rental-chat escalation state (Phase 4: Gaffer AI + human handoff) ──
  gaffer_alert_jobs: defineTable({
    accountId:v.id("accounts"),bookingId:v.optional(v.id("bookings")),renterMessageId:v.id("messages"),botMessageId:v.id("messages"),generation:v.number(),dueAt:v.number(),checkAt:v.optional(v.number()),completedAt:v.optional(v.number()),attempts:v.number(),scheduledId:v.optional(v.id("_scheduled_functions")),state:v.union(v.literal("pending"),v.literal("notified"),v.literal("skipped"),v.literal("review")),
  }).index("by_state_check",["state","checkAt"]).index("by_state_completed",["state","completedAt"]).index("by_bot_message",["botMessageId"]),
  chat_threads: defineTable({
    accountId: v.id("accounts"),
    bookingId: v.optional(v.id("bookings")),
    firstRenterMessageId: v.optional(v.id("messages")),
    notificationPromptMessageId: v.optional(v.id("messages")),
    unreadOwner: v.optional(v.number()),
    unreadRenter: v.optional(v.number()),
    ownerReadAt: v.optional(v.number()),
    renterReadAt: v.optional(v.number()),
    renterActiveAt: v.optional(v.number()), // last heartbeat from an open, visible website chat
    renterChatNudgedAt: v.optional(v.number()), // last unread-reply email nudge
    ownerReadCreationTime: v.optional(v.number()),
    renterReadCreationTime: v.optional(v.number()),
    lastMessage: v.optional(v.string()),
    lastSender: v.optional(v.string()),
    gafferReplyTo: v.optional(v.id("messages")),
    gafferGeneration: v.optional(v.number()),
    gafferProviderFailureFirstMessageId: v.optional(v.id("messages")),
    gafferProviderFailureAlerted: v.optional(v.boolean()),
    gafferSelection: v.optional(v.object({
      revision: v.number(),
      lines: v.array(v.object({ listingId: v.id("listings"), messageId: v.id("messages"), qty: v.number(), start: v.number(), end: v.number(), pickupTime: v.string(), returnTime: v.string() })),
    })),
    escalated: v.boolean(), // true → a human is handling it; Gaffer stops auto-replying
    escalatedAt: v.optional(v.number()),
    lastHumanActivityAt: v.optional(v.number()),
    gafferResumeRecoveryAt: v.optional(v.number()),
    gafferResumeRecoveryAttempts: v.optional(v.number()),
    gafferResumeSuspendedGeneration: v.optional(v.number()),
    tgMessageId: v.optional(v.number()), // the Telegram alert msg id (admin replies to it → thread)
    tgChatId: v.optional(v.string()),
    closedAt: v.optional(v.number()),
    expiredSupportAttachmentsThroughAt: v.optional(v.number()),
    caseArchivedAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_account", ["accountId"])
    .index("by_escalated_resume_recovery", ["escalated", "gafferResumeRecoveryAt"])
    .index("by_account_unread_owner", ["accountId", "unreadOwner"])
    .index("by_tgMessageId", ["tgMessageId"])
    .index("by_tg_chat_message", ["tgChatId", "tgMessageId"])
    .index("by_account_booking", ["accountId", "bookingId"])
    .index("by_account_updated", ["accountId", "updatedAt"])
    .index("by_booking_updated", ["bookingId", "updatedAt"])
    .index("by_support_open_updated", ["bookingId", "closedAt", "updatedAt"])
    .index("by_updated", ["updatedAt"]),

  // Fixed-window API rate limiting (per IP + bucket) for the public endpoints.
  rate_limits: defineTable({
    key: v.string(),
    windowStart: v.number(),
    count: v.number(),
  }).index("by_key", ["key"]),

  // Audit trail for owner/admin passcode checks (mutation call sites only — Convex
  // queries can't write, so read-side checks aren't logged here).
  admin_audit_log: defineTable({
    at: v.number(),
    success: v.boolean(),
    limited: v.boolean(),
    fn: v.string(),
    entityId: v.optional(v.string()),
    reason: v.optional(v.string()),
  }).index("by_at", ["at"]),

  admin_sessions_v2: defineTable({
    tokenDigest: v.string(),
    principalId: v.string(),
    scopes: v.array(v.string()),
    createdAt: v.number(),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
  }).index("by_token_digest", ["tokenDigest"]).index("by_expiry", ["expiresAt"]),

  admin_login_attempt_windows_v2: defineTable({
    clientDigest: v.string(),
    windowStart: v.number(),
    expiresAt: v.number(),
    count: v.number(),
  }).index("by_client_digest", ["clientDigest"]).index("by_expiry", ["expiresAt"]),

  admin_login_attestation_nonces_v2: defineTable({
    nonceDigest: v.string(),
    expiresAt: v.number(),
  }).index("by_nonce_digest", ["nonceDigest"]).index("by_expiry", ["expiresAt"]),

  // Every fetch of /api/swml/inbound by SignalWire, recorded so the inbound
  // phone path is observable without Vercel log access: a row here proves
  // SignalWire ran the call script, and its absence proves it never did.
  swml_hits: defineTable({
    at: v.number(),
    method: v.string(),
    ip: v.optional(v.string()),
    ua: v.optional(v.string()),
    detail: v.optional(v.string()), // JSON blob: query params + POST body
  }).index("by_at", ["at"]),

  // Written follow-ups Gaffer promised on a voice call.
  //
  // A call leaves the customer nothing to refer back to, so anything that needs
  // chasing has to land somewhere durable. `replyKey` is the thread handle: it
  // goes out in the reply-to address, and inbound replies are matched back on it
  // so an email answer continues the same conversation instead of arriving as an
  // orphan in the owner's inbox.
  chat_reply_nudges: defineTable({ accountId: v.id("accounts"), bookingId: v.optional(v.id("bookings")), messageId: v.id("messages"), state: v.union(v.literal("queued"), v.literal("sent"), v.literal("skipped"), v.literal("failed")), createdAt: v.number(), finishedAt: v.optional(v.number()) })
    .index("by_message", ["messageId"]).index("by_account", ["accountId"]),
  chat_detail_cards: defineTable({ accountId: v.id("accounts"), bookingId: v.optional(v.id("bookings")), requestId: v.string(), name: v.string(), email: v.string(), phone: v.optional(v.string()), shootDates: v.optional(v.string()), notes: v.optional(v.string()), storageId: v.optional(v.id("_storage")), fileName: v.optional(v.string()), contentType: v.optional(v.string()), size: v.optional(v.number()), createdAt: v.number(), messageId: v.optional(v.id("messages")) })
    .index("by_account", ["accountId"]).index("by_account_request", ["accountId", "requestId"]),
  /** Shared internal Gaffer customer memory (see convex/customerMemory.ts). */
  customer_profiles: defineTable(customerProfileFields).index("by_account", ["accountId"]).index("by_email", ["email"]),
  email_threads: defineTable({
    email: v.string(),
    bookingId: v.optional(v.id("bookings")),
    name: v.optional(v.string()),
    subject: v.string(),
    replyKey: v.optional(v.string()),
    accountId: v.optional(v.id("accounts")),
    verifiedRenterEmail: v.optional(v.string()),
    accountOwnershipProof: v.optional(v.object({ accountId: v.id("accounts"), email: v.string(), verifiedAt: v.number() })),
    status: v.union(v.literal("open"), v.literal("human_requested"), v.literal("closed")),
    createdAt: v.number(),
    updatedAt: v.number(),
    lastAt: v.number(),
    lastDirection: v.union(v.literal("in"), v.literal("out")),
    lastText: v.string(),
    lastInboundMessageId: v.optional(v.id("email_messages")),
    latestInboundMessageId: v.optional(v.id("email_messages")),
    unreadOwner: v.number(),
    humanNotifiedAt: v.optional(v.number()),
    humanNotifiedMessageId: v.optional(v.id("email_messages")),
    quarantineReason: v.optional(v.string()),
  })
    .index("by_email_updated", ["email", "updatedAt"])
    .index("by_unread_updated", ["unreadOwner", "updatedAt"])
    .index("by_email_unread_updated", ["email", "unreadOwner", "updatedAt"])
    .index("by_reply_key", ["replyKey"])
    .index("by_account_updated", ["accountId", "updatedAt"])
    .index("by_account_booking_updated", ["accountId", "bookingId", "updatedAt"])
    .index("by_updated", ["updatedAt"]),
  email_messages: defineTable({
    ownerPlainTextVersion: v.optional(v.literal(1)),
    ownerGeneralChatLink: v.optional(v.boolean()),
    threadId: v.id("email_threads"),
    bookingId: v.optional(v.id("bookings")),
    direction: v.union(v.literal("in"), v.literal("out")),
    noAutoReply: v.optional(v.boolean()),
    chatSender: v.optional(v.union(v.literal("bot"), v.literal("owner"))),
    sender: v.string(),
    recipient: v.string(),
    subject: v.string(),
    text: v.string(),
    at: v.number(),
    providerReceivedAt: v.optional(v.number()),
    providerId: v.optional(v.string()),
    transport: v.optional(v.union(v.literal("resend"),v.literal("gmail"))),
    providerThreadId: v.optional(v.string()),
    resendEmailId: v.optional(v.string()),
    // Generic inbox emails fall back to a bounded Resend status poll when the
    // account has not wired the delivery webhooks. Rental transactional emails
    // use their separate delivery outbox poller and are excluded here.
    providerDeliveryCheckDueAt: v.optional(v.number()),
    providerDeliveryCheckStartedAt: v.optional(v.number()),
    providerDeliveryCheckGeneration: v.optional(v.number()),
    providerDeliveryCheckAttempts: v.optional(v.number()),
    gmailMessageId: v.optional(v.string()),
    gmailOwnerReplyAttempt: v.optional(v.id("gmail_send_attempts")),
    messageId: v.optional(v.string()),
    recipientDeliveryStatuses: v.optional(v.array(v.object({
      recipient: v.string(),
      status: v.union(
        v.literal("delivered"),
        v.literal("delivery_delayed"),
        v.literal("bounced"),
        v.literal("suppressed"),
        v.literal("failed"),
        v.literal("complained"),
      ),
      at: v.number(),
      eventId: v.string(),
      reason: v.optional(v.string()),
    }))),
    inReplyTo: v.optional(v.string()),
    references: v.optional(v.array(v.string())),
    replyCapabilityVerified: v.optional(v.boolean()),
    quarantineReason: v.optional(v.string()),
    state: v.union(v.literal("received"), v.literal("processing"), v.literal("replied"), v.literal("handoff"), v.literal("failed"), v.literal("sent"), v.literal("uncertain"), v.literal("superseded")),
    leaseUntil: v.optional(v.number()),
    automaticReplyClaimToken: v.optional(v.string()),
    automaticReplyResolvedInquiry: v.optional(v.boolean()),
    automaticReplyContextEvidence: v.optional(v.string()),
    automaticReplyHoursEvidence: v.optional(v.string()),
    automaticReplyRegenerations: v.optional(v.number()),
    followUpDispatchStartedAt: v.optional(v.union(v.number(), v.null())),
    profileMessageId: v.optional(v.id("messages")),
    replyToProviderId: v.optional(v.string()),
    humanRequested: v.boolean(),
    error: v.optional(v.string()),
  })
    .index("by_provider", ["providerId"])
    .index("by_resend_email_id", ["resendEmailId"])
    .index("by_gmail_message_id", ["gmailMessageId"])
    .index("by_gmail_owner_reply_attempt", ["gmailOwnerReplyAttempt"])
    .index("by_message_id", ["messageId"])
    .index("by_thread_at", ["threadId", "at"])
    .index("by_thread_direction_at", ["threadId", "direction", "at"])
    .index("by_thread_inbound_source", ["threadId", "direction", "providerReceivedAt"])
    .index("by_thread_state", ["threadId", "state"])
    .index("by_provider_delivery_check", ["direction", "state", "providerDeliveryCheckDueAt"])
    .index("by_reply_to_provider", ["replyToProviderId"]),
  // Only unmatched delivery events are buffered here. They can arrive before
  // the send action persists Resend's email ID; finalization links and deletes
  // the buffer rows in the same transaction. Matched events live on the email
  // message itself and retain the event ID per recipient for deduplication.
  email_delivery_events: defineTable({
    webhookEventId: v.string(),
    resendEmailId: v.string(),
    eventType: v.optional(v.union(
      v.literal("sent"),
      v.literal("delivered"),
      v.literal("delivery_delayed"),
      v.literal("bounced"),
      v.literal("suppressed"),
      v.literal("failed"),
      v.literal("complained"),
    )),
    recipients: v.array(v.string()),
    occurredAt: v.number(),
    messageId: v.optional(v.string()),
    reason: v.optional(v.string()),
  })
    .index("by_webhook_event_id", ["webhookEventId"])
    .index("by_resend_email_id", ["resendEmailId"]),
  gaffer_follow_ups: defineTable({
    at: v.number(),
    email: v.string(),
    name: v.optional(v.string()),
    subject: v.string(),
    body: v.string(),
    replyKey: v.string(),
    // set once the caller turns into a registered customer, so their email
    // thread and their in-app chat are the same conversation
    accountId: v.optional(v.id("accounts")),
    direction: v.string(), // "out" (Gaffer -> customer) | "in" (customer reply)
    handled: v.boolean(),
  })
    .index("by_replyKey", ["replyKey"])
    .index("by_email", ["email"])
    .index("by_at", ["at"]),

  // "Notify me when available" requests for booked-out gear.
  availability_waitlist: defineTable({
    email: v.string(),
    listingId: v.id("listings"),
    listingTitle: v.string(),
    slug: v.string(),
    start: v.number(),
    end: v.number(),
    createdAt: v.number(),
    notified: v.boolean(),
    accountId: v.optional(v.id("accounts")),
    cancelled: v.optional(v.boolean()),
    deliveredAt: v.optional(v.number()),
    leaseUntil: v.optional(v.number()),
    attempts: v.optional(v.number()),
    deliveryTransport: v.optional(v.union(v.literal("gmail"), v.literal("resend"))),
    firstSendRiskAt: v.optional(v.number()),
    firstRiskLease: v.optional(v.boolean()),
    deliveryReviewAt: v.optional(v.number()),
  }).index("by_notified", ["notified"]).index("by_email", ["email"]),

  kit_plans: defineTable({
    accountId: v.id("accounts"), title: v.string(),
    lines: v.array(v.object({ listingId: v.id("listings"), qty: v.number() })),
    start: v.optional(v.number()), end: v.optional(v.number()),
    shareKey: v.optional(v.string()), updatedAt: v.number(),
    createRequestId: v.optional(v.string()), createFingerprint: v.optional(v.string()),
  }).index("by_account", ["accountId"]).index("by_share", ["shareKey"]),
  checkout_recoveries: defineTable({
    accountId: v.optional(v.id("accounts")), guestEmail: v.optional(v.string()), guestSessionId: v.optional(v.string()), purgeAt: v.optional(v.number()),
    lines: v.array(v.object({ listingId: v.id("listings"), qty: v.number(), start: v.number(), end: v.number(),pickupTime:v.optional(v.string()),returnTime:v.optional(v.string()),offerType:v.optional(v.literal("checkout-accessory-v1")) })),
    consentAt: v.number(), updatedAt: v.number(), dueAt: v.number(), expiresAt: v.number(),
    state: v.union(v.literal("waiting"), v.literal("pending_confirmation"), v.literal("sent"), v.literal("stopped"), v.literal("ambiguous")),
    leaseUntil: v.optional(v.number()), attempts: v.number(), attemptStartedAt: v.optional(v.number()), dispatchStartedAt: v.optional(v.number()), deliveredAt: v.optional(v.number()),
    activityDuringDispatchAt: v.optional(v.number()),
    emailFollowupConsentAt: v.optional(v.number()),
    nudgeSentAt: v.optional(v.number()),
    // Transport is pinned for the lifecycle of each outbound reminder. Legacy
    // rows with prior attempts are lazily pinned to Resend before retrying.
    deliveryTransport: v.optional(v.union(v.literal("gmail"), v.literal("resend"))),
    guestConfirmationTransport: v.optional(v.union(v.literal("gmail"), v.literal("resend"))),
    guestConfirmationLeaseUntil: v.optional(v.number()), guestConfirmationDueAt: v.optional(v.number()), guestConfirmationAttempts: v.optional(v.number()), guestConfirmationStartedAt: v.optional(v.number()),
    guestConfirmationSentAt: v.optional(v.number()), guestConfirmationAmbiguousAt: v.optional(v.number()),
    consentRevision: v.optional(v.number()), basketRevision: v.optional(v.number()),
    followupStage: v.optional(v.union(v.literal("day_one"), v.literal("week_one"), v.literal("complete"))),
    bookingId: v.optional(v.id("bookings")),
  }).index("by_account", ["accountId"]).index("by_guest_email", ["guestEmail"]).index("by_guest_session", ["guestSessionId"]).index("by_purge", ["purgeAt"]).index("by_state_due", ["state", "dueAt"])
    .index("by_guest_confirmation_due", ["state", "guestConfirmationDueAt"]),
  recovery_code_issues: defineTable({ email: v.string(), issuedAt: v.number() }).index("by_email", ["email"]),
  didit_guest_claim_fences: defineTable({accountId:v.id("accounts"),bookingId:v.id("bookings"),createdAt:v.number()}).index("by_account",["accountId"]).index("by_account_booking",["accountId","bookingId"]),
  account_codes: defineTable({email:v.string(),name:v.optional(v.string()),phone:v.optional(v.string()),purpose:v.union(v.literal("setup"),v.literal("reset")),challengeHash:v.string(),codeHash:v.string(),attempts:v.number(),expiresAt:v.number(),verifiedAt:v.optional(v.number()),setupHash:v.optional(v.string()),usedAt:v.optional(v.number()),cartKey:v.optional(v.string()),pendingAvatarId:v.optional(v.id("_storage")),avatarUploadLeaseUntil:v.optional(v.number()),avatarUploadLeaseKey:v.optional(v.string()),gmailAttemptKey:v.optional(v.string()),deliveryTransport:v.optional(v.union(v.literal("gmail"),v.literal("resend"))),deliveryState:v.optional(v.union(v.literal("sending"),v.literal("sent"),v.literal("failed"),v.literal("uncertain")))}).index("by_challenge",["challengeHash"]).index("by_setup",["setupHash"]).index("by_email",["email"]).index("by_gmail_attempt",["gmailAttemptKey"]),
  checkout_carts: defineTable({shareKey:v.string(),email:v.string(),accountId:v.optional(v.id("accounts")),lines:v.array(v.object({listingId:v.id("listings"),qty:v.optional(v.number()),start:v.optional(v.number()),end:v.optional(v.number()),pickupTime:v.optional(v.string()),returnTime:v.optional(v.string())})),adminChatMessageId:v.optional(v.id("messages")),createdAt:v.number(),expiresAt:v.number()}).index("by_share",["shareKey"]).index("by_expiry",["expiresAt"]),
  account_access_links: defineTable({accountId:v.id("accounts"),bookingId:v.optional(v.id("bookings")),recipientEmail:v.optional(v.string()),secretHash:v.string(),purpose:v.optional(v.union(v.literal("signup"),v.literal("guest_recovery"))),credentialHash:v.optional(v.string()),expiresAt:v.number(),usedAt:v.optional(v.number()),createdAt:v.number(),gmailAttemptKey:v.optional(v.string()),signInOutbox:v.optional(v.object({nonce:v.string(),keyVersion:v.literal(1),transport:v.literal("gmail"),recipientEmail:v.string(),origin:v.string(),next:v.optional(v.union(v.literal("chat"),v.literal("review"),v.literal("verification"),v.literal("invoices"))),destinationBookingId:v.optional(v.id("bookings"))}))}).index("by_hash",["secretHash"]).index("by_booking",["bookingId"]).index("by_account",["accountId"]).index("by_gmail_attempt",["gmailAttemptKey"]),
  film_fund_rounds: defineTable({
    slug:v.string(),name:v.string(),state:v.union(v.literal("coming_soon"),v.literal("open"),v.literal("closed")),
    opensAt:v.number(),deadline:v.number(),announcementAt:v.number(),updatedAt:v.number(),closedAt:v.optional(v.number()),
  }).index("by_slug",["slug"]),
  film_fund_signups: defineTable({email:v.string(),consentAt:v.number(),createdAt:v.number(),active:v.boolean()}).index("by_email",["email"]),
  film_fund_announcements: defineTable({
    roundSlug:v.string(),signupId:v.id("film_fund_signups"),
    state:v.union(v.literal("pending"),v.literal("sending"),v.literal("sent"),v.literal("stopped")),
    dueAt:v.number(),attempts:v.number(),createdAt:v.number(),leaseUntil:v.optional(v.number()),sentAt:v.optional(v.number()),
  }).index("by_round_signup",["roundSlug","signupId"]).index("by_state_due",["state","dueAt"]),
  film_fund_projects: defineTable({
    accountId:v.id("accounts"),projectKey:v.string(),title:v.string(),synopsis:v.string(),tags:v.array(v.string()),letter:v.string(),
    crew:v.array(v.object({name:v.string(),role:v.string(),profile:v.string(),bio:v.string()})),
    scriptId:v.optional(v.id("film_fund_uploads")),moodboardId:v.optional(v.id("film_fund_uploads")),documentIds:v.array(v.id("film_fund_uploads")),videoId:v.optional(v.id("film_fund_uploads")),
    state:v.union(v.literal("draft"),v.literal("submitted")),roundSlug:v.optional(v.string()),submittedAt:v.optional(v.number()),termsVersion:v.optional(v.string()),
    entryPaid:v.optional(v.boolean()),entrySessionId:v.optional(v.string()),entryPaymentIntentId:v.optional(v.string()),entryIncluded:v.optional(v.boolean()),entryRoundSlug:v.optional(v.string()),entryRefundedAt:v.optional(v.number()),createdAt:v.number(),updatedAt:v.number(),
    reviewStatus:v.optional(v.string()),reviewNote:v.optional(v.string()),
  }).index("by_account",["accountId"]).index("by_project",["accountId","projectKey"]).index("by_round",["roundSlug"]).index("by_entry_intent",["entryPaymentIntentId"]),
  film_fund_entries: defineTable({
    projectId:v.id("film_fund_projects"),accountId:v.id("accounts"),roundSlug:v.string(),termsVersion:v.string(),consentAt:v.number(),amountPence:v.optional(v.number()),
    state:v.union(v.literal("creating"),v.literal("open"),v.literal("paid"),v.literal("expired"),v.literal("refund_pending"),v.literal("refunded")),
    createdAt:v.number(),expiresAt:v.number(),sessionId:v.optional(v.string()),paymentIntentId:v.optional(v.string()),refundAttemptAt:v.optional(v.number()),refundNextCheckAt:v.optional(v.number()),refundCheckAttempts:v.optional(v.number()),sessionParams:v.optional(v.string()),
  }).index("by_project",["projectId"]).index("by_session",["sessionId"]).index("by_payment_intent",["paymentIntentId"]).index("by_state_refund_check",["state","refundNextCheckAt"]).index("by_state_created",["state","createdAt"]),
  film_fund_refund_migrations: defineTable({key:v.string(),cursor:v.union(v.string(),v.null()),complete:v.boolean()}).index("by_key",["key"]),
  film_fund_uploads: defineTable({accountId:v.id("accounts"),projectId:v.id("film_fund_projects"),kind:v.string(),storageId:v.id("_storage"),name:v.string(),size:v.number(),contentType:v.string(),sha256:v.string(),durationSeconds:v.optional(v.number()),createdAt:v.number()}).index("by_storage",["storageId"]).index("by_project",["projectId"]),
  film_fund_applications: defineTable({
    accountId:v.id("accounts"),roundSlug:v.string(),fullName:v.string(),email:v.string(),projectTitle:v.string(),logline:v.string(),synopsis:v.string(),
    criteria:v.array(v.string()),roleCredits:v.string(),portfolioUrl:v.string(),instagramHandle:v.string(),
    instagramProofUrl:v.optional(v.string()),instagramProofImageId:v.optional(v.id("_storage")),profileImageId:v.id("_storage"),
    rulesAccepted:v.boolean(),rulesVersion:v.string(),
    eligibilityBasis:v.optional(v.union(v.literal("subscriber"),v.literal("past_renter"))),
    ticketType:v.union(v.literal("standard"),v.literal("student"),v.literal("subscription_included")),amountPence:v.number(),
    ticketStatus:v.union(v.literal("unpaid"),v.literal("pending"),v.literal("paid"),v.literal("covered"),v.literal("refunded")),
    ticketSessionId:v.optional(v.string()),ticketPaymentIntentId:v.optional(v.string()),ticketPaidAt:v.optional(v.number()),
    student:v.boolean(),studentIdImageId:v.optional(v.id("_storage")),
    studentIdCheck:v.optional(v.object({verdict:v.union(v.literal("verified"),v.literal("needs_admin_review"),v.literal("failed")),isStudentId:v.optional(v.boolean()),nameOnId:v.optional(v.string()),nameMatchesAccount:v.optional(v.boolean()),expired:v.optional(v.boolean()),institution:v.optional(v.string()),details:v.optional(v.string()),checkedAt:v.number()})),
    diditNameMatchStatus:v.optional(v.union(v.literal("matched"),v.literal("mismatch"),v.literal("pending_didit_verification"),v.literal("not_required"))),
    instagramCheck:v.optional(v.object({verdict:v.union(v.literal("verified"),v.literal("needs_review"),v.literal("failed")),details:v.string(),checkedAt:v.number()})),
    reviewStatus:v.string(),reviewNote:v.optional(v.string()),publishedOnline:v.boolean(),publishedAt:v.optional(v.number()),
    confirmationEmailAt:v.optional(v.number()),createdAt:v.number(),updatedAt:v.number(),submittedAt:v.optional(v.number()),
  }).index("by_account",["accountId"]).index("by_review_status",["reviewStatus"]).index("by_published",["publishedOnline"]).index("by_ticket_session",["ticketSessionId"]).index("by_round",["roundSlug"]),
  film_fund_challenge_tickets: defineTable({
    applicationId:v.id("film_fund_applications"),accountId:v.id("accounts"),amountPence:v.number(),
    state:v.union(v.literal("creating"),v.literal("open"),v.literal("paid"),v.literal("expired")),
    sessionId:v.optional(v.string()),sessionParams:v.optional(v.string()),paymentIntentId:v.optional(v.string()),createdAt:v.number(),expiresAt:v.number(),
  }).index("by_application",["applicationId"]).index("by_session",["sessionId"]),
  membership_checkouts: defineTable({
    accountId:v.id("accounts"),tier:v.string(),intro:v.string(),requestId:v.string(),createdAt:v.number(),expiresAt:v.number(),
    standaloneCheckout:v.optional(v.boolean()),
    state:v.union(v.literal("creating"),v.literal("open"),v.literal("complete"),v.literal("expired")),
    sessionId:v.optional(v.string()),subscriptionId:v.optional(v.string()),bookingId:v.optional(v.id("bookings")),
    termsVersion:v.string(),consentAt:v.number(),sessionParams:v.optional(v.string()),
    starterOfferSaving:v.optional(v.number()),membershipSignupOfferSaving:v.optional(v.number()),initialCreditAppliedPence:v.optional(v.number()),initialCreditInvoiceId:v.optional(v.string()),
  }).index("by_account",["accountId"]).index("by_session",["sessionId"]).index("by_request",["requestId"]),
  membership_credit_grants: defineTable({
    accountId:v.id("accounts"),subscriptionId:v.string(),invoiceId:v.string(),paidMembershipPence:v.number(),creditPence:v.number(),earnedCreditPence:v.optional(v.number()),
    bonusPence:v.number(),revokedPence:v.number(),membershipRefundedPence:v.optional(v.number()),periodEnd:v.number(),createdAt:v.number(),creditId:v.optional(v.id("credits")),bonusCreditId:v.optional(v.id("credits")),
    initialCreditAppliedPence:v.optional(v.number()),
    historicalBonusPercent:v.optional(v.number()),historicalPriceId:v.optional(v.string()),historicalTermsVersion:v.optional(v.string()),
  }).index("by_invoice",["invoiceId"]).index("by_account",["accountId"]),

  membership_invoice_reviews: defineTable({
    accountId: v.id("accounts"), subscriptionId: v.string(), invoiceId: v.string(),
    reason: v.string(), state: v.union(v.literal("review"), v.literal("resolved")),
    createdAt: v.number(), updatedAt: v.number(), resolvedAt: v.optional(v.number()),
    retryCount: v.optional(v.number()), retryWindowAt: v.optional(v.number()), retryAt: v.optional(v.number()), autoFailures: v.optional(v.number()), generation: v.optional(v.number()),
  }).index("by_invoice", ["invoiceId"]).index("by_account_state", ["accountId", "state"]),

  membership_refund_jobs: defineTable({
    accountId:v.id("accounts"), subscriptionId:v.string(), invoiceId:v.string(), refundId:v.string(),
    state:v.union(v.literal("pending"),v.literal("done"),v.literal("review")), attempts:v.number(),
    retryAt:v.optional(v.number()), leaseToken:v.optional(v.string()), leaseUntil:v.optional(v.number()), createdAt:v.number(), updatedAt:v.number(),
  }).index("by_invoice",["invoiceId"]).index("by_state_due",["state","retryAt"]).index("by_account_state",["accountId","state"]),

  didit_reconcile_sweeps: defineTable({
    key: v.string(), generation: v.number(), phase: v.string(), updatedAt: v.number(),
    cursor: v.optional(v.string()),
    candidates: v.array(v.object({ bookingId: v.id("bookings"), sessionId: v.string(), email: v.string(), checkedAt: v.number(), createdAt: v.number(), status: v.string() })),
  }).index("by_key", ["key"]),

  didit_reconcile_alerts: defineTable({
    bookingId: v.id("bookings"), sessionId: v.string(), email: v.string(),
    eventId: v.union(v.string(), v.null()), eventAt: v.union(v.number(), v.null()),
    manualDecisionAt: v.union(v.number(), v.null()), lateEventId: v.union(v.string(), v.null()),
    lateEventAt: v.union(v.number(), v.null()), stateSnapshot:v.string(), ownerAccountId:v.union(v.id("accounts"),v.null()), readGeneration:v.number(), dueAt: v.number(),
  }).index("by_booking_session", ["bookingId", "sessionId"]).index("by_due", ["dueAt"]),

  verification_reuse_claims: defineTable({ accountId:v.id("accounts"), bookingId:v.id("bookings"), recipientEmail:v.string(), sessionId:v.string(), eventId:v.optional(v.string()), eventAt:v.optional(v.number()), manualDecisionAt:v.optional(v.number()), verifiedAt:v.number(), documentExpiresAt:v.optional(v.number()), personKey:v.string(), identityDigest:v.string(), secretHash:v.string(), state:v.string(), transport:v.optional(v.union(v.literal("resend"),v.literal("gmail"))),createdAt:v.number(), expiresAt:v.number(), usedAt:v.optional(v.number()) }).index("by_hash",["secretHash"]).index("by_account",["accountId"]).index("by_expiry",["expiresAt"]),

  rental_security_charges: defineTable({
    bookingId:v.id("bookings"),accountId:v.id("accounts"),requestId:v.string(),
    kind:v.union(v.literal("damage"),v.literal("late")),claimBasis:v.optional(v.union(v.literal("loss"),v.literal("severe_cosmetic_damage"))),itemKey:v.optional(v.string()),evidenceIds:v.optional(v.array(v.id("chat_attachment_attempts"))),caseId:v.optional(v.id("rental_damage_cases")),returnAssessment:v.optional(v.object({damageAmountPence:v.number(),damageOffsetPence:v.number(),damageReason:v.string(),lateAmountPence:v.number(),lateReason:v.string()})),amountPence:v.number(),reason:v.string(),
    cardAmountPence:v.optional(v.number()),excessInvoicePence:v.optional(v.number()),excessInvoiceDamagePence:v.optional(v.number()),excessInvoiceLatePence:v.optional(v.number()),
    excessInvoiceStatus:v.optional(v.union(v.literal("pending"),v.literal("creating"),v.literal("open"),v.literal("paid"),v.literal("blocked"),v.literal("uncertain"),v.literal("attention"))),
    excessInvoiceId:v.optional(v.string()),excessInvoiceHostedUrl:v.optional(v.string()),excessInvoiceDueAt:v.optional(v.number()),excessInvoiceCreatedAt:v.optional(v.number()),excessInvoicePaidAt:v.optional(v.number()),
    excessInvoicePayments:v.optional(v.array(v.object({paymentId:v.string(),paymentIntentId:v.string(),amountPence:v.number(),paidAt:v.number(),livemode:v.boolean()}))),
    excessInvoiceEvidenceCheckedAt:v.optional(v.number()),
    excessInvoiceAttemptedAt:v.optional(v.number()),excessInvoiceLeaseUntil:v.optional(v.number()),excessInvoiceNextAt:v.optional(v.number()),excessInvoiceError:v.optional(v.string()),
    excessInvoiceEmailStatus:v.optional(v.union(v.literal("pending"),v.literal("sending"),v.literal("sent"),v.literal("failed"))),excessInvoiceEmailLeaseUntil:v.optional(v.number()),excessInvoiceEmailSentAt:v.optional(v.number()),
    excessInvoiceReceiptSentAt:v.optional(v.number()),
    customerId:v.string(),paymentMethodId:v.string(),consentSnapshot:v.string(),
    state:v.string(),createdAt:v.number(),updatedAt:v.number(),noticeAt:v.optional(v.number()),
    collectAfter:v.optional(v.number()),noticeLeaseUntil:v.optional(v.number()),
    noticeEmail:v.optional(v.string()),noticeSubject:v.optional(v.string()),noticeHtml:v.optional(v.string()),
    receiptEmail:v.optional(v.string()),receiptSubject:v.optional(v.string()),receiptHtml:v.optional(v.string()),
    attemptedAt:v.optional(v.number()),leaseUntil:v.optional(v.number()),
    collectionAttempts:v.optional(v.number()),
    previousAttemptIntentIds:v.optional(v.array(v.string())),
    reconcileNextAt:v.optional(v.number()),reconcileCount:v.optional(v.number()),reconcileFailures:v.optional(v.number()),
    refundReconcileAt:v.optional(v.number()),refundReconcileCount:v.optional(v.number()),
    intentId:v.optional(v.string()),paidPence:v.optional(v.number()),
    paymentEvidence:v.optional(v.object({eventId:v.string(),succeededAt:v.number(),amountPence:v.number(),livemode:v.boolean()})),
    paymentBalanceEvidence:v.optional(v.object({chargeId:v.string(),transactionId:v.string(),occurredAt:v.number(),amountPence:v.number(),livemode:v.boolean()})),
    paymentBalanceCheckedAt:v.optional(v.number()),
    disputeReason:v.optional(v.string()),disputedAt:v.optional(v.number()),
    disputeResolution:v.optional(v.string()),disputeResolvedAt:v.optional(v.number()),
    stripeDisputeId:v.optional(v.string()),stripeDisputeStatus:v.optional(v.string()),stripeDisputeReason:v.optional(v.string()),
    stripeDisputeEventId:v.optional(v.string()),stripeDisputeUpdatedAt:v.optional(v.number()),
    error:v.optional(v.string()),receiptNoticeAt:v.optional(v.number()),receiptLeaseUntil:v.optional(v.number()),
    receiptRetryAt:v.optional(v.number()),receiptAttempts:v.optional(v.number()),
    refundReason:v.optional(v.string()),refundedPence:v.optional(v.number()),refundLeaseUntil:v.optional(v.number()),
    refundNonce:v.optional(v.number()),
    refundNoticeSequence:v.optional(v.number()),refundEmailStatus:v.optional(v.union(v.literal("queued"),v.literal("sending"),v.literal("sent"),v.literal("failed"))),refundEmailAt:v.optional(v.number()),refundEmailError:v.optional(v.string()),
    refundReceipt:v.optional(v.object({paymentIntentId:v.string(),amountPence:v.number(),attemptedAt:v.number(),
      stripeRefundId:v.optional(v.string()),approvalRequestId:v.optional(v.string()),approvalUrl:v.optional(v.string()),
      status:v.union(v.literal("unknown"),v.literal("awaiting_approval"),v.literal("pending"),v.literal("succeeded"),v.literal("failed"))})),
    refundHistory:v.optional(v.array(v.object({paymentIntentId:v.string(),amountPence:v.number(),attemptedAt:v.number(),
      stripeRefundId:v.optional(v.string()),approvalRequestId:v.optional(v.string()),approvalUrl:v.optional(v.string()),
      failureBalanceTransactionId:v.optional(v.string()),failureBalanceVerifiedAt:v.optional(v.number()),
      status:v.union(v.literal("unknown"),v.literal("awaiting_approval"),v.literal("pending"),v.literal("succeeded"),v.literal("failed"))}))),
  }).index("by_booking",["bookingId"]).index("by_request",["bookingId","requestId"]).index("by_intent",["intentId"])
    .index("by_payment_balance_transaction",["paymentBalanceEvidence.transactionId"])
    .index("by_payment_balance_check",["state","paymentBalanceCheckedAt"])
    .index("by_excess_invoice",["excessInvoiceId"]).index("by_excess_invoice_due",["excessInvoiceStatus","excessInvoiceNextAt"])
    .index("by_excess_invoice_evidence",["excessInvoiceStatus","excessInvoiceEvidenceCheckedAt"])
    .index("by_state_updated",["state","updatedAt"]).index("by_reconcile",["reconcileNextAt"]).index("by_refund_reconcile",["refundReconcileAt"])
    .index("by_receipt_retry",["receiptRetryAt"]),

  deposit_refund_retry_audit: defineTable({
    bookingId:v.id("bookings"),requestId:v.string(),refundId:v.string(),capturedHold:v.boolean(),reason:v.optional(v.string()),createdAt:v.number(),
  }).index("by_booking",["bookingId"]),

  revenue_provider_scans: defineTable({
    requestId:v.string(),accountId:v.string(),livemode:v.boolean(),from:v.number(),through:v.number(),cursor:v.optional(v.string()),
    state:v.union(v.literal("running"),v.literal("exhausted"),v.literal("limit_reached")),pages:v.number(),updatedAt:v.number(),
  }).index("by_request",["requestId"]),

  revenue_provider_scan_limits: defineTable({key:v.string(),windowStart:v.number(),count:v.number(),nextAllowedAt:v.number()}).index("by_key",["key"]),

  rental_checkout_payment_receipts: defineTable({
    bookingId: v.id("bookings"), sessionId: v.string(), paymentIntentId: v.string(),
    eventId: v.string(), succeededAt: v.number(), amountPence: v.number(),
    currency: v.literal("GBP"), livemode: v.boolean(),
  }).index("by_booking", ["bookingId"]).index("by_payment_intent", ["paymentIntentId"]).index("by_succeeded_at", ["succeededAt"]),

  rental_refund_success_receipts: defineTable({
    bookingId: v.id("bookings"), refundId: v.string(), paymentIntentId: v.string(),
    eventId: v.string(), succeededAt: v.number(), amountPence: v.number(),
    currency: v.literal("GBP"), livemode: v.boolean(),
  }).index("by_refund", ["refundId"]).index("by_booking", ["bookingId"]).index("by_succeeded_at", ["succeededAt"]),

  // Provider balance transactions remain available after Stripe's event
  // retention window. They date a capture/refund only after their source,
  // booking, currency, mode and full gross amount have been reconciled.
  rental_provider_balance_receipts: defineTable({
    bookingId: v.id("bookings"), kind: v.union(v.literal("payment"), v.literal("refund")),
    sessionId: v.optional(v.string()), paymentIntentId: v.string(), sourceId: v.string(),
    transactionId: v.string(), occurredAt: v.number(), amountPence: v.number(),
    currency: v.literal("GBP"), livemode: v.boolean(),
  }).index("by_booking", ["bookingId"]).index("by_transaction", ["transactionId"]).index("by_occurred_at", ["occurredAt"]),

  rental_addition_payment_receipts: defineTable({
    additionId: v.id("rental_additions"),
    bookingId: v.id("bookings"),
    sessionId: v.string(),
    paymentIntentId: v.string(),
    eventId: v.string(),
    succeededAt: v.number(),
    amountPence: v.number(),
    currency: v.literal("GBP"),
    livemode: v.boolean(),
  }).index("by_addition", ["additionId"]).index("by_booking", ["bookingId"]).index("by_payment_intent", ["paymentIntentId"]).index("by_succeeded_at", ["succeededAt"]),

  rental_operation_payment_receipts: defineTable({
    operation: v.union(v.literal("delivery"), v.literal("extension")),
    operationId: v.union(v.id("rental_delivery_quotes"), v.id("booking_change_requests")),
    bookingId: v.id("bookings"), sessionId: v.string(), paymentIntentId: v.string(),
    eventId: v.string(), succeededAt: v.number(), amountPence: v.number(),
    currency: v.literal("GBP"), livemode: v.boolean(),
  }).index("by_operation", ["operation", "operationId"]).index("by_booking", ["bookingId"]).index("by_payment_intent", ["paymentIntentId"])
    .index("by_succeeded_at", ["succeededAt"]),

  revenue_provider_transactions: defineTable({
    accountId:v.string(),livemode:v.boolean(),transactionId:v.string(),created:v.number(),currency:v.string(),amount:v.number(),fee:v.number(),net:v.number(),type:v.string(),sourceId:v.optional(v.string()),
    paymentIntentId:v.optional(v.string()),evidenceState:v.optional(v.union(v.literal("linked"),v.literal("unclassified"),v.literal("conflict"))),
  }).index("by_provider_id",["accountId","livemode","transactionId"]).index("by_payment_intent",["accountId","livemode","paymentIntentId"]),

  stripe_dispute_cases: defineTable({
    disputeId:v.string(),eventId:v.string(),eventType:v.string(),chargeId:v.optional(v.string()),paymentIntentId:v.optional(v.string()),
    bookingId:v.optional(v.id("bookings")),securityChargeId:v.optional(v.id("rental_security_charges")),
    linkStatus:v.union(v.literal("linked"),v.literal("unresolved")),status:v.optional(v.string()),reason:v.optional(v.string()),
    eventCreatedAt:v.number(),statusRank:v.number(),paymentLookupFailed:v.boolean(),createdAt:v.number(),updatedAt:v.number(),
  }).index("by_dispute_id",["disputeId"]).index("by_event",["eventId"]).index("by_link_status_updated",["linkStatus","updatedAt"])
    .index("by_booking",["bookingId"]),

  rental_security_refund_notices: defineTable({
    chargeId:v.id("rental_security_charges"),bookingId:v.id("bookings"),accountId:v.id("accounts"),sequence:v.number(),eventKey:v.string(),
    amountPence:v.number(),cumulativePence:v.number(),reason:v.string(),createdAt:v.number(),
    status:v.union(v.literal("pending"),v.literal("sending"),v.literal("sent"),v.literal("failed")),
    attempts:v.number(),nextAttemptAt:v.number(),leaseUntil:v.optional(v.number()),sentAt:v.optional(v.number()),
    recipient:v.optional(v.string()),subject:v.optional(v.string()),html:v.optional(v.string()),lastError:v.optional(v.string()),
  }).index("by_event",["eventKey"]).index("by_charge",["chargeId","createdAt"]).index("by_status_due",["status","nextAttemptAt"]),
  // Renter-side crashes from error boundaries and window listeners (scrubbed, no PII).
  client_errors: defineTable({
    fingerprint: v.string(), source: v.string(), route: v.string(), message: v.string(),
    stack: v.optional(v.string()), userAgent: v.optional(v.string()), digest: v.optional(v.string()),
    count: v.number(), firstSeenAt: v.number(), lastSeenAt: v.number(),
  }).index("by_fingerprint", ["fingerprint"]).index("by_last_seen", ["lastSeenAt"]),
  // Stripe webhook event-ID ledger: processed events are acknowledged without re-running effects.
  stripe_webhook_events: defineTable({
    eventId: v.string(), type: v.string(),
    status: v.union(v.literal("processing"), v.literal("done"), v.literal("failed")),
    attempts: v.number(), receivedAt: v.number(), updatedAt: v.number(),
  }).index("by_event", ["eventId"]),

  waitlistEntries: defineTable({
    itemId: v.optional(v.id("listings")),
    slug: v.string(),
    itemTitle: v.string(),
    startDate: v.number(),
    endDate: v.number(),
    email: v.string(),
    userId: v.optional(v.id("accounts")),
    status: v.union(v.literal("waiting"), v.literal("notified"), v.literal("expired")),
    createdAt: v.number(),
    notifiedAt: v.optional(v.number()),
  }).index("by_status", ["status"]).index("by_email", ["email"]).index("by_slug", ["slug"]),

  savedShootKits: defineTable({
    userId: v.id("accounts"),
    name: v.string(),
    items: v.array(v.object({
      slug: v.optional(v.string()),
      itemId: v.optional(v.id("listings")),
      quantity: v.number(),
    })),
    shareToken: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_user", ["userId"]).index("by_share", ["shareToken"]),

  // ── DCW-45 Creators Program ───────────────────────────────────
  creator_applications: defineTable({
    accountId: v.id("accounts"),
    instagramHandle: v.string(),
    instagramUrl: v.string(),
    pitch: v.string(),
    tiktokUrl: v.optional(v.string()),
    youtubeUrl: v.optional(v.string()),
    portfolioLinks: v.optional(v.array(v.string())),
    studentTrack: v.boolean(),
    studentIdStorageId: v.optional(v.id("_storage")),
    studentVerdict: v.optional(v.object({
      status: v.union(v.literal("verified"), v.literal("rejected"), v.literal("needs_admin_review")),
      reason: v.string(),
      confidence: v.number(),
      expiryDate: v.optional(v.string()),
      institution: v.optional(v.string()),
      studentName: v.optional(v.string()),
      checkedAt: v.number(),
    })),
    status: v.union(v.literal("pending"), v.literal("approved"), v.literal("rejected"), v.literal("suspended")),
    adminNotes: v.optional(v.string()),
    creatorTermsAcceptedAt: v.number(),
    creatorTermsVersion: v.string(),
    createdAt: v.number(),
    reviewedAt: v.optional(v.number()),
    reviewedBy: v.optional(v.string()),
  }).index("by_account", ["accountId"]).index("by_status", ["status"]),

  creator_profiles: defineTable({
    accountId: v.id("accounts"),
    applicationId: v.id("creator_applications"),
    instagramHandle: v.string(),
    status: v.union(v.literal("approved"), v.literal("suspended")),
    studentVerified: v.boolean(),
    affiliateCode: v.string(),
    approvedAt: v.number(),
    suspendedAt: v.optional(v.number()),
  }).index("by_account", ["accountId"]).index("by_affiliate_code", ["affiliateCode"]),

  creator_posts: defineTable({
    accountId: v.id("accounts"),
    month: v.string(),
    method: v.union(v.literal("url"), v.literal("screenshot"), v.literal("combined")),
    url: v.optional(v.string()),
    normalizedUrl: v.optional(v.string()),
    screenshotStorageId: v.optional(v.id("_storage")),
    caption: v.optional(v.string()),
    platform: v.optional(v.string()),
    status: v.union(
      v.literal("pending"),
      v.literal("approved"),
      v.literal("rejected"),
      v.literal("pending_admin"),
      v.literal("taken_down"),
    ),
    reason: v.optional(v.string()),
    aiVerdict: v.optional(v.any()),
    submittedAt: v.number(),
    approvedAt: v.optional(v.number()),
    check24hAt: v.optional(v.number()),
    check24hStatus: v.optional(v.string()),
    check72hAt: v.optional(v.number()),
    check72hStatus: v.optional(v.string()),
    takenDownAt: v.optional(v.number()),
    takenDownSource: v.optional(v.string()),
    checkLog: v.optional(v.array(v.object({
      at: v.number(),
      stage: v.string(),
      status: v.string(),
      detail: v.optional(v.string()),
    }))),
  }).index("by_account_month", ["accountId", "month"]).index("by_normalized_url", ["normalizedUrl"]).index("by_status", ["status"]),

  creator_months: defineTable({
    accountId: v.id("accounts"),
    month: v.string(),
    qualifiedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
    revokedReason: v.optional(v.string()),
    milestoneEmailAt: v.optional(v.number()),
    resetEmailAt: v.optional(v.number()),
  }).index("by_account_month", ["accountId", "month"]),

  creator_mail: defineTable({
    accountId: v.optional(v.id("accounts")),
    to: v.string(),
    kind: v.string(),
    dedupeKey: v.string(),
    payload: v.any(),
    state: v.union(v.literal("pending"), v.literal("sent"), v.literal("failed")),
    attempts: v.number(),
    createdAt: v.number(),
    sentAt: v.optional(v.number()),
  }).index("by_state", ["state"]).index("by_dedupe", ["dedupeKey"]),
});
