import { internalMutation } from "./_generated/server";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";
import { SWEEPER_PROBES } from "./lib/sweeperDue";
import { SWEEPER_PROBES_MORE } from "./lib/sweeperDueMore";

/** Safety-net recovery: one transaction, kick a worker only when its queue has due work. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (!backgroundJobsEnabled()) return { kicked: 0, workers: [] as string[] };
    const now = Date.now();
    const workers: string[] = [];
    for (const probe of [...SWEEPER_PROBES, ...SWEEPER_PROBES_MORE]) {
      if (!await probe.due(ctx, now)) continue;
      await ctx.scheduler.runAfter(0, probe.worker, {});
      workers.push(String(probe.worker));
    }
    return { kicked: workers.length, workers };
  },
});
