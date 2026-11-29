const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");
const { rentalAdditionResultMessage } = load("src/lib/rentalAdditionStatus.ts");
const fs = require("node:fs");
const path = require("node:path");

assert.match(rentalAdditionResultMessage({ applied: true }), /added to the rental/);
assert.match(rentalAdditionResultMessage({ awaitingAcceptance: true, url: "" }), /waiting for the renter/i);
assert.doesNotMatch(rentalAdditionResultMessage({ awaitingAcceptance: true, url: "" }), /payment link/i);
assert.match(rentalAdditionResultMessage({ url: "https://checkout.stripe.com/test" }), /payment link/i);
assert.match(rentalAdditionResultMessage({}), /not complete/i);
const toolsSource = fs.readFileSync(path.resolve(__dirname, "../src/components/admin/RentalOrderTools.tsx"), "utf8");
assert.match(toolsSource, /if \(mode === "add"\) \{[\s\S]*?setResult\(rentalAdditionResultMessage\(r\)\)/, "new item requests use the shared outcome interpretation");
assert.match(toolsSource, /async function resumeAddition\([\s\S]*?setResult\(rentalAdditionResultMessage\(result\)\)/, "resumed item requests use the same outcome interpretation");
console.log("PASS item addition status distinguishes acceptance, applied, payment and unknown results.");
