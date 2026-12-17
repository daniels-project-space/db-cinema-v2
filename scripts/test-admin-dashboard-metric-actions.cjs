const assert = require("node:assert/strict");
const fs = require("node:fs");

const component = fs.readFileSync("src/components/admin/AdminDashboard.tsx", "utf8");
const styles = fs.readFileSync("src/components/admin/AdminDashboard.module.css", "utf8");
const metrics = component.match(/<div className=\{styles\.metrics\}>([\s\S]*?)<\/div>\s*<div className=\{styles\.columns\}>/)?.[1];

assert(metrics, "The dashboard metric summary exists");
assert.equal((metrics.match(/<article\b/g) ?? []).length, 6, "All six summary values remain visible");
assert.doesNotMatch(metrics, /<button\b|onClick=/, "Summary cards are not six copies of the same Rentals navigation action");
assert.match(component, /<button onClick=\{onRentals\}>View rentals →<\/button>/, "Each rental group retains one clear Rentals action");
assert.match(styles, /\.metrics > article\s*\{[^}]*background:/, "Static metrics keep the dashboard tile treatment");
assert.doesNotMatch(styles, /\.metrics > article(?::hover|[^\n]*cursor\s*:\s*pointer)/, "Static metrics do not look or behave like clickable controls");

console.log("Admin dashboard summaries are informational; each rental group owns its one Rentals action.");
