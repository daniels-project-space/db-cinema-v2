const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const route = fs.readFileSync(path.join(__dirname, "..", "src/app/api/admin/gmail/connect/route.ts"), "utf8");
const address = fs.readFileSync(path.join(__dirname, "..", "shared/businessGmailAddress.ts"), "utf8");
const setup = fs.readFileSync(path.join(__dirname, "..", "docs/BUSINESS_GMAIL_OAUTH_SETUP.md"), "utf8");

assert.match(address, /BUSINESS_GMAIL_ACCOUNT_EMAIL\s*=\s*["']dbcinemarentals@gmail\.com["']/);
assert.match(route, /import\s*\{\s*BUSINESS_GMAIL_ACCOUNT_EMAIL\s*\}\s*from\s*["'][^"']*businessGmailAddress["']/);
assert.match(route, /login_hint:\s*BUSINESS_GMAIL_ACCOUNT_EMAIL/);
assert.doesNotMatch(route, /login_hint:\s*["']info@dbcinemarentals\.com["']/);
assert.match(setup, /sign in as `dbcinemarentals@gmail\.com`/);
assert.match(setup, /`info@dbcinemarentals\.com` is the public, verified send-as alias/);
assert.doesNotMatch(setup, /connected account must be `info@dbcinemarentals\.com`/);

console.log("Gmail OAuth preselects the mailbox account; setup instructions correctly distinguish it from the info@ sender alias.");
