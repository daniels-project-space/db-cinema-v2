const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const landingSources = [
  "src/app/page.tsx",
  "src/components/HomeGearSearch.tsx",
];
const obsoleteNotice = /7\+ London calendar days before the first item starts: full refund or 100% credit[\s\S]*?More than 48 hours before scheduled pickup, but under 7 calendar days before the first item starts: credit only[\s\S]*?48 hours or less before scheduled pickup: no rental refund or account credit/i;

for (const file of landingSources) {
  const contents = fs.readFileSync(path.join(root, file), "utf8");
  assert.doesNotMatch(contents, obsoleteNotice, `${file} must not reintroduce the removed cancellation notice under landing search`);
}

console.log("PASS the obsolete cancellation notice is absent from the landing page and gear search component.");
