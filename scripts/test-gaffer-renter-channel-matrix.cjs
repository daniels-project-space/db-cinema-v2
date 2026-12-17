/**
 * Synthetic regression matrix for renter-facing Gaffer across chat, email and voice.
 * Each row points to an existing isolated test suite that owns the assertions.
 * These suites use fixtures/mocks; this runner never sends customer mail or calls.
 * Run with: node scripts/test-gaffer-renter-channel-matrix.cjs
 */
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const matrix = [
  // Website chat: current rental/catalogue facts and multi-turn continuity.
  ["chat", "Select the correct saved rental after a follow-up; clarify when several match", "test-gaffer-plural-rental-clarification.cjs"],
  ["chat", "Keep account, booking, item, date and payment questions inside the right renter context", "test-gaffer-booking-context.cjs"],
  ["chat", "Use current catalogue listings and avoid inventing unavailable listing facts", "test-gaffer-rental-catalogue.cjs"],
  ["chat", "Offer alternatives only with consent and report compatible equipment accurately", "test-gaffer-alternative-fit.cjs"],
  ["chat", "Ask for missing dates or quantities instead of fabricating a quote", "test-gaffer-recommendation-policy.cjs"],
  ["chat", "Present multi-item quote cards with the priced items and dates", "test-gaffer-rental-planner-cards.cjs"],
  ["chat", "Recheck extension stock and price before showing an extension offer", "test-gaffer-extension-conversation.cjs"],
  ["chat", "Bind item selection and checkout quote to the authenticated renter and exact dates", "test-gaffer-selection.cjs"],
  ["chat", "Publish renter action tiles only when the corresponding action is currently available", "test-gaffer-chat-tile-integration.cjs"],
  ["chat", "Explain verification state and recovery without claiming an unapproved booking", "test-gaffer-verification.cjs"],

  // Email: same booking/catalogue logic, thread continuity, and safe message delivery.
  ["email", "Carry the original request through multi-turn date and item clarification", "test-gaffer-email-incomplete-booking.cjs"],
  ["email", "Quote only from current stock and price facts; preserve alternatives consent", "test-gaffer-email-quotes.cjs"],
  ["email", "Retain the selected rental through an email follow-up or explicit topic switch", "test-gaffer-plural-rental-clarification.cjs"],
  ["email", "Keep the email conversation context and basket facts consistent", "test-email-followup-model-context.cjs"],
  ["email", "Render safe, clickable catalogue, chat and checkout destinations", "test-gaffer-email-mime-pipeline.cjs"],
  ["email", "Preserve Gmail reply threading without a duplicated footer", "test-gaffer-email-mime-pipeline.cjs"],
  ["email", "Avoid transferring verification or stock status from a different named rental", "test-gaffer-plural-rental-clarification.cjs"],
  ["email", "Keep replies in the renter account channel and require human review for sensitive cases", "test-gaffer-account-channel.cjs"],
  ["email", "Use the configured provider settings without exposing provider messages or secrets", "test-gaffer-provider-settings.cjs"],
  ["email", "Deliver renter notices idempotently and bind them to the intended rental recipient", "test-rental-email-delivery.cjs"],

  // Voice calls: shared Gaffer knowledge plus voice-only date, privacy and follow-up gates.
  ["call", "Use current public rental knowledge and state that staff do not set up gear", "test-gaffer-voice-prompt.cjs"],
  ["call", "Speak item names and listing details in a renter-understandable form", "test-gaffer-spoken-listings.cjs"],
  ["call", "Clarify ambiguous pickup/return dates instead of quoting the wrong window", "test-voice-date-validation.cjs"],
  ["call", "Withhold pickup address, phone and map details until the rental is eligible", "test-voice-disclosure-boundary.cjs"],
  ["call", "Do not imply a call follow-up or rental action happened when it did not", "test-voice-followup-boundary.cjs"],
  ["call", "Authorize any follow-up only to the verified caller/renter destination", "test-voice-followup-recipient-auth.cjs"],
  ["call", "Route authorized follow-up through the central sender and report delivery uncertainty", "test-voice-followup-route.cjs"],
  ["call", "Keep call leads within the correct recipient and handoff boundary", "test-voice-lead-route.cjs"],
  ["call", "Prepare a quote/cart from the saved enquiry without losing the caller's original request", "test-voice-quoted-cart.cjs"],
  ["call", "Apply recommendation policy and ask before substituting unavailable gear", "test-voice-recommendation-policy.cjs"],
];

const suites = new Map();
for (const [, , suite] of matrix) suites.set(suite, null);
let failures = 0;
for (const suite of suites.keys()) {
  const result = spawnSync(process.execPath, [path.join(__dirname, suite)], {
    cwd: path.resolve(__dirname, ".."),
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    env: process.env,
  });
  const ok = result.status === 0;
  suites.set(suite, ok);
  if (!ok) {
    failures++;
    console.error(`FAIL suite ${suite} (exit ${result.status ?? result.error?.message})`);
    if (result.stdout) process.stderr.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
  } else {
    const summary = `${result.stdout || ""}${result.stderr || ""}`.trim().split("\n").filter(Boolean).slice(-1)[0];
    console.log(`PASS suite ${suite}${summary ? ` — ${summary}` : ""}`);
  }
}

for (const channel of ["chat", "email", "call"]) {
  const rows = matrix.filter(([rowChannel]) => rowChannel === channel);
  assert.equal(rows.length, 10, `${channel} must have ten synthetic cases`);
  for (const [, description, suite] of rows) {
    if (suites.get(suite)) console.log(`PASS [${channel}] ${description}`);
    else failures++;
  }
}

if (failures) {
  console.error(`Gaffer renter channel matrix failed: ${failures} suite/case failures.`);
  process.exitCode = 1;
} else {
  console.log("PASS Gaffer renter-facing matrix: 10 chat, 10 email and 10 call scenarios; synthetic providers only, no customer messages or live calls.");
}
