/** Exercise the actual handlers: ownership, scoped history, read races and Gaffer handoff. */
const fs = require("node:fs"),
  path = require("node:path"),
  ts = require("typescript"),
  assert = require("node:assert/strict");
const root = path.resolve(__dirname, "../.."),
  cache = new Map();
const mocks = new Map();
const registered = Object.fromEntries(
  [
    "query",
    "mutation",
    "internalQuery",
    "internalMutation",
    "internalAction",
    "action",
    "httpAction",
  ].map((k) => [k, (x) => x]),
);
const refs = new Proxy(
  {},
  {
    get: (_, module) =>
      module === "lib"
        ? new Proxy(
            {},
            {
              get: (_, file) =>
                new Proxy({}, { get: (_, fn) => `${module}.${file}.${fn}` }),
            },
          )
        : new Proxy({}, { get: (_, fn) => `${module}.${fn}` }),
  },
);
function load(file) {
  let filename = path.resolve(root, file);
  if (!fs.existsSync(filename) && filename.endsWith(".ts"))
    filename = filename.slice(0, -3) + ".js";
  if (cache.has(filename)) return cache.get(filename);
  const mod = { exports: {} };
  cache.set(filename, mod.exports);
  const code = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  new Function("require", "module", "exports", code)(
    (name) =>
      mocks.has(name)
        ? mocks.get(name)
        : name.endsWith("_generated/server")
          ? registered
          : name.endsWith("_generated/api")
            ? { api: refs, internal: refs }
            : name.startsWith(".")
              ? load(
                  path.relative(
                    root,
                    /\.[cm]?js$/.test(name) && fs.existsSync(path.resolve(path.dirname(filename), name))
                      ? path.resolve(path.dirname(filename), name)
                      : path.resolve(path.dirname(filename), name + ".ts"),
                  ),
                )
        : name.startsWith("@/")
          ? load(path.join("src", name.slice(2) + ".ts"))
              : require(name),
    mod,
    mod.exports,
  );
  cache.set(filename, mod.exports);
  return mod.exports;
}
let serial = 0;
const tables = new Map(),
  docs = new Map();
function put(table, data) {
  const row = {
    _id: data._id ?? `${table}-${++serial}`,
    _creationTime: ++serial,
    ...data,
  };
  docs.set(row._id, row);
  if (!tables.has(table)) tables.set(table, []);
  tables.get(table).push(row);
  return row;
}
const db = {
  system: { get: async id => docs.get(id) ?? null },
  normalizeId: (table,id) => typeof id === "string" && id.startsWith(table+"-") ? id : null,
  get: async (id) => docs.get(id) ?? null,
  insert: async (table, data) => put(table, data)._id,
  patch: async (id, p) => Object.assign(docs.get(id), p),
  delete: async (id) => {
    docs.delete(id);
    for (const [t, rows] of tables)
      tables.set(
        t,
        rows.filter((r) => r._id !== id),
      );
  },
  query(table) {
    let rows = [...(tables.get(table) ?? [])],
      descending = false,
      indexName;
    const query = {
      withSearchIndex(_, fn) {
        const search = { search(key, value) { rows = rows.filter(row => String(row[key] ?? "").toLowerCase().includes(value.toLowerCase())); return search; } };
        fn(search);
        return query;
      },
      withIndex(name, fn) {
        indexName = name;
        const indexValue = (row, key) => key.split('.').reduce((value, part) => value?.[part], row);
        const q = {
          eq(k, v) {
            rows = rows.filter((r) => k.split('.').reduce((value, part) => value?.[part], r) === v);
            return q;
          },
          lte(k,v) { rows=rows.filter(r=>compareIndexValues(indexValue(r,k),v)<=0); return q; },
          lt(k,v) { rows=rows.filter(r=>compareIndexValues(indexValue(r,k),v)<0); return q; },
          gt(k,v) { rows=rows.filter(r=>compareIndexValues(indexValue(r,k),v)>0); return q; },
          gte(k, v) {
            rows = rows.filter((r) => compareIndexValues(indexValue(r,k),v)>=0);
            return q;
          },
        };
        if (fn) fn(q);
        return query;
      },
      filter(fn) {
        const fieldValue = (row, path) => path.split('.').reduce((value, part) => value?.[part], row);
        const q = { field: (k) => k, eq: (k, v) => (r) => fieldValue(r, k) === v, neq: (k,v) => r => fieldValue(r, k) !== v,
          or: (...conditions) => r => conditions.some(c=>c(r)),
          and: (...conditions) => r => conditions.every(c=>c(r)),
        };
        rows = rows.filter(fn(q));
        return query;
      },
      order(v) {
        descending = v === "desc";
        return query;
      },
      collect: async () => rows,
      async *[Symbol.asyncIterator]() { for (const row of rows) yield row; },
      first: async () => rows[0] ?? null,
      unique: async () => { if(rows.length>1)throw Error("not unique"); return rows[0]??null; },
      take: async (n) =>
        rows
          .sort(
            (a, b) =>
              (descending ? -1 : 1) *
              ((indexName === "by_published_source_date"
                ? (a.date ?? a._creationTime)
                : indexName === "by_status_checkout_paid_at"
                ? (a.checkoutPaidAt ?? a._creationTime)
                : (a.at ?? a._creationTime)) -
               (indexName === "by_published_source_date"
                ? (b.date ?? b._creationTime)
                : indexName === "by_status_checkout_paid_at"
                ? (b.checkoutPaidAt ?? b._creationTime)
                : (b.at ?? b._creationTime)) ||
                (["by_booking_account_sender_at", "by_booking_sender_kind_leg_at"].includes(indexName) ? a._creationTime - b._creationTime : 0)),
          )
          .slice(0, n),
      paginate: async ({ numItems, cursor }) => {
        const indexKey = row => indexName === "by_published_source_date"
          ? row.date ?? 0
          : row.at ?? row._creationTime;
        let boundary = null;
        if (cursor != null) {
          try {
            const parsed = JSON.parse(cursor);
            if (Array.isArray(parsed) && parsed.length === 2) boundary = parsed;
          } catch {}
        }
        const compare = (left, right) => (descending ? -1 : 1) *
          ((indexKey(left) - indexKey(right)) || String(left._id).localeCompare(String(right._id)));
        rows.sort(compare);
        const candidates = boundary
          ? rows.filter(row => compare(row, {
            [indexName === "by_published_source_date" ? "date" : "at"]: boundary[0],
            _creationTime: boundary[0],
            _id: boundary[1],
          }) > 0)
          : rows;
        if (!boundary && cursor != null && !Number.isNaN(Number(cursor))) {
          const start = Number(cursor);
          const page = candidates.slice(start, start + numItems);
          return { page, isDone: start + numItems >= candidates.length, continueCursor: String(start + numItems) };
        }
        const page = candidates.slice(0, numItems);
        const last = page.at(-1);
        return {
          page,
          isDone: candidates.length <= numItems,
          continueCursor: last ? JSON.stringify([indexKey(last), last._id]) : cursor ?? "",
        };
      },
      async *[Symbol.asyncIterator]() {
        const indexFields = {
          by_account_chat_updated: ["accountId", "chatUpdatedAt"],
          by_account_guest_chat_updated: ["accountId", "guestEmail", "chatUpdatedAt"],
        }[indexName] ?? [];
        const ordered = [...rows].sort((left,right) => {
          for (const field of [...indexFields, "_creationTime", "_id"]) {
            const leftValue = left[field], rightValue = right[field];
            if (leftValue === rightValue) continue;
            return (descending ? -1 : 1) * (leftValue === undefined ? -1 : rightValue === undefined ? 1 : leftValue < rightValue ? -1 : 1);
          }
          return 0;
        });
        for (const row of ordered) yield row;
      },
    };
    return query;
  },
};
function compareIndexValues(left, right) {
  if (left === right) return 0;
  if (left === undefined) return -1;
  if (right === undefined) return 1;
  return left < right ? -1 : 1;
}
module.exports = {
  load,
  db,
  put,
  putFreshSharedStock: () => {
    const now = Date.now();
    const prior = (tables.get("rmv2_sync_state") ?? []).find(row => row.key === "shared-stock-v1");
    const fields = {
      key: "shared-stock-v1",
      status: "ok",
      lastSyncedAt: now,
      cursor: JSON.stringify({ version: 2, turnaroundBufferMinutes: 60, checkedAt: now }),
    };
    if (prior) { Object.assign(prior, fields); return prior; }
    return put("rmv2_sync_state", fields);
  },
  tables,
  docs,
  paidDiditFixture: (start, now = Date.now()) => ({
    paidConfirmedAt: now - 2_000,
    checkoutPaidAt: now - 2_000,
    idVerifiedAt: now - 1_000,
    verificationProvider: "didit",
    idVerificationSource: "didit",
    idVerifyStatus: "verified",
    verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
    pickupTime: "10:00",
    returnTime: "18:00",
    lineItems: [{ start }],
  }),
  confirmSyntheticSwapStock: (id) => {
    const requestId=`fixture-${id}`,fingerprint='synthetic';
    put('swap_stock_operations',{swapId:id,operation:'acquire',state:'confirmed',receipt:{requestId,fingerprint}});
    put('swap_stock_operations',{swapId:id,operation:'beginExecution',state:'confirmed',receipt:{state:'execution_started'},request:{args:{id:requestId,fingerprint,executionKey:`swap_execution_${id}`}}});
  },
  setMock: (name, value) => mocks.set(name, value),
};
