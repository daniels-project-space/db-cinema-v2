const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

// Load the same shared TypeScript renderer used by the email dispatcher.
require.extensions[".ts"] = (module, filename) => {
  const source = fs.readFileSync(filename, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  module._compile(compiled, filename);
};
const { renderBusinessEmailHtml } = require(path.resolve("shared/businessEmailHtml.ts"));

const html = renderBusinessEmailHtml(
  "Hi Alex,\n\n**Rental quote**\n| Item | Price |\n| --- | ---: |\n| FX3 | £90 |\n| Lens | £25 |\n\n- Return the case\n- See [Open contact form](/contact)\n\n`FX3`"
);
assert.match(html, /<strong>Rental quote<\/strong>/);
assert.match(html, /<table[\s\S]*<th[^>]*>Item<\/th>[\s\S]*<td[^>]*>£90<\/td>/);
assert.match(html, /<ul[^>]*>[\s\S]*<li>Return the case<\/li>/);
assert.match(html, /href="https:\/\/dbcinemarentals.com\/contact"[^>]*>Open contact form<\/a>/);
assert.match(html, /<code>FX3<\/code>/);
const unsafe = renderBusinessEmailHtml(
  '<img src=x onerror=alert(1)> [Admin](/admin) [API](/%61pi/private) [Bad](javascript:alert) https://evil.example/ [Email](mailto:attacker@example.com)'
);
assert.doesNotMatch(unsafe, /<img|href="(?:javascript:|https:\/\/evil|mailto:attacker|https:\/\/dbcinemarentals.com\/(?:admin|%61pi))/i);
assert.match(unsafe, /&lt;img/);
assert.match(unsafe, /link unavailable/);
assert.match(renderBusinessEmailHtml("https://dbcinemarentals.com/contact."), />Open contact form<\/a>\./);
const parenthesized = renderBusinessEmailHtml("Need help (https://dbcinemarentals.com/contact). Then see https://dbcinemarentals.com/gear/camera(kit).");
assert.match(parenthesized, /\(\s*<a href="https:\/\/dbcinemarentals\.com\/contact"[^>]*>Open contact form<\/a>\)\./);
assert.match(parenthesized, /href="https:\/\/dbcinemarentals\.com\/gear\/camera\(kit\)"[^>]*>https:\/\/dbcinemarentals\.com\/gear\/camera\(kit\)<\/a>\./);
const bracketed = renderBusinessEmailHtml("[See https://dbcinemarentals.com/contact?from=chat], or {https://dbcinemarentals.com/contact}!");
assert.match(bracketed, /href="https:\/\/dbcinemarentals\.com\/contact\?from=chat"[^>]*>Open contact form<\/a>\],/);
assert.match(bracketed, /href="https:\/\/dbcinemarentals\.com\/contact"[^>]*>Open contact form<\/a>\}!/);
const markdownBalanced = renderBusinessEmailHtml("See [the kit](https://dbcinemarentals.com/gear/camera(kit)) and [details](https://dbcinemarentals.com/gear/a(b(c)d)e). [Bad](https://evil.example/a(b)).");
assert.match(markdownBalanced, /href="https:\/\/dbcinemarentals\.com\/gear\/camera\(kit\)"[^>]*>the kit<\/a>/);
assert.match(markdownBalanced, /href="https:\/\/dbcinemarentals\.com\/gear\/a\(b\(c\)d\)e"[^>]*>details<\/a>/);
assert.doesNotMatch(markdownBalanced, /href="https:\/\/evil\.example/i);
assert.match(markdownBalanced, /Bad \(link unavailable\)\./);
const markdownUnsafe = renderBusinessEmailHtml('[bad](javascript:alert(1)) [private](https://dbcinemarentals.com/admin/(a)) [html](https://evil.example/" onmouseover="alert(1))');
assert.doesNotMatch(markdownUnsafe, /href="(?:javascript:|https:\/\/evil|https:\/\/dbcinemarentals\.com\/admin)/i);
assert.doesNotMatch(markdownUnsafe, /<[^>]+\sonmouseover=/i);
const malformed = renderBusinessEmailHtml('[incomplete](https://dbcinemarentals.com/gear/(kit next [contact](/contact)');
assert.match(malformed, /\[incomplete\]\(https:\/\/dbcinemarentals\.com\/gear\/\(kit/);
assert.match(malformed, /href="https:\/\/dbcinemarentals\.com\/contact"[^>]*>contact<\/a>/);
const dispatcher = fs.readFileSync("convex/emailInbox.ts", "utf8");
assert.match(dispatcher, /return renderBusinessEmailHtml\(text\)/, "dispatcher uses the shared renderer");
console.log("Business email HTML presentation and link safety passed.");
