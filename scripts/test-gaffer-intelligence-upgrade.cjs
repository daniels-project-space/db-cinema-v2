#!/usr/bin/env node
// Before/after proof for the Gaffer intelligence upgrade. Run: node scripts/test-gaffer-intelligence-upgrade.cjs [--report]
// Scenarios come from real renter-chat failure patterns (anonymised), plus admin kit-offer and security boundaries.
const fs = require("node:fs");
const path = require("node:path");
const { load } = require("./lib/rentalTestHarness.cjs");
const root = path.resolve(__dirname, "..");
const src = (file) => { try { return fs.readFileSync(path.join(root, file), "utf8"); } catch { return ""; } };
const mod = (file) => { try { return load(file); } catch { return {}; } };
const gear = mod("shared/gearCompatibility.ts");
const rights = mod("shared/gafferStageRights.ts");
const link = mod("shared/gafferKitLink.ts");
const preview = mod("shared/kitOfferPreview.ts");
const adminKit = mod("shared/adminGafferKitOfferDraft.ts");
const suggest = mod("convex/lib/gafferSuggestedAction.ts");
const gafferSrc = src("convex/gaffer.ts"), chatSrc = src("convex/chat.ts"), adminSrc = src("convex/adminGaffer.ts"), basketSrc = src("src/components/admin/AdminCheckoutBasket.tsx");
const facts = (q) => (gear.gearCompatibilityFacts ? gear.gearCompatibilityFacts([q]) : []).join(" ");
const results = [];
function scenario(id, group, title, fn) { let ok = false, note = ""; try { const r = fn(); ok = r === true; if (!ok && typeof r === "string") note = r; } catch (e) { note = String(e && e.message || e).slice(0, 120); } results.push({ id, group, title, ok, note }); }
const paidPending = { stage: "pending_verification", paymentConfirmationRecorded: true, changeLocked: false, fulfilment: "pickup", cancellation: { policy: "store_credit", termsVersion: "2026-11-v34", timingBasis: "48 hours or more before scheduled pickup, and fewer than seven London calendar days before the earliest equipment start", decisionPending: false } };
const confirmedFull = { stage: "confirmed", paymentConfirmationRecorded: true, changeLocked: false, fulfilment: "pickup", cancellation: { policy: "full_refund", termsVersion: "2026-12-v38", timingBasis: "Seven or more London calendar days before the earliest equipment start", decisionPending: false } };
const confirmedNone = { ...confirmedFull, cancellation: { ...confirmedFull.cancellation, policy: "no_refund", timingBasis: null } };
const sug = (kind, booking, text) => suggest.eligibleGafferSuggestion ? suggest.eligibleGafferSuggestion(kind, { bookingId: "b1", replyEvidence: "ev", renterText: text, booking, handoff: false, catalogueItems: [] }) : "missing";

// Real-chat derived: rebooking and ready-to-book links (renters were told "I'll connect you with the team" / "I can't create bookings").
scenario("R1", "booking links", "'i want tot rebook' is understood as rebook", () => link.renterKitLinkIntent?.("i want tot rebook") === "rebook");
scenario("R2", "booking links", "'yes make a new oen' is understood as rebook", () => link.renterKitLinkIntent?.("yes make a new oen") === "rebook");
scenario("R3", "booking links", "'can you send me a link for 2 FX3s' asks for a kit link", () => link.renterKitLinkIntent?.("can you send me a link for 2 FX3s this weekend") === "link");
scenario("R4", "booking links", "kit link lines merge duplicates, cap at 10 and carry dates/times", () => { const l = link.kitLinkLines?.([{ listingId: "a", qty: 8 }, { listingId: "a", qty: 5 }, { listingId: "b" }], { start: 1, end: 2, pickupTime: "10:00", returnTime: "18:00" }); return JSON.stringify(l) === JSON.stringify([{ listingId: "a", qty: 10, start: 1, end: 2, pickupTime: "10:00", returnTime: "18:00" }, { listingId: "b", start: 1, end: 2, pickupTime: "10:00", returnTime: "18:00" }]); });
scenario("R5", "booking links", "Renter Gaffer creates a verified shared cart for the renter's own email and posts the link", () => /checkoutCartData\.create\b[\s\S]{0,200}email:\s*cx\.email/.test(gafferSrc) && /kitLinkReply\(/.test(gafferSrc));
scenario("R6", "booking links", "booking context exposes listing ids so the same kit can be rebooked", () => /item:\s*\{\s*index,\s*listingId:/.test(chatSrc));
scenario("R7", "booking links", "hypothetical wording does not trigger a link", () => link.renterKitLinkIntent?.("what if I rebook later?") === null);

// Compatibility (no grounded helper existed; Gaffer was told only 'do not guess').
scenario("C1", "compatibility", "Canon RF lens on FX3 -> cannot mount", () => /Canon RF lenses cannot be mounted on a Sony E body/.test(facts("Will a Canon RF 24-70 fit the FX3?")));
scenario("C2", "compatibility", "Canon EF lens on FX3 -> adapter (Metabones/MC-11)", () => /EF-to-E adapter/.test(facts("Can I use my Canon EF 50mm on the FX3?")));
scenario("C3", "compatibility", "FX3 media -> CFexpress Type A or SD, not Type B", () => /CFexpress Type A or SD[^.]*not CFexpress Type B/.test(facts("What cards does the FX3 take?")));
scenario("C4", "compatibility", "Canon R5 media -> CFexpress Type B", () => /CFexpress Type B and SD/.test(facts("memory cards for the Canon EOS R5?")));
scenario("C5", "compatibility", "RS 4 Pro with FX3 + 24-70 GM II -> within 4.5 kg", () => /RS 4 Pro: tested payload 4\.5 kg[^.]*\. Approximate weight[^.]*1\.42 kg, which is within/.test(facts("Will the RS 4 Pro gimbal hold an FX3 with the 24-70 GM II?")));
scenario("C6", "compatibility", "FX6 battery -> BP-U", () => /Sony FX6[^]*BP-U/.test(facts("which batteries for the FX6?")));
scenario("C7", "compatibility", "wireless lavs into FX3 -> 3.5mm / XLR handle", () => /3\.5mm/.test(facts("Do wireless lav mics work with the FX3?")) && /XLR top handle/.test(facts("Do wireless lav mics work with the FX3?")));
scenario("C8", "compatibility", "Bowens softbox on Aputure -> Bowens mount", () => /Bowens mount/.test(facts("Will a Bowens softbox fit the Aputure 600d?")));
scenario("C9", "compatibility", "RED Komodo media -> CFast 2.0", () => /CFast 2\.0/.test(facts("What media does the RED Komodo use?")));
scenario("C10", "compatibility", "PL cine lens on FX6 -> PL-to-E adapter, manual focus", () => /PL-to-E adapter; manual focus/.test(facts("Can I put a PL mount cine lens on the FX6?")));
scenario("C11", "compatibility", "Renter Gaffer prompt receives GEAR COMPATIBILITY FACTS", () => /GEAR COMPATIBILITY FACTS/.test(gafferSrc) && /gearCompatibilityFacts\(/.test(gafferSrc));
scenario("C12", "compatibility", "no facts for unrelated chit-chat (no hallucinated gear)", () => facts("hi, thanks for the help!") === "");

// Kit contents grounding (already wired from data/rental-contents.json; must stay).
scenario("K1", "kit contents", "booked items carry RENTAL CONTENTS FACTS from verified contents", () => /RENTAL CONTENTS FACTS/.test(gafferSrc) && /rentalContents = bookingLines\.map/.test(chatSrc));
scenario("K2", "kit contents", "data/rental-contents.json has contents for a Sony FX3 listing", () => { const rows = JSON.parse(src("data/rental-contents.json") || "[]"); return rows.some((row) => /fx3/i.test(row.title) && Array.isArray(row.contents) ? row.contents.length > 0 : /fx3/i.test(row.title) && !!row.contents); });

// Stage-accurate refund/cancellation rights (real chat: renter asked to cancel inside 48h; Gaffer had no stage summary).
const pr = rights.gafferStageRights?.(paidPending), cf = rights.gafferStageRights?.(confirmedFull), cn = rights.gafferStageRights?.(confirmedNone);
scenario("P1", "refund rights", "paid pending-verification + credit window -> account credit, security back, terms version", () => /account credit/.test(pr?.cancellationRight) && /security still goes back/.test(pr?.cancellationRight) && /2026-11-v34/.test(pr?.cancellationRight));
scenario("P2", "refund rights", "confirmed 7+ days on v38 -> full refund under 2026-12-v38", () => /full refund/.test(cf?.cancellationRight) && /2026-12-v38/.test(cf?.cancellationRight));
scenario("P3", "refund rights", "confirmed inside 48h -> no-refund window stated", () => /no-refund window/.test(cn?.cancellationRight));
scenario("P4", "refund rights", "unpaid checkout -> nothing charged, nothing to refund", () => /Nothing has been charged/.test(rights.gafferStageRights?.({ stage: "pending_payment" })?.cancellationRight));
scenario("P5", "refund rights", "collected rental -> early end reviewed by team, no invented refund", () => /reviewed by the team/.test(rights.gafferStageRights?.({ stage: "active", cancellation: {} })?.cancellationRight));
scenario("P6", "refund rights", "unknown timing -> refuses to guess an amount", () => /won't guess an amount/.test(rights.gafferStageRights?.({ stage: "confirmed", cancellation: { policy: null } })?.cancellationRight));
scenario("P7", "refund rights", "'can I get a refund if I cancel?' gets the stage answer, not a punt", () => /full refund/.test(rights.gafferHandoffRedirect?.("Can I get a refund if I cancel?", confirmedFull) ?? ""));
scenario("P8", "refund rights", "Renter Gaffer prompt receives RENTER STAGE RIGHTS", () => /gafferStageRightsFact\(/.test(gafferSrc));

// Booking actions (reschedule / add / swap) via renter request cards.
scenario("B1", "booking actions", "paid pending-verification 'change my rental dates' -> date-change card", () => JSON.stringify(sug("dates", paidPending, "Can I change my rental dates to next week?")) === JSON.stringify({ kind: "dates" }));
scenario("B2", "booking actions", "paid pending-verification item swap stays locked (no card)", () => sug("items", paidPending, "Can I swap this camera for another camera?") === null);
scenario("B3", "booking actions", "confirmed 'add a lens' -> item-change card", () => JSON.stringify(sug("items", confirmedFull, "Can I add a lens to my rental?")) === JSON.stringify({ kind: "items" }));
scenario("B4", "booking actions", "confirmed 'reschedule dates' -> date-change card", () => JSON.stringify(sug("dates", confirmedFull, "Can I reschedule my rental dates to next week?")) === JSON.stringify({ kind: "dates" }));
scenario("B5", "booking actions", "real chat 'collect now and bring it back on Sunday' gets date-change guidance, not 'What happens when you try it?'", () => /date-change/.test(rights.gafferHandoffRedirect?.("I booked a Sony a7 v for 6pm to collect now and bring it back on Sunday", null) ?? ""));
scenario("B6", "booking actions", "real chat 'Can I collect tomorrow' on paid pending booking -> date-change card guidance + verification note", () => { const r = rights.gafferHandoffRedirect?.("Can I collect tomorrow", paidPending) ?? ""; return /date-change card/.test(r) && /Verification still needs approval/.test(r); });
scenario("B7", "booking actions", "handoff fallback uses the grounded redirect", () => /gafferHandoffRedirect\(/.test(gafferSrc));
scenario("B8", "booking actions", "unpaid pending-verification never gets a date-change card", () => sug("dates", { ...paidPending, paymentConfirmationRecorded: false }, "Can I change my rental dates?") === null);

// Admin Gaffer kit/package offer link + Build kit link price preview.
const parsed = adminKit.parseAdminGafferKitOffer?.("Build a wedding kit link: 2x Sony FX3, 1x DJI RS 4 Pro and Rode Wireless GO from 2027-01-10 to 2027-01-12");
scenario("A1", "admin kit offer", "parses label, items, quantities and ISO dates", () => JSON.stringify(parsed) === JSON.stringify({ label: "wedding", items: [{ search: "Sony FX3", qty: 2 }, { search: "DJI RS 4 Pro", qty: 1 }, { search: "Rode Wireless GO", qty: 1 }], startDate: "2027-01-10", endDate: "2027-01-12" }));
scenario("A2", "admin kit offer", "parses human dates ('10 Jan 2027 to 12 Jan 2027')", () => { const p = adminKit.parseAdminGafferKitOffer?.("draft a package link for Sony FX3 x3 from 10 Jan 2027 to 12 Jan 2027"); return p?.startDate === "2027-01-10" && p?.endDate === "2027-01-12" && p.items[0].qty === 3; });
const pv = preview.kitOfferPreview?.([{ listingId: "a", title: "Sony FX3", qty: 2, pricing: { daily: 50 } }, { listingId: "b", title: "RS 4 Pro", qty: 1, pricing: { daily: 20 } }], { startDate: "2027-01-10", endDate: "2027-01-12", todayIso: "2026-12-26" });
scenario("A3", "admin kit offer", "price preview: itemised line totals x quantity and overall total", () => pv?.ok === true && pv.days === 3 && pv.lines[0].lineTotal === pv.lines[0].unitTotal * 2 && pv.total === Math.round((pv.lines[0].lineTotal + pv.lines[1].lineTotal) * 100) / 100);
scenario("A4", "admin kit offer", "past start date rejected", () => preview.kitOfferPreview?.([{ listingId: "a", title: "Sony FX3", qty: 1, pricing: { daily: 50 } }], { startDate: "2026-12-01", endDate: "2026-12-02", todayIso: "2026-12-26" }).errors.includes("The start date is in the past."));
scenario("A5", "admin kit offer", "quantity 11 rejected; non-bookable rejected", () => { const r = preview.kitOfferPreview?.([{ listingId: "a", title: "X", qty: 11, pricing: { daily: 5 } }, { listingId: "b", title: "Y", qty: 1, bookable: false }], { todayIso: "2026-12-26" }); return r?.ok === false && r.errors.length === 2; });
scenario("A6", "admin kit offer", "Admin Gaffer answers kit-link requests with an itemised draft from the live admin catalogue", () => /parseAdminGafferKitOffer\(question\)/.test(adminSrc) && /api\.catalog\.adminListListings/.test(adminSrc) && /kitOfferDraft/.test(adminSrc));
scenario("A7", "admin kit offer", "Build kit link dialog shows a live price preview", () => /kitOfferPreview\(/.test(basketSrc) && /data-testid="admin-kit-price-preview"/.test(basketSrc));
scenario("A8", "admin kit offer", "the price preview matches the storefront quote ladder (shared/rentalPricing)", () => /from "\.\/rentalPricing"/.test(src("shared/kitOfferPreview.ts")));

// Security boundary.
scenario("S1", "security", "Renter Gaffer never calls admin share/create or admin Gaffer", () => !!gafferSrc && !/adminShare|createAdmin|adminGaffer|parseAdminGafferKitOffer/.test(gafferSrc));
scenario("S2", "security", "kit-offer drafting only lives behind the admin Gaffer action (scope recheck first)", () => { const i = adminSrc.indexOf("parseAdminGafferKitOffer(question)"); const j = adminSrc.indexOf("internal.adminGafferScope.recheck"); return i > 0 && j > 0 && j < i; });
scenario("S3", "security", "renter self-serve actions never include executing refunds or price overrides", () => [paidPending, confirmedFull, { stage: "active" }, { stage: "returned" }].every((b) => { const r = rights.gafferStageRights?.(b); return r && !r.selfServeActions.some((a) => /refund|price|discount|approve/i.test(a)) && r.teamOnly.some((a) => /refund/.test(a)); }));
scenario("S4", "security", "Admin Gaffer kit drafting never sends the link itself (no adminShare call)", () => { const i = adminSrc.indexOf("parseAdminGafferKitOffer(question)"); if (i < 0) return false; const block = adminSrc.slice(i, i + 4000); return !/checkoutCarts\.adminShare/.test(block.slice(0, block.indexOf("return {", block.indexOf("kitOfferDraft")) + 200)); });

const failed = results.filter((r) => !r.ok);
if (process.argv.includes("--report") || process.argv.includes("--json")) {
  if (process.argv.includes("--json")) console.log(JSON.stringify(results));
  else for (const r of results) console.log((r.ok ? "PASS " : "FAIL ") + r.id + " [" + r.group + "] " + r.title + (r.note ? " :: " + r.note : ""));
}
console.log((failed.length ? "FAIL" : "PASS") + " gaffer intelligence upgrade: " + (results.length - failed.length) + "/" + results.length + " scenarios");
process.exit(failed.length ? 1 : 0);
