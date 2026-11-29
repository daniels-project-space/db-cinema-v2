const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");

const {
  TRAFALGAR_PICKUP_ADDRESS,
  TRAFALGAR_PICKUP_AREA,
  gafferPickupDisclosureInstruction,
  redactPickupDisclosureText,
} = load("shared/pickupLocation.ts");

async function main() {
  const clientBundle = await require("esbuild").build({ stdin: { contents: 'import * as terms from "./shared/rentalDeliveryQuote"; console.log(terms)', resolveDir: path.resolve(__dirname, ".."), loader: "ts" }, bundle: true, platform: "browser", write: false });
  assert.doesNotMatch(clientBundle.outputFiles[0].text, /The Grand Building|Waterstones|WC2N\s*5EJ/i, "The complete browser-importable delivery terms module contains no protected pickup landmark, even without tree-shaking");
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
  }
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
  for (const protectedPhone of ["+44 7933 019849", "07933 019849", "44 (0)7933-019849", "0044 7933 019849", "+44 (0)7933 019849", "Office +44 20 7000 0000; collection +44 7933 019849", "+44 7933 019849 ext 22"]) {
    await db.patch(settingsRow._id, {businessPhone: protectedPhone});
    assert.equal((await settings.get.handler({db}, {})).businessPhone, "", "A protected pickup contact cannot be published through settings or the footer");
    assert.equal((await settings.adminGet.handler({db}, {token: "fixture-admin"})).config.businessPhone, protectedPhone, "Admins retain the saved contact");
  }
  await db.patch(settingsRow._id, {businessPhone: "+44 20 7000 0000"});
  assert.equal((await settings.get.handler({db}, {})).businessPhone, "+44 20 7000 0000", "A different public business number remains available");
  const footerSource = fs.readFileSync(path.join(__dirname, "../src/components/Footer.tsx"), "utf8");
  assert.match(footerSource, /c\.query\(api\.settings\.get/,'The public footer reads the filtered public settings boundary');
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
  const context = { db };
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
  }
  console.log("PASS pickup disclosure: public area stays visible; exact address, landmark and directions stay gated and historical Gaffer context is redacted.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
