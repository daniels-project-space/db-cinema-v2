const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");

const {
  TRAFALGAR_PICKUP_AREA,
  gafferPickupDisclosureInstruction,
  redactPickupDisclosureText,
  redactRenterHandoverText,
} = load("shared/pickupLocation.ts");
const { TRAFALGAR_PICKUP_ADDRESS, TRAFALGAR_PICKUP_INSTRUCTIONS, LEO_SUPPORT_PHONE } = load("convex/lib/pickupLocation.ts");

async function main() {
  const clientBundle = await require("esbuild").build({ stdin: { contents: 'import * as terms from "./shared/rentalDeliveryQuote"; console.log(terms)', resolveDir: path.resolve(__dirname, ".."), loader: "ts" }, bundle: true, platform: "browser", write: false });
  assert.doesNotMatch(clientBundle.outputFiles[0].text, /The Grand Building|Waterstones|WC2N\s*5EJ/i, "The complete browser-importable delivery terms module contains no protected pickup landmark, even without tree-shaking");
  const pickupSafetyBundle = await require("esbuild").build({ entryPoints: [path.resolve(__dirname, "../shared/pickupLocation.ts")], bundle: true, platform: "browser", treeShaking: false, write: false });
  assert.doesNotMatch(pickupSafetyBundle.outputFiles[0].text, /The Grand Building|Waterstones|WC2N\s*5EJ|\+44\s*7933\s*019849/i, "Browser-safe redaction helpers never embed private pickup details");
  for (const browserEntry of ["../src/components/gaffer/GafferSession.tsx", "../src/components/gaffer/voiceDisclosure.ts", "../src/lib/gaffer.ts", "../src/components/admin/RentalFulfilmentDetails.tsx"]) {
    assert.doesNotMatch(fs.readFileSync(path.resolve(__dirname, browserEntry), "utf8"), /convex\/lib\/pickupLocation/, `${browserEntry} cannot import server-only handover constants`);
  }
  const beforeGates = gafferPickupDisclosureInstruction(TRAFALGAR_PICKUP_AREA, null);
  assert.match(beforeGates, /general area before a booking is paid, verified and confirmed/i);
  assert.match(beforeGates, /in Trafalgar Square/i);
  assert.doesNotMatch(beforeGates, /The Grand Building|Waterstones|WC2N\s*5EJ|\+44/i);

  const afterGates = gafferPickupDisclosureInstruction(TRAFALGAR_PICKUP_AREA, TRAFALGAR_PICKUP_ADDRESS);
  assert.match(afterGates, /passed payment, verification and booking confirmation/i);
  assert.ok(afterGates.includes(TRAFALGAR_PICKUP_ADDRESS));
  const afterOneWay = gafferPickupDisclosureInstruction(TRAFALGAR_PICKUP_AREA, TRAFALGAR_PICKUP_ADDRESS, true);
  assert.match(afterOneWay, /exact return details/i, "a one-way delivery describes the depot as a return, not pickup, point");

  const historicalMessage = `Pickup address: The Grand Building\nTrafalgar Square\nLondon\nWC2N 5EJ\nPlease meet us at the confirmed time outside the Waterstones bookstore at Trafalgar Square.\nhttps://www.google.com/maps/search/The+Grand+Building\nCall +44 7933 019849`;
  const redacted = redactPickupDisclosureText(historicalMessage, "10 Example Street, London SW1A 1AA");
  assert.match(redacted, /Trafalgar Square/);
  assert.doesNotMatch(redacted, /The Grand Building|Waterstones|WC2N\s*5EJ|google\.com\/maps\/search|\+44\s*7933/i);
  for (const landmark of ["Waterstones", "Waterstone's", "Waterstone’s"]) {
    assert.ok(!redactPickupDisclosureText(`Meet outside ${landmark}.`).includes(landmark), `${landmark} must stay hidden before confirmation`);
    assert.ok(!redactPickupDisclosureText(`The landmark is ${landmark}`).includes(landmark), `${landmark} must also be hidden outside meeting instructions`);
    assert.ok(!redactPickupDisclosureText(`${landmark}, Trafalgar Square`).includes(landmark), `A bare ${landmark} mention must not expose the meeting point`);
    assert.ok(!redactPickupDisclosureText(`More details: https://example.com/${encodeURIComponent(landmark)}`).includes(landmark), `A URL path must not expose ${landmark}`);
  }
  assert.match(redactRenterHandoverText('Waterstones, Trafalgar Square', { fulfilment: 'pickup' }, true, 'renter'), /Waterstones/, 'A cleared pickup retains its meeting point');
  for (const phone of ["07933 019849", "0044 7933 019849", "44 (0)7933-019849", "+44 7933 01 98 49", "7933 019849", "7933019849", "7933-019-849"]) {
    const safePhoneMessage = redactPickupDisclosureText(`Call Leo on ${phone} outside the Grand Building.`);
    assert.ok(!safePhoneMessage.includes(phone), `alternate phone formatting stays hidden: ${phone}`);
    assert.doesNotMatch(safePhoneMessage, /07933|7933|Grand Building/i,
      `alternate formatting cannot bypass the pre-handover disclosure filter: ${phone}`);
  }
  for (const formatted of ["WC2N-5EJ", "WC2N 5 E J", "W C 2 N 5 E J", "W.C.2.N.5.E.J", "Grand Bldg.", "Grand-Building"]) {
    assert.ok(!redactPickupDisclosureText(`Meet at ${formatted}`).includes(formatted), `alternate pickup detail stays hidden: ${formatted}`);
  }
  assert.doesNotMatch(redactPickupDisclosureText("Delivery address: 10 Example Street, London SW1A 1AA", "10 Example Street, London SW1A 1AA"), /10 Example Street/i);
  for (const link of ["https://www.google.com/maps/place/Grand+Building", "https://maps.google.com/?q=Grand+Building", "https://maps.app.goo.gl/abc123"]) {
    assert.doesNotMatch(redactPickupDisclosureText(`Open directions: ${link}`), /https:\/\/(?:www\.google\.com\/maps|maps\.(?:google\.com|app\.goo\.gl))/i, "map links cannot disclose the pickup point before confirmation");
  }
  for (const link of ["https://maps.apple.com/?q=private", "https://goo.gl/maps/abc123", "https://www.openstreetmap.org/?mlat=1&mlon=2"]) {
    assert.ok(!redactPickupDisclosureText(`Directions: ${link}`).includes(link), "alternate map links must not reveal a meeting point before confirmation");
  }
  for (const link of ["https://example.com/search?q=The%20Grand%20Building", "https://example.com/search?q=The%252BGrand%252BBuilding", "https://example.com/search?q=WC2N%25205EJ", "https://example.com/search?q=Waterstones", "https://example.com/contact?phone=%2B44%207933%20019849", "https://example.com/search?q=10%20Example%20Street%2C%20London%20SW1A%201AA"]) {
    assert.ok(!redactPickupDisclosureText(`Details: ${link}`, "10 Example Street, London SW1A 1AA").includes(link), "encoded links cannot reveal private handover details");
  }
  for (const link of ["https://example.com/?q=Grand%20Building&bad=%ZZ", "https://example.com/?q=WC2N%25205EJ&bad=%", "https://example.com/?q=Waterstone%E2%80%99s&bad=%FF"]) {
    assert.ok(!redactPickupDisclosureText(`Details: ${link}`).includes(link), "malformed escapes must not bypass pickup privacy");
  }
  assert.match(redactPickupDisclosureText("Our catalogue: https://example.com/gear"), /https:\/\/example\.com\/gear/, "unrelated links remain usable");

  const settings = load("convex/settings.ts");
  process.env.ADMIN_TOKEN = "fixture-admin";
  put("settings", { businessAddress: TRAFALGAR_PICKUP_ADDRESS });
  const publicSettings = await settings.get.handler({ db }, {});
  assert.equal("businessAddress" in publicSettings, false, "public settings never expose the configured exact address");
  const settingsRow = await db.query("settings").first();
  const billingAddress = "8 Billing Fixture Road, London SW1A 1AA";
  await db.patch(settingsRow._id, {businessAddress: billingAddress});
  const adminSettings = await settings.adminGet.handler({db}, {token: "fixture-admin"});
  assert.equal(adminSettings.pickupAddress, TRAFALGAR_PICKUP_ADDRESS);
  assert.equal(adminSettings.config.businessAddress, billingAddress);
  assert.deepEqual(await settings.adminGet.handler({db}, {token: "fixture-outsider"}), {authorized: false});
  assert.equal("pickupAddress" in (await settings.get.handler({db}, {})), false);
  assert.doesNotMatch((await settings.pickupAddress.handler({db}, {})).businessAddress, /Billing Fixture Road/);
  for (const protectedPhone of ["+44 7933 019849", "07933 019849", "44 (0)7933-019849", "0044 7933 019849", "+44 (0)7933 019849", "Office +44 20 7000 0000; collection +44 7933 019849", "+44 7933 019849 ext 22"]) {
    await db.patch(settingsRow._id, {businessPhone: protectedPhone});
    assert.equal((await settings.get.handler({db}, {})).businessPhone, "", "A protected pickup contact cannot be published through settings or the footer");
    assert.equal((await settings.adminGet.handler({db}, {token: "fixture-admin"})).config.businessPhone, protectedPhone, "Admins retain the saved contact");
  }
  await db.patch(settingsRow._id, {businessPhone: "+44 20 7000 0000"});
  assert.equal((await settings.get.handler({db}, {})).businessPhone, "+44 20 7000 0000", "A different public business number remains available");
  const footerSource = fs.readFileSync(path.join(__dirname, "../src/components/Footer.tsx"), "utf8");
  assert.match(footerSource, /publicContentQuery\(api\.settings\.get,\s*\{\}\)/,'The public footer reads the filtered public settings boundary');
  assert.doesNotMatch(footerSource, /LEO_SUPPORT_PHONE|7933\s*019849/,'The footer does not embed the gated contact separately');

  const contactPage = fs.readFileSync(path.join(__dirname, "../src/app/contact/page.tsx"), "utf8");
  assert.match(contactPage, /Trafalgar Square, London/);
  assert.doesNotMatch(contactPage, /The Grand Building|WC2N\s*5EJ|Waterstones bookstore/i);

  process.env.ADMIN_TOKEN = "fixture-admin";
  const account = put("accounts", { email: "pickup-privacy@example.invalid", emailVerifiedAt: 1 });
  put("sessions", { token: "pickup-privacy", accountId: account._id, expiresAt: Date.now() + 60_000 });
  const fullMessage = `${historicalMessage}\n${"Helpful rental details. ".repeat(20)}END OF MESSAGE`;
  const historical = put("messages", { accountId: account._id, sender: "owner", text: fullMessage, meta: { supportPhone: "+44 7933 019849", pickupMapUrl: "https://maps.app.goo.gl/private", details: { lines: ["The Grand Building", "WC2N 5EJ", "Keep your case"] } }, at: Date.now() });
  const ownMessage = put("messages", { accountId: account._id, sender: "renter", text: "Is the meeting point Waterstones?", at: Date.now() + 1 });
  const rentalChat = load("convex/rentalChat.ts");
  const context = { db, scheduler: { runAfter: async () => {} } };
  const paginationOpts = { numItems: 50, cursor: null };
  const support = await rentalChat.messages.handler(context, { token: "pickup-privacy", paginationOpts });
  const storefrontChat = load("convex/chat.ts");
  const storefrontSupport = await storefrontChat.myThread.handler(context, { token: "pickup-privacy" });
  const storefrontMessage = storefrontSupport.find(message => message._id === historical._id);
  assert.doesNotMatch(storefrontMessage.text, /Grand Building|Waterstones|WC2N\s*5EJ|7933/i, "the storefront widget applies the same general-chat disclosure gate");
  assert.equal(storefrontMessage.meta.supportPhone, undefined);
  assert.equal(storefrontMessage.meta.pickupMapUrl, undefined);
  assert.doesNotMatch(JSON.stringify(storefrontMessage.meta), /Grand Building|WC2N\s*5EJ/i, "nested historical metadata cannot bypass the storefront disclosure gate");
  assert.match(storefrontMessage.text, /END OF MESSAGE$/, "the widget preserves full messages");
  const renterView = support.page.find(message => message._id === historical._id);
  assert.doesNotMatch(renterView.text, /Grand Building|Waterstones|WC2N\s*5EJ|7933/i, "general support history cannot disclose unbound handover details");
  assert.match(renterView.text, /END OF MESSAGE$/, "sanitizing a full support message does not truncate its answer");
  assert.equal(renterView.meta.supportPhone, undefined);
  assert.equal(renterView.meta.pickupMapUrl, undefined);
  assert.doesNotMatch(JSON.stringify(renterView.meta), /Grand Building|WC2N\s*5EJ/i, "nested historical metadata cannot bypass the account-chat disclosure gate");
  assert.equal(renterView.meta.details.lines[2], "Keep your case", "unrelated card data remains usable");
  assert.equal(support.page.find(message => message._id === ownMessage._id).text, ownMessage.text, "a renter can still see their own question");
  const admin = await rentalChat.messages.handler(context, { token: "fixture-admin", admin: true, accountId: account._id, paginationOpts });
  assert.equal(admin.page.find(message => message._id === historical._id).text, fullMessage, "admin history remains complete");
  const booking = put("bookings", { accountId: account._id, status: "pending_verification", fulfilment: "pickup", lineItems: [{start:Date.now()+2*86400000,end:Date.now()+3*86400000,pickupTime:"10:00",qty:1}], verificationProvider: "didit", idVerifyStatus: "verified", idVerificationSource: "didit", idVerifiedAt: Date.now(), verificationChecks: { identity: "approved", selfie: "approved", address: "approved" }, paidConfirmedAt: Date.now() });
  const bookedMessage = put("messages", { accountId: account._id, bookingId: booking._id, sender: "owner", text: fullMessage, at: Date.now() });
  const formattedMessage = put("messages", { accountId: account._id, bookingId: booking._id, sender: "owner", text: "Meet at Grand Bldg., WC2N-5EJ. Postcode W C 2 N 5 E J. Landmark: Waterstone’s.", at: Date.now() + 1 });
  const bookingMessages = () => rentalChat.messages.handler(context, { token: "pickup-privacy", bookingId: booking._id, paginationOpts });
  const pending = (await bookingMessages()).page.find(message => message._id === bookedMessage._id);
  assert.doesNotMatch(pending.text, /Grand Building|Waterstones|WC2N\s*5EJ|7933/i, "booking history hides handover details until confirmation");
  assert.match(pending.text, /END OF MESSAGE$/, "sanitizing a full booking message does not truncate its answer");
  const widgetPending = (await storefrontChat.myThread.handler(context, { token: "pickup-privacy", bookingId: booking._id })).find(message => message._id === bookedMessage._id);
  assert.equal(widgetPending.text, pending.text, "storefront and account chat apply the same pending booking gate");
  for (const message of [(await bookingMessages()).page.find(message => message._id === formattedMessage._id), (await storefrontChat.myThread.handler(context, { token: "pickup-privacy", bookingId: booking._id })).find(message => message._id === formattedMessage._id)]) {
    assert.doesNotMatch(message.text, /Grand Bldg|WC2N-5EJ|W C 2 N 5 E J|Waterstone[’']s/i, "both renter chat paths redact alternate formatting before confirmation");
  }
  booking.status = "confirmed";
  const confirmed = (await bookingMessages()).page.find(message => message._id === bookedMessage._id);
  assert.equal(confirmed.text, fullMessage, "the approved, paid and confirmed rental retains its own handover details");
  const widgetConfirmed = (await storefrontChat.myThread.handler(context, { token: "pickup-privacy", bookingId: booking._id })).find(message => message._id === bookedMessage._id);
  assert.equal(widgetConfirmed.text, fullMessage, "the storefront widget preserves approved handover details");
  assert.equal((await bookingMessages()).page.find(message => message._id === formattedMessage._id).text, formattedMessage.text, "confirmed renters keep the original message");
  const originalPaidAt = booking.paidConfirmedAt;
  const originalVerifiedAt = booking.idVerifiedAt;
  for (const [label, changes] of [
    ["payment is missing", { paidConfirmedAt: undefined }],
    ["payment is in the future", { paidConfirmedAt: Date.now() + 60_000 }],
    ["verification is pending", { idVerifyStatus: "pending" }],
    ["verification timestamp is missing", { idVerifiedAt: undefined }],
    ["address check is not approved", { verificationChecks: { identity: "approved", selfie: "approved", address: "pending" } }],
    ["provider decision is pending", { diditProviderPendingRevision: 2 }],
    ["approval expires before pickup", { idVerifiedAt: Date.now() - 89 * 86400000 }],
    ["pickup time is missing", { lineItems: [{start:Date.now()+2*86400000,end:Date.now()+3*86400000,qty:1}] }],
    ["booking is cancelled", { status: "cancelled" }],
  ]) {
    Object.assign(booking, { status: "confirmed", paidConfirmedAt: originalPaidAt, idVerifyStatus: "verified", idVerifiedAt: originalVerifiedAt, diditProviderPendingRevision: undefined, lineItems: [{start:Date.now()+2*86400000,end:Date.now()+3*86400000,pickupTime:"10:00",qty:1}], verificationChecks: { identity: "approved", selfie: "approved", address: "approved" } }, changes);
    const accountMessage = (await bookingMessages()).page.find(message => message._id === bookedMessage._id);
    const widgetMessage = (await storefrontChat.myThread.handler(context, { token: "pickup-privacy", bookingId: booking._id })).find(message => message._id === bookedMessage._id);
    for (const message of [accountMessage, widgetMessage]) assert.doesNotMatch(message.text, /Grand Building|Waterstones|WC2N\s*5EJ|7933/i, `handover details stay hidden when ${label}`);
    const assistant = await storefrontChat._gafferContext.handler(context, { accountId: account._id, focusBookingId: booking._id });
    assert.equal(assistant.location, null, `Gaffer cannot read the exact meeting point when ${label}`);
    assert.doesNotMatch(JSON.stringify(assistant.messages), /Grand Building|Waterstones|WC2N\s*5EJ|7933/i, `Gaffer history stays redacted when ${label}`);
  }

  const providerFields = { status: "confirmed", fulfilment: "pickup", paidConfirmedAt: originalPaidAt, idVerifyStatus: "verified", idVerifiedAt: originalVerifiedAt, diditProviderPendingRevision: undefined, verificationChecks: { identity: "approved", selfie: "approved", address: "approved" } };
  await db.patch(booking._id, { ...providerFields, guestEmail: account.email, lineItems: booking.lineItems.map(line => ({ ...line, title: "Synthetic kit" })) });
  await storefrontChat.postBookingMessages.handler(context, { bookingId: booking._id });
  assert.ok(booking.chatConfirmationMessageId);
  assert.match((await db.get(booking.chatConfirmationMessageId)).text, /Grand Building/);
  const deliveryAddress = "10 Delivery Fixture Street, London SW1A 1AA";
  await db.patch(booking._id, { fulfilment: "delivery", deliveryLegs: "round_trip", address: deliveryAddress });
  const views = async () => [(await bookingMessages()).page, await storefrontChat.myThread.handler(context, { token: "pickup-privacy", bookingId: booking._id })];
  const noDepot = /Grand Building|Waterstones|WC2N\s*5EJ|maps\.app\.goo\.gl/i;
  for (const view of await views()) {
    const formerPickup = view.find(message => message._id === booking.chatConfirmationMessageId);
    assert.equal(formerPickup.confirmationSuperseded, true, "A pickup confirmation is historical after a delivery change");
    assert.match(formerPickup.text, /handover details have changed/i);
    assert.doesNotMatch(formerPickup.text, noDepot);
    assert.doesNotMatch(view.find(message => message._id === bookedMessage._id).text, noDepot, "Legacy messages cannot revive the depot");
  }
  const accountScope = { accountId: account._id, bookingId: booking._id };
  const gafferContext = () => storefrontChat._gafferContext.handler(context, { accountId: account._id, focusBookingId: booking._id });
  assert.equal((await gafferContext()).location, null);
  assert.doesNotMatch(JSON.stringify((await gafferContext()).messages), noDepot, "Round-trip Gaffer context cannot read historic depot details");
  const proposed = `Return to ${TRAFALGAR_PICKUP_ADDRESS}. Call Leo on ${LEO_SUPPORT_PHONE}. Delivery address on the booking: ${deliveryAddress}.`;
  await storefrontChat._postBot.handler(context, { ...accountScope, text: proposed, meta: { pickupMapUrl: "https://maps.app.goo.gl/private" } });
  const latest = (await bookingMessages()).page.find(message => message.sender === "bot");
  assert.doesNotMatch(latest.text, noDepot);
  assert.match(latest.text, /See current delivery details/);
  assert.doesNotMatch(latest.text, /until the rental is ready/i);
  assert.ok(latest.text.includes(LEO_SUPPORT_PHONE), "A cleared rental keeps its support contact");
  assert.ok(!latest.text.includes(deliveryAddress), "A model-generated reply does not repeat the customer's private address");
  assert.equal(latest.meta.pickupMapUrl, undefined);

  const emailInbox = load("convex/emailInbox.ts");
  const secret = "synthetic-pickup-release-fixture";
  process.env.INBOUND_EMAIL_SECRET = secret;
  await db.patch(account._id, { normalizedEmail: account.email });
  const emailMigration = await db.query("normalized_account_email_migrations").first();
  if (!emailMigration) put("normalized_account_email_migrations", { key: "accounts-v1", complete: true });
  const emailThread = put("email_threads", { ...accountScope, email: account.email, verifiedRenterEmail: account.email, replyKey: "d".repeat(24), subject: "Delivery", status: "open" });
  put("email_messages", { threadId: emailThread._id, direction: "out", text: proposed, at: Date.now() - 10_000, state: "sent" });
  const inbound = put("email_messages", { threadId: emailThread._id, bookingId: booking._id, providerId: "delivery-fixture-inbound", sender: account.email, text: "Where are we returning the gear?", direction: "in", state: "received", replyCapabilityVerified: true, at: Date.now() });
  const claimed = await emailInbox.claimInbound.handler(context, { secret, inboundId: inbound._id, humanRequested: false });
  assert.equal(claimed.state, "claimed");
  assert.doesNotMatch(JSON.stringify(claimed.history), noDepot, "Round-trip Gaffer email history also hides the old depot");
  const outbound = await emailInbox.claimAutomaticReply.handler(context, { threadId: emailThread._id, inboundId: inbound._id, text: proposed, humanRequested: false });
  assert.equal(outbound.state, "claimed");
  assert.doesNotMatch(outbound.text, noDepot);
  assert.ok(outbound.text.includes(LEO_SUPPORT_PHONE));
  const dispatchArgs = { threadId: emailThread._id, inboundId: inbound._id, outboundId: outbound.outboundId };
  assert.equal(await emailInbox.automaticReplyDispatchSafe.handler(context, { ...dispatchArgs, text: outbound.text }), true);
  await db.patch(outbound.outboundId, { text: proposed });
  assert.equal(await emailInbox.automaticReplyDispatchSafe.handler(context, { ...dispatchArgs, text: proposed }), false, "A stored legacy depot disclosure is stopped before email sends");

  await db.patch(booking._id, { deliveryLegs: "one_way" });
  assert.equal((await gafferContext()).location, TRAFALGAR_PICKUP_ADDRESS, "The same cleared one-way booking can receive the actual return point");
  await storefrontChat._postBot.handler(context, { ...accountScope, text: `Return to ${TRAFALGAR_PICKUP_ADDRESS}.` });
  assert.match((await bookingMessages()).page.find(message => message.sender === "bot").text, /Grand Building/);
  await db.patch(booking._id, { paidConfirmedAt: undefined });
  assert.equal((await gafferContext()).location, null, "Changing fulfilment never bypasses the payment gate");
  assert.doesNotMatch(JSON.stringify((await gafferContext()).messages), noDepot);

  // The renter can have one item in their custody and still need verification
  // for another collection. Returns stay available through the handover panel.
  const day = Math.floor(Date.now() / 86_400_000) * 86_400_000;
  const partial = put("bookings", {
    ...providerFields, accountId: account._id, guestEmail: account.email,
    verificationProvider: "didit", idVerificationSource: "didit",
    status: "confirmed", pickupTime: "10:00", returnTime: "18:00",
    lineItems: [
      { lineInstanceId: "first", listingId: "camera", title: "Camera", qty: 1, start: day, end: day + 3 * 86_400_000 },
      { lineInstanceId: "later", listingId: "lens", title: "Lens", qty: 1, start: day + 2 * 86_400_000, end: day + 3 * 86_400_000 },
    ],
  });
  const partialScope = { accountId: account._id, bookingId: partial._id };
  const partialContext = () => storefrontChat._gafferContext.handler(context, { accountId: account._id, focusBookingId: partial._id });
  const oldPickup = put("messages", {
    ...partialScope, sender: "bot", text: historicalMessage, at: Date.now() - 15_000,
    meta: { pickupMapUrl: "https://maps.app.goo.gl/private" },
  });
  put("chat_threads", { ...partialScope, lastMessage: historicalMessage, lastSender: "bot", updatedAt: Date.now() - 15_000 });
  put("messages", { ...partialScope, sender: "system", text: historicalMessage, at: Date.now() - 14_000,
    meta: { kind: "rental_chat_reminder", reminderKind: "pickup", pickupMapUrl: "https://maps.app.goo.gl/private", supportPhone: LEO_SUPPORT_PHONE } });
  const returnReminder = put("messages", { ...partialScope, sender: "system", text: "Return: 18:00 London time. Items: 1× Camera.", at: Date.now() - 13_000,
    meta: { kind: "rental_chat_reminder", reminderKind: "return", reminderDueAt: 1900000000000,
      reminderKey: "internal-schedule-key", reminderLines: ['["fixture","Camera",1,1900000000123,1900003600123]'] } });
  put("messages", { ...partialScope, sender: "renter", text: "Can I collect the lens at the same place?", at: Date.now() - 10_000 });
  const priorContext = await partialContext();
  assert.equal(priorContext.location, TRAFALGAR_PICKUP_ADDRESS);
  const partialThread = put("email_threads", { ...partialScope, email: account.email, verifiedRenterEmail: account.email, replyKey: "a".repeat(24), subject: "Pickup", status: "open" });
  put("email_messages", { threadId: partialThread._id, direction: "out", text: historicalMessage, at: Date.now() - 12_000, state: "sent" });
  const partialInbound = put("email_messages", { threadId: partialThread._id, bookingId: partial._id, providerId: "later-pickup-fixture", sender: account.email, text: "Where do I collect the lens?", direction: "in", state: "received", replyCapabilityVerified: true, at: Date.now() - 5_000 });
  const partialEmail = await emailInbox.claimInbound.handler(context, { secret, inboundId: partialInbound._id, humanRequested: false });
  assert.equal(partialEmail.state, "claimed");
  const preparedPickup = await emailInbox.claimAutomaticReply.handler(context, { threadId: partialThread._id, inboundId: partialInbound._id, text: historicalMessage, humanRequested: false });
  const partialDispatch = { threadId: partialThread._id, inboundId: partialInbound._id, outboundId: preparedPickup.outboundId, text: preparedPickup.text };
  assert.equal(await emailInbox.automaticReplyDispatchSafe.handler(context, partialDispatch), true);

  await db.patch(partial._id, { status: "active", pickedUpAt: Date.now() - 1_000 });
  put("rental_handover_receipts", { bookingId: partial._id, items: [{ lineInstanceId: "first", quantity: 1 }] });
  const partialLatest = await partialContext();
  assert.equal(partialLatest.booking.handoverReady, true, "Existing custody keeps approved return access");
  assert.equal(partialLatest.booking.laterPickupBlocked, true, "The remaining pickup is not cleared");
  assert.equal(partialLatest.location, null);
  assert.doesNotMatch(JSON.stringify(partialLatest.messages), noDepot);
  const partialDirectory = (await rentalChat.mine.handler(context, { token: "pickup-privacy" })).find(rental => rental._id === partial._id);
  assert.doesNotMatch(partialDirectory.lastMessage, noDepot, "The rental directory preview hides the earlier pickup address");
  assert.equal(partialDirectory.handoverDetails.pickupAddress, null);
  assert.equal(partialDirectory.handoverDetails.returnAddress, TRAFALGAR_PICKUP_ADDRESS);
  const partialPlanner = await storefrontChat._gafferRentalPlannerContext.handler(context, partialScope);
  assert.equal(partialPlanner, null, "The external planner cannot receive booked clocks while the later pickup is blocked");
  assert.equal(await emailInbox.automaticReplyDispatchSafe.handler(context, partialDispatch), false, "A reserved answer cannot send after the later pickup is gated");
  const newInbound = put("email_messages", { threadId: partialThread._id, bookingId: partial._id, providerId: "later-pickup-new-question", sender: account.email, text: "Does the lens also need verification?", direction: "in", state: "received", replyCapabilityVerified: true, at: Date.now() });
  const latestEmail = await emailInbox.claimInbound.handler(context, { secret, inboundId: newInbound._id, humanRequested: false });
  assert.equal(latestEmail.state, "claimed");
  assert.equal(latestEmail.rentalContext.booking.handoverDetails.pickupAddress, null);
  assert.equal(latestEmail.rentalContext.booking.handoverDetails.returnAddress, TRAFALGAR_PICKUP_ADDRESS);
  assert.doesNotMatch(JSON.stringify(latestEmail.history), noDepot);
  assert.equal(await storefrontChat._postBot.handler(context, { ...partialScope, text: historicalMessage, replyEvidence: priorContext.replyEvidence }), true);
  const [staleWrite] = await db.query("messages").withIndex("by_booking_account_at", q => q.eq("bookingId", partial._id).eq("accountId", account._id)).order("desc").take(1);
  assert.match(staleWrite.text, /details changed while I was checking/);
  await storefrontChat._postBot.handler(context, { ...partialScope, text: historicalMessage, meta: { pickupMapUrl: "https://maps.app.goo.gl/private" } });
  const partialAccountMessages = await rentalChat.messages.handler(context, { token: "pickup-privacy", bookingId: partial._id, paginationOpts });
  const oldPickupProjection = partialAccountMessages.page.find(message => message._id === oldPickup._id);
  assert.doesNotMatch(oldPickupProjection.text, noDepot);
  assert.equal(oldPickupProjection.meta.pickupMapUrl, undefined);
  assert.doesNotMatch(JSON.stringify(partialAccountMessages.page), noDepot);
  // Match the complete contact number, not a four-digit fragment that can
  // coincidentally occur in an unrelated JSON timestamp or booking ID.
  const leoNumber = /(?<!\d)(?:(?:\+|00)?44[\s().-]*(?:0[\s().-]*)?|0)?7933[\s().-]*0[\s().-]*1[\s().-]*9[\s().-]*8[\s().-]*4[\s().-]*9(?!\d)/i;
  for (const phone of [LEO_SUPPORT_PHONE, "07933 019849", "0044 7933 019849", "44 (0)7933-019849", "7933019849"]) assert.match(phone, leoNumber, "The privacy assertion recognizes each complete contact number variant");
  assert.doesNotMatch(JSON.stringify(partialAccountMessages.page), leoNumber, "The old pickup reminder no longer carries its exact contact details");
  assert.equal(partialAccountMessages.page.find(message => message._id === returnReminder._id).text, returnReminder.text, "Return timing and item instructions remain visible");
  const safeReturn = partialAccountMessages.page.find(message => message._id === returnReminder._id);
  assert.equal(safeReturn.meta.reminderDueAt, 1900000000000, "The already-held item's return remains usable");
  assert.equal(safeReturn.meta.reminderLines, undefined, "Return metadata must not expose the blocked pickup instant");
  assert.equal(safeReturn.meta.reminderKey, undefined);
  const partialWidgetMessages = await storefrontChat.myThread.handler(context, { token: "pickup-privacy", bookingId: partial._id });
  assert.doesNotMatch(JSON.stringify(partialWidgetMessages), noDepot, "The storefront follows the same partial pickup restrictions");
  const widgetReturn = partialWidgetMessages.find(message => message._id === returnReminder._id);
  assert.equal(widgetReturn.text, returnReminder.text);
  assert.equal(widgetReturn.meta.reminderLines, undefined);
  assert.equal(widgetReturn.meta.reminderKey, undefined);
  put("rental_handover_receipts", { bookingId: partial._id, items: [{ lineInstanceId: "later", quantity: 1 }] });
  const fullyCollected = await partialContext();
  assert.equal(fullyCollected.booking.laterPickupBlocked, false, "Verified rentals with no further collection need retain ordinary return guidance");
  assert.equal(fullyCollected.location, TRAFALGAR_PICKUP_ADDRESS);
  console.log("PASS pickup disclosure: public area stays visible; exact address, landmark and directions stay gated and historical Gaffer context is redacted.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
