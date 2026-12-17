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
  ["./BookingTile", `import React from "react"; export function BookingTile({booking}) { return React.createElement("article",{"data-featured-rental":booking._id,"data-featured-total":booking.total}); }`],
  ["./BookingSections", `import React from "react"; export function BookingSections() { return React.createElement("div",{"data-booking-sections":"fixture"}); }`],
  ["./AuthenticatedBookingDownload", `import React from "react"; export function AuthenticatedBookingDownload({label,bookingId}) { return React.createElement("a",{"data-invoice-booking":bookingId},label); }`],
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
  const cancelledWithReceipt = { ...booking("cancelled-with-receipt", start, end, [], 35, false), status: "cancelled", receiptAvailable: true };
  const cancelledWithoutReceipt = { ...booking("cancelled-no-receipt", start, end, [], 35, false), status: "cancelled", receiptAvailable: false };
  const pendingVerification = { ...booking("pending-verification-no-receipt", start, end, [], 35, false), status: "pending_verification", receiptAvailable: false };

  const html = renderToStaticMarkup(React.createElement(RenterOverview, {
    bookings: [first, second, reviewOnly, cancelledWithReceipt, cancelledWithoutReceipt, pendingVerification], token: "fixture-synthetic-session", historyLoading: false, unreadMessages: 0,
    onOpenChat: () => {}, onOpenCalendar: () => {},
  }));
  const rentalHistory = html.split('data-testid="renter-rental-history"')[1];
  const rowFor = bookingId => {
    const match = rentalHistory.match(new RegExp(`<tr[^>]*data-booking-id="${bookingId}"[^>]*>([\\s\\S]*?)<\\/tr>`));
    assert(match, `renter history contains original rental ${bookingId}`);
    return match[1];
  };

  const secondRow = rowFor(second._id);
  const unqualifiedRow = rowFor(reviewOnly._id);
  assert.equal((html.match(new RegExp(`data-featured-rental="${first._id}"`, "g")) ?? []).length, 1, "the featured booking renders once");
  assert.match(html, /data-featured-total="132"/, "the featured booking keeps its own paid total");
  assert.equal((rentalHistory.match(new RegExp(`data-booking-id="${first._id}"`, "g")) ?? []).length, 0, "the featured booking is not duplicated in the upcoming list");
  assert.match(secondRow, /Overlaps rental DBC-L-CAMERA above.*2 separate rentals/, "the companion booking remains visibly linked to the featured rental");
  assert.match(secondRow, /DBC-TAL-LENS/, "the current rental reference stays distinct from the featured rental");
  assert.match(secondRow, /rental=paid-rental-lens&amp;view=rental#rentals/, "details use the companion booking");
  assert.match(secondRow, /data-invoice-booking="paid-rental-lens"/, "invoice uses the companion booking");
  assert.doesNotMatch(secondRow, /Sony FX3 camera body|V-mount battery kit/, "the companion row does not merge the featured booking’s items");
  assert.match(secondRow, /Sony 24–70mm G Master lens|4×5\.65 matte box/, "the companion row lists its own equipment");
  assert.match(secondRow, /£208\.00/, "the companion row retains its own total");
  assert.equal((secondRow.match(/data-testid="rental-item-coverage-entry"/g) ?? []).length, 2, "coverage count matches the companion booking’s lines");
  assert(secondRow.includes('data-fixture-image="true"'), "coverage uses real listing image sources");
  assert.doesNotMatch(unqualifiedRow, /Overlapping dates/, "unqualified bookings remain ungrouped");
  assert.match(secondRow, /data-listing-id="lens-wide"/);
  assert.match(secondRow, /data-listing-id="lens-filter"/);
  assert.match(rowFor(cancelledWithReceipt._id), /data-invoice-booking="cancelled-with-receipt"/, "a settled cancellation links to its authorised invoice");
  assert.doesNotMatch(rowFor(cancelledWithoutReceipt._id), /data-invoice-booking=/, "a cancelled booking without authorisation has no invoice link");
  assert.doesNotMatch(rowFor(pendingVerification._id), /data-invoice-booking=/, "pending verification does not expose an invoice link");
  console.log("PASS renter overlap history: linked bookings show every own item and image while preserving booking IDs and separate totals.");
})().finally(() => fs.rmSync(temp, { recursive: true, force: true }));
