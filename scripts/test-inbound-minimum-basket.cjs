const assert = require("node:assert/strict");
const { load, setMock } = require("./lib/rentalTestHarness.cjs");

process.env.INBOUND_EMAIL_SECRET = "fixture-inbound-secret";
process.env.NEXT_PUBLIC_CONVEX_URL = "https://example.invalid";
const baseQuote = {
  start: "2030-11-20", end: "2030-11-20", pickupTime: "10:00", returnTime: "18:00", days: 1,
  estimated: false, timed: true, stockVerified: true, requirementsComplete: true, complete: false, total: 64,
  requests: [{ subject: "wireless microphone kits", quantity: 4, fulfilled: 3, lines: [
    { listingId: "rode", title: "RØDE two-kit package", slug: "rode", quantity: 1, providedUnits: 2, total: 42, perDay: 42, alternative: false },
    { listingId: "dji2", title: "DJI Mic 2 set", slug: "dji2", quantity: 1, providedUnits: 1, total: 22, perDay: 22, alternative: false },
  ], minimumRentalOffer: {
    listingId: "dji1", title: "DJI Mic 1 set", slug: "dji1", minimumDays: 2, total: 30, alternative: false,
    availability: "available", quantity: 1, providedUnits: 1, end: "2030-11-21", returnTime: "18:00", rentalDays: 2,
  } }],
};
let quote = structuredClone(baseQuote), prepared = [], sent = [], equipmentAddition, planned = 0;
let history = [{ role: "user", content: "Four wireless microphone kits" }];
let modelReply = "Here is the checked option.";
class FixtureClient {
  async mutation(name, args) {
    if (name === "emailInbox.ingest") return { inboundId: "incoming", threadId: "thread" };
    if (name === "emailInbox.claimInbound") return {
      state: "claimed", history, equipmentAddition,
      ...(equipmentAddition?.trustedContext ? { rentalContext: { booking: { _id: equipmentAddition.bookingId } } } : {}),
    };
    if (name === "emailInbox.prepareQuotedCart") { prepared.push(args); return { ok: true }; }
    throw Error(`Unexpected mutation ${name}`);
  }
  async action(name, args) {
    if (name === "emailInbox.sendAssistantReply") { sent.push(args.text); return { ok: true }; }
    throw Error(`Unexpected action ${name}`);
  }
}
setMock("convex/browser", { ConvexHttpClient: FixtureClient });
setMock("@/lib/gaffer", { handleChat: async () => { planned++; return { reply: modelReply, enquiry: quote, cards: [], humanRequested: false }; } });
setMock("@/lib/site", { CONTACT_EMAIL: "support@example.invalid" });
setMock("@/lib/inboundEmail", load("src/lib/inboundEmail.ts"));
const route = load("src/app/api/email/inbound/route.ts");
async function deliver(id, message = "Four wireless microphone kits on 20 November 2030, pickup 10am and return 6pm.") {
  const body = JSON.stringify({ source: "contact-form", contactId: id, name: "Alex", email: "alex@example.invalid", message });
  return route.POST({
    headers: new Headers({ authorization: "Bearer fixture-inbound-secret", "content-type": "application/json" }),
    nextUrl: new URL("https://dbcinemarentals.com/api/email/inbound"),
    text: async () => body,
  });
}

(async () => {
  const first = await deliver("checked");
  assert.equal(first.status, 200);
  assert.equal(prepared.length, 1);
  assert.equal(prepared[0].lines.length, 3);
  assert.equal(prepared[0].lines.find(line => line.listingId === "dji1").end, Date.parse("2030-11-21T00:00:00Z"));
  assert(prepared[0].lines.filter(line => line.listingId !== "dji1").every(line => line.end === Date.parse("2030-11-20T00:00:00Z")));
  assert(sent[0].includes("Review this option and its later return"));
  assert(sent[0].includes("£94.00"));
  assert(!sent[0].endsWith("DB Cinema Rentals Team"), "the common mail sender adds the shared sign-off after formatting");

  quote = undefined;
  modelReply = "Hi Alex,\n\nWe accept debit cards at checkout.\n\nKind regards,\nGaffer\nThe DB Cinema Rentals Team";
  prepared = []; sent = [];
  const paymentQuestion = "Can I pay by debit card?";
  history = [{ role: "user", content: paymentQuestion }];
  assert.equal((await deliver("first-answer", paymentQuestion)).status, 200);
  assert.equal((sent[0].match(/Hi Alex,/g) ?? []).length, 1, "A first reply has one greeting even when the model includes one");
  assert.match(sent[0], /We accept debit cards at checkout\./);
  assert.doesNotMatch(sent[0], /Kind regards|The DB Cinema Rentals Team/, "Model signatures do not duplicate Gmail’s sign-off");

  prepared = []; sent = [];
  history = [...history, { role: "assistant", content: "Hi Alex, we can help with payment." }, { role: "user", content: paymentQuestion }];
  assert.equal((await deliver("follow-up-answer", paymentQuestion)).status, 200);
  assert.doesNotMatch(sent[0], /Hi Alex,|Kind regards|The DB Cinema Rentals Team/, "A reply in an existing thread omits repeated greetings and signature");
  assert.match(sent[0], /^We accept debit cards at checkout\./);
  assert.match(sent[0], /Continue in your website chat/);
  modelReply = "Hi Alex,\n\nKind regards,\nGaffer";
  sent = [];
  assert.equal((await deliver("empty-model-answer", paymentQuestion)).status, 200);
  assert.match(sent[0], /^I couldn’t put together an answer this time/, "Envelope-only model output gets a recovery message");
  modelReply = "Hi\nWe accept debit cards.\n\nThe other options are shown at checkout.";
  sent = [];
  assert.equal((await deliver("bare-model-greeting", paymentQuestion)).status, 200);
  assert.match(sent[0], /^We accept debit cards\./, "A bare greeting cannot swallow the answer on the following line");
  history = [{ role: "user", content: "Four wireless microphone kits" }];
  modelReply = "Here is the checked option.";

  quote = structuredClone(baseQuote);
  quote.requests[0].minimumRentalOffer.availability = "unverified";
  prepared = []; sent = [];
  const second = await deliver("unverified");
  assert.equal(second.status, 200);
  assert.equal(prepared.length, 0, "a failed stock check must not prepare a complete basket");
  assert(!sent[0].includes("Review this option and its later return"));
  assert(sent[0].includes("couldn't confirm stock"));
  quote = structuredClone(baseQuote);
  quote.pickupTime = "10:00"; delete quote.returnTime;
  quote.timed = false; quote.complete = true;
  quote.availabilityWindow = { pickupTime: "09:00", returnTime: "22:00", suggested: true };
  quote.requests[0].fulfilled = 4; delete quote.requests[0].minimumRentalOffer;
  prepared = []; sent = [];
  assert.equal((await deliver("date-only")).status, 200);
  assert.equal(prepared.length, 1, "a complete date-only quote gets a reviewable basket");
  assert(prepared[0].lines.every(line => !line.pickupTime && !line.returnTime), "suggested times are never selected for the customer");
  assert(sent[0].includes("Review your gear and choose times"));
  quote.stockVerified = false;
  prepared = []; sent = [];
  assert.equal((await deliver("date-only-failed")).status, 200);
  assert.equal(prepared.length, 0, "unverified date-only stock cannot produce a checked basket");
  quote = structuredClone(baseQuote);
  quote.pickupTimeWindow = { from: "10:00", to: "11:00" };
  quote.returnTimeWindow = { from: "17:00", to: "18:00" };
  quote.timeWindowPricingConservative = true;
  quote.complete = true;
  quote.requests[0].fulfilled = quote.requests[0].quantity = 3;
  delete quote.requests[0].minimumRentalOffer;
  prepared = []; sent = [];
  const flexibleWindow = await deliver("flexible-window", "Three wireless microphone kits on 20 November 2030, pickup between 10am and 11am and return between 5pm and 6pm.");
  assert.equal(flexibleWindow.status, 200);
  assert.equal((await flexibleWindow.json()).resolvedInquiry, false, "an email waiting for the renter to choose exact times remains open");
  assert.equal(prepared.length, 1, "checked gear and dates still get a ready basket");
  assert(prepared[0].lines.every(line => !line.pickupTime && !line.returnTime),
    "availability bounds may price the window but never become pickup and return choices");
  assert.match(sent[0], /Review your gear and choose times/);
  quote = structuredClone(baseQuote);
  quote.pickupTimeWindow = { from: "10:00", to: "11:00" };
  quote.returnTimeWindow = { from: "17:00", to: "18:00" };
  quote.timeWindowPricingConservative = true;
  prepared = []; sent = [];
  assert.equal((await deliver("flexible-minimum-window")).status, 200);
  assert.equal(prepared.length, 1);
  assert.equal(prepared[0].lines.find(line => line.listingId === "dji1").end, Date.parse("2030-11-21T00:00:00Z"));
  assert(prepared[0].lines.every(line => !line.pickupTime && !line.returnTime),
    "mixed-duration proposals preserve the later date without selecting the time bounds");
  assert.match(sent[0], /Review the later return and choose times/);
  quote = structuredClone(baseQuote);
  quote.complete = true;
  quote.requests[0].quantity = quote.requests[0].fulfilled;
  delete quote.requests[0].minimumRentalOffer;
  prepared = []; sent = [];
  assert.equal((await (await deliver("exact-window")).json()).resolvedInquiry, true,
    "a fully verified exact-time and exact-gear quote can resolve the enquiry");
  assert(prepared[0].lines.every(line => line.pickupTime === "10:00" && line.returnTime === "18:00"),
    "exact times supplied by the customer still populate the basket");
  quote.requests[0].lines[1].alternative = true;
  const alternativeRequest = "Three wireless microphone kits on 20 November 2030, pickup 10am and return 6pm. Alternatives are welcome.";
  history = [{ role: "user", content: alternativeRequest }];
  prepared = []; sent = [];
  assert.equal((await (await deliver("substitute-window", alternativeRequest)).json()).resolvedInquiry, false,
    "a quoted substitute still needs confirmation");
  assert.equal(prepared.length, 1, "an offered substitute can still be reviewed as a basket");
  history = [{ role: "user", content: "Four wireless microphone kits" }];
  quote = structuredClone(baseQuote);
  const previousPlans = planned;
  for (const addition of [
    { bookingId: "my-exact-booking", reviewAvailable: true },
    { bookingId: "my-exact-booking", reviewAvailable: false },
    { bookingId: null, reviewAvailable: false },
    { bookingId: "my-exact-booking", reviewAvailable: true, trustedContext: true },
  ]) {
    equipmentAddition = addition;
    prepared = []; sent = [];
    assert.equal((await deliver(`rental-addition-${addition.bookingId ?? "unbound"}-${addition.reviewAvailable}`)).status, 200);
    assert.equal(prepared.length, 0, "an existing-rental addition cannot prepare a separate checkout");
    assert.equal(planned, previousPlans, "standalone pricing cannot run for an existing-rental addition");
    assert.match(sent[0], addition.trustedContext
      ? /\[Continue in your rental chat\]\(https:\/\/dbcinemarentals\.com\/account\?/
      : /\[Continue in your website chat\]\(https:\/\/dbcinemarentals\.com\/account\?/);
    assert.doesNotMatch(sent[0], /£|\/cart\/quote\//);
    if (addition.trustedContext) assert.match(sent[0], /rental=my-exact-booking#chat/);
    else assert.doesNotMatch(sent[0], /rental=/);
    if (addition.bookingId && !addition.reviewAvailable) assert.match(sent[0], /can’t accept changes automatically right now/);
  }
  process.stdout.write("PASS inbound email prepares only a checked mixed-duration basket; delivery is mocked.\n");
})().catch(error => { console.error(error); process.exitCode = 1; });
