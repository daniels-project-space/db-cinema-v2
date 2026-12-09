const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const esbuild = require("esbuild");

const root = path.resolve(__dirname, "..");
const temp = fs.mkdtempSync(path.join(root, ".tmp-renter-overlap-render-"));
const stubs = new Map([
  ["next/link", `import React from "react"; export default function Link({href,children,...props}) { return React.createElement("a",{href,...props},children); }`],
  ["next/navigation", `export function useSearchParams() { return new URLSearchParams(); }`],
  ["./BookingTile", `import React from "react"; export function BookingTile({booking}) { return React.createElement("article",{"data-featured-rental":booking._id}); }`],
  ["./BookingSections", `import React from "react"; export function BookingSections() { return React.createElement("div",{"data-booking-sections":"fixture"}); }`],
  ["./AuthenticatedBookingDownload", `import React from "react"; export function AuthenticatedBookingDownload({label}) { return React.createElement("a",null,label); }`],
  ["@/components/SmartImage", `import React from "react"; export function SmartImage({src,alt="",className=""}) { return React.createElement("img",{src:src??undefined,alt,className,"data-fixture-image":"true"}); }`],
  ["@/lib/pricing", `export function formatGbp(value) { return new Intl.NumberFormat("en-GB",{style:"currency",currency:"GBP"}).format(value); }`],
  ["@/lib/rentalPresentation", `export function rentalTitle(value) { return value; }`],
  ["../../../shared/rentalReadiness", `export function rentalStageLabel(booking) { return booking.status === "active" ? "On hire" : "Verification approved"; }`],
]);

function line(listingId, title, start, end, qty, image) {
  return { listingId, title, start, end, qty, lineTotal: 40 * qty, pickupTime: "10:00", returnTime: "16:00", slug: null, heroImage: image, imageSources: [], category: "camera" };
}
function booking(id, start, end, items, total, eligible = true) {
  return {
    _id: id, status: "confirmed", lineItems: items, total, subtotal: total, depositAmount: 0,
    currency: "GBP", fulfilment: "pickup", address: null, pickupTime: "10:00", returnTime: "16:00",
    idVerifyStatus: "verified", overlapDisplayEligible: eligible, reviewed: false, firstSlug: null,
    start, end, at: start,
  };
}

(async () => {
  const built = await esbuild.build({
    entryPoints: [path.join(root, "src/components/account/RenterOverview.tsx")],
    bundle: true, write: false, platform: "node", format: "cjs", jsx: "automatic",
    external: ["react", "react-dom/server", "react/jsx-runtime"],
    plugins: [{
      name: "renter-overlap-ui-fixtures",
      setup(build) {
        build.onResolve({ filter: /.*/ }, args => {
          if (stubs.has(args.path)) return { path: args.path, namespace: "renter-fixture" };
          if (args.path === "@/lib/bookingDisplay") return { path: path.join(root, "src/lib/bookingDisplay.ts") };
          if (args.path.endsWith("RenterOverview.module.css")) return { path: args.path, namespace: "renter-css" };
          return undefined;
        });
        build.onLoad({ filter: /.*/, namespace: "renter-fixture" }, args => ({ contents: stubs.get(args.path), loader: "tsx" }));
        build.onLoad({ filter: /.*/, namespace: "renter-css" }, () => ({ contents: `export default new Proxy({}, {get:(_,key)=>String(key)});`, loader: "js" }));
      },
    }],
  });
  const bundlePath = path.join(temp, "renter-overview.cjs");
  fs.writeFileSync(bundlePath, built.outputFiles[0].contents);
  const { RenterOverview } = require(bundlePath);

  const day = 86_400_000;
  const start = Date.UTC(2027, 0, 20);
  const end = start + day;
  const first = booking("paid-rental-camera", start, end, [
    line("camera-body", "Sony FX3 camera body", start, end, 1, "/fixtures/fx3.webp"),
    line("camera-battery", "V-mount battery kit", start, end, 2, "/fixtures/vmount.webp"),
  ], 132);
  const second = booking("paid-rental-lens", start + 2 * 60 * 60 * 1000, end, [
    line("lens-wide", "Sony 24–70mm G Master lens", start + 2 * 60 * 60 * 1000, end, 1, "/fixtures/lens.webp"),
    line("lens-filter", "4×5.65 matte box", start + 2 * 60 * 60 * 1000, end, 1, "/fixtures/matte-box.webp"),
  ], 208);
  const reviewOnly = booking("unqualified-rental", start, end, [
    line("unqualified-kit", "Unverified overlapping kit", start, end, 1, "/fixtures/unverified.webp"),
  ], 80, false);

  const html = renderToStaticMarkup(React.createElement(RenterOverview, {
    bookings: [first, second, reviewOnly], token: "preview", historyLoading: false, unreadMessages: 0,
    onOpenChat: () => {}, onOpenCalendar: () => {},
  }));
  const rentalHistory = html.split('data-testid="renter-rental-history"')[1];
  const rowFor = bookingId => {
    const match = rentalHistory.match(new RegExp(`<tr[^>]*data-booking-id="${bookingId}"[^>]*>([\\s\\S]*?)<\\/tr>`));
    assert(match, `renter history contains original rental ${bookingId}`);
    return match[1];
  };

  const firstRow = rowFor(first._id);
  const secondRow = rowFor(second._id);
  const unqualifiedRow = rowFor(reviewOnly._id);
  assert.match(firstRow, /Overlapping dates · 2 separate rentals/, "eligible bookings are linked visually as separate rentals");
  assert.doesNotMatch(secondRow, /Overlapping dates/, "group heading appears once, not as a merged rental");
  for (const [row, expectedTitles, forbiddenTitle, expectedTotal] of [
    [firstRow, ["Sony FX3 camera body", "V-mount battery kit"], "Sony 24–70mm G Master lens", "£132.00"],
    [secondRow, ["Sony 24–70mm G Master lens", "4×5.65 matte box"], "Sony FX3 camera body", "£208.00"],
  ]) {
    for (const title of expectedTitles) assert(row.includes(title), `each booking exposes all of its own items: ${title}`);
    assert(!row.includes(forbiddenTitle), "item coverage does not bleed across independent bookings");
    assert(row.includes(expectedTotal), "each booking keeps its own total");
    assert.equal((row.match(/data-testid="rental-item-coverage-entry"/g) ?? []).length, 2, "coverage count matches that booking’s line items");
    assert(row.includes('data-fixture-image="true"'), "coverage uses each line’s real listing image source");
  }
  assert.doesNotMatch(unqualifiedRow, /Overlapping dates/, "unqualified bookings remain ungrouped");
  assert.match(firstRow, /data-listing-id="camera-body"/);
  assert.match(firstRow, /data-listing-id="camera-battery"/);
  assert.match(secondRow, /data-listing-id="lens-wide"/);
  assert.match(secondRow, /data-listing-id="lens-filter"/);
  console.log("PASS renter overlap history: linked bookings show every own item and image while preserving booking IDs and separate totals.");
})().finally(() => fs.rmSync(temp, { recursive: true, force: true }));
