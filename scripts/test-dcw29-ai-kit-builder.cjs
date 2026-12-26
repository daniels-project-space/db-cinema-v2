#!/usr/bin/env node
// Deterministic set-aware kit compatibility + 1-prompt Gaffer Bundle Builder + slim AI tile.
// Run: node scripts/test-dcw29-ai-kit-builder.cjs
const fs = require("node:fs");
const path = require("node:path");
const { load } = require("./lib/rentalTestHarness.cjs");
const k = load("shared/kitCompatibility.ts");
const b = load("shared/gafferBundleBuilder.ts");
const root = path.resolve(__dirname, "..");
let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log("PASS", name); } else { fail++; console.log("FAIL", name, detail); } };
const J = (x) => JSON.stringify(x);
let n = 0;
const item = (title, contents, extra = {}) => ({ _id: "l" + (++n), title, inventoryFacts: contents ? { contents, reviewRequired: false } : null, ...extra });
const cat = (title, extra = {}) => ({ _id: "c" + (++n), slug: "s" + n, title, bookable: true, pricing: { daily: 10 }, demandScore: 1, ...extra });
const FX3 = "Sony FX3 FX 3 4K Camera Full Frame A7SIII A7S III Mirrorless Camera Video FX III";
const dims = (issues, level) => issues.filter((i) => !level || i.level === level).map((i) => i.dimension).sort();

// --- Set-aware completeness: what a kit already ships is never "missing" ---
const fullKit = item("Sony FX3 Cinema Camera Kit", ["2x Sony NP-FZ100 batteries", "Lexar CFexpress Type A 160GB card", "SmallRig mini matte box", "Sony FE 24-70mm f/2.8 GM II", "Rode VideoMic NTG", "Manfrotto tripod with fluid head"]);
check("FX3 kit whose contents include battery, card, lens, matte box, mic, tripod -> zero issues", k.checkKit([fullKit]).length === 0, J(k.checkKit([fullKit])));
let issues = k.checkKit([item(FX3)]);
check("bare FX3 -> missing lens, power, media, support", J(dims(issues, "missing")) === J(["lens", "media", "power", "support"]), J(issues));
check("bare FX3 power need is NP-FZ100", issues.some((i) => i.need?.kind === "battery" && i.need.tokens.includes("NPFZ100")));
check("unreviewed contents are not trusted", k.checkKit([{ _id: "u", title: FX3, inventoryFacts: { contents: ["Sony NP-FZ100 battery"], reviewRequired: true } }]).some((i) => i.dimension === "power"));
const komodo = item("RED Komodo-X 6K Cinema Camera", ["2x V-mount batteries with plate", "CFexpress Type B 512GB card", "Canon RF 24-105mm f/4 L lens"]);
check("Komodo-X set with V-mount batteries + Type B card + RF lens -> only support missing", J(dims(k.checkKit([komodo]))) === J(["support"]), J(k.checkKit([komodo])));
check("contents of another listing (e.g. a battery set) cover power for the body", !k.checkKit([item(FX3), item("Sony NP-FZ100 Battery 3-Pack", null), item("Sony FE 24-70mm f/2.8 GM Lens"), item("SanDisk 256GB V90 SD Card"), item("Manfrotto Tripod")]).length);

// --- Redundant duplicates ---
const kitNoSupport = item("Sony FX3 Cinema Camera Kit", ["2x Sony NP-FZ100 batteries", "Lexar CFexpress Type A 160GB card", "SmallRig mini matte box", "Sony FE 24-70mm f/2.8 GM II", "Rode Wireless GO II"]);
issues = k.checkKit([kitNoSupport, item("Sony NP-FZ100 Rechargeable Battery")]);
check("separate NP-FZ100 listing next to a kit that ships NP-FZ100s -> redundant power", issues.some((i) => i.level === "redundant" && i.dimension === "power"), J(issues));
issues = k.checkKit([kitNoSupport, item("Tilta Mirage Matte Box | VND")]);
check("separate matte box next to a kit with a matte box -> redundant", issues.some((i) => i.level === "redundant" && i.dimension === "matte box"), J(issues));
issues = k.checkKit([kitNoSupport, item("DJI Mic 2 Wireless Lavalier Microphone")]);
check("wireless lav next to a kit with Wireless GO -> redundant audio", issues.some((i) => i.level === "redundant" && i.dimension === "audio"), J(issues));
issues = k.checkKit([kitNoSupport, item("Rode NTG4+ Shotgun Microphone")]);
check("shotgun mic is NOT redundant against bundled wireless lavs", !issues.some((i) => i.level === "redundant"), J(issues));
issues = k.checkKit([kitNoSupport, item("Lexar CFexpress Type A 320GB Memory Card")]);
check("extra Type A card next to kit with Type A card -> redundant media", issues.some((i) => i.level === "redundant" && i.dimension === "media"), J(issues));

// --- Real mount mismatches ---
const PL = "4x Blazar Remus 1.5x Anamorphic Cinema Prime Lens PL Camera Video";
issues = k.checkKit([fullKit, item(PL)]);
check("PL anamorphics on FX3 without adapter -> adapter mismatch PL->E", issues.some((i) => i.level === "mismatch" && i.need?.kind === "adapter" && i.need.from === "PL" && i.need.to === "Sony E"), J(issues));
check("PL + PL-to-E adapter on FX3 -> no mount issue", !k.checkKit([fullKit, item(PL), item("PL to E Mount Lens Adapter | Cinema Lens Sony Camera Converter")]).some((i) => /mount|adapter/.test(i.dimension)));
check("PL + wrong PL-to-RF adapter on FX3 -> still mismatch", k.checkKit([fullKit, item(PL), item("PL-to-RF Mechanical Lens Adapter")]).some((i) => i.dimension === "adapter" && i.level === "mismatch"));
check("PL-to-E adapter inside a lens set's contents counts", !k.checkKit([fullKit, item("DZOFilm Vespid Cine Prime Lens Set PL", ["Vespid 25mm T2.1 PL", "Vespid 50mm T2.1 PL", "PL to E mount adapter"])]).some((i) => i.dimension === "adapter"), J(k.checkKit([fullKit, item("DZOFilm Vespid Cine Prime Lens Set PL", ["Vespid 25mm T2.1 PL", "PL to E mount adapter"])])));
issues = k.checkKit([fullKit, item("Canon RF 24-70mm f2.8 L IS USM Lens")]);
check("RF lens on FX3 -> hard mount mismatch (no adapter possible)", issues.some((i) => i.level === "mismatch" && i.dimension === "mount"), J(issues));
issues = k.checkKit([item("Canon EOS R5 Camera Body", ["Canon LP-E6NH battery", "CFexpress Type B 256GB card"]), item("Panasonic Lumix S 24-105mm f/4 L-mount Lens")]);
check("L-mount lens on Canon R5 -> mount mismatch", issues.some((i) => i.level === "mismatch" && i.dimension === "mount"), J(issues));
issues = k.checkKit([item(FX3), item("SanDisk Extreme Pro CFexpress Type B 256GB Memory Card")]);
check("Type B card with FX3 -> media mismatch", issues.some((i) => i.level === "mismatch" && i.dimension === "media"), J(issues));

// --- Exact add-on suggestions from real catalogue listings ---
const catalogue = [
  cat("PL to E Mount Lens Adapter | Cinema Lens Sony Camera Converter"), cat("PL-to-RF Mechanical Lens Adapter"), cat("Metabones EF to E Mount Speed Booster Adapter"),
  cat("Sony NP-FZ100 Rechargeable Battery"), cat("Canon LP-E6NH Battery"), cat("Lexar CFexpress Type A 160GB Memory Card"), cat("SanDisk Extreme Pro CFexpress Type B 256GB Memory Card"),
  cat("Manfrotto 504X Fluid Video Head Tripod"), cat("Sony FE 24-70mm f/2.8 GM II Lens"), cat("Canon RF 24-70mm f2.8 L IS USM Lens"), cat("Hidden adapter PL to E", { bookable: false }),
];
let sug = k.suggestAddOns([fullKit, item(PL)], catalogue, 1, 6);
check("PL on FX3 kit -> suggests exactly the bookable PL-to-E adapter", sug.length === 1 && /PL to E/.test(sug[0].card.title) && sug[0].card.bookable, J(sug.map((s) => s.card.title)));
sug = k.suggestAddOns([item(FX3)], catalogue, 1, 6);
const titles = sug.map((s) => s.card.title);
check("bare FX3 -> suggests E lens, NP-FZ100, Type A card, tripod (no RF lens, no Type B)", titles.some((t) => /Sony FE 24-70/.test(t)) && titles.some((t) => /NP-FZ100/.test(t)) && titles.some((t) => /Type A/.test(t)) && titles.some((t) => /Tripod/.test(t)) && !titles.some((t) => /Canon RF|Type B|LP-E6/.test(t)), J(titles));
sug = k.suggestAddOns([kitNoSupport], catalogue, 1, 6);
check("kit already shipping battery/card/lens -> only suggests support, never duplicates", sug.length === 1 && /Tripod/.test(sug[0].card.title), J(sug.map((s) => s.card.title)));
const pool = k.addOnPool([kitNoSupport, item(PL)], catalogue);
check("addOnPool pre-fetches adapter + battery + media + lens + support candidates", ["PL to E", "NP-FZ100", "Type A", "Tripod", "Sony FE"].every((w) => pool.some((c) => c.title.includes(w))) && !pool.some((c) => !c.bookable), J(pool.map((c) => c.title)));

// --- 1-prompt parsing (today = Sat 26 Dec 2026, London) ---
const T = "2026-12-26";
let p = b.parseBundlePrompt("2-camera London documentary interview tomorrow", T);
check("'2-camera London documentary interview tomorrow' -> interview, 2 cams, 27 Dec 1 day", p.bundleId === "interview" && p.cameras === 2 && p.start === "2026-12-27" && p.end === "2026-12-27", J(p));
p = b.parseBundlePrompt("run-and-gun music video with FX3 + anamorphics", T);
check("'run-and-gun music video with FX3 + anamorphics' -> anamorphic kit", p.bundleId === "anamorphic-cinema" && p.start === null, J(p));
p = b.parseBundlePrompt("run-and-gun music video on FX3 for 3 days from 5 Jan", T);
check("'music video for 3 days from 5 Jan' -> run-and-gun, 5-7 Jan 2027", p.bundleId === "run-and-gun-fx3" && p.start === "2027-01-05" && p.end === "2027-01-07", J(p));
p = b.parseBundlePrompt("wedding this weekend", T);
check("'wedding this weekend' on a Saturday -> wedding kit, 2 cams, Sat-Sun", p.bundleId === "wedding-2cam" && p.cameras === 2 && p.start === "2026-12-26" && p.end === "2026-12-27", J(p));
p = b.parseBundlePrompt("podcast in 3 days", T);
check("'podcast in 3 days' -> audio kit on 29 Dec, 1 day (not a 3-day hire)", p.bundleId === "audio-podcast" && p.start === "2026-12-29" && p.end === "2026-12-29", J(p));

// --- Extra cameras for multi-cam prompts ---
const A = cat(FX3), lens = cat("Sony FE 24-70mm f/2.8 GM Lens"), A2 = cat("Sony FX3 Full Frame Cinema Camera"), R5 = cat("Canon EOS R5 Camera Body");
const cams = b.withCameraCount([{ slot: "Camera", card: A }, { slot: "Lens", card: lens }], [A, lens, R5, A2], 2, () => true);
check("2-camera prompt adds a matching FX3 as B camera (not the R5)", cams.length === 3 && cams[1].slot === "B camera" && cams[1].card === A2, J(cams.map((l) => l.slot + ":" + l.card.title)));

// --- Carousel state: individual prices, per-item remove, live total, 1-tap payload ---
const L = (id, title, perDay, total) => ({ slot: "x", listingId: id, slug: id, title, heroImage: "/img/" + id + ".jpg", start: "2027-01-05", end: "2027-01-07", days: 3, perDay, total, deposit: 100, minimumRentalDays: 1, contents: [] });
let s = b.bundleReducer({ lines: [], removed: [], start: "", end: "", days: 1 }, { type: "load", lines: [L("a", FX3, 60, 150), L("b", "Sony FE 24-70mm f/2.8 GM Lens", 25, 62.5), L("c", "Rode Wireless GO II", 15, 37.5)], start: "2027-01-05", end: "2027-01-07", days: 3 });
check("loaded bundle total = sum of individual prices", J(b.bundleTotals(s)) === J({ count: 3, perDay: 100, total: 250, deposit: 300 }), J(b.bundleTotals(s)));
s = b.bundleReducer(s, { type: "remove", listingId: "c" });
check("per-item remove recalculates the live total", J(b.bundleTotals(s)) === J({ count: 2, perDay: 85, total: 212.5, deposit: 200 }), J(b.bundleTotals(s)));
check("remove is idempotent", b.bundleReducer(s, { type: "remove", listingId: "c" }) === s);
const removedLens = b.bundleReducer(s, { type: "remove", listingId: "b" });
check("removing the lens re-surfaces a missing-lens check live", k.checkKit(b.activeLines(removedLens).map((l) => ({ _id: l.listingId, title: l.title, contents: l.contents }))).some((i) => i.dimension === "lens"));
s = b.bundleReducer(s, { type: "add", line: L("d", "Sony NP-FZ100 Rechargeable Battery", 5, 12.5) });
s = b.bundleReducer(s, { type: "restore", listingId: "c" });
check("1-tap add-on + restore update the total", b.bundleTotals(s).count === 4 && b.bundleTotals(s).total === 262.5, J(b.bundleTotals(s)));
const payload = b.basketPayload(s, ["a"]);
check("basket payload: remaining items with the bundle dates, skipping items already in basket", payload.length === 3 && payload.every((x) => x.start === "2027-01-05" && x.end === "2027-01-07" && x.days === 3 && x.marketingOnly === false && !("slot" in x) && !("contents" in x)) && payload.map((x) => x.listingId).join() === "b,c,d", J(payload));

// --- Wiring: route, component, slim tile ---
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const route = read("src/app/api/kit-check/route.ts");
check("kit-check route parses ?prompt=, adds cameras, prices pool and ships verified contents", /params\.get\("prompt"\)/.test(route) && /parseBundlePrompt\(prompt, today\)/.test(route) && /withCameraCount\(/.test(route) && /addOnPool\(/.test(route) && /contents: kitContents\(card\)/.test(route));
const ui = read("src/components/GafferBundleBuilder.tsx");
check("builder renders a horizontal snap carousel with photos, per-item price and remove", /data-testid="bundle-carousel"/.test(ui) && /overflow-x-auto/.test(ui) && /snap-x/.test(ui) && /<SmartImage src=\{l\.heroImage\}/.test(ui) && /"Remove " \+ cleanTitle/.test(ui) && /type: "remove"/.test(ui) && /bundle-card-price/.test(ui));
check("builder has a date picker, live total, live checks and 1-tap add to basket", (ui.match(/type="date"/g) || []).length === 2 && /bundleTotals\(state\)/.test(ui) && /checkKit\(asKit\(lines\)\)/.test(ui) && /suggestAddOns\(/.test(ui) && /cart\.addManyAsync\(payload\)/.test(ui) && /basketPayload\(state, cart\.items/.test(ui));
const gear = read("src/app/gear/GearCatalogueClient.tsx");
check("/gear mounts the bundle builder between the AI tile and shoot kits", /import \{ GafferBundleBuilder \}/.test(gear) && gear.indexOf("<GafferBundleBuilder />") > gear.indexOf("<AssemblyShowcase") && gear.indexOf("<GafferBundleBuilder />") < gear.indexOf("<ShootBundles />"));
const css = read("src/components/AssemblyShowcase.module.css");
const px = (re) => Number((css.match(re) || [])[1]);
check("AI assembly tile is slimmer (min-height <=172px, padding 18px, scene <=124px)", px(/\.root \{[^}]*?min-height: (\d+)px/) <= 172 && /padding: 18px clamp/.test(css) && px(/\.sceneViewport \{ position: relative; height: (\d+)px/) <= 124 && !/min-height: 224px|height: 150px/.test(css));

console.log(pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
