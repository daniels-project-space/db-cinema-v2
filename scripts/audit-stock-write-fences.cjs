const fs = require("node:fs");
const path = require("node:path");
const { analyseSource } = require("./lib/stock-write-audit.cjs");

const root = path.resolve(__dirname, "..", "convex");
const files = [];
function walk(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === "_generated" || entry.name === "node_modules") continue;
    const location = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(location);
    else if (entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.d\.ts$|\.(test|spec)\.tsx?$/.test(entry.name)) files.push(location);
  }
}
walk(root);
const modules = files.sort().map(filename => ({ path: path.relative(path.dirname(root), filename), ...analyseSource(filename, fs.readFileSync(filename, "utf8")) }))
  .filter(module => module.entries.length || module.writes.length);
const entries = modules.reduce((sum, module) => sum + module.entries.length, 0);
const writes = modules.reduce((sum, module) => sum + module.writes.length, 0);
const report = { qualified: false, mutationEntryPoints: entries, writeCalls: writes, modules,
  limitation: "Detected mutation entries remain unqualified. This lexical inventory can miss wrapped or dynamically registered mutations, computed method names and transitive writes; it can also include unrelated APIs. It does not prove coverage or inventory ownership." };
if (process.argv.includes("--json")) console.log(JSON.stringify(report, null, 2));
else {
  console.log(`Detected unqualified direct mutation registrations: ${entries}; possible write calls: ${writes}; modules: ${modules.length}.`);
  for (const module of modules) console.log(`${module.path}: ${module.entries.length} mutation entries, ${module.writes.length} possible writes`);
  console.log(report.limitation);
}
if (process.argv.includes("--enforce") && (!entries || !report.qualified)) process.exitCode = 1;
