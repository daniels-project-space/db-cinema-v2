const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { load } = require("./lib/rentalTestHarness.cjs");

const { adminPushPresentation, adminNotificationCategory } = load("shared/adminNotificationPresentation.ts");

assert.deepEqual(adminPushPresentation({ kind: "checkout_failure", title: "Equipment refund failed" }), {
  notice: "rental_attention",
  title: "Equipment refund failed",
}, "a specific operational alert keeps its server-authored title");
for (const title of ["Rental Manager sync is delayed", "Rental Manager sync needs attention"]) {
  assert.deepEqual(adminPushPresentation({ kind: "checkout_failure", title }), {
    notice: "rental_attention",
    title,
  }, "known Rental Manager sync states stay actionable on the lock screen");
}
assert.deepEqual(adminPushPresentation({ kind: "booking_paid", title: "Booking payment received" }), {
  notice: "payment_received",
  title: "Booking payment received",
}, "routine payment updates keep their meaningful title too");
assert.deepEqual(adminPushPresentation({ kind: "email_failure", title: "Reply failed for renter@example.com" }), {
  notice: "email_attention",
}, "an email address is not exposed on the device lock screen");
assert.deepEqual(adminPushPresentation({ kind: "checkout_failure", title: "Refund failed: pi_1234567890123456" }), {
  notice: "rental_attention",
}, "payment references are not exposed on the device lock screen");
for (const title of ["Possible match to a rental case", "Renter has a previous rental case", "Case identity needs review"]) {
  assert.deepEqual(adminPushPresentation({ kind: "identity_match", title }), { notice: "case_history" }, "linked-case alerts point to case history instead of generic verification");
}

const listeners = new Map();
let shown;
const self = {
  addEventListener(type, listener) { listeners.set(type, listener); },
  clients: { claim: async () => {}, matchAll: async () => [], openWindow: async () => null },
  location: { origin: "https://dbcinemarentals.com" },
  registration: { showNotification: async (title, options) => { shown = { title, options }; } },
  skipWaiting: async () => {},
};
const worker = fs.readFileSync(path.join(__dirname, "../public/admin-notifications-sw.js"), "utf8");
vm.runInNewContext(worker, { self, URL, Promise });

async function dispatch(payload) {
  let pending;
  listeners.get("push")({
    data: { json: () => payload },
    waitUntil(value) { pending = value; },
  });
  await pending;
  return shown;
}

(async () => {
  const specific = await dispatch({ notice: "rental_attention", title: "Equipment refund failed" });
  assert.equal(specific.title, "Equipment refund failed", "service worker presents the specific alert title");
  assert.equal(specific.options.body, "Open the rental to review the failed refund and next step.", "safe action guidance remains on the lock screen");

  const delayedSync = await dispatch({ notice: "rental_attention", title: "Rental Manager sync is delayed" });
  assert.equal(delayedSync.title, "Rental Manager sync is delayed");
  assert.equal(delayedSync.options.body, "Automatic retries continue. Open the rental to check the latest sync status.");

  const syncAttention = await dispatch({ notice: "rental_attention", title: "Rental Manager sync needs attention" });
  assert.equal(syncAttention.title, "Rental Manager sync needs attention");
  assert.equal(syncAttention.options.body, "Open the rental and retry or reconcile the latest update.");

  const reminderCases = [
    ["rental-chat-reminder-incomplete:booking-fixture:test", "Rental reminders need details", "reminder_details", "Check the kit and the pickup and return times."],
    ["rental-chat-reminder-failed:reminder-fixture", "Pickup reminder needs attention", "reminder_chat", "Open the rental chat to follow up with the renter."],
    ["rental-chat-reminder-failed:reminder-fixture", "Mid-rental check-in needs attention", "reminder_chat", "Open the rental chat to follow up with the renter."],
    ["rental-reminder-email-queue-failed:booking-fixture:return_reminder:2030-01-03", "Return email reminder needs attention", "reminder_email", "Open the rental to check handover details before following up."],
  ];
  for (const [eventKey, title, notice, body] of reminderCases) {
    const payload = adminPushPresentation({ kind: "reminder_failure", title, eventKey });
    assert.equal(payload.notice, notice);
    const delivered = await dispatch(payload);
    assert.deepEqual([delivered.title, delivered.options.body], [title, body]);
  }
  const privateReminder = adminPushPresentation({ kind: "reminder_failure", title: "Pickup reminder failed for renter@example.invalid", eventKey: "rental-chat-reminder-failed:reminder-fixture" });
  assert.deepEqual(privateReminder, { notice: "reminder_chat" });
  assert.equal((await dispatch(privateReminder)).title, "Rental chat reminder failed");

  const checkoutCases = [
    ["checkout_failure", "checkout-session-failed:fixture", "checkout_open_failed", "Checkout could not open"],
    ["checkout_failure", "checkout-session-failures:123", "checkout_multiple_failures", "Multiple checkouts could not open"],
    ["checkout_failure", "saved-card-recovery:fixture", "saved_card_setup", "Saved card needs checking"],
    ["verification_failure", "paid-confirmation-failed:fixture", "paid_confirmation", "Paid rental still unconfirmed"],
  ];
  for (const [kind, eventKey, notice, title] of checkoutCases) {
    const payload = adminPushPresentation({ kind, title: "Private renter@example.invalid details", eventKey });
    assert.deepEqual(payload, { notice });
    assert.equal((await dispatch(payload)).title, title);
    assert.equal(adminNotificationCategory(kind, eventKey, title), "Bookings & payments");
  }
  assert.equal(adminPushPresentation({ kind: "verification_failure", eventKey: "paid-confirmation-failed:fixture", title: "Paid booking availability needs attention" }).notice, "rental_attention", "Stock exceptions still use availability guidance");

  for (const source of ["deposit-refund", "captured-hold-return-refund"]) {
    for (const [status, notice, title, body] of [
      ["awaiting_approval", "return_refund_approval", "Return refund awaits approval", "Open the rental’s refund status to review it in Stripe."],
      ["failed", "return_refund_failed", "Return refund failed", "Check the original payment and refund in Stripe before retrying."],
    ]) {
      const payload = adminPushPresentation({kind:"deposit_refund_failure",eventKey:`${source}-${status}:rental-fixture:re_PRIVATE`,title:"Private £100 refund for renter@example.invalid"});
      assert.deepEqual(payload,{notice});
      const delivered = await dispatch(payload);
      assert.deepEqual([delivered.title, delivered.options.body],[title,body]);
    }
  }
  assert.deepEqual(adminPushPresentation({kind:"deposit_refund_failure",eventKey:"deposit-refund-failed:rental-fixture"}),
    {notice:"refund_attention"},"Incomplete legacy refund events retain the generic fallback");

  const caseHistory = await dispatch({ notice: "case_history" });
  assert.equal(caseHistory.title, "Rental case history needs review");
  assert.equal(caseHistory.options.body, "Open the linked rental and compare the customer’s case history. No booking is blocked automatically.");

  const fallback = await dispatch({ notice: "rental_attention" });
  assert.equal(fallback.title, "Rental needs attention", "legacy push payloads retain a safe category fallback");
  assert.equal(fallback.options.body, "Open the rental to see the blocked step and next action.");
  console.log("PASS admin push notifications retain concise event titles and hide sensitive references.");
})().catch(error => { console.error(error); process.exitCode = 1; });
