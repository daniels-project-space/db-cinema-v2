import { internal } from "../_generated/api";
import { enqueueRentalReminderPlan } from "./rentalReminderPlanQueue";
import { loadBookingProjection } from "../rmv2_sync";

const canonicalJson = (value: any): any => Array.isArray(value) ? value.map(canonicalJson) :
  value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalJson(value[key])])) : value;

/** SHA-256 of what Rental Manager would receive at the next revision, minus the
 * revision itself. Undefined when it cannot be computed; the caller then bumps. */
export async function rmv2ProjectionFingerprint(ctx: any, booking: any): Promise<string | undefined> {
  try {
    const projection: any = await loadBookingProjection(ctx, { ...booking, rmv2Revision: (booking.rmv2Revision ?? 0) + 1 });
    const { revision: _revision, stockReviewFingerprint: _reviewFingerprint, ...facts } = projection ?? {};
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(canonicalJson(facts))));
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    return undefined;
  }
}

const rmv2IncidentEventPrefixes = [
  "paid-stock-capacity-conflict",
  "rental-stock-reconciliation",
  "paid-stock-unconfirmed",
  "stock-sync-risk",
  "rental-manager-sync",
];

export function rmv2SyncIncidentGeneration(eventKey: string, bookingId: any) {
  const bookingKey = String(bookingId);
  for (const prefix of rmv2IncidentEventPrefixes) {
    const start = `${prefix}:${bookingKey}:`;
    if (!eventKey.startsWith(start)) continue;
    const remainder = eventKey.slice(start.length);
    const [generationText, suffix, extra] = remainder.split(":");
    if (!/^\d+$/.test(generationText) || extra !== undefined) return null;
    if (prefix === "rental-manager-sync" ? suffix !== undefined && !["retrying", "attention"].includes(suffix) : suffix !== undefined) return null;
    const generation = Number(generationText);
    return Number.isSafeInteger(generation) && generation > 0 ? generation : null;
  }
  return null;
}

export type Rmv2SyncIncidentStage = "initial" | "retrying" | "attention";

export function rmv2SyncIncidentStage(eventKey: string, bookingId: any): Rmv2SyncIncidentStage | null {
  const generation = rmv2SyncIncidentGeneration(eventKey, bookingId);
  if (generation === null) return null;
  const stagePrefix = `rental-manager-sync:${String(bookingId)}:${generation}:`;
  if (eventKey === `${stagePrefix}retrying`) return "retrying";
  if (eventKey === `${stagePrefix}attention`) return "attention";
  return "initial";
}

export function isRmv2SyncProgressNotice(notification: { kind: string; eventKey: string; bookingId?: unknown }) {
  return notification.kind === "checkout_failure" && !!notification.bookingId &&
    rmv2SyncIncidentStage(notification.eventKey, notification.bookingId) === "retrying";
}

export function rmv2SyncIncidentEventKeys(bookingId: any, generation: number, stage?: Rmv2SyncIncidentStage) {
  const bookingKey = String(bookingId);
  const stages: Record<Rmv2SyncIncidentStage, string[]> = {
    initial: [
      `paid-stock-capacity-conflict:${bookingKey}:${generation}`,
      `rental-stock-reconciliation:${bookingKey}:${generation}`,
      `paid-stock-unconfirmed:${bookingKey}:${generation}`,
      `stock-sync-risk:${bookingKey}:${generation}`,
      `rental-manager-sync:${bookingKey}:${generation}`,
    ],
    retrying: [`rental-manager-sync:${bookingKey}:${generation}:retrying`],
    attention: [`rental-manager-sync:${bookingKey}:${generation}:attention`],
  };
  return stage ? stages[stage] : [...stages.initial, ...stages.retrying, ...stages.attention];
}

export async function rmv2SyncIncidentNotifications(ctx: any, bookingId: any, generation: number, stage?: Rmv2SyncIncidentStage) {
  const allRows = (await Promise.all(rmv2SyncIncidentEventKeys(bookingId, generation).map((eventKey) =>
    ctx.db.query("admin_notifications").withIndex("by_event", (q: any) => q.eq("eventKey", eventKey)).collect(),
  ))).flat();
  allRows.sort((left: any, right: any) =>
    (left.createdAt ?? 0) - (right.createdAt ?? 0) ||
    (left._creationTime ?? 0) - (right._creationTime ?? 0) ||
    String(left._id).localeCompare(String(right._id)),
  );
  const rows = stage
    ? allRows.filter((row: any) => stage === "attention"
      ? rmv2SyncIncidentStage(row.eventKey, bookingId) === "attention"
      : rmv2SyncIncidentStage(row.eventKey, bookingId) !== "attention")
    : allRows;
  return { rows, allRows, canonical: rows[0] ?? null };
}

export async function isCanonicalRmv2SyncIncidentNotification(ctx: any, notification: any) {
  if (!notification?.bookingId || notification.kind !== "checkout_failure") return true;
  const generation = rmv2SyncIncidentGeneration(notification.eventKey, notification.bookingId);
  if (generation === null) return true;
  const stage = rmv2SyncIncidentStage(notification.eventKey, notification.bookingId);
  if (!stage) return true;
  const booking = await ctx.db.get(notification.bookingId);
  if (!booking) return false;
  const activeGeneration = booking.rmv2SyncIncidentGeneration;
  if (Number.isSafeInteger(activeGeneration) && activeGeneration !== generation) return false;
  // Older bookings used the rental revision as the incident key. Without a
  // stored generation, an alert for a different revision cannot be proven
  // current and must not be sent again by a recovering notification worker.
  if (!Number.isSafeInteger(activeGeneration) &&
      (!Number.isSafeInteger(booking.rmv2Revision) || booking.rmv2Revision !== generation)) return false;
  // Only an open sync can justify another notification. An absent status or
  // a delivered revision is not evidence that an old queued alert is current.
  if (!["pending", "attention"].includes(booking.rmv2SyncStatus ?? "")) return false;
  if (stage === "retrying" && (booking.rmv2SyncAttempts ?? 0) < 3) return false;
  if (stage === "attention" && (booking.rmv2SyncStatus !== "attention" || (booking.rmv2SyncAttempts ?? 0) < 12)) return false;
  if (stage !== "attention" && booking.rmv2SyncStatus === "attention" && (booking.rmv2SyncAttempts ?? 0) >= 12) {
    const escalation = await rmv2SyncIncidentNotifications(ctx, notification.bookingId, generation, "attention");
    if (escalation.canonical) return false;
  }
  const group = await rmv2SyncIncidentNotifications(ctx, notification.bookingId, generation, stage);
  return group.canonical?._id === notification._id;
}

export async function resolveRmv2SyncIncidentNotifications(ctx: any, bookingId: any, generation: number) {
  const { allRows } = await rmv2SyncIncidentNotifications(ctx, bookingId, generation);
  for (const notification of allRows) {
    if (!notification.read) await ctx.db.patch(notification._id, { read: true });
  }
}

/** Durable delivery state is committed in the same transaction as the rental. */
export async function queueRmv2Sync(
  ctx: any,
  bookingId: any,
  refreshReminders = true,
  options: { restartIncident?: boolean } = {},
) {
  const booking = await ctx.db.get(bookingId);
  if (!booking) throw Error("Cannot queue a missing rental");
  if (booking.activeDateStockTransferId) throw Error("The rental date change is syncing with Rental Manager; wait for its exact stock receipt before sending another mirror update.");
  if (booking.activeExtensionId) {
    const extension = await ctx.db.get(booking.activeExtensionId);
    if (extension?.managerExtensionStock && !extension.managerExtensionStock.acknowledgedAt)
      throw Error("The rental extension is syncing with Rental Manager. Wait for its stock receipt before changing the rental.");
  }
  if (booking.activeAdditionId) {
    const addition = await ctx.db.get(booking.activeAdditionId);
    if (addition?.managerAdditionStock && !addition.managerAdditionStock.acknowledgedAt)
      throw Error("The equipment addition is syncing with Rental Manager. Wait for its stock receipt before changing the rental.");
  }
  const revision = booking.rmv2Revision ?? 0;
  const status = booking.rmv2SyncStatus ?? "";
  const attempts = booking.rmv2SyncAttempts ?? 0;
  // Same Manager payload as an exhausted or already delivered revision: keep
  // it. Re-bumping unchanged rentals is what drove revisions into the hundreds
  // while deliveries failed. A pending delivery keeps its edit semantics.
  const fingerprint = await rmv2ProjectionFingerprint(ctx, booking);
  if (!options.restartIncident && fingerprint !== undefined && fingerprint === booking.rmv2ProjectionFingerprint &&
      (status === "attention" || (status === "delivered" && booking.rmv2DeliveredRevision === revision))) {
    await ctx.scheduler.runAfter(0, internal.rmv2Delivery.requeueIfProjectionChanged, { bookingId, revision, fingerprint });
    if (refreshReminders) await enqueueRentalReminderPlan(ctx, bookingId);
    return;
  }
  const exhaustedIncident = !options.restartIncident && ["pending", "attention"].includes(status) && attempts >= 12;
  if (exhaustedIncident) {
    const activeLease = (booking.rmv2SyncLeaseUntil ?? 0) > Date.now();
    await ctx.db.patch(bookingId, {
      rmv2Revision: revision + 1,
      rmv2ProjectionFingerprint: fingerprint,
      rmv2SyncStatus: "attention",
      rmv2SyncIncidentGeneration: booking.rmv2SyncIncidentGeneration ?? Math.max(1, revision),
      rmv2SyncDueAt: undefined,
      ...(!activeLease ? { rmv2SyncLeaseUntil: undefined } : {}),
    });
    if (refreshReminders) await enqueueRentalReminderPlan(ctx, bookingId);
    return;
  }
  const incidentOpen = !options.restartIncident && ["pending", "attention"].includes(booking.rmv2SyncStatus ?? "");
  const incidentGeneration = incidentOpen
    ? booking.rmv2SyncIncidentGeneration ?? Math.max(1, revision)
    : Math.max(booking.rmv2SyncIncidentGeneration ?? 0, revision) + 1;
  const now = Date.now();
  // An ordinary rental edit supersedes the payload, not the retry budget or
  // the current transport lease. Let the due worker send the latest revision.
  const leaseUntil = incidentOpen && (booking.rmv2SyncLeaseUntil ?? 0) > now
    ? booking.rmv2SyncLeaseUntil : undefined;
  const dueAt = incidentOpen
    ? Math.max(now, booking.rmv2SyncDueAt ?? 0, leaseUntil ?? 0)
    : now;
  await ctx.db.patch(bookingId, {
    rmv2Revision: revision + 1,
    rmv2ProjectionFingerprint: fingerprint,
    rmv2SyncStatus: "pending",
    rmv2SyncAttempts: incidentOpen ? booking.rmv2SyncAttempts ?? 0 : 0,
    rmv2SyncIncidentGeneration: incidentGeneration,
    rmv2SyncDueAt: dueAt,
    rmv2SyncError: options.restartIncident ? undefined : booking.rmv2SyncError,
    rmv2SyncLeaseUntil: leaseUntil,
  });
  if (refreshReminders) await enqueueRentalReminderPlan(ctx,bookingId);
  if (dueAt === now) await ctx.scheduler.runAfter(0, internal.rmv2_webhook.push, { bookingId });
}
