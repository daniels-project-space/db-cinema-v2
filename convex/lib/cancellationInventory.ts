import { reservationPaymentUnresolved } from "./reservationPayment";

export async function assertCancellationInventoryRowsResolved(ctx: any, rows: any[]) {
  for (const row of rows) {
    if (row.status === "hold" && (row.extensionRequestId !== undefined || row.externalRef !== undefined) && await reservationPaymentUnresolved(ctx, row))
      throw Error("An unresolved rental operation holds inventory. Reconcile it before cancellation.");
    if (row.source === "site" && ["confirmed", "active"].includes(row.status) && (row.extensionRequestId !== undefined || row.externalRef !== undefined))
      throw Error("The rental inventory reference needs reconciliation before cancellation.");
  }
}
