export type LegacyBasketState = { basket: string | null; promo: string | null; membership: string | null };

export class LegacyBasketConflict extends Error {
  constructor(readonly operationMayHaveCommitted: boolean) {
    super("Your basket changed in an older tab. Close the older tab and review your basket before continuing.");
    this.name = "LegacyBasketConflict";
  }
}

export class BasketOperationUncertain extends Error {
  constructor(readonly originalError: unknown) {
    super("The basket update could not be confirmed. Refresh the basket before trying again.");
    this.name = "BasketOperationUncertain";
  }
}

export function readLegacyBasketState(storage: Pick<Storage, "getItem">): LegacyBasketState {
  return { basket: storage.getItem("dbc_cart_v1"), promo: storage.getItem("dbc_promo_v1"), membership: storage.getItem("dbc_membership_selection_v1") };
}

export function assertLegacyBasketUnchanged(storage: Pick<Storage, "getItem">, baseline: LegacyBasketState, operationMayHaveCommitted = false) {
  const current = readLegacyBasketState(storage);
  if (current.basket !== baseline.basket || current.promo !== baseline.promo || current.membership !== baseline.membership) throw new LegacyBasketConflict(operationMayHaveCommitted);
}

export async function runLegacyFencedBasketOperation<T>(storage: Pick<Storage, "getItem">, baseline: LegacyBasketState, operation: () => Promise<T>): Promise<T> {
  assertLegacyBasketUnchanged(storage, baseline);
  let result: T;
  try {
    result = await operation();
  } catch (error) {
    throw new BasketOperationUncertain(error);
  }
  assertLegacyBasketUnchanged(storage, baseline, true);
  return result;
}
