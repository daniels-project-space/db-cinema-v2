import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";

type ScheduleLine = {
  listingId: Id<"listings">; start: number; end: number;
  lineInstanceId?: string; qty?: number;
  pickupTime?: string | null; returnTime?: string | null;
};
export type ScheduleAuditActor = {
  actor: "admin_shared_credential" | "admin_session" | "legacy_approval" | "unknown_legacy";
  actorDigest?: string;
};

// Call only after authorization. Shared credentials cannot identify a person.
export async function scheduleAdminActor(ctx: MutationCtx, scoped: boolean): Promise<ScheduleAuditActor> {
  if (!scoped) return { actor: "admin_shared_credential" };
  const identity = await ctx.auth.getUserIdentity();
  if (!identity || typeof identity.tokenIdentifier !== "string" || identity.tokenIdentifier.length > 512)
    throw Error("The authenticated administrator identity is unavailable.");
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity.tokenIdentifier));
  return { actor: "admin_session", actorDigest: Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("") };
}

export async function recordRentalScheduleAudit(ctx: MutationCtx, args: {
  bookingId: Id<"bookings">; operationId?: string; requestId?: string;
  kind?: "dates" | "pickup" | "return";
  actor: ScheduleAuditActor; previous: ScheduleLine[]; next: ScheduleLine[];
}) {
  const project = (lines: ScheduleLine[]) => lines.map(({ listingId, start, end, lineInstanceId, qty, pickupTime, returnTime }) => ({
    listingId, start, end,
    ...(lineInstanceId !== undefined ? { lineInstanceId } : {}),
    ...(qty !== undefined ? { qty } : {}),
    ...(pickupTime !== undefined ? { pickupTime } : {}),
    ...(returnTime !== undefined ? { returnTime } : {}),
  }));
  if (args.previous.length > 1000 || args.next.length > 1000) throw Error("Rental schedule is too large to audit safely.");
  await ctx.db.insert("rental_schedule_audits", {
    bookingId: args.bookingId,
    ...(args.operationId ? { operationId: args.operationId } : {}),
    ...(args.requestId ? { requestId: args.requestId } : {}),
    ...(args.kind ? { kind: args.kind } : {}),
    ...args.actor, previous: project(args.previous), next: project(args.next), createdAt: Date.now(),
  });
}
