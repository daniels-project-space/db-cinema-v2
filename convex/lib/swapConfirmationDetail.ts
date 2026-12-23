/** Describe every accepted change in both immediate and recovered confirmations. */
export function swapConfirmationDetail(swap: any) {
  const changes = Array.isArray(swap.changes) && swap.changes.length
    ? swap.changes
    : [{ oldLine: swap.oldLine, newLine: swap.newLine }];
  return changes.map((change: any) => {
    const oldLine = change.oldLine;
    if (change.action === "remove" || !change.newLine) {
      return `${oldLine?.qty ?? 1} × ${oldLine?.title ?? "Rental item"} → removed`;
    }
    return `${oldLine?.qty ?? 1} × ${oldLine?.title ?? "Rental item"} → ${change.newLine.qty ?? oldLine?.qty ?? 1} × ${change.newLine.title ?? "Replacement item"}`;
  }).join("; ").slice(0, 1200);
}
