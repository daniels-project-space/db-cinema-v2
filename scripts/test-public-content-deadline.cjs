const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { build } = require("esbuild");
const { makeFunctionReference } = require("convex/server");

async function main() {
  const { outputFiles } = await build({
    entryPoints: ["src/lib/publicContentClient.ts"],
    bundle: true,
    format: "cjs",
    platform: "node",
    write: false,
    packages: "external",
    plugins: [{
      name: "test-server-only",
      setup(plugin) {
        plugin.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "fixture" }));
        plugin.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ contents: "" }));
      },
    }],
  });
  const compiled = { exports: {} };
  new Function("require", "module", "exports", outputFiles[0].text)(require, compiled, compiled.exports);
  const { publicContentQuery } = compiled.exports;
  let markClosed;
  const stalledClosed = new Promise(resolve => { markClosed = resolve; });
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { path } = JSON.parse(body);
    if (path === "catalog:stall") {
      res.once("close", markClosed);
      return;
    }
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ status: "success", value: { openingHours: "09:00–22:00" }, logLines: [] }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const previousUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
  process.env.NEXT_PUBLIC_CONVEX_URL = `http://127.0.0.1:${server.address().port}`;
  try {
    const stale = assert.rejects(publicContentQuery(makeFunctionReference("catalog:stall"), {}), /Public content request timed out/);
    assert.deepEqual(await publicContentQuery(makeFunctionReference("settings:get"), {}), { openingHours: "09:00–22:00" });
    await stale;
    await stalledClosed;
    console.log("PASS public content deadline aborts an unresponsive backend without blocking healthy reads.");
  } finally {
    if (previousUrl === undefined) delete process.env.NEXT_PUBLIC_CONVEX_URL;
    else process.env.NEXT_PUBLIC_CONVEX_URL = previousUrl;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
