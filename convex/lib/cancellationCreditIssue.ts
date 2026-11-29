export async function cancellationCreditIssue(ctx: any, booking: any, accountId?: any) {
  const issue = await ctx.db.query("credit_issues")
    .withIndex("by_request", (query: any) => query.eq("requestId", `rental-cancellation-${booking._id}`))
    .unique();
  if (!issue) return null;
  const ownerId = accountId ?? booking.accountId;
  if (!ownerId) return null;
  if (issue.bookingId !== booking._id || issue.accountId !== ownerId || (booking.accountId && booking.accountId !== ownerId))
    throw Error("Cancellation credit receipt does not match this rental.");
  return issue;
}
