export function assertSwapRefundIdentity(swap: any, job: any) {
  const amount = swap?.quote?.deltaPence;
  if (!swap?._id || !swap.refundJobId || !job || job._id !== swap.refundJobId ||
      job.bookingId !== swap.bookingId || job.expectedAccountId !== swap.accountId ||
      job.requestId !== `swap-${swap._id}` || !Number.isSafeInteger(amount) || amount >= 0 ||
      job.amountPence !== -amount)
    throw Error("The equipment refund is not linked to this change. Keep it locked for review.");
}
