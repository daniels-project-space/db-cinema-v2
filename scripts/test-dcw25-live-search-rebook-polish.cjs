// DCW-25: typo-tolerant live search, 1-tap re-book, uniform dark /gear cards,
// and the post-payment "What happens next" timeline + calendar export.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load } = require("./lib/rentalTestHarness.cjs");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); passed++; };
const at = iso => Date.parse(iso);

// ---------- 1. typo-tolerant search ----------
const s = load("shared/gearSearch.ts");
const card = (slug, title, category, extra = {}) => ({ _id: slug, slug, title, category, heroImage: null, pricing: { daily: 50 }, ...extra });
const catalogue = [
  card("sony-fx3", "Sony FX3 Full-Frame Cinema Camera", "Cameras"),
  card("sony-fx30", "Sony FX30 Super 35 Cinema Camera", "Cameras"),
  card("sony-a7s3", "Sony A7S III Mirrorless Camera", "Cameras"),
  card("sony-2470-gm", "Sony FE 24-70mm f/2.8 GM Lens", "Lenses"),
  card("sony-24105", "Sony FE 24-105mm f/4 G Lens", "Lenses"),
  card("sony-70200", "Sony FE 70-200mm f/4 G Lens", "Lenses"),
  card("blazar-remus", "Blazar Remus 1.5x Anamorphic 4-Lens Set", "Lenses", { inventoryFacts: { contents: ["Blazar Remus 33mm", "Blazar Remus 45mm", "Blazar Remus 65mm", "Blazar Remus 100mm"] } }),
  card("dzo-vespid", "DZOFilm Vespid Prime 5-Lens Cine Set", "Lenses"),
  card("bmpcc-6k-pro", "Blackmagic Pocket Cinema Camera 6K Pro", "Cameras"),
  card("sennheiser-mke600", "Sennheiser MKE 600 Shotgun Microphone", "Audio"),
  card("aputure-600d", "Aputure LS 600d Pro LED Light", "Lighting"),
  card("atomos-ninja-v", "Atomos Ninja V 5\" Monitor Recorder", "Monitors"),
  card("interview-kit", "Interview Kit", "Packages", { rentalContents: { included: ["Sony FX3", "Rode Wireless GO II", "V-Mount battery"] } }),
];
const idx = s.buildGearSearchIndex(catalogue);
const top = (q, n = 1) => s.searchGear(idx, q, n).map(r => r.item.slug);
const all = q => s.searchGear(idx, q, 50).map(r => r.item.slug);

eq(top("fx3"), ["sony-fx3"], "fx3 ranks the FX3 first");
ok(!all("fx3").includes("sony-fx30"), "fx3 never matches FX30 (digit boundary)");
ok(all("fx30").includes("sony-fx30") && !all("fx30").includes("sony-fx3"), "fx30 finds only FX30");
eq(top("2470"), ["sony-2470-gm"], "2470 finds the 24-70mm");
eq(top("24-70"), ["sony-2470-gm"], "24-70 finds the 24-70mm");
eq(top("24 70mm"), ["sony-2470-gm"], "24 70mm finds the 24-70mm");
ok(!all("2470").includes("sony-24105"), "2470 does not match 24-105");
eq(top("70200"), ["sony-70200"], "70200 finds the 70-200");
eq(top("blazar"), ["blazar-remus"], "blazar alias");
eq(top("blazr remus"), ["blazar-remus"], "one-letter typo on blazar");
eq(top("vespid"), ["dzo-vespid"], "vespid");
eq(top("vespdi"), ["dzo-vespid"], "adjacent swap typo on vespid");
eq(top("dzo film"), ["dzo-vespid"], "dzo film synonym");
eq(top("bmpcc"), ["bmpcc-6k-pro"], "bmpcc alias finds Blackmagic Pocket Cinema Camera");
eq(top("bmpcc 6k"), ["bmpcc-6k-pro"], "bmpcc 6k");
eq(top("blackmagic pocket"), ["bmpcc-6k-pro"], "blackmagic pocket");
eq(top("sennheiser"), ["sennheiser-mke600"], "sennheiser");
eq(top("senheiser"), ["sennheiser-mke600"], "senheiser typo");
eq(top("sennhieser"), ["sennheiser-mke600"], "sennhieser typo");
eq(top("aputure"), ["aputure-600d"], "aputure");
eq(top("aperture"), ["aputure-600d"], "aperture is the common aputure misspelling");
eq(top("apature 600"), ["aputure-600d"], "apature 600");
eq(top("a7s3"), ["sony-a7s3"], "a7s3 matches A7S III");
eq(top("a7siii"), ["sony-a7s3"], "a7siii matches A7S III");
eq(top("ninja v"), ["atomos-ninja-v"], "ninja v");
eq(top("sennh"), ["sennheiser-mke600"], "prefix while typing");
const contents = s.searchGear(idx, "remus 65mm", 5)[0];
eq([contents.item.slug, contents.matchedIn], ["blazar-remus", "contents"], "set-aware: a set matches on what it includes");
const kit = s.searchGear(idx, "vmount", 5);
eq(kit.map(r => [r.item.slug, r.matchedIn]), [["interview-kit", "contents"]], "set-aware: V-Mount battery inside a kit");
eq(s.searchGear(idx, "", 5), [], "empty query is safe");
eq(s.searchGear(idx, "   ", 5), [], "blank query is safe");
eq(s.searchGear(idx, "zzzzqqq", 5), [], "no match is safe");
eq(s.searchGear(idx, "the for hire", 5), [], "stopword-only query is safe");
eq(s.searchGear(s.buildGearSearchIndex([]), "fx3", 5), [], "empty catalogue is safe");
ok(!all("cano").length, "short unknown tokens are not fuzzed into noise");
ok(s.searchGear(idx, "sony", 3).length === 3, "limit is respected");
eq(s.editDistance("vespid", "vespdi", 1), 1, "adjacent transposition costs one");

// dropdown wiring + keyboard navigation
const live = read("src/components/GearLiveSearch.tsx");
for (const key of ["ArrowDown", "ArrowUp", "Enter", "Escape"]) ok(live.includes(`"${key}"`), `dropdown handles ${key}`);
ok(/role="combobox"/.test(live) && /role="listbox"/.test(live) && /aria-activedescendant/.test(live), "accessible combobox");
ok(/SmartImage/.test(live) && /formatRate\(item\.pricing\.daily\)/.test(live) && /displayListingTitle/.test(live), "thumbnail, clean title and daily price");
ok(/router\.push\(`\/gear\/\$\{slug\}`\)/.test(live), "picking a result opens the listing");
const gearPage = read("src/app/gear/GearCatalogueClient.tsx");
ok(/<GearLiveSearch value=\{search\} onChange=\{setSearch\}/.test(gearPage), "/gear search input is the live dropdown");
ok(/api\.catalog\.listListingCards, search\.trim\(\) \? \{\} : "skip"/.test(gearPage), "dropdown reads the whole catalogue only while searching");

// ---------- 2. re-book last kit + returning renter prefill ----------
const r = load("shared/rebookLastKit.ts");
const L = (listingId, title, start, end) => ({ listingId, title, start: at(start), end: at(end), qty: 1 });
const bookings = [
  { _id: "b-cancel", status: "cancelled", at: 500, lineItems: [L("fx3", "FX3", "2026-12-01T00:00:00Z", "2026-12-02T00:00:00Z")] },
  { _id: "b-new", status: "returned", at: 400, lineItems: [
    L("fx3", "Sony FX3", "2026-11-10T00:00:00Z", "2026-11-12T00:00:00Z"),
    L("fx3", "Sony FX3", "2026-11-10T00:00:00Z", "2026-11-12T00:00:00Z"),
    L("retired-lens", "Old Lens", "2026-11-10T00:00:00Z", "2026-11-12T00:00:00Z"),
    L("display", "Display Light", "2026-11-10T00:00:00Z", "2026-11-12T00:00:00Z"),
    L("week-only", "Week Rig", "2026-11-10T00:00:00Z", "2026-11-12T00:00:00Z"),
    L("mic", "Rode Mic", "2026-11-10T00:00:00Z", "2026-11-12T00:00:00Z"),
    { listingId: null, title: "Custom item", start: at("2026-11-10T00:00:00Z"), end: at("2026-11-12T00:00:00Z") },
  ] },
  { _id: "b-old", status: "confirmed", at: 100, lineItems: [L("mic", "Rode Mic", "2026-10-01T00:00:00Z", "2026-10-01T00:00:00Z")] },
  { _id: "b-pending", status: "pending_payment", at: 900, lineItems: [L("mic", "Rode Mic", "2026-12-20T00:00:00Z", "2026-12-20T00:00:00Z")] },
];
eq(r.lastRebookableBooking(bookings)._id, "b-new", "latest confirmed/active/returned rental wins; cancelled/unpaid ignored");
eq(r.lastRebookableBooking([]), null, "no bookings -> no banner");
eq(r.lastRebookableBooking(undefined), null, "loading bookings -> no banner");
eq(r.rebookSpanDays(bookings[1]), 3, "10-12 Nov is a 3-day rental");
eq(r.rebookWindow("2027-03-27", 3), { start: "2027-03-27", end: "2027-03-29", days: 3 }, "window across spring DST keeps 3 calendar days");
eq(r.rebookWindow("2027-10-30", 2), { start: "2027-10-30", end: "2027-10-31", days: 2 }, "window across autumn DST keeps 2 calendar days");
const pricing = { daily: 40, day3: 100, day7: 200 };
const cards = [
  { _id: "fx3", slug: "sony-fx3", title: "Sony FX3", heroImage: "fx3.jpg", imageSources: ["fx3.jpg"], pricing, depositAmount: 500, minimumRentalDays: 1, bookable: true },
  { _id: "display", slug: "display-light", title: "Display Light", heroImage: null, pricing, depositAmount: 0, minimumRentalDays: 1, displayOnly: true, bookable: false },
  { _id: "week-only", slug: "week-rig", title: "Week Rig", heroImage: null, pricing, depositAmount: 0, minimumRentalDays: 7, bookable: true },
  { _id: "mic", slug: "rode-mic", title: "Rode Mic", heroImage: null, pricing: { daily: 10 }, depositAmount: 50, minimumRentalDays: 1, bookable: true },
];
const win = r.rebookWindow("2027-01-05", 3);
const built = r.buildRebookLines(bookings[1], cards, win, new Set(["mic"]));
eq(built.lines.map(l => l.listingId), ["fx3"], "only bookable listings not already in the basket are added, once each");
const { quote } = load("shared/rentalPricing.ts");
eq(built.lines[0], { listingId: "fx3", slug: "sony-fx3", title: "Sony FX3", heroImage: "fx3.jpg", imageSources: ["fx3.jpg"], minimumRentalDays: 1, marketingOnly: false,
  start: "2027-01-05", end: "2027-01-07", days: 3, perDay: Math.round(quote(pricing, 3).total / 3 * 100) / 100, total: quote(pricing, 3).total, deposit: 500 }, "cart line priced on today's catalogue");
eq(built.skipped, [
  { title: "Old Lens", reason: "no longer listed" },
  { title: "Display Light", reason: "not bookable online right now" },
  { title: "Week Rig", reason: "needs 7+ days" },
  { title: "Custom item", reason: "no longer listed" },
], "retired, display-only, too-short and custom lines are skipped with a reason");
eq(built.already, ["Rode Mic"], "items already in the basket are reported, not duplicated");
ok(/Added 1 item to your basket\. 1 already in your basket\. Skipped: Old Lens \(no longer listed\)/.test(r.rebookSummary(built)), "short summary note");
eq(r.rebookSummary({ lines: [], skipped: [], already: [] }), "Nothing from this rental can be booked online right now.", "empty summary is still clear");
const rebookUi = read("src/components/account/RebookLastKit.tsx");
ok(/Re-book last kit/.test(rebookUi) && /cart\.addManyAsync\(result\.lines\)/.test(rebookUi) && /router\.push\("\/cart"\)/.test(rebookUi), "1-tap button adds the lines then opens the basket");
ok(/<RebookLastKit bookings=\{bookings\} \/>/.test(read("src/app/account/page.tsx")), "/account shows the re-book banner");

const p = load("shared/returningRenterPrefill.ts");
const profile = { email: "renter@example.com", name: "Alex Carter", phone: "+44 7700 900123", address: "1 High St, London, N1 1AA" };
eq(p.returningRenterPrefill(null, profile), { email: "renter@example.com", name: "Alex Carter", phone: "+44 7700 900123", billingAddress: "1 High St, London, N1 1AA", address: "1 High St, London, N1 1AA" }, "blank checkout fills from the saved profile");
eq(p.returningRenterPrefill({ email: "", name: "Typed Name", phone: "   ", billingAddress: "Typed billing", address: "" }, profile),
  { email: "renter@example.com", name: "Typed Name", phone: "+44 7700 900123", billingAddress: "Typed billing", address: "1 High St, London, N1 1AA" }, "typed values are never overwritten; blanks and whitespace fill");
eq(p.returningRenterPrefill({ name: "Guest" }, null), { email: "", name: "Guest", phone: "", billingAddress: "", address: "" }, "guests keep what they typed");
const checkout = read("src/app/checkout/page.tsx");
ok(/const contact = returningRenterPrefill\(draft, account\.me\);/.test(checkout), "checkout restore uses the shared prefill");
ok(/setName\(v => returningRenterPrefill\(\{ name: v \}, profile\)\.name\)/.test(checkout), "late sign-in only fills blank fields");
ok(!/2-column|two-column/i.test(checkout) && /"01"/.test(checkout) && /"03"/.test(checkout), "existing staged checkout flow untouched");

// ---------- 3. uniform dark-studio /gear cards ----------
const gearCard = read("src/components/GearCard.tsx");
const css = read("src/app/globals.css");
ok(/gear-card gear-card--studio/.test(gearCard) && /data-studio-frame="dark"/.test(gearCard), "every card uses the studio frame");
ok(/className="gear-card-frame h-full w-full"/.test(gearCard) && /relative aspect-\[4\/3\] overflow-hidden/.test(gearCard), "4:3 frame for every card");
ok(!/aspect-\[16\/10\]/.test(gearCard), "no 16:10 variant left to make heights uneven");
ok(/min-h-\[2\.75em\]/.test(gearCard), "titles reserve two lines so rows stay level");
const frame = css.slice(css.indexOf(".gear-card-frame {"), css.indexOf("}", css.indexOf(".gear-card-frame {")));
ok(/aspect-ratio: 4 \/ 3/.test(frame) && /#17130f/.test(frame) && /rgb\(251 191 36/.test(frame), "obsidian/smoked-amber 4:3 stage");
ok(!/#fff|white/i.test(frame), "no white backing behind product shots");
ok(/\.gear-card--studio \{[^}]*border: 1px solid/.test(css) && /\.gear-card--studio:hover/.test(css), "uniform border with hover accent");
ok(/\.lift:hover \{[^}]*translateY\(-5px\)/.test(css), "shared hover elevation");

// ---------- 4. What happens next + calendar ----------
const c = load("shared/bookingCalendar.ts");
const label = iso => at(iso + "T00:00:00Z");
const bst = { _id: "bk1", status: "confirmed", idVerifyStatus: "required", paidConfirmedAt: 1, fulfilment: "pickup",
  lineItems: [{ title: "Sony FX3", start: label("2027-03-29"), end: label("2027-03-31"), pickupTime: "10:00", returnTime: "18:00" },
    { title: "Rode Mic, wireless", start: label("2027-03-29"), end: label("2027-03-30"), pickupTime: "10:00", returnTime: "18:00" }] };
const steps = c.whatHappensNextSteps(bst);
eq(steps.map(x => [x.key, x.state]), [["paid", "done"], ["id", "current"], ["handover", "upcoming"]], "3 steps: paid done, ID current, pickup next");
eq(steps.map(x => x.title), ["Booking & payment confirmed", "Quick ID check", "Pickup at Trafalgar Square"], "step titles");
ok(/Mon 29 Mar 2027 at 10:00 \(London\)/.test(steps[2].detail), "exact London pickup date/time: " + steps[2].detail);
const verified = c.whatHappensNextSteps({ ...bst, idVerifyStatus: "verified", fulfilment: "delivery" });
eq(verified.map(x => [x.title, x.state]), [["Booking & payment confirmed", "done"], ["ID verified", "done"], ["Courier delivery", "current"]], "verified delivery timeline");
eq(c.whatHappensNextSteps({ ...bst, status: "pending_payment", paidConfirmedAt: null })[0].state, "current", "unpaid stays on step 1");
const w = c.rentalHandoverWindow(bst.lineItems);
eq([w.pickupAt, w.returnAt], [at("2027-03-29T09:00:00Z"), at("2027-03-31T17:00:00Z")], "BST: 10:00/18:00 London are 09:00Z/17:00Z");
const gmt = c.rentalHandoverWindow([{ title: "FX3", start: label("2027-03-27"), end: label("2027-03-27"), pickupTime: null, returnTime: null }]);
eq([gmt.pickupAt, gmt.returnAt], [at("2027-03-27T09:00:00Z"), at("2027-03-27T22:00:00Z")], "GMT: default 09:00/22:00 London");
const fall = c.rentalHandoverWindow([{ title: "FX3", start: label("2027-10-30"), end: label("2027-11-01"), pickupTime: "09:00", returnTime: "09:00" }]);
eq([fall.pickupAt, fall.returnAt], [at("2027-10-30T08:00:00Z"), at("2027-11-01T09:00:00Z")], "autumn DST: same 09:00 London wall time across the change");
eq(c.rentalHandoverWindow([]), null, "no lines -> no calendar");
const events = c.bookingCalendarEvents(bst);
eq(events.map(e => [c.icsUtc(e.start), c.icsUtc(e.end)]), [["20270329T090000Z", "20270329T093000Z"], ["20270331T163000Z", "20270331T170000Z"]], "pickup and return events in exact UTC");
eq(events[0].location, "Trafalgar Square, London", "public Trafalgar Square pickup location");
const ics = c.bookingIcs(events, at("2026-12-26T12:00:00Z"));
ok(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n") && ics.endsWith("END:VCALENDAR\r\n"), "valid VCALENDAR envelope with CRLF");
eq((ics.match(/BEGIN:VEVENT/g) || []).length, 2, "two VEVENTs");
ok(/DTSTART:20270329T090000Z\r\n/.test(ics) && /DTEND:20270331T170000Z\r\n/.test(ics), "UTC DTSTART/DTEND");
ok(/DTSTAMP:20261226T120000Z/.test(ics) && /UID:bk1-pickup@dbcinemarentals\.com/.test(ics), "DTSTAMP and stable UID");
ok(/LOCATION:Trafalgar Square\\, London/.test(ics), "commas escaped");
ok(/Rode Mic\\, wireless/.test(ics) && /\\nBring your photo ID/.test(ics), "text escaping and newlines");
ok(ics.split("\r\n").every(line => new TextEncoder().encode(line).length <= 75), "lines folded to 75 octets");
ok(!/Grand Building|WC2N 5EJ|Waterstones/i.test(ics + JSON.stringify(steps)), "private landmark never leaves the handover gate");
const google = new URL(c.googleCalendarUrl(events[0]));
eq([google.hostname, google.searchParams.get("action"), google.searchParams.get("dates"), google.searchParams.get("ctz"), google.searchParams.get("location")],
  ["calendar.google.com", "TEMPLATE", "20270329T090000Z/20270329T093000Z", "Europe/London", "Trafalgar Square, London"], "Google Calendar link");
const whn = read("src/components/checkout/WhatHappensNext.tsx");
ok(/What happens next/.test(whn) && /Add to Calendar/.test(whn) && /text\/calendar/.test(whn) && /googleCalendarUrl/.test(whn), "timeline UI with .ics + Google buttons");
ok(/<WhatHappensNext bookingId=\{bookingId\} checkoutSessionId=\{sessionId\} \/>/.test(read("src/app/checkout/success/page.tsx")), "post-payment page shows the timeline");
ok(!/convex\/lib\/pickupLocation/.test(whn + read("shared/bookingCalendar.ts")), "browser code does not import the private pickup module");

console.log(`dcw25 live search, rebook, polish: ${passed} checks passed`);
