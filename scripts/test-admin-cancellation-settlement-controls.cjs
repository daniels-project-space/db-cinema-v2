const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const ui = fs.readFileSync(path.join(root, "src/components/admin/RentalOrderTools.tsx"), "utf8");
const checkout = fs.readFileSync(path.join(root, "convex/checkout.ts"), "utf8");
const recovery = fs.readFileSync(path.join(root, "convex/cancellationRecovery.ts"), "utf8");

assert.match(ui, /<option value="no_refund">No refund or credit<\/option>/);
assert.match(ui, /\(adminCancelChoice==="refund"\|\|adminCancelChoice==="split"\)&&<label[^>]*>Rental payment to refund/);
assert.match(ui, /\(adminCancelChoice==="credit"\|\|adminCancelChoice==="split"\)&&<label[^>]*>New account credit/);
assert.match(ui, /No rental refund or new credit will be issued\. Captured refundable security and credit used on this rental are settled separately/);
assert.equal((ui.match(/required=\{adminCancelChoice==="split"\}/g) ?? []).length, 2,
  "split card-refund and account-credit inputs are both required before the admin can submit");
assert.match(ui, /data-testid="admin-cancellation-split-help"[^>]*>Enter both amounts\. Their combined total must fit the eligible balance\./,
  "the UI explains why a split needs two amounts before the server can freeze it");
assert.match(ui, /adminCancelChoice==="split"\s*\?\s*"Enter both the card refund and account credit below; together they cannot exceed the eligible rental balance\./,
  "split-specific guidance does not promise that either blank amount defaults to the full balance");
assert.match(checkout, /choice:v\.union\(v\.literal\("refund"\),v\.literal\("credit"\),v\.literal\("split"\),v\.literal\("no_refund"\)\)/);
assert.match(recovery, /choice:v\.union\(v\.literal\("refund"\),v\.literal\("credit"\),v\.literal\("split"\),v\.literal\("no_refund"\)\)/);
console.log("PASS admin cancellation offers an explicit no-rental-refund option without amount fields or new-credit issuance.");
