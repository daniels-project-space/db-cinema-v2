type CartStorage = Pick<Storage, "getItem" | "setItem">;
type CartLocks = Pick<LockManager, "request">;

export type CartWriteResult = "written" | "conflict" | "unavailable";

export type CartSnapshot = {
  basket: string | null;
  promo: string | null;
  membership: string | null;
};

export async function transactCartSnapshot<Result>(
  storage: CartStorage,
  locks: CartLocks | undefined,
  key: string,
  legacyKeys: { basket: string; promo: string; membership: string },
  operation: (snapshot: CartSnapshot) => { snapshot: CartSnapshot; result: Result },
): Promise<{ status: "written"; result: Result; snapshot: CartSnapshot } | { status: "unavailable" }> {
  if (!locks) return { status: "unavailable" };
  return locks.request(`dbc:cart:${key}`, { mode: "exclusive" }, () => {
    const stored = storage.getItem(key);
    const legacy = {
      basket: storage.getItem(legacyKeys.basket),
      promo: storage.getItem(legacyKeys.promo),
      membership: storage.getItem(legacyKeys.membership),
    };
    let current: CartSnapshot;
    if (stored === null) {
      current = legacy;
    } else {
      const parsed: unknown = JSON.parse(stored);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw Error("Your saved basket could not be safely read.");
      const value = parsed as Record<string, unknown>;
      if (![value.basket, value.promo, value.membership].every((field) => field === null || typeof field === "string")) throw Error("Your saved basket could not be safely read.");
      if (!value.legacy || typeof value.legacy !== "object" || JSON.stringify(value.legacy) !== JSON.stringify(legacy)) throw Error("Your basket changed in an older tab. Close it and reload before continuing.");
      current = { basket: value.basket as string | null, promo: value.promo as string | null, membership: value.membership as string | null };
    }
    const next = operation(current);
    storage.setItem(key, JSON.stringify({ ...next.snapshot, legacy }));
    return { status: "written", result: next.result, snapshot: next.snapshot };
  });
}

export async function writeCartIfUnchanged(
  storage: CartStorage,
  locks: CartLocks | undefined,
  key: string,
  expected: string | null,
  next: string,
): Promise<CartWriteResult> {
  if (!locks) return "unavailable";
  return locks.request(`dbc:cart:${key}`, { mode: "exclusive" }, () => {
    if (storage.getItem(key) !== expected) return "conflict";
    storage.setItem(key, next);
    return "written";
  });
}
