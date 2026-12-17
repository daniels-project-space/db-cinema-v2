/* Real local workerd + isolated HTTP fixture. Never points at a customer backend. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const net = require("node:net");
const crypto = require("node:crypto");
const path = require("node:path");
const { spawn, execFileSync } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");

const root = path.resolve(__dirname, "..");
const events = [];
let catalogRevision = `synthetic-cache-${crypto.randomBytes(12).toString("hex")}-a`;
let catalogTitle = "Synthetic cache camera Alpha";
const fixture = http.createServer((req, res) => {
  if (req.method !== "POST" || !["/api/mutation", "/api/query"].includes(req.url)) { res.writeHead(404); return res.end(); }
  let body = "";
  req.on("data", chunk => { body += chunk; });
  req.on("end", () => {
    try {
      const input = JSON.parse(body);
      events.push({ path: req.url, function: input.path });
      res.writeHead(200, { "content-type": "application/json" });
      let value = input.path === "rateLimit:hit"
        ? { allowed: true, retryAfterMs: 0 }
        : { accepted: true, capability: "fixture-only" };
      if (input.path === "catalog:publicRevision") value = catalogRevision;
      if (input.path === "catalog:discovery") value = { page: [{ slug: "synthetic-cache-camera", title: catalogTitle, category: "Camera", image: null, lastModified: 1800000000000 }], isDone: true, continueCursor: "" };
      if (input.path === "bookings:invoiceData") value = input.args?.bookingId === "fixture-booking" && input.args?.token === "synthetic-invoice-owner" ? {
        number: "FIXTURE-001", issuedAt: 1800000000000, status: "paid", customerName: "Synthetic Renter", email: "renter@example.invalid",
        fulfilment: "delivery", address: "1 Test Street, London", currency: "GBP", lineItems: [{ title: "Synthetic camera", start: 1800000000000, end: 1800086400000, qty: 1, lineTotal: 50 }],
        subtotal: 50, discount: 0, deliveryFee: 0, creditApplied: 0, depositAmount: 0, total: 50, promoCode: null,
        assessmentClaims: [{ id: "fixture-assessment", kind: "damage", reason: "Synthetic damage", amount: 10, paid: 0, refunded: 0 }],
        returnStatement: { number: "FIXTURE-RETURN", issuedAt: 1800000000000, actualReturnedAt: 1800086400000, customerEmail: "renter@example.invalid", lineItems: [{ title: "Synthetic camera", start: 1800000000000, end: 1800086400000, qty: 1, lineTotal: 50 }], subtotal: 50, discount: 0, deliveryFee: 0, creditApplied: 0, checkoutPaid: 50, securityPaid: 0, securityRefunded: 0, damageTotal: 0, damageFromHold: 0, lateAssessed: 0, lateWaived: 0, lateBreakdown: [] },
      } : null;
      if (input.path === "accountCredits:statement") {
        const args = Array.isArray(input.args) ? input.args[0] : input.args;
        value = args?.token === "synthetic-credit-owner" && args?.creditId === "fixture-credit" ? { number: "FIXTURE-CREDIT", name: "Synthetic Renter", email: "renter@example.invalid", amount: 10, currency: "GBP", issuedAt: 1800000000000, expiresAt: 1830000000000, reason: "Synthetic credit", bookingId: null } : null;
      }
      const args = Array.isArray(input.args) ? input.args[0] : input.args;
      if (input.path === "priceAdjustmentInvoice:priceAdjustmentInvoiceData") value = args?.token === "synthetic-invoice-owner" && args?.adjustmentId === "fixture-adjustment" ? { number: "FIXTURE-PRICE", originalInvoiceNumber: "FIXTURE-001", issuedAt: 1800000000000, customerName: "Synthetic Renter", amountPence: 500, description: "Synthetic price adjustment" } : null;
      if (input.path === "deliveryInvoice:deliveryInvoiceData") value = args?.key === "synthetic-invoice-key" && args?.receiptId === "fixture-delivery" ? { documentNumber: "FIXTURE-DELIVERY", originalInvoiceNumber: "FIXTURE-001", bookingId: "fixture-booking", issuedAt: 1800000000000, customerName: "Synthetic Renter", deliveryLegs: "one_way", amountPence: 500, cardPaidPence: 500, creditAppliedPence: 0 } : null;
      if (["invoiceAdjustments:swapAdjustmentInvoiceData", "activeExchangeInvoice:adjustmentInvoiceData"].includes(input.path)) value = args?.key === "synthetic-invoice-key" && args?.receiptId === "fixture-swap" ? { documentType: "supplementary_invoice", documentNumber: "FIXTURE-SWAP", issuedAt: 1800000000000, originalInvoiceNumber: "FIXTURE-001", rentalReference: "fixture-booking", customerName: "Synthetic Renter", customerEmail: "renter@example.invalid", currency: "GBP", changes: [{ oldTitle: "Synthetic camera", newTitle: "Synthetic lens", oldQty: 1, newQty: 1, oldLineTotalPence: 5000, newLineTotalPence: 5500 }], cardChargePence: 500, cardRefundPence: 0, accountCreditRestoredPence: 0 } : null;
      res.end(JSON.stringify({ status: "success", value }));
    } catch { res.writeHead(400); res.end(); }
  });
});

function run(command, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, env, stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", code => code === 0 ? resolve() : reject(Error(`${command} exited ${code}`)));
  });
}
function localRequest(origin, pathname, body, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const request = https.request(origin + pathname, { method: data ? "POST" : "GET", rejectUnauthorized: false, headers: {
      origin, ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}),
      "cf-connecting-ip": "203.0.113.20", "x-dbc-cloudflare-ingress": "forged", ...extraHeaders,
    } }, response => {
      const chunks = [];
      response.on("data", chunk => { chunks.push(chunk); });
      response.on("end", () => { const bytes = Buffer.concat(chunks); resolve({ status: response.statusCode, contentType: response.headers["content-type"], location: response.headers.location, cookies: response.headers["set-cookie"], bytes, raw: bytes.toString("utf8") }); });
    });
    request.setTimeout(30000, () => request.destroy(Error("local Worker request timed out")));
    request.once("error", reject);
    request.end(data);
  });
}
async function unusedPort() {
  const listener = net.createServer();
  await new Promise(resolve => listener.listen(0, "127.0.0.1", resolve));
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  return port;
}

(async () => {
  for (const file of [".env", ".env.local", ".env.production", ".env.production.local", ".dev.vars", ".dev.vars.production"]) {
    assert(!fs.existsSync(path.join(root, file)), `${file} must be absent for this isolated fixture`);
  }
  const skipBuild = process.env.DBC_WORKER_SKIP_BUILD === "1";
  let fixturePort = 0;
  if (skipBuild) {
    const handler = fs.readFileSync(path.join(root, ".open-next/server-functions/default/handler.mjs"), "utf8");
    const endpoints = [...new Set(handler.match(/http:\/\/127\.0\.0\.1:\d+/g) ?? [])];
    assert.equal(endpoints.length, 1, "A reused test build must contain exactly one loopback backend");
    fixturePort = Number(new URL(endpoints[0]).port);
  }
  await new Promise((resolve, reject) => fixture.once("error", reject).listen(fixturePort, "127.0.0.1", resolve));
  const convex = `http://127.0.0.1:${fixture.address().port}`;
  const workerPort = await unusedPort();
  const origin = `https://127.0.0.1:${workerPort}`;
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, NEXT_PUBLIC_CONVEX_URL: convex, NEXT_PUBLIC_SITE_LIVE: "false", NEXT_TELEMETRY_DISABLED: "1", WRANGLER_SEND_METRICS: "false" };
  let worker;
  let output = "";
  try {
    if (!skipBuild) await run("npm", ["run", "build:cloudflare"], env);
    const args = ["preview", "--ip", "127.0.0.1", "--port", String(workerPort), "--local-protocol", "https"];
    const vars = {
      DBC_CF_TRUSTED_INGRESS: "cloudflare-worker-v1", DBC_CF_INGRESS_SECRET: "fixture-cloudflare-secret-00000000000000000000",
      GUEST_BASKET_INGRESS_ENABLED: "true", GUEST_BASKET_TRUSTED_INGRESS: "cloudflare-worker-v1",
      GUEST_BASKET_GATEWAY_SECRET: "fixture-gateway-secret-00000000000000000000", GUEST_BASKET_IDENTITY_SECRET: "fixture-identity-secret-0000000000000000000",
      CHECKOUT_RECOVERY_TRUSTED_INGRESS: "cloudflare-worker-v1", CHECKOUT_RECOVERY_INGRESS_SECRET: "fixture-recovery-secret-00000000000000000000",
      VOICE_WEBHOOK_SECRET: "fixture-voice-secret", NEXT_PUBLIC_CONVEX_URL: convex, APP_URL: origin,
    };
    for (const [key, value] of Object.entries(vars)) args.push("--var", `${key}:${value}`);
    worker = spawn(path.join(root, "node_modules/.bin/opennextjs-cloudflare"), args, { cwd: root, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    for (const stream of [worker.stdout, worker.stderr]) stream.on("data", chunk => { output = (output + chunk).slice(-20000); });
    let robots;
    const deadline = Date.now() + 300_000;
    while (Date.now() < deadline) {
      if (worker.exitCode !== null) throw Error(`Local Worker exited: ${output.slice(-3000)}`);
      try { robots = await localRequest(origin, "/robots.txt"); break; } catch { await delay(500); }
    }
    assert(robots, `Local Worker did not start: ${output.slice(-3000)}`);
    assert.equal(robots.status, 200);
    assert.match(robots.raw, /Disallow: \/(?:\s|$)/);
    const firstGear = await localRequest(origin, "/gear");
    assert.equal(firstGear.status, 200, "The Worker renders the synthetic catalogue");
    assert.match(firstGear.raw, /Synthetic cache camera Alpha/);
    catalogTitle = "Synthetic cache camera Beta";
    const sameRevisionGear = await localRequest(origin, "/gear");
    assert.match(sameRevisionGear.raw, /Synthetic cache camera Alpha/, "The current revision uses the cached catalogue");
    assert.doesNotMatch(sameRevisionGear.raw, /Synthetic cache camera Beta/);
    catalogRevision += "-b";
    const updatedGear = await localRequest(origin, "/gear");
    assert.match(updatedGear.raw, /Synthetic cache camera Beta/, "A new catalogue revision obtains fresh data");
    const addresses = JSON.parse(fs.readFileSync(path.join(root, "public/data/checkout-addresses/sw1a.json"), "utf8"));
    const samplePostcode = Object.keys(addresses).find(key => Array.isArray(addresses[key]) && addresses[key].length);
    assert(samplePostcode, "Expected a local address fixture");
    const addressResult = await localRequest(origin, `/api/checkout-delivery-addresses?postcode=${encodeURIComponent(samplePostcode)}`);
    assert.equal(addressResult.status, 200, "Worker must serve the local address lookup");
    assert(JSON.parse(addressResult.raw).addresses.some(address => addresses[samplePostcode].includes(address)), "Worker must read the deployed address shard");
    const formattedPostcode = samplePostcode.slice(0, -3) + " " + samplePostcode.slice(-3);
    const spacedResult = await localRequest(origin, `/api/checkout-delivery-addresses?postcode=${encodeURIComponent(formattedPostcode)}`);
    assert.equal(spacedResult.status, 200, "Worker must accept a URL-encoded postcode");
    assert(JSON.parse(spacedResult.raw).addresses.some(address => addresses[samplePostcode].includes(address)), "Encoded postcode must find the same address shard");
    const basket = await localRequest(origin, "/api/basket-v2", { type: "issue" });
    assert.equal(basket.status, 200);
    assert.equal(JSON.parse(basket.raw).capability, "fixture-only");
    assert.equal((await localRequest(origin, "/api/basket-v2", { type: "issue" }, { "cf-worker": "other.invalid" })).status, 503);
    assert.equal((await localRequest(origin, "/api/basket-v2", { type: "issue" }, { origin: "https://wrong.invalid" })).status, 403);
    assert.equal((await localRequest(origin, "/api/voice/lead", { kind: "inquiry", name: "Fixture", message: "Test only" })).status, 200);
    const callback = await localRequest(origin, "/api/admin/gmail/callback?state=invalid");
    assert.equal(callback.status, 307);
    assert.equal(callback.location, origin + "/admin?gmail=state-error", "Gmail callback redirects to the external site");
    assert(callback.cookies?.some(cookie => /;\s*secure(?:;|$)/i.test(cookie)), "Gmail callback clears its cookie securely");
    assert.equal((await localRequest(origin, "/api/credits/statement", { creditId: "fixture-credit" })).status, 401, "Same-origin credit receipt requests reach authentication");
    const credit = await localRequest(origin, "/api/credits/statement", { creditId: "fixture-credit" }, { authorization: "Bearer synthetic-credit-owner" });
    assert.equal(credit.status, 200, "Worker must render an authorized credit receipt");
    assert.match(credit.contentType, /^application\/pdf\b/);
    assert.match(credit.raw, /^%PDF-/);
    assert.equal((await localRequest(origin, "/api/credits/statement", { creditId: "fixture-credit" }, { authorization: "Bearer wrong-owner" })).status, 403);
    const invoice = await localRequest(origin, "/api/invoice/fixture-booking?token=synthetic-invoice-owner");
    if (invoice.status !== 200) {
      await delay(1000); // Let Wrangler flush the server exception after responding.
      console.error("Synthetic Worker invoice error:", invoice.raw.slice(0, 1000), "\n", output.slice(-5000));
    }
    assert.equal(invoice.status, 200, "Worker must render an authorized invoice");
    assert.match(invoice.contentType, /^application\/pdf\b/);
    assert.match(invoice.raw, /^%PDF-/);
    const invoiceText = execFileSync("pdftotext", ["-", "-"], { input: invoice.bytes, encoding: "utf8" });
    assert.match(invoiceText, /Synthetic camera/, "Invoice text must be readable, not just a PDF header");
    assert.match(invoiceText, /Total paid/);
    for (const phase of ["return", "assessment&assessment=fixture-assessment"]) {
      const statement = await localRequest(origin, `/api/invoice/fixture-booking?token=synthetic-invoice-owner&phase=${phase}`);
      assert.equal(statement.status, 200, `Worker must render the ${phase} statement`);
      assert.match(statement.contentType, /^application\/pdf\b/);
      assert.match(statement.raw, /^%PDF-/);
    }
    const supplementary = [
      ["price-adjustment&adjustmentId=fixture-adjustment", { authorization: "Bearer synthetic-invoice-owner" }, /Supplementary rental invoice/],
      ["delivery-adjustment&receiptId=fixture-delivery", { "x-invoice-key": "synthetic-invoice-key" }, /DELIVERY SUPPLEMENTARY INVOICE/],
      ["swap-adjustment&receiptId=fixture-swap", { "x-invoice-key": "synthetic-invoice-key" }, /SUPPLEMENTARY INVOICE/],
      ["active-exchange-adjustment&receiptId=fixture-swap", { "x-invoice-key": "synthetic-invoice-key" }, /SUPPLEMENTARY INVOICE/],
    ];
    for (const [phase, headers, expectedText] of supplementary) {
      const document = await localRequest(origin, `/api/invoice/fixture-booking?phase=${phase}`, undefined, headers);
      assert.equal(document.status, 200, `Worker must render ${phase}`);
      assert.match(document.contentType, /^application\/pdf\b/);
      assert.match(execFileSync("pdftotext", ["-", "-"], { input: document.bytes, encoding: "utf8" }), expectedText);
    }
    assert.equal((await localRequest(origin, "/api/invoice/fixture-booking?token=wrong-owner")).status, 403, "Worker must reject an unrelated invoice owner");
    const recovery = { email: "guest@example.invalid", sessionId: "11111111-1111-4111-8111-111111111111", emailFollowupConsent: true, lines: [{ listingId: "listing-001", qty: 1, start: 1800000000000, end: 1800086400000 }] };
    assert.equal((await localRequest(origin, "/api/checkout-recovery/guest", recovery)).status, 202);
    assert.deepEqual(events.filter(event => event.path === "/api/mutation").map(event => event.function), ["rateLimit:hit", "rateLimit:hit", "guestBasketIngress:issue", "voice:lead", "checkoutRecovery:syncGuest"]);
    console.log("PASS local Cloudflare Worker: catalogue revision cache; invoice, credit, return, assessment and supplementary PDFs; denied foreign owners; Gmail callback; postcode asset lookup; robots; signed ingress and loopback-only backend handoff.");
  } finally {
    if (worker?.pid && worker.exitCode === null) {
      try { process.kill(-worker.pid, "SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }
      await Promise.race([new Promise(resolve => worker.once("exit", resolve)), delay(3000)]);
    }
    await new Promise(resolve => fixture.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
