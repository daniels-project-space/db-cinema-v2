import type { GenericDatabaseReader } from "convex/server";
import type { DataModel, Id, TableNames } from "../_generated/dataModel";

// Stripe and Didit echo our document ids back as plain metadata strings. Reject
// missing, blank or malformed values here; the v.id() validator still checks the table.
const CONVEX_ID = /^\S{1,128}$/;

/** A typed id from provider metadata, or null when it is missing or malformed. Never throws. */
export function metaId<T extends TableNames>(_table: T, raw: unknown): Id<T> | null {
  return typeof raw === "string" && CONVEX_ID.test(raw) ? (raw as Id<T>) : null;
}

/** Same as metaId, for call sites that already reject the event when the id is unusable. */
export function requireMetaId<T extends TableNames>(table: T, raw: unknown): Id<T> {
  const id = metaId(table, raw);
  if (!id) throw new Error(`Provider metadata has no valid ${table} id.`);
  return id;
}

/** Inside queries and mutations, also confirm the id belongs to the table. */
export function normalizeMetaId<T extends TableNames>(db: GenericDatabaseReader<DataModel>, table: T, raw: unknown): Id<T> | null {
  return typeof raw === "string" ? db.normalizeId(table, raw) : null;
}
