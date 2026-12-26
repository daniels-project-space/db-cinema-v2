import { v } from "convex/values";
import { action, internalAction, internalMutation, internalQuery, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { assertAdmin, checkAdminToken } from "./adminAuth";
import { adminSessionMigrationReady, assertAdminScopeSession } from "./adminAccountSessionV2";
import { accountForToken, ownedBooking, postRentalMessage } from "./lib/rentalChat";
import {
  ALTERNATIVE_PAYMENT_NOTICE,
  MEDIATION_WINDOW_NOTICE,
  bookingReference,
  buildCaseOpenedEmail,
  mediationDailyRatePence,
  mediationDeadline,
  mediationPayPath,
  mediationStatusLabel,
  settlementForOutcome,
  type MediationOutcome,
} from "../shared/mediationCase";

const siteUrl = () => (process.env.APP_URL || "https://dbcinemarentals.com").replace(/\/$/, "");

function newPayToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

async function adminRead(ctx: QueryCtx, token: string) {
  if (process.env.ADMIN_SESSION_RENTAL_CASES_V2 === "enabled") {
    if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
    await assertAdminScopeSession(ctx, token, "rentals:read");
  } else if (!checkAdminToken(token)) throw Error("unauthorized");
}

async function adminWrite(ctx: MutationCtx, token: string, fn: string) {
  if (process.env.ADMIN_SESSION_RENTAL_CASES_V2 === "enabled") {
    if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
    await assertAdminScopeSession(ctx, token, "rentals:write");
    await ctx.db.insert("admin_audit_log", { at: Date.now(), success: true, limited: false, fn });
  } else await assertAdmin(ctx, token, fn);
}

type CaseRow = any;

/** Effective outcome/settlement, settling lazily once the 48-hour window has expired. */
function effectiveMediation(record: CaseRow, now: number) {
  const deadline = mediationDeadline(record.openedAt);
  const claimPence = typeof record.claimAmountPence === "number" ? record.claimAmountPence : 0;
  const dailyRatePence = record.mediationDailyRatePence ?? null;
  const downtimeDays = record.mediationDowntimeDays ?? 0;
  const evidenced = record.mediationEvidencedExtraCostsPence;
  let outcome: MediationOutcome | null = record.mediationOutcome ?? null;
  let closedAt: number | null = record.mediationClosedAt ?? null;
  let closeReason: string | null = record.mediationCloseReason ?? null;
  let closedEarly: boolean | null = record.mediationClosedEarly ?? null;
  let lazy = false;
  if (!outcome && now >= deadline) {
    outcome = "unresolved";
    closedAt = deadline;
    closeReason = "48-hour mediation window expired";
    closedEarly = false;
    lazy = true;
  }
  const settlement = outcome
    ? settlementForOutcome(outcome, { claimPence, evidencedExtraCostsPence: evidenced, dailyRatePence, downtimeDays })
    : settlementForOutcome("unresolved", { claimPence, evidencedExtraCostsPence: evidenced, dailyRatePence, downtimeDays });
  const stored = typeof record.mediationTotalPence === "number" && !lazy;
  return {
    deadline,
    outcome,
    closedAt,
    closeReason,
    closedEarly,
    lazy,
    claimPence,
    dailyRatePence,
    downtimeDays,
    feePence: stored ? record.mediationFeePence ?? settlement.feePence : settlement.feePence,
    downtimePence: stored ? record.mediationDowntimePence ?? settlement.downtimePence : settlement.downtimePence,
    totalPence: stored ? record.mediationTotalPence ?? settlement.totalPence : settlement.totalPence,
    prospective: !outcome,
  };
}

function caseView(record: CaseRow, now: number) {
  const m = effectiveMediation(record, now);
  const open = !m.outcome;
  return {
    caseId: record._id,
    title: record.title,
    details: record.details,
    claimAmountPence: typeof record.claimAmountPence === "number" ? record.claimAmountPence : null,
    openedAt: record.openedAt,
    deadline: m.deadline,
    outcome: m.outcome,
    statusLabel: mediationStatusLabel(m.outcome),
    msRemaining: Math.max(0, m.deadline - now),
    downtimeDays: m.downtimeDays,
    dailyRatePence: m.dailyRatePence,
    feePence: m.feePence,
    downtimePence: m.downtimePence,
    totalPence: open ? m.claimPence : m.totalPence,
    prospective: open,
    note: open ? "Not charged if resolved within 48 hours" : null,
    payPath: open && record.claimAmountPence !== undefined && record.mediationPayToken ? mediationPayPath(record.mediationPayToken) : null,
    paidAt: record.mediationPaidAt ?? null,
    closedAt: m.closedAt,
    closeReason: m.closeReason,
    closedEarly: m.closedEarly,
  };
}

/** Starts the 48-hour mediation flow for a newly opened case. Idempotent. */
export async function startMediationForCase(ctx: any, caseId: any) {
  const record = await ctx.db.get(caseId);
  if (!record) return null;
  if (record.mediationEmail) return null;
  const booking = await ctx.db.get(record.bookingId);
  if (!booking) return null;
  const now = Date.now();
  const deadline = mediationDeadline(record.openedAt);
  const dailyRatePence = mediationDailyRatePence(booking, record);
  const account = record.accountId ? await ctx.db.get(record.accountId) : booking.accountId ? await ctx.db.get(booking.accountId) : null;
  const to = String(booking.customerEmail ?? booking.guestEmail ?? account?.email ?? "").trim();
  const link = `${siteUrl()}/account?rental=${String(booking._id)}#chat`;
  const payToken = record.mediationPayToken ?? (record.claimAmountPence !== undefined ? newPayToken() : undefined);
  const payLink = record.claimAmountPence !== undefined && payToken ? `${siteUrl()}${mediationPayPath(payToken)}` : null;
  const email = buildCaseOpenedEmail({
    bookingRef: bookingReference(booking),
    items: [record.title],
    issueSummary: record.details,
    claimAmountPence: record.claimAmountPence,
    link,
    deadlineAt: deadline,
    payLink,
  });
  await ctx.db.patch(record._id, {
    mediationEmail: { to, subject: email.subject, text: email.text, html: email.html, queuedAt: now, state: "queued" as const },
    ...(dailyRatePence !== null ? { mediationDailyRatePence: dailyRatePence } : {}),
    ...(payToken ? { mediationPayToken: payToken } : {}),
  });
  const accountId = record.accountId ?? booking.accountId;
  if (accountId) {
    try {
      await postRentalMessage(ctx, {
        accountId,
        bookingId: record.bookingId,
        sender: "system",
        text: [
          `48-hour mediation opened for ${record.title}.`,
          `Issue summary: ${record.details}`,
          record.claimAmountPence !== undefined ? `Claim amount: £${(record.claimAmountPence / 100).toFixed(2)}.` : "The claim amount has not been set yet.",
          MEDIATION_WINDOW_NOTICE,
          ALTERNATIVE_PAYMENT_NOTICE,
          payLink ? `Accept & Pay Now (waives the 15% fee and downtime): ${payLink}` : "The Accept & Pay Now link appears here once the claim amount is set.",
          `Live case status: ${link}`,
        ].join("\n"),
        meta: { kind: "mediation_case_opened", caseId: String(record._id) },
      });
    } catch {
      // The email and case record still stand if the chat thread cannot be written.
    }
  }
  await ctx.scheduler.runAfter(0, internal.mediationCases.deliverInfoEmail, { caseId: record._id });
  await ctx.scheduler.runAfter(Math.max(0, deadline - now), internal.mediationCases.expireWindow, { caseId: record._id });
  return record._id;
}

export const _caseForDelivery = internalQuery({
  args: { caseId: v.id("rental_damage_cases") },
  handler: async (ctx, { caseId }) => {
    const record = await ctx.db.get(caseId);
    if (!record) return null;
    return { caseId: record._id, email: record.mediationEmail ?? null };
  },
});

export const _recordDelivery = internalMutation({
  args: {
    caseId: v.id("rental_damage_cases"),
    state: v.union(v.literal("sent"), v.literal("failed"), v.literal("skipped")),
    sentAt: v.optional(v.number()),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const record = await ctx.db.get(args.caseId);
    if (!record?.mediationEmail) return null;
    await ctx.db.patch(record._id, {
      mediationEmail: {
        ...record.mediationEmail,
        state: args.state,
        ...(args.sentAt ? { sentAt: args.sentAt } : {}),
        ...(args.error ? { error: args.error.slice(0, 500) } : {}),
      },
    });
    return record._id;
  },
});

/** Sends the case-opened info email through Resend. Never throws. */
export const deliverInfoEmail = internalAction({
  args: { caseId: v.id("rental_damage_cases") },
  handler: async (ctx, { caseId }): Promise<{ state: string }> => {
    try {
      const row = await ctx.runQuery(internal.mediationCases._caseForDelivery, { caseId });
      const email = row?.email;
      if (!email) return { state: "skipped" };
      const key = process.env.RESEND_API_KEY;
      if (!key || !email.to) {
        await ctx.runMutation(internal.mediationCases._recordDelivery, { caseId, state: "skipped" });
        return { state: "skipped" };
      }
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({
          from: process.env.RESEND_FROM_EMAIL || "DB Cinema Rentals <info@dbcinemarentals.com>",
          to: [email.to],
          subject: email.subject,
          text: email.text,
          html: email.html,
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) {
        await ctx.runMutation(internal.mediationCases._recordDelivery, { caseId, state: "failed", error: `Resend ${response.status}` });
        return { state: "failed" };
      }
      await ctx.runMutation(internal.mediationCases._recordDelivery, { caseId, state: "sent", sentAt: Date.now() });
      return { state: "sent" };
    } catch (error: any) {
      try {
        await ctx.runMutation(internal.mediationCases._recordDelivery, { caseId, state: "failed", error: String(error?.message ?? error) });
      } catch {}
      return { state: "failed" };
    }
  },
});

/** Settles an open mediation as unresolved once the 48-hour window has expired. */
export const expireWindow = internalMutation({
  args: { caseId: v.id("rental_damage_cases") },
  handler: async (ctx, { caseId }) => {
    const record = await ctx.db.get(caseId);
    if (!record || record.mediationOutcome) return null;
    const now = Date.now();
    const deadline = mediationDeadline(record.openedAt);
    if (now < deadline) return null;
    const claimPence = typeof record.claimAmountPence === "number" ? record.claimAmountPence : 0;
    const settlement = settlementForOutcome("unresolved", {
      claimPence,
      evidencedExtraCostsPence: record.mediationEvidencedExtraCostsPence,
      dailyRatePence: record.mediationDailyRatePence ?? null,
      downtimeDays: record.mediationDowntimeDays ?? 0,
    });
    await ctx.db.patch(record._id, {
      mediationOutcome: "unresolved" as const,
      mediationClosedAt: deadline,
      mediationCloseReason: "48-hour mediation window expired",
      mediationClosedEarly: false,
      mediationFeePence: settlement.feePence,
      mediationDowntimePence: settlement.downtimePence,
      mediationTotalPence: settlement.totalPence,
    });
    return record._id;
  },
});

export const setClaimAmount = mutation({
  args: {
    token: v.string(),
    bookingId: v.id("bookings"),
    caseId: v.id("rental_damage_cases"),
    claimAmountPence: v.number(),
    downtimeDays: v.optional(v.number()),
    evidencedExtraCostsPence: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await adminWrite(ctx, args.token, "mediationCases.setClaimAmount");
    if (!Number.isInteger(args.claimAmountPence) || args.claimAmountPence < 0) throw Error("Enter a non-negative claim amount in pence.");
    if (args.downtimeDays !== undefined && (!Number.isInteger(args.downtimeDays) || args.downtimeDays < 0 || args.downtimeDays > 365)) throw Error("Downtime days must be a whole number between 0 and 365.");
    if (args.evidencedExtraCostsPence !== undefined && (!Number.isInteger(args.evidencedExtraCostsPence) || args.evidencedExtraCostsPence < 0)) throw Error("Evidenced extra handling costs must be a non-negative whole number of pence.");
    const record = await ctx.db.get(args.caseId);
    if (!record || record.bookingId !== args.bookingId) throw Error("Case unavailable.");
    const booking = await ctx.db.get(args.bookingId);
    if (!booking) throw Error("Rental not found.");
    const dailyRatePence = record.mediationDailyRatePence ?? mediationDailyRatePence(booking, record);
    const downtimeDays = args.downtimeDays ?? record.mediationDowntimeDays ?? 0;
    const evidenced = args.evidencedExtraCostsPence ?? record.mediationEvidencedExtraCostsPence;
    const payToken = record.mediationPayToken ?? newPayToken();
    const patch: Record<string, unknown> = {
      claimAmountPence: args.claimAmountPence,
      mediationDowntimeDays: downtimeDays,
      mediationPayToken: payToken,
      ...(dailyRatePence !== null ? { mediationDailyRatePence: dailyRatePence } : {}),
      ...(evidenced !== undefined ? { mediationEvidencedExtraCostsPence: evidenced } : {}),
    };
    if (record.mediationOutcome === "unresolved") {
      const settlement = settlementForOutcome("unresolved", { claimPence: args.claimAmountPence, evidencedExtraCostsPence: evidenced, dailyRatePence, downtimeDays });
      patch.mediationFeePence = settlement.feePence;
      patch.mediationDowntimePence = settlement.downtimePence;
      patch.mediationTotalPence = settlement.totalPence;
    }
    await ctx.db.patch(record._id, patch);
    if (!record.mediationOutcome) {
      const accountId = record.accountId ?? booking.accountId;
      if (accountId) {
        try {
          const payPath = mediationPayPath(payToken);
          await postRentalMessage(ctx, {
            accountId,
            bookingId: record.bookingId,
            sender: "system",
            text: `Claim amount updated: £${(args.claimAmountPence / 100).toFixed(2)} for ${record.title}.${payPath ? ` Accept & Pay Now (waives the 15% fee and downtime): ${siteUrl()}${payPath}` : ""}`,
            meta: { kind: "mediation_claim_amount_updated", caseId: String(record._id) },
          });
        } catch {
          // The claim amount still stands if the chat thread cannot be written.
        }
      }
    }
    return { caseId: record._id, payPath: mediationPayPath(payToken) };
  },
});

export const closeMediation = mutation({
  args: {
    token: v.string(),
    bookingId: v.id("bookings"),
    caseId: v.id("rental_damage_cases"),
    reason: v.string(),
    outcome: v.union(v.literal("resolved"), v.literal("unresolved")),
  },
  handler: async (ctx, args) => {
    await adminWrite(ctx, args.token, "mediationCases.closeMediation");
    const reason = args.reason.trim();
    if (reason.length < 3) throw Error("Enter a close reason of at least 3 characters.");
    const record = await ctx.db.get(args.caseId);
    if (!record || record.bookingId !== args.bookingId) throw Error("Case unavailable.");
    if (record.mediationOutcome) throw Error("This mediation is already closed.");
    const now = Date.now();
    const deadline = mediationDeadline(record.openedAt);
    if (args.outcome === "resolved" && now > deadline) throw Error("The 48-hour mediation window has expired; this case can only be closed unresolved.");
    const claimPence = typeof record.claimAmountPence === "number" ? record.claimAmountPence : 0;
    const settlement = settlementForOutcome(args.outcome, {
      claimPence,
      evidencedExtraCostsPence: record.mediationEvidencedExtraCostsPence,
      dailyRatePence: record.mediationDailyRatePence ?? null,
      downtimeDays: record.mediationDowntimeDays ?? 0,
    });
    await ctx.db.patch(record._id, {
      mediationOutcome: args.outcome,
      mediationClosedAt: now,
      mediationCloseReason: reason,
      mediationClosedEarly: now < deadline,
      mediationFeePence: settlement.feePence,
      mediationDowntimePence: settlement.downtimePence,
      mediationTotalPence: settlement.totalPence,
    });
    return { caseId: record._id, ...settlement };
  },
});

export const forAdmin = query({
  args: { token: v.string(), bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    await adminRead(ctx, args.token);
    const now = Date.now();
    const rows = await ctx.db.query("rental_damage_cases").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).take(100);
    return { cases: rows.map(record => caseView(record, now)) };
  },
});

export const forRenter = query({
  args: { token: v.string(), bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    const account = await accountForToken(ctx, args.token);
    if (!account) return { cases: [] };
    await ownedBooking(ctx, account, args.bookingId);
    const now = Date.now();
    const rows = await ctx.db.query("rental_damage_cases").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).take(100);
    return { cases: rows.map(record => caseView(record, now)) };
  },
});

/** Public view for the mediation payment page: title, claim amount and outcome only. */
export const viewByPayToken = query({
  args: { payToken: v.string() },
  handler: async (ctx, { payToken }) => {
    if (!/^[a-f0-9]{32,}$/.test(payToken)) return null;
    const record = await ctx.db.query("rental_damage_cases").withIndex("by_mediation_pay_token", q => q.eq("mediationPayToken", payToken)).first();
    if (!record) return null;
    const now = Date.now();
    const m = effectiveMediation(record, now);
    return {
      title: record.title,
      claimAmountPence: typeof record.claimAmountPence === "number" ? record.claimAmountPence : null,
      outcome: m.outcome,
      bookingId: record.bookingId,
      deadline: m.deadline,
      msRemaining: Math.max(0, m.deadline - now),
      statusLabel: mediationStatusLabel(m.outcome),
      paidAt: record.mediationPaidAt ?? null,
    };
  },
});

/** Verifies the account token belongs to the renter who owns the case's booking. */
export const _renterOwnsCase = internalQuery({
  args: { token: v.string(), payToken: v.string() },
  handler: async (ctx, { token, payToken }) => {
    const account = await accountForToken(ctx, token);
    if (!account) return false;
    if (!/^[a-f0-9]{32,}$/.test(payToken)) return false;
    const record = await ctx.db.query("rental_damage_cases").withIndex("by_mediation_pay_token", q => q.eq("mediationPayToken", payToken)).first();
    if (!record) return false;
    const booking = await ctx.db.get(record.bookingId);
    if (!booking) return false;
    if (record.accountId && String(record.accountId) === String(account._id)) return true;
    return !!booking.accountId && String(booking.accountId) === String(account._id);
  },
});

export const _caseByPayToken = internalQuery({
  args: { payToken: v.string() },
  handler: async (ctx, { payToken }) => {
    if (!/^[a-f0-9]{32,}$/.test(payToken)) return null;
    const record = await ctx.db.query("rental_damage_cases").withIndex("by_mediation_pay_token", q => q.eq("mediationPayToken", payToken)).first();
    if (!record) return null;
    return {
      caseId: record._id,
      bookingId: record.bookingId,
      title: record.title,
      claimAmountPence: record.claimAmountPence ?? null,
      openedAt: record.openedAt,
      outcome: record.mediationOutcome ?? null,
      paidAt: record.mediationPaidAt ?? null,
      sessionId: record.mediationPaySessionId ?? null,
    };
  },
});

export const _recordPaySession = internalMutation({
  args: { caseId: v.id("rental_damage_cases"), sessionId: v.string() },
  handler: async (ctx, { caseId, sessionId }) => {
    await ctx.db.patch(caseId, { mediationPaySessionId: sessionId });
    return caseId;
  },
});

/** Marks a mediation resolved within the window once the Stripe payment is confirmed. */
export const _markPaid = internalMutation({
  args: { caseId: v.id("rental_damage_cases") },
  handler: async (ctx, { caseId }) => {
    const record = await ctx.db.get(caseId);
    if (!record) throw Error("Case unavailable.");
    if (record.mediationOutcome) return { outcome: record.mediationOutcome };
    const now = Date.now();
    const deadline = mediationDeadline(record.openedAt);
    const claimPence = typeof record.claimAmountPence === "number" ? record.claimAmountPence : 0;
    const withinWindow = now <= deadline;
    const outcome: MediationOutcome = withinWindow ? "resolved" : "unresolved";
    const settlement = settlementForOutcome(outcome, {
      claimPence,
      evidencedExtraCostsPence: record.mediationEvidencedExtraCostsPence,
      dailyRatePence: record.mediationDailyRatePence ?? null,
      downtimeDays: record.mediationDowntimeDays ?? 0,
    });
    await ctx.db.patch(record._id, {
      mediationOutcome: outcome,
      mediationClosedAt: now,
      mediationCloseReason: withinWindow ? "Paid via Accept & Pay Now within 48 hours" : "Paid after the 48-hour mediation window",
      mediationClosedEarly: now < deadline,
      mediationPaidAt: now,
      mediationFeePence: settlement.feePence,
      mediationDowntimePence: settlement.downtimePence,
      mediationTotalPence: settlement.totalPence,
    });
    return { outcome };
  },
});

/** Creates a Stripe Checkout Session for the claim amount only (Accept & Pay Now). */
export const startPayment = action({
  args: { token: v.string(), payToken: v.string() },
  handler: async (ctx, args): Promise<{ url: string }> => {
    const owns = await ctx.runQuery(internal.mediationCases._renterOwnsCase, { token: args.token, payToken: args.payToken });
    if (!owns) throw Error("Sign in with the account that made this booking to pay this mediation.");
    const row = await ctx.runQuery(internal.mediationCases._caseByPayToken, { payToken: args.payToken });
    if (!row) throw Error("This mediation payment link is invalid.");
    if (row.outcome) throw Error("This mediation is already closed.");
    if (row.claimAmountPence === null || row.claimAmountPence <= 0) throw Error("The claim amount has not been set yet.");
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) throw Error("Payment is unavailable right now.");
    const base = siteUrl();
    const body = new URLSearchParams();
    body.set("mode", "payment");
    body.set("line_items[0][price_data][currency]", "gbp");
    body.set("line_items[0][price_data][product_data][name]", `Mediation settlement · ${row.title}`);
    body.set("line_items[0][price_data][unit_amount]", String(row.claimAmountPence));
    body.set("line_items[0][quantity]", "1");
    body.set("payment_intent_data[request_three_d_secure]", "any");
    body.set("metadata[caseId]", String(row.caseId));
    body.set("metadata[bookingId]", String(row.bookingId));
    body.set("metadata[kind]", "mediation_settlement");
    body.set("success_url", `${base}/pay/mediation/${args.payToken}?paid=1`);
    body.set("cancel_url", `${base}/account?rental=${String(row.bookingId)}#chat`);
    const response = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw Error("The mediation payment session could not be created.");
    const session = await response.json() as { id?: string; url?: string | null };
    if (!session.id || !session.url) throw Error("The mediation payment session could not be created.");
    await ctx.runMutation(internal.mediationCases._recordPaySession, { caseId: row.caseId, sessionId: session.id });
    return { url: session.url };
  },
});

/** Confirms the Stripe payment for a mediation link and marks it resolved within the window. */
export const confirmPayment = action({
  args: { payToken: v.string() },
  handler: async (ctx, args): Promise<{ outcome: string }> => {
    const row = await ctx.runQuery(internal.mediationCases._caseByPayToken, { payToken: args.payToken });
    if (!row) throw Error("This mediation payment link is invalid.");
    if (row.outcome) return { outcome: row.outcome };
    if (!row.sessionId) throw Error("No payment session has been started for this mediation.");
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) throw Error("Payment is unavailable right now.");
    const response = await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(row.sessionId)}`, {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw Error("The payment status could not be checked.");
    const session = await response.json() as { payment_status?: string };
    if (session.payment_status !== "paid") return { outcome: "pending" };
    const result = await ctx.runMutation(internal.mediationCases._markPaid, { caseId: row.caseId });
    return { outcome: result.outcome };
  },
});
