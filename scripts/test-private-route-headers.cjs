const assert = require("node:assert/strict");

const origin = process.env.DBC_BROWSER_ROOT || "http://127.0.0.1:41795";

async function main() {
  for (const [path, status, policy] of [
    ["/api/checkout-recovery/guest", 405, "no-referrer"],
    ["/api/admin/session-attestation", 405, "no-referrer"],
    ["/api/credits/statement", 405, "no-referrer"],
    ["/checkout", 200, "strict-origin-when-cross-origin"],
  ]) {
    const response = await fetch(new URL(path, origin), { signal: AbortSignal.timeout(10000) });
    assert.equal(response.status, status, path);
    assert.equal(response.headers.get("referrer-policy"), policy, path);
    await response.body?.cancel();
  }
  console.log("PASS compiled private API referrer policies and public checkout default.");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
