const assert = require("node:assert/strict");
const { load, setMock } = require("./lib/rentalTestHarness.cjs");

let received;
setMock("@/lib/gaffer", { handleChat: async (body, context) => {
  received = { body, context };
  return { enquiry: { stockVerified: true }, cards: [] };
} });
const { POST } = load("src/app/api/internal/gaffer-rental-planner/route.ts");
const secret = "synthetic-planner-secret-not-for-production";
const request = (authorization, body) => new Request("https://example.invalid/api/internal/gaffer-rental-planner", { method: "POST", headers: { authorization }, body: JSON.stringify(body) });
const payload = { bookingId: "owned-booking", status: "confirmed", generation: 2, lines: [{ listingId: "camera", title: "Camera", qty: 2, start: 1900000000000, end: 1900086400000, pickupTime: "10:00", returnTime: "18:00" }], messages: [{ sender: "renter", text: "Please suggest an alternative" }] };

(async () => {
  process.env.GAFFER_RENTAL_PLANNER_SECRET = secret;
  assert.equal((await POST(request("Bearer wrong", payload))).status, 401);
  assert.equal((await POST(request(`Bearer ${secret}`, { ...payload, customerEmail: "private@example.invalid" }))).status, 400);
  assert.equal((await POST(request(`Bearer ${secret}`, { ...payload, lines: [{ ...payload.lines[0], qty: 0 }] }))).status, 400);
  const oversized = new Request("https://example.invalid/api/internal/gaffer-rental-planner", { method: "POST", headers: { authorization: `Bearer ${secret}` }, body: "x".repeat(500_001) });
  assert.equal(oversized.headers.get("content-length"), null);
  assert.equal((await POST(oversized)).status, 413, "streamed bodies without Content-Length remain bounded");
  const response = await POST(request(`Bearer ${secret}`, payload));
  assert.equal(response.status, 200);
  assert.equal(received.body.channel, "rental-planner");
  assert.equal(received.context.booking.lineItems[0].qty, 2);
  assert.equal((await response.json()).generation, 2);
  delete process.env.GAFFER_RENTAL_PLANNER_SECRET;
  assert.equal((await POST(request(`Bearer ${secret}`, payload))).status, 401);
  console.log("PASS planner service boundary: authentication, minimal schema and scoped data");
})().catch(error => { console.error(error); process.exitCode = 1; });
