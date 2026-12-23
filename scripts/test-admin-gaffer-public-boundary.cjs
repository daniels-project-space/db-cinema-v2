const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

const adminAnswer = read("convex/adminGaffer.ts");
const rentalChat = read("convex/rentalChat.ts");
const publicGaffer = read("convex/gaffer.ts");
const adminPage = read("src/app/admin/page.tsx");
const publicChat = read("src/components/gaffer/AskGaffer.tsx");

assert.match(adminAnswer, /export const answer\s*=\s*action\(/);
assert.match(adminAnswer, /ctx\.runQuery\(internal\.rentalChat\.ownerDraftContext/,
  "The public action authenticates and binds the selected account/rental before reading facts");
assert.ok(
  adminAnswer.indexOf("internal.rentalChat.ownerDraftContext") < adminAnswer.indexOf("internal.chat._gafferContext"),
  "No rental facts may be loaded before the admin-selected rental is authorized",
);
assert.match(rentalChat, /export const ownerDraftContext\s*=\s*internalQuery\(/);
assert.match(rentalChat, /if \(!await ownerCustomerReadAuthorized\(ctx, token\)\) throw Error\("unauthorized"\)/);
assert.match(rentalChat, /async function ownerCustomerReadAuthorized[\s\S]*?return checkAdminToken\(token\)/);

for (const relative of [
  "convex/adminGafferDirectory.ts",
  "convex/adminGafferRequests.ts",
  "convex/adminGafferPayment.ts",
  "convex/adminGafferArchive.ts",
  "convex/adminGafferHistory.ts",
  "convex/adminGafferScope.ts",
]) {
  const source = read(relative);
  assert.match(source, /internalQuery/ , `${relative} must remain internal-only`);
  const publicExports = [...source.matchAll(/export const (\w+)\s*=\s*(?:query|mutation|action)\(/g)].map(match => match[1]);
  if (relative === "convex/adminGafferScope.ts") {
    assert.deepEqual(publicExports, ["awaitingVerificationGlobal"], "Only the guarded admin verification directory may be public");
    const directory = source.slice(source.indexOf("export const awaitingVerificationGlobal"));
    assert.match(directory, /await assertCustomerReadSession\(ctx, token\)/);
    assert.match(directory, /await assertAdminScopeSession\(ctx, token, "rentals:read"\)/);
    assert.match(directory, /await assertAdminScopeSession\(ctx, token, "verification:read"\)/);
    assert.match(directory, /else if \(!checkAdminToken\(token\)\) throw Error\("unauthorized"\)/);
    assert.ok(directory.indexOf('"verification:read"') < directory.indexOf("return pendingVerificationDirectory(ctx)"), "Directory data is read only after authorization");
  } else {
    assert.deepEqual(publicExports, [], `${relative} must not expose customer or verification records as a public endpoint`);
  }
}
assert.match(read("convex/adminGafferDirectory.ts"), /export const lookup\s*=\s*internalQuery\(/,
  "Cross-customer lookup must stay behind the internal, admin-scoped directory reader");

assert.match(adminPage, /api\.bookings\.adminAuthorized/);
assert.match(adminPage, /if \(authed !== true\)/,
  "The admin shell waits for the server authorization result before mounting admin panels");
assert.doesNotMatch(publicChat, /adminGaffer|adminGafferDirectory|verification_archives/,
  "Renter-facing Gaffer has no direct reference to the admin assistant or private archive reader");
assert.doesNotMatch(publicGaffer, /adminGafferDirectory|adminGafferRequests|adminGafferArchive/,
  "Public Gaffer does not import admin customer/verification live-data tools");

function walk(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(full) : /\.(?:ts|tsx|js|jsx)$/.test(entry.name) ? [full] : [];
  });
}
const importerPaths = walk(path.join(root, "src")).filter(file =>
  /import\s*\{[^}]*\bAdminGaffer\b[^}]*\}\s*from/.test(fs.readFileSync(file, "utf8")));
assert.ok(importerPaths.length > 0, "Admin Gaffer must remain mounted in authenticated admin UI");
assert.ok(importerPaths.every(file => file.includes(`${path.sep}components${path.sep}admin${path.sep}`)),
  "Admin Gaffer must not be imported by public pages or renter chat components");

console.log("PASS Gaffer admin boundary: authenticated selected-rental entry, internal-only private readers, no public-chat import path, and admin-shell gate.");
