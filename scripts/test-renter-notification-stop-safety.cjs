const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");

const source = ts.createSourceFile("RenterNotificationBell.tsx", fs.readFileSync("src/components/account/RenterNotificationBell.tsx", "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let stop, updateDevice;
function visit(node) {
  if (ts.isFunctionDeclaration(node) && node.name?.text === "stop") stop = node;
  if (ts.isFunctionDeclaration(node) && node.name?.text === "updateDevice") updateDevice = node;
  ts.forEachChild(node, visit);
}
visit(source);
assert.ok(stop, "Renter notification stop handler exists");
const text = stop.getText(source);
assert.match(text, /updateDevice\(\s*\(\)\s*=>\s*disable\(\{token,deviceId\}\)/, "Turning off notifications disables server delivery");
assert.ok(updateDevice, "Server preference operations share the bounded action handler");
const updateText = updateDevice.getText(source);
assert.match(updateText, /await withActionDeadline\(action\(\), errorMessage\)/, "The stop handler waits for the server within a bounded timeout");
assert.doesNotMatch(text + updateText, /\.unsubscribe\s*\(/, "A stale tab must not revoke another tab's shared push subscription");
assert.doesNotMatch(text + updateText, /browserSubscription\.current\s*=\s*null/, "The shared browser subscription remains reusable");
console.log("PASS renter notification stop safety: disable delivery without revoking the shared browser subscription.");
