import { internal } from "../_generated/api";
import { enqueueRentalReminderPlan } from "./rentalReminderPlanQueue";
/** Durable delivery state is committed in the same transaction as the rental. */
export async function queueRmv2Sync(
  ctx: any,
  bookingId: any,
  refreshReminders = true,
  options: { restartIncident?: boolean } = {},
) {
  const booking = await ctx.db.get(bookingId);
  if (!booking) throw Error("Cannot queue a missing rental");
  const revision = booking.rmv2Revision ?? 0;
  const incidentOpen = !options.restartIncident && ["pending", "attention"].includes(booking.rmv2SyncStatus ?? "");
  const incidentGeneration = incidentOpen
    ? booking.rmv2SyncIncidentGeneration ?? Math.max(1, revision)
    : Math.max(booking.rmv2SyncIncidentGeneration ?? 0, revision) + 1;
  await ctx.db.patch(bookingId, {
    rmv2Revision: revision + 1,
    rmv2SyncStatus: "pending",
    rmv2SyncAttempts: incidentOpen ? booking.rmv2SyncAttempts ?? 0 : 0,
    rmv2SyncIncidentGeneration: incidentGeneration,
    rmv2SyncDueAt: Date.now(),
    rmv2SyncError: undefined,
    rmv2SyncLeaseUntil: undefined,
  });
  if (refreshReminders) await enqueueRentalReminderPlan(ctx,bookingId);
  await ctx.scheduler.runAfter(0, internal.rmv2_webhook.push, { bookingId });
}
