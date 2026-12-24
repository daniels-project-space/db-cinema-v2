const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { inventory } = require("./admin-auth-inventory.cjs");

const root = path.resolve(__dirname, "..");
assert.match(fs.readFileSync(path.join(root,"convex/analytics.ts"),"utf8"),
  /export const verifiedCashPage\s*=\s*query\([\s\S]*?if \(!checkAdminToken\(token\)\) return/,
  "Transaction-date cash reporting must remain admin-only.");
for (const [filename, names] of [
  ["convex/diditWebhookInbox.ts", {dispatchDue:"internalMutation"}],
  ["convex/verificationArchive.ts", {notifyLateInboxRetention:"internalMutation",purgeExpiredInboxPayload:"internalMutation"}],
  ["convex/verificationRetentionReview.ts", {orphanProposalEvents:"query",reconcileOrphanProposal:"mutation"}],
  ["convex/sync.ts", {refreshCartDurationStock:"action"}],
  ["convex/availability.ts", {forCartLines:"query"}],
  ["convex/privateVerificationPortrait.ts", {activate:"internalMutation",reconcile:"internalMutation"}],
  ["convex/bookings.ts", {completeReplacementStockTiming:"internalMutation",retryReplacementStockTiming:"internalMutation"}],
  ["convex/checkout.ts", {recoverReplacementStockTiming:"internalAction"}],
  ["convex/rentalAdditions.ts", {reconcileExpiredCheckout:"internalAction"}],
  ["convex/rentalDelivery.ts", {reconcileExpiredCheckout:"internalAction"}],
  ["convex/rentalAdditionState.ts", {acceptAdditionQuote:"mutation"}],
  ["convex/rentalAdditionState.ts", {recordManagerAdditionReservation:"internalMutation",clearVerifiedExpiredFundingSwitch:"internalMutation"}],
  ["convex/rentalAdditions.ts", {continueAcceptedQuote:"action"}],
  ["convex/rentalOperationPaymentReceipts.ts", {deliveryTarget:"internalQuery",extensionTarget:"internalQuery",recordDeliverySuccess:"internalMutation",recordExtensionSuccess:"internalMutation"}],
  ["convex/noHandoverEvidence.ts", {fetchObservation:"action",request:"internalQuery",ingest:"internalMutation"}],
  ["convex/activeExchangeDowngradeApply.ts", {apply:"internalMutation"}],
  ["convex/activeExchangeDowngradeConversion.ts", {claim:"internalMutation",expire:"internalMutation",progress:"internalQuery",run:"internalAction"}],
  ["convex/activeExchangeDowngradeInvoice.ts", {claimEmail:"internalMutation",dueEmails:"internalQuery",emailCurrent:"internalQuery",markEmailSent:"internalMutation",adjustmentInvoiceData:"query"}],
  ["convex/activeExchangeDowngradeProof.ts", {prepareProof:"internalAction"}],
  ["convex/activeExchangeDowngradeStaging.ts", {read:"internalQuery",recordReceipt:"internalMutation",stage:"internalMutation"}],
  ["convex/activeExchangeApply.ts", {apply:"internalMutation"}],
  ["convex/activeExchangeDowngrade.ts", {prepare:"internalMutation",handoverRequest:"internalQuery",recordHandover:"internalMutation",fetchHandover:"internalAction",planRefund:"internalMutation",decisionRequest:"internalQuery",recordDecision:"internalMutation",fetchDecision:"internalAction",prepareAttempt:"internalMutation",prepareAttemptWithManager:"internalAction",armAttempt:"internalMutation",armAttemptWithManager:"internalAction",managerExecutionRequest:"internalQuery",recordManagerExecution:"internalMutation",fetchManagerExecution:"internalAction",managerExecutionRecoveryRequest:"internalQuery",recoverManagerExecution:"internalAction",fundingAttestationSnapshot:"internalQuery",recordFundingAttestation:"internalMutation"}],
  ["convex/activeExchangeFundingAttestation.ts", {inspect:"internalAction"}],
  ["convex/activeExchangeDowngradeState.ts", {providerExecutionState:"internalQuery",reconciliationSnapshot:"internalQuery",recordReconciliation:"internalMutation"}],
  ["convex/activeExchangeDowngradeProvider.ts", {execute:"internalAction"}],
  ["convex/activeExchangeDowngradeReconciliation.ts", {inspect:"internalAction",runRetry:"internalAction",readManagerStatus:"internalAction"}],
  ["convex/activeExchangeDowngradeRetry.ts", {enqueue:"internalMutation",claim:"internalMutation",finish:"internalMutation"}],
  ["convex/activeExchangeFullHandover.ts", {request:"internalQuery",ingest:"internalMutation",fetch:"internalAction"}],
  ["convex/activeExchangeMirrorEvidence.ts", {acceptedProposal:"query"}],
  ["convex/accountBasketRevision.ts", {read:"query",commit:"mutation"}],
  ["convex/accountBasketSnapshot.ts", {read:"mutation",execute:"mutation",copyGuestBasket:"mutation",acceptMembership:"mutation",resolveOwner:"internalQuery",reserveCheckout:"internalMutation",purgeExpiredConsent:"internalMutation"}],
  ["convex/accountClaims.ts", {reportSignInOutboxConfigurationFailure:"internalMutation",guestRecoveryDeliveryEligible:"internalQuery",beginRentalAccessDispatch:"internalMutation",uncertainRentalAccess:"internalMutation"}],
  ["convex/deliveryInvoice.ts", {customerReceiptData:"query",customerReceiptSummaries:"query"}],
  ["convex/guestBasketIngress.ts", {issue:"mutation",read:"mutation",execute:"mutation"}],
  ["convex/guestBasketRevision.ts", {read:"internalQuery",commit:"internalMutation"}],
  ["convex/guestBasketSnapshot.ts", {read:"internalQuery",initialize:"internalMutation",execute:"internalMutation",reserveValidatedCheckout:"internalMutation",releaseUnboundLease:"internalMutation",bindPendingBooking:"internalMutation",bindCheckout:"internalMutation",reconcileCheckout:"internalMutation",reconcileBooking:"internalMutation",alertRecovery:"internalMutation",recoverBooking:"internalAction"}],
  ["convex/rentalOperations.ts", {claimDateStockTransfer:"internalMutation",recordDateStockTransferPrepared:"internalMutation",beginDateStockTransferAbortAfterConflict:"internalMutation",applyPreparedDateStockTransfer:"internalMutation",validateDateStockTransferBeforeCommit:"internalMutation",retryDateStockTransfer:"internalMutation",finishDateStockTransferCommit:"fencedInternalMutation",finishDateStockTransferAbort:"fencedInternalMutation",markDateStockTransferReview:"internalMutation",processDateStockTransfer:"internalAction"}],
  ["convex/renterNotifications.ts", {beginDispatch:"internalMutation"}],
  ["convex/rentalExtensions.ts", {recordManagerExtensionReservation:"internalMutation"}],
  ["convex/rentalRequests.ts", {activeReplacementReview:"query",customerReceipt:"query",requestActiveReplacement:"mutation",requestAdditionReview:"mutation",resolveActiveReplacement:"mutation"}],
  ["convex/bookings.ts", {renterUnpaidCheckoutCancellationReceipt:"query"}],
  ["convex/chatAttachments.ts", {uploadReceipt:"query"}],
]) {
  const source=fs.readFileSync(path.join(root,filename),"utf8");
  for (const [name,kind] of Object.entries(names)) assert.match(source,new RegExp(`export const ${name}\\s*=\\s*${kind}\\(`),`${filename}:${name} must remain ${kind}.`);
}
const deliveryReceiptSource = fs.readFileSync(path.join(root, "convex/deliveryInvoice.ts"), "utf8");
const customerReceiptList = deliveryReceiptSource.split("export const customerReceiptSummaries = query(")[1]?.split("export const ")[0] ?? "";
const customerReceiptFile = deliveryReceiptSource.split("export const customerReceiptData = query(")[1]?.split("export const ")[0] ?? "";
assert.match(customerReceiptList, /accountForToken\(ctx, token, true\)[\s\S]*?rentalOwnedByAccount\(ctx, booking, account\)[\s\S]*?receipt\.accountId === account\._id && await eligible\(ctx, receipt\)/, "A renter can list only eligible delivery receipts for their own bookings.");
assert.match(customerReceiptFile, /accountForToken\(ctx, token, true\)[\s\S]*?receipt\.bookingId !== bookingId \|\| receipt\.accountId !== account\._id[\s\S]*?await eligible\(ctx, receipt\)/, "Downloading a renter delivery receipt checks the exact booking and account again.");
const additionConsentSource=fs.readFileSync(path.join(root,"convex/rentalAdditionState.ts"),"utf8");
const dateOperationsSource = fs.readFileSync(path.join(root, "convex/rentalOperations.ts"), "utf8");
assert.match(dateOperationsSource, /export const previewAdminGafferDate = internalQuery\(\{[\s\S]*?await assertAdminGafferRentalScope\(ctx, \{ token, accountId, bookingId, includeArchive: true \}\)/,
  "Admin Gaffer's proposed date preview must remain internal and check the exact authorized rental.");
assert.match(dateOperationsSource, /export const resumeDateStockTransfer = fencedMutation\(\{[^\n]+\n\s*await authorizeScheduleWrite\(ctx, args\.token, "rentalOperations\.resumeDateStockTransfer"\)/,
  "Date transfer recovery must authorize the admin before accessing the booking or retrying stock changes.");
assert.match(additionConsentSource,/ADDITION_QUOTE_ACCEPTANCE_ENABLED[\s\S]*?accountForToken\(ctx, args.token, true\)[\s\S]*?ownedBooking\(ctx, account, args.bookingId\)/,"Addition quote acceptance must remain gated and owner-scoped.");
assert.match(additionConsentSource,/export const customerState\s*=\s*query\([\s\S]*?accountForToken\(ctx, token, true\)[\s\S]*?ownedBooking\(ctx, account, bookingId\)/,"Addition customer status must authenticate an expiring owner session.");
const accountBasketSource=fs.readFileSync(path.join(root,"convex/accountBasketRevision.ts"),"utf8");
assert.match(accountBasketSource,/accountForToken\(ctx, token, true\)/,"Account baskets must authenticate their owner.");
const accountSnapshotSource=fs.readFileSync(path.join(root,"convex/accountBasketSnapshot.ts"),"utf8");
assert.match(accountSnapshotSource,/ACCOUNT_BASKET_SNAPSHOT_ENABLED[\s\S]*?accountForToken\(ctx, token, true\)[\s\S]*?ACCOUNT_BASKET_SNAPSHOT_SECRET/,"Account snapshots must remain gated and owner-scoped.");
for(const name of ["read","execute","copyGuestBasket","acceptMembership","resolveOwner","reserveCheckout"]) assert.match(accountSnapshotSource,new RegExp(`export const ${name}\\s*=\\s*\\w+\\(\\{[\\s\\S]*?accountCapability\\(ctx, args.token\\)`),`${name} must verify account ownership.`);
assert.match(accountSnapshotSource,/GUEST_BASKET_TRANSFER_ENABLED[\s\S]*?verifyGuestBasketCapability\(/,"Guest transfer must stay gated and verify guest ownership.");
const guestSnapshotSource=fs.readFileSync(path.join(root,"convex/guestBasketSnapshot.ts"),"utf8");
assert.match(guestSnapshotSource,/export async function transferGuestSnapshot\(/,"Guest transfer helper must remain an internal plain function, not a public endpoint.");
assert.match(guestSnapshotSource,/if\(row\.migratedTo\)throw Error\("This guest basket was transferred to an account\."\)/,"Transferred guest baskets must remain fenced.");
const guestIngressSource=fs.readFileSync(path.join(root,"convex/guestBasketIngress.ts"),"utf8");
for (const name of ["issue","read","execute"]) {
  const body=guestIngressSource.split(`export const ${name} = mutation(`)[1]?.split("export const ")[0] || "";
  assert.match(body,/GUEST_BASKET_INGRESS_ENABLED[\s\S]*?secretMatches\(process\.env\.GUEST_BASKET_GATEWAY_SECRET/,`${name} must remain gated by the server secret.`);
  if(name!=="issue") assert.match(body,/verifyGuestBasketCapability\(/,`${name} must verify capability ownership.`);
}
const basketRouteSource=fs.readFileSync(path.join(root,"src/app/api/basket-v2/route.ts"),"utf8");
assert.match(basketRouteSource,/if \(process\.env\.GUEST_BASKET_INGRESS_ENABLED !== "true" \|\| !\(directVercel \|\| \(isCloudflare && !!ip\)\)/,"Guest basket ingress requires the feature flag and a supported hosting boundary.");
assert.match(basketRouteSource,/GUEST_BASKET_TRUSTED_INGRESS === "vercel-direct"[\s\S]*?VERCEL_ENV === "production"/,"Vercel guest basket ingress requires the production deployment.");
assert.match(basketRouteSource,/GUEST_BASKET_TRUSTED_INGRESS === cloudflareIngressMode[\s\S]*?isCloudflare \? verifiedCloudflareClientIp\(request\)/,"Cloudflare guest basket ingress requires the verified Worker client address.");
for (const [filename, names] of [
  ["convex/activeExchangeStockMapping.ts", {prepare:"internalMutation",claimLocal:"internalMutation"}],
  ["convex/activeExchangeSettlement.ts", {prepare:"internalMutation",conversionRequest:"internalQuery",acceptConversion:"internalMutation"}],
  ["convex/activeExchangeManagerDispatch.ts", {requestHandover:"internalMutation",lease:"internalMutation",finish:"internalMutation",run:"internalAction"}],
  ["convex/activeExchangeCheckoutState.ts", {begin:"internalMutation",mark:"internalMutation",paymentContext:"internalQuery",fenceCompensation:"internalMutation",prepareCompensationRefund:"internalMutation",recordCompensationRefund:"internalMutation",flagCompensationHandoverReview:"internalMutation",recordPaid:"internalMutation",recordTerminal:"internalMutation",bind:"internalMutation"}],
  ["convex/activeExchangeCheckout.ts", {fenceCompensation:"internalAction",reconcileCompensationRefund:"internalAction",create:"action",verifyPaid:"internalAction",verifyTerminal:"internalAction",recordRevenueEvidence:"internalAction"}],
  ["convex/activeExchangeRevenueEvidence.ts", {record:"internalMutation",claim:"internalMutation",enqueue:"internalMutation"}],
  ["convex/activeExchangeConsent.ts", {offer:"query",accept:"mutation"}],
  ["convex/activeExchangeConversion.ts", {dispatch:"internalAction"}],
  ["convex/invoice.ts", {activeExchangeAdjustmentEmail:"internalAction"}],
  ["convex/activeExchangeInvoice.ts", {adjustmentInvoiceData:"query",claimAdjustmentEmail:"internalMutation",dueAdjustmentEmails:"internalQuery",issueAdjustment:"internalMutation",markAdjustmentEmailSent:"internalMutation"}],
]) {
  const parsed=ts.createSourceFile(filename,fs.readFileSync(path.join(root,filename),"utf8"),ts.ScriptTarget.Latest,true);
  for(const [name,kind] of Object.entries(names)){
    const declaration=parsed.statements.filter(ts.isVariableStatement).flatMap(statement=>statement.declarationList.declarations).find(item=>ts.isIdentifier(item.name)&&item.name.text===name);
    assert.ok(declaration&&ts.isCallExpression(declaration.initializer)&&ts.isIdentifier(declaration.initializer.expression)&&declaration.initializer.expression.text===kind,`${filename}:${name} must remain ${kind}.`);
  }
}
const activeConsentSource=fs.readFileSync(path.join(root,"convex/activeExchangeConsent.ts"),"utf8");
const deliveryPreviewSource=fs.readFileSync(path.join(root,"convex/checkout.ts"),"utf8");
assert.match(deliveryPreviewSource,/export const deliveryBenefitPreview\s*=\s*action\([\s\S]*?!args\.token[\s\S]*?accounts\._byToken[\s\S]*?delivery\.allowBenefitPreview[\s\S]*?verifyDeliveryPreviewProof/,"Delivery benefit preview requires an authenticated account, rate limit and signed proof.");
assert.match(fs.readFileSync(path.join(root,"convex/delivery.ts"),"utf8"),/export const allowBenefitPreview\s*=\s*internalMutation\([\s\S]*?accountForToken\(ctx,token,true\)[\s\S]*?bump\(ctx/,"Delivery preview limiter is internal and account-scoped.");
assert.match(fs.readFileSync(path.join(root,"convex/activeExchangeMirrorEvidence.ts"),"utf8"),/ACTIVE_EXCHANGE_MIRROR_READ_SECRET[\s\S]*?ACTIVE_EXCHANGE_MIRROR_READ_ENABLED[\s\S]*?matchesSecret\(args\.capability,secret\)/,"Exchange mirror evidence requires its dedicated gated capability.");
assert.match(fs.readFileSync(path.join(root,"convex/activeExchangeInvoice.ts"),"utf8"),/!process\.env\.INVOICE_SECRET\|\|key!==process\.env\.INVOICE_SECRET/,"Active exchange invoice data requires the invoice secret.");
assert.match(activeConsentSource,/accountForToken\(ctx,args\.token\)[\s\S]*?rentalOwnedByAccount\(ctx,booking,account\)/,"Active exchange consent must check renter identity and booking ownership.");
for(const name of ["offer","accept"])assert.match(activeConsentSource,new RegExp(`export const ${name}\\s*=\\s*(?:query|mutation)\\(\\{[\\s\\S]*?await current\\(ctx,args\\)`),`${name} must use the shared ownership check.`);
assert.match(fs.readFileSync(path.join(root,"convex/activeExchangeCheckoutState.ts"),"utf8"),/export const begin\s*=\s*internalMutation\(\{[\s\S]*?await current\(ctx,input\)/,"Exchange checkout creation must use the renter ownership check.");
assert.match(fs.readFileSync(path.join(root,"convex/activeExchangeCheckout.ts"),"utf8"),/export const create\s*=\s*action\(\{[\s\S]*?activeExchangeCheckoutState\.begin/,"Public exchange checkout creation must invoke its guarded internal start.");
assert.match(fs.readFileSync(path.join(root, "convex/checkoutRecovery.ts"), "utf8"), /export const _deferFailedClaim\s*=\s*internalMutation\(/, "Recovery retry deferral must remain internal-only.");
const guestBasketRecoverySource = fs.readFileSync(path.join(root, "convex/checkoutRecovery.ts"), "utf8").split("export const resumeGuest = query(")[1]?.split("export const ")[0] ?? "";
assert.match(guestBasketRecoverySource, /checkoutRecoveryGuestToken\(row\._id, row\.consentAt, row\.guestSessionId, row\.guestEmail, checkoutRecoveryLinkSecret\(\)\)[\s\S]*?if \(!equalRecoveryTokens\(args\.token, expected\)\) return null;/, "Guest basket recovery must verify its signed row-bound token before exposing saved basket data.");
for (const [filename, names] of [
  ["convex/lib/boundedReservationRead.ts", ["reservationScanBudget", "noteReservationScanLimit", "reservationScanExceeded", "boundedAllReservationRows", "boundedReservationRows"]],
  ["convex/lib/swapConfirmationDetail.ts", ["swapConfirmationDetail"]],
  ["convex/lib/activeExchangeLineReservations.ts", ["planActiveExchangeLineReservations","assertExchangeStockConservation"]],
  ["convex/lib/bookability.ts", ["hasUnknownBasketInventory"]],
  ["convex/lib/noHandoverClosureFence.ts", ["assertNoHandoverClosureAllowsRentalTransition", "noHandoverClosureBlocksRentalTransition"]],
  ["convex/lib/checkoutPhotoRetention.ts", ["checkoutPhotoRetentionDeadline"]],
  ["convex/lib/gafferHumanIntent.ts", ["hasImmediateSafetyRisk", "requiresImmediateNonCancellationReview"]],
  ["convex/lib/rentalOperationFence.ts", ["hasBlockingRentalOperation"]],
  ["convex/diditShadowBatches.ts", ["queueShadowProjection", "queueShadowRevocation"]],
  ["convex/lib/adminPush.ts", ["currentGafferResumeFailure", "gafferHandledStillCurrent", "isOwnerChatNotification", "managerPrimaryAlert"]],
  ["convex/lib/cancellationCheckoutCreditIntegrity.ts", ["assertCancellationCheckoutCreditIntegrity"]],
  ["convex/lib/diditProposedDateBinding.ts", ["diditProposedDateBinding"]],
  ["convex/lib/diditProviderBinding.ts", ["matchesDiditProviderBinding"]],
  ["convex/lib/pendingSourceCheckoutRecovery.ts", ["recoverPaidCheckoutReadOnly"]],
  ["convex/lib/rentalCreditFunding.ts", ["assertRentalCreditAllocationSources"]],
  ["convex/lib/rentalOnlyRefundEvidence.ts", ["rentalOnlyRefundEvidence"]],
  ["convex/lib/renterRentalActionGate.ts", ["assertRenterRentalActionReadyWithSource", "rentalVerificationSourceAllowed", "renterRentalActionReadyWithSource"]],
  ["convex/rentalSwapState.ts", ["assertSettlementPlan"]],
  ["convex/lib/activeExchangeDowngradeStatus.ts", ["activeExchangeDowngradeStatus"]],
  ["convex/lib/verificationSourceFence.ts", ["verificationSourceReady"]],
  ["convex/lib/diditAccountClaimBoundary.ts", ["conflictingDiditAccountClaim"]],
  ["convex/lib/diditGuestClaimFence.ts", ["activeDiditClaimCompetes", "diditNoHandoverSourceRetired"]],
  ["convex/lib/verificationArchiveLink.ts", ["verificationRetentionSessionMatches"]],
  ["convex/lib/gafferBookingGuidance.ts", ["recordedCourierCollection", "cancellationTimingFollowUp"]],
  ["convex/lib/laterPickupProjection.ts", ["laterPickupProjection"]],
  ["convex/lib/marketingInventory.ts", ["conflictsWithCurrentManagerTag"]],
  ["convex/lib/verificationDocumentProjection.ts", ["verificationDocumentProjection"]],
  ["convex/lib/verificationDocumentCopy.ts", ["verificationDocumentMetadataMatches"]],
  ["convex/lib/verificationSourceFence.ts", ["resolveRotatedVerificationSource", "promotedChainContains"]],
  ["convex/lib/verificationSourceIdentity.ts", ["reuseSourceSessionMatches"]],
  ["convex/verificationArchive.ts", ["laterHandoverArchiveEvidence"]],
  ["convex/rentalChatReminders.ts", ["reminderDeadline"]],
  ["convex/verificationArchive.ts", ["shadowArchiveEvidence"]],
  ["convex/verificationArchiveWorker.ts", ["providerReportMatchesArchive"]],
  ["convex/cancellationRefundAlerts.ts", ["unmatchedRefundAlertStillCurrent"]],
  ["convex/rentalEmailDelivery.ts", ["reminderDue"]],
]) {
  const source = fs.readFileSync(path.join(root, filename), "utf8");
  for (const name of names) assert.match(source, new RegExp(`export (?:async )?function ${name}\\s*\\(`), `${filename}:${name} must remain a module helper, not a callable endpoint.`);
}
assert.match(fs.readFileSync(path.join(root, "convex/didit.ts"), "utf8"), /export const shadowBookingSession\s*=\s*action\(\{[\s\S]*?PROPOSED_DATE_REVERIFICATION_READY[\s\S]*?internal\.accounts\._ownsRental/, "Shadow verification sessions require the release gate and rental ownership.");
assert.match(fs.readFileSync(path.join(root, "convex/didit.ts"), "utf8"), /export const laterHandoverSession\s*=\s*action\(\{[\s\S]*?LATER_HANDOVER_REVERIFICATION_READY[\s\S]*?internal\.accounts\._ownsRental/, "Later-handover session creation requires the release gate and rental ownership.");
assert.match(fs.readFileSync(path.join(root, "convex/laterHandoverAuthority.ts"), "utf8"), /export const renterAvailability\s*=\s*query\(\{[\s\S]*?LATER_HANDOVER_REVERIFICATION_READY[\s\S]*?accountForToken\(ctx,token,true\)[\s\S]*?inspectAuthority/, "Renter availability requires a current authenticated account and the shared ownership boundary.");
assert.match(fs.readFileSync(path.join(root, "convex/rentalOperations.ts"), "utf8"), /export const renterPrepareProposedVerification\s*=\s*mutation\(\{[\s\S]*?accountForToken\(ctx, token, true\)[\s\S]*?ownedBooking\(ctx, account, bookingId\)[\s\S]*?PROPOSED_DATE_REVERIFICATION_READY/, "Proposed-date verification requires the owner and the release gate.");
assert.match(fs.readFileSync(path.join(root, "convex/restrictedIdentityAlerts.ts"), "utf8"), /export const attention\s*=\s*query\(\{[\s\S]*?identityAdminRead\(ctx, args\.token\)/, "Identity alerts require an admin read session.");
assert.match(fs.readFileSync(path.join(root, "convex/restrictedIdentityAlerts.ts"), "utf8"), /export const recheckAttention\s*=\s*query\(\{[\s\S]*?identityAdminRead\(ctx,args\.token\)/, "Identity recheck alerts require an admin read session.");
assert.match(fs.readFileSync(path.join(root, "convex/lib/diditProviderBinding.ts"), "utf8"), /export type DiditProviderBinding\s*=/, "Provider binding must remain a type, not a callable endpoint.");
const notificationSource = fs.readFileSync(path.join(root, "convex/adminNotifications.ts"), "utf8");
assert.match(notificationSource, /export async function notificationAdminWrite\s*\(/, "Notification write authorization is a shared module helper, not a callable Convex endpoint.");
assert.match(fs.readFileSync(path.join(root, "convex/lib/reminderHistory.ts"), "utf8"), /export async function reminderHistoryNeedsChecking\s*\(/, "Reminder history is a module helper, not a callable endpoint.");
assert.match(fs.readFileSync(path.join(root, "convex/rentalChatReminders.ts"), "utf8"), /export async function reminderContext\s*\(/, "Reminder context is a module helper, not a callable endpoint.");
const swapFence = fs.readFileSync(path.join(root, "convex/lib/swapStockFence.ts"), "utf8");
assert.match(swapFence, /export async function swapTerminalStockReleased\s*\(/, "The stock release check is a module helper, not a callable Convex endpoint.");
const manualDecision = fs.readFileSync(path.join(root, "convex/manualBookingVerification.ts"), "utf8");
const retentionReview = fs.readFileSync(path.join(root, "convex/verificationRetentionReview.ts"), "utf8");
for (const [name, guard] of [["orphanProposalEvents", "adminRead"], ["reconcileOrphanProposal", "adminWrite"]]) {
  const body = retentionReview.split(`export const ${name} = `)[1]?.split("export const ")[0] ?? "";
  assert.match(body, new RegExp(String.raw`handler:\s*async\s*\([^)]*\)\s*=>\s*\{\s*await ${guard}\(ctx,\s*token`), `${name} must authorize before any handler work.`);
}
assert.match(retentionReview, /async function adminRead[\s\S]*?adminSessionMigrationReady\(\)[\s\S]*?assertAdminScopeSession\(ctx, token, "verification:read"\)[\s\S]*?checkAdminToken\(token\)/, "Verification reads require the appropriate admin authorization.");
assert.match(retentionReview, /async function adminWrite[\s\S]*?adminSessionMigrationReady\(\)[\s\S]*?assertAdminScopeSession\(ctx, token, "verification:write"\)[\s\S]*?assertAdmin\(ctx, token, fn\)/, "Verification writes require the appropriate admin authorization.");

assert.match(retentionReview, /export const recordMissingCaseClosure\s*=\s*mutation\(\{[\s\S]*?await adminWrite\(ctx, args\.token, "verificationRetentionReview\.recordMissingCaseClosure"\)/,
  "Case closure evidence writes require admin authorization.");
const manualDecisionHandler = fs.readFileSync(path.join(root, "convex/lib/manualBookingVerification.ts"), "utf8");
assert.match(manualDecisionHandler, /export async function assertManualVerificationConfirmationArchive[\s\S]*?provenance === "manual"\) await assertVerificationArchive\(ctx, booking\)/, "Manual confirmation must recheck the archived evidence.");
assert.match(fs.readFileSync(path.join(root, "convex/bookings.ts"), "utf8"), /await assertManualVerificationConfirmationArchive\(ctx, booking, verificationProvenance\)/, "The internal booking confirmation path must invoke the archive check.");
assert.match(manualDecision, /!MANUAL_BOOKING_VERIFICATION_READY\s*\|\|\s*!adminSessionMigrationReady\(\)/, "Manual booking decisions remain disabled until both release gates are ready");
assert.match(manualDecisionHandler, /assertAdminScopeSession\(ctx, input\.token, "verification:write"\)/, "Manual booking decisions require scoped admin authorization");
const expected = fs.readFileSync(path.join(__dirname, "admin-auth-inventory.txt"), "utf8").trimEnd().split("\n");
const equipmentEnquirySource = fs.readFileSync(path.join(root, "convex/rentalRequests.ts"), "utf8").split("export const requestAdditionReview = mutation({")[1]?.split("export const requestActiveReplacement")[0] ?? "";
assert.match(equipmentEnquirySource, /accountForToken\(ctx, token, true\)[\s\S]*booking\.accountId !== account\._id[\s\S]*belongsToRentalAccount\(booking, account\)/,
  "Checkout and Gaffer equipment enquiries require a signed-in renter who owns the booking.");
assert.match(equipmentEnquirySource, /enforceRenterMessageRate\(ctx, account\._id\)[\s\S]*postRentalMessage\(ctx,[\s\S]*sender: "renter"/,
  "Equipment enquiries may send a rate-limited renter message only.");
const noHandoverClosure = fs.readFileSync(path.join(root, "convex/noHandoverClosure.ts"), "utf8");
assert.match(noHandoverClosure, /export const candidate\s*=\s*internalQuery\(/,
  "No-handover candidate reads remain internal.");
assert.match(noHandoverClosure, /await hasRentalFinanceReadAccess\(ctx, token\)[\s\S]*assertAdminScopeSession\(ctx, token, "verification:read"\)/,
  "No-handover preparation checks finance and verification read permissions.");
for (const [symbol, registration] of [["begin", "internalMutation"], ["finalize", "internalMutation"], ["release", "internalAction"]]) {
  assert.match(noHandoverClosure, new RegExp(`export const ${symbol}\\s*=\\s*${registration}\\(`),
    `No-handover ${symbol} must remain an internal server operation.`);
}
assert.match(noHandoverClosure, /assertAdminScopeSession\(ctx, token, "rentals:write"\)/,
  "No-handover decisions require the rental write scope in scoped-session mode.");
assert.match(fs.readFileSync(path.join(root, "convex/didit.ts"), "utf8"), /export const inspectNoHandoverClosure\s*=\s*internalAction\(/,
  "Cross-system no-handover inspection remains internal.");
assert.match(noHandoverClosure, /export const closeAsAdmin\s*=\s*action\([\s\S]*?RENTAL_NO_HANDOVER_CLOSURE_ENABLED !== "enabled"[\s\S]*didit\.beginNoHandoverClosure/,
  "The admin closure command remains gated and delegates to the evidence-bound server flow.");
const ownerRenterActionsQuery = fs.readFileSync(path.join(root, "convex/rentalChat.ts"), "utf8").split("export const ownerRenterActions = query({")[1]?.split("export const beginSendAttempt")[0] ?? "";
assert.match(ownerRenterActionsQuery, /ownerCustomerReadAuthorized\(ctx, token\)/, "Only authorized staff can read the action card picker");
assert.match(ownerRenterActionsQuery, /await ownerAccount\(ctx, bookingId, accountId\)[\s\S]*accountId !== account\._id/, "The picker remains bound to the rental's resolved account");

const deliveryStateSource = fs.readFileSync(path.join(root, "convex/rentalDeliveryState.ts"), "utf8");
assert.match(fs.readFileSync(path.join(root, "convex/rentalPriceState.ts"), "utf8"), /export const adminHistory\s*=\s*query\([\s\S]*?hasRentalFinanceReadAccess\(ctx,a\.token\)/, "Paginated price recovery history remains admin-only.");
assert.match(fs.readFileSync(path.join(root, "convex/rentalPriceState.ts"), "utf8"), /export const adminOrphanRefunds\s*=\s*query\([\s\S]*?hasRentalFinanceReadAccess\(ctx,a\.token\)/, "Orphan refund review remains admin-only.");
assert.match(deliveryStateSource, /export const retryQuote\s*=\s*internalQuery\([\s\S]*?if\s*\(!checkAdminToken\(args\.token\)\)\s*throw Error\("Unauthorized"\)/,
  "Delivery quote retry remains internal and independently admin-token gated.");
const renterPushFieldsSource = fs.readFileSync(path.join(root, "convex/lib/renterPushFields.ts"), "utf8");
const rentalCreditFundingSource = fs.readFileSync(path.join(root, "convex/lib/rentalCreditFunding.ts"), "utf8");
assert.match(fs.readFileSync(path.join(root, "convex/lib/checkoutCredit.ts"), "utf8"), /export async function consumeCheckoutCredit\(/, "Checkout credit consumption remains an internal helper, not a callable endpoint.");
assert.match(fs.readFileSync(path.join(root, "convex/lib/deliveryPaymentMessage.ts"), "utf8"), /export async function paymentLinkSafeMessage\(/, "Delivery payment projection must remain a helper, not a public endpoint.");
assert.match(fs.readFileSync(path.join(root, "convex/lib/renterMessageDisclosure.ts"), "utf8"), /export function renterSafeMessage\(/, "Renter message redaction must remain a helper, not a public endpoint.");
assert.match(fs.readFileSync(path.join(root, "convex/lib/rentalContextEmail.ts"), "utf8"), /export async function sendPinnedBusinessMail\(/, "Pinned mail dispatch must remain an internal helper, not a public endpoint.");
assert.match(fs.readFileSync(path.join(root, "convex/gmailTransport.ts"), "utf8"), /export async function sendGmail\(/, "Gmail dispatch must remain an internal helper, not a public endpoint.");
assert.match(fs.readFileSync(path.join(root, "convex/lib/rentalAccount.ts"), "utf8"), /export async function paidVerificationRecipient\(/, "Paid verification recipient selection must remain an internal helper, not a public endpoint.");
assert.match(fs.readFileSync(path.join(root, "convex/notify.ts"), "utf8"), /export async function preparePaidVerificationEmail\(/, "Private verification email preparation must remain an internal helper.");
assert.match(fs.readFileSync(path.join(root, "convex/notify.ts"), "utf8"), /export const priceAdjustmentReceipt\s*=\s*internalAction\(/,
  "Supplementary payment receipt delivery remains server-only.");
assert.match(fs.readFileSync(path.join(root, "convex/rentalEmailDelivery.ts"), "utf8"), /export async function preparedVerificationClaimCurrent\(/, "Verification claim validation must remain an internal helper.");
assert.match(fs.readFileSync(path.join(root, "convex/lib/gafferHumanIntent.ts"), "utf8"), /export function explicitlyRequestsRentalCancellation\(/, "Cancellation intent detection must remain an internal helper, not a public endpoint.");
assert.match(fs.readFileSync(path.join(root, "convex/rentalEmailDelivery.ts"), "utf8"), /export const pinPrivateVerificationGmailKey\s*=\s*internalMutation\(/, "Private verification mail key pinning must remain internal.");
assert.match(fs.readFileSync(path.join(root, "convex/lib/emailHistoryDisclosure.ts"), "utf8"), /export function emailSafeMessage\s*</, "Email disclosure must remain an internal helper.");
assert.match(fs.readFileSync(path.join(root, "convex/lib/emailHistoryDisclosure.ts"), "utf8"), /export async function emailSafeThreadPreview\(/, "Email preview disclosure must remain an internal helper.");
for (const [filename, names] of [["convex/lib/diditGuestClaimFence.ts", ["guestDiditConflict", "recordGuestDiditFence"]], ["convex/lib/verificationReuse.ts", ["verificationReuseTargetAttested"]]]) {
  const source = fs.readFileSync(path.join(root, filename), "utf8");
  for (const name of names) assert.match(source, new RegExp(`export async function ${name}\\(`), `${filename}:${name} must remain an internal helper`);
}
assert.match(fs.readFileSync(path.join(root, "convex/verificationArchive.ts"), "utf8"), /export async function saveAccountDiditVerificationWithArchive\(/,
  "The archive-backed verification wrapper must remain an internal helper, not a callable endpoint.");
assert.match(rentalCreditFundingSource, /export class RentalCreditUnavailable extends Error/);
assert.match(rentalCreditFundingSource, /export async function assertRentalCreditReservationOwner\(/,
  "Reservation ownership validation is an internal helper, not a callable Convex endpoint.");
assert.match(renterPushFieldsSource, /export const RENTER_PUSH_NOTICES\s*=\s*\[/);
assert.match(renterPushFieldsSource, /export type RenterPushNotice\s*=/);
assert.match(renterPushFieldsSource, /export const renterPushNoticeValidator\s*=\s*v\.union\(/,
  "Push notice exports are schema constants and types, not callable Convex functions.");
const titleReviewSource = fs.readFileSync(path.join(root, "convex/rentalContents.ts"), "utf8");
for (const name of ["titleReviewTargets", "applyTitles"]) {
  const section = titleReviewSource.split(`export const ${name} = `)[1]?.split("export const ")[0] ?? "";
  assert.match(section, /if \(!checkAdminToken\(token\)\) throw Error\('Unauthorized'\)/, `${name} must authenticate the admin before accessing seller records.`);
}
assert.match(titleReviewSource, /await assertAdmin\(ctx, token, 'rentalContents\.applyTitles'/, "Publishing reviewed titles must record an authenticated admin write.");
const actual = inventory();
const voiceFollowUpSource = fs.readFileSync(path.join(root, "convex/followUp.ts"), "utf8");
assert.match(voiceFollowUpSource, /export const sendVoice\s*=\s*action\([\s\S]*?process\.env\.VOICE_WEBHOOK_SECRET[\s\S]*?!expected\s*\|\|\s*secret\s*!==\s*expected[\s\S]*?throw Error\("Unauthorized voice follow-up\."\)/,
  "The public voice follow-up action must independently require the server-side voice secret.");
const expectedSet = new Set(expected);
const actualSet = new Set(actual);
for (const [filename, names, kind] of [
  ["convex/didit.ts", ["reconcileHistoricalSource", "reconcileLaterHandover", "recoverLaterHandoverCreation", "runHistoricalReconciliation", "runLaterHandoverReconciliation", "runOriginalSourceRecheck"], "internalAction"],
  ["convex/laterHandoverAuthority.ts", ["inspect", "renterState", "creationState", "providerSource", "promotedApprovalEvidence", "archiveEvidenceCandidate", "historicalProviderSource"], "internalQuery"],
  ["convex/laterHandoverAuthority.ts", ["reserve", "markDispatched", "flagUnknownCreation", "releaseUndispatched", "bindProviderSession", "recordProviderEvent", "claimReconciliation", "finishReconciliation", "recordPromotedProviderSnapshot", "restorePromotedApproval", "tryRestorePromotedApproval", "projectDependentPage", "recoverProjectionPage", "revokeDependentPage", "recoverDependentPage", "recordArchiveQualification", "prepareBoundDependentArchives", "preserveOriginalSource", "claimOriginalSourceRecheck", "finishOriginalSourceRecheck", "tryPrepareOriginalSource", "promoteQualifiedLaterHandover", "recordHistoricalEvent", "routeHistoricalBookingEvent", "claimHistoricalReconciliation", "finishHistoricalReconciliation", "recordHistoricalObservation", "restoreHistoricalSource", "projectHistoricalDependents", "recoverHistoricalProjection", "revokeHistoricalDependentPage", "recoverHistoricalDependentPage", "recordProviderSnapshot"], "internalMutation"],
  ["convex/bookings.ts", ["recordLegacyAddonRefund", "claimLegacyAddonRefund"], "internalMutation"],
  ["convex/bookings.ts", ["legacyAddonRefundContext", "dueLegacyAddonRefunds"], "internalQuery"],
  ["convex/checkout.ts", ["reconcileLegacyAddonRefunds"], "internalAction"],
  ["convex/rentalAdditionState.ts", ["markPaidRecoveryReview"], "internalMutation"],
  ["convex/revenueProviderBackfill.ts", ["begin", "commitPage", "throttle"], "internalMutation"],
  ["convex/revenueProviderBackfill.ts", ["get"], "internalQuery"],
  ["convex/revenueProviderBackfillActions.ts", ["readPage"], "internalAction"],
  ["convex/additionStockAudit.ts", ["audit"], "internalMutation"],
  ["convex/rentalChatSearch.ts", ["authorize", "__bookingPage"], "internalQuery"],
  ["convex/accountCodeClaims.ts", ["expirePendingAvatar", "finishDelivery", "releaseAvatar", "reserveAvatar", "stageAvatar"], "internalMutation"],
  ["convex/accountCodeClaims.ts", ["pendingAvatar", "normalizeReturnBooking"], "internalQuery"],
  ["convex/adminGafferRequests.ts", ["selectedChatReminder", "selectedRentalRequests"], "internalQuery"],
  ["convex/adminGafferPayment.ts", ["checkoutEvidence", "selectedRentalCash", "selectedPriceAdjustmentInvoices"], "internalQuery"],
  ["convex/adminGafferArchive.ts", ["selectedRentalArchive"], "internalQuery"],
  ["convex/adminGafferScope.ts", ["recheck", "creditAction", "customerContact", "encoreAction", "starAction", "findCustomerByEmail", "findCustomerByBookingId"], "internalQuery"],
  ["convex/adminGafferHistory.ts", ["accountRentalHistory"], "internalQuery"],
  ["convex/adminGafferInvoiceState.ts", ["preview"], "internalQuery"],
  ["convex/adminGafferInvoiceState.ts", ["authorize"], "internalMutation"],
  ["convex/chat.ts", ["recoverGafferAutoResume", "recoverGafferAutoResumeThread"], "internalMutation"],
  ["convex/accounts.ts", ["_ownsRental"], "internalQuery"],
  ["convex/accountClaims.ts", ["fenceSignInDispatch", "prepareGuestRecovery"], "internalMutation"],
  ["convex/accountClaims.ts", ["signInDeliveryEligible", "signInOutbox"], "internalQuery"],
  ["convex/accountAccess.ts", ["sendSignInOutbox"], "internalAction"],
  ["convex/gmailSendAttempts.ts", ["beginDispatch", "claim", "failBeforeDispatch", "finish"], "internalMutation"],
  ["convex/gmailSendAttempts.ts", ["businessReplyFallbackSafe"], "internalQuery"],
  ["convex/gmailConnection.ts", ["acknowledgeSyncMessage", "claimSync", "finishBackfill", "finishSync", "removeConnection", "saveBackfill", "saveSyncBatch", "stageSentMessage"], "internalMutation"],
  ["convex/gmailConnection.ts", ["getForWorker", "hasConnectedMailbox"], "internalQuery"],
  ["convex/gmailConnection.ts", ["acknowledgeSentReplay", "beginDisconnect", "clearDisconnect", "finishSentReplayPage", "parkSentReplay", "quarantineStagedSent", "recordMissingGmailMessage", "saveSentReplayPage"], "internalMutation"],
  ["convex/gmailConnection.ts", ["assertNoPendingSentReplay", "nextStagedSent"], "internalQuery"],
  ["convex/gmailSync.ts", ["sync"], "internalAction"],
  ["convex/gmailTransport.ts", ["send", "revoke"], "internalAction"],
  ["convex/rentalEmailDelivery.ts", ["preparedVerificationClaimValid", "reminderEmailLines"], "internalQuery"],
  ["convex/rentalEmailDelivery.ts", ["dueForDispatch"], "internalQuery"],
  ["convex/rentalEmailDelivery.ts", ["deferFailedDispatch", "fallbackGmailToResendAfterRejection", "reportReminderQueueFailure"], "internalMutation"],
  ["convex/rentalEmailDelivery.ts", ["dispatchDue"], "internalAction"],
  ["convex/reviewFollowUpState.ts", ["deferInterruptedCheck"], "internalMutation"],
  ["convex/cancellationRecovery.ts", ["adminSettlementById"], "internalQuery"],
  ["convex/cancellationRecovery.ts", ["authorizeAdminCancellation", "beginAdminSettlement", "freezeAdminSettlement", "markAdminHold", "deferUnclaimedRetry", "reportUnpaidRecoveryFailure"], "internalMutation"],
  ["convex/checkout.ts", ["recoverUnpaidCheckoutCancellation"], "internalAction"],
  ["convex/checkoutRecovery.ts", ["_guestConfirmationsDue"], "internalQuery"],
  ["convex/checkoutRecovery.ts", ["_deferGuestConfirmation"], "internalMutation"],
  ["convex/checkoutRecoveryMail.ts", ["recoverGuestConfirmations"], "internalAction"],
  ["convex/securityChargeState.ts", ["byExcessInvoice", "pendingExcessInvoices", "pendingPaymentReceipts"], "internalQuery"],
  ["convex/securityChargeState.ts", ["claimExcessInvoice", "claimExcessInvoiceEmail", "deferExcessInvoiceEvidence", "finishExcessInvoiceEmail", "finishExcessInvoiceReceipt", "markExcessInvoicePaid", "recordExcessInvoice"], "internalMutation"],
  ["convex/securityChargeState.ts", ["missingExcessInvoiceEvidence"], "internalQuery"],
  ["convex/securityCharges.ts", ["createExcessInvoice", "reconcileExcessInvoicePayment"], "internalAction"],
  ["convex/bookings.ts", ["depositRefundSettledContext", "unpaidCheckoutCancellationReceipt"], "internalQuery"],
  ["convex/bookings.ts", ["finalizeDepositHoldReturn", "recordDepositHoldReturnReceipt"], "internalMutation"],
  ["convex/invoice.ts", ["depositRefundSettledEmail"], "internalAction"],
  ["convex/filmFund.ts", ["notificationConsent"], "internalQuery"],
  ["convex/accountCredits.ts", ["rentalItemCreditsForBooking"], "internalQuery"],
  ["convex/bookings.ts", ["adminRetryPaidDiditConfirmation"], "fencedMutation"],
  ["convex/accountClaims.ts", ["backfillConfirmedRentalContact"], "internalMutation"],
  ["convex/accountCodeClaims.ts", ["fallbackGmailDeliveryToResend"], "internalMutation"],
  ["convex/activeExchangeCheckoutState.ts", ["receiptStatus"], "internalQuery"],
  ["convex/adminGafferDirectory.ts", ["lookup"], "internalQuery"],
  ["convex/adminGafferScope.ts", ["deliveryAction", "selectedHandoverStatus", "selectedRentalItems"], "internalQuery"],
  ["convex/bookingStockClaims.ts", ["reopenSafeReview"], "fencedInternalMutation"],
  ["convex/emailInbox.ts", ["alertResolvedSummaryFailure", "checkResendDeliveryDue", "recordResendProviderLookup"], "internalMutation"],
  ["convex/emailInbox.ts", ["resendDeliveryCheckContext"], "internalQuery"],
  ["convex/emailInbox.ts", ["checkResendDelivery"], "internalAction"],
  ["convex/gmailConnection.ts", ["canSendTransactional"], "internalQuery"],
  ["convex/bookings.ts", ["freezeLegacyDepositRefund", "markDiditSessionCreationUnknown", "recordDiditReconcileFailure", "beginDiditReconcileRead", "markDiditSuccessfulRead", "claimDiditAmbiguousRead"], "internalMutation"],
  ["convex/bookings.ts", ["continueDiditReviewAlertCleanup"], "internalMutation"],
  ["convex/diditSweep.ts", ["deliverFailureAlert", "retryFailureAlerts"], "internalMutation"],
  ["convex/bookings.ts", ["flagDiditCreationUnknown", "requestDiditCreationRecovery"], "internalMutation"],
  ["convex/didit.ts", ["recoverUnknownCreation"], "internalAction"],
  ["convex/didit.ts", ["qualifyShadowApproval", "reconcilePromotedShadow", "reconcileShadowDecision", "recoverShadowCreation"], "internalAction"],
  ["convex/diditShadow.ts", ["bookingProviderSource", "bookingSourceAllowed", "creationState", "promotedProviderSource", "providerSource", "renterState"], "internalQuery"],
  ["convex/diditShadow.ts", ["bindCreatedSession", "claimCreation", "expireReservedCreation", "flagDecisionRecovery", "flagQualificationFailure", "flagUnknownCreation", "invalidateQualification", "markCreationDispatched", "recordProviderSnapshot", "recordQualification", "releaseUndispatchedCreation"], "internalMutation"],
  ["convex/diditShadow.ts", ["markPromotedReconciled", "recordProviderEvent"], "fencedInternalMutation"],
  ["convex/diditShadowBatches.ts", ["projectPage", "recoverPage", "recoverRevocation", "revokePage"], "internalMutation"],
  ["convex/sync.ts", ["acquireForegroundStockLease", "releaseForegroundStockLease"], "internalMutation"],
  ["convex/rentalPriceState.ts", ["authorizeNewSession"], "internalQuery"],
  ["convex/rentalPriceState.ts", ["auditUnlockedRefunds"], "internalMutation"],
  ["convex/verificationArchive.ts", ["shadowEvidenceCandidate"], "internalQuery"],
  ["convex/emailInbox.ts", ["cancelGmailReplyBeforeDispatch", "reconcileGmailSent"], "internalMutation"],
  ["convex/normalizedAccountEmailMigration.ts", ["backfill"], "internalMutation"],
  ["convex/componentReplacementPreview.ts", ["resolveForPricing"], "internalQuery"],
  ["convex/componentReplacementQuote.ts", ["acceptOffer", "checkoutProof", "issue"], "internalAction"],
  ["convex/componentReplacementQuoteState.ts", ["acceptOffer", "issue", "purgeExpired"], "internalMutation"],
  ["convex/componentReplacementQuoteState.ts", ["checkoutProof"], "internalQuery"],
  ["convex/delivery.ts", ["quoteResolved"], "internalAction"],
  ["convex/diditReviewClaims.ts", ["markUnknown", "markRenterRetryUnknown", "reconcileConfirmed"], "internalMutation"],
  ["convex/guestRentalClaims.ts", ["claimVerifiedPage", "dispatchDue"], "internalMutation"],
  ["convex/emailInbox.ts", ["markCheckoutCartEmailUncertain"], "internalMutation"],
  ["convex/emailInbox.ts", ["beginFollowUpDispatch"], "internalMutation"],
  ["convex/followUp.ts", ["_verifiedRecipient"], "internalQuery"],
  ["convex/emailInbox.ts", ["automaticReplyDispatchSafe"], "internalQuery"],
  ["convex/rentalAdditionState.ts", ["bindRecoveredSession", "markSessionCreation", "markSessionRecoveryReview", "markWithdrawalRefundReview"], "internalMutation"],
  ["convex/rentalAdditionState.ts", ["markPaidDraftCreditReview", "markZeroDraftReceipt"], "fencedInternalMutation"],
  ["convex/rentalAdditionState.ts", ["bindWithdrawalRecoveredSession", "withdrawExpiredCreditSwitch", "withdrawUnstartedCreditSwitch"], "internalMutation"],
  ["convex/rentalDeliveryState.ts", ["bindRecoveredSession", "markRecoveryNeedsReview", "rotateOpenReconcile"], "internalMutation"],
  ["convex/rentalDeliveryRecovery.ts", ["flagPaidUnapplied", "flagDuplicatePaid"], "internalMutation"],
  ["convex/rentalDeliveryState.ts", ["retryQuote"], "internalQuery"],
  ["convex/rentalChatReminders.ts", ["backfill", "deliver", "executePlan", "expireOverdue", "purgeMetadata", "recover", "reportFailure", "scheduleBooking"], "internalMutation"],
  ["convex/rentalExtensions.ts", ["createAdminLateOffer", "settlementAttention", "beginInvalidatedDiscovery", "bindRecoveredPaidSession", "duplicatePaymentAttention", "finishInvalidatedDiscovery", "resetInvalidatedDiscovery"], "internalMutation"],
  ["convex/rentalExtensions.ts", ["recordHistoricalRefundEvidence"], "internalMutation"],
  ["convex/rentalPriceState.ts", ["bindRecoveredSession"], "internalMutation"],
]) {
  const source = fs.readFileSync(path.join(root, filename), "utf8");
  for (const name of names) assert.match(source, new RegExp(`export const ${name}\\s*=\\s*${kind}\\s*\\(`), `${filename}:${name} must remain internal-only`);
  if (kind === "fencedInternalMutation") assert.match(source, /import\s*\{\s*internalMutation\s+as\s+fencedInternalMutation\s*\}\s*from\s*["']\.\/fencedMutations["']/);
}
const fencedMutations = fs.readFileSync(path.join(root, "convex/fencedMutations.ts"), "utf8");
assert.match(fencedMutations, /import\s*\{\s*internalMutation\s+as\s+baseInternalMutation\s*,\s*mutation\s+as\s+baseMutation\s*\}\s*from\s*["']\.\/_generated\/server["']/);
assert.match(fencedMutations, /export\s+const\s+internalMutation\s*=\s*customMutation\(baseInternalMutation,\s*fence\)/);
for (const [filename, name, kind, auth] of [
  ["convex/checkout.ts", "recoverLegacyAddonRefund", "action", /await ctx\.runMutation\(internal\.adminAuth\.assertAdminInternal,\s*\{token/],
  ["convex/rentalSwapState.ts", "recordActiveExchangeEvidence", "mutation", /await assertAdmin\(ctx,\s*args\.token/],
  ["convex/revenueProviderBackfill.ts", "abandonScan", "mutation", /await assertAdmin\(ctx,\s*token/],
  ["convex/revenueProviderBackfill.ts", "removeFinishedScan", "mutation", /await assertAdmin\(ctx,\s*token/],
  ["convex/revenueProviderBackfillActions.ts", "scanOnePage", "action", /await ctx\.runMutation\(internal\.adminAuth\.assertAdminInternal,\s*\{token:\s*args\.token/],
  ["convex/gmailConnection.ts", "retrySentReplay", "mutation", /await assertAdmin\(ctx,\s*token/],
  ["convex/gmailConnection.ts", "dismissSentTriage", "mutation", /await assertAdmin\(ctx,\s*token/],
  ["convex/gmailConnection.ts", "retrySentTriage", "mutation", /await assertAdmin\(ctx,\s*token/],
  ["convex/gmailConnection.ts", "sentTriage", "query", /!checkAdminToken\(token\)/],
  ["convex/gmailConnection.ts", "inboundTriage", "query", /!checkAdminToken\(token\)/],
  ["convex/gmailConnection.ts", "markInboundReviewed", "mutation", /await assertAdmin\(ctx,\s*token/],
  ["convex/rentalChat.ts", "searchOwnerMessageHistory", "query", /!await ownerCustomerReadAuthorized\(ctx,\s*token\)/],
  ["convex/accountAdmin.ts", "setStarredFromRental", "mutation", /await assertAdmin\(ctx,\s*args\.token[\s\S]*?rentalOwnedByAccount\(ctx,\s*booking,\s*account\)/],
  ["convex/rentalExtensionPayments.ts", "retryInvalidatedDiscovery", "action", /await ctx\.runMutation\(internal\.adminAuth\.assertAdminInternal,\s*\{\s*token/],
  ["convex/rentalExtensionPayments.ts", "reconcileHistoricalRefund", "action", /await ctx\.runMutation\(internal\.rentalExtensions\.authorizeHistoricalRefundReview,\s*\{\s*token/],
  ["convex/rentalExtensions.ts", "recordHistoricalRefundEvidence", "internalMutation", /await assertRentalFinanceWriteAccess\(ctx,\s*args\.token/],
  ["convex/rentalOperations.ts", "abandonUnregisteredRefundAttempt", "mutation", /await authorizeRefundWrite\(ctx,\s*token/],
  ["convex/rentalOperations.ts", "refundAttemptStatus", "query", /!await authorizeRefundRead\(ctx,\s*token\)/],
  ["convex/deliveryInvoice.ts", "adminReceiptReview", "query", /assertCustomerReadSession\(ctx,\s*token\)[\s\S]*?!checkAdminToken\(token\)/],
  ["convex/deliveryInvoice.ts", "retryReceiptEmail", "mutation", /assertCustomerWriteSession\(ctx,\s*token\)[\s\S]*?assertAdmin\(ctx,\s*token/],
  ["convex/didit.ts", "adminResubmissionOptions", "action", /internal\.adminAccountSessionV2\.authorizeDiditReview[\s\S]*?internal\.adminAuth\.assertAdminInternal/],
  ["convex/adminGafferScope.ts", "selectedDiditReview", "internalQuery", /await assertAdminGafferRentalScope\(ctx,\s*\{\s*\.\.\.args,\s*includeArchive:\s*true\s*\}\)/],
  ["convex/rentalChat.ts", "getSendAttempt", "query", /ownerCustomerReadAuthorized\(ctx,\s*args\.token\)[\s\S]*?accountForToken\(ctx,\s*args\.token,\s*true\)[\s\S]*?ownedBooking\(ctx,\s*account,\s*args\.bookingId\)/],
  ["convex/rentalChat.ts", "beginSendAttempt", "mutation", /await authorizeSendScope\(ctx,\s*args\)/],
  ["convex/rentalChat.ts", "reconcileScopeSendAttempt", "mutation", /await authorizeSendScope\(ctx,\s*args\)/],
  ["convex/rentalChat.ts", "ackSendAttempt", "mutation", /await authorizeSendScope\(ctx,\s*args\)/],
]) {
  const source = fs.readFileSync(path.join(root, filename), "utf8");
  const start = source.search(new RegExp(`export\\s+const\\s+${name}\\s*=\\s*${kind}\\s*\\(`));
  assert(start >= 0, `${filename}:${name} must retain its reviewed endpoint kind`);
  const next = source.indexOf("\nexport ", start + 1);
  assert.match(source.slice(start, next < 0 ? undefined : next), auth, `${filename}:${name} must check admin authorization`);
}
const chatAttemptSource = fs.readFileSync(path.join(root, "convex/rentalChat.ts"), "utf8");
assert.match(chatAttemptSource, /async function assertOwnerCustomerWrite\([\s\S]*?adminSessionMigrationReady\(\)[\s\S]*?assertCustomerWriteSession\(ctx,\s*token\)[\s\S]*?assertAdmin\(ctx,\s*token/,
  "Chat admin writes must use the scoped migration gate or the legacy admin check.");
assert.match(chatAttemptSource, /async function authorizeSendScope\([\s\S]*?await assertOwnerCustomerWrite\(ctx,\s*args\.token[\s\S]*?accountForToken\(ctx,\s*args\.token,\s*true\)[\s\S]*?ownedBooking\(ctx,\s*account,\s*args\.bookingId\)[\s\S]*?args\.accountId[\s\S]*?account\._id/,
  "Chat send attempt authorization must distinguish admin from renter, enforce rental ownership and prevent account substitution.");
assert.match(fs.readFileSync(path.join(root, "convex/checkout.ts"), "utf8"), /export const registerRentalRefund\s*=\s*action\([\s\S]*?internal\.rentalOperations\.prepareRefund/,
  "Refund registration must pass through the authorized preparation mutation.");
assert.match(fs.readFileSync(path.join(root, "convex/rentalOperations.ts"), "utf8"), /export const prepareRefund\s*=\s*internalMutation\([\s\S]*?authorizeRefundWrite\(ctx,\s*token/,
  "The refund preparation mutation must remain internal and admin authorized.");
assert.match(fs.readFileSync(path.join(root, "convex/rentalOperations.ts"), "utf8"), /async function authorizeRefundWrite\([\s\S]*?adminSessionMigrationReady\(\)[\s\S]*?assertAdminScopeSession\(ctx, token, "payments:write"\)/,
  "Refund writes require scoped payment authorization when the migration is enabled.");
for (const [filename, names] of [
  ["convex/adminGafferScope.ts", ["creditAction", "customerContact", "encoreAction", "starAction"]],
  ["convex/adminGafferHistory.ts", ["accountRentalHistory"]],
]) {
  const source = fs.readFileSync(path.join(root, filename), "utf8");
  for (const name of names) {
    const start = source.indexOf(`export const ${name} = internalQuery(`);
    const next = source.indexOf("\nexport ", start + 1);
    const body = source.slice(start, next < 0 ? undefined : next);
    assert.match(body, /checkAdminToken\(args\.token\)/, `${filename}:${name} must retain its legacy admin gate`);
    assert.match(body, /adminSessionMigrationReady\(\)/, `${filename}:${name} must gate scoped-session migration`);
    assert.match(body, /rentalOwnedByAccount\(ctx,\s*booking,\s*account\)/, `${filename}:${name} must verify rental ownership`);
  }
}
const downgradeInvoiceSource=fs.readFileSync(path.join(root,"convex/activeExchangeDowngradeInvoice.ts"),"utf8");
assert.match(downgradeInvoiceSource, /export const adjustmentInvoiceData=query\([\s\S]*?process\.env\.INVOICE_SECRET[\s\S]*?key!==process\.env\.INVOICE_SECRET[\s\S]*?validNote\(ctx,note\)/,
  "Credit notes require the invoice secret and a validated receipt.");
const added = actual.filter(entry => !expectedSet.has(entry));
const removed = expected.filter(entry => !actualSet.has(entry));
const invoiceStateSource = fs.readFileSync(path.join(root, "convex/adminGafferInvoiceState.ts"), "utf8");
assert.match(invoiceStateSource, /export const preview\s*=\s*internalQuery\([\s\S]*?hasRentalFinanceReadAccess/,
  "Invoice preview must remain internal and require finance read access.");
assert.match(invoiceStateSource, /export const authorize\s*=\s*internalMutation\([\s\S]*?assertRentalFinanceWriteAccess[\s\S]*?invoiceRecipient/,
  "Invoice resend must reauthorize the finance write and recipient before dispatch.");
assert.match(fs.readFileSync(path.join(root, "convex/adminGafferInvoice.ts"), "utf8"),
  /export const send\s*=\s*action\([\s\S]*?args\.confirmed[\s\S]*?internal\.adminGafferInvoiceState\.authorize/,
  "The public invoice action requires explicit confirmation and internal authorization.");
for (const required of [
  "export convex/adminAuth.ts:verify",
  "export convex/adminAuth.ts:assertAdmin",
  "export convex/accountAdmin.ts:directory",
  "call src/app/api/admin/gaffer-calls/route.ts:adminAuth.verify",
  "route src/app/api/admin/gaffer-calls/route.ts",
]) assert(actualSet.has(required), `Inventory missed ${required}`);
assert(actualSet.has("call src/components/BotBubble.tsx:chat.recordGafferUserMessage"),
  "The signed-in support widget must persist renter questions through the account-authenticated mutation.");
assert(actualSet.has("call src/components/BotBubble.tsx:rentalExtensions.state") && actualSet.has("call src/components/BotBubble.tsx:rentalRequests.context"),
  "Storefront rental actions must use the existing renter-owned extension and request queries.");
assert(!actualSet.has("call src/components/BotBubble.tsx:chat.recordGafferReply"),
  "The browser must not submit Gaffer's account-support response; the server-owned action handles it.");
const chatSource = fs.readFileSync(path.join(root, "convex/chat.ts"), "utf8");
assert.match(chatSource, /export const send\s*=\s*mutation\([\s\S]*?acctByToken\(ctx,\s*token\)[\s\S]*?if\s*\(bookingId\)\s*await ownedBooking\(ctx,\s*a,\s*bookingId\)/,
  "Widget rental messages must require the account session and rental ownership.");
assert.match(fs.readFileSync(path.join(root, "convex/verificationRetentionReview.ts"), "utf8"), /export function rentalClosedAt\(/,
  "The retention closure calculation remains an internal helper, not a callable endpoint.");
const cancellationCreditIssueSource = fs.readFileSync(path.join(root, "convex/lib/cancellationCreditIssue.ts"), "utf8");
const rentalRevenueSyncSource = fs.readFileSync(path.join(root, "convex/lib/rentalRevenueSync.ts"), "utf8");
for (const helper of ["rentalRevenueSnapshot", "queueChangedRentalRevenue"]) {
  assert.match(rentalRevenueSyncSource, new RegExp(`export async function ${helper}\\(`), `${helper} must remain a plain module helper`);
}
assert.doesNotMatch(rentalRevenueSyncSource, /export\s+const\s+\w+\s*=\s*(?:query|mutation|action|httpAction|internalQuery|internalMutation|internalAction)\s*\(/,
  "Revenue sync helpers must not register callable Convex endpoints.");
assert.match(cancellationCreditIssueSource, /^export async function cancellationCreditIssue\(/,
  "Cancellation credit receipt lookup must remain a plain helper, not a registered Convex endpoint.");
assert.doesNotMatch(cancellationCreditIssueSource, /export\s+const\s+\w+\s*=\s*(?:query|mutation|action|httpAction|internalQuery|internalMutation|internalAction)\s*\(/,
  "Cancellation credit receipt lookup must not register another endpoint.");
assert.match(chatSource, /export const recordGafferUserMessage\s*=\s*mutation\([\s\S]*?acctByToken\(ctx, token\)[\s\S]*?ctx\.scheduler\.runAfter\(0,\s*internal\.gaffer\.gafferReply/,
  "Saving an authenticated account-support question must durably schedule the internal Gaffer action.");
assert.match(chatSource, /const proof=completionProof\?await verifyGafferReplyProof\([\s\S]*?if\(!proof\)throw new Error\("Gaffer's reply could not be verified\./,
  "The legacy public reply mutation must remain proof-gated during migration.");
const gafferSource = fs.readFileSync(path.join(root, "convex/gaffer.ts"), "utf8");
assert.match(gafferSource, /export const gafferReply\s*=\s*internalAction\(/,
  "Public callers must not invoke the server-owned Gaffer reply action directly.");
for (const required of [
  "export convex/reviews.ts:adminNativeModerationStatus",
  "export convex/reviews.ts:adminPendingNative",
  "export convex/reviews.ts:moderateNative",
  "call src/components/admin/NativeReviewModeration.tsx:bookings.adminAuthorized",
  "call src/components/admin/NativeReviewModeration.tsx:reviews.adminNativeModerationStatus",
  "call src/components/admin/NativeReviewModeration.tsx:reviews.adminPendingNative",
  "call src/components/admin/NativeReviewModeration.tsx:reviews.moderateNative",
]) assert(actualSet.has(required), `Review moderation inventory missed ${required}`);
const reviewsSource = fs.readFileSync(path.join(root, "convex/reviews.ts"), "utf8");
assert.match(reviewsSource, /export const adminPendingNative\s*=\s*query\([\s\S]*?if\s*\(!checkAdminToken\(token\)\)\s*return\s*\{\s*authorized:\s*false\s+as\s+const,\s*items:\s*\[\]\s*\}/,
  "The public moderation queue must return no review data unless its server-side admin token check succeeds.");
assert.match(reviewsSource, /export const moderateNative\s*=\s*mutation\([\s\S]*?await assertAdmin\(ctx,\s*token,\s*["']reviews\.moderateNative["']\)/,
  "Review approval/rejection must remain server-authorized rather than relying on hiding the admin UI.");
const returnSource = fs.readFileSync(path.join(root, "convex/bookings.ts"), "utf8");
for (const [name, kind] of [
  ["returnStatementEvidenceContext", "internalQuery"],
  ["returnEvidenceLinkFiles", "internalQuery"],
  ["returnEvidenceAccessAttempt", "internalMutation"],
]) assert.match(returnSource, new RegExp(`export const ${name}\\s*=\\s*${kind}\\(`),
  `${name} must not become a renter-callable Convex endpoint; signed return-evidence delivery owns its access check.`);
const emailInboxSource = fs.readFileSync(path.join(root, "convex/emailInbox.ts"), "utf8");
for (const name of ["prepareRentalEmailThread", "finishRentalEmailThread", "prepareRentalContextEmail", "finishRentalContextEmail"])
  assert.match(emailInboxSource, new RegExp(`export const ${name}\\s*=\\s*internalMutation\\(`),
    `${name} must remain an internal transactional email outbox operation.`);
assert.match(emailInboxSource, /export const prepareRentalContextEmail\s*=\s*internalMutation\([\s\S]*?canonicalRecipient[\s\S]*?belongsToRentalAccount\(booking, rentalAccount\)/,
  "Booking-context email must bind the recipient to the current renter before creating a reply thread.");
assert.match(emailInboxSource, /export const finishRentalContextEmail\s*=\s*internalMutation\([\s\S]*?outbound\.bookingId !== args\.bookingId[\s\S]*?thread\.bookingId !== args\.bookingId/,
  "Email delivery completion must stay bound to its original booking and outbox row.");
const contextMailerSource = fs.readFileSync(path.join(root, "convex/lib/rentalContextEmail.ts"), "utf8");
assert.match(contextMailerSource, /ctx\.runMutation\(internal\.emailInbox\.prepareRentalContextEmail/);
assert.match(contextMailerSource, /ctx\.runMutation\(internal\.emailInbox\.finishRentalContextEmail/,
  "The exported rental email helper must route durable thread operations through internal-only mutations.");
const securityChargeSource = fs.readFileSync(path.join(root, "convex/securityChargeState.ts"), "utf8");
assert.match(securityChargeSource, /export const evidenceOptions\s*=\s*query\([\s\S]*?await authorizePaymentRead\(ctx,\s*token\)/,
  "Return-claim evidence enumeration requires payment-read authorization at the Convex boundary.");
const archiveSource = fs.readFileSync(path.join(root, "convex/verificationArchive.ts"), "utf8");
assert.match(archiveSource, /export async function verificationArchiveHasIntegrity\(/,
  "Verification archive integrity must remain a non-callable internal helper, not a public Convex endpoint.");
assert.match(archiveSource, /export async function verificationArchiveHasIntegrity\([\s\S]*?archiveRetention\(ctx,archive\)[\s\S]*?archiveCopies\(ctx,archive\)/,
  "The internal badge helper checks retention and stored-file integrity before reporting a valid archive.");
const helperChecks = [
  ["convex/bookings.ts", "recordPaidCheckoutReceiptInTransaction", "async function"],
  ["convex/lib/checkoutCredit.ts", "creditReservationsFit", "async function"],
  ["convex/lib/draftFundingValidation.ts", "validateDraftFunding", "function"],
  ["convex/lib/draftFundingValidation.ts", "buildDraftFundingPlan", "function"],
  ["convex/lib/rentalAllocation.ts", "stockAllocationFingerprint", "function"],
  ["convex/lib/rentalDraftCredit.ts", "assertDraftReplacementCreditReady", "function"],
  ["convex/lib/rentalDraftCredit.ts", "draftReplacementNeedsCreditReview", "function"],
  ["convex/lib/accountVerificationReady.ts", "accountVerificationBadge", "async function"],
  ["convex/lib/cleanCompletedRental.ts", "checkoutCreditFullyCoversDue", "function"],
  ["convex/lib/cleanCompletedRental.ts", "hasCheckoutPaymentProof", "function"],
  ["convex/lib/cleanCompletedRental.ts", "cleanCompletedRental", "async function"],
  ["convex/lib/checkoutCredit.ts", "isGbpCredit", "function"],
  ["convex/lib/creditLedger.ts", "creditRemainingPence", "function"],
  ["convex/lib/recoveryCode.ts", "recoveryCodeAvailable", "async function"],
  ["convex/lib/rentalContextEmail.ts", "sendRentalContextEmail", "async function"],
  ["convex/lib/rentalSwapAuthority.ts", "rentalItemSwapFeatureReady", "function"],
  ["convex/lib/rentalCheckoutReadiness.ts", "rentalCheckoutReady", "function"],
  ["convex/lib/rentalAccount.ts", "hasUniqueVerifiedRentalEmail", "async function"],
  ["convex/lib/rentalAccount.ts", "rentalOwnedByAccount", "async function"],
  ["convex/lib/rentalCreditReservationIntegrity.ts", "assertRentalCreditReservationIntegrity", "function"],
  ["convex/lib/lateFee.ts", "hasAmbiguousLateRate", "function"],
  ["convex/lib/verificationReuse.ts", "verificationRecordMatchesSource", "function"],
  ["convex/lib/restrictedIdentityMatch.ts", "restrictedIdentitySourcePending", "async function"],
  ["convex/lib/paidRentalConfirmation.ts", "queuePaidRentalConfirmation", "async function"],
  ["convex/lib/accountSessionRevocation.ts", "revokeAccountSession", "async function"],
  ["convex/lib/gafferBookingGuidance.ts", "rentalRefundStatusRecovery", "function"],
  ["convex/activeExchangeInvoice.ts", "activeExchangeEmailRecipient", "async function"],
  ["convex/lib/rmv2SyncQueue.ts", "rmv2SyncIncidentGeneration", "function"],
  ["convex/lib/rmv2SyncQueue.ts", "rmv2SyncIncidentStage", "function"],
  ["convex/lib/rmv2SyncQueue.ts", "isRmv2SyncProgressNotice", "function"],
  ["convex/lib/rmv2SyncQueue.ts", "rmv2SyncIncidentEventKeys", "function"],
  ["convex/lib/rmv2SyncQueue.ts", "rmv2SyncIncidentNotifications", "async function"],
  ["convex/lib/rmv2SyncQueue.ts", "resolveRmv2SyncIncidentNotifications", "async function"],
  ["convex/lib/rmv2SyncQueue.ts", "isCanonicalRmv2SyncIncidentNotification", "async function"],
  ["convex/lib/rmv2SyncQueue.ts", "resolveRmv2SyncIncidentNotifications", "async function"],
  ["convex/adminPushDelivery.ts", "rmv2SyncPushTag", "function"],
  ...["weekendCapAfterSaving", "weekendCapAfterSwap", "weekendCapAtCheckout", "weekendCapRemainingPence"].map(name => ["convex/lib/weekendBenefitLedger.ts", name, "function"]),
  ["convex/lib/shared_stock_sync.ts", "hasFreshSharedStock", "async function"],
  ["convex/lib/sharedStockQuarantine.ts", "pickupStockNeedsReview", "async function"],
];
for (const [filename, name, kind] of helperChecks) {
  const helperSource = fs.readFileSync(path.join(root, filename), "utf8");
  assert.match(helperSource, new RegExp(`export ${kind} ${name}\\(`),
    `${filename}:${name} is a server-side helper, not an exposed Convex endpoint.`);
}
for (const filename of ["convex/adminNotifications.ts", "convex/managerNotifications.ts", "convex/ownerTelegram.ts"]) {
  const querySource = fs.readFileSync(path.join(root, filename), "utf8");
  assert.match(querySource, /export const beforeDelivery\s*=\s*internalQuery\(/,
    `${filename}:beforeDelivery remains a server-only pre-dispatch query, not a public action surface.`);
}
assert.match(fs.readFileSync(path.join(root, "convex/lib/rmv2SyncQueue.ts"), "utf8"), /export type Rmv2SyncIncidentStage\s*=/,
  "Rental Manager incident stages remain a type-only internal contract.");
assert.match(fs.readFileSync(path.join(root, "convex/lib/rentalInventory.ts"), "utf8"), /export class RentalCapacityConflictError extends RentalInventoryUnavailableError/,
  "Capacity conflict is a server-side error class, not an exposed Convex endpoint.");
const waiverSource = fs.readFileSync(path.join(root, "convex/lib/strictDepositWaiver.ts"), "utf8");
assert.match(fs.readFileSync(path.join(root, "convex/lib/rentalContextEmail.ts"), "utf8"), /export type RefundNoticeFence\s*=/);
assert.match(fs.readFileSync(path.join(root, "convex/rentalOperations.ts"), "utf8"), /export const refundEmailStatusCurrent\s*=\s*internalQuery\(/,
  "Refund notice status checks remain server-only.");
assert.match(waiverSource, /export \{ checkoutCreditFullyCoversDue \}/,
  "The clean-rental predicate remains available to waiver code through its reviewed helper re-export.");
const mailerSource = fs.readFileSync(path.join(root, "convex/lib/mailer.ts"), "utf8");
assert.match(mailerSource, /export function deliveryMessageId\(/,
  "The stable mail message ID remains available as a pure internal helper.");
assert.doesNotMatch(mailerSource, /export const deliveryMessageId\s*=\s*(?:query|mutation|action|httpAction|internalQuery|internalMutation|internalAction)\(/,
  "The stable mail message ID helper is not exposed as a callable Convex endpoint.");
for (const required of [
  "call convex/checkout.ts:securityChargeState.evidenceOptions",
  "export convex/bookings.ts:returnEvidenceAccessAttempt",
  "export convex/bookings.ts:returnEvidenceLinkFiles",
  "export convex/bookings.ts:returnStatementEvidenceContext",
  "export convex/emailInbox.ts:prepareRentalEmailThread",
  "export convex/emailInbox.ts:finishRentalEmailThread",
  "export convex/emailInbox.ts:prepareRentalContextEmail",
  "export convex/emailInbox.ts:finishRentalContextEmail",
]) assert(actualSet.has(required), `Return/email access inventory missed ${required}`);
const creditSource = fs.readFileSync(path.join(root, "convex/lib/checkoutCredit.ts"), "utf8");
const reviewAvatarSource = fs.readFileSync(path.join(root, "convex/lib/reviewAvatar.ts"), "utf8");
assert.match(reviewAvatarSource, /export async function uploadedReviewAvatar\(/,
  "Eligible review photos are resolved by an internal helper, not a callable Convex endpoint.");
assert.match(reviewAvatarSource, /export function consentedReviewAvatar\(/,
  "Exact photo consent is resolved by an internal helper, not a callable Convex endpoint.");
assert.match(fs.readFileSync(path.join(root, "convex/lib/chatCaseArchive.ts"), "utf8"), /export async function chatCaseArchiveStatus\(/,
  "The case archive ownership lookup stays an internal helper, not a callable Convex endpoint.");
for (const [file, name, kind] of [
  ["historicalCheckoutRecovery.ts", "candidate", "internalQuery"],
  ["historicalCheckoutRecovery.ts", "apply", "internalMutation"],
  ["historicalCheckoutRecoveryActions.ts", "recover", "internalAction"],
  ["rmv2_sync.ts", "forRmv2StockReviewFinance", "internalQuery"],
  ["rmv2_webhook.ts", "pushStockReviewFinancial", "internalAction"],
  ["verificationReuseRevocation.ts", "processPage", "internalMutation"],
  ["verificationReuseRevocation.ts", "recoverPage", "internalMutation"],
]) {
  const source = fs.readFileSync(path.join(root, "convex", file), "utf8");
  assert.match(source, new RegExp(`export const ${name}\\s*=\\s*${kind}\\(`), `${name} must remain internal-only`);
}
assert.match(fs.readFileSync(path.join(root, "convex/verificationReuseRevocation.ts"), "utf8"), /export async function queueReuseRevocation\(/,
  "Verification reuse revocation can only be scheduled by an internal helper, not a public endpoint.");
const managerHandoverSource=fs.readFileSync(path.join(root,"convex/bookings.ts"),"utf8");
for (const name of ["managerRecordHandover","managerCancelHandover"]) assert.match(managerHandoverSource,new RegExp(`export const ${name}\\s*=\\s*fencedInternalMutation\\(`),`${name} must remain internal-only`);
assert.match(managerHandoverSource,/!MANAGER_HANDOVER_ENABLED\s*\|\|\s*!SOURCE_LEVEL_FENCE_READY\s*\|\|\s*!MANAGER_HANDOVER_STOCK_FENCE_READY/,"New Manager handovers require all rollout and stock-authority fences.");
assert.match(fs.readFileSync(path.join(root,"shared/managerHandoverRollout.ts"),"utf8"),/MANAGER_HANDOVER_ENABLED\s*=\s*false/,"Do not enable Manager handover before cross-system qualification.");
assert.match(fs.readFileSync(path.join(root,"shared/managerHandoverRollout.ts"),"utf8"),/MANAGER_HANDOVER_STOCK_FENCE_READY\s*=\s*false/,"Do not enable stock authority before the cross-system lease and writers are qualified.");
assert.match(fs.readFileSync(path.join(root,"shared/managerHandoverRollout.ts"),"utf8"),/HANDOVER_MANIFEST_CAPTURE_ENABLED\s*=\s*false/,"Do not add optional checkout mapping reads before latency and failure behavior are qualified.");
const handoverManifestSource=fs.readFileSync(path.join(root,"convex/lib/handoverAllocationManifest.ts"),"utf8");
for (const name of ["buildInitialHandoverAllocationManifest","initialHandoverAllocationManifestMatches"]) assert.match(handoverManifestSource,new RegExp(`export async function ${name}\\(`),`${name} must remain a server-only helper, not a public endpoint`);
const revenueSyncSource = fs.readFileSync(path.join(root, "convex/lib/rentalRevenueSync.ts"), "utf8");
for (const helper of ["flushRevenueEvidenceSync", "queueRevenueEvidenceSync", "scheduleStockReviewFinancial"]) {
  assert.match(revenueSyncSource, new RegExp(`export async function ${helper}\\(`), `${helper} must remain an internal helper`);
}
for (const helper of ["checkoutCreditSpentPence", "checkoutMembershipCreditSpentPence"]) {
  assert.match(creditSource, new RegExp(`export function ${helper}\\(`),
    `${helper} remains a pure internal helper rather than a callable Convex endpoint.`);
}
const extensionsSource = fs.readFileSync(path.join(root, "convex/rentalExtensions.ts"), "utf8");
assert.match(extensionsSource, /export const state\s*=\s*query\([\s\S]*?hasRentalFinanceReadAccess\(ctx, token\)[\s\S]*?customer\(ctx, token, bookingId\)/,
  "Extension state must check the admin token or the renter's booking ownership.");
assert.match(fs.readFileSync(path.join(root, "convex/lib/weekendBenefitLedger.ts"), "utf8"), /export const WEEKEND_CAP_PENCE\s*=\s*\d/,
  "The weekend cap remains a constant rather than a callable Convex endpoint.");
assert.match(extensionsSource, /export const expirePendingCreditRequests\s*=\s*internalMutation\(/,
  "Expired extension-credit reservations can only be released through an internal mutation.");
const extensionPaymentsSource = fs.readFileSync(path.join(root, "convex/rentalExtensionPayments.ts"), "utf8");
assert.match(fs.readFileSync(path.join(root, "convex/verificationArchive.ts"), "utf8"), /export const syncReusedRentals\s*=\s*internalMutation\(/,
  "Archive readiness fanout must remain an internal-only mutation.");
assert.match(fs.readFileSync(path.join(root, "convex/verificationArchive.ts"), "utf8"), /export const syncProofExpiry\s*=\s*internalMutation\(/,
  "Archive proof expiry synchronization must remain internal-only.");
assert.match(extensionPaymentsSource, /export const sendLateOffer\s*=\s*action\([\s\S]*?internal\.adminAuth\.assertAdminInternal[\s\S]*?internal\.rentalExtensions\.createAdminLateOffer/,
  "Only an authenticated admin can send a late-extension offer.");
assert.match(extensionPaymentsSource, /export const acceptLateAndPay\s*=\s*action\([\s\S]*?api\.rentalExtensions\.acceptAdminLateOffer[\s\S]*?ensureSession/,
  "Late-extension payment requires the renter's guarded offer acceptance.");
assert.match(extensionPaymentsSource, /export const reconcile\s*=\s*internalAction\([\s\S]*?internal\.rentalExtensions\.expirePendingCreditRequests/,
  "The expiration mutation is invoked by the server-owned reconciliation action.");
assert(!actual.some(entry => entry.includes("api.rentalExtensions.expirePendingCreditRequests")),
  "No public API path invokes the pending-credit expiration mutation.");
const observationBookings = fs.readFileSync(path.join(root, "convex/bookings.ts"), "utf8");
assert.match(observationBookings, /export const assertReturnRefundObservationAccess\s*=\s*internalQuery\([\s\S]*?hasRentalFinanceReadAccess\(ctx, token\)/,
  "Provider observations use the same finance-read access as recorded refund status.");
const observationCheckout = fs.readFileSync(path.join(root, "convex/checkout.ts"), "utf8");
const observationStart = observationCheckout.indexOf("async function observeIssuedReturn(");
const observationEnd = observationCheckout.indexOf("/** Owner review only:", observationStart);
assert(observationStart >= 0 && observationEnd > observationStart, "Issued refund observation boundary must exist.");
const observationBoundary = observationCheckout.slice(observationStart, observationEnd);
assert.match(observationBoundary, /assertReturnRefundObservationAccess[\s\S]*?hasReturnStatement[\s\S]*?observeReturnRefunds/,
  "The shared action boundary checks finance access and an issued statement before provider reads.");
assert.match(observationBoundary, /export const observeIssuedReturnRefunds\s*=\s*action\([\s\S]*?observeIssuedReturn\(ctx, token, bookingId\)/,
  "The public recorded-return action routes through the shared read-only boundary.");
assert.doesNotMatch(observationBoundary, /runMutation|runAction|refunds\.create|sendMail|scheduler/,
  "Checking issued refunds must not mutate settlement, create refunds, schedule work or send messages.");
const file = "convex/adminAccountSessionV2.ts";
const source = ts.createSourceFile(file, fs.readFileSync(path.join(root, file), "utf8"), ts.ScriptTarget.Latest, true);
const gate = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "adminSessionMigrationReady");
assert.ok(gate?.body?.statements.length === 1 && ts.isReturnStatement(gate.body.statements[0]) &&
  gate.body.statements[0].expression?.kind === ts.SyntaxKind.FalseKeyword,
  "Do not enable the admin session cutover until every legacy path, identity boundary and external action is migrated and independently verified.");
assert.deepEqual({ added, removed }, { added: [], removed: [] }, "Admin migration inventory changed; review and update its baseline before any cutover.");
console.log(`PASS admin migration inventory (${actual.length} entries); the incomplete session cutover remains disabled.`);
