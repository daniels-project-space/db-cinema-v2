#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const { securityHeaders, privateResponseHeaders, privateHeaderPaths, cloudflareStaticHostingHeader } = require("../shared/securityHeaders.cjs");

const root = path.resolve(__dirname, "..");

function directories() {
  return {
    nextDir: path.resolve(root, process.env.CF_NEXT_DIR || ".next"),
    publicDir: path.resolve(root, process.env.CF_PUBLIC_DIR || "public"),
    assetsDir: path.resolve(root, process.env.CF_ASSETS_DIR || "cloudflare-assets"),
  };
}

const FRAMEWORK_HTML = new Set(["_not-found.html", "404.html", "_global-error.html"]);

function routeFromRelative(relative) {
  const normalized = relative.replace(/\\/g, "/").replace(/^\//, "");
  if (normalized === "index.html") return "/";
  if (normalized.endsWith("/index.html")) return `/${normalized.slice(0, -"/index.html".length)}`;
  if (normalized.endsWith(".html")) return `/${normalized.slice(0, -".html".length)}`;
  return `/${normalized.replace(/\.body$/, "")}`;
}

function forbidden(route) {
  const pathName = route.length > 1 && route.endsWith("/") ? route.slice(0, -1) : route;
  if (pathName === "/404" || pathName === "/_not-found" || pathName.endsWith("/not-found")) return true;
  if (pathName === "/api" || pathName.startsWith("/api/")) return true;
  if (pathName === "/admin" || pathName.startsWith("/admin/")) return true;
  if (pathName.startsWith("/account/")) return true;
  if (pathName === "/kit" || pathName.startsWith("/kit/")) return true;
  if (pathName === "/cart/quote" || pathName.startsWith("/cart/quote/")) return true;
  if (pathName === "/verify" || pathName.startsWith("/verify/")) return true;
  return false;
}

function assertPublishable(route) {
  if (forbidden(route)) throw new Error(`Refusing to emit static route ${route}`);
}

function copyFile(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

function walk(dir, visit) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, visit);
    else visit(full);
  }
}

function harvestHtml(appDir, assetsDir) {
  walk(appDir, (file) => {
    if (!file.endsWith(".html")) return;
    const relative = path.relative(appDir, file);
    if (FRAMEWORK_HTML.has(path.basename(file)) || relative.split(path.sep).includes("_not-found")) return;
    const route = routeFromRelative(relative);
    assertPublishable(route);
    const target = route === "/" ? path.join(assetsDir, "index.html") : path.join(assetsDir, `${route.slice(1)}.html`);
    copyFile(file, target);
  });
}

function harvestBodies(appDir, assetsDir) {
  const names = ["robots.txt", "sitemap.xml", "manifest.webmanifest"];
  walk(appDir, (file) => {
    const base = path.basename(file);
    const bare = base.endsWith(".body") ? base.slice(0, -".body".length) : base;
    if (!names.includes(bare) && !bare.startsWith("opengraph-image")) return;
    if (bare.endsWith(".js") || bare.endsWith(".map") || bare.endsWith(".meta") || bare.endsWith(".nft.json")) return;
    const route = `/${bare.replace(/\.body$/, "")}`;
    assertPublishable(route);
    copyFile(file, path.join(assetsDir, bare.replace(/\.body$/, "")));
  });
}

function harvestPublic(publicDir, assetsDir) {
  walk(publicDir, (file) => {
    const relative = path.relative(publicDir, file);
    const route = `/${relative.replace(/\\/g, "/")}`;
    assertPublishable(route);
    copyFile(file, path.join(assetsDir, relative));
  });
}

function harvestStatic(nextDir, assetsDir) {
  const staticDir = path.join(nextDir, "static");
  if (!fs.existsSync(staticDir)) return;
  walk(staticDir, (file) => {
    const relative = path.relative(staticDir, file);
    copyFile(file, path.join(assetsDir, "_next", "static", relative));
  });
}

function headerLines(headers) {
  return headers.map((header) => `  ${header.key}: ${header.value}`).join("\n");
}

function writeHeaders(assetsDir) {
  const blocks = [
    `/*\n${headerLines([...securityHeaders, cloudflareStaticHostingHeader])}`,
    ...privateHeaderPaths.map((route) => `${route}\n${headerLines(privateResponseHeaders)}`),
  ];
  fs.writeFileSync(path.join(assetsDir, "_headers"), `${blocks.join("\n\n")}\n`);
}

function main() {
  const { nextDir, publicDir, assetsDir } = directories();
  fs.rmSync(assetsDir, { recursive: true, force: true });
  fs.mkdirSync(assetsDir, { recursive: true });
  const appDir = path.join(nextDir, "server", "app");
  harvestHtml(appDir, assetsDir);
  harvestBodies(appDir, assetsDir);
  harvestPublic(publicDir, assetsDir);
  harvestStatic(nextDir, assetsDir);
  writeHeaders(assetsDir);
  console.log(`Harvested static assets to ${assetsDir}`);
}

if (require.main === module) {
  try { main(); }
  catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

module.exports = { main, forbidden, routeFromRelative };
