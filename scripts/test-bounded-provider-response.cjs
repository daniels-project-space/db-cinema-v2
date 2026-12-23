const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");
const { boundedResponseText } = load("convex/lib/boundedResponseText.ts");
const encoder = new TextEncoder();

function streamed(chunks, headers = {}, cancel = () => {}) {
  let index = 0;
  return new Response(new ReadableStream({
    pull(controller) {
      if (index === chunks.length) controller.close();
      else controller.enqueue(typeof chunks[index] === "string" ? encoder.encode(chunks[index++]) : chunks[index++]);
    },
    cancel,
  }), { headers });
}

(async () => {
  assert.equal(await boundedResponseText(streamed(["a", "£", "b"]), 4), "a£b");
  await assert.rejects(boundedResponseText(streamed(["a", "£", "b"]), 3), /Invalid provider response/);
  let cancelled = false;
  await assert.rejects(boundedResponseText(streamed(["1234", "5678"], { "content-length": "2" }, () => { cancelled = true; }), 3), /Invalid provider response/);
  assert.equal(cancelled, true, "oversized streams are cancelled even with a false length");
  for (const length of ["999", "-1", "invalid"]) {
    await assert.rejects(boundedResponseText(streamed(["ok"], { "content-length": length }), 10), /Invalid provider response/);
  }
  await assert.rejects(boundedResponseText(streamed([new Uint8Array([0xff])]), 10));
  await assert.rejects(boundedResponseText(new Response(null), 10), /Invalid provider response/);
  await assert.rejects(boundedResponseText(streamed(["ok"]), 0), /Invalid provider response/);
  console.log("PASS bounded provider response bytes, cancellation, headers and UTF-8.");
})().catch(error => { console.error(error); process.exitCode = 1; });
