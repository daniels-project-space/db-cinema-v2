export function assertRentalCreditReservationIntegrity(reservation: any) {
  const total = reservation?.amountPence;
  if (!Number.isSafeInteger(total) || total <= 0 || !Array.isArray(reservation.allocations) || !reservation.allocations.length)
    throw Error("Account-credit reservation needs reconciliation.");
  if (reservation.requestedPence !== undefined &&
      (!Number.isSafeInteger(reservation.requestedPence) || reservation.requestedPence < total))
    throw Error("Account-credit reservation needs reconciliation.");
  const seen = new Set<string>();
  let sum = 0;
  for (const allocation of reservation.allocations) {
    const id = allocation?.creditId;
    const amount = allocation?.amountPence;
    if (!id || seen.has(String(id)) || !Number.isSafeInteger(amount) || amount <= 0 || !["refund", "earned"].includes(allocation.kind))
      throw Error("Account-credit reservation needs reconciliation.");
    seen.add(String(id));
    sum += amount;
    if (!Number.isSafeInteger(sum)) throw Error("Account-credit reservation needs reconciliation.");
  }
  if (sum !== total) throw Error("Account-credit reservation needs reconciliation.");
  const restored = reservation.restoredPence ?? 0;
  if (!Number.isSafeInteger(restored) || restored < 0 || restored > total)
    throw Error("Account-credit reservation needs reconciliation.");
  if (reservation.restoredAllocations !== undefined && !Array.isArray(reservation.restoredAllocations))
    throw Error("Account-credit reservation needs reconciliation.");
  const originalAmounts = new Map<string, number>(reservation.allocations.map((allocation: any) => [String(allocation.creditId), allocation.amountPence]));
  const restoredIds = new Set<string>();
  let restoredSum = 0;
  for (const allocation of reservation.restoredAllocations ?? []) {
    const id = String(allocation?.creditId ?? ""), amount = allocation?.amountPence;
    if (!id || restoredIds.has(id) || !Number.isSafeInteger(amount) || amount <= 0 || amount > (originalAmounts.get(id) ?? 0))
      throw Error("Account-credit reservation needs reconciliation.");
    restoredIds.add(id);
    restoredSum += amount;
    if (!Number.isSafeInteger(restoredSum)) throw Error("Account-credit reservation needs reconciliation.");
  }
  if (restoredSum !== restored) throw Error("Account-credit reservation needs reconciliation.");
  if ((reservation.state === "restored" && restored !== total) ||
      (reservation.state === "consumed" && restored === total) ||
      ((reservation.state === "reserved" || reservation.state === "released") && restored !== 0))
    throw Error("Account-credit reservation needs reconciliation.");
}
