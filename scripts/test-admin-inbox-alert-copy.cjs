const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "../src/components/admin/RentalInbox.tsx"), "utf8");
const marker = "groups.map(({alert:n,ids}) => <button";
const start = source.indexOf(marker);
assert.notEqual(start, -1, "review queue renders grouped alert cards");
const end = source.indexOf("</button>)}</section>", start);
assert.notEqual(end, -1, "grouped alert card markup has a closing boundary");

const card = source.slice(start, end);
assert.match(card, /n\.title/, "alert card shows the actionable title");
assert.match(card, /admin-inbox-attention-summary/, "alert card retains its concise summary");
assert.doesNotMatch(
  card,
  /Email conversation|Rental conversation|General support|System alert · Select to mark read/,
  "alert cards do not repeat channel labels already shown by the category heading",
);

console.log("PASS admin inbox alert cards avoid repeated channel labels");
