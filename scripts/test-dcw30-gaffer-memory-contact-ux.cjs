/**
 * DCW-30: shared Gaffer customer memory, Voice/Website Gaffer parity and
 * Gaffer-first /contact UX. Exercises the real handlers through the shared
 * Convex test harness plus source-level wiring checks for every channel.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { db, load, put, tables } = require("./lib/rentalTestHarness.cjs");

const root = path.resolve(__dirname, "..");
const src = (file) => fs.readFileSync(path.join(root, file), "utf8");
let checks = 0;
const ok = (value, message) => { assert.ok(value, message); checks += 1; };
const eq = (actual, expected, message) => { assert.deepEqual(actual, expected, message); checks += 1; };

(async () => {
  /* ── 1. Shared memory helpers: scrubbing, extraction, privacy projection ── */
  const mem = load("shared/customerMemory.ts");
  eq(mem.normalizeCustomerEmail("  Renter@Example.COM "), "renter@example.com", "emails normalise");
  eq(mem.normalizeCustomerEmail("not-an-email"), null, "invalid emails rejected");
  const scrubbed = mem.scrubMemoryText("card 4242 4242 4242 4242, sort 12-34-56, IBAN GB82WEST12345698765432, mail me a@b.co, call 07700 900123, password: hunter2 https://x.test/?token=abc");
  for (const leaked of ["4242", "12-34-56", "GB82", "a@b.co", "07700", "hunter2", "token=abc"]) ok(!scrubbed.includes(leaked), `scrub removes ${leaked}`);
  const signals = mem.extractMemorySignals("Shooting a music video solo on my FX3, can you deliver to Hackney?");
  ok(signals.mounts.includes("Sony E"), "FX3 implies Sony E mount");
  ok(signals.shootTypes.includes("music video"), "shoot type extracted");
  eq(signals.crewStyle, "solo / run-and-gun", "crew style extracted");
  eq(signals.fulfilment, "delivery", "delivery preference extracted");
  eq(mem.extractMemorySignals("I'll collect from Trafalgar Square at 9am").pickupTime, "9am", "pickup time preference extracted");

  let record = null;
  for (let i = 0; i < 20; i += 1) record = mem.mergeCustomerMemory(record, { channel: "website_chat", gearTitles: [`Lens ${i}`], supportNote: `note ${i} card 4111111111111111` }, 1000 + i);
  ok(record.preferredGear.length <= mem.MEMORY_LIST_LIMIT && record.supportNotes.length <= mem.MEMORY_NOTE_LIMIT, "memory stays bounded");
  ok(record.supportNotes.every(note => !note.note.includes("4111")), "notes are scrubbed");
  const facts = mem.customerMemoryFacts({ ...record, rentalCount: 3 });
  ok(facts && !("supportNotes" in facts) && !JSON.stringify(facts).includes("note 19"), "customer projection never includes support notes");
  eq(facts.status, "repeat", "repeat status from paid rental count");
  eq(mem.customerMemoryStatus({ rentalCount: 6, vip: false }), "vip", "vip status");
  ok(mem.customerMemoryPromptFact(facts).includes(mem.CUSTOMER_MEMORY_RULE), "prompt fact carries the privacy rule");
  ok(/do not read out/i.test(mem.customerMemorySpokenSummary(facts)), "spoken summary is internal-only");
  eq(mem.customerMemoryPromptFact(null), "", "no memory → no prompt fact");
  eq(mem.customerMemorySpokenSummary({ unexpected: true }), "", "malformed memory is ignored at the boundary");
  eq(mem.customerMemoryPromptFact({ status: "vip", rentalCount: 1, preferredMounts: "PL" }), "", "malformed lists are ignored");

  /* ── 2. Convex handlers: account scoping, admin-only notes, secret-gated voice read ── */
  const cm = load("convex/customerMemory.ts");
  const now = Date.now();
  const alice = put("accounts", { email: "alice@example.com", name: "Alice" });
  const bob = put("accounts", { email: "bob@example.com", name: "Bob" });
  put("sessions", { token: "tok-alice", accountId: alice._id, expiresAt: now + 60_000 });
  put("sessions", { token: "tok-bob", accountId: bob._id, expiresAt: now + 60_000 });
  put("sessions", { token: "tok-expired", accountId: bob._id, expiresAt: now - 1 });
  put("bookings", { accountId: alice._id, status: "returned", paidConfirmedAt: now - 10_000, lineItems: [{ title: "Sony FX3", start: now, end: now, qty: 1, lineTotal: 1 }] });
  put("bookings", { accountId: alice._id, status: "returned", paidConfirmedAt: now - 9_000, lineItems: [{ title: "Sony 24-70 GM II", start: now, end: now, qty: 1, lineTotal: 1 }] });
  put("bookings", { accountId: alice._id, status: "pending_payment", lineItems: [{ title: "Unpaid Drone", start: now, end: now, qty: 1, lineTotal: 1 }] });
  const mctx = { db };

  eq((await cm.recordMine.handler(mctx, { token: "tok-alice", channel: "website_chat", text: "Wedding shoot on my FX3, I'll collect from Trafalgar Square at 9am" })).ok, true, "own session records memory");
  eq((await cm.recordMine.handler(mctx, { token: "tok-expired", channel: "website_chat", text: "music video" })).ok, false, "expired session cannot write");
  await cm.recordSignal.handler(mctx, { accountId: alice._id, channel: "rental_chat", text: "Need it delivered next time", supportNote: "Handed to team: lens fault, card 4000 0000 0000 0002" });
  const aliceFacts = await cm.mine.handler(mctx, { token: "tok-alice" });
  eq(aliceFacts.rentalCount, 2, "only paid, non-cancelled rentals count");
  ok(aliceFacts.pastGear.includes("Sony FX3") && !aliceFacts.pastGear.includes("Unpaid Drone"), "past gear from paid rentals only");
  ok(aliceFacts.preferredMounts.includes("Sony E") && aliceFacts.shootTypes.includes("wedding"), "preferences merged across channels");
  ok(!("supportNotes" in aliceFacts) && !JSON.stringify(aliceFacts).includes("lens fault"), "public mine() never exposes notes");
  eq(await cm.mine.handler(mctx, { token: "tok-bob" }), null, "another account never sees Alice's memory");
  eq(await cm.mine.handler(mctx, { token: "nope" }), null, "unknown token gets nothing");
  const admin = await cm.adminProfile.handler(mctx, { accountId: alice._id });
  ok(admin.supportNotes.length === 1 && !admin.supportNotes[0].note.includes("4000"), "admin-only reader sees scrubbed notes");
  ok(admin.channels.includes("website_chat") && admin.channels.includes("rental_chat"), "channels recorded");
  eq(await cm.profileForAccount.handler(mctx, { accountId: bob._id }), null, "server reader is per account");

  // Phone/voice lead memory keyed by email is never merged into an account read.
  await cm.recordSignal.handler(mctx, { email: "Bob@Example.com", channel: "voice_phone", text: "documentary interview, PL mount" });
  eq(await cm.mine.handler(mctx, { token: "tok-bob" }), null, "email-keyed lead memory is not exposed to account sessions");
  process.env.VOICE_WEBHOOK_SECRET = "voice-secret";
  await assert.rejects(() => cm.voiceFollowUpMemory.handler(mctx, { secret: "wrong", email: "bob@example.com" }), /Unauthorized/, "voice read requires the webhook secret"); checks += 1;
  const bobLead = await cm.voiceFollowUpMemory.handler(mctx, { secret: "voice-secret", email: "bob@example.com" });
  ok(bobLead.preferredMounts.includes("PL") && bobLead.shootTypes.includes("documentary"), "follow-up email uses the address's own lead memory");
  ok(cm.adminProfile && !src("convex/customerMemory.ts").match(/export const adminProfile = (?:query|mutation)\(/), "adminProfile is internal-only");
  ok(tables.get("customer_profiles").every(row => !JSON.stringify(row).match(/4242|4000 0000|hunter2/)), "no payment data persisted");

  /* ── 3. Wiring: every Gaffer channel reads + writes the shared profile ── */
  const schema = src("convex/schema.ts");
  ok(/customer_profiles: defineTable\(customerProfileFields\)\.index\("by_account", \["accountId"\]\)\.index\("by_email", \["email"\]\)/.test(schema), "schema table + indexes");
  const gaffer = src("convex/gaffer.ts");
  ok(gaffer.includes("internal.customerMemory.profileForAccount, { accountId }") && gaffer.includes("customerMemoryPromptFact(customerMemory)") && /scheduler\.runAfter\(0, internal\.customerMemory\.recordSignal, \{\s*accountId, channel: "rental_chat"/.test(gaffer), "rental chat Gaffer reads/writes memory");
  const bot = src("src/app/api/bot/route.ts");
  ok(bot.includes("api.customerMemory.mine, { token }") && bot.includes('channel: "website_chat"') && bot.includes("handleChat(body, customerMemory ? { customerMemory } : undefined)"), "website Gaffer reads/writes memory from the session token");
  const lib = src("src/lib/gaffer.ts");
  ok(lib.includes("customerMemory?: CustomerMemoryFacts | null") && lib.includes("customerMemoryPromptFact(trustedEmailContext?.customerMemory)"), "Gaffer engine accepts only trusted server memory");
  ok(!/body\??\.customerMemory/.test(lib) && !/body\??\.customerMemory/.test(bot), "memory is never read from the request body");
  const inbox = src("convex/emailInbox.ts"), inbound = src("src/app/api/email/inbound/route.ts");
  ok(/async function emailCustomerMemory[\s\S]{0,600}verifiedRenterEmail[\s\S]{0,300}account\._id !== thread\.accountId/.test(inbox) && inbox.includes('recordCustomerSignal(ctx, { accountId: account._id }, { channel: "email"') && inbox.includes("      customerMemory,\n"), "email Gaffer memory only for the verified account thread");
  ok(inbound.includes("claim.customerMemory ? { ...(claim.rentalContext ?? {}), customerMemory: claim.customerMemory }"), "email route passes claim memory");
  const voice = src("src/app/api/voice/route.ts"), voiceLead = src("convex/voice.ts"), tools = src("src/components/gaffer/useGafferTools.ts"), parity = src("convex/voiceParity.ts");
  ok(voiceLead.includes("internal.customerMemory.recordSignal") && /voice_web" : "voice_phone"/.test(voiceLead), "voice leads write memory");
  ok(voice.includes("voiceFollowUpMemoryContext(c, secret, email)") && voice.includes("api.customerMemory.voiceFollowUpMemory"), "phone follow-up email reads memory for that address");
  ok(tools.includes("api.customerMemory.mine") && tools.includes('channel: "voice_web"') && tools.includes("customer_memory: customerMemorySpokenSummary("), "web voice reads/writes memory");
  const assemble = src("src/app/api/assemble/route.ts"), assemblePage = src("src/app/assemble/page.tsx");
  ok(assemble.includes("api.customerMemory.mine, { token: memoryToken }") && assemble.includes('channel: "kit_assembly"') && assemble.includes("prompt: `${memoryHint}You are a senior kit designer"), "AI kit assembly reads/writes memory");
  ok(assemblePage.includes("...(account.token ? { token: account.token } : {})"), "kit builder sends the session token");

  /* ── 4. Voice/Calling Gaffer parity ── */
  ok(/case "check_availability":\s*return await rentalQuoteTool\(c, args, today, true\)/.test(voice), "voice: live availability");
  ok(voice.includes("gafferHolidayHours(st?.holidayHours)") && voice.includes("resolveHolidayHours(st?.holidayHours)"), "voice: real holiday/opening hours");
  for (const tool of ["rental_rights", "refund_policy", "reschedule_policy", "swap_policy", "send_kit_link", "send_basket_link", "handoff_to_team", "speak_to_human"]) ok(voice.includes(`case "${tool}":`), `voice tool ${tool}`);
  ok(voice.includes("return say(GAFFER_PUBLIC_STAGE_RIGHTS_SPOKEN"), "phone callers get the general rights rule, never a specific rental");
  ok(!/api\.admin|adminGaffer|internal\./.test(voice) && !/api\.admin|adminGaffer/.test(tools) && !/admin/i.test(parity), "voice surfaces never reach admin-only functions");
  ok(parity.includes("internal.chat._gafferContext, { accountId: session.accountId, focusBookingId: chosen.bookingId }") && parity.includes("gafferSpokenStageRights(cx.booking)"), "web voice rights use the same owner-scoped facts as Website Gaffer");
  ok(tools.includes("api.voiceParity.rentalRights") && src("scripts/gaffer-agent-sync.js").includes('clientTool("rental_rights"'), "rental_rights registered for the voice agent");
  ok(src("scripts/gaffer-system-prompt.js").includes("{{customer_memory}}"), "voice prompt uses customer memory quietly");
  const rights = load("shared/gafferStageRights.ts");
  const spoken = rights.gafferSpokenStageRights({ stage: "confirmed", paymentConfirmationRecorded: true, cancellation: { policy: "store_credit", termsVersion: "v3" } });
  ok(/confirmed, before pickup/.test(spoken) && /account credit/.test(spoken) && /Only the team can handle/.test(spoken) && !/\(/.test(spoken.split("You can")[1].split("Only")[0]), "spoken stage rights are crisp and stage-accurate");
  eq(rights.gafferSpokenStageRights(null), null, "no booking → no invented rights");

  /* ── 5. Gaffer-first /contact UX ── */
  const page = src("src/app/contact/page.tsx"), hero = src("src/components/gaffer/ContactGafferHero.tsx");
  const heroAt = page.indexOf("<ContactGafferHero />"), toggleAt = page.indexOf('id="contact-team-toggle"'), formAt = page.indexOf('id="c-name"');
  ok(heroAt > 0 && heroAt < toggleAt && toggleAt < formAt, "Gaffer hero first, team form inside the disclosure");
  ok(page.includes("const [teamOpen, setTeamOpen] = useState(false)") && page.includes("aria-expanded={teamOpen}") && page.includes('aria-controls="contact-team-panel"') && page.includes("inert={!teamOpen}"), "accessible disclosure, collapsed by default");
  ok(/grid-rows-\[0fr\][\s\S]*grid-rows-\[1fr\]|grid-rows-\[1fr\][\s\S]*grid-rows-\[0fr\]/.test(page) && page.includes("motion-reduce:transition-none"), "smooth expand that respects reduced motion");
  ok(hero.includes('CONTACT_TEAM_DISCLOSURE_LABEL = "Need more help? No problem — contact the team"'), "exact disclosure title");
  for (const prompt of ["Need an FX3 + 24-70 GM for Friday?", "Can I collect from Trafalgar Square at 9am?", "What lenses fit my Sony E-mount?"]) ok(hero.includes(prompt), `typewriter prompt: ${prompt}`);
  ok(hero.includes('"(prefers-reduced-motion: reduce)"') && /if \(reducedMotion \|\| paused/.test(hero), "typewriter honours prefers-reduced-motion and pauses while typing");

  // Render the hero server-side to prove its markup (input label, initial placeholder, CTA).
  const React = require("react");
  const { renderToStaticMarkup } = require("react-dom/server");
  const out = ts.transpileModule(hero, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", out)((name) => name === "@/components/icons" ? { IconArrowRight: () => null }
    : name === "@/components/gaffer/OpenGafferChat" ? { OpenGafferChat: () => React.createElement("div", { "data-testid": "quick-starts" }) } : require(name), mod, mod.exports);
  const html = renderToStaticMarkup(React.createElement(mod.exports.ContactGafferHero));
  ok(html.includes('placeholder="Need an FX3 + 24-70 GM for Friday?"') && html.includes("Ask Gaffer a question") && html.includes('type="submit"') && html.includes("quick-starts"), "hero renders the chat surface");
  eq(mod.exports.CONTACT_GAFFER_PROMPTS.length >= 5, true, "several realistic prompts");

  console.log(`DCW-30 gaffer memory + voice parity + contact UX: ${checks} checks passed`);
})().catch((error) => { console.error(error); process.exit(1); });
