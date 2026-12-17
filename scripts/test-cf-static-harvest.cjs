const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { main } = require("./cf-static-harvest.cjs");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "cf-harvest-"));
const nextDir = path.join(root, "next");
const publicDir = path.join(root, "public");
const assetsDir = path.join(root, "assets");
const appDir = path.join(nextDir, "server", "app");

function write(file, contents) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
}

write(path.join(appDir, "index.html"), "<html><body>home</body></html>");
write(path.join(appDir, "cf-shell", "gear.html"), "<html><head><meta name=\"robots\" content=\"noindex, nofollow\"></head><body>shell</body></html>");
write(path.join(appDir, "gear.html"), "<html><body>gear</body></html>");
write(path.join(appDir, "gear", "sony-fx3.html"), "<html><body>fx3</body></html>");
write(path.join(appDir, "robots.txt.body"), "User-agent: *\nAllow: /\n");
write(path.join(appDir, "sitemap.xml.body"), "<urlset></urlset>");
write(path.join(appDir, "_not-found.html"), "<html>missing</html>");
write(path.join(nextDir, "static", "chunks", "app.js"), "console.log(1)");
write(path.join(publicDir, "images", "logo.png"), "png");
process.env.CF_NEXT_DIR = nextDir;
process.env.CF_PUBLIC_DIR = publicDir;
process.env.CF_ASSETS_DIR = assetsDir;
main();

assert.equal(fs.readFileSync(path.join(assetsDir, "index.html"), "utf8"), "<html><body>home</body></html>");
assert.ok(fs.existsSync(path.join(assetsDir, "gear.html")));
assert.match(fs.readFileSync(path.join(assetsDir, "cf-shell", "gear.html"), "utf8"), /noindex/);
assert.ok(fs.readdirSync(path.join(assetsDir, "gear")).some((name) => name.endsWith(".html")));
assert.equal(fs.readFileSync(path.join(assetsDir, "robots.txt"), "utf8").includes("User-agent"), true);
assert.ok(fs.existsSync(path.join(assetsDir, "sitemap.xml")));
assert.ok(fs.existsSync(path.join(assetsDir, "_next", "static", "chunks", "app.js")));
assert.ok(!fs.existsSync(path.join(assetsDir, "_not-found.html")));
const headers = fs.readFileSync(path.join(assetsDir, "_headers"), "utf8");
for (const name of ["Content-Security-Policy", "Strict-Transport-Security", "X-Frame-Options", "X-DBC-Hosting: cloudflare-static", "Referrer-Policy: no-referrer"]) {
  assert.ok(headers.includes(name), name);
}
for (const forbidden of ["api", "admin", "kit", "verify"]) {
  assert.ok(!fs.existsSync(path.join(assetsDir, forbidden)));
}

write(path.join(appDir, "api", "voice.html"), "<html>api</html>");
assert.throws(() => main(), /Refusing to emit static route \/api\/voice/);
console.log("PASS cf static harvest");
