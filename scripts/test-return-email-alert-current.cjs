const assert = require("node:assert/strict");
const { db, load, put } = require("./lib/rentalTestHarness.cjs");
const { currentAdminNotification } = load("convex/adminNotifications.ts");

(async () => {
  const booking = put("bookings", { status: "returned", guestEmail: "renter@example.invalid", returnStatement: { issuedAt: Date.now() }, returnStatementEmailStatus: "failed", returnStatementEmailAmbiguous: true });
  const alert = { eventKey: `statement-email:${booking._id}:uncertain`, kind: "email_failure", bookingId: booking._id, title: "Return statement delivery uncertain", body: "Check delivery.", createdAt: Date.now(), read: false };
  const ctx = { db };
  assert(await currentAdminNotification(ctx, alert), "An uncertain guest statement remains actionable");
  assert.equal(await currentAdminNotification(ctx, { ...alert, eventKey: `statement-email:${booking._id}:failed` }), null, "The definite-failure alert does not describe an uncertain send");
  const legacy = await currentAdminNotification(ctx, { ...alert, eventKey: `statement-email:${booking._id}:12345` });
  assert.equal(legacy?.title, "Return statement delivery uncertain", "Older alerts show the actual current outcome");
  const canonical = put("admin_notifications", alert);
  assert.equal(await currentAdminNotification(ctx, { ...alert, eventKey: `statement-email:${booking._id}:12345` }), null, "A current deduplicated alert supersedes older retry alerts");
  await db.delete(canonical._id);
  await db.patch(booking._id, { returnStatementEmailStatus: "sent", returnStatementEmailAmbiguous: false });
  assert.equal(await currentAdminNotification(ctx, alert), null, "A successful send suppresses an old failure in the inbox and delivery workers");
  assert(await currentAdminNotification(ctx, { ...alert, eventKey: `statement-email:${booking._id}:sent`, kind: "email_sent" }), "The successful outcome remains visible");
  await db.patch(booking._id, { returnStatementEmailStatus: "delivery_unknown", returnStatementEmailAmbiguous: true });
  assert.equal(await currentAdminNotification(ctx, alert), null, "The retry alert yields to the final delivery-unknown alert");
  assert(await currentAdminNotification(ctx, { ...alert, eventKey: `return-statement-delivery-unknown:${booking._id}` }), "The final uncertain outcome remains visible for a guest");
  await db.patch(booking._id, { status: "cancelled" });
  assert.equal(await currentAdminNotification(ctx, { ...alert, eventKey: `return-statement-delivery-unknown:${booking._id}` }), null, "A non-returned rental cannot keep a stale alert");
  console.log("PASS return statement alerts follow the current booking and delivery outcome.");
})().catch(error => { console.error(error); process.exitCode = 1; });
