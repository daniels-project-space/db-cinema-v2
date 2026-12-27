#!/usr/bin/env node
/**
 * DCW-45 Creators Program — post persistence checker.
 *   node scripts/check-creator-posts-persistence.cjs --url <url>
 *   node scripts/check-creator-posts-persistence.cjs --file <list.json>
 * --file accepts a JSON array of URLs or of {url, httpStatus, finalUrl, body}
 * snapshots (offline audit). Prints JSON {url, status} per post.
 * Classification rules mirror classifyPostAvailability in shared/creatorProgram.ts.
 */
const fs = require("node:fs");

const TAKEN_DOWN_MARKERS = [
  "sorry, this page isn't available",
  "sorry, this page isn’t available",
  "this content isn't available",
  "this content isn’t available",
  "this post is unavailable",
  "this post isn’t available",
  "video unavailable",
  "this video has been removed",
  "this video isn't available anymore",
  "couldn't find this account",
  "couldn’t find this account",
  "the link you followed may be broken",
  "page not found",
];

function classifyPostAvailability(input) {
  const status = input.httpStatus ?? undefined;
  if (status === 404 || status === 410) return "taken_down";
  if (status === undefined || status === null) return "unknown";
  if (status < 200 || status >= 300) return "unknown";
  const finalUrl = (input.finalUrl ?? "").toLowerCase();
  if (/(\/accounts\/login|\/login(\?|$)|login\?|next=)/.test(finalUrl)) return "unknown";
  const body = (input.body ?? "").toLowerCase();
  if (TAKEN_DOWN_MARKERS.some((marker) => body.includes(marker))) return "taken_down";
  return "live";
}

async function fetchPost(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, {
      redirect: "follow",
      signal: controller.signal,
      headers: { "user-agent": "Mozilla/5.0 (compatible; DBCinemaCreatorsBot/1.0; +https://dbcinemarentals.com/creators)", accept: "text/html,application/xhtml+xml" },
    });
    const body = await response.text().catch(() => "");
    return { url, status: classifyPostAvailability({ httpStatus: response.status, finalUrl: response.url, body }) };
  } catch {
    return { url, status: "unknown" };
  } finally {
    clearTimeout(timer);
  }
}

async function checkEntry(entry) {
  if (typeof entry === "string") return fetchPost(entry);
  if (entry && typeof entry === "object") {
    if (entry.httpStatus === undefined && entry.body === undefined && entry.finalUrl === undefined && entry.url) return fetchPost(entry.url);
    return { url: entry.url ?? null, status: classifyPostAvailability(entry) };
  }
  return { url: null, status: "unknown" };
}

async function main() {
  const args = process.argv.slice(2);
  const urlIndex = args.indexOf("--url");
  const fileIndex = args.indexOf("--file");
  if (urlIndex >= 0 && args[urlIndex + 1]) {
    console.log(JSON.stringify(await fetchPost(args[urlIndex + 1])));
    return;
  }
  if (fileIndex >= 0 && args[fileIndex + 1]) {
    const list = JSON.parse(fs.readFileSync(args[fileIndex + 1], "utf8"));
    if (!Array.isArray(list)) throw new Error("--file must contain a JSON array");
    const results = [];
    for (const entry of list) results.push(await checkEntry(entry));
    console.log(JSON.stringify(results, null, 2));
    return;
  }
  console.error("Usage: check-creator-posts-persistence.cjs --url <url> | --file <list.json>");
  process.exitCode = 2;
}

if (require.main === module) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
module.exports = { classifyPostAvailability };
