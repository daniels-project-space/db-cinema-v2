export function assertUnpaidCancellationReceipt(receipt: {
  ok?: boolean;
  mode?: string;
  refundAmount?: number;
  creditAmount?: number;
} | null | undefined): void {
  if (receipt?.ok !== true || receipt.mode !== "none" || receipt.refundAmount !== 0 || receipt.creditAmount !== 0)
    throw Error("We couldn’t verify the checkout cancellation. Check your rental status or message the team.");
}
