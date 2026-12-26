const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const hero = read("src/components/HeroCinematic.tsx");
const page = read("src/app/page.tsx");
const map = read("src/components/TrafalgarMap.tsx");
const social = read("shared/reviewPrize.ts");

// 1. Instagram button beside the hero reviews badge, using the repo's verified URL.
const verifiedUrl = social.match(/url: "(https:\/\/www\.instagram\.com\/[^"]+)"/)[1];
assert.equal(verifiedUrl, "https://www.instagram.com/dbcinemarentalslondon/");
assert.match(hero, /import \{ REVIEW_SOCIAL \} from "\.\.\/\.\.\/shared\/reviewPrize"/);
const row = hero.slice(hero.indexOf('data-testid="hero-review-row"'));
assert(row.length > 0 && hero.includes('data-testid="hero-review-row"'), "review row wrapper exists");
const reviewAt = row.indexOf('data-testid="hero-review-link"');
const igAt = row.indexOf('data-testid="hero-instagram-link"');
const rowEnd = row.indexOf("</div>");
assert(reviewAt > 0 && igAt > reviewAt && igAt < rowEnd, "Instagram button sits right after the reviews badge in the same row");
const ig = row.slice(igAt - 200, row.indexOf("</a>", igAt));
assert.match(ig, /href=\{REVIEW_SOCIAL\.url\}/);
assert.match(ig, /target="_blank"/);
assert.match(ig, /rel="noopener noreferrer"/);
assert.match(ig, /aria-label=\{`Follow @\$\{REVIEW_SOCIAL\.handle\} on Instagram \(opens in a new tab\)`\}/);
assert.match(ig, /hover:/, "subtle hover state");
assert.match(ig, /<svg aria-hidden="true"/);

// 2. Top Trafalgar Square tile opens the London map overlay.
assert.match(page, /import \{ TrafalgarMapCutout, TrafalgarMapTrigger \} from "@\/components\/TrafalgarMap"/);
assert.match(page, /tile\.title === "Based at Trafalgar Square" && \(\s*<TrafalgarMapTrigger>/);
assert.match(map, /^"use client";/);
assert.match(map, /export function TrafalgarMapTrigger/);
const trigger = map.slice(map.indexOf("export function TrafalgarMapTrigger"), map.indexOf("export function TrafalgarMapCutout"));
assert.match(trigger, /data-testid="trafalgar-tile-trigger"/);
assert.match(trigger, /onClick=\{show\}/);
assert.match(trigger, /aria-haspopup="dialog"/);
assert.match(trigger, /aria-label="Open a larger London map of our Trafalgar Square pickup point"/);
assert.match(trigger, /\{dialog\}/);
const dialog = map.slice(map.indexOf("function TrafalgarMapDialog"), map.indexOf("function useMapOverlay"));
assert.match(dialog, /role="dialog"/);
assert.match(dialog, /aria-modal="true"/);
assert.match(dialog, /event\.key === "Escape"\) onClose\(\)/, "Escape closes");
assert.match(dialog, /removeEventListener\("keydown", onKey\)/, "Escape listener cleaned up");
assert.match(dialog, /data-testid="trafalgar-map-overlay"[\s\S]*?onClick=\{onClose\}/, "backdrop click closes");
assert.match(dialog, /event\.stopPropagation\(\)/, "clicks inside the card do not close");
assert.match(dialog, /data-testid="trafalgar-map-close"[\s\S]*?onClick=\{onClose\}[\s\S]*?aria-label="Close map"/);
assert.match(dialog, /createPortal\(/);
assert.match(dialog, /src=\{TRAFALGAR_MAP_EMBED_URL\}/);
assert.match(dialog, /<OpenInMapsLink \/>/);
assert.match(dialog, /TRAFALGAR_TUBE_STATIONS\.join/);
for (const station of ["Charing Cross", "Leicester Square", "Embankment"]) assert(map.includes(`"${station}"`), station);
assert.match(map, /TRAFALGAR_ADDRESS = "Trafalgar Square, London WC2N 5DN"/);
assert.match(map, /TRAFALGAR_MAP_EMBED_URL = `https:\/\/www\.google\.com\/maps\?q=\$\{query\}&z=16&output=embed`/);
assert.match(map, /TRAFALGAR_MAP_OPEN_URL = `https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=\$\{query\}`/);
const openLink = map.slice(map.indexOf("function OpenInMapsLink"), map.indexOf("function TrafalgarMapDialog"));
assert.match(openLink, /href=\{TRAFALGAR_MAP_OPEN_URL\}/);
assert.match(openLink, /target="_blank"/);
assert.match(openLink, /rel="noopener noreferrer"/);
assert.equal(encodeURIComponent("Trafalgar Square, London WC2N 5DN"), "Trafalgar%20Square%2C%20London%20WC2N%205DN");

// 3. Bottom lazy map cutout.
const cutoutAt = page.indexOf("<TrafalgarMapCutout />");
assert(cutoutAt > page.indexOf("<HyggloProfileTile") && cutoutAt < page.indexOf("<HomeClosingAperture />"), "cutout sits near the bottom of the landing page");
const cutout = map.slice(map.indexOf("export function TrafalgarMapCutout"));
assert.match(cutout, /data-testid="trafalgar-map-cutout"/);
assert.match(cutout, /<iframe[\s\S]*?src=\{TRAFALGAR_MAP_EMBED_URL\}[\s\S]*?loading="lazy"/);
assert.match(cutout, /title="Map of Trafalgar Square pickup area, London WC2N"/);
assert.match(cutout, /HOURS_SENTENCE/);
assert.match(cutout, /TRAFALGAR_ADDRESS/);
assert.match(cutout, /data-testid="trafalgar-cutout-expand"[\s\S]*?onClick=\{show\}/);
assert.match(cutout, /<OpenInMapsLink \/>/);
assert.match(cutout, /\{dialog\}/);
assert.equal((map.match(/loading="lazy"/g) || []).length, 2, "every map iframe is lazy");

// CSP allows Google Maps frames.
const { securityHeaders } = require("../shared/securityHeaders.cjs");
const csp = securityHeaders.find((h) => h.key === "Content-Security-Policy").value;
assert.match(csp, /frame-src [^;]*https:/);

console.log("DCW-22 Instagram + Trafalgar maps checks passed");
