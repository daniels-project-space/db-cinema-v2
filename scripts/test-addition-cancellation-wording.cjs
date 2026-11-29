const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const component = fs.readFileSync(path.join(root, "src/components/admin/RentalOrderTools.tsx"), "utf8");
const handler = component.slice(component.indexOf("  async function withdrawAddition("), component.indexOf("  async function recoverAddition("));
assert.match(handler, /addition\.draftReplacement[\s\S]*entire unpaid booking[\s\S]*associated subscription/);
assert.match(handler, /expires any payment link[\s\S]*refund a payment already taken/);
assert.ok(handler.indexOf("if (!window.confirm(warning)) return;") < handler.indexOf("await withdraw("), "a declined confirmation must not call the cancellation action");
assert.match(handler, /result\.outcome === "needs_review" \? "Cancellation requested\. The refund needs attention/);
assert.match(handler, /result\.outcome === "pending" \? "Cancellation requested\. The refund is processing/);
assert.match(handler, /result\.outcome === "refunded" \? "Item proposal closed\. Stripe confirmed the refund/);
assert.match(handler, /result\.outcome === "closed" \? "Item proposal closed\. Check the booking status, payment history and account credit/);
assert.match(handler, /Could not confirm the cancellation outcome/);
assert.match(handler, /The cancellation outcome is unknown\. Check the existing proposal and payment status/);
assert.match(component, /onClick=\{\(\) => withdrawAddition\(r\)\}/);
assert.match(component, /r\.draftReplacement \? "Cancel proposal and check booking"/);

const state = fs.readFileSync(path.join(root, "convex/rentalAdditionState.ts"), "utf8");
assert.match(state, /r\.draftReplacement && !preserveBooking && b\.status === "pending_payment"[\s\S]*?status: "cancelled"/);
console.log("Item proposal cancellation warns about the full draft booking and payment consequences.");
