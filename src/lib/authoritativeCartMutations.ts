import { createCartMutationQueue } from "./cartMutationQueue";

type Basket<Line, Membership> = { revision: number; fingerprint: string; snapshot: { items: Line[]; promo: string | null; membership: Membership | null } };
type Prepared<Line, Item, Membership> = { capability: string; basket: Basket<Line, Membership>; items: Item[] };

export function assertCartMutationCurrent(isCurrent?: () => boolean) {
  if (isCurrent && !isCurrent()) throw Error("Your request changed before the basket could be updated.");
}

export function createAuthoritativeCartMutations<Line, Item, Membership>(options: {
  prepare: () => Promise<Prepared<Line, Item, Membership>>;
  execute: (capability: string, revision: number, requestId: string, command: { type: "commit"; snapshot: Basket<Line, Membership>["snapshot"] }, isCurrent?: () => boolean) => Promise<{ basket: Basket<Line, Membership>; items: Item[] }>;
  line: (item: Item) => Line;
  install: (result: { basket: Basket<Line, Membership>; items: Item[] }) => void;
  requestId: () => string;
  enqueue?: ReturnType<typeof createCartMutationQueue>;
}) {
  const enqueue = options.enqueue ?? createCartMutationQueue();
  return function mutate<Result>(operation: (items: Item[], snapshot: Basket<Line, Membership>["snapshot"]) => { items: Item[]; result: Result; unchanged?: boolean; clearBasket?: boolean; clearMembership?: boolean; promo?: string | null }, isCurrent?: () => boolean): Promise<Result> {
    return enqueue(async () => {
      assertCartMutationCurrent(isCurrent);
      const current = await options.prepare();
      assertCartMutationCurrent(isCurrent);
      const next = operation(current.items, current.basket.snapshot);
      if (next.unchanged) return next.result;
      const committed = await options.execute(current.capability, current.basket.revision, options.requestId(), {
        type: "commit",
        snapshot: { ...current.basket.snapshot, items: next.items.map(options.line), ...(next.promo !== undefined ? { promo: next.promo } : {}), ...(next.clearMembership ? { membership: null } : {}), ...(next.clearBasket ? { promo: null, membership: null } : {}) },
      }, isCurrent);
      options.install(committed);
      return next.result;
    });
  };
}
