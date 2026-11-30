const assert = require("node:assert/strict");
const { analyseSource } = require("./lib/stock-write-audit.cjs");

const source = `
import { mutation as publicWrite, internalMutation } from "./_generated/server";
export const customer = publicWrite({ args: {}, handler: async (ctx) => { await ctx.db.patch(id, { status: "confirmed" }); } });
export const worker = internalMutation({ args: {}, handler: async (ctx) => { const { db } = ctx; await db["replace"](id, value); } });
export const helper = async (ctx) => { await ctx.db.delete(id); };
export const readable = query({ handler: () => "patch" });
`;
const result = analyseSource("fixture.ts", source);
assert.deepEqual(result.entries.map(entry => [entry.name, entry.kind, entry.qualified]), [["customer", "mutation", false], ["worker", "internalMutation", false]]);
assert.deepEqual(result.writes.map(write => [write.method, write.target]), [["patch", "ctx.db"], ["replace", "db"], ["delete", "ctx.db"]]);
assert(result.entries.every(entry => entry.line > 0));
assert.deepEqual(analyseSource("empty.ts", "export const x = 1;").entries, []);
console.log("Stock write audit inventories aliased mutation entry points and direct or bracketed write calls without certifying coverage.");
