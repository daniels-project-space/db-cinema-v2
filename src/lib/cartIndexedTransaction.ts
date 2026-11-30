import type { CartSnapshot } from "./cartStorageTransaction";

type LegacyKeys = { basket: string; promo: string; membership: string };
type StoredSnapshot = CartSnapshot & { legacy: CartSnapshot };

function validSnapshot(value: unknown): value is CartSnapshot {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return [candidate.basket, candidate.promo, candidate.membership].every(field => field === null || typeof field === "string");
}

export async function transactIndexedCartSnapshot<Result>(
  database: IDBDatabase,
  storage: Pick<Storage, "getItem">,
  key: string,
  legacyKeys: LegacyKeys,
  operation: (snapshot: CartSnapshot) => { snapshot: CartSnapshot; result: Result },
): Promise<{ status: "written"; result: Result; snapshot: CartSnapshot }> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction("snapshots", "readwrite");
    let output: { status: "written"; result: Result; snapshot: CartSnapshot } | undefined;
    let failure: unknown;
    transaction.oncomplete = () => output ? resolve(output) : reject(Error("Basket transaction did not complete."));
    transaction.onabort = () => reject(failure ?? transaction.error ?? Error("Basket transaction failed."));
    const request = transaction.objectStore("snapshots").get(key);
    request.onsuccess = () => {
      try {
        const legacy = { basket: storage.getItem(legacyKeys.basket), promo: storage.getItem(legacyKeys.promo), membership: storage.getItem(legacyKeys.membership) };
        const stored = request.result as StoredSnapshot | undefined;
        if (stored !== undefined && (!validSnapshot(stored) || !validSnapshot(stored.legacy))) throw Error("Your saved basket could not be safely read.");
        if (stored !== undefined && JSON.stringify(stored.legacy) !== JSON.stringify(legacy)) throw Error("Your basket changed in an older tab. Close it and reload before continuing.");
        const current = stored !== undefined ? { basket: stored.basket, promo: stored.promo, membership: stored.membership } : legacy;
        const next = operation(current);
        if (!next || !validSnapshot(next.snapshot)) throw Error("Your basket could not be safely updated.");
        transaction.objectStore("snapshots").put({ ...next.snapshot, legacy }, key);
        output = { status: "written", result: next.result, snapshot: next.snapshot };
      } catch (error) { failure = error; transaction.abort(); }
    };
  });
}

export function openIndexedCartDatabase(indexedDB: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("dbc-cart-transaction-prototype", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("snapshots");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? Error("Basket storage is unavailable."));
    request.onblocked = () => reject(Error("Basket storage is blocked by another tab."));
  });
}

export async function clearIndexedCartSnapshotIfUnchanged(
  database: IDBDatabase,
  storage: Pick<Storage, "getItem">,
  key: string,
  legacyKeys: LegacyKeys,
  expected: CartSnapshot,
): Promise<boolean> {
  if (!validSnapshot(expected)) throw Error("The paid basket could not be safely checked.");
  const outcome = await transactIndexedCartSnapshot(database, storage, key, legacyKeys, current => {
    const matches = current.basket === expected.basket && current.promo === expected.promo && current.membership === expected.membership;
    return { snapshot: matches ? { basket: "[]", promo: null, membership: null } : current, result: matches };
  });
  return outcome.result;
}
