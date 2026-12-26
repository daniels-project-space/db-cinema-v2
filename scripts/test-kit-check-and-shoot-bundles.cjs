#!/usr/bin/env node
// Kit check, compatible add-ons and 1-tap shoot bundles. Run: node scripts/test-kit-check-and-shoot-bundles.cjs
// Fixture titles are real DB Cinema catalogue listings (Dec 2026). Set DBC_CATALOGUE_JSON to a
// catalog:listListings dump to also check the bundles against a live catalogue snapshot.
const fs = require("node:fs");
const path = require("node:path");
const { load } = require("./lib/rentalTestHarness.cjs");
const g = load("shared/gearCompatibility.ts");
const root = path.resolve(__dirname, "..");
let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) { pass++; console.log("PASS", name); } else { fail++; console.log("FAIL", name, detail); } };
const W = (...titles) => g.cartCompatibilityWarnings(titles.map((title) => ({ title })));
const FX3 = "Sony FX3 FX 3 4K Camera Full Frame A7SIII A7S III Mirrorless Camera Video FX III";
const GM2470 = "Sony 24–70mm f/2.8 GM Zoom Lens";

// --- Cart mismatch detection ---
let w = W(FX3, "Canon RF 24-70mm f2.8 L IS USM Lens");
check("RF lens on FX3 -> hard mount mismatch", w.length === 1 && w[0].level === "mismatch" && w[0].dimension === "mount" && /cannot be mounted on your Sony FX3/.test(w[0].text), JSON.stringify(w));
w = W(FX3, "Canon EF 24-105mm 24 105 f4 Zoom Lens | Mount DSLR Lens Aputure");
check("EF lens on FX3 without adapter -> adapter tip (not a blocker)", w.length === 1 && w[0].level === "tip" && w[0].dimension === "adapter" && /EF-to-E adapter/.test(w[0].text), JSON.stringify(w));
check("EF lens + EF-to-E adapter on FX3 -> no warning", W(FX3, "Canon EF 24-105mm f4 Zoom Lens", "Metabones EF to E Mount Speed Booster Adapter").length === 0);
check("EF lens + MC-11 on FX3 -> no warning", W(FX3, "Canon EF 16-35mm f2.8 L II Wide Zoom Lens", "Sigma MC-11 Mount Converter").length === 0);
check("PL lens + PL-to-E adapter on FX3 -> no warning", W(FX3, "4x Blazar Remus 1.5x Anamorphic Cinema Prime Lens PL Camera Video", "PL to E Mount Lens Adapter | Cinema Lens Sony Camera Converter").length === 0);
w = W(FX3, "4x Blazar Remus 1.5x Anamorphic Cinema Prime Lens PL Camera Video", "PL-to-RF Mechanical Lens Adapter");
check("PL lens with the wrong (PL-to-RF) adapter on FX3 -> still an adapter tip", w.length === 1 && w[0].dimension === "adapter", JSON.stringify(w));
w = W(FX3, GM2470, "Sandisk Extreme Pro CFexpress Type B 256GB Memory Card");
check("CFexpress Type B with FX3 -> media mismatch", w.length === 1 && w[0].level === "mismatch" && w[0].dimension === "media" && /CFexpress Type A or SD/.test(w[0].text), JSON.stringify(w));
check("FX3 + Sony 24-70mm GM -> zero warnings", W(FX3, GM2470).length === 0);
check("FX3 + Type A card + V90 SD -> zero warnings", W(FX3, GM2470, "Lexar CFexpress CF Express Type A 320GB Memory Card | Reader", "256GB V90 SD Card | Camera Memory SDXC").length === 0);
w = W(FX3);
check("FX3 alone -> gentle missing-lens tip only", w.length === 1 && w[0].level === "tip" && w[0].dimension === "lens" && /aren't bringing your own/.test(w[0].text), JSON.stringify(w));
check("Lens alone (renter owns body) -> no warning", W(GM2470).length === 0);
check("Body kit with lens in title -> no missing-lens tip", W("Blackmagic BMPCC6K Pro | Nucleus Nano / 24-105mm Digital Cinema Camera SSD").length === 0);
check("Action camera alone -> no lens tip", W("GoPro Hero12 Go Pro Hero 12 5.3K Action Camera").length === 0);
check("RF lens with FX3 and Canon R5 -> native on R5, no warning", W(FX3, "Canon EOS R5 Camera Body", "Canon RF 24-70mm f2.8 L IS USM Lens").length === 0);
w = W("Canon EOS R5 Camera Body", "Lexar CFexpress Type A 160GB Memory Card", "Canon RF 50mm f1.2 L Lens");
check("CFexpress Type A on Canon R5 -> media mismatch", w.length === 1 && w[0].dimension === "media" && /CFexpress Type B or SD/.test(w[0].text), JSON.stringify(w));
check("mismatches sort before tips", (() => { const r = W(FX3, "Canon RF 24-70mm f2.8 Lens", "Canon EF 50mm f1.8 Lens"); return r.length === 2 && r[0].level === "mismatch" && r[1].level === "tip"; })());

// --- Catalogue fixture (real titles) ---
let id = 0;
const card = (title, extra = {}) => ({ _id: "l" + (++id), slug: "s" + id, title, bookable: true, marketingOnly: false, displayOnly: false, demandScore: 10, pricing: { tiers: [] }, minimumRentalDays: 1, ...extra });
const fixture = [
  card(FX3, { demandScore: 9 }), card("Sony FX3 FX 3 4K Camera Full Frame Digital Cinema Camera A7SIII Video FX III", { demandScore: 9 }),
  card("2x Sony FX3 Sony Alpha FX 3 4K Camera Full Frame A7S III Mirrorless Camera Video", { demandScore: 8 }),
  card(GM2470, { demandScore: 193 }), card("Sony 24-70mm f2.8 GM Lens | VND Filter 2470 Mirrorless Lens", { demandScore: 108 }),
  card("3x Sony 24-70 Lens 24-70mm 2470 f2.8 GM Zoom E Mount Full Frame", { demandScore: 100 }),
  card("Sony 70-200mm 70200 f2.8 GM Lens | VND Filter Mirrorless Lens", { demandScore: 33 }),
  card("Sony 16-35mm f2.8 GM G Master Wide Zoom Lens | E Mount", { demandScore: 20 }),
  card("Canon EF 24-105mm 24 105 f4 Zoom Lens | Mount DSLR Lens Aputure", { demandScore: 100 }),
  card("Canon RF 24-70mm f2.8 L IS USM Lens", { demandScore: 500 }),
  card("Lexar CFexpress CF Express Type A 320GB Memory Card | Reader DJI Gimbal Video", { demandScore: 5 }),
  card("256GB V90 SD Card | Camera Memory SDXC Storage Video", { demandScore: 5 }),
  card("Sandisk CFexpress Type B 512GB Memory Card", { demandScore: 50 }),
  card("DJI Mic Rode Wireless Pro RØDE Audio Set Lapel Mic Video", { demandScore: 30 }),
  card("4x Rode Wireless Pro Mics | Lavalier Lapel Mic Audio Microphones Video", { demandScore: 40 }),
  card("2x JBL Wireless Mic Microphone | Handheld Mic Cordless Receiver", { demandScore: 90 }),
  card("Zoom H5 H 5 Audio Field Recorder | 2x XLR 32GB SD Card Audio Recorder Monitor", { demandScore: 12 }),
  card("Sennheiser MKE600 MKE 600 Boom Shotgun Mic | Zoom H5 Recorder Video", { demandScore: 11 }),
  card("Nanlite Forza 300 LED Video Light Studio Light Aputure 300D Alternative Stand", { demandScore: 136 }),
  card("Smoke Ninja Pro Hazer Smoke Machine | Handheld Mini Fogger Aputure Nanlite", { demandScore: 400 }),
  card("DJI Ronin Gimbal | RS2 RS 2 RS3 3 Pro RS-3 RS-2 DJI Gimbal Video DJI RS3", { demandScore: 15 }),
  card("Blackmagic BMPCC6K BMPCC 6K Pro | SSD Digital Cinema Camera Sony Monitor Video", { demandScore: 16 }),
  card("Blackmagic BMPCC6K BMPCC 6K Pro | Canon Zoom Lenses Digital Cinema Camera Video", { demandScore: 40 }),
  card("Blackmagic 6K Full Frame Camera | Tripod Mirrorless Camera Sony Video Digital", { demandScore: 35 }),
  card("DZOFILM DZO Film Vespid 6x Cine Cinema Prime Lens Set Full Frame Camera Video", { demandScore: 9 }),
  card("PL-to-EF Lens Mount Adapter", { demandScore: 1 }),
  card("PL to E Mount Lens Adapter | Cinema Lens Sony Camera Converter Lens Converter", { demandScore: 1 }),
  card("Blackmagic BMPCC6K Pro | Nucleus Nano / 24-105mm Digital Cinema Camera SSD Video", { demandScore: 17 }),
  card("Tilta Shoulder Rig | Camera Support Mount Camera Rig Monitor Blackmagic", { demandScore: 3 }),
  card("Atomos Ninja V NinjaV 5 Ninja5 4K Monitor Recorder 1TB SSD Video Camera", { demandScore: 20 }),
  card("4x Blazar Remus 1.5x Anamorphic Cinema Prime Lens PL Camera Video", { demandScore: 35 }),
  card("Sony 85mm f1.4 GM Lens", { bookable: false, marketingOnly: true, demandScore: 999 }),
  card("Sony 35mm f1.4 GM Lens", { displayOnly: true, demandScore: 998 }),
  card("Sony 50mm f1.2 GM Lens", { pricing: null, demandScore: 997 }),
];
const byId = new Map(fixture.map((c) => [c._id, c]));

// --- Compatible add-ons ---
const addOns = g.compatibleAddOns(FX3, fixture, 8);
const titles = addOns.map((a) => a.card.title);
check("FX3 add-ons are all bookable listings", addOns.length > 0 && addOns.every((a) => g.bookableCandidate(a.card)), JSON.stringify(titles));
check("FX3 add-ons never include marketing-only / display-only / unpriced lenses", !titles.some((t) => /85mm|35mm f1\.4|50mm f1\.2/.test(t)));
check("FX3 add-ons never include Canon RF or EF lenses", !titles.some((t) => /canon/i.test(t)));
check("FX3 add-on lenses are native Sony E", addOns.filter((a) => a.role === "lens").every((a) => g.lensMountOf(a.card.title) === "Sony E") && addOns.some((a) => a.role === "lens"));
check("FX3 add-ons dedupe the same focal range (one 24-70mm)", titles.filter((t) => /24\s*[-–]\s*70/.test(t)).length === 1, JSON.stringify(titles));
check("FX3 add-ons skip multi-unit packs", !titles.some((t) => /^\s*\d+\s*[x×]/i.test(t)));
check("FX3 media add-ons are Type A / SD only", addOns.filter((a) => a.role === "media").every((a) => ["CFexpress Type A", "SD"].includes(g.mediaFormatOf(a.card.title))) && addOns.some((a) => a.role === "media"));
check("FX3 audio add-ons exclude handheld PA mics", addOns.some((a) => a.role === "audio") && !titles.some((t) => /jbl/i.test(t)));
check("Non-body listing gets no add-ons", g.compatibleAddOns(GM2470, fixture).length === 0);

// --- Shoot bundles ---
check("6 preset shoot bundles", g.SHOOT_BUNDLES.length === 6 && ["wedding-2cam", "interview", "run-and-gun-fx3", "audio-podcast", "ultimate-cinema", "anamorphic-cinema"].every((i) => g.SHOOT_BUNDLES.some((b) => b.id === i)));
const validLine = (l) => l && typeof l.slot === "string" && byId.get(l.card._id) === l.card && g.bookableCandidate(l.card);
for (const bundle of g.SHOOT_BUNDLES) {
  const r = g.resolveShootBundle(bundle.id, fixture);
  const ids = r.lines.map((l) => l.card._id);
  check(`${bundle.name}: every slot resolves to a real bookable listing`, r.skipped.length === 0 && r.lines.length >= bundle.slots.length && r.lines.every(validLine), JSON.stringify({ skipped: r.skipped, lines: r.lines.map((l) => l.card.title) }));
  check(`${bundle.name}: no listing reused across slots`, new Set(ids).size === ids.length);
}
const wedding = g.resolveShootBundle("wedding-2cam", fixture);
check("Wedding 2-Cam prefers the real 2x FX3 listing", /^2x Sony FX3/.test(wedding.lines[0].card.title));
check("Wedding 2-Cam falls back to two separate FX3 listings", (() => { const r = g.resolveShootBundle("wedding-2cam", fixture.filter((c) => !/^2x/.test(c.title))); const cams = r.lines.filter((l) => l.slot === "2 × Sony FX3"); return cams.length === 2 && cams[0].card._id !== cams[1].card._id; })());
check("Interview key light is a real light, never the hazer", /Forza/.test(g.resolveShootBundle("interview", fixture).lines.find((l) => l.slot === "Key light").card.title));
const cinema = g.resolveShootBundle("run-and-gun-fx3", fixture);
check("Cinema Set resolves BMPCC 6K Pro body (not a lens-included or Full Frame listing) + Vespid primes + PL-to-EF adapter", /BMPCC 6K Pro [|] SSD/.test(cinema.lines.find((l) => l.slot === "BMPCC 6K cinema body")?.card.title ?? "") && /vespid/i.test(cinema.lines.find((l) => /Vespid/.test(l.slot))?.card.title ?? "") && /^PL-to-EF/.test(cinema.lines.find((l) => /adapter/.test(l.slot))?.card.title ?? ""), JSON.stringify(cinema.lines.map((l) => l.card.title)));
check("Cinema Set loads with zero cart compatibility warnings", g.cartCompatibilityWarnings(cinema.lines.map((l) => l.card)).length === 0, JSON.stringify(g.cartCompatibilityWarnings(cinema.lines.map((l) => l.card))));
check("Cinema Set never picks a marketing-only Vespid listing", g.resolveShootBundle("run-and-gun-fx3", fixture.map((c) => /vespid/i.test(c.title) ? { ...c, marketingOnly: true, bookable: false } : c)).skipped.includes("DZOFilm Vespid cine primes"));
const boom = g.resolveShootBundle("audio-podcast", fixture);
check("Boom Mic & Lavs resolves the Sennheiser boom kit (pole + recorder) and wireless lavs", /MKE\s*600/i.test(boom.lines.find((l) => /Boom/.test(l.slot))?.card.title ?? "") && boom.lines.some((l) => /Wireless lav/.test(l.slot)) && boom.lines.length === 2, JSON.stringify(boom.lines.map((l) => l.card.title)));
const ultimate = g.resolveShootBundle("ultimate-cinema", fixture);
check("Ultimate Cinematography Set resolves BMPCC 6K Pro + Nucleus follow focus package, shoulder rig and Atomos monitor", /Nucleus/.test(ultimate.lines.find((l) => /follow focus/.test(l.slot))?.card.title ?? "") && /Shoulder Rig/.test(ultimate.lines.find((l) => /shoulder/.test(l.slot))?.card.title ?? "") && /Ninja/.test(ultimate.lines.find((l) => /monitor/.test(l.slot))?.card.title ?? ""), JSON.stringify(ultimate.lines.map((l) => l.card.title)));
const anamorphic = g.resolveShootBundle("anamorphic-cinema", fixture);
check("Anamorphic Cinema Set resolves BMPCC 6K Pro + Blazar Remus anamorphic primes + PL-to-EF adapter", /BMPCC 6K Pro [|] SSD/.test(anamorphic.lines.find((l) => l.slot === "BMPCC 6K cinema body")?.card.title ?? "") && /blazar remus/i.test(anamorphic.lines.find((l) => /anamorphic/.test(l.slot))?.card.title ?? "") && /^PL-to-EF/.test(anamorphic.lines.find((l) => /adapter/.test(l.slot))?.card.title ?? ""), JSON.stringify(anamorphic.lines.map((l) => l.card.title)));
check("PL lens on BMPCC 6K without adapter -> adapter tip, with PL-to-EF adapter -> no warning", (() => { const body = "Blackmagic BMPCC6K BMPCC 6K Pro | SSD Digital Cinema Camera Sony Monitor Video"; const lens = "4x Blazar Remus 1.5x Anamorphic Cinema Prime Lens PL Camera Video"; const tip = W(body, lens); return tip.length === 1 && tip[0].level === "tip" && tip[0].dimension === "adapter" && /PL-to-EF adapter/.test(tip[0].text) && W(body, lens, "PL-to-EF Lens Mount Adapter").length === 0; })());
for (const bundle of g.SHOOT_BUNDLES) {
  const r = g.resolveShootBundle(bundle.id, fixture);
  check(bundle.name + ": resolved kit raises zero cart compatibility warnings", g.cartCompatibilityWarnings(r.lines.map((l) => l.card)).length === 0, JSON.stringify(g.cartCompatibilityWarnings(r.lines.map((l) => l.card))));
}
{
  const ui = fs.readFileSync(path.join(root, "src/components/ShootBundles.tsx"), "utf8");
  check("shoot kits render as a horizontal snap carousel with desktop arrows and dots", /data-testid="shoot-kits-carousel"/.test(ui) && /snap-x snap-mandatory/.test(ui) && !/xl:grid-cols-4/.test(ui) && /shoot-kits-arrows/.test(ui) && /shoot-kits-dots/.test(ui) && /scrollBy/.test(ui));
}
check("Kit names reflect the variety swap", g.SHOOT_BUNDLES.find((b) => b.id === "run-and-gun-fx3").name === "Cinema Set · BMPCC + Vespid" && g.SHOOT_BUNDLES.find((b) => b.id === "audio-podcast").name === "Boom Mic & Lavs");
check("Unavailable piece is swapped for the next bookable option", (() => { const top = g.resolveShootBundle("interview", fixture).lines.find((l) => /24-70/.test(l.slot)).card; const r = g.resolveShootBundle("interview", fixture, (c) => c._id !== top._id); const next = r.lines.find((l) => /24-70/.test(l.slot)); return next && next.card._id !== top._id && g.bookableCandidate(next.card); })());
check("Slot with no stock is reported as skipped, not invented", (() => { const r = g.resolveShootBundle("run-and-gun-fx3", fixture, (c) => !/adapter/i.test(c.title)); return r.skipped.includes("PL-to-EF lens adapter") && !r.lines.some((l) => /adapter/i.test(l.card.title)); })());
check("Empty catalogue -> all slots skipped", g.resolveShootBundle("audio-podcast", []).lines.length === 0);

// --- Route + UI wiring produce valid cart lines ---
const routeSrc = fs.readFileSync(path.join(root, "src/app/api/kit-check/route.ts"), "utf8");
check("kit-check route prices lines with the site quote and carries cart fields", /quote\(card\.pricing, window\.days\)/.test(routeSrc) && ["listingId", "slug", "title", "heroImage", "start", "end", "days", "perDay", "total", "deposit"].every((f) => new RegExp("\\b" + f + "\\b").test(routeSrc)));
check("kit-check route rechecks live stock via availability.forCartLines", /api\.availability\.forCartLines/.test(routeSrc) && !/mutation|action\(/.test(routeSrc));
check("kit-check route honours listing minimum rental days", /minimumRentalDays \?\? 1\) <= win\.days/.test(routeSrc));
const cartSrc = fs.readFileSync(path.join(root, "src/app/cart/page.tsx"), "utf8");
check("cart renders the kit check directly above the checkout button", /<CartMismatchWarnings \/>\s*<div ref=\{checkoutActionRef\}/.test(cartSrc));
{
  const route = fs.readFileSync(path.join(root, "src/app/api/kit-check/route.ts"), "utf8");
  const ui = fs.readFileSync(path.join(root, "src/components/ShootBundles.tsx"), "utf8");
  check("kit-check previews every preset in one read (bundle=all)", /bundleId === "all"/.test(route) && /SHOOT_BUNDLES\.map\(\(b\) => bundlePayload/.test(route));
  check("shoot kit cards show real set photos, live daily price and stock", /bundle=all/.test(ui) && /<SmartImage/.test(ui) && /\/day/.test(ui) && /In stock/.test(ui) && /Load kit into basket/.test(ui));
}
check("home + /gear render the shoot kits", /<ShootBundles \/>/.test(fs.readFileSync(path.join(root, "src/app/page.tsx"), "utf8")) && /<ShootBundles(?: onAdded=\{cart\.open\})? \/>/.test(fs.readFileSync(path.join(root, "src/app/gear/GearCatalogueClient.tsx"), "utf8")));
check("FX3 detail renders compatible add-ons", /<CompatibleAddOns /.test(fs.readFileSync(path.join(root, "src/app/gear/[slug]/GearDetailClient.tsx"), "utf8")));

if (process.env.DBC_CATALOGUE_JSON) {
  const live = JSON.parse(fs.readFileSync(process.env.DBC_CATALOGUE_JSON, "utf8")).value;
  for (const bundle of g.SHOOT_BUNDLES) {
    const r = g.resolveShootBundle(bundle.id, live);
    check(`live catalogue: ${bundle.name} resolves fully to bookable listings`, r.skipped.length === 0 && r.lines.every((l) => g.bookableCandidate(l.card)), JSON.stringify(r.skipped));
  }
  const fx3 = live.find((c) => g.bookableCandidate(c) && /^Sony FX3/.test(c.title));
  check("live catalogue: FX3 has bookable compatible add-ons", !!fx3 && g.compatibleAddOns(fx3.title, live).length >= 4);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
