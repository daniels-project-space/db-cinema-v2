/** DCW-21: saveable dated/undated basket links, account funnel deep links and Email Gaffer wiring. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load, setMock } = require("./lib/rentalTestHarness.cjs");
const root = path.resolve(__dirname, "..");
const src = file => fs.readFileSync(path.join(root, file), "utf8");
let checks = 0;
const check = (name, fn) => { fn(); checks++; };

const links = load("shared/basketLinks.ts");
const { kitLinkLines } = load("shared/gafferKitLink.ts");
const KEY = "A".repeat(21) + "b_-" + "9".repeat(19);
assert.equal(KEY.length, 43);

// 1. Dated and undated basket/quote links.
check("quote URL is the saveable /cart/quote route", () => {
  assert.equal(links.basketQuoteUrl(KEY), "https://dbcinemarentals.com/cart/quote/" + KEY);
  assert.throws(() => links.basketQuoteUrl("short"), /invalid/);
  assert.throws(() => links.basketQuoteUrl(KEY + "x"), /invalid/);
});
check("only this site's basket links parse", () => {
  assert.equal(links.parseBasketQuoteUrl("https://dbcinemarentals.com/cart/quote/" + KEY), KEY);
  assert.equal(links.parseBasketQuoteUrl("/cart/quote/" + KEY), KEY);
  for (const bad of [undefined, null, 42, "", "https://evil.example/cart/quote/" + KEY, "https://dbcinemarentals.com/cart/quote/" + KEY + "?x=1",
    "https://dbcinemarentals.com/cart/quote/" + KEY + "#h", "https://dbcinemarentals.com/cart/quote/short", "https://dbcinemarentals.com/cart", "javascript:alert(1)", "x".repeat(400)])
    assert.equal(links.parseBasketQuoteUrl(bad), null, String(bad).slice(0, 60));
});
check("dated lines carry listing, quantity, dates and valid times", () => {
  const start = Date.parse("2030-03-02T00:00:00Z"), end = Date.parse("2030-03-04T00:00:00Z");
  assert.deepEqual(kitLinkLines([{ listingId: "fx3", qty: 2 }, { listingId: "fx3" }, { listingId: "lens" }], { start, end, pickupTime: "10:00", returnTime: "18:00" }), [
    { listingId: "fx3", qty: 3, start, end, pickupTime: "10:00", returnTime: "18:00" },
    { listingId: "lens", start, end, pickupTime: "10:00", returnTime: "18:00" },
  ]);
  assert.deepEqual(kitLinkLines([{ listingId: "fx3" }], { start, end, pickupTime: "25:00", returnTime: "18:00" }), [{ listingId: "fx3", start, end }], "invalid time drops both times, keeps dates");
  assert.deepEqual(kitLinkLines([{ listingId: "fx3" }], { start: end, end: start }), [{ listingId: "fx3" }], "reversed window degrades to an undated line");
});
check("undated lines from email cards: merged, capped, sold-out and malformed rows dropped", () => {
  const cards = [
    { item: { listingId: "fx3", availableUnits: 2 } }, { item: { listingId: "fx3", availableUnits: 2 } },
    { item: { listingId: "soldout", availableUnits: 0 } }, { item: { title: "no id" } }, null, "junk", { item: { listingId: "mic" } },
  ];
  assert.deepEqual(links.undatedBasketLines(cards), [{ listingId: "fx3", qty: 2 }, { listingId: "mic" }]);
  for (const empty of [undefined, null, [], {}, "x", [null, {}]]) assert.deepEqual(links.undatedBasketLines(empty), []);
  assert.equal(links.undatedBasketLines(Array.from({ length: 30 }, () => ({ item: { listingId: "fx3" } })))[0].qty, 10, "1-10 per listing");
  assert.ok(links.undatedBasketLines(Array.from({ length: 150 }, (_, i) => ({ item: { listingId: "l" + i } }))).length <= 100, "<=100 lines");
});
check("undated cart line has no dates and no times", () => {
  assert.equal(links.undatedCartLine({}), true);
  assert.equal(links.undatedCartLine({ qty: 2 }), true);
  assert.equal(links.undatedCartLine({ start: 1, end: 2 }), false);
  assert.equal(links.undatedCartLine({ pickupTime: "10:00" }), false, "times without dates are not an undated line");
});

// 2. Account funnel preserving the pre-filled basket.
check("funnel deep link round-trips to the basket", () => {
  const signup = links.accountFunnelUrl(KEY);
  assert.equal(signup, "https://dbcinemarentals.com/account?mode=signup&next=cart&quote=" + KEY);
  assert.deepEqual(links.accountFunnelTarget(new URL(signup).search), { mode: "signup", returnTo: "/cart/quote/" + KEY });
  const signin = links.accountFunnelUrl(KEY, "signin");
  assert.deepEqual(links.accountFunnelTarget(new URL(signin).search), { mode: "signin", returnTo: "/cart/quote/" + KEY });
  assert.deepEqual(links.accountFunnelTarget(new URL(links.accountFunnelUrl(undefined)).search), { mode: "signup", returnTo: "/cart" });
  assert.deepEqual(links.accountFunnelTarget(new URL(links.accountFunnelUrl("bad key")).search), { mode: "signup", returnTo: "/cart" });
});
check("funnel can never become an open redirect", () => {
  assert.deepEqual(links.accountFunnelTarget("?next=https://evil.example"), {});
  assert.deepEqual(links.accountFunnelTarget("?mode=admin&next=cart&quote=//evil.example"), { returnTo: "/cart" });
  assert.deepEqual(links.accountFunnelTarget("?next=verification&rental=x"), {}, "existing account next targets are untouched");
  assert.equal(links.safeFunnelReturn("/cart/quote/" + KEY), "/cart/quote/" + KEY);
  assert.equal(links.safeFunnelReturn("/cart"), "/cart");
  for (const bad of ["//evil.example", "https://evil.example", "/admin", "/cart/quote/" + KEY + "/x", null, 1]) assert.equal(links.safeFunnelReturn(bad), null);
});
check("funnel copy is warm, honest about guest checkout and matches the mode", () => {
  const up = links.accountFunnelLine(links.accountFunnelUrl(KEY));
  assert.match(up, /\[Create your account\]\(https:\/\/dbcinemarentals\.com\/account\?mode=signup&next=cart&quote=/);
  assert.match(up, /basket comes with you/);
  assert.match(up, /guest/);
  assert.match(links.accountFunnelLine(links.accountFunnelUrl(KEY, "signin")), /\[Sign in\]\(.*mode=signin/);
});
check("account page and hook wire the funnel through sign-up and confirmation", () => {
  const page = src("src/app/account/page.tsx"), hook = src("src/lib/postAuthReturn.ts");
  assert.match(page, /useAccountFunnelReturn\(!!account\.me\)/);
  assert.match(page, /accountFunnelTarget\(window\.location\.search\)\.mode === "signup"\) setMode\("signup"\)/);
  assert.match(hook, /safeFunnelReturn\(saved\?\.to\)/, "stored destination re-validated before redirect");
  assert.match(hook, /TTL_MS/);
  assert.match(hook, /localStorage/, "survives the confirmation-email round trip in the same browser");
});
check("emailed basket self-heals stale listings and never silently replaces a basket", () => {
  const cart = src("src/components/cart/EmailedCart.tsx");
  assert.match(cart, /source\.items\.length > 0;/);
  assert.doesNotMatch(cart, /source\.items\.length === source\.itemCount;/);
  assert.match(cart, /so we’ve left/);
  assert.match(cart, /This kit will replace the items in your current basket\./);
});

// 3. Email Gaffer wiring.
const inbound = load("src/lib/inboundEmail.ts");
const KIT_CARDS = [
  { reason: "Kit camera", item: { listingId: "fx3", title: "Sony FX3", slug: "sony-fx3", perDay: 75, availableUnits: 2, days: 1, total: 75 } },
  { reason: "Kit lens", item: { listingId: "gm2470", title: "Sony 24-70mm GM", slug: "sony-24-70", perDay: 20, availableUnits: 1, days: 1, total: 20 } },
  { reason: "Kit audio", item: { listingId: "gone", title: "Sold out mic", slug: "x", perDay: 10, availableUnits: 0 } },
];
check("email card options and basket lines agree", () => {
  assert.deepEqual(inbound.emailCardOptions(KIT_CARDS).map(c => c.item.listingId), ["fx3", "gm2470"]);
  assert.deepEqual(links.undatedBasketLines(inbound.emailCardOptions(KIT_CARDS)), [{ listingId: "fx3" }, { listingId: "gm2470" }]);
});
check("undated kit email embeds the basket link and the account funnel", () => {
  const url = links.basketQuoteUrl(KEY), funnel = links.accountFunnelUrl(KEY);
  const reply = inbound.formatGafferEmailReply("Here is a kit for your interview shoot.", KIT_CARDS, undefined, url, undefined, "Alex", "Can you suggest a kit for an interview?", false, [], true, funnel);
  assert.ok(reply.includes("[Pick your dates and review this kit](" + url + ")"), reply);
  assert.ok(reply.includes("[Create your account](" + funnel + ")"), reply);
  const noFunnel = inbound.formatGafferEmailReply("Here is a kit for your interview shoot.", KIT_CARDS, undefined, url, undefined, "Alex", "Can you suggest a kit for an interview?", false, [], true);
  assert.ok(noFunnel.includes(url) && !noFunnel.includes("Create your account"));
  const noLink = inbound.formatGafferEmailReply("Here is a kit for your interview shoot.", KIT_CARDS, undefined, undefined, undefined, "Alex", "Can you suggest a kit for an interview?", false, [], true, funnel);
  assert.ok(!noLink.includes("/cart/quote/") && !noLink.includes("Create your account"), "no funnel without a basket");
});

process.env.INBOUND_EMAIL_SECRET = "fixture-inbound-secret";
process.env.NEXT_PUBLIC_CONVEX_URL = "https://example.invalid";
let prepared = [], sent = [], chatActive = false, accountId, assistant;
class FixtureClient {
  async mutation(name, args) {
    if (name === "emailInbox.ingest") return { inboundId: "incoming", threadId: "thread", ...(accountId ? { accountId } : {}) };
    if (name === "emailInbox.claimInbound") return { state: "claimed", history: [{ role: "user", content: "Can you suggest a kit for an interview?" }], chatActive };
    if (name === "emailInbox.prepareQuotedCart") { prepared.push(args); return { ok: true }; }
    if (name === "emailInbox.markHumanRequested") return { ok: true };
    throw Error("Unexpected mutation " + name);
  }
  async action(name, args) {
    if (name === "emailInbox.sendAssistantReply") { sent.push(args); return { ok: true }; }
    throw Error("Unexpected action " + name);
  }
}
setMock("convex/browser", { ConvexHttpClient: FixtureClient });
setMock("@/lib/gaffer", { handleChat: async () => assistant });
setMock("@/lib/site", { CONTACT_EMAIL: "support@example.invalid" });
setMock("@/lib/inboundEmail", inbound);
const route = load("src/app/api/email/inbound/route.ts");
const deliver = (id, message = "Can you suggest a kit for an interview?") => {
  const body = JSON.stringify({ source: "contact-form", contactId: id, name: "Alex", email: "alex@example.invalid", message });
  return route.POST({ headers: new Headers({ authorization: "Bearer fixture-inbound-secret", "content-type": "application/json" }), nextUrl: new URL("https://dbcinemarentals.com/api/email/inbound"), text: async () => body });
};

(async () => {
  assistant = { reply: "Here is a kit for your interview shoot.", cards: KIT_CARDS, suggestions: [], booking: null, humanRequested: false, hoursEvidence: "no-hours-used-v1" };
  assert.equal((await deliver("undated")).status, 200);
  assert.equal(prepared.length, 1, "undated recommendation prepares one basket");
  assert.deepEqual(prepared[0].lines, [{ listingId: "fx3" }, { listingId: "gm2470" }], "undated lines: no dates, no times, sold-out dropped");
  const shareKey = prepared[0].shareKey;
  assert.match(shareKey, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(sent[0].text.includes("https://dbcinemarentals.com/cart/quote/" + shareKey), sent[0].text);
  assert.ok(sent[0].text.includes(links.accountFunnelUrl(shareKey, "signup")), "guest gets create-account funnel to the same basket");
  checks++;

  prepared = []; sent = []; accountId = "acct";
  assert.equal((await deliver("linked")).status, 200);
  assert.ok(sent[0].text.includes(links.accountFunnelUrl(prepared[0].shareKey, "signin")), "a linked renter gets sign-in, not sign-up");
  checks++;

  prepared = []; sent = []; chatActive = true;
  assert.equal((await deliver("chat-active")).status, 200);
  assert.ok(sent[0].text.includes("/cart/quote/"), "the renter's email is still answered (never dropped)");
  assert.ok(!/mode=sign(?:up|in)/.test(sent[0].text), "no account funnel while the renter is live in web chat");
  checks++;

  prepared = []; sent = []; chatActive = false; accountId = undefined;
  assistant = { ...assistant, cards: [{ item: { listingId: "gone", title: "Sold out", availableUnits: 0 } }] };
  assert.equal((await deliver("nothing-bookable")).status, 200);
  assert.equal(prepared.length, 0, "no basket when nothing is bookable");
  assert.ok(!sent[0].text.includes("/cart/quote/") && !/mode=signup/.test(sent[0].text));
  checks++;

  prepared = []; sent = [];
  const start = "2030-11-20";
  assistant = { reply: "Checked.", cards: [], suggestions: [], booking: null, humanRequested: false, hoursEvidence: "no-hours-used-v1", enquiry: {
    start, end: start, pickupTime: "10:00", returnTime: "18:00", days: 1, estimated: false, timed: true, stockVerified: true, requirementsComplete: true, complete: true, total: 75,
    requests: [{ subject: "FX3", quantity: 1, fulfilled: 1, lines: [{ listingId: "fx3", title: "Sony FX3", slug: "sony-fx3", quantity: 1, providedUnits: 1, total: 75, perDay: 75, alternative: false }] }] } };
  assert.equal((await deliver("dated", "FX3 on 20 November 2030, pickup 10am and return 6pm.")).status, 200);
  assert.equal(prepared.length, 1);
  assert.deepEqual(prepared[0].lines, [{ listingId: "fx3", start: Date.parse(start + "T00:00:00Z"), end: Date.parse(start + "T00:00:00Z"), pickupTime: "10:00", returnTime: "18:00" }], "dated lines keep exact dates and times");
  assert.ok(sent[0].text.includes("https://dbcinemarentals.com/cart/quote/" + prepared[0].shareKey));
  assert.ok(sent[0].text.includes(links.accountFunnelUrl(prepared[0].shareKey, "signup")), "dated quote also carries the funnel");
  checks++;

  // Backend guards, static wiring.
  const emailInbox = src("convex/emailInbox.ts"), routeSrc = src("src/app/api/email/inbound/route.ts"), gaffer = src("src/lib/gaffer.ts");
  const prep = emailInbox.slice(emailInbox.indexOf("export const prepareQuotedCart"));
  check("prepareQuotedCart accepts undated lines but keeps secret, lease and listing checks", () => {
    assert.match(prep, /assertInboundSecret\(a\.secret\)/);
    assert.match(prep, /assertCurrentGmailLease/);
    assert.match(prep, /\(!undatedCartLine\(line\) && \(line\.start === undefined/);
    assert.match(prep, /!await ctx\.db\.get\(line\.listingId\)\) throw new Error\("Invalid proposed item"\)/);
  });
  check("claimInbound reports live web-chat presence with the shared auto-pause rule", () => {
    assert.match(emailInbox, /chatActive: await renterLiveInWebChat\(ctx, thread\.accountId, claimed\.bookingId, now\)/);
    assert.match(emailInbox, /renterActiveInChat\(await rentalThread\(ctx, accountId, bookingId\), now\)/);
    const { renterActiveInChat, emailReplyRouting, RENTER_CHAT_ACTIVE_MS } = load("shared/unifiedConversation.ts");
    const now = Date.parse("2030-01-01T12:00:00Z");
    assert.equal(renterActiveInChat({ renterActiveAt: now - 60_000 }, now), true);
    assert.equal(renterActiveInChat({ renterActiveAt: now - RENTER_CHAT_ACTIVE_MS - 1 }, now), false);
    assert.equal(emailReplyRouting({ linkedAccount: true, thread: { renterActiveAt: now - 1000 }, now }).sendEmail, false, "chat-to-email mirrors stay paused while active");
    assert.match(emailInbox, /code: "RENTER_ACTIVE_IN_CHAT"/);
  });
  check("Email Gaffer has no admin powers", () => {
    assert.doesNotMatch(routeSrc, /api\.(?:admin\w*|adminGaffer\w*|checkout\.offerFullCredit)\b/);
    assert.doesNotMatch(routeSrc, /adminToken|ADMIN_TOKEN/);
    assert.match(gaffer, /TEAM-ONLY ACTIONS: refunds, cancellations, invoices/);
  });
  check("hours come from live settings and the holiday notice, never a hardcoded default", () => {
    assert.match(gaffer, /OPENING HOURS: state opening, pickup or return hours only from the hours FACT/);
    const hardcoded = gaffer.split("\n").filter(line => /09:00\s*[–-]\s*22:00/.test(line) && !/Never assume default hours/.test(line));
    assert.deepEqual(hardcoded, [], "no hardcoded 09:00–22:00 in Gaffer");
    assert.match(gaffer, /safeOpeningHours\(\{ hours: settings\.openingHours, hoursVerified: settings\.openingHoursConfigured, holidayHours: gafferHolidayHours/);
    const { safeOpeningHours } = load("shared/gafferHours.ts");
    assert.match(safeOpeningHours({ hoursVerified: false, holidayHours: null }), /can’t confirm the opening hours/);
    assert.equal(safeOpeningHours({ hours: "10:00-18:00", hoursVerified: true, holidayHours: "Closed 25 Dec.", expectedHolidayHours: "Closed 25 Dec." }), "Usual hours: 10:00–18:00. Closed 25 Dec. Ask the team to confirm a specific date or time.");
    assert.match(safeOpeningHours({ hours: "10:00-18:00", hoursVerified: true, holidayHours: "Open 24/7!", expectedHolidayHours: "Closed 25 Dec." }), /can’t confirm/, "a mismatched holiday notice is never shown");
  });
  check("prompt carries the owner's direct, warm tone and leaves links to the app", () => {
    assert.match(gaffer, /Sound like the owner at the counter: warm, direct and human\. Lead with the straight answer/);
    assert.match(gaffer, /name the closest live-checked CARD alternative/);
    assert.match(gaffer, /No corporate filler/);
    assert.match(gaffer, /never write your own cart, checkout or account URLs/);
    assert.match(src("shared/gafferStageRights.ts"), /renterKitLinkIntent/, "stage-accurate rights module still consulted");
  });
  check("route funnels only when a basket exists and the renter is not live in chat", () => {
    assert.match(routeSrc, /undatedBasketLines\(emailCardOptions\(assistant\.cards\)\)/);
    assert.match(routeSrc, /basketShareKey && !claim\.chatActive \? accountFunnelUrl\(basketShareKey, stored\.accountId \? "signin" : "signup"\)/);
    assert.match(routeSrc, /alternativeConsent\.history, firstReply, funnelUrl\);/);
  });
  console.log("DCW-21 email gaffer basket links: " + checks + " checks passed");
})().catch(error => { console.error(error); process.exit(1); });
