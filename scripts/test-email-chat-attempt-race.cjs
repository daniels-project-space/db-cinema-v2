const assert = require("node:assert/strict");
const esbuild = require("esbuild");

const bundled = esbuild.buildSync({ entryPoints: ["src/lib/chatSendRecovery.ts"], bundle: true, platform: "node", format: "cjs", write: false });
const moduleUnderTest = { exports: {} };
new Function("module", "exports", bundled.outputFiles[0].text)(moduleUnderTest, moduleUnderTest.exports);
const { clearCompletedChatAttempt } = moduleUnderTest.exports;

const earlier = { key: "earlier" };
const current = { key: "current" };
const ref = { current: earlier };
ref.current = current;
clearCompletedChatAttempt(ref, earlier);
assert.equal(ref.current, current, "An earlier completion must not erase a newer retry key");
clearCompletedChatAttempt(ref, current);
assert.equal(ref.current, null, "A completed current attempt should be cleared");
console.log("Email chat attempt race regression passed");
