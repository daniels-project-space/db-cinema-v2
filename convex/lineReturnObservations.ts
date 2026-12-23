import { mutation } from "./_generated/server";
import { v } from "convex/values";
import { assertAdminScopeSession } from "./adminAccountSessionV2";
import { projectItemHandover } from "./lib/projectItemHandover";

/** Preparatory observations only. They neither release stock nor settle a rental. */
export const record = mutation({
  args: { token: v.string(), bookingId: v.id("bookings"), bookingRevision: v.number(), requestId: v.string(), observedAt: v.number(),
    lines: v.array(v.object({ lineInstanceId: v.string(), physicallyReturned: v.number(), missing: v.number() })) },
  handler: async (ctx, args) => {
    if (process.env.LINE_RETURN_OBSERVATIONS_ENABLED !== "enabled") throw Error("Return observations are unavailable.");
    await assertAdminScopeSession(ctx, args.token, "rentals:write");
    const identity = await ctx.auth.getUserIdentity();
    const owner = process.env.LINE_RETURN_OBSERVATIONS_OWNER_IDENTITY;
    if (!identity || typeof identity.tokenIdentifier !== "string" || !owner || owner.length > 512 || identity.tokenIdentifier !== owner) throw Error("Owner authorization is required.");
    if (!/^[A-Za-z0-9_-]{16,80}$/.test(args.requestId) || !Number.isSafeInteger(args.bookingRevision) || args.bookingRevision < 1 ||
        !Number.isSafeInteger(args.observedAt) || args.observedAt <= 0 || args.observedAt > Date.now() || !args.lines.length || args.lines.length > 100)
      throw Error("Invalid return observation.");
    const encoder = new TextEncoder();
    const digest = await crypto.subtle.digest("SHA-256", encoder.encode(identity.tokenIdentifier));
    const actorHash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    const requested = [...args.lines].sort((a, b) => a.lineInstanceId.localeCompare(b.lineInstanceId));
    const existing = await ctx.db.query("rental_line_return_observations").withIndex("by_request", q => q.eq("requestId", args.requestId)).take(2);
    if (existing.length > 1) throw Error("Return observation needs reconciliation.");
    if (existing.length) {
      const saved = existing[0];
      const prior = saved.lines.map(({lineInstanceId, physicallyReturned, missing}) => ({lineInstanceId, physicallyReturned, missing}));
      if (saved.bookingId !== args.bookingId || saved.bookingRevision !== args.bookingRevision || saved.actorHash !== actorHash || saved.observedAt !== args.observedAt || JSON.stringify(prior) !== JSON.stringify(requested)) throw Error("Request ID belongs to a different observation.");
      return { recorded: true, replayed: true, sequence: saved.sequence };
    }
    const booking = await ctx.db.get(args.bookingId);
    if (!booking || booking.status !== "active" || booking.returnDecision || booking.cancellationDecision || booking.rmv2Revision !== args.bookingRevision || !booking.pickedUpAt || args.observedAt < booking.pickedUpAt) throw Error("The rental changed; review its current revision.");
    const handover = await projectItemHandover(ctx, booking);
    if (!handover || handover.length !== requested.length) throw Error("Pickup custody needs reconciliation.");
    const byLine = new Map(handover.map(line => [line.lineInstanceId, line.handedOver]));
    const seen = new Set<string>();
    const lines = requested.map(line => {
      const handedOver = byLine.get(line.lineInstanceId);
      if (!line.lineInstanceId || seen.has(line.lineInstanceId) || handedOver === undefined || !Number.isSafeInteger(line.physicallyReturned) || !Number.isSafeInteger(line.missing) || line.physicallyReturned < 0 || line.missing < 0 || line.physicallyReturned + line.missing > handedOver) throw Error("Return quantities need reconciliation.");
      seen.add(line.lineInstanceId);
      return { ...line, handedOver };
    });
    const history = await ctx.db.query("rental_line_return_observations").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).take(501);
    if (history.length > 500) throw Error("Return observation history needs reconciliation.");
    history.sort((a, b) => a.sequence - b.sequence);
    if (history.some((entry, index) => entry.sequence !== index + 1 || entry.bookingRevision !== args.bookingRevision)) throw Error("Return observation history needs reconciliation.");
    const prior = history.at(-1);
    if (prior) {
      if (args.observedAt < prior.observedAt || prior.lines.length !== lines.length) throw Error("Return observation is older than the recorded evidence.");
      for (let i = 0; i < lines.length; i++) if (prior.lines[i].lineInstanceId !== lines[i].lineInstanceId || prior.lines[i].handedOver !== lines[i].handedOver || prior.lines[i].physicallyReturned > lines[i].physicallyReturned) throw Error("Return observation needs reconciliation.");
    }
    const sequence = history.length + 1;
    await ctx.db.insert("rental_line_return_observations", { bookingId: args.bookingId, bookingRevision: args.bookingRevision, requestId: args.requestId, actorHash, observedAt: args.observedAt, recordedAt: Date.now(), sequence, lines });
    return { recorded: true, replayed: false, sequence };
  },
});
