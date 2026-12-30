/** Schedule a recovery worker immediately, or after a retry delay. */
export async function kickRecovery(
  ctx: { scheduler: { runAfter: (delayMs: number, ref: any, args: Record<string, unknown>) => Promise<unknown> } },
  delayMs: number,
  ref: any,
  args: Record<string, unknown> = {},
) {
  await ctx.scheduler.runAfter(Math.max(0, delayMs), ref, args);
}
