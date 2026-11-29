const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");
const { alternativeLensMountFit } = load("shared/gafferAlternativeFit.ts");

assert.equal(alternativeLensMountFit("FE", ["Sony E"]), "native");
assert.equal(alternativeLensMountFit("EF", ["E"]), "adapter");
assert.equal(alternativeLensMountFit("RF", ["E"]), "incompatible");
assert.equal(alternativeLensMountFit(undefined, ["E"]), "unknown");
assert.equal(alternativeLensMountFit("any", ["E"]), "unknown");
assert.equal(alternativeLensMountFit("E", ["any"]), "unknown");
assert.equal(alternativeLensMountFit("E", []), "unknown");
assert.equal(alternativeLensMountFit("E", ["E", "RF"], true), "incompatible");
assert.equal(alternativeLensMountFit("E", ["E", "any"], true), "unknown");
assert.equal(alternativeLensMountFit("E/RF", ["E", "RF"], true), "native");
assert.equal(alternativeLensMountFit("EF/E", ["E", "RF"], true), "adapter");
assert.equal(alternativeLensMountFit("E", ["E", "RF"]), "native", "alternative mounts of the original lens are options rather than multiple camera requirements");
console.log("Gaffer alternative mount fit tests passed");
