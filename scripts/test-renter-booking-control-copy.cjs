const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "../src/components/account/BookingTile.tsx"), "utf8");
assert.match(source, /<button onClick=\{chat\}[^\n]*>Open rental chat<\/button>/);
assert.match(source, /<summary[^>]*>View rental details and options<\/summary>/);
assert.match(source, /onClick=\{abort\}[^\n]*Cancel unpaid checkout/);
assert.doesNotMatch(source, /Conversation ↗|Open conversation|Rental details &amp; actions/);
console.log("Renter booking controls describe the destination and unpaid cancellation.");
