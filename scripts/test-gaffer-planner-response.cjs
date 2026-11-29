const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");
const { readPlannerResponse } = load("convex/lib/gafferRentalPlanner.ts");

(async () => {
  assert.deepEqual(await readPlannerResponse(new Response('{"generation":1}')), { generation: 1 });
  assert.equal(await readPlannerResponse(new Response("{}", { headers: { "content-length": "500001" } })), null);
  assert.equal(await readPlannerResponse(new Response("{}", { headers: { "content-length": "-1" } })), null);
  assert.equal(await readPlannerResponse(new Response("x".repeat(500_001))), null);
  assert.equal(await readPlannerResponse(new Response("{")), null);
  assert.equal(await readPlannerResponse(new Response(new Uint8Array([0xff]))), null);
  console.log("PASS planner response: declared and streamed bounds, JSON and UTF-8");
})().catch(error => { console.error(error); process.exitCode = 1; });
