import { v } from "convex/values";
import { mutation, query, type MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { assertAdmin, checkAdminToken } from "./adminAuth";
import { buildCaseEvidencePack, evidencePackMarkdown } from "../shared/caseEvidencePack";

export async function generateCaseEvidencePack(ctx: MutationCtx, bookingId: Id<"bookings">, caseId?: Id<"rental_damage_cases">) {
  const booking = await ctx.db.get(bookingId);
  if (!booking) throw Error("Rental not found.");
  const caseRecord = caseId ? await ctx.db.get(caseId) : null;
  if (caseId && (!caseRecord || caseRecord.bookingId !== bookingId)) throw Error("Case unavailable.");
  const account = booking.accountId ? await ctx.db.get(booking.accountId) : null;
  const charges = await ctx.db.query("rental_security_charges").withIndex("by_booking", q => q.eq("bookingId", bookingId)).take(100);
  const generatedAt = Date.now();
  const pack = buildCaseEvidencePack({ generatedAt, booking, account, caseRecord, charges });
  const markdown = evidencePackMarkdown(pack);
  const json = JSON.stringify(pack, null, 2);
  const existing = caseId
    ? await ctx.db.query("case_evidence_packs").withIndex("by_case", q => q.eq("caseId", caseId)).first()
    : null;
  if (existing) {
    await ctx.db.patch(existing._id, { markdown, json, generatedAt, revision: existing.revision + 1 });
    return existing._id;
  }
  return await ctx.db.insert("case_evidence_packs", { bookingId, ...(caseId ? { caseId } : {}), ...(booking.accountId ? { accountId: booking.accountId } : {}), markdown, json, generatedAt, revision: 1 });
}

export const regenerate = mutation({
  args: { token: v.string(), bookingId: v.id("bookings"), caseId: v.optional(v.id("rental_damage_cases")) },
  handler: async (ctx, args) => {
    await assertAdmin(ctx, args.token, "caseEvidencePacks.regenerate");
    return await generateCaseEvidencePack(ctx, args.bookingId, args.caseId);
  },
});

export const forCase = query({
  args: { token: v.string(), caseId: v.id("rental_damage_cases") },
  handler: async (ctx, args) => {
    if (!checkAdminToken(args.token)) throw Error("Admin access required.");
    const pack = await ctx.db.query("case_evidence_packs").withIndex("by_case", q => q.eq("caseId", args.caseId)).first();
    return pack ? { id: pack._id, markdown: pack.markdown, json: pack.json, generatedAt: pack.generatedAt, revision: pack.revision } : null;
  },
});

export const forBooking = query({
  args: { token: v.string(), bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    if (!checkAdminToken(args.token)) throw Error("Admin access required.");
    const packs = await ctx.db.query("case_evidence_packs").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).take(50);
    return packs.map(pack => ({ id: pack._id, caseId: pack.caseId ?? null, generatedAt: pack.generatedAt, revision: pack.revision, markdown: pack.markdown, json: pack.json }));
  },
});
