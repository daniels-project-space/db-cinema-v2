import { checkoutDemand } from "../shared/checkoutDemand";
import { internalMutation, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { listingImages } from "./lib/catalogImages";
import { checkAdminToken } from "./adminAuth";
import { isMarketingOnly } from "./lib/marketingInventory";
import { membershipActiveNow, membershipTierFor } from "../shared/membership";
import { projectItemHandover } from "./lib/projectItemHandover";
import { bookingRentalCashLedger, bookingRentalRevenueBreakdown } from "./lib/rentalRevenue";
import { rentalCashTiming } from "./lib/rentalCashTiming";
import { londonDateIso } from "../src/lib/dates";
import { londonRentalInstant } from "../shared/rentalWindow";
import { expectedCheckoutPaymentPence, hasCheckoutPaymentProof } from "./lib/cleanCompletedRental";
import { readAgreementSnapshot } from "../shared/rentalAgreement";
import { requiresDroneLicence } from "./lib/droneVerification";
import { CHECKOUT_ATTEMPT_PREFIX, COMPLETE_SEARCH_FILTERED, COMPLETE_SEARCH_HIT, COMPLETE_SEARCH_MISS, isAnalyticsTextSearch, isCheckoutAttemptId, isCheckoutStage, isExcludedAnalyticsEvent, isSensitiveAnalyticsSearchTerm } from "../shared/analyticsTraffic";
import { isPaidPendingVerificationBooking, paidCheckoutStockReviewPending } from "../shared/renterRentalActionGate";
import { bump } from "./rateLimit";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";

/** Record a first-party event (views, funnel steps, zero-result searches). */
export const track = mutation({
  args: {
    type: v.string(),
    path: v.optional(v.string()),
    sessionId: v.optional(v.string()),
    listingId: v.optional(v.string()),
    title: v.optional(v.string()),
    qty: v.optional(v.number()),
  },
  handler: async (ctx, { type, path, sessionId, listingId, title, qty }) => {
    // lightweight hardening on this open endpoint: bound the payload so it can't be used
    // to inject huge/arbitrary rows that pollute analytics. Legit event names are short
    // slugs. (Full per-session/IP rate-limiting is a separate task.)
    if (typeof type !== "string" || type.length === 0 || type.length > 40 || !/^[a-z0-9_.:-]+$/i.test(type)) return;
    if (sessionId?.startsWith(CHECKOUT_ATTEMPT_PREFIX)) {
      if (!isCheckoutAttemptId(sessionId) || !isCheckoutStage(type) || path !== undefined || listingId !== undefined || title !== undefined || qty !== undefined) return;
    }
    const p = typeof path === "string" ? path.slice(0, 200) : undefined;
    if (isAnalyticsTextSearch(type) && isSensitiveAnalyticsSearchTerm(p ?? "")) return;
    if (isExcludedAnalyticsEvent({ path: p, sessionId })) return;
    const s = typeof sessionId === "string" ? sessionId.slice(0, 80) : undefined;
    const li = typeof listingId === "string" ? listingId.slice(0, 60) : undefined;
    const t = typeof title === "string" ? title.slice(0, 120) : undefined;
    const q = typeof qty === "number" && qty > 0 ? Math.min(Math.round(qty), 100) : undefined;
    await ctx.db.insert("events", { type, path: p, sessionId: s, listingId: li, title: t, qty: q, at: Date.now() });
  },
});

const gafferCallEventKinds = [
  "connected",
  "conversation_metadata",
  "interruption",
  "agent_correction",
  "agent_response_start",
  "agent_response_stop",
  "agent_speaking_start",
  "agent_speaking_stop",
  "disconnected",
] as const;
type GafferCallEventKind = (typeof gafferCallEventKinds)[number];

const initialGafferCallEventCounts = {
  connected: 0,
  conversationMetadata: 0,
  interruption: 0,
  agentCorrection: 0,
  agentResponseStart: 0,
  agentResponseStop: 0,
  agentSpeakingStart: 0,
  agentSpeakingStop: 0,
  disconnected: 0,
};
const gafferCallEventCountKey: Record<GafferCallEventKind, keyof typeof initialGafferCallEventCounts> = {
  connected: "connected",
  conversation_metadata: "conversationMetadata",
  interruption: "interruption",
  agent_correction: "agentCorrection",
  agent_response_start: "agentResponseStart",
  agent_response_stop: "agentResponseStop",
  agent_speaking_start: "agentSpeakingStart",
  agent_speaking_stop: "agentSpeakingStop",
  disconnected: "disconnected",
};
const MAX_GAFFER_CALL_EVENTS = 512;
const MAX_GAFFER_CALL_TIMELINE = 128;
const GAFFER_CALL_TELEMETRY_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Metadata-only browser telemetry for diagnosing voice turn interruptions.
 * The public mutation accepts a strict event allowlist and never accepts text,
 * audio, arbitrary payloads, or provider credentials.
 */
export const recordGafferCallTelemetry = mutation({
  args: {
    callKey: v.string(),
    kind: v.union(
      v.literal("connected"),
      v.literal("conversation_metadata"),
      v.literal("interruption"),
      v.literal("agent_correction"),
      v.literal("agent_response_start"),
      v.literal("agent_response_stop"),
      v.literal("agent_speaking_start"),
      v.literal("agent_speaking_stop"),
      v.literal("disconnected"),
    ),
    sequence: v.number(),
    occurredAt: v.number(),
    conversationId: v.optional(v.string()),
    providerEventId: v.optional(v.number()),
    agentWasSpeaking: v.optional(v.boolean()),
    originalResponseChars: v.optional(v.number()),
    correctedResponseChars: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(args.callKey))
      throw new Error("Invalid Gaffer call telemetry key.");
    if (!gafferCallEventKinds.includes(args.kind)) throw new Error("Invalid Gaffer call telemetry event.");
    if (!Number.isSafeInteger(args.sequence) || args.sequence < 1 || args.sequence > 1_000_000)
      throw new Error("Invalid Gaffer call telemetry sequence.");
    if (!Number.isSafeInteger(args.occurredAt) || Math.abs(args.occurredAt - now) > 5 * 60 * 1000)
      throw new Error("Invalid Gaffer call telemetry timestamp.");
    if (args.conversationId !== undefined && !/^[A-Za-z0-9_-]{4,180}$/.test(args.conversationId))
      throw new Error("Invalid Gaffer conversation identifier.");
    if (args.providerEventId !== undefined &&
      (!Number.isSafeInteger(args.providerEventId) || args.providerEventId < 0 ||
        !["interruption", "agent_correction", "agent_response_start", "agent_response_stop"].includes(args.kind)))
      throw new Error("Invalid Gaffer provider event identifier.");
    if (args.agentWasSpeaking !== undefined && args.kind !== "interruption")
      throw new Error("Speaking state is only valid for interruption events.");
    if (args.originalResponseChars !== undefined &&
      (args.kind !== "agent_correction" || !Number.isSafeInteger(args.originalResponseChars) || args.originalResponseChars < 0 || args.originalResponseChars > 200_000))
      throw new Error("Invalid original Gaffer response length.");
    if (args.correctedResponseChars !== undefined &&
      (args.kind !== "agent_correction" || !Number.isSafeInteger(args.correctedResponseChars) || args.correctedResponseChars < 0 || args.correctedResponseChars > 200_000))
      throw new Error("Invalid corrected Gaffer response length.");

    const globalLimit = await bump(ctx, "gaffer-call-telemetry:global", 1200, 60_000);
    if (!globalLimit.allowed) return { recorded: false, reason: "rate_limited" as const };
    const callLimit = await bump(ctx, `gaffer-call-telemetry:${args.callKey}`, 300, 60_000);
    if (!callLimit.allowed) return { recorded: false, reason: "rate_limited" as const };

    const existing = await ctx.db.query("gaffer_call_telemetry")
      .withIndex("by_call_key", q => q.eq("callKey", args.callKey))
      .unique();
    if (existing?.conversationId && args.conversationId && existing.conversationId !== args.conversationId)
      return { recorded: false, reason: "conversation_mismatch" as const };
    if (existing && args.sequence <= existing.highestSequence - MAX_GAFFER_CALL_TIMELINE)
      return { recorded: false, reason: "stale_event" as const };
    if (existing?.events.some(event => event.sequence === args.sequence))
      return { recorded: false, reason: "duplicate" as const };
    if (existing && existing.eventCount >= MAX_GAFFER_CALL_EVENTS)
      return { recorded: false, reason: "call_event_limit" as const };

    const event = {
      sequence: args.sequence,
      kind: args.kind,
      at: args.occurredAt,
      ...(args.providerEventId !== undefined ? { providerEventId: args.providerEventId } : {}),
      ...(args.agentWasSpeaking !== undefined ? { agentWasSpeaking: args.agentWasSpeaking } : {}),
      ...(args.originalResponseChars !== undefined ? { originalResponseChars: args.originalResponseChars } : {}),
      ...(args.correctedResponseChars !== undefined ? { correctedResponseChars: args.correctedResponseChars } : {}),
    };
    const countKey = gafferCallEventCountKey[args.kind];
    const counts = { ...(existing?.counts ?? initialGafferCallEventCounts) };
    counts[countKey] += 1;
    const timeline = [...(existing?.events ?? []), event]
      .sort((left, right) => left.sequence - right.sequence)
      .slice(-MAX_GAFFER_CALL_TIMELINE);
    const conversationId = args.conversationId ?? existing?.conversationId;
    if (existing) {
      await ctx.db.patch(existing._id, {
        ...(conversationId ? { conversationId } : {}),
        lastEventAt: Math.max(existing.lastEventAt, args.occurredAt),
        expiresAt: Math.max(existing.expiresAt, now + GAFFER_CALL_TELEMETRY_RETENTION_MS),
        eventCount: existing.eventCount + 1,
        highestSequence: Math.max(existing.highestSequence, args.sequence),
        counts,
        events: timeline,
      });
    } else {
      await ctx.db.insert("gaffer_call_telemetry", {
        callKey: args.callKey,
        ...(conversationId ? { conversationId } : {}),
        firstEventAt: args.occurredAt,
        lastEventAt: args.occurredAt,
        expiresAt: now + GAFFER_CALL_TELEMETRY_RETENTION_MS,
        eventCount: 1,
        highestSequence: args.sequence,
        counts,
        events: [event],
      });
    }
    return { recorded: true as const };
  },
});

/** Return only event metadata to authenticated admins, never the random call key. */
export const gafferCallTelemetryForAdmin = query({
  args: { token: v.string(), conversationId: v.string() },
  handler: async (ctx, { token, conversationId }) => {
    if (!checkAdminToken(token) || !/^[A-Za-z0-9_-]{4,180}$/.test(conversationId)) return null;
    const row = await ctx.db.query("gaffer_call_telemetry")
      .withIndex("by_conversation_id", q => q.eq("conversationId", conversationId))
      .first();
    if (!row) return null;
    return {
      counts: row.counts,
      events: row.events,
      eventCount: row.eventCount,
      timelineTruncated: row.eventCount > row.events.length,
      expiresAt: row.expiresAt,
    };
  },
});

/** Remove expired voice diagnostics without retaining call data indefinitely. */
export const purgeGafferCallTelemetry = internalMutation({
  args: {},
  handler: async ctx => {
    if (!backgroundJobsEnabled()) return;
    const now = Date.now();
    const expired = await ctx.db.query("gaffer_call_telemetry")
      .withIndex("by_expiry", q => q.lte("expiresAt", now))
      .take(100);
    for (const row of expired) await ctx.db.delete(row._id);
    if (expired.length === 100)
      await ctx.scheduler.runAfter(0, internal.analytics.purgeGafferCallTelemetry, {});
    return { purged: expired.length };
  },
});

const DAYMS = 86400000;
const DEMAND_EVENTS_PER_TYPE = 10000;

function firstAnalyticsDay(now: number, days: number) {
  return (Math.floor(now / DAYMS) - days + 1) * DAYMS;
}

function analyticsDayCoverage(day: number, firstOmittedAt: number) {
  const cutoffDay = firstAnalyticsDay(firstOmittedAt, 1);
  if (day > cutoffDay) return "complete" as const;
  return day === cutoffDay ? "partial" as const : "unavailable" as const;
}

function hasRecordedAnalyticsPayment(booking: any) {
  if (hasCheckoutPaymentProof(booking, expectedCheckoutPaymentPence(booking))) return true;
  if (booking.checkoutPaymentStatus !== "no_payment_required" || booking.checkoutPaymentAmountPence !== 0 ||
      booking.checkoutExpectedAmountPence !== 0 || booking.checkoutCreditState !== "spent" ||
      !Number.isSafeInteger(booking.checkoutPaidAt) || booking.checkoutPaidAt <= 0 ||
      booking.currency?.toLowerCase() !== "gbp" || booking.checkoutPaymentCurrency?.toLowerCase() !== "gbp" ||
      typeof booking.agreementName !== "string" || !Number.isSafeInteger(booking.agreementSignedAt) ||
      booking.checkoutPaidAt < booking.agreementSignedAt || typeof booking.stripeCheckoutSessionId !== "string" || !booking.stripeCheckoutSessionId ||
      !Array.isArray(booking.agreementDocs)) return false;
  const snapshot = readAgreementSnapshot(booking.agreementSnapshot);
  if (!snapshot || snapshot.signer !== booking.agreementName.trim() || snapshot.acceptedAt !== booking.agreementSignedAt ||
      snapshot.documents.length !== booking.agreementDocs.length ||
      !snapshot.documents.some(document => document.kind === "rental-agreement" && document.version === snapshot.version) ||
      !snapshot.documents.every(document => booking.agreementDocs.some((saved: any) => saved.kind === document.kind && saved.version === document.version))) return false;
  const original = snapshot.particulars;
  const pence = Math.round(original.creditApplied * 100);
  return original.currency?.toLowerCase() === "gbp" && original.total === 0 &&
    typeof original.creditApplied === "number" && Number.isFinite(original.creditApplied) && original.creditApplied > 0 &&
    Number.isSafeInteger(pence) && Math.abs(original.creditApplied * 100 - pence) < 1e-7 && original.creditApplied === booking.creditApplied;
}

async function recordedPaidBookings(ctx: any, since: number, now: number) {
  const rows = await ctx.db.query("bookings").withIndex("by_checkout_paid_at", (query: any) => query.gte("checkoutPaidAt", since).lte("checkoutPaidAt", now)).order("desc").take(10001);
  const receipts = new Set<string>();
  for (const booking of rows.slice(0, 10000)) {
    if (!hasRecordedAnalyticsPayment(booking)) continue;
    const intent = booking.stripePaymentIntentId?.trim();
    const session = booking.stripeCheckoutSessionId?.trim();
    const key = intent ? `intent:${intent}` : session ? `session:${session}` : `booking:${booking._id}`;
    receipts.add(key);
  }
  return {
    count: receipts.size,
    partial: rows.length > 10000,
  };
}

/** Add-to-cart demand: a daily time-series + the most-added items (incl. marketing-only,
 * since the cart logs every add). Powers the admin demand graph. */
export const cartDemand = query({
  args: { token: v.string(), days: v.optional(v.number()), now: v.number() },
  handler: async (ctx, { token, days, now }) => {
    if (!checkAdminToken(token)) {
      return { authorized: false as const, days: 0, total: 0, series: [], top: [] };
    }
    const D = Math.min(Math.max(Number.isFinite(days) ? Math.trunc(days!) : 30, 7), 120);
    const since = firstAnalyticsDay(now, D);
    const samples = await Promise.all(["add_to_cart", "register_interest"].map(type =>
      ctx.db.query("events").withIndex("by_type_at", q => q.eq("type", type).gte("at", since).lte("at", now))
        .order("desc").take(DEMAND_EVENTS_PER_TYPE + 1)));
    const firstOmittedAt = Math.max(...samples.map(rows => rows[DEMAND_EVENTS_PER_TYPE]?.at ?? -Infinity));
    const partial = Number.isFinite(firstOmittedAt);
    const adds = samples.flatMap(rows => rows.slice(0, DEMAND_EVENTS_PER_TYPE).reverse())
      .filter(e => !isExcludedAnalyticsEvent(e));

    // daily buckets, oldest → newest
    const series = Array.from({ length: D }, (_, i) => {
      const day = since + i * DAYMS;
      const date = new Date(day).toISOString().slice(0, 10);
      return { date, count: 0, units: 0, coverage: analyticsDayCoverage(day, firstOmittedAt) };
    });
    const idx = new Map(series.map((s, i) => [s.date, i]));

    // per-item rollup (group by listingId, fall back to slug/title for legacy rows)
    const byItem = new Map<string, { listingId: string | null; title: string; adds: number; units: number; displayOnly: boolean; cartAdds: number; interestRequests: number }>();
    for (const e of adds) {
      const day = new Date(e.at).toISOString().slice(0, 10);
      const si = idx.get(day);
      const u = (e as any).qty ?? 1;
      if (si != null) { series[si].count += 1; series[si].units += u; }
      const id = (e as any).listingId || e.path || (e as any).title || "unknown";
      const cur = byItem.get(id) ?? { listingId: (e as any).listingId ?? null, title: (e as any).title || e.path || "(unknown item)", adds: 0, units: 0, displayOnly: false, cartAdds: 0, interestRequests: 0 };
      cur.adds += 1; cur.units += u;
      if(e.type === "register_interest") cur.interestRequests += 1; else cur.cartAdds += 1;
      if (e.type === "register_interest") cur.displayOnly = true;
      if ((e as any).title && (cur.title === "(unknown item)" || cur.title === e.path)) cur.title = (e as any).title;
      byItem.set(id, cur);
    }
    const top = [...byItem.values()].sort((a, b) => b.adds - a.adds).slice(0, 25);
    const pictured = await Promise.all(top.map(async item => {
      let listing = null;
      if (item.listingId) {
        const id = ctx.db.normalizeId("listings", item.listingId);
        if (id) listing = await ctx.db.get(id);
      }
      const imageSources = listingImages(listing);
      return { ...item, heroImage: imageSources[0] ?? null, imageSources };
    }));
    return { authorized: true as const, days: D, total: adds.length, partial, series, top: pictured };
  },
});

/** Owner dashboard summary. `now` passed in (queries can't read the clock). */
export const adminSummary = query({
  args: { token: v.string(), now: v.number() },
  handler: async (ctx, { token, now }) => {
    if (!checkAdminToken(token))
      return { authorized: false as const };

    const DAY = 86400000;
    const sampledEvents = await ctx.db.query("events")
      .withIndex("by_at", q => q.gte("at", now - 7 * DAY).lte("at", now)).order("desc").take(20001);
    const trafficPartial = sampledEvents.length > 20000;
    const events = sampledEvents.slice(0, 20000)
      // Preserve original creation ordering for equally ranked pages/searches.
      .sort((a, b) => a._creationTime - b._creationTime)
      .filter(e => !isExcludedAnalyticsEvent(e));
    const in24 = events.filter((e) => e.at >= now - DAY);
    const in7 = events.filter((e) => e.at >= now - 7 * DAY);

    const count = (arr: typeof events, t: string) => arr.filter((e) => e.type === t).length;
    const views24 = count(in24, "view");
    const carts24 = count(in24, "add_to_cart");
    const checkouts24 = count(in24, "checkout_start");
    const paidBookings = await recordedPaidBookings(ctx, now - DAY, now);
    const purchases24 = paidBookings.count;

    // live viewers: distinct sessions with a view in last 15 min
    const live = new Set(
      events
        .filter((e) => e.type === "view" && e.at >= now - 15 * 60000 && e.sessionId)
        .map((e) => e.sessionId),
    ).size;

    // top pages (24h) + zero-result searches (7d)
    const pageCounts = new Map<string, number>();
    for (const e of in24) if (e.type === "view" && e.path) pageCounts.set(e.path, (pageCounts.get(e.path) ?? 0) + 1);
    const topPages = [...pageCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
    const searchMisses = new Map<string, number>();
    for (const e of in7) if ((e.type === "search_no_results" || e.type === COMPLETE_SEARCH_MISS) && e.path) searchMisses.set(e.path, (searchMisses.get(e.path) ?? 0) + 1);
    const topMisses = [...searchMisses.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);

    // Operational status is authoritative: overdue kit remains on hire until
    // its return is recorded; an uncollected confirmation is not an active hire.
    const confirmed = await ctx.db
      .query("bookings")
      .withIndex("by_status", (q) => q.eq("status", "confirmed"))
      .order("desc").take(101);
    const activeCandidates = await ctx.db
      .query("bookings")
      .withIndex("by_status", (q) => q.eq("status", "active"))
      .order("asc").take(101);
    const confirmedTruncated = confirmed.length > 100;
    const activeTruncated = activeCandidates.length > 100;
    const active = activeCandidates.slice(0, 100);
    const [paidVerificationCandidates, ...paidStockReviewCandidates] = await Promise.all([
      ctx.db.query("bookings")
        .withIndex("by_status_checkout_paid_at", q => q.eq("status", "pending_verification").gte("checkoutPaidAt", 1).lte("checkoutPaidAt", now))
        .order("desc").take(101),
      ...(["capacity_conflict", "unknown"] as const).map(stockStatus => ctx.db.query("bookings")
        .withIndex("by_status_stock_review_paid_at", q => q.eq("status", "pending_payment").eq("checkoutLocalStockStatus", stockStatus).gte("checkoutPaidAt", 1).lte("checkoutPaidAt", now))
        .order("desc").take(101)),
    ]);
    // The main helper excludes local stock conflicts from the Rental Manager
    // claim feed. They still belong in the admin's paid, unresolved list so
    // the team can see and resolve a paid booking that could not reserve stock.
    const paidPendingVerificationCandidates = [...paidVerificationCandidates, ...paidStockReviewCandidates.flat()]
      .filter(booking => isPaidPendingVerificationBooking(booking, now) || paidCheckoutStockReviewPending(booking, now))
      .sort((a, b) => b.checkoutPaidAt! - a.checkoutPaidAt! || b._creationTime - a._creationTime);
    const paidPendingVerificationRows = paidPendingVerificationCandidates.slice(0, 100);
    const byDate = (rows: typeof active, key: "start" | "end") => [...rows].sort((a, b) => {
      const date = (row: typeof a) => {
        const values = row.lineItems.map(line => line[key]).filter(Number.isFinite);
        return values.length ? (key === "start" ? Math.min(...values) : Math.max(...values)) : Infinity;
      };
      return date(a) - date(b) || a._creationTime - b._creationTime;
    });
    const sourceImages = new Map<string, Promise<string[]>>();
    const project = async (b: typeof active[number], index: number) => {
      const starts = b.lineItems.map(line => line.start).filter(Number.isFinite);
      const ends = b.lineItems.map(line => line.end).filter(Number.isFinite);
      const handover = await projectItemHandover(ctx, b);
      const collected = new Map(handover?.map(line => [line.lineInstanceId, line.handedOver]));
      const out = handover ? b.lineItems.filter(line => line.lineInstanceId && (collected.get(line.lineInstanceId) ?? 0) > 0) : b.lineItems;
      const unrecordedPickupUnits = handover ? b.lineItems.reduce((total, line) => {
        const remaining = line.qty - (collected.get(line.lineInstanceId!) ?? 0);
        const time = line.pickupTime === undefined ? b.pickupTime : line.pickupTime;
        if (remaining <= 0 || !time) return total;
        try { return londonRentalInstant(line.start, time) + 60_000 <= now ? total + remaining : total; }
        catch { return total; }
      }, 0) : 0;
      const returnDeadlines = out.map(line => {
        const time = line.returnTime === undefined ? b.returnTime : line.returnTime;
        if (!time) return { day: line.end, time: null, at: null, invalid: false };
        try { return { day: line.end, time, at: londonRentalInstant(line.end, time), invalid: false }; }
        catch { return { day: line.end, time: null, at: null, invalid: true }; }
      });
      const returnDays = returnDeadlines.map(line => line.day).filter(Number.isFinite);
      const returnDay = returnDays.length ? Math.max(...returnDays) : null;
      const finalSlots = returnDeadlines.filter(line => line.day === returnDay);
      const returnTime = finalSlots.length && finalSlots.every(line => line.time !== null)
        ? finalSlots.reduce((latest, line) => line.at! > latest.at! ? line : latest).time : null;
      const overdue = b.status === "active" && returnDeadlines.some(line => line.at !== null && line.at + 60_000 <= now);
      const deadlineNeedsReview = b.status === "active" && returnDeadlines.some(line => line.invalid);
      const kit = index < 6 ? await Promise.all(b.lineItems.map(async line => {
        const id = String(line.listingId ?? "");
        if (id && !sourceImages.has(id)) sourceImages.set(id, ctx.db.get(line.listingId).then(listing => listingImages(listing)));
        const images = id ? await sourceImages.get(id)! : [];
        return { listingId: id || undefined, title: line.title, qty: line.qty ?? 1, start: line.start, end: line.end, heroImage: images[0] ?? null, imageSources: images };
      })) : [];
      return { _id: b._id, guestEmail: b.guestEmail, customerName: b.guestName ?? b.agreementName ?? null,
        status: b.status, verification: b.idVerifyStatus ?? "required", verificationConfirmationIssue: b.verificationConfirmationIssue ?? null, requiresDroneLicence: await requiresDroneLicence(ctx, b), droneVerification: b.droneLicenceStatus ?? null, start: starts.length ? Math.min(...starts) : null, end: ends.length ? Math.max(...ends) : null,
        stockReviewPending: paidCheckoutStockReviewPending(b, now),
        pickupTime: b.pickupTime ?? null, returnDay, returnTime, total: b.total,
        items: b.lineItems.map(line => line.title).join(", "), kit, fulfilment: b.fulfilment,
        calendarLines: await Promise.all(b.lineItems.map(async line => {
          const id=String(line.listingId ?? "");
          if(id&&!sourceImages.has(id))sourceImages.set(id,ctx.db.get(line.listingId).then(listing=>listingImages(listing)));
          const imageSources=id?await sourceImages.get(id)!:[];
          return {listingId:id||undefined,title:line.title,qty:line.qty??1,start:line.start,end:line.end,heroImage:imageSources[0]??null,imageSources,returnTime:line.returnTime,...(handover && line.lineInstanceId ? {handedOver:collected.get(line.lineInstanceId)} : {})};
        })),
        overdue, deadlineNeedsReview, unrecordedPickupUnits };
    };
    const ongoing = await Promise.all(byDate(active, "end").map(project));
    const awaitingCollection = await Promise.all(byDate(confirmed.slice(0, 100), "start").map(project));
    const paidPendingVerification = await Promise.all(byDate(paidPendingVerificationRows, "start").map(project));

    return {
      authorized: true as const,
      live,
      trafficPartial,
      views24,
      views7: count(in7, "view"),
      carts24,
      checkouts24,
      purchases24,
      purchasesPartial: paidBookings.partial,
      topPages,
      topMisses,
      ongoing,
      awaitingCollection,
      paidPendingVerification,
      paidPendingVerificationTruncated: paidPendingVerificationCandidates.length > 100,
      activeTruncated,
      confirmedTruncated,
      overdueCount: ongoing.filter(rental => rental.overdue).length,
      itemsOut: ongoing.reduce((total,booking)=>total+booking.calendarLines.reduce((count,line)=>count+(line.handedOver ?? (Number.isSafeInteger(line.qty) && line.qty > 0 ? line.qty : 0)),0),0),
    };
  },
});

/** Admin-only Insights: first-party observations, never invented render values. */
type DashboardRevenueMonth = {
  at: number;
  rentalPence: number;
  cashPence: number;
  creditPence: number;
  verifiedReceiptCount: number;
  receiptIssueCount: number;
};

/** Separate from the booking-month graph. Only dated, reconciled cash movements enter these months. */
export const verifiedCashByMonth = query({
  args: { token: v.string(), now: v.number() },
  handler: async (ctx, { token, now }) => {
    if (!checkAdminToken(token)) return { authorized: false as const };
    if (!Number.isSafeInteger(now) || now <= 0 || now > Date.now() + 60_000) throw Error("Invalid reporting date.");
    const throughDate = londonDateIso(new Date(now));
    const [year, month] = throughDate.split("-").map(Number);
    const months = Array.from({ length: 6 }, (_, index) => ({
      at: Date.UTC(year, month - 6 + index, 1),
      receivedPence: 0, refundedPence: 0, cashPence: 0, count: 0,
    }));
    const first = londonRentalInstant(months[0].at, "00:00");
    const limit = 100;
    const [payments, additions, operations, refunds, balances, recentBookings] = await Promise.all([
      ctx.db.query("rental_checkout_payment_receipts").withIndex("by_succeeded_at", q => q.gte("succeededAt", first).lte("succeededAt", now)).order("desc").take(limit + 1),
      ctx.db.query("rental_addition_payment_receipts").withIndex("by_succeeded_at", q => q.gte("succeededAt", first).lte("succeededAt", now)).order("desc").take(limit + 1),
      ctx.db.query("rental_operation_payment_receipts").withIndex("by_succeeded_at", q => q.gte("succeededAt", first).lte("succeededAt", now)).order("desc").take(limit + 1),
      ctx.db.query("rental_refund_success_receipts").withIndex("by_succeeded_at", q => q.gte("succeededAt", first).lte("succeededAt", now)).order("desc").take(limit + 1),
      ctx.db.query("rental_provider_balance_receipts").withIndex("by_occurred_at", q => q.gte("occurredAt", first).lte("occurredAt", now)).order("desc").take(limit + 1),
      ctx.db.query("bookings").withIndex("by_checkout_paid_at", q => q.gte("checkoutPaidAt", first).lte("checkoutPaidAt", now)).order("desc").take(limit + 1),
    ]);
    const receiptBookings = [
      ...[...payments, ...additions, ...operations, ...refunds].map(row => ({ bookingId: row.bookingId, at: row.succeededAt })),
      ...balances.map(row => ({ bookingId: row.bookingId, at: row.occurredAt })),
    ].sort((left, right) => right.at - left.at).map(receipt => receipt.bookingId);
    const ids = [...new Set([...receiptBookings, ...recentBookings.map(booking => booking._id)])];
    const truncated = [payments, additions, operations, refunds, balances, recentBookings, ids].some(rows => rows.length > limit);
    const checked = await Promise.all(ids.slice(0, limit).map(async id => {
      try {
        const booking = await ctx.db.get(id);
        if (!booking) return null;
        const ledger = await bookingRentalCashLedger(ctx, booking);
        if (!ledger.complete) return null;
        const events = ledger.events.filter(event => event.occurredAt === null || event.occurredAt <= now);
        if (events.length === ledger.events.length) return rentalCashTiming(ledger);
        const cashPence = events.reduce((balance, event) => balance + event.amountPence, 0);
        return rentalCashTiming({ ...ledger, cashPence, events });
      } catch {
        return null;
      }
    }));
    const monthByDate = new Map(months.map(row => [new Date(row.at).toISOString().slice(0, 7), row]));
    const undated = { receivedPence: 0, refundedPence: 0, count: 0 };
    let incompleteBookings = 0;
    for (const timing of checked) {
      if (!timing) { incompleteBookings += 1; continue; }
      const monthDeltas = new Map<typeof months[number], {receivedPence: number; refundedPence: number; count: number}>();
      for (const event of timing.dated) {
        if (event.date > throughDate) continue;
        const bucket = monthByDate.get(event.date.slice(0, 7));
        if (!bucket) continue;
        const totals = monthDeltas.get(bucket) ?? { receivedPence: 0, refundedPence: 0, count: 0 };
        totals.receivedPence += event.receivedPence;
        totals.refundedPence += event.refundedPence;
        totals.count += event.count;
        monthDeltas.set(bucket, totals);
      }
      const totalsSafe = [
        undated.receivedPence + timing.undated.receivedPence,
        undated.refundedPence + timing.undated.refundedPence,
        ...[...monthDeltas].flatMap(([bucket, delta]) => [
          bucket.receivedPence + delta.receivedPence, bucket.refundedPence + delta.refundedPence,
        ]),
      ].every(Number.isSafeInteger);
      if (!totalsSafe) { incompleteBookings += 1; continue; }
      undated.receivedPence += timing.undated.receivedPence;
      undated.refundedPence += timing.undated.refundedPence;
      undated.count += timing.undated.count;
      for (const [bucket, delta] of monthDeltas) {
        bucket.receivedPence += delta.receivedPence;
        bucket.refundedPence += delta.refundedPence;
        bucket.count += delta.count;
        bucket.cashPence = bucket.receivedPence - bucket.refundedPence;
      }
    }
    return { authorized: true as const, months, undated, checkedBookings: checked.length, incompleteBookings, truncated };
  },
});

/** Bounded pages of independently reconciled bookings. Scanning bookings also
 * includes historical rentals with recent refunds or missing provider dates. */
export const verifiedCashPage = query({
  args: { token: v.string(), now: v.number(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { token, now, paginationOpts }) => {
    if (!checkAdminToken(token)) return { page: [], isDone: true, continueCursor: "" };
    if (!Number.isSafeInteger(now) || now <= 0 || now > Date.now() + 60_000) throw Error("Invalid reporting date.");
    if (!Number.isSafeInteger(paginationOpts.numItems) || paginationOpts.numItems < 1 || paginationOpts.numItems > 10)
      throw Error("Invalid reporting page size.");
    const throughDate = londonDateIso(new Date(now));
    const [year, month] = throughDate.split("-").map(Number);
    const first = `${new Date(Date.UTC(year, month - 6, 1)).toISOString().slice(0, 7)}-01`;
    const result = await ctx.db.query("bookings").order("asc").paginate(paginationOpts);
    const page = await Promise.all(result.page.map(async booking => {
      try {
        const ledger = await bookingRentalCashLedger(ctx, booking);
        if (!ledger.complete) {
          // Unpaid drafts have no cash to reconcile. Check for linked receipts
          // before excluding legacy bookings without a checkout reference.
          if (!booking.checkoutPaidAt && !booking.stripePaymentIntentId && booking.checkoutPaymentStatus !== "paid") {
            const linked = await Promise.all([
              ctx.db.query("rental_checkout_payment_receipts").withIndex("by_booking", q => q.eq("bookingId", booking._id)).first(),
              ctx.db.query("rental_addition_payment_receipts").withIndex("by_booking", q => q.eq("bookingId", booking._id)).first(),
              ctx.db.query("rental_operation_payment_receipts").withIndex("by_booking", q => q.eq("bookingId", booking._id)).first(),
              ctx.db.query("rental_refund_success_receipts").withIndex("by_booking", q => q.eq("bookingId", booking._id)).first(),
              ctx.db.query("rental_provider_balance_receipts").withIndex("by_booking", q => q.eq("bookingId", booking._id)).first(),
            ]);
            if (!linked.some(Boolean)) return { timing: null, irrelevant: true };
          }
          return { timing: null };
        }
        const events = ledger.events.filter(event => event.occurredAt === null || event.occurredAt <= now);
        const cashPence = events.reduce((sum, event) => sum + event.amountPence, 0);
        const timing = rentalCashTiming({ ...ledger, cashPence, events });
        if (!timing) return { timing: null };
        // Credit is non-cash and follows the original booking payment month.
        // Include it on every page, even when the booking predates the window:
        // later operations may consume or restore credit on an older rental.
        const paidAt = booking.checkoutPaidAt;
        const creditDate = Number.isSafeInteger(paidAt) && paidAt! > 0 &&
          paidAt! >= Math.floor(booking._creationTime) && paidAt! <= now
          ? londonDateIso(new Date(paidAt!)) : null;
        return {
          timing: { ...timing, dated: timing.dated.filter(day => day.date >= first && day.date <= throughDate) },
          creditAttribution: { date: creditDate, pence: ledger.creditPence },
          bookingAttribution: { date: creditDate, cashPence, creditPence: ledger.creditPence },
        };
      } catch {
        return { timing: null };
      }
    }));
    return { ...result, page };
  },
});

export const dashboardPanels = query({
  args: { token: v.string(), now: v.number() },
  handler: async (ctx, { token, now }) => {
    if (!checkAdminToken(token)) return { authorized: false as const };
    const [year, month] = londonDateIso(new Date(now)).split("-").map(Number);
    const months: DashboardRevenueMonth[] = Array.from({ length: 6 }, (_, i) => ({
      at: Date.UTC(year, month - 6 + i, 1), rentalPence: 0, cashPence: 0, creditPence: 0,
      verifiedReceiptCount: 0, receiptIssueCount: 0,
    }));
    const first = londonRentalInstant(months[0].at, "00:00");
    const monthByDate = new Map(months.map(row => [new Date(row.at).toISOString().slice(0, 7), row]));
    const [createdRows, paidRows, listings] = await Promise.all([
      ctx.db.query("bookings").withIndex("by_creation_time", q => q.gte("_creationTime", first).lte("_creationTime", now)).take(1001),
      ctx.db.query("bookings").withIndex("by_checkout_paid_at", q => q.gte("checkoutPaidAt", first).lte("checkoutPaidAt", now)).take(1001),
      ctx.db.query("listings").withIndex("by_active", q => q.eq("active", true)).take(1001),
    ]);
    const rows = [...new Map([...createdRows, ...paidRows].map(booking => [booking._id, booking])).values()];
    const receiptCandidates = rows.slice(0, 1000).filter(b => b._creationTime <= now && b.currency === "GBP" &&
      (["confirmed", "active", "returned", "pending_verification", "cancelled", "no_handover_closed"].includes(b.status) ||
        b.status === "pending_payment" &&
          (b.checkoutPaymentStatus !== undefined || b.checkoutPaymentAmountPence !== undefined || b.checkoutPaidAt !== undefined || b.paidConfirmedAt !== undefined)));
    const checkedReceipts = await Promise.all(receiptCandidates.map(async b => {
      const paidAt = b.checkoutPaidAt;
      if (paidAt !== undefined && (!Number.isSafeInteger(paidAt) || paidAt <= 0 || paidAt > now || paidAt < Math.floor(b._creationTime))) {
        return { month: undefined, ledger: null };
      }
      const month = paidAt === undefined ? undefined : monthByDate.get(londonDateIso(new Date(paidAt)).slice(0, 7));
      if (b.status === "pending_payment" || b.checkoutPaymentStatus === undefined) {
        return { month, ledger: null };
      }
      const ledger = await bookingRentalRevenueBreakdown(ctx, b).catch(() => null);
      return { month, ledger };
    }));
    let receiptIssues = 0;
    let unassignedReceiptIssues = 0;
    let verifiedReceiptCount = 0;
    let unassignedVerifiedReceiptCount = 0;
    let unassignedVerifiedCashPence = 0;
    let verifiedCashTotalPence = 0;
    let verifiedCreditTotalPence = 0;
    for (const { month, ledger } of checkedReceipts) {
      if (!ledger?.complete ||
          ![verifiedCashTotalPence + ledger.cashPence, verifiedCreditTotalPence + ledger.creditPence,
            (month?.cashPence ?? unassignedVerifiedCashPence) + ledger.cashPence,
            (month?.creditPence ?? 0) + ledger.creditPence].every(Number.isSafeInteger)) {
        receiptIssues += 1;
        if (month) month.receiptIssueCount += 1;
        else unassignedReceiptIssues += 1;
        continue;
      }
      if (month) {
        month.cashPence += ledger.cashPence;
        month.creditPence += ledger.creditPence;
        month.rentalPence = month.cashPence;
        month.verifiedReceiptCount += 1;
      } else {
        unassignedVerifiedReceiptCount += 1;
        unassignedVerifiedCashPence += ledger.cashPence;
      }
      verifiedReceiptCount += 1;
      verifiedCashTotalPence += ledger.cashPence;
      verifiedCreditTotalPence += ledger.creditPence;
    }
    const categories = new Map<string, number>();
    for (const listing of listings.slice(0, 1000)) {
      const category = listing.category || "Other";
      categories.set(category, (categories.get(category) ?? 0) + 1);
    }
    const partialReceipts = createdRows.length > 1000 || paidRows.length > 1000 || rows.length > 1000;
    const receiptsAvailable = !partialReceipts && receiptIssues === 0;
    const receiptUnavailableReason = partialReceipts
      ? "The reporting window contains more than 1,000 rentals; the total is incomplete."
      : receiptIssues
        ? "Some payment, refund or credit records need reconciliation."
        : undefined;
    return {
      authorized: true as const,
      receiptsAvailable,
      receiptUnavailableReason,
      receiptIssueCount: receiptIssues,
      receiptCount: receiptCandidates.length,
      unassignedReceiptIssueCount: unassignedReceiptIssues,
      verifiedReceiptCount,
      unassignedVerifiedReceiptCount,
      unassignedVerifiedCashPence,
      verifiedCashTotalPence,
      verifiedCreditTotalPence,
      months,
      totalPence: receiptsAvailable ? verifiedCashTotalPence : null,
      cashTotalPence: receiptsAvailable ? verifiedCashTotalPence : null,
      creditTotalPence: receiptsAvailable ? verifiedCreditTotalPence : null,
      partialReceipts,
      partialCatalogue: listings.length > 1000,
      categories: [...categories].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([name, count]) => ({ name, count })),
    };
  },
});

export const insights = query({
  args: { token:v.string(), days:v.number(), now:v.number() },
  handler:async(ctx,{token,days,now})=>{
    if(!checkAdminToken(token))return {authorized:false as const};
    const duration=[7,30,90].includes(days)?days:30;
    const since=firstAnalyticsDay(now,duration);
    const sampled=await ctx.db.query("events").withIndex("by_at",q=>q.gte("at",since).lte("at",now)).order("desc").take(20001);
    const partial=sampled.length>20000;
    const events=sampled.slice(0,20000).filter(e=>e.at<=now && !isExcludedAnalyticsEvent(e));
    const demandJourney=checkoutDemand(events,now);
    const replacementRows=await Promise.all(demandJourney.replacements.map(async row=>{
      const id=row.replacementId?ctx.db.normalizeId("listings",row.replacementId):null;
      const listing=id?await ctx.db.get(id):null;
      return {...row,replacementTitle:listing?.title??"Listing no longer available"};
    }));
    const firstOmittedAt=sampled[20000]?.at ?? -Infinity;
    const series=Array.from({length:duration},(_,i)=>{
      const day=since+i*DAYMS;
      return {date:new Date(day).toISOString().slice(0,10),visitors:0,clicks:0,adds:0,coverage:analyticsDayCoverage(day,firstOmittedAt)};
    });
    const unique=new Set<string>(), daily=series.map(()=>new Set<string>());
    const items=new Map<string,{listingId:string|null,title:string,adds:number,units:number}>(),openedItems=new Map<string,{listingId:string|null,title:string,opens:number}>(),searches=new Map<string,number>(),misses=new Map<string,number>(),pages=new Map<string,Set<string>>();
    type ListingBrowserActivity = { firstOpen?: number; lastAdd?: number };
    const listingJourneys = new Map<string, Map<string, ListingBrowserActivity>>();
    const increment=(map:Map<string,number>,key:string)=>{if(key)map.set(key,(map.get(key)??0)+1)};
    const paidBookings = await recordedPaidBookings(ctx, since, now);
    let cartAdds=0,listingOpens=0,gaffer=0,checkouts=0,interest=0,pageViews=0,searchCount=0,filteredNoResults=0;
    const searchOutcomes = { completed: 0, noResults: 0 };
    const tags=new Map<string,number>(), terms=new Map<string,number>(), filteredSearches=new Map<string,number>();
    for(const event of events){
      const index=Math.floor((event.at-since)/DAYMS);
      if (!partial && event.listingId && event.sessionId && (event.type === "listing_open" || event.type === "add_to_cart")) {
        const browsers = listingJourneys.get(event.listingId) ?? new Map<string, ListingBrowserActivity>();
        const journey = browsers.get(event.sessionId) ?? {};
        if (event.type === "listing_open") journey.firstOpen = Math.min(journey.firstOpen ?? Infinity, event.at);
        else journey.lastAdd = Math.max(journey.lastAdd ?? -Infinity, event.at);
        browsers.set(event.sessionId, journey);
        listingJourneys.set(event.listingId, browsers);
      }
      if(event.type==="view")pageViews++;
      if(event.type==="view"&&event.sessionId){unique.add(event.sessionId);daily[index]?.add(event.sessionId);const page=pages.get(event.path??"/")??new Set<string>();page.add(event.sessionId);pages.set(event.path??"/",page)}
      if(event.type==="listing_open"){
        listingOpens++;
        const key=event.listingId??event.path??event.title??"unknown";
        const item=openedItems.get(key)??{listingId:event.listingId??null,title:event.title??event.path??"Unknown equipment",opens:0};
        item.opens++;
        openedItems.set(key,item);
        if(series[index])series[index].clicks++;
      }
      if(event.type==="add_to_cart"){cartAdds++;if(series[index])series[index].adds++;const key=event.listingId??event.path??event.title??"unknown";const item=items.get(key)??{listingId:event.listingId??null,title:event.title??event.path??"Unknown equipment",adds:0,units:0};item.adds++;item.units+=Number.isSafeInteger(event.qty)&&event.qty!>0?event.qty!:1;items.set(key,item)}
      if(event.type==="search_tag"){increment(tags,(event.path??"").trim());increment(searches,`Tag: ${(event.path??"").trim()}`);}
      const isCompleteSearch = event.type === COMPLETE_SEARCH_HIT || event.type === COMPLETE_SEARCH_MISS || event.type === COMPLETE_SEARCH_FILTERED;
      if (isCompleteSearch) searchOutcomes.completed++;
      if (event.type === COMPLETE_SEARCH_MISS || event.type === COMPLETE_SEARCH_FILTERED) searchOutcomes.noResults++;
      if (event.type === COMPLETE_SEARCH_FILTERED) filteredNoResults++;
      if (event.type === COMPLETE_SEARCH_FILTERED) increment(filteredSearches,(event.path??"").trim().toLowerCase());
      if(event.type==="search"||isCompleteSearch){searchCount++;increment(terms,(event.path??"").trim().toLowerCase());increment(searches,(event.path??"").trim().toLowerCase());}
      if(event.type==="search_no_results"||event.type===COMPLETE_SEARCH_MISS)increment(misses,(event.path??"").trim().toLowerCase());
      if(event.type==="gaffer_connected")gaffer++;
      if(event.type==="checkout_start")checkouts++;
      if(event.type==="register_interest")interest++;
    }
    series.forEach((row,i)=>{row.visitors=daily[i].size});
    const top=await Promise.all([...items.entries()].sort(([,a],[,b])=>b.adds-a.adds||a.title.localeCompare(b.title)).slice(0,25).map(async ([key,item])=>{
      const id=item.listingId?ctx.db.normalizeId("listings",item.listingId):null,listing=id?await ctx.db.get(id):null;
      const imageSources=listingImages(listing);return {...item,opens:item.listingId ? openedItems.get(key)?.opens ?? 0 : null,title:listing?.title??item.title,marketingOnly:listing?isMarketingOnly(listing):null,heroImage:imageSources[0]??null,imageSources};
    }));
    const topOpened=await Promise.all([...openedItems.entries()].sort(([,a],[,b])=>b.opens-a.opens||a.title.localeCompare(b.title)).slice(0,25).map(async ([key,item])=>{
      const id=item.listingId?ctx.db.normalizeId("listings",item.listingId):null,listing=id?await ctx.db.get(id):null;
      const browserActivity = { opened: 0, addedAfterOpen: 0 };
      for (const { firstOpen, lastAdd } of listingJourneys.get(key)?.values() ?? []) {
        if (firstOpen === undefined) continue;
        browserActivity.opened++;
        if (lastAdd !== undefined && lastAdd > firstOpen) browserActivity.addedAfterOpen++;
      }
      const imageSources=listingImages(listing);return {...item,adds:item.listingId ? items.get(key)?.adds ?? 0 : null,browserActivity:browserActivity.opened ? browserActivity : null,title:listing?.title??item.title,marketingOnly:listing?isMarketingOnly(listing):null,heroImage:imageSources[0]??null,imageSources};
    }));
    const accounts=await ctx.db.query("accounts").collect(), members=accounts.filter(account=>membershipActiveNow(account,now)), tiers=new Map<string,number>();
    for(const member of members)increment(tiers,membershipTierFor(member)??"Member");
    const sorted=(map:Map<string,number>)=>[...map].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
    return {authorized:true as const,journey:{...demandJourney,replacements:replacementRows},partial:partial || paidBookings.partial,eventsPartial:partial,purchasesPartial:paidBookings.partial,pageViews,searchCount,searchOutcomes,filteredNoResults,filteredSearches:sorted(filteredSearches).slice(0,20),purchases:paidBookings.count,tags:sorted(tags),terms:sorted(terms).slice(0,50),days:duration,since,now,uniqueVisitors:unique.size,listingOpens,cartAdds,gaffer,noResults:[...misses.values()].reduce((n,v)=>n+v,0),checkouts,interest,series,top,topOpened,searches:sorted(searches).slice(0,20),misses:sorted(misses).slice(0,20),pages:sorted(new Map([...pages].map(([key,value])=>[key,value.size]))).slice(0,8),membership:{active:members.length,new:members.filter(a=>(a.membershipSubscriptionCreatedAt??a.createdAt)>=since&&(a.membershipSubscriptionCreatedAt??a.createdAt)<=now).length,scheduledCancellations:members.filter(a=>a.membershipCancelAtPeriodEnd).length,tiers:sorted(tiers)}};
  }
});
