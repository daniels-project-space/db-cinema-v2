const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");
const { newTextOnly, plainBody } = load("src/lib/inboundEmail.ts");

assert.equal(newTextOnly("Yes, Friday works.\n\nOn Mon, 2 Nov 2026 at 10:00, Gaffer wrote:\n> Earlier question"), "Yes, Friday works.");
assert.equal(newTextOnly("Yes, Friday works.\n\nOn Mon, 2 Nov 2026 at 10:00,\nGaffer <info@example.invalid> wrote:\nEarlier question"), "Yes, Friday works.");
assert.equal(newTextOnly("Yes, Friday works.\n\nFrom: Gaffer <info@example.invalid>\nSent: Monday 10:00\nTo: Renter <renter@example.invalid>\nSubject: Camera\nEarlier question"), "Yes, Friday works.");
assert.equal(newTextOnly("Ja, Freitag passt.\n\nAm Montag schrieb Gaffer:\nFrühere Frage"), "Ja, Freitag passt.");
assert.equal(newTextOnly("From: London\nTo: Brighton\nPlease quote delivery."), "From: London\nTo: Brighton\nPlease quote delivery.", "A customer's own route is not treated as quoted email headers");
assert.equal(newTextOnly("Please use my previous details.\n> earlier quote"), "Please use my previous details.");
assert.equal(plainBody({ text: "  \n", TextBody: "Friday works" }), "Friday works", "Empty provider aliases must not mask a populated plain-text field");
assert.equal(plainBody({ text: { invalid: true }, plain: "Please extend my rental" }), "Please extend my rental", "Non-string provider fields must not mask usable text");
assert.equal(plainBody({ text: "  ", TextBody: null }), "", "Whitespace-only plain text must allow the route's HTML fallback");
console.log("PASS inbound email quote boundaries: Gmail, wrapped replies, Outlook, German replies and genuine route text.");
