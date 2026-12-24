const assert = require("node:assert/strict");
require("node:child_process").execFileSync(process.execPath, [require("node:path").join(__dirname, "test-admin-renter-identity-session-v2.cjs")], { stdio: "inherit" });
const { load, db, put, tables } = require("./lib/rentalTestHarness.cjs");
const scheduled = [];
const ctx = {
  db,
  scheduler: {
    runAfter: async (_, ref, args) => scheduled.push({ ref, args }),
  },
};
const a = put("accounts", { _id: "account-a", email: "a@rental-test.invalid", normalizedEmail: "a@rental-test.invalid", emailVerifiedAt:Date.now() }),
  other = put("accounts", { _id: "account-b", email: "b@rental-test.invalid" });
put("normalized_account_email_migrations", { key: "accounts-v1", complete: true });
put("sessions", {
  token: "valid",
  accountId: a._id,
  expiresAt: Date.now() + 600000,
});
put("sessions", {
  token: "expired",
  accountId: a._id,
  expiresAt: Date.now() - 1,
});
put("sessions", { token: "invalid-expiry", accountId: a._id, expiresAt: NaN });
put("sessions", { token: "infinite-expiry", accountId: a._id, expiresAt: Infinity });
put("sessions", {
  token: "foreign",
  accountId: other._id,
  expiresAt: Date.now() + 600000,
});
const item = put("listings", {
  title: "Camera",
  reviewedImageUrls: ["https://images.example.test/camera-reviewed.jpg"],
  r2Images: ["https://images.example.test/camera-r2.jpg"],
  sourceImages: ["https://images.example.test/camera-source.jpg"],
  rentalContents: {
    included: ["Camera body"],
    optional: [],
    excluded: [],
    notes: [],
    status: "documented",
    sources: [],
  },
});
const booking = put("bookings", {
  guestEmail: a.email,
  status: "pending_payment",
  fulfilment: "delivery",
  deliveryLegs: "one_way",
  subtotal: 100,
  discount: 0,
  deliveryFee: 30,
  creditApplied: 10,
  membershipCreditApplied: 5,
  total: 120,
  depositAmount: 20,
  agreementDocs: [{kind:"cancellation",version:"2026-11-v26"}],
  lineItems: [
    {
      listingId: item._id,
      title: "Camera",
      start: Date.now() + 86400000,
      end: Date.now() + 86400000,
      qty: 1,
      pickupTime: "10:37",
      returnTime: "18:43",
      lineTotal: 100,
      physicalAllocation: { version: "component-allocation-v1", id: "private-allocation", replacementValuePence: 987654, components: [{ inventoryUnitId: "private-inventory-unit", qty: 1 }] },
    },
  ],
});
const second = put("bookings", {
  ...booking,
  _id: "second-rental",
  status: "returned",
});
const helper = load("convex/lib/rentalChat.ts"),
  chat = load("convex/chat.ts"),
  rental = load("convex/rentalChat.ts");
const { TRAFALGAR_PICKUP_AREA } = load("shared/pickupLocation.ts");
const { TRAFALGAR_PICKUP_ADDRESS, TRAFALGAR_PICKUP_INSTRUCTIONS } = load("convex/lib/pickupLocation.ts");
process.env.ADMIN_TOKEN = "fixture-owner-only";
(async () => {
  // The pending proposal witness must survive the 12-message model window but
  // must be rechecked atomically against the exact owned request on posting.
  const proposalBooking = put("bookings", { ...booking, _id: "bookings-proposal-witness", accountId: a._id, status: "active" });
  const proposalRequest = put("booking_change_requests", { bookingId: proposalBooking._id, accountId: a._id, type: "extend", status: "pending", requestedReturnTime: "19:25" });
  const proposalSource = put("messages", { accountId: a._id, bookingId: proposalBooking._id, sender: "renter", text: "Extension request", at: Date.now() - 60000, meta: { kind: "extension_request", requestId: proposalRequest._id, returnTime: "19:25" } });
  const laterProposalMessages = [];
  for (let i = 0; i < 15; i++) laterProposalMessages.push(put("messages", { accountId: a._id, bookingId: proposalBooking._id, sender: "renter", text: `Later message ${i}`, at: Date.now() - 10000 + i }));
  const latestProposalMessage = put("messages", { accountId: a._id, bookingId: proposalBooking._id, sender: "renter", text: "What did I propose?", at: Date.now() + 100 });
  const proposalContext = () => chat._gafferContext.handler(ctx, { accountId: a._id, focusBookingId: proposalBooking._id });
  const firstProposalContext = await proposalContext();
  assert.equal(firstProposalContext.booking.pendingExtension.renterProposedReturnTime, "19:25", "The exact older renter submission is projected");
  assert(!firstProposalContext.messages.some(message => message._id === proposalSource._id), "The proof comes from the exact request index, not the recent-message window");
  const replyWithProposal = snapshot => ({ accountId: a._id, bookingId: proposalBooking._id, replyTo: latestProposalMessage._id, generation: snapshot.gafferGeneration, replyEvidence: snapshot.replyEvidence, text: "Your proposed time was 19:25; it is not confirmed." });
  const scheduledBeforeProposal = scheduled.length;
  await db.patch(proposalSource._id, { meta: { ...proposalSource.meta, returnTime: "20:00" } });
  assert.equal(await chat._postBot.handler(ctx, replyWithProposal(firstProposalContext)), false, "A changed source message blocks the stale reply");
  assert.equal((await proposalContext()).booking.pendingExtension.renterProposedReturnTime, null, "A mismatched source clock is not attributed");
  await db.patch(proposalSource._id, { meta: { ...proposalSource.meta, returnTime: "19:25" } });
  const beforeDeletion = await proposalContext();
  await db.delete(proposalSource._id);
  assert.equal(await chat._postBot.handler(ctx, replyWithProposal(beforeDeletion)), false, "A deleted source message blocks the stale reply");
  assert.equal((await proposalContext()).booking.pendingExtension.renterProposedReturnTime, null, "A missing source cannot prove the proposal");
  assert(!tables.get("messages").some(message => message.bookingId === proposalBooking._id && message.sender === "bot" && message.text.includes("19:25")), "Neither stale answer was published");
  for (const message of [...laterProposalMessages, latestProposalMessage]) await db.delete(message._id);
  await db.delete(proposalRequest._id); await db.delete(proposalBooking._id);
  scheduled.length = scheduledBeforeProposal;
  const verificationBooking = put("bookings", {guestEmail:a.email, accountId:a._id, status:"pending_verification", verificationProvider:"didit", diditSessionId:"session-current", idVerifyStatus:"requires_input", verificationEvidenceRevision:12, verificationChecks:{identity:"approved",selfie:"approved",address:"requires_input",privateNote:"never disclose"}});
  const verificationMessage = put("messages", {accountId:a._id,bookingId:verificationBooking._id,sender:"system",text:"Please update a document",meta:{kind:"verification_update",status:"requires_input",verificationRevision:12},at:Date.now()});
  const verificationPage = () => rental.messages.handler(ctx,{token:"valid",bookingId:verificationBooking._id,paginationOpts:{numItems:10,cursor:null}});
  assert.deepEqual((await verificationPage()).page[0].currentVerificationChecks,{identity:"approved",selfie:"approved",address:"requires_input"},"Current check projection is an allowlist for this renter and revision");
  await db.patch(verificationBooking._id,{verificationChecks:{identity:"approved",selfie:"unknown-provider-result",address:"requires_input"}});
  assert.deepEqual((await verificationPage()).page[0].currentVerificationChecks,{identity:"approved",address:"requires_input"},"Unrecognized provider values are never reinterpreted as a decision");
  await db.patch(verificationBooking._id,{diditSessionId:undefined});
  assert.equal((await verificationPage()).page[0].currentVerificationChecks,undefined,"No session means no current document checks");
  await db.patch(verificationBooking._id,{diditSessionId:"session-current"});
  await assert.rejects(() => rental.messages.handler(ctx,{token:"foreign",bookingId:verificationBooking._id,paginationOpts:{numItems:10,cursor:null}}),/rental|booking|access|conversation/i,"Other accounts cannot read the verification conversation");
  await db.patch(verificationBooking._id,{diditProviderPendingRevision:13});
  assert.equal((await verificationPage()).page[0].currentVerificationChecks,undefined,"A pending provider decision never exposes old checks");
  const botUpload=put("messages",{accountId:a._id,bookingId:verificationBooking._id,sender:"bot",text:"Upload your proof of address now.",meta:{renterAction:{kind:"verification"}},at:Date.now()+1});
  const floatingThread=()=>chat.myThread.handler(ctx,{token:"valid",bookingId:verificationBooking._id});
  const pendingBotReply=(await floatingThread()).find(message=>message._id===botUpload._id);
  assert.match(pendingBotReply.text,/checking the latest verification result/i);
  assert.doesNotMatch(pendingBotReply.text,/upload your proof of address/i);
  assert.equal(pendingBotReply.meta.renterAction.kind,"verification","The exact rental status button still opens from floating chat");
  await db.patch(verificationBooking._id,{status:"cancelled",diditProviderPendingRevision:undefined});
  assert.match((await floatingThread()).find(message=>message._id===botUpload._id).text,/Online verification is closed/i);
  await db.patch(verificationBooking._id,{status:"pending_verification"});
  await db.delete(botUpload._id);
  await db.patch(verificationBooking._id,{diditProviderPendingRevision:undefined,verificationEvidenceRevision:13,diditSessionId:"session-replacement",verificationChecks:{identity:"approved"}});
  const oldSessionMessage=(await verificationPage()).page[0];
  assert.equal(oldSessionMessage.verificationSuperseded,true,"Session replacement makes prior revision historical");
  assert.equal(oldSessionMessage.currentVerificationChecks,undefined,"A historical message cannot borrow new-session checks");
  assert.match(oldSessionMessage.text,/Past verification update/);
  assert.doesNotMatch(oldSessionMessage.text,/Please update a document/,"An old document instruction is unavailable in the renter projection");
  assert.deepEqual(oldSessionMessage.meta,{kind:"verification_update",status:"requires_input"},"Only card identity survives on the historical message");
  await db.delete(verificationMessage._id);await db.delete(verificationBooking._id);
  await db.patch(a._id, { phone: "+44 20 1234 5678" });
  await db.patch(booking._id, { guestPhone: "+44 7700 900123" });
  ctx.storage = { getUrl: async storageId => `https://storage.example.invalid/${storageId}` };
  const consentedGooglePhoto = "https://lh3.googleusercontent.com/consented-renter-avatar";
  const diditSelfieStorageId = "private-didit-selfie-only";
  const avatarVerificationArchive = put("verification_archives", {
    bookingId: booking._id,
    accountId: a._id,
    sessionId: "synthetic-didit-session",
    email: a.email,
    source: "didit",
    status: "complete",
    attempts: 1,
    dueAt: Date.now(),
    createdAt: Date.now(),
  });
  put("verification_documents", {
    archiveId: avatarVerificationArchive._id,
    bookingId: booking._id,
    accountId: a._id,
    sessionId: "synthetic-didit-session",
    kind: "selfie-1-reference_image",
    storageId: diditSelfieStorageId,
    sha256: "a".repeat(64),
    size: 12,
    contentType: "image/jpeg",
    savedAt: Date.now(),
  });
  await db.patch(a._id, { googleAvatarUrl: consentedGooglePhoto });
  const ownerThread = await rental.messages.handler(ctx, { token: "fixture-owner-only", admin: true, bookingId: booking._id, paginationOpts: { numItems: 10, cursor: null } });
  assert.equal(ownerThread.renter.phone, "+44 7700 900123", "the booking phone is visible to the owner");
  assert.equal(ownerThread.renter.photo, consentedGooglePhoto, "the renter chat shares only the account's consented profile image");
  assert.notEqual(ownerThread.renter.photo, `https://storage.example.invalid/${diditSelfieStorageId}`, "a retained Didit selfie never becomes a shared chat avatar");
  const renterThread = await rental.messages.handler(ctx, { token: "valid", bookingId: booking._id, paginationOpts: { numItems: 10, cursor: null } });
  assert.equal(renterThread.renter.phone, null, "the owner-only contact is never sent to renter clients");
  assert.equal(renterThread.renter.photo, consentedGooglePhoto, "the renter can see their consented profile image in their own chat");
  assert.equal(renterThread.caseArchivedAt, null, "the renter chat never receives the admin case-archive marker");
  await db.patch(a._id, { avatarStorageId: "renter-uploaded-profile-photo", avatarOwnedStorageId: "renter-uploaded-profile-photo" });
  const uploadedAvatarThread = await rental.messages.handler(ctx, { token: "valid", bookingId: booking._id, paginationOpts: { numItems: 10, cursor: null } });
  assert.equal(uploadedAvatarThread.renter.photo, "https://storage.example.invalid/renter-uploaded-profile-photo", "a renter-uploaded profile image takes precedence in their chat once it is account-bound");
  const archivedAt=Date.now()-1000;const oldSchedule="Recorded scheduled pickup details (not confirmation that the rental can proceed):\n• Camera: 10:37";
  const archiveThread=put("chat_threads",{accountId:a._id,bookingId:booking._id,escalated:false,updatedAt:archivedAt,caseArchivedAt:archivedAt,lastMessage:oldSchedule,lastSender:"bot"});
  const oldScheduleMessage=put("messages",{accountId:a._id,bookingId:booking._id,sender:"bot",text:oldSchedule,at:archivedAt});
  const archivedOwner=await rental.messages.handler(ctx,{token:"fixture-owner-only",admin:true,bookingId:booking._id,paginationOpts:{numItems:10,cursor:null}});
  const archivedRenter=await rental.messages.handler(ctx,{token:"valid",bookingId:booking._id,paginationOpts:{numItems:10,cursor:null}});
  assert.equal(archivedOwner.caseArchivedAt,archivedAt,"Admins can see the permanent archive marker on the rental chat");
  assert.equal(archivedRenter.caseArchivedAt,null,"The archive marker is not exposed to renters");
  const renterBooking = await rental.getConversation.handler(ctx, { token: "valid", bookingId: booking._id });
  assert.equal(renterBooking.items[0].physicalAllocation, undefined, "Renter conversation projections must not expose internal allocation or replacement values");
  assert.equal(renterBooking.items[0].title, "Camera");
  assert.equal(renterBooking.items[0].qty, 1);
  assert.equal(renterBooking.items[0].lineTotal, 100);
  const renterRentals = await rental.mine.handler(ctx, { token: "valid" });
  const ownedRental = renterRentals.find(row => row._id === booking._id);
  assert.equal(ownedRental.items[0].pickupTime, "10:37", "Renters can see their selected pickup time before handover approval");
  assert.equal(ownedRental.items[0].returnTime, "18:43", "Renters can see their selected return time before handover approval");
  assert.match(ownedRental.lastMessage, /not confirmation/i, "The schedule preview does not imply the pending rental is confirmed");
  assert.equal(ownedRental.handoverDetails, null, "The address and contact remain gated");
  assert.equal(renterRentals.find(row => row._id === booking._id).items[0].physicalAllocation, undefined, "Legacy account rental lists use the same private projection");
  const renterPage = await rental.minePage.handler(ctx, { token: "valid", paginationOpts: { numItems: 10, cursor: null } });
  assert.equal(renterPage.page.find(row => row._id === booking._id).items[0].physicalAllocation, undefined, "Paginated account rental lists use the same private projection");
  const adminBooking = await rental.getConversation.handler(ctx, { token: "fixture-owner-only", bookingId: booking._id, admin: true });
  assert.equal(adminBooking.items[0].physicalAllocation.id, "private-allocation", "The authenticated admin projection retains its allocation data");
  assert.equal(adminBooking.items[0].pickupTime,"10:37","Admins retain the recorded handover time");
  delete booking.lineItems[0].pickupTime; delete booking.lineItems[0].returnTime;
  await db.delete(oldScheduleMessage._id); await db.patch(archiveThread._id,{lastMessage:undefined,lastSender:undefined});
  assert.equal(await rental.getConversation.handler(ctx, { token: "foreign", bookingId: booking._id }), null, "A forwarded rental link cannot disclose another account's conversation");
  assert.equal(await rental.getConversation.handler(ctx, { token: "valid", bookingId: "not-a-booking-id" }), null, "Malformed deep links are safely unavailable");
  assert.equal(await rental.getConversation.handler(ctx, { token: "expired", bookingId: booking._id }), null, "An expired session cannot open a rental link");
  assert.deepEqual(renterBooking.items[0].imageSources, [
    "https://images.example.test/camera-reviewed.jpg",
    "https://images.example.test/camera-r2.jpg",
  ], "each rental chat item uses its exact listing's approved photo and catalog fallback");
  assert.equal(renterBooking.items[0].heroImage, "https://images.example.test/camera-reviewed.jpg");
  const contactBooking = put("bookings", {
    accountId: a._id,
    guestEmail: a.email,
    status: "pending_verification",
    fulfilment: "pickup",
    lineItems: [{ listingId: item._id, title: "Camera", start: Math.floor(Date.now() / 86400000) * 86400000 + 86400000, end: Math.floor(Date.now() / 86400000) * 86400000 + 172800000, pickupTime: "10:00", qty: 1, physicalAllocation: { version: "component-allocation-v1", id: "admin-inbox-allocation", replacementValuePence: 123456, components: [] } }],
  });
  const pendingVerificationPage = await rental.adminPage.handler(ctx, {
    token: "fixture-owner-only",
    stage: "pending_verification",
    paginationOpts: { numItems: 10, cursor: null },
  });
  assert(pendingVerificationPage.page.some((rental) => rental._id === contactBooking._id), "the admin verification-pending filter returns paid rentals awaiting Didit instead of rejecting the visible stage");
  const pendingCard = pendingVerificationPage.page.find((rental) => rental._id === contactBooking._id);
  assert.equal(pendingCard.items[0].physicalAllocation.id, "admin-inbox-allocation", "The authenticated paginated admin list retains allocation data");
  const unclaimedRental = put("bookings", {
    ...contactBooking,
    _id: "bookings-pending-account-confirmation",
    accountAccessRequired: true,
  });
  const explicitOwnerRental = put("bookings", {
    ...contactBooking,
    _id: "bookings-explicit-account",
    guestEmail: other.email,
  });
  const pendingRentalDirectory = () => rental.adminPage.handler(ctx, {
    token: "fixture-owner-only", stage: "pending_verification", paginationOpts: { numItems: 10, cursor: null },
  });
  const ownerDirectoryRows = (await pendingRentalDirectory()).page;
  const conversationById = bookingId => rental.getConversation.handler(ctx, { token: "fixture-owner-only", bookingId, admin: true });
  assert.equal(ownerDirectoryRows.find(row => row._id === unclaimedRental._id).accountId, null, "A pending account cannot be guessed from checkout email in the admin directory");
  assert.equal((await conversationById(unclaimedRental._id)).accountId, null, "An otherwise valid rental is still visible by deep link while awaiting email confirmation");
  const explicitOwnerRow = ownerDirectoryRows.find(row => row._id === explicitOwnerRental._id);
  assert.equal(explicitOwnerRow.accountId, a._id, "An explicit rental owner takes precedence over a different account with the guest email");
  assert.equal(explicitOwnerRow.accountId, (await conversationById(explicitOwnerRental._id)).accountId, "A directory click and a direct link use the same authorizing account");
  assert.equal(await rental.getSendAttempt.handler(ctx, { token: "fixture-owner-only", bookingId: explicitOwnerRental._id, accountId: explicitOwnerRow.accountId, admin: true }), null, "The directory owner can open the real send status query");
  assert(Array.isArray(await rental.ownerRenterActions.handler(ctx, { token: "fixture-owner-only", bookingId: explicitOwnerRental._id, accountId: explicitOwnerRow.accountId })), "The directory owner can load real renter request actions");
  await db.patch(unclaimedRental._id, {accountAccessEmailVerifiedAt: Date.now()});
  assert.equal((await pendingRentalDirectory()).page.find(row => row._id === unclaimedRental._id).accountId, a._id, "Email confirmation enables the pending rental chat");
  assert.equal((await rental.adminPage.handler(ctx, { token: "fixture-owner-only", paginationOpts: { numItems: 20, cursor: null } })).page.find(row => row._id === booking._id).accountId, a._id, "Previously verified unique email ownership still resolves for legacy rentals");
  await db.delete(unclaimedRental._id);
  await db.delete(explicitOwnerRental._id);

  put("chat_threads", { accountId: a._id, bookingId: contactBooking._id, escalated: false, updatedAt: Date.now(), lastMessage: "Fixture message" });
  const adminInbox = await rental.adminInbox.handler(ctx, { token: "fixture-owner-only" });
  assert.equal(adminInbox.items.find(row => row._id === contactBooking._id).items[0].physicalAllocation.id, "admin-inbox-allocation", "The authenticated inbox keeps its admin projection");
  assert.equal(adminInbox.items.find(row => row._id === contactBooking._id).verifiedRenterEmail, a.email);
  for (const patch of [
    { emailVerificationRequired: true, emailVerifiedAt: 1 },
    { emailVerificationRequired: false, emailVerifiedAt: Date.now() + 60_000 },
  ]) {
    await db.patch(a._id, patch);
    const inbox = await rental.adminInbox.handler(ctx, { token: "fixture-owner-only" });
    assert.equal(inbox.items.find(row => row._id === contactBooking._id).verifiedRenterEmail, null, "The inbox cannot mark an unverified email as verified");
    assert.equal((await conversationById(contactBooking._id)).verifiedRenterEmail, null, "Direct owner reads use the same verified-email rule");
  }
  await db.patch(a._id, { emailVerificationRequired: false, emailVerifiedAt: 1 });
  const duplicateVerified = put("accounts", { email: a.email, normalizedEmail: a.email, emailVerifiedAt: 1 });
  assert.equal((await rental.adminInbox.handler(ctx, { token: "fixture-owner-only" })).items.find(row => row._id === contactBooking._id).verifiedRenterEmail, null, "Duplicate source accounts cannot be cross-linked by email");
  assert.equal((await conversationById(contactBooking._id)).verifiedRenterEmail, null, "Direct owner reads also reject duplicate email ownership");
  await db.delete(duplicateVerified._id);
  const migration = tables.get("normalized_account_email_migrations")[0];
  await db.patch(migration._id, { complete: false });
  assert.equal((await rental.adminInbox.handler(ctx, { token: "fixture-owner-only" })).items.find(row => row._id === contactBooking._id).verifiedRenterEmail, null, "The verified-email projection fails closed until the normalized-email index is complete");
  await db.patch(migration._id, { complete: true });
  const cachedRows = Array.from({ length: 5 }, (_, i) => {
    const rentalCopy = put("bookings", { ...contactBooking, _id: `cache-fixture-${i}` });
    const thread = put("chat_threads", { accountId: a._id, bookingId: rentalCopy._id, updatedAt: Date.now() + i, lastMessage: "Fixture" });
    return { rentalCopy, thread };
  });
  let migrationReads = 0;
  const countedCtx = { ...ctx, db: { ...db, query: table => { if (table === "normalized_account_email_migrations") migrationReads++; return db.query(table); } } };
  const cachedInbox = await rental.adminInbox.handler(countedCtx, { token: "fixture-owner-only" });
  assert(cachedRows.every(({ rentalCopy }) => cachedInbox.items.some(row => row._id === rentalCopy._id)));
  assert.equal(migrationReads, 1, "A single inbox read verifies a repeated account once");
  for (const { rentalCopy, thread } of cachedRows) { await db.delete(thread._id); await db.delete(rentalCopy._id); }
  contactBooking.lineItems[0].pickupTime = "25:00";
  const invalidTimeInbox = await rental.adminInbox.handler(ctx, { token: "fixture-owner-only" });
  assert.equal(invalidTimeInbox.items.find(row => row._id === contactBooking._id).items[0].stockAvailability, null, "A malformed historical clock leaves stock unknown without breaking the admin inbox");
  contactBooking.lineItems[0].pickupTime = "10:00";
  assert.equal(pendingCard.items[0].heroImage, "https://images.example.test/camera-reviewed.jpg", "the restored pending row carries the actual listing photo");
  assert.deepEqual(pendingCard.items[0].imageSources, [
    "https://images.example.test/camera-reviewed.jpg",
    "https://images.example.test/camera-r2.jpg",
  ], "pending verification cards retain approved photo and exact-listing fallback images");
  put("messages", {
    accountId: a._id,
    bookingId: contactBooking._id,
    sender: "owner",
    text: `Pickup address: ${TRAFALGAR_PICKUP_ADDRESS}\n${TRAFALGAR_PICKUP_INSTRUCTIONS}\nhttps://www.google.com/maps/search/The+Grand+Building`,
    at: Date.now(),
  });
  assert.equal((await rental.getConversation.handler(ctx, { token: "valid", bookingId: contactBooking._id })).handoverDetails, null, "pickup address and support contact stay hidden before payment, verification, and confirmation");
  const {rentalStageLabel}=load('shared/rentalReadiness.ts');
  const approvedReview=put('bookings',{...contactBooking,_id:'bookings-chat-confirmation-stock-review',status:'pending_verification',checkoutPaidAt:Date.now()-2000,verificationProvider:'didit',idVerificationSource:'didit',idVerifyStatus:'verified',idVerifiedAt:Date.now()-1000,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},verificationConfirmationIssue:'manager_capacity_conflict',lineItems:[{title:'Camera',start:Math.floor(Date.now()/86400000)*86400000+3*86400000,end:Math.floor(Date.now()/86400000)*86400000+4*86400000,pickupTime:'10:00',returnTime:'18:00',qty:1}]});
  const blockedConfirmation=await rental.getConversation.handler(ctx,{token:'valid',bookingId:approvedReview._id});
  assert.equal(rentalStageLabel(blockedConfirmation),'Equipment reservation needs review','The chat surfaces a paid reservation conflict rather than suggesting normal booking finalization');
  assert.equal(blockedConfirmation.handoverDetails,null);
  const preGateGafferContext = await chat._gafferContext.handler(ctx, { accountId: a._id, focusBookingId: contactBooking._id });
  assert.equal(preGateGafferContext.pickupArea, TRAFALGAR_PICKUP_AREA, "Gaffer can share the public Trafalgar Square area before the booking passes its gates");
  assert.equal(preGateGafferContext.location, null);
  assert.equal(preGateGafferContext.booking.verification.windowClosed, false);
  const oldPickup = contactBooking.lineItems;
  await db.patch(contactBooking._id, { lineItems: oldPickup.map(line => ({
    ...line, start: line.start - 4 * 86400000, end: line.end - 4 * 86400000,
  })) });
  const closedGaffer = await chat._gafferContext.handler(ctx, { accountId:a._id, focusBookingId:contactBooking._id });
  assert.equal(closedGaffer.booking.verification.windowClosed, true, "Gaffer reads the calendar cutoff without waiting for a late provider decision");
  assert.notEqual(closedGaffer.replyEvidence, preGateGafferContext.replyEvidence);
  await db.patch(contactBooking._id, { verificationLateOverrideAt: Date.now() });
  assert.equal((await chat._gafferContext.handler(ctx, { accountId:a._id, focusBookingId:contactBooking._id })).booking.verification.windowClosed, false, "The existing admin override reopens the verification guidance");
  await db.patch(contactBooking._id, { lineItems:oldPickup, verificationLateOverrideAt:undefined });

  assert.doesNotMatch(JSON.stringify(preGateGafferContext.messages), /The Grand Building|Waterstones|WC2N\s*5EJ|google\.com\/maps\/search/i, "historical owner chat with exact pickup details is scrubbed before reaching Gaffer");
  await db.patch(contactBooking._id, { status: "confirmed", paidConfirmedAt: Date.now() });
  assert.equal((await rental.getConversation.handler(ctx, { token: "valid", bookingId: contactBooking._id })).handoverDetails, null, "payment and confirmation alone do not disclose handover details before verification");
  const futureCancelled=put("bookings",{...contactBooking,_id:"bookings-future-cancelled-verification",status:"cancelled",idVerifyStatus:"requires_input",verificationEvidenceRevision:4,lineItems:[{title:"Camera",start:Date.now()+86400000,end:Date.now()+2*86400000,pickupTime:"10:00"}]});
  const oldUpload=put("messages",{bookingId:futureCancelled._id,accountId:a._id,sender:"system",text:"Upload a new document.",meta:{kind:"verification_update",status:"requires_input",verificationRevision:4},at:Date.now()});
  assert.equal((await rental.getConversation.handler(ctx,{token:"valid",bookingId:futureCancelled._id})).verificationWindowClosed,true,"A cancelled booking hides the upload action even before the original pickup date");
  const cancelledHistory=await rental.messages.handler(ctx,{token:"valid",bookingId:futureCancelled._id,paginationOpts:{numItems:10,cursor:null}});
  const cancelledUpdate=cancelledHistory.page.find(row=>row._id===oldUpload._id);
  assert.equal(cancelledUpdate.verificationSuperseded,true);
  assert.doesNotMatch(cancelledUpdate.text,/Upload a new document/,"Only historical status reaches the original renter after cancellation");
  await db.patch(contactBooking._id, {
    status: "pending_verification",
    idVerifyStatus: "verified",
    idVerificationSource: "didit",
    verificationProvider: "didit",
    idVerifiedAt: Date.now(),
    verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
  });
  assert.equal((await rental.getConversation.handler(ctx, { token: "valid", bookingId: contactBooking._id })).handoverDetails, null, "a fully passed Didit result still does not disclose handover details while booking remains unconfirmed");
  await db.patch(contactBooking._id, { status: "confirmed" });
  await db.patch(contactBooking._id, { diditProviderPendingRevision: 1 });
  assert.equal((await rental.getConversation.handler(ctx, { token: "valid", bookingId: contactBooking._id })).verificationChecks, null, "a pending provider reread hides stale document results from the renter");
  assert.equal((await rental.getConversation.handler(ctx, { token: "fixture-owner-only", admin: true, bookingId: contactBooking._id })).verificationChecks.identity, "approved", "the admin can still inspect the previous results");
  await db.patch(contactBooking._id, { diditProviderPendingRevision: undefined });
  assert.equal((await rental.getConversation.handler(ctx, { token: "valid", bookingId: contactBooking._id })).verificationChecks.identity, "approved", "reconciled document results appear again");
  const reuseSource = put("bookings", { accountId:a._id, verificationProvider:"didit", idVerificationSource:"didit", idVerifyStatus:"verified", diditSessionId:"source-session", idVerifiedAt:contactBooking.idVerifiedAt, verificationChecks:{identity:"approved",selfie:"approved",address:"approved"}, diditProviderPendingRevision:2 });
  await db.patch(contactBooking._id, { accountId:a._id, idVerificationSource:"reused_didit", verificationReusedFrom:reuseSource._id, verificationReusedSourceSessionId:"source-session" });
  assert.equal((await rental.getConversation.handler(ctx, { token:"valid", bookingId:contactBooking._id })).verificationChecks, null, "a pending reused source hides stale results even with source rollout disabled");
  await db.patch(reuseSource._id, { diditProviderPendingRevision:undefined });
  assert.equal((await rental.getConversation.handler(ctx, { token:"valid", bookingId:contactBooking._id })).verificationChecks.identity, "approved", "the exact reconciled source restores the results");
  await db.patch(contactBooking._id, { idVerificationSource:"didit", verificationReusedFrom:undefined, verificationReusedSourceSessionId:undefined });
  const confirmedHandover = (await rental.getConversation.handler(ctx, { token: "valid", bookingId: contactBooking._id })).handoverDetails;
  assert.match(confirmedHandover.pickupAddress, /Trafalgar Square/);
  assert.equal(confirmedHandover.returnAddress, confirmedHandover.pickupAddress);
  assert.match(confirmedHandover.phone, /^\+44/);
  assert.match(confirmedHandover.pickupInstructions, /Waterstones bookstore/);
  // Real reminder payloads contain raw schedule instants in metadata. They
  // must be checked internally before projection, never returned after the
  // same booking loses its handover clearance.
  const beforeReminderLines = contactBooking.lineItems;
  await db.patch(contactBooking._id, { lineItems: beforeReminderLines.map(line => ({ ...line, returnTime: "18:00" })) });
  const { rentalChatReminderPlan, rentalChatReminderKey } = load("shared/rentalChatReminders.ts");
  const reminderEvents = rentalChatReminderPlan(contactBooking).filter(event => event.kind === "pickup" || event.kind === "return");
  assert.equal(reminderEvents.length, 2);
  const reminderMessages = [];
  for (const event of reminderEvents) {
    reminderMessages.push(put("messages", { accountId: a._id, bookingId: contactBooking._id, sender: "system", at: Date.now() + reminderMessages.length + 100,
      text: event.kind === "pickup" ? "Scheduled pickup: 10:00 London time. Items: 1× Camera." : "Return: 18:00 London time. Items: 1× Camera.",
      meta: { kind: "rental_chat_reminder", reminderKind: event.kind, reminderDueAt: event.dueAt,
        reminderKey: await rentalChatReminderKey(event.key), reminderLines: event.lines, reminderHandover: event.kind === "pickup" ? "pickup" : "return" } }));
  }
  const reminderFeeds = [
    () => rental.messages.handler(ctx, { token: "valid", bookingId: contactBooking._id, paginationOpts: { numItems: 10, cursor: null } }).then(result => result.page),
    () => chat.myThread.handler(ctx, { token: "valid", bookingId: contactBooking._id }),
  ];
  for (const feed of reminderFeeds) for (const original of reminderMessages) {
    const displayed = (await feed()).find(row => row._id === original._id);
    assert.equal(displayed.text, original.text, "Cleared renters retain their reminder text");
    assert.deepEqual(displayed.meta.reminderLines, original.meta.reminderLines, "Cleared reminder matching keeps the original line metadata");
    assert.equal(displayed.reminderNeedsChecking, undefined, "Current reminder freshness uses its internal metadata");
  }
  await db.patch(contactBooking._id, { idVerifyStatus: "requires_input" });
  for (const feed of reminderFeeds) for (const original of reminderMessages) {
    const displayed = (await feed()).find(row => row._id === original._id);
    assert.match(displayed.text, /Check your rental status before pickup/);
    assert.match(displayed.text, original.meta.reminderKind === "pickup" ? /10:00/ : /18:00/, "Selected times remain available to the renter");
    assert.doesNotMatch(displayed.text, /Trafalgar|\+44 7933 019849/, "Uncleared reminders do not reveal handover contact details");
  }
  const adminReminderPage = await rental.messages.handler(ctx, { token: "fixture-owner-only", admin: true, bookingId: contactBooking._id, paginationOpts: { numItems: 10, cursor: null } });
  for (const original of reminderMessages) {
    const adminReminder = adminReminderPage.page.find(row => row._id === original._id);
    assert.equal(adminReminder.text, original.text, "Admin history retains the stored reminder");
    assert.deepEqual(adminReminder.meta.reminderLines, original.meta.reminderLines, "Admin retains internal reminder evidence");
    await db.delete(original._id);
  }
  await db.patch(contactBooking._id, { idVerifyStatus: "verified", lineItems: beforeReminderLines });
  const approvalAt = contactBooking.idVerifiedAt;
  await db.patch(contactBooking._id, { verificationEvidenceRevision: 12 });
  const approvalUpdate = put("messages", {
    accountId: a._id, bookingId: contactBooking._id, sender: "system",
    text: `Verification approved. ${TRAFALGAR_PICKUP_ADDRESS}`, at: Date.now(),
    meta: { kind: "verification_update", status: "verified", verificationRevision: 12, supportPhone: confirmedHandover.phone,
      pickupMapUrl: "https://www.google.com/maps/search/The+Grand+Building" },
  });
  const approvalFeeds = [
    () => rental.messages.handler(ctx, { token: "valid", bookingId: contactBooking._id, paginationOpts: { numItems: 10, cursor: null } }).then(result => result.page),
    () => chat.myThread.handler(ctx, { token: "valid", bookingId: contactBooking._id }),
  ];
  for (const feed of approvalFeeds) {
    const approval = async () => (await feed()).find(row => row._id === approvalUpdate._id);
    assert.equal((await approval()).verificationSuperseded, undefined, "A covered pickup keeps its current approval card");
    const schedule = contactBooking.lineItems;
    await db.patch(contactBooking._id, { lineItems: schedule.map(line => ({
      ...line, start: line.start + 92 * 86400000, end: line.end + 92 * 86400000,
    })) });
    const renewal = await approval();
    assert.equal(renewal.verificationSuperseded, undefined, "The latest approval remains actionable when the revised pickup requires renewal");
    assert.equal(renewal.meta.pickupIssue, "expires");
    assert.match(renewal.text, /does not cover the current pickup time/i);
    assert.equal(renewal.meta.supportPhone, undefined);
    assert.equal(renewal.meta.pickupMapUrl, undefined);
    assert.doesNotMatch(renewal.text, /The Grand Building|Waterstones|WC2N\s*5EJ/i);
    await db.patch(contactBooking._id, { verificationEvidenceRevision: 13 });
    assert.equal((await approval()).verificationSuperseded, true, "Renewal guidance cannot revive a superseded approval");
    await db.patch(contactBooking._id, { lineItems: schedule, verificationEvidenceRevision: 12, idVerifiedAt: undefined });
    assert.equal((await approval()).verificationSuperseded, true, "A bare verified flag cannot show a current approval");
    await db.patch(contactBooking._id, { idVerifiedAt: approvalAt });
  }
  await db.patch(approvalUpdate._id, {
    text: `Verification approved. Collect at ${TRAFALGAR_PICKUP_ADDRESS}. Your pickup map and support contact are below.`,
    meta: {...approvalUpdate.meta, handoverMode:"pickup"},
  });
  await db.patch(contactBooking._id, { fulfilment:"delivery", deliveryLegs:"one_way", address:"1 Example Street, London" });
  for (const feed of approvalFeeds) {
    const approval = (await feed()).find(row => row._id === approvalUpdate._id);
    assert.equal(approval.verificationSuperseded, undefined, "Switching to one-way delivery preserves the current Didit approval");
    assert.equal(approval.meta.pickupMapUrl, undefined, "One-way delivery must not expose the old pickup map in chat even though return is in person");
    assert.equal(approval.meta.supportPhone, confirmedHandover.phone, "The cleared rental can still provide the team number");
    assert.doesNotMatch(approval.text, /collect at|your pickup map|The Grand Building/i, "Current delivery must not show old collection instructions");
  }
  assert.equal((await rental.getConversation.handler(ctx, { token:"valid", bookingId:contactBooking._id })).handoverDetails.returnAddress, TRAFALGAR_PICKUP_ADDRESS, "The current in-person return point remains available");
  await db.patch(contactBooking._id, { fulfilment:"pickup", deliveryLegs:undefined, address:undefined });
  await db.delete(approvalUpdate._id);
  await db.patch(contactBooking._id, { verificationEvidenceRevision: undefined });
  await db.patch(contactBooking._id, { fulfilment: "delivery", address: "1 Example Street, London", deliveryLegs: undefined });
  let deliveryHandover = (await rental.getConversation.handler(ctx, { token: "valid", bookingId: contactBooking._id })).handoverDetails;
  assert.equal(deliveryHandover.returnAddress, null, "an unknown delivery return leg must not invent a collection address");
  await db.patch(contactBooking._id, { deliveryLegs: "round_trip" });
  deliveryHandover = (await rental.getConversation.handler(ctx, { token: "valid", bookingId: contactBooking._id })).handoverDetails;
  assert.equal(deliveryHandover.returnAddress, "1 Example Street, London");
  await db.patch(contactBooking._id, { deliveryLegs: "one_way" });
  deliveryHandover = (await rental.getConversation.handler(ctx, { token: "valid", bookingId: contactBooking._id })).handoverDetails;
  assert.equal(deliveryHandover.returnAddress, TRAFALGAR_PICKUP_ADDRESS);
  await db.patch(contactBooking._id, { fulfilment: "pickup", address: undefined, deliveryLegs: undefined });
  await db.patch(contactBooking._id, { verificationLateBlockedAt: Date.now(), verificationLateBlockedProviderStatus: "Approved" });
  assert.equal((await rental.getConversation.handler(ctx, { token: "valid", bookingId: contactBooking._id })).handoverDetails, null, "a late-blocked provider approval hides handover even when old fields still say confirmed");
  const lateBlockedGafferContext = await chat._gafferContext.handler(ctx, { accountId: a._id, focusBookingId: contactBooking._id });
  assert.equal(lateBlockedGafferContext.location, null, "late-blocked bookings cannot pass handover details to Gaffer");
  assert.doesNotMatch(JSON.stringify(lateBlockedGafferContext.messages), /The Grand Building|Waterstones|WC2N\s*5EJ|google\.com\/maps\/search/i, "historical handover messages remain redacted after a late approval is blocked");
  await db.patch(contactBooking._id, { verificationLateBlockedAt: undefined, verificationLateBlockedProviderStatus: undefined });
  await db.patch(contactBooking._id, { verificationProvider: undefined });
  assert.equal((await rental.getConversation.handler(ctx, { token: "valid", bookingId: contactBooking._id })).handoverDetails, null, "missing Didit provenance must not disclose handover details even if the status says verified");
  await db.patch(contactBooking._id, { verificationProvider: "didit", verificationChecks: { identity: "approved", selfie: "approved", address: "requires_input" } });
  assert.equal((await rental.getConversation.handler(ctx, { token: "valid", bookingId: contactBooking._id })).handoverDetails, null, "an incomplete Didit check must not disclose handover details");
  await db.patch(contactBooking._id, { verificationChecks: { identity: "approved", selfie: "approved", address: "approved" } });
  await db.patch(contactBooking._id, { paidConfirmedAt: undefined });
  assert.equal((await rental.getConversation.handler(ctx, { token: "valid", bookingId: contactBooking._id })).handoverDetails, null, "the renter contact card closes if the paid-confirmation gate is absent");
  await db.patch(contactBooking._id, { paidConfirmedAt: Date.now(), status: "returned" });
  assert.equal((await rental.getConversation.handler(ctx, { token: "valid", bookingId: contactBooking._id })).handoverDetails, null, "handover details are not newly exposed after the rental is returned");
  assert.equal((await rental.getConversation.handler(ctx, { token: "valid", bookingId: contactBooking._id })).hasReturnStatement, false, "An unissued return statement is not available in chat");
  await db.patch(contactBooking._id, { returnStatement: { issuedAt: Date.now(), reference: "Fixture statement" } });
  const returnedConversation = await rental.getConversation.handler(ctx, { token: "valid", bookingId: contactBooking._id });
  assert.equal(returnedConversation.hasReturnStatement, true, "The owner can discover their issued return statement in chat");
  assert.equal(returnedConversation.returnStatement, undefined, "The chat projection exposes no statement data");
  assert.equal(await rental.getConversation.handler(ctx, { token: "foreign", bookingId: contactBooking._id }), null, "Another renter cannot discover the statement or chat");
  const statementNote = put("messages", { bookingId: contactBooking._id, accountId: a._id, sender: "system", text: "Your return statement is ready.", at: Date.now(),
    meta: { kind: "return_statement_ready", issuedAt: contactBooking.returnStatement.issuedAt } });
  const statementMeta = statementNote.meta;
  const statementMessages = [() => rental.messages.handler(ctx, { token: "valid", bookingId: contactBooking._id, paginationOpts: { numItems: 10, cursor: null } }).then(result => result.page),
    () => chat.myThread.handler(ctx, { token: "valid", bookingId: contactBooking._id })];
  for (const getMessages of statementMessages) {
    const ready = async () => (await getMessages()).find(row => row._id === statementNote._id)?.returnStatementReady;
    assert.equal(await ready(), true);
    await db.patch(statementNote._id, { meta: { ...statementMeta, issuedAt: statementMeta.issuedAt - 1 } });
    assert.equal(await ready(), undefined, "Earlier notices cannot open the latest statement");
    await db.patch(statementNote._id, { meta: statementMeta });
    await db.patch(contactBooking._id, { returnStatementEmailStatus: "suppressed" });
    assert.equal(await ready(), undefined);
    await db.patch(contactBooking._id, { returnStatementEmailStatus: undefined });
  }
  const returnStart = Date.now() - 1000;
  const refundRow = { status: "succeeded", paymentIntentId: "pi_security_fixture", stripeRefundId: "re_security_fixture", amountPence: 5000 };
  const savedStatement = contactBooking.returnStatement;
  await db.patch(contactBooking._id, { depositAmount: 50, returnDecision: { startedAt: returnStart },
    returnStatement: { ...savedStatement, depositRefundState: "succeeded", securityRefundedConfirmed: 50 }, depositReturnReceipts: [refundRow] });
  const refundNote = put("messages", { bookingId: contactBooking._id, accountId: a._id, sender: "system", text: "Refund completed.", at: Date.now(),
    meta: { kind: "security_refund_confirmed", source: "deposit", amountPence: 5000, returnStartedAt: returnStart } });
  for (const getMessages of statementMessages) {
    const receipt = async () => (await getMessages()).find(row => row._id === refundNote._id)?.securityRefund;
    assert.deepEqual(await receipt(), { source: "deposit", amountPence: 5000 });
    await db.patch(contactBooking._id, { depositReturnReceipts: [{ ...refundRow, status: "pending" }] });
    assert.equal(await receipt(), undefined, "A past chat message cannot confirm a pending refund");
    await db.patch(contactBooking._id, { depositReturnReceipts: [refundRow] });
  }
  await db.patch(contactBooking._id, { returnStatement: savedStatement, returnDecision: undefined, depositReturnReceipts: undefined });
  const generalThread = await rental.messages.handler(ctx, { token: "fixture-owner-only", admin: true, accountId: a._id, paginationOpts: { numItems: 10, cursor: null } });
  assert.equal(generalThread.renter.phone, "+44 20 1234 5678", "general conversations use the account phone");
  assert.equal(await rental.messages.handler(ctx, { token: "invalid", admin: true, bookingId: booking._id, paginationOpts: { numItems: 10, cursor: null } }), null);
  assert.equal(await rental.messages.handler(ctx, { token: "valid", admin: true, accountId: other._id, paginationOpts: { numItems: 10, cursor: null } }), null, "a renter cannot request the admin view of another account");
  assert.equal(await rental.messages.handler(ctx, { token: "valid", admin: true, accountId: a._id, bookingId: booking._id, paginationOpts: { numItems: 10, cursor: null } }), null, "a renter cannot elevate their own conversation to the admin view by setting admin=true");
  assert.equal(await rental.getConversation.handler(ctx, { token: "valid", bookingId: booking._id, admin: true }), null, "a renter cannot request the admin rental projection by setting admin=true");
  assert.deepEqual((await rental.adminPage.handler(ctx, { token: "valid", paginationOpts: { numItems: 10, cursor: null } })).page, [], "a renter token cannot open the owner rental directory");
  const emailLinkPage = { numItems: 10, cursor: null };
  assert.equal(await rental.messages.handler(ctx, { token: "invalid", bookingId: booking._id, paginationOpts: emailLinkPage }), null, "an emailed rental URL is not a bearer credential");
  await assert.rejects(rental.messages.handler(ctx, { token: "foreign", bookingId: booking._id, paginationOpts: emailLinkPage }), /not available/, "a different signed-in renter cannot read the linked booking conversation");
  assert(await rental.messages.handler(ctx, { token: "valid", bookingId: booking._id, paginationOpts: emailLinkPage }), "the verified booking owner can open their linked conversation");
  await assert.rejects(rental.setHandler.handler(ctx, { token: "valid", accountId: other._id, gaffer: false }), /unauthorized/, "a renter cannot take over another customer's conversation");
  await assert.rejects(rental.sendOwner.handler(ctx, { token: "valid", accountId: other._id, text: "Forged team reply" }), /unauthorized/, "a renter cannot send an owner message");
  assert.equal(await helper.accountForToken(ctx, "expired"), null);
  assert.equal(await helper.accountForToken(ctx, "invalid-expiry"), null, "Malformed expiry cannot authorize a private conversation");
  assert.equal(await helper.accountForToken(ctx, "infinite-expiry"), null, "An infinite expiry cannot authorize a private conversation");
  await assert.rejects(chat.send.handler(ctx, { token: "invalid-expiry", bookingId: booking._id, text: "Denied" }), /unauthorized/);
  await assert.rejects(
    chat.send.handler(ctx, {
      token: "expired",
      bookingId: booking._id,
      text: "Denied",
    }),
    /unauthorized/,
  );
  await assert.rejects(
    chat.send.handler(ctx, {
      token: "foreign",
      bookingId: booking._id,
      text: "Denied",
    }),
    /not available/,
  );
  await chat.send.handler(ctx, {
    token: "valid",
    bookingId: booking._id,
    text: "What is included?",
    requestId: "chat-request-0001",
  });
  const first = tables.get("messages").find(message => message.clientRequestId === "chat-request-0001");
  assert.equal(first.clientRequestId, "chat-request-0001");
  const scheduledAfterFirstSend = scheduled.length;
  const duplicate = await chat.send.handler(ctx, {
    token: "valid",
    bookingId: booking._id,
    text: "What is included?",
    requestId: "chat-request-0001",
  });
  assert.deepEqual(duplicate, { messageId: first._id, duplicate: true, handledByHuman: false }, "an ambiguous retry returns the original message and current handoff state");
  assert.equal(tables.get("messages").filter(message => message.clientRequestId === "chat-request-0001").length, 1, "an ambiguous retry cannot create a duplicate renter message");
  assert.equal(scheduled.length, scheduledAfterFirstSend, "an idempotent retry does not queue Gaffer twice");
  const retryThread = tables.get("chat_threads").find(thread => thread.accountId === a._id && thread.bookingId === booking._id);
  await db.patch(retryThread._id, { escalated: true });
  const humanRetry = await chat.send.handler(ctx, { token: "valid", bookingId: booking._id, text: "What is included?", requestId: "chat-request-0001" });
  assert.deepEqual(humanRetry, { messageId: first._id, duplicate: true, handledByHuman: true }, "a retry reflects a human taking over without sending the message again");
  assert.equal(scheduled.length, scheduledAfterFirstSend, "the handoff-state retry does not enqueue another reply");
  await db.patch(retryThread._id, { escalated: false });
  await assert.rejects(chat.send.handler(ctx, {
    token: "valid",
    bookingId: booking._id,
    text: "Different text",
    requestId: "chat-request-0001",
  }), /no longer matches/, "an idempotency key cannot be reused for changed content");
  await assert.rejects(chat.send.handler(ctx, {
    token: "valid",
    bookingId: second._id,
    text: "What is included?",
    requestId: "chat-request-0001",
  }), /no longer matches/, "an idempotency key cannot be replayed into another rental");
  assert.equal(scheduled[0].args.bookingId, booking._id);
  await helper.postRentalMessage(ctx, {
    accountId: a._id,
    bookingId: second._id,
    sender: "renter",
    text: "Another rental question",
  });
  put("messages", {
    accountId: other._id,
    bookingId: booking._id,
    sender: "renter",
    text: "Legacy forged foreign message",
    at: Date.now(),
    readByOwner: false,
  });
  const cx = await chat._gafferContext.handler(ctx, {
    accountId: a._id,
    focusBookingId: booking._id,
  });
  assert.equal(await chat._gafferRentalPlannerContext.handler(ctx, { accountId: a._id, bookingId: booking._id }), null, "the planner cannot infer missing handover times");
  await db.patch(booking._id, { pickupTime: "10:00", returnTime: "18:00", guestAddress: "PRIVATE-PLANNER-ADDRESS", stripePaymentMethodId: "PRIVATE-PLANNER-CARD" });
  assert.equal(await chat._gafferRentalPlannerContext.handler(ctx, { accountId: a._id, bookingId: booking._id }), null, "the external planner cannot receive booked clocks before payment, verification and confirmation");
  const priorPlannerGate = { status: booking.status, paidConfirmedAt: booking.paidConfirmedAt, verificationProvider: booking.verificationProvider, idVerifyStatus: booking.idVerifyStatus, idVerificationSource: booking.idVerificationSource, idVerifiedAt: booking.idVerifiedAt, verificationChecks: booking.verificationChecks };
  await db.patch(booking._id, { status: "confirmed", paidConfirmedAt: Date.now() - 2000, verificationProvider: "didit", idVerifyStatus: "verified", idVerificationSource: "didit", idVerifiedAt: Date.now() - 1000, verificationChecks: { identity: "approved", selfie: "approved", address: "approved" } });
  const planner = await chat._gafferRentalPlannerContext.handler(ctx, { accountId: a._id, bookingId: booking._id });
  assert.deepEqual(planner.lines, [{ listingId: item._id, title: "Camera", qty: 1, start: booking.lineItems[0].start, end: booking.lineItems[0].end, pickupTime: "10:00", returnTime: "18:00" }]);
  const readyPlannerGate = { status: booking.status, paidConfirmedAt: booking.paidConfirmedAt, idVerifyStatus: booking.idVerifyStatus, idVerificationSource: booking.idVerificationSource, idVerifiedAt: booking.idVerifiedAt, diditProviderPendingRevision: booking.diditProviderPendingRevision, verificationChecks: booking.verificationChecks };
  for (const [label, change] of [
    ["pending confirmation", { status: "pending_verification" }],
    ["missing payment", { paidConfirmedAt: undefined }],
    ["verification needs review", { idVerifyStatus: "manual_review" }],
    ["provider update pending", { diditProviderPendingRevision: 1 }],
    ["approval expires before pickup", { idVerifiedAt: Date.now() - 90 * 86400000 + 3600000 }],
    ["reused approval without a source", { idVerificationSource: "reused_didit" }],
    ["cancelled booking", { status: "cancelled" }],
  ]) {
    await db.patch(booking._id, { ...readyPlannerGate, ...change });
    assert.equal(await chat._gafferRentalPlannerContext.handler(ctx, { accountId: a._id, bookingId: booking._id }), null, `the planner cannot receive booked clocks with ${label}`);
  }
  await db.patch(booking._id, readyPlannerGate);
  const plannerLines = booking.lineItems;
  for (const field of ['pickupTime', 'returnTime']) {
    await db.patch(booking._id, { lineItems: [{ ...plannerLines[0], [field]: null }] });
    assert.equal(await chat._gafferRentalPlannerContext.handler(ctx, { accountId: a._id, bookingId: booking._id }), null, `an explicitly unknown ${field} cannot inherit the booking time`);
  }
  await db.patch(booking._id, { lineItems: plannerLines });
  assert(!/PRIVATE-PLANNER|Legacy forged foreign message/.test(JSON.stringify(planner)), "planner scope excludes payment, address and foreign messages");
  await assert.rejects(chat._gafferRentalPlannerContext.handler(ctx, { accountId: other._id, bookingId: booking._id }), /rental|booking|access|not found/i, "the planner cannot load another account's booking");
  await db.patch(booking._id, { pickupTime: undefined, returnTime: undefined, guestAddress: undefined, stripePaymentMethodId: undefined });
  if (process.env.DBC_PLANNER_SCOPE_ONLY === "1") {
    await db.patch(booking._id, { pickupTime: "10:00", returnTime: "18:00" });
    const later = Date.now() + 1000;
    put("messages", { accountId: a._id, bookingId: booking._id, sender: "owner", text: "I will help", at: later });
    put("messages", { accountId: a._id, bookingId: booking._id, sender: "system", text: "Private internal note", at: later + 1 });
    const latest = put("messages", { accountId: a._id, bookingId: booking._id, sender: "renter", text: "Please suggest alternatives", at: later + 2 });
    const afterHandoff = await chat._gafferRentalPlannerContext.handler(ctx, { accountId: a._id, bookingId: booking._id });
    assert.equal(afterHandoff.latestRenterId, latest._id);
    assert.deepEqual(afterHandoff.messages, [{ sender: "renter", text: "Please suggest alternatives" }], "old owner-handoff context and internal system messages cannot guide a new planner request");
    const update = put("messages", { accountId: a._id, bookingId: booking._id, sender: "system", text: "Booking update", at: later + 3 });
    const proactive = put("messages", { accountId: a._id, bookingId: booking._id, sender: "bot", text: "Proactive card", at: later + 4 });
    const afterUpdate = await chat._gafferRentalPlannerContext.handler(ctx, { accountId: a._id, bookingId: booking._id });
    assert.equal(afterUpdate.latestRenterId, latest._id, "automatic messages cannot suppress the current renter's planner request");
    assert.deepEqual(afterUpdate.messages, afterHandoff.messages, "later automatic messages are not mistaken for renter consent or a planner answer");
    assert.equal(await chat._postBot.handler(ctx, { accountId: a._id, bookingId: booking._id, replyTo: latest._id, generation: retryThread.gafferGeneration ?? 0, text: "Here are your options." }), true);
    assert.equal(await chat._gafferRentalPlannerContext.handler(ctx, { accountId: a._id, bookingId: booking._id }), null, "an already answered question cannot start a duplicate planner request");
    await db.patch(retryThread._id, { gafferReplyTo: undefined });
    const substantiveAnswer = tables.get("messages").find(message => message.accountId === a._id && message.bookingId === booking._id && message.text === "Here are your options.");
    await db.delete(substantiveAnswer._id);
    const ownerAfterQuestion = put("messages", { accountId: a._id, bookingId: booking._id, sender: "owner", text: "I am handling this", at: later + 5 });
    assert.equal(await chat._gafferRentalPlannerContext.handler(ctx, { accountId: a._id, bookingId: booking._id }), null, "a later owner reply still blocks planner work");
    await db.delete(ownerAfterQuestion._id); await db.delete(proactive._id); await db.delete(update._id);
    await db.patch(retryThread._id, { escalated: true });
    assert.equal(await chat._gafferRentalPlannerContext.handler(ctx, { accountId: a._id, bookingId: booking._id }), null, "an active human handoff stops planner requests");
    await db.patch(retryThread._id, { escalated: false });
    const snapshot = await chat._gafferContext.handler(ctx, { accountId: a._id, focusBookingId: booking._id });
    const proposed = { accountId: a._id, bookingId: booking._id, replyTo: latest._id, generation: snapshot.gafferGeneration, replyEvidence: snapshot.replyEvidence, text: "Alternatives", meta: { catalogueItems: [{ listingId: "synthetic-alternative" }] } };
    await db.patch(a._id, { blockedAt: Date.now() });
    assert.equal(await chat._postBot.handler(ctx, proposed), false, "account restriction during the planner call suppresses the answer");
    await db.patch(a._id, { blockedAt: undefined });
    await db.patch(booking._id, { accountId: other._id });
    assert.equal(await chat._postBot.handler(ctx, proposed), false, "ownership changes during the planner call suppress the answer");
    await db.patch(booking._id, { accountId: undefined });
    const newer = put("messages", { accountId: a._id, bookingId: booking._id, sender: "renter", text: "Actually, no alternatives", at: later + 3 });
    assert.equal(await chat._postBot.handler(ctx, proposed), false, "a newer renter message suppresses the old planner answer");
    await db.delete(newer._id);
    const ownerReply = put("messages", { accountId: a._id, bookingId: booking._id, sender: "owner", text: "I will handle this", at: later + 3 });
    assert.equal(await chat._postBot.handler(ctx, proposed), false, "a human reply suppresses the old planner answer");
    await db.delete(ownerReply._id);
    const beforeRetry = scheduled.length;
    await db.patch(booking._id, { status: "cancelled" });
    assert.equal(await chat._postBot.handler(ctx, proposed), false, "a changed rental suppresses stale planner cards");
    assert(scheduled.slice(beforeRetry).some(job => job.ref === "gaffer.gafferReply"), "the changed rental triggers a fresh context check");
    await db.patch(booking._id, { status: "confirmed" });
    assert(!tables.get("messages").some(message => message.meta?.catalogueItems?.some(item => item.listingId === "synthetic-alternative")), "no stale alternative card was posted");
    for (let index = 0; index < 101; index++) put("messages", { accountId: a._id, bookingId: booking._id, sender: "renter", text: `Earlier preference ${index}`, at: Date.now() + index });
    assert.equal(await chat._gafferRentalPlannerContext.handler(ctx, { accountId: a._id, bookingId: booking._id }), null, "the planner must not silently truncate older preferences");
    console.log("PASS rental planner scope: ownership, redaction, complete times and bounded history");
    return;
  }
  await db.patch(booking._id, priorPlannerGate);
  const creditExpiry=Date.now()+365*86400000;
  const earnedCredit=put('credits',{accountId:a._id,amount:10,remaining:10,kind:'earned',status:'active',createdAt:Date.now(),expiresAt:creditExpiry});
  const refundCreditExpiry=creditExpiry+86400000;
  put('credits',{accountId:a._id,amount:7,remaining:7,kind:'refund',status:'active',createdAt:Date.now(),expiresAt:refundCreditExpiry});
  put('credits',{accountId:other._id,amount:900,remaining:900,kind:'earned',status:'active',createdAt:Date.now(),expiresAt:creditExpiry});
  put('credits',{accountId:a._id,amount:300,remaining:300,kind:'earned',status:'active',createdAt:Date.now()-10000,expiresAt:Date.now()-1});
  const ambiguousCreditContext = await chat._gafferContext.handler(ctx,{accountId:a._id,focusBookingId:booking._id});
  assert.deepEqual(ambiguousCreditContext.accountCredit, {status:"unavailable",currency:"GBP"}, "ambiguous legacy credit must not prevent chat or fabricate a balance");
  await db.patch(booking._id,{creditAllocations:[{creditId:earnedCredit._id,amount:5,kind:'earned'}]});
  await db.patch(booking._id,{guestAddress:'PRIVATE_ADDRESS_MARKER',stripePaymentMethodId:'PRIVATE_CARD_MARKER'});
  const offer=put('operator_cancellation_offers',{state:'offered',choice:undefined,decisionAfter:Date.now()+3600000,choiceDeadline:Date.now()+7*86400000,cashRemainingPence:12000,securityRemainingPence:2000,spentCreditPence:0,proof:'PRIVATE_PROOF_MARKER'});
  await db.patch(booking._id,{cancellationDecision:{operatorOfferId:offer._id}});
  const receiptCredit=put('credits',{accountId:a._id,amount:0,remaining:0,status:'used',createdAt:Date.now(),expiresAt:creditExpiry});
  put('credit_issues',{requestId:'rental-credit-restore-addition-fixture',bookingId:booking._id,accountId:a._id,creditId:receiptCredit._id,amountPence:500,createdAt:Date.now(),expiresAt:creditExpiry});
  const cancellationReceipt=put('credit_issues',{requestId:`rental-cancellation-${booking._id}`,bookingId:booking._id,accountId:a._id,creditId:receiptCredit._id,amountPence:1300,bonusPence:300,createdAt:Date.now(),expiresAt:creditExpiry});
  const facts=await chat._gafferContext.handler(ctx,{accountId:a._id,focusBookingId:booking._id});
  assert.equal(facts.booking.cancellation.creditIssued,13,'Gaffer reports the cancellation receipt, not a separate restored operation credit');
  assert.equal(facts.booking.cancellation.creditBonus,3);
  await db.patch(cancellationReceipt._id,{accountId:other._id});
  await assert.rejects(chat._gafferContext.handler(ctx,{accountId:a._id,focusBookingId:booking._id}),/receipt does not match/,'A mismatched receipt cannot leak another account’s settlement');
  await db.patch(cancellationReceipt._id,{accountId:a._id});
  assert.equal(facts.accountCredit.available,12,'owned, unexpired credit excludes the five pounds reserved by this pending checkout');
  assert.equal(facts.accountCredit.earnedAvailable,5,'earned credit excludes reserved funds');
  assert.equal(facts.accountCredit.refundAvailable,7,'refund credit is separately available');
  assert.equal(facts.booking.verification.status,'required');
  assert.equal(facts.booking.items[0].listedRentalLineAmount,100,'rental-chat Gaffer receives the saved line price for the account-owned item');
  assert.deepEqual(facts.booking.rentalPrice,{listedSubtotal:100,discount:0,deliveryFee:30,creditApplied:10,membershipCreditApplied:5,recordedAmountExcludingSecurity:100,includesDeliveryFee:true},'the rental-chat context subtracts refundable security and does not label the mutable figure a checkout payment');
  assert.equal(facts.booking.payment.total,undefined,'the mutable figure must not be repeated under settlement facts as if it were paid');
  assert.equal((await chat._gafferVerificationAccess.handler(ctx,{accountId:a._id,bookingId:booking._id}))._id,booking._id);
  await assert.rejects(chat._gafferVerificationAccess.handler(ctx,{accountId:other._id,bookingId:booking._id}),/not found|unauthorized|rental/i);
  assert.equal(facts.accountCredit.earliestExpiryAt,creditExpiry,'the earliest expiry is not presented as the expiry of the whole balance');
  assert.equal(facts.accountCredit.expiresAt,undefined);
  assert.equal(facts.accountCredit.securityAndMembershipExcluded,true);
  assert.match(facts.accountCredit.selection,/not automatically spent/);
  assert.equal(facts.booking.operatorCancellation.creditPence,13000);
  assert.equal(facts.booking.operatorCancellation.cashRefundPence,12000);
  assert.equal(facts.booking.operatorCancellation.depositRefundPence,2000);
  await db.patch(a._id,{restrictionRevision:1,lastRestrictedAt:Date.now()});
  const restrictedCancellationFacts=await chat._gafferContext.handler(ctx,{accountId:a._id,focusBookingId:booking._id});
  assert.equal(restrictedCancellationFacts.booking.operatorCancellation.creditPence,null,'Gaffer does not suggest 130% cancellation credit to an account with a restriction history');
  assert.equal(restrictedCancellationFacts.booking.operatorCancellation.cashRefundPence,12000,'Restriction removes the bonus-credit option without hiding the original-payment refund');
  await db.patch(a._id,{restrictionRevision:undefined,lastRestrictedAt:undefined});
  for(const secret of ['PRIVATE_ADDRESS_MARKER','PRIVATE_CARD_MARKER','PRIVATE_PROOF_MARKER'])assert.ok(!JSON.stringify(facts).includes(secret),'Gaffer context excludes '+secret);
  assert.equal(facts.checkoutUi.cancellationProtectionEnabled,process.env.CANCELLATION_PROTECTION_POLICY_ENABLED==='true');
  await db.patch(booking._id,{cancellationDecision:undefined});
  assert.equal(cx.booking.stage, "pending_payment");
  assert.match(cx.booking.status, /payment has not yet been confirmed/i);
  assert.equal(cx.booking.payment.securityAmountOnBooking, 20);
  assert.equal(cx.booking.cancellation.termsVersion,"2026-11-v26");
  assert.match(cx.booking.cancellation.termsText,/48 hours or less before the scheduled pickup time gives no rental refund and no account credit/i);
  assert.equal(cx.booking.cancellation.timingBasis,null,"A rental without a pickup time cannot be assigned a precise cancellation window");
  assert.equal(cx.booking.payment.securityPaid, undefined);
  assert.equal(cx.location, null, "unpaid rental cannot disclose pickup location");
  put("settings", { businessAddress: "Verified collection depot" });
  await db.patch(booking._id, { status: "confirmed", fulfilment: "pickup" });
  const confirmedContext = await chat._gafferContext.handler(ctx, { accountId: a._id, focusBookingId: booking._id });
  assert.equal(confirmedContext.pickupArea, TRAFALGAR_PICKUP_AREA);
  assert.equal(confirmedContext.location, null, "a paid but unverified renter cannot receive the pickup location");
  assert.match(confirmedContext.booking.status, /payment confirmation could not be established/i, "a confirmed status without a payment timestamp is not evidence of payment");
  assert.equal(confirmedContext.booking.payment.securityAmountOnBooking, 20);
  assert.equal(confirmedContext.booking.payment.securityPaid, undefined, "booking status does not prove security was charged");
  assert.equal(confirmedContext.accountRentals[0].securityPaid, undefined, "account summaries must not infer a paid deposit");
  await db.patch(booking._id, { paidConfirmedAt: Date.now() });
  const paidUnverifiedContext = await chat._gafferContext.handler(ctx, { accountId: a._id, focusBookingId: booking._id });
  assert.match(paidUnverifiedContext.booking.status, /payment recorded.*verification is not yet approved/i);
  await db.patch(booking._id, { paidConfirmedAt: undefined });
  await db.patch(booking._id, { idVerifyStatus: "verified", idVerificationSource: "didit", verificationProvider: "didit", idVerifiedAt: Date.now(), verificationChecks: { identity: "approved", selfie: "approved", address: "approved" } });
  const unpaidVerifiedContext = await chat._gafferContext.handler(ctx, { accountId: a._id, focusBookingId: booking._id });
  assert.equal(unpaidVerifiedContext.location, null, "confirmed verification without recorded payment cannot disclose pickup location");
  await db.patch(booking._id, { paidConfirmedAt: Date.now(), pickupTime: "10:00" });
  const verifiedContext = await chat._gafferContext.handler(ctx, { accountId: a._id, focusBookingId: booking._id });
  assert.equal(verifiedContext.location, TRAFALGAR_PICKUP_ADDRESS, "Paid, approved pickup uses the canonical Waterstones meeting point");
  assert.equal(verifiedContext.booking.status, "confirmed");
  await db.patch(booking._id, { fulfilment: "delivery", deliveryLegs: "one_way", address: "PRIVATE DELIVERY ADDRESS" });
  const deliveryAddressMessage = put("messages", { accountId: a._id, bookingId: booking._id, sender: "renter", text: "Please deliver to PRIVATE DELIVERY ADDRESS", at: Date.now() + 1 });
  const oneWayContext = await chat._gafferContext.handler(ctx, { accountId: a._id, focusBookingId: booking._id });
  assert.equal(oneWayContext.location, TRAFALGAR_PICKUP_ADDRESS, "Approved one-way delivery gets the exact Waterstones return point");
  assert.doesNotMatch(JSON.stringify(oneWayContext), /PRIVATE DELIVERY ADDRESS/, "Gaffer does not receive the renter's delivery address");
  await db.delete(deliveryAddressMessage._id);
  await db.patch(booking._id, { paidConfirmedAt: undefined });
  assert.equal((await chat._gafferContext.handler(ctx, { accountId: a._id, focusBookingId: booking._id })).location, null, "one-way return remains hidden if payment proof disappears");
  await db.patch(booking._id, { paidConfirmedAt: Date.now(), deliveryLegs: "round_trip" });
  assert.equal((await chat._gafferContext.handler(ctx, { accountId: a._id, focusBookingId: booking._id })).location, null, "round-trip delivery has no depot return to disclose");
  await db.patch(booking._id, { fulfilment: "pickup", deliveryLegs: undefined });
  await db.patch(booking._id,{agreementSnapshot:JSON.stringify({format:1,version:"2026-11-v26",acceptedAt:1,signer:"Test Renter",documents:[{kind:"cancellation",version:"2026-11-v26",text:{title:"Cancellation terms",updated:"November 2026",sections:[{h:"Cancellation and refunds",p:"Exact cancellation wording saved with this signed rental."},{h:"Free cancellation protection",p:"This separate company-cancellation wording must not be substituted."}]}}],particulars:{timeZone:"Europe/London",lineItems:[]}})});
  const snapshotContext=await chat._gafferContext.handler(ctx,{accountId:a._id,focusBookingId:booking._id});
  assert.equal(snapshotContext.booking.cancellation.termsText,"Exact cancellation wording saved with this signed rental.","the accepted snapshot text takes precedence over the later archived copy");
  await db.patch(booking._id, { idVerifiedAt: Date.now() - 91 * 86400000, verificationExpiresAt: Date.now() - 1 });
  const expiredContext = await chat._gafferContext.handler(ctx, { accountId: a._id, focusBookingId: booking._id });
  assert.match(expiredContext.booking.status, /not confirmed for handover/, "an uncollected confirmed rental needs current verification at pickup");
  assert.equal(expiredContext.location, null, "handover details stay gated until verification covers pickup");
  assert.equal(expiredContext.booking.verification.pickupIssue, "expires");
  await db.patch(booking._id, { verificationExpiresAt: undefined, status: "cancelled" });
  assert.equal((await chat._gafferContext.handler(ctx, { accountId: a._id, focusBookingId: booking._id })).booking.payment.securityPaid, undefined);
  await db.patch(booking._id, { idVerifyStatus: "required" });
  await db.patch(booking._id, { status: "pending_payment" });
  assert.equal(cx.messages.length, 1);
  assert.equal(cx.messages[0].text, "What is included?");
  assert.equal(
    await chat._postBot.handler(ctx, {
      accountId: a._id,
      bookingId: booking._id,
      replyTo: first._id,
      text: "Rental-specific answer",
    }),
    true,
  );
  assert.equal(
    await chat._postBot.handler(ctx, {
      accountId: a._id,
      bookingId: booking._id,
      replyTo: first._id,
      text: "Duplicate answer",
    }),
    false,
  );
  const bot = tables.get("messages").find((m) => m.sender === "bot");
  assert.equal(bot.bookingId, booking._id);
  const guardedBooking = put("bookings", {
    accountId: a._id, guestEmail: a.email, status: "pending_verification", fulfilment: "delivery",
    address: "Private QA drop-off address", lineItems: [{listingId:item._id,title:"Camera",start:Date.now()+86400000,end:Date.now()+172800000,pickupTime:"10:00",qty:1}],
  });
  const firstDisclosureQuestion = await helper.postRentalMessage(ctx, {
    accountId: a._id, bookingId: guardedBooking._id, sender: "renter", text: "Where do I meet you?",
  });
  await chat._postBot.handler(ctx, {
    accountId: a._id, bookingId: guardedBooking._id, replyTo: firstDisclosureQuestion, generation: 0,
    text: "Call Leo at 07933 019849. Meet at The Grand Building, Trafalgar Square, WC2N 5EJ; delivery is to Private QA drop-off address.",
    meta: { pickupMapUrl: "https://www.google.com/maps/search/The+Grand+Building", note: "Leo +44 7933 019849" },
  });
  const guardedBotReply = tables.get("messages").find((message) => message.bookingId === guardedBooking._id && message.sender === "bot");
  assert.doesNotMatch(JSON.stringify(guardedBotReply), /07933|Grand Building|WC2N|google\.com\/maps|Private QA drop-off address/i,
    "the authoritative Gaffer message write redacts address/contact details from both prose and metadata before all gates pass");
  await db.patch(guardedBooking._id, {
    status: "confirmed", paidConfirmedAt: Date.now(), idVerifyStatus: "verified", verificationProvider: "didit",
    idVerificationSource: "didit", idVerifiedAt: Date.now(),
    verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
  });
  const approvedDisclosureQuestion = await helper.postRentalMessage(ctx, {
    accountId: a._id, bookingId: guardedBooking._id, sender: "renter", text: "Now where is pickup?",
  });
  await chat._postBot.handler(ctx, {
    accountId: a._id, bookingId: guardedBooking._id, replyTo: approvedDisclosureQuestion, generation: 0,
    text: "Call Leo at +44 7933 019849. Meet at The Grand Building, Trafalgar Square, WC2N 5EJ.",
  });
  const approvedBotReply = tables.get("messages").find((message) => message.bookingId === guardedBooking._id && message.sender === "bot" && message.text.includes("+44"));
  assert.ok(approvedBotReply, "a paid, fully Didit-approved and confirmed rental can disclose exact contact and pickup details");
  await rental.markRead.handler(ctx, {
    token: "valid",
    bookingId: booking._id,
    through: bot._id,
  });
  assert.equal(
    (await helper.rentalThread(ctx, a._id, booking._id)).unreadRenter,
    0,
  );
  await rental.sendOwner.handler(ctx, {
    token: process.env.ADMIN_TOKEN,
    bookingId: booking._id,
    text: "I will help with this order.",
  });
  await rental.markRead.handler(ctx, {
    token: "valid",
    bookingId: booking._id,
    through: bot._id,
  });
  assert.equal(
    (await helper.rentalThread(ctx, a._id, booking._id)).unreadRenter,
    1,
  );
  const alertEmailThread = put("email_threads", { accountId: a._id, bookingId: booking._id, unreadOwner: 2 });
  const olderEmail = put("email_messages", { threadId: alertEmailThread._id, direction: "in", bookingId: booking._id });
  const olderMirror = await helper.postRentalMessage(ctx, {
    accountId: a._id, bookingId: booking._id, sender: "renter", text: "Mirrored email",
    meta: { channel: "email", emailThreadId: alertEmailThread._id, emailMessageId: olderEmail._id },
  });
  await db.patch(olderEmail._id, { profileMessageId: olderMirror });
  const newerEmail = put("email_messages", { threadId: alertEmailThread._id, direction: "in", bookingId: booking._id });
  await db.patch(alertEmailThread._id, { latestInboundMessageId: olderEmail._id, lastInboundMessageId: newerEmail._id });
  await rental.markRead.handler(ctx, { token: process.env.ADMIN_TOKEN, admin: true, bookingId: booking._id, through: olderMirror });
  assert.equal((await db.get(alertEmailThread._id)).unreadOwner, 2, "Reading an older rental chat mirror cannot clear an unmirrored email");
  const newerMirror = await helper.postRentalMessage(ctx, {
    accountId: a._id, bookingId: booking._id, sender: "renter", text: "Mirrored new email",
    meta: { channel: "email", emailThreadId: alertEmailThread._id, emailMessageId: newerEmail._id },
  });
  await db.patch(newerEmail._id, { profileMessageId: newerMirror });
  await rental.markRead.handler(ctx, { token: process.env.ADMIN_TOKEN, admin: true, bookingId: booking._id, through: newerMirror });
  assert.equal((await db.get(alertEmailThread._id)).unreadOwner, 0, "Reading the current mirror clears the linked email");
  assert.equal(
    await chat._postBot.handler(ctx, {
      accountId: a._id,
      bookingId: booking._id,
      replyTo: first._id,
      text: "After handoff",
    }),
    false,
  );
  assert.equal(
    (await helper.rentalThread(ctx, a._id, second._id)).escalated,
    false,
  );
  await assert.rejects(
    rental.markRead.handler(ctx, {
      token: "valid",
      bookingId: booking._id,
      through: tables.get("messages").find((m) => m.bookingId === second._id)
        ._id,
    }),
    /Invalid read/,
  );
  const migratedBooking = put("bookings", { ...booking, _id: "legacy-rental" });
  const legacy = put("messages", {
    accountId: a._id,
    bookingId: migratedBooking._id,
    sender: "renter",
    text: "Legacy unread",
    at: 1,
    readByOwner: false,
  });
  await rental.migrateLegacyUnread.handler(ctx, { cursor: null });
  const migrated = await helper.rentalThread(ctx, a._id, migratedBooking._id);
  assert.equal(migrated.unreadOwner, 1);
  await rental.migrateLegacyUnread.handler(ctx, { cursor: null });
  assert.equal(migrated.unreadOwner, 1, "migration does not double count");
  assert.equal(legacy.threadCounted, true);
  const tiedBooking=put('bookings',{accountId:a._id,status:'confirmed',lineItems:[]});
  const tiedThread=put('chat_threads',{accountId:a._id,bookingId:tiedBooking._id,escalated:false,updatedAt:1000,ownerReadAt:1000,ownerReadCreationTime:100,renterReadAt:1000,renterReadCreationTime:100,unreadOwner:0,unreadRenter:0});
  for(const sender of ['renter','owner'])for(const creationTime of [99,101])put('messages',{accountId:a._id,bookingId:tiedBooking._id,sender,text:'Legacy message',at:1000,_creationTime:creationTime,readByOwner:false});
  await rental.migrateLegacyUnread.handler(ctx,{cursor:null});
  assert.equal(tiedThread.unreadOwner,1,'A later renter message with the same timestamp remains unread by the owner');
  assert.equal(tiedThread.unreadRenter,1,'A later team message with the same timestamp remains unread by the renter');
  assert.equal(tiedBooking.chatUnreadOwner,1);assert.equal(tiedBooking.chatUnreadRenter,1);
  await rental.migrateLegacyUnread.handler(ctx,{cursor:null});assert.equal(tiedThread.unreadOwner,1);assert.equal(tiedThread.unreadRenter,1);
  const scopedIndexes=[];
  const scopedCtx={...ctx,db:{...db,query(table){const query=db.query(table);if(table==='messages'){const withIndex=query.withIndex.bind(query);query.withIndex=(name,fn)=>{scopedIndexes.push(name);return withIndex(name,fn);};}return query;}}};
  const generalMessage=await helper.postRentalMessage(ctx,{accountId:a._id,sender:'renter',text:'Private support message'});
  for(let index=0;index<55;index++)put('messages',{accountId:other._id,sender:'renter',text:'Another account message',at:Date.now()+index});
  const ownGeneral=await rental.messages.handler(scopedCtx,{token:'valid',paginationOpts:{numItems:10,cursor:null}});
  assert(ownGeneral.page.some(message=>message.text==='Private support message'));assert(ownGeneral.page.every(message=>message.accountId===a._id));assert.equal(scopedIndexes.at(-1),'by_booking_account_at','General chat reads only the current account index');
  const forgedGeneral=await rental.messages.handler(scopedCtx,{token:'valid',accountId:other._id,paginationOpts:{numItems:10,cursor:null}});
  assert(forgedGeneral.page.every(message=>message.accountId===a._id),'A supplied account ID cannot select another customer in renter mode');
  assert.equal(forgedGeneral.replyState,null,'Owner reply insights are not returned in renter mode');
  assert.deepEqual(forgedGeneral.quickReplies,[],'Owner quick replies are not returned in renter mode');
  await assert.rejects(rental.messages.handler(scopedCtx,{token:'foreign',bookingId:booking._id,paginationOpts:{numItems:10,cursor:null}}),/not available/,'A different renter cannot read this booking conversation');
  await rental.markRead.handler(scopedCtx,{token:'valid',through:generalMessage});assert.equal(scopedIndexes.at(-1),'by_booking_account_at','Read markers count only the current conversation index');
  const tieAccount=put('accounts',{email:'tie@example.invalid'});put('sessions',{token:'tie-token',accountId:tieAccount._id,expiresAt:Date.now()+600000});
  const tieThread=put('chat_threads',{accountId:tieAccount._id,escalated:false,unreadOwner:2,unreadRenter:2,updatedAt:100});
  const olderRenter=put('messages',{accountId:tieAccount._id,sender:'renter',text:'Older',at:100}),newerRenter=put('messages',{accountId:tieAccount._id,sender:'renter',text:'Newer',at:100});
  await rental.markRead.handler(ctx,{token:'fixture-owner-only',admin:true,accountId:tieAccount._id,through:newerRenter._id});
  await rental.markRead.handler(ctx,{token:'fixture-owner-only',admin:true,accountId:tieAccount._id,through:olderRenter._id});
  assert.equal(tieThread.unreadOwner,0,'An older same-time admin marker cannot resurrect unread messages');
  const olderOwner=put('messages',{accountId:tieAccount._id,sender:'owner',text:'Older',at:101}),newerOwner=put('messages',{accountId:tieAccount._id,sender:'owner',text:'Newer',at:101});
  await rental.markRead.handler(ctx,{token:'tie-token',through:newerOwner._id});
  await rental.markRead.handler(ctx,{token:'tie-token',through:olderOwner._id});
  assert.equal(tieThread.unreadRenter,0,'An older same-time renter marker cannot resurrect unread messages');
  const generalContext=await chat._gafferContext.handler(scopedCtx,{accountId:a._id});assert(generalContext.messages.some(message=>message.text==='Private support message'));assert(generalContext.messages.every(message=>message.text!=='Another account message'));assert.equal(scopedIndexes.at(-1),'by_booking_account_at','Gaffer reads only the current conversation index');
  assert.equal(await chat._postBot.handler(scopedCtx,{accountId:a._id,replyTo:generalMessage,text:'I can help.'}),true);assert.equal(scopedIndexes.at(-1),'by_booking_account_at','Reply deduplication uses the same scoped history');
  const extensionSettledAt = Date.now();
  const extension = put("booking_change_requests", {
    bookingId: booking._id, accountId: a._id, type: "extend", status: "applied", settledAt: extensionSettledAt,
    approvedReturnTime: "18:00", priceDelta: 30, cardPaidPence: 2000, creditAppliedPence: 1000,
    quoteItems: [{ listingId: booking.lineItems[0].listingId, title: "Extension fixture camera", qty: 1, end: Date.UTC(2030, 0, 4) }],
  });
  const extensionNote = (overrides = {}) => put("messages", {
    accountId: a._id, bookingId: booking._id, sender: "system", text: "Extension confirmed · £30.00 total.\n1× Camera → return 2030-01-04 at 18:00 London time\nSecurity amounts are unchanged.", at: Date.now(),
    meta: { kind: "extension_confirmed", requestId: extension._id, settledAt: extensionSettledAt }, ...overrides,
  });
  const validExtension = extensionNote();
  assert.equal((await load('convex/lib/rentalExtensionMessage.ts').confirmedRentalExtensionMessage(ctx, booking, validExtension, true))?.returnTime, '18:00', 'Cleared handovers retain the agreed extension time');
  const wrongTimestamp = extensionNote({ meta: { ...validExtension.meta, settledAt: extensionSettledAt - 1 } });
  const wrongSender = extensionNote({ sender: "owner" });
  const [addedLine, ...otherLines] = booking.lineItems;
  await db.patch(booking._id, { lineItems: [{ ...addedLine, lineInstanceId: "fixture-added-equipment" }, ...otherLines] });
  const addition = put("rental_additions", { bookingId: booking._id, customerAccountId: a._id, listingId: addedLine.listingId,
    status: "applied", title: "Added fixture lens", qty: 1, start: Date.UTC(2030, 0, 2), end: Date.UTC(2030, 0, 4) });
  addition.supplementalInvoice = { bookingId: booking._id, additionId: addition._id, currency: "GBP",
    number: load("shared/rentalAdditionInvoice.ts").rentalAdditionInvoiceNumber(addition._id), cardPaidPence: 2000,
    accountCreditAppliedPence: 1000, securityChargePence: 500, totalDuePence: 3000 };
  const additionMessage = extensionNote({ meta: { kind: "equipment_addition_applied", additionId: addition._id, lineInstanceId: "fixture-added-equipment" } });
  const foreignAddition = put("rental_additions", { ...addition, _id: undefined, customerAccountId: other._id });
  const staleAddition = extensionNote({ meta: { ...additionMessage.meta, lineInstanceId: "missing-line" } });
  const formerOwnerAddition = extensionNote({ meta: { ...additionMessage.meta, additionId: foreignAddition._id } });
  for (const messages of [(await rental.messages.handler(ctx, { token: "valid", bookingId: booking._id, paginationOpts: emailLinkPage })).page,
    await chat.myThread.handler(ctx, { token: "valid", bookingId: booking._id })]) {
    const receipt = messages.find(message => message._id === validExtension._id)?.rentalExtensionConfirmation;
    assert.equal(receipt?.returnTime, "18:00", "An owned extension receipt retains the renter's selected return time");
    assert.equal(receipt?.cardPaidPence, 2000);
    assert.equal(receipt?.creditAppliedPence, 1000);
    assert.equal(receipt?.items[0].title, "Extension fixture camera");
    assert.equal(messages.find(message => message._id === wrongTimestamp._id)?.rentalExtensionConfirmation, undefined);
    assert.equal(messages.find(message => message._id === wrongSender._id)?.rentalExtensionConfirmation, undefined);
    assert.equal(messages.find(message => message._id === additionMessage._id)?.rentalAdditionConfirmation?.title, "Added fixture lens");
    assert.equal(messages.find(message => message._id === additionMessage._id)?.rentalAdditionConfirmation?.securityChargePence, 500);
    assert.equal(messages.find(message => message._id === staleAddition._id)?.rentalAdditionConfirmation, undefined);
    assert.equal(messages.find(message => message._id === formerOwnerAddition._id)?.rentalAdditionConfirmation, undefined);
  }
  console.log(
    "PASS rental chat handlers: expired/foreign sessions; legacy forged rows excluded; exact rental context; duplicate replies rejected; human handoff isolated; newer arrivals stay unread; invalid read markers rejected.",
  );
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
