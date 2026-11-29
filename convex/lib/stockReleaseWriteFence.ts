const KEY = "shared-stock";
const WRITE_METHODS = new Set(["insert", "patch", "replace", "delete"]);

export async function assertStockReleaseWritesAllowed(db: any): Promise<void> {
  const states = await db.query("shared_stock_release_write_fence").withIndex("by_key", (q: any) => q.eq("key", KEY)).take(2);
  const state = states[0];
  if (states.length !== 1 || !state || !Number.isSafeInteger(state.generation) || state.generation < 1 ||
      !["open", "locked"].includes(state.state)) throw Error("Stock release write fence needs reconciliation.");
  if (state.state !== "open") throw Error("Stock recovery is in progress. Please retry this change shortly.");
}

export function wrapStockReleaseDatabase<T extends object>(db: T): T {
  if (process.env.SHARED_STOCK_RELEASE_WRITE_FENCE_EXPERIMENTAL !== "true") return db;
  return new Proxy(db, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver);
      if (typeof value !== "function") return value;
      if (typeof property !== "string" || !WRITE_METHODS.has(property)) return value.bind(target);
      return async (...args: unknown[]) => {
        await assertStockReleaseWritesAllowed(target);
        return value.apply(target, args);
      };
    },
  });
}
