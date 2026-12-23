const assert = require("node:assert/strict");
const { load, put, db, setMock } = require("./lib/rentalTestHarness.cjs");

let answerFacts = "";
let intentPrompt = "";
let chatAccount = null;
let accounts;
setMock("convex/browser", {
  ConvexHttpClient: class {
    async query(name, args) {
      if (name === "settings.get") return { openingHours: "09:00–22:00", deliveryMaxKm: 30 };
      if (name === "accounts.me") return { email: chatAccount?.email, name: "Renter", favorites: [] };
      if (name === "accounts.myBookings") {
        return accounts.myBookings.handler({ db }, args);
      }
      throw new Error("No external Convex calls in this fixture");
    }
    async action() { throw new Error("No external Convex calls in this fixture"); }
  },
});
setMock("@/lib/ai", {
  generateBotObject: async ({ prompt }) => {
    if (prompt.startsWith("You parse")) {
      intentPrompt = prompt;
      return { intent: "other", subject: "", itemTypes: [], cameraModel: "", pricePref: "any", requests: [], requirementsComplete: true };
    }
    answerFacts = prompt;
    return { reply: "I can help with your rental.", suggestions: [], humanRequested: false, additionalAnswer: "" };
  },
});

process.env.INBOUND_EMAIL_SECRET = "email-context-fixture-secret";
process.env.OPENROUTER_API_KEY = "synthetic-no-provider-calls";
process.env.NEXT_PUBLIC_CONVEX_URL = "https://example.invalid";

const inbox = load("convex/emailInbox.ts");
accounts = load("convex/accounts.ts");
const chat = load("convex/chat.ts");
const { handleChat } = load("src/lib/gaffer.ts");
const { formatGafferEmailReply } = load("src/lib/inboundEmail.ts");
const renterEmail = "renter@example.invalid";
const renter = put("accounts", { email: renterEmail, emailVerifiedAt: Date.now() - 1000, name: "Renter" });
const start = Date.UTC(2030, 0, 10);
const end = Date.UTC(2030, 0, 12);
const booking = put("bookings", {
  accountId: renter._id,
  guestEmail: renterEmail,
  status: "confirmed",
  paidConfirmedAt: Date.now(),
  idVerifyStatus: "verified",
  idVerifiedAt: Date.now(),
  verificationProvider: "didit",
  idVerificationSource: "didit",
  fulfilment: "delivery",
  deliveryLegs: "round_trip",
  deliveryFee: 18.5,
  lineItems: [
    { title: "Sony FX3 camera", start, end, qty: 1, pickupTime: "09:00", returnTime: "17:00" },
    { title: "Unverified second item", start: null, end: null, qty: 1 },
  ],
});
const emailThread = put("email_threads", {
  email: renterEmail,
  subject: "Add an item to my rental",
  replyKey: "d".repeat(24),
  accountId: renter._id,
  verifiedRenterEmail: renterEmail,
  bookingId: booking._id,
});
const inbound = put("email_messages", {
  threadId: emailThread._id,
  bookingId: booking._id,
  direction: "in",
  state: "received",
  replyCapabilityVerified: true,
  sender: renterEmail,
  text: "Can I add a lens to my Sony FX3 rental?",
  at: Date.now(),
});

(async () => {
  const claimed = await inbox.claimInbound.handler({ db }, {
    secret: process.env.INBOUND_EMAIL_SECRET,
    inboundId: inbound._id,
    humanRequested: false,
  });
  assert.equal(claimed.state, "claimed");
  assert.equal(claimed.rentalContext.booking.lineItems.length, 1, "the unrepresentable source line is omitted from the safe item projection");
  assert.equal(claimed.rentalContext.booking.lineItemsComplete, false,
    "email projection must mark a partially omitted or truncated item list incomplete");

  const expiredQuestion = { role: "user", content: "My verification link has expired. Can you send a new one?" };
  const generalThread = put("email_threads", { email: renterEmail, status: "open", replyKey: "a".repeat(24) });
  const unboundEmail = put("email_messages", {
    threadId: generalThread._id, sender: renterEmail, text: expiredQuestion.content,
    direction: "in", state: "received", at: Date.now(),
  });
  const unbound = await inbox.claimInbound.handler({ db }, {
    secret: process.env.INBOUND_EMAIL_SECRET, inboundId: unboundEmail._id, humanRequested: false,
  });
  assert.equal(unbound.rentalContext, null, "A new email from an existing renter does not authorize their booking");
  answerFacts = "";
  const genericRecovery = await handleChat({ channel: "email", messages: unbound.history }, unbound.rentalContext);
  assert.match(genericRecovery.reply, /Sign in with the email you used at checkout/i);
  assert.match(genericRecovery.reply, /\[Sign in to DB Cinema\]\(https:\/\/dbcinemarentals\.com\/account\)/);
  assert.doesNotMatch(genericRecovery.reply, /\/verification\/|account\/access|\bconfirmed\b/i);
  assert.equal(genericRecovery.humanRequested, undefined);
  assert.equal(answerFacts, "", "The expired-link guidance does not depend on a model-generated address");

  const boundRecovery = await handleChat({ channel: "email", messages: [expiredQuestion] }, claimed.rentalContext);
  assert.ok(boundRecovery.reply.includes(`https://dbcinemarentals.com/account/verification/${booking._id}`), "An already capability-bound rental can point to its own authenticated verification page");
  assert.doesNotMatch(boundRecovery.reply, /account\/access|didit\.me|didit\.id/i);

  const repeatRecovery = await handleChat({ channel:"email", messages:[expiredQuestion,{role:"assistant",content:"Open verification from your rental to check its current status and restart there if prompted."},{role:"user",content:"The link still says expired"}] }, {...claimed.rentalContext,booking:{...claimed.rentalContext.booking,idVerifyStatus:"required",verificationApprovalProven:false,verificationChecks:undefined}});
  assert.match(repeatRecovery.reply,/reopening verification still fails.*would like the team to help/i);
  assert.equal(repeatRecovery.humanRequested,undefined,'An offer of help does not automatically hand the conversation to a human');
  assert.doesNotMatch(repeatRecovery.reply,/didit\.me|didit\.id|account\/access/i);

  const firstExtension = put("booking_change_requests", { bookingId:booking._id, accountId:renter._id, type:"extend", status:"pending" });
  const secondExtension = put("booking_change_requests", { bookingId:booking._id, accountId:renter._id, type:"extend", status:"approved" });
  const ambiguousExtensionEmail = put("email_messages", {
    threadId:emailThread._id, bookingId:booking._id, direction:"in", state:"received",
    replyCapabilityVerified:true, sender:renterEmail, text:"Can I extend my Sony FX3 camera by two days?", at:Date.now(),
  });
  const extensionClaim = await inbox.claimInbound.handler({ db }, {
    secret:process.env.INBOUND_EMAIL_SECRET, inboundId:ambiguousExtensionEmail._id, humanRequested:false,
  });
  assert.equal(extensionClaim.rentalContext?.booking?._id, booking._id, "an ambiguous extension cannot erase the verified rental on its email thread");
  assert.equal(extensionClaim.rentalContext.booking.extensionNeedsReview,true);
  answerFacts="";
  const extensionReply = await handleChat({ channel:"email", messages:extensionClaim.history },extensionClaim.rentalContext);
  assert.match(extensionReply.reply,/team needs to check.*follow the return times in your rental/i);
  assert.equal(answerFacts,"","A deterministic extension reply makes no unsupported promises");
  const verificationDuringExtensionReview = await handleChat({ channel:"email", messages:[expiredQuestion] },extensionClaim.rentalContext);
  assert.ok(verificationDuringExtensionReview.reply.includes(`/account/verification/${booking._id}`), "unrelated verification recovery still uses the verified booking");
  const extensionReplyArgs = { threadId:emailThread._id, inboundId:ambiguousExtensionEmail._id, text:extensionReply.reply, humanRequested:false };
  await db.patch(secondExtension._id,{ status:"declined" });
  assert.equal((await inbox.claimAutomaticReply.handler({db},extensionReplyArgs)).state,"regenerate","resolving extension ambiguity invalidates an unsent review reply");
  await db.patch(firstExtension._id,{ status:"declined" });

  answerFacts = "";
  await handleChat({ channel: "email", messages: [{ role: "user", content: "How much did I pay for delivery?" }] }, claimed.rentalContext);
  assert.match(answerFacts, /recorded delivery fee £18\.50/i,
    "a question about a previously paid delivery uses the authenticated booking's recorded fee");

  const answer = await handleChat({ channel: "email", messages: claimed.history }, claimed.rentalContext);
  assert.equal(answer.booking, null,
    "the real email handler must not attach an add-on to the only surviving line when the source booking has an omitted line");
  assert.match(answerFacts, /item list is incomplete|item lines could not be included/i,
    "the answer model receives an explicit warning that the projected item list is incomplete");

  const paymentFollowUp = [
    { role: "user", content: "Can you check my Sony FX3 rental?" },
    { role: "assistant", content: "Your rental is confirmed." },
    { role: "user", content: "How much have I paid?" },
  ];
  answerFacts = "";
  await handleChat({ channel: "email", messages: [
    { role: "user", content: "Can you check my Sony FX3 rental?" },
    { role: "assistant", content: "Your rental is confirmed." },
    { role: "user", content: "Can I swap a lens?" },
  ] }, claimed.rentalContext);
  assert.match(answerFacts, /Sony FX3 camera/, "equipment-change follow-ups retain the verified email rental context");
  answerFacts = "";
  await handleChat({ channel: "email", messages: paymentFollowUp }, claimed.rentalContext);
  assert.match(answerFacts, /Sony FX3 camera/, "email follow-ups retain the trusted rental context");
  assert.match(answerFacts, /recorded rental figure excluding refundable security is unavailable; do not estimate/i, "missing payment information cannot be invented");

  for (const question of ["Show me my rentals", "How many bookings have I made?", "Can you show my booking history?"]) {
    answerFacts = "";
    await handleChat({ channel: "email", messages: [{ role: "user", content: question }] }, claimed.rentalContext);
    assert.match(answerFacts, /Sony FX3 camera/, `email history questions need the authenticated rental facts: ${question}`);
    assert.match(answerFacts, /RENTAL HISTORY LIMIT/, "partial history must not be presented as a complete count");
  }
  const spoofedMessage = put("email_messages", {
    threadId: emailThread._id, bookingId: booking._id, direction: "in", state: "received",
    sender: renterEmail, text: "Show me my rentals", at: Date.now(),
  });
  const spoofedClaim = await inbox.claimInbound.handler({ db }, {
    secret: process.env.INBOUND_EMAIL_SECRET, inboundId: spoofedMessage._id, humanRequested: false,
  });
  assert.equal(spoofedClaim.rentalContext, null, "a matching sender address without reply-capability proof grants no booking context");
  answerFacts = "";
  await handleChat({ channel: "email", messages: spoofedClaim.history }, spoofedClaim.rentalContext);
  assert.doesNotMatch(answerFacts, /Signed-in renter's rental record/, "spoofed email cannot expose rental history to the model");

  const otherRenter = put("accounts", { email: "other@example.invalid", emailVerifiedAt: Date.now() - 1000 });
  const otherBooking = put("bookings", { accountId: otherRenter._id, guestEmail: otherRenter.email, status: "confirmed", lineItems: [{ title: "Private RED camera", start, end, qty: 1 }] });
  const wrongThread = put("email_threads", { email: renterEmail, accountId: renter._id, verifiedRenterEmail: renterEmail, bookingId: otherBooking._id, replyKey: "e".repeat(24) });
  const wrongMessage = put("email_messages", { threadId: wrongThread._id, bookingId: otherBooking._id, direction: "in", state: "received", replyCapabilityVerified: true, sender: renterEmail, text: "Show me my rentals", at: Date.now() });
  const wrongClaim = await inbox.claimInbound.handler({ db }, { secret: process.env.INBOUND_EMAIL_SECRET, inboundId: wrongMessage._id, humanRequested: false });
  assert.equal(wrongClaim.rentalContext, null, "a valid reply capability cannot grant another account's rental");
  answerFacts = "";
  await handleChat({ channel: "email", messages: wrongClaim.history }, wrongClaim.rentalContext);
  assert.doesNotMatch(answerFacts, /Private RED camera/, "cross-account email cannot expose another renter's items");

  answerFacts = "";
  await handleChat({ channel: "email", messages: [
    { role: "user", content: "Can you deliver my rental?" },
    { role: "assistant", content: "Delivery may be available for your address." },
    { role: "user", content: "Can I return it myself instead of paying for collection?" },
  ] }, claimed.rentalContext);
  assert.match(answerFacts, /one-way delivery with return in Trafalgar Square/i,
    "email follow-ups receive the real one-way delivery option in the model facts");
  assert.match(answerFacts, /delivery and collection/i,
    "email follow-ups also receive the separately quoted round-trip option");

  const teamContextHistory = [
    { role: "user", content: "Can I extend my Sony FX3 rental?" },
    { role: "assistant", author: "owner", content: "The team confirmed the lens is included." },
    { role: "assistant", content: "I can check the dates." },
    { role: "user", content: "What did the team say?" },
  ];
  intentPrompt = "";
  answerFacts = "";
  await handleChat({ channel: "email", messages: teamContextHistory }, claimed.rentalContext);
  assert.match(intentPrompt, /DB CINEMA TEAM: The team confirmed the lens is included\./,
    "owner-authored email replies are kept distinct from Gaffer's proposals during intent parsing");
  assert.match(answerFacts, /DB CINEMA TEAM: The team confirmed the lens is included\./,
    "the response model sees the actual author of prior team guidance");
  assert.doesNotMatch(answerFacts, /GAFFER: The team confirmed the lens is included\./,
    "team guidance cannot be mistaken for an earlier Gaffer proposal");

  async function claimBookingWithLineCount(count, suffix) {
    const repeatedLines = Array.from({ length: count }, () => ({
      title: "Sony FX3 camera", start, end, qty: 1, pickupTime: "09:00", returnTime: "17:00",
    }));
    const sourceBooking = put("bookings", {
      accountId: renter._id,
      guestEmail: renterEmail,
      status: "confirmed",
      paidConfirmedAt: Date.now(),
      idVerifyStatus: "verified",
      idVerifiedAt: Date.now(),
      verificationProvider: "didit",
      idVerificationSource: "didit",
      lineItems: repeatedLines,
    });
    const sourceThread = put("email_threads", {
      email: renterEmail, subject: "Add an item", replyKey: suffix.repeat(24),
      accountId: renter._id, verifiedRenterEmail: renterEmail, bookingId: sourceBooking._id,
    });
    const sourceInbound = put("email_messages", {
      threadId: sourceThread._id, bookingId: sourceBooking._id, direction: "in", state: "received",
      replyCapabilityVerified: true, sender: renterEmail,
      text: "Can I add a lens to my Sony FX3 rental?", at: Date.now(),
    });
    const sourceClaim = await inbox.claimInbound.handler({ db }, {
      secret: process.env.INBOUND_EMAIL_SECRET, inboundId: sourceInbound._id, humanRequested: false,
    });
    return { sourceBooking, sourceClaim };
  }

  const hundredLines = await claimBookingWithLineCount(100, "e");
  assert.equal(hundredLines.sourceClaim.rentalContext.booking.lineItems.length, 100);
  assert.equal(hundredLines.sourceClaim.rentalContext.booking.lineItemsComplete, true,
    "the maximum supported complete email projection remains marked complete");
  const hundredLineAnswer = await handleChat({ channel: "email", messages: hundredLines.sourceClaim.history }, hundredLines.sourceClaim.rentalContext);
  assert.equal(hundredLineAnswer.booking, null, "Internal booking snapshots are not returned to callers");
  assert.equal(hundredLines.sourceClaim.equipmentAddition?.bookingId, hundredLines.sourceBooking._id,
    "A complete 100-line rental is linked through the verified email claim used by the inbound route");

  const oneHundredOneLines = await claimBookingWithLineCount(101, "f");
  assert.equal(oneHundredOneLines.sourceClaim.rentalContext.booking.lineItems.length, 100);
  assert.equal(oneHundredOneLines.sourceClaim.rentalContext.booking.lineItemsComplete, false,
    "a projection truncated at the limit is explicitly incomplete");
  const truncatedAnswer = await handleChat({ channel: "email", messages: oneHundredOneLines.sourceClaim.history }, oneHundredOneLines.sourceClaim.rentalContext);
  assert.equal(truncatedAnswer.booking, null,
    "truncation cannot turn the first 100 lines into a falsely complete single-period rental");

  const exactPackage = put("listings", {
    active: true, slug: "fx3-body-package", title: "Sony FX3 body package",
    inventoryFacts: { version: 1, owned: true, reviewRequired: false, contents: ["2 × NP-FZ100 batteries"], optionalContents: ["Top handle on request"] },
  });
  put("listings", {
    active: true, slug: "fx3-zoom-package", title: "Sony FX3 zoom package",
    inventoryFacts: { version: 1, owned: true, reviewRequired: false, contents: ["24–70mm zoom lens"], optionalContents: [] },
  });
  const privatePackage = put("listings", {
    active: true, suppressed: true, slug: "private-fx3-package", title: "Suppressed camera kit",
    inventoryFacts: { version: 1, owned: true, reviewRequired: false, contents: ["Private accessory"], optionalContents: [] },
  });
  const legacyLine = { title: "Older recorder", qty: 1, start, end };
  await db.patch(booking._id, { lineItems: [
    { ...legacyLine, title: exactPackage.title, listingId: exactPackage._id },
    { ...legacyLine, title: "Legacy FX3", listingId: "missing-listing" },
    { ...legacyLine, title: privatePackage.title, listingId: privatePackage._id },
  ] });
  const contentsText = "Hi Gaffer,\r\n\r\nWhat’s included in my rental kit?\r\n\r\nThanks,\r\nAlex Morgan";
  const contentsInbound = put("email_messages", {
    threadId: emailThread._id, bookingId: booking._id, direction: "in", state: "received",
    replyCapabilityVerified: true, sender: renterEmail, text: contentsText, at: Date.now(),
  });
  const contentsClaim = await inbox.claimInbound.handler({ db }, {
    secret: process.env.INBOUND_EMAIL_SECRET, inboundId: contentsInbound._id, humanRequested: false,
  });
  const contentsReply = await handleChat({ channel: "email", messages: contentsClaim.history }, contentsClaim.rentalContext);
  assert.match(contentsReply.reply, /2 × NP-FZ100 batteries/);
  assert.match(contentsReply.reply, /https:\/\/dbcinemarentals\.com\/gear\/fx3-body-package/);
  assert.match(contentsReply.reply, /current.*listing/i);
  assert.match(contentsReply.reply, /confirm.*(?:packed|contents)/i);
  assert.doesNotMatch(contentsReply.reply, /24–70mm|private-fx3-package|Private accessory|Top handle/);
  assert.match(contentsReply.reply, /Legacy FX3|Suppressed camera kit/, "the answer distinguishes unsupported old lines");
  assert.equal(contentsReply.booking, null, "explaining contents cannot attach or change the rental");
  assert.match(formatGafferEmailReply(contentsReply.reply, [], undefined, undefined, undefined, "Renter", contentsText),
    /\[View current listing\]\(https:\/\/dbcinemarentals\.com\/gear\/fx3-body-package\)/,
    "the actual email formatter preserves the exact product link");
  const { emailBookedKitQuestionText } = load("shared/gafferBookingContext.ts");
  const mixedRequest = "Hi Gaffer,\nWhat’s included in my rental kit?\nCan I also change the pickup time?\nThanks,\nAlex Morgan";
  assert.equal(emailBookedKitQuestionText(mixedRequest), mixedRequest, "a multipart email keeps all questions");
  const unrelatedFraming = "For another rental:\nWhat’s included in my rental kit?";
  assert.equal(emailBookedKitQuestionText(unrelatedFraming), unrelatedFraming, "the framing cannot silently retarget another rental");
  const contentsHistory = [
    { role: "user", content: "Can you check my Sony FX3 rental?" },
    { role: "assistant", content: "I found your rental." },
    { role: "user", content: "And what's included in the kit?" },
  ];
  assert.match((await handleChat({ channel: "email", messages: contentsHistory }, contentsClaim.rentalContext)).reply, /2 × NP-FZ100 batteries/);
  contentsHistory[1].content = "For your rental, I'd recommend the FX30 as an alternative.";
  assert.doesNotMatch((await handleChat({ channel: "email", messages: contentsHistory }, contentsClaim.rentalContext)).reply, /NP-FZ100|fx3-body-package/);
  assert.doesNotMatch((await handleChat({ channel: "email", messages: contentsClaim.history }, spoofedClaim.rentalContext)).reply, /NP-FZ100|fx3-body-package/);

  const replyInput = { threadId: emailThread._id, inboundId: contentsInbound._id, text: contentsReply.reply, humanRequested: false };
  await db.patch(exactPackage._id, { inventoryFacts: { ...exactPackage.inventoryFacts, contents: ["1 × NP-FZ100 battery"] } });
  assert.equal((await inbox.claimAutomaticReply.handler({ db }, replyInput)).state, "regenerate", "a changed public kit cannot send an old packing answer");
  const freshContents = await inbox.claimInbound.handler({ db }, {
    secret: process.env.INBOUND_EMAIL_SECRET, inboundId: contentsInbound._id, humanRequested: false,
  });
  const freshReply = await handleChat({ channel: "email", messages: freshContents.history }, freshContents.rentalContext);
  assert.match(freshReply.reply, /1 × NP-FZ100 battery/);
  const reserved = await inbox.claimAutomaticReply.handler({ db }, { ...replyInput, text: freshReply.reply });
  const dispatch = { threadId: emailThread._id, inboundId: contentsInbound._id, outboundId: reserved.outboundId, text: reserved.text };
  assert.equal(await inbox.automaticReplyDispatchSafe.handler({ db }, dispatch), true);
  await db.patch(exactPackage._id, { suppressed: true });
  assert.equal(await inbox.automaticReplyDispatchSafe.handler({ db }, dispatch), false, "dispatch checks the exact public listing again");

  await db.patch(booking._id, { siteOnly: true, status: "active", activeAdditionId: "active-addition" });
  const gearQuote = put("listings", { active: true, slug: "sixty-lens", title: "Sixty lens" });
  const request = put("email_messages", {
    threadId: emailThread._id, bookingId: booking._id, direction: "in", state: "received",
    replyCapabilityVerified: true, sender: renterEmail, text: "Please add one lens to my existing rental.", at: Date.now(),
  });
  const additionClaim = await inbox.claimInbound.handler({ db }, { secret: process.env.INBOUND_EMAIL_SECRET, inboundId: request._id, humanRequested: false });
  assert.deepEqual(additionClaim.equipmentAddition, { bookingId: booking._id, reviewAvailable: false }, "a locked rental routes to its chat without offering a new request");
  const cartArgs = { secret: process.env.INBOUND_EMAIL_SECRET, inboundId: request._id, shareKey: "a".repeat(43), lines: [{ listingId: gearQuote._id, start, end }] };
  assert.deepEqual(await inbox.prepareQuotedCart.handler({ db }, cartArgs), { ok: false, existingRentalAddition: true });
  const { _id: _requestId, _creationTime: _requestCreated, ...baseRequest } = request;
  const otherRental = put("email_messages", { ...baseRequest, state: "received", text: "Please add a lens to my Sony FX6 rental." });
  const otherRentalClaim = await inbox.claimInbound.handler({ db }, { secret: process.env.INBOUND_EMAIL_SECRET, inboundId: otherRental._id, humanRequested: false });
  assert.deepEqual(otherRentalClaim.equipmentAddition, { bookingId: null, reviewAvailable: false }, "the earlier FX3 rental is not used for a different rental request");
  put("email_messages", { ...baseRequest, state: "received", text: "Please add one lens to my existing rental." });
  const followup = put("email_messages", { ...baseRequest, state: "received", text: "Return 12 January 2030 at 6pm." });
  const followupClaim = await inbox.claimInbound.handler({ db }, { secret: process.env.INBOUND_EMAIL_SECRET, inboundId: followup._id, humanRequested: false });
  assert.equal(followupClaim.equipmentAddition?.bookingId, booking._id, "a date answer retains the recent existing-rental request scope");
  const separate = put("email_messages", { ...baseRequest, state: "received", text: "Actually, I want a new rental separately." });
  const separateClaim = await inbox.claimInbound.handler({ db }, { secret: process.env.INBOUND_EMAIL_SECRET, inboundId: separate._id, humanRequested: false });
  assert.equal(separateClaim.equipmentAddition, undefined, "a distinct hire in the same thread keeps standalone quoting");
  assert.deepEqual(await inbox.prepareQuotedCart.handler({ db }, { ...cartArgs, inboundId: separate._id }), { ok: true });

  await db.patch(booking._id, { activeAdditionId: undefined, verificationChecks: { identity: "approved", selfie: "approved", address: "approved" } });
  const readyAddition = put("email_messages", { ...baseRequest, state: "received", text: "Please add one lens to my Sony FX3 rental." });
  const readyClaim = await inbox.claimInbound.handler({ db }, { secret: process.env.INBOUND_EMAIL_SECRET, inboundId: readyAddition._id, humanRequested: false });
  assert.deepEqual(readyClaim.equipmentAddition, { bookingId: booking._id, reviewAvailable: true }, "the exact verified account and ready rental expose their own chat");
  const readyDraft = await inbox.claimAutomaticReply.handler({ db }, { ...replyInput, inboundId: readyAddition._id, text: "The team can review your equipment request.", humanRequested: false });
  const readyDispatch = { threadId: emailThread._id, inboundId: readyAddition._id, outboundId: readyDraft.outboundId, text: readyDraft.text };
  assert.equal(await inbox.automaticReplyDispatchSafe.handler({ db }, readyDispatch), true);
  await db.patch(booking._id, { activeDateStockTransferId: "date-transfer-just-started" });
  assert.equal(await inbox.automaticReplyDispatchSafe.handler({ db }, readyDispatch), false, "an older ready draft cannot dispatch after a booking change lock is set");

  chatAccount = put("accounts", { email: "chat-renter@example.invalid", name: "Chat renter" });
  put("sessions", { token: "chat-context-token", accountId: chatAccount._id, expiresAt: Date.now() + 60_000 });
  const chatBooking = put("bookings", {
    accountId: chatAccount._id,
    guestEmail: chatAccount.email,
    status: "confirmed",
    fulfilment: "delivery",
    deliveryLegs: "round_trip",
    deliveryFee: 18.5,
    lineItems: [
      null,
      { listingId: "missing-listing", title: "Sony FX3 camera | tags: internal camera", start, end, qty: 1, pickupTime: "09:00", returnTime: "17:00" },
    ],
  });
  const chatMessages = [{ role: "user", content: "Can I add a lens to my Sony FX3 rental?" }];
  answerFacts = "";
  await handleChat({ channel: "chat", token: "chat-context-token", messages: [{ role: "user", content: "Was I charged for delivery?" }] });
  assert.match(answerFacts, /recorded delivery fee £18\.50/i, "a personal delivery-charge question uses the renter's booking");
  assert.match(answerFacts, /fee record does not prove a payment or refund/i, "a recorded fee is not proof that a charge settled");
  for (const question of ["Show me my rentals", "How many bookings have I made?", "Can you show my booking history?"]) {
    answerFacts = "";
    await handleChat({ channel: "chat", token: "chat-context-token", messages: [{ role: "user", content: question }] });
    assert.match(answerFacts, /Signed-in renter's rental record/, `signed-in history questions need the account-scoped records: ${question}`);
    assert.match(answerFacts, /RENTAL HISTORY LIMIT/, "partial history must not be presented as a complete count");
    assert.doesNotMatch(answerFacts, /Private RED camera/, "signed-in history cannot include another account's rental");
  }
  const chatAnswer = await handleChat({ channel: "chat", token: "chat-context-token", messages: chatMessages });
  assert.equal(chatAnswer.booking, null,
    "the signed-in handler does not link an add-on when the account projection contains an omitted source line");
  assert.match(answerFacts, /item list is incomplete|partial item list|incomplete item list/i,
    "the signed-in handler retains the booking but tells the model its projected item list is incomplete");
  answerFacts = "";
  await handleChat({ channel: "chat", token: "chat-context-token", messages: paymentFollowUp });
  assert.match(answerFacts, /does not identify a saved rental uniquely/i, "an incomplete item list cannot identify the rental for a later payment question");
  assert.doesNotMatch(answerFacts, /recorded rental figure excluding refundable security is unavailable/i, "an unidentified rental must not be presented as the selected rental");

  const accountProjection = await accounts.myBookings.handler({ db }, { token: "chat-context-token" });
  // Signed-in Gaffer reads this same account projection. An approved result
  // must carry provenance and pickup coverage, not just the display status.
  const verificationAccount = put("accounts", { email: "verified-projection@example.invalid" });
  put("sessions", { token: "verification-projection-token", accountId: verificationAccount._id, expiresAt: Date.now() + 60_000 });
  const todayLabel = Math.floor(Date.now() / 86400000) * 86400000;
  const verificationBooking = put("bookings", {
    accountId: verificationAccount._id, status: "confirmed", paidConfirmedAt: Date.now() - 1000,
    idVerifyStatus: "verified", idVerifiedAt: Date.now() - 86400000,
    verificationProvider: "didit", idVerificationSource: "didit",
    verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
    lineItems: [{ title: "Camera", qty: 1, start: todayLabel + 86400000, end: todayLabel + 172800000, pickupTime: "10:00", returnTime: "17:00" }],
  });
  const projectVerification = async () => (await accounts.myBookings.handler({ db }, { token: "verification-projection-token" }))
    .find(row => row._id === verificationBooking._id);
  const approvedProjection = await projectVerification();
  assert.equal(approvedProjection.verificationApprovalProven, true);
  assert.equal(approvedProjection.verificationExpiredForRental, false);
  assert.equal(approvedProjection.verificationPickupIssue, null);
  const { verificationRecovery } = load("shared/gafferVerificationGuidance.ts");
  assert.match(verificationRecovery("Is my verification approved?", {
    status: approvedProjection.idVerifyStatus, source: approvedProjection.idVerificationSource,
    checks: approvedProjection.verificationChecks, approvalProven: approvedProjection.verificationApprovalProven,
    expired: approvedProjection.verificationExpiredForRental, pickupIssue: approvedProjection.verificationPickupIssue,
  }), /recorded as approved.*don't need to repeat/i);
  await db.patch(verificationBooking._id, { diditProviderPendingRevision: 1 });
  const pendingProjection = await projectVerification();
  assert.equal(pendingProjection.verificationApprovalProven, false, "pending provider changes cannot prove approval");
  assert.equal(pendingProjection.verificationChecks, null, "pending provider changes cannot expose stale checks");
  await db.patch(verificationBooking._id, { diditProviderPendingRevision: undefined, status: "pending_verification", idVerifiedAt: Date.now() - 91 * 86400000 });
  const expiredProjection = await projectVerification();
  assert.equal(expiredProjection.verificationExpiredForRental, true);
  assert.equal(expiredProjection.verificationPickupIssue, "expires", "an expired pending rental needs a new check");
  await db.patch(verificationBooking._id, { status: "confirmed", idVerifiedAt: Date.now() - 86400000,
    verificationLateBlockedProviderStatus: "Approved", verificationLateBlockedAt: Date.now() });
  const lateProjection = await projectVerification();
  assert.equal(Object.hasOwn(lateProjection, "verificationLateApprovalBlocked"), false, "internal late-decision flags stay private");
  assert.equal(lateProjection.verificationApprovalProven, false, "late approval cannot be presented as usable");
  assert.equal(lateProjection.verificationWindowClosed, true, "guidance receives the safe closed-window outcome");
  assert.match(verificationRecovery("Is my verification approved?", {
    status: lateProjection.idVerifyStatus, approvalProven: lateProjection.verificationApprovalProven,
    windowClosed: lateProjection.verificationWindowClosed, checks: lateProjection.verificationChecks,
  }), /verification is closed/i);
  const projectedChatBooking = accountProjection.find(row => row._id === chatBooking._id);
  assert.equal(projectedChatBooking.lineItemsComplete, false,
    "the renter account projection marks malformed item rows rather than crashing or declaring a complete subset");
  assert.deepEqual(projectedChatBooking.lineItems, [],
    "account consumers receive no misleading partial equipment list when any source row is malformed");
  assert.equal(projectedChatBooking.requiresDroneLicence, true,
    "an unreadable item row cannot be treated as proof that no drone licence is needed");
  assert.equal(projectedChatBooking.start, null);
  assert.equal(projectedChatBooking.end, null);
  const internalProjection = await chat._gafferContext.handler({ db, scheduler: { runAfter: async () => {} } }, {
    accountId: chatAccount._id,
    focusBookingId: chatBooking._id,
  });
  assert.equal(internalProjection.catalogueWindow, null,
    "the rental-chat projection must not construct a stock window from only the valid rows");
  assert.equal(internalProjection.booking.lineItemsComplete, false,
    "the rental-chat projection surfaces that one or more source lines were omitted");
  assert.equal(internalProjection.booking.items[0].index, 1,
    "an item after an unreadable source row keeps its original booking line index");
  assert.equal(internalProjection.booking.items[0].title, "Sony FX3 camera", "Gaffer sees the readable listing title, not internal search tags");
  assert.doesNotMatch(internalProjection.booking.rentalContents[0], /tags:/i, "Included-kit context does not leak search tags");
  assert.doesNotMatch(internalProjection.booking.summary, /tags:/i, "Booking summary does not leak search tags");
  assert.match(chatBooking.lineItems[1].title, /tags:/, "Stored booking data stays unchanged");
  assert.equal(internalProjection.booking.dates, "item dates not fully recorded",
    "an unknown line cannot become a misleading overall date range");
  const replyEvidence = JSON.parse(JSON.parse(internalProjection.replyEvidence).rental);
  assert.equal(replyEvidence.lineItemsComplete, false,
    "the rental reply evidence snapshot preserves the incomplete-line state");
  assert.deepEqual(replyEvidence.items[0], { invalidLine: true },
    "the evidence snapshot retains malformed-row position without dereferencing it");

  const zeroTimestampBooking = put("bookings", {
    accountId: chatAccount._id,
    guestEmail: chatAccount.email,
    status: "confirmed",
    lineItems: [{ title: "Zero timestamp fixture", start: 0, end: 0, qty: 1, pickupTime: null, returnTime: null }],
  });
  const zeroTimestampProjection = (await accounts.myBookings.handler({ db }, { token: "chat-context-token" }))
    .find(row => row._id === zeroTimestampBooking._id);
  assert.equal(zeroTimestampProjection.lineItemsComplete, true,
    "zero-valued timestamps and explicit null clocks are not mistaken for malformed lines");
  assert.equal(zeroTimestampProjection.start, 0);
  assert.equal(zeroTimestampProjection.end, 0);
  assert.equal(zeroTimestampProjection.lineItems[0].pickupTime, null,
    "an explicit null pickup time stays null rather than inheriting a booking default");
  assert.equal(zeroTimestampProjection.lineItems[0].returnTime, null,
    "an explicit null return time stays null rather than inheriting a booking default");

  const reversedWindowAccount = put("accounts", {
    email: "reversed-window@example.invalid",
    emailVerifiedAt: Date.now() - 1000,
    name: "Reversed window renter",
  });
  put("sessions", { token: "reversed-window-token", accountId: reversedWindowAccount._id, expiresAt: Date.now() + 60_000 });
  const reversedWindowBooking = put("bookings", {
    accountId: reversedWindowAccount._id,
    guestEmail: reversedWindowAccount.email,
    status: "confirmed",
    lineItems: [{ title: "Reversed camera rental", start: end, end: start, qty: 1, pickupTime: "09:00", returnTime: "17:00" }],
  });
  const reversedWindowProjection = (await accounts.myBookings.handler({ db }, { token: "reversed-window-token" }))
    .find(row => row._id === reversedWindowBooking._id);
  assert.equal(reversedWindowProjection.lineItemsComplete, false,
    "a reversed source period is malformed rather than a complete item window");
  assert.deepEqual(reversedWindowProjection.lineItems, [],
    "account projection must not expose an impossible booking item period");
  assert.equal(reversedWindowProjection.start, null);
  assert.equal(reversedWindowProjection.end, null);

  const reversedContext = await chat._gafferContext.handler({ db, scheduler: { runAfter: async () => {} } }, {
    accountId: reversedWindowAccount._id,
    focusBookingId: reversedWindowBooking._id,
  });
  assert.equal(reversedContext.booking.lineItemsComplete, false,
    "Gaffer must receive an incomplete-data marker for a reversed source period");
  assert.equal(reversedContext.booking.items.length, 0,
    "Gaffer must not receive the invalid period as a rental fact");
  assert.equal(reversedContext.catalogueWindow, null,
    "an impossible source period cannot be reused as an add-on availability window");
  assert.equal(reversedContext.booking.dates, "item dates not fully recorded");
  const reversedEvidence = JSON.parse(JSON.parse(reversedContext.replyEvidence).rental);
  assert.equal(reversedEvidence.lineItemsComplete, false,
    "the reply evidence snapshot must not restore completeness for an impossible source period");
  assert.deepEqual(reversedEvidence.items[0], { invalidLine: true },
    "an impossible source period is retained only as an invalid source-line marker");

  chatAccount = reversedWindowAccount;
  const reversedWindowAnswer = await handleChat({
    channel: "chat",
    token: "reversed-window-token",
    messages: [{ role: "user", content: "Can I add a lens to my camera rental?" }],
  });
  assert.equal(reversedWindowAnswer.booking, null,
    "the real signed-in Gaffer handler must not attach an add-on to an impossible source period");
  assert.match(answerFacts, /item list is incomplete|partial item list|incomplete item list/i,
    "the answer model is told the date data is incomplete instead of seeing reversed dates");
  console.log("PASS Gaffer email incomplete booking context: omitted source lines cannot become an add-on window");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
