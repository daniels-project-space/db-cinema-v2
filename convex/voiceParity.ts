import { action, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { accountForToken } from "./lib/rentalChat";
import { rentalsForAccount } from "./lib/rentalAccount";
import { customerFactsForAccount } from "./customerMemory";
import { customerMemorySpokenSummary, type CustomerMemoryFacts } from "../shared/customerMemory";
import { gafferSpokenStageRights } from "../shared/gafferStageRights";

/**
 * Voice Gaffer parity with Website Gaffer for a signed-in web call.
 * Stage rights come from the exact same owner-scoped projection the rental
 * chat Gaffer uses (internal.chat._gafferContext), so refund/reschedule/swap
 * answers cannot drift between channels. Nothing here executes a change.
 */
type Choice = { bookingId: Id<"bookings">; label: string; start: string | null; status: string };

export const voiceSession = internalQuery({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const account: any = await accountForToken(ctx, token);
    if (!account) return null;
    const rentals: any[] = await rentalsForAccount(ctx, account, 10);
    const choices: Choice[] = rentals.filter(booking => booking.status !== "cancelled").map(booking => {
      const lines = Array.isArray(booking.lineItems) ? booking.lineItems : [];
      const start = lines.map((line: any) => line?.start).filter((value: unknown) => typeof value === "number" && Number.isFinite(value)).sort()[0];
      return {
        bookingId: booking._id,
        label: lines.slice(0, 2).map((line: any) => String(line?.title ?? "")).filter(Boolean).join(" and ") || "your rental",
        start: typeof start === "number" ? new Date(start).toISOString().slice(0, 10) : null,
        status: String(booking.status ?? ""),
      };
    });
    const memory: CustomerMemoryFacts | null = await customerFactsForAccount(ctx, account._id);
    return { accountId: account._id as Id<"accounts">, choices, memory };
  },
});

function pickChoice(choices: Choice[], hint: string): Choice | "ambiguous" | null {
  const cleaned = hint.trim().toLowerCase();
  if (!cleaned) {
    const current = choices.filter(choice => !["returned", "completed"].includes(choice.status));
    return current.length === 1 ? current[0] : choices.length ? "ambiguous" : null;
  }
  const exact = choices.find(choice => String(choice.bookingId) === hint.trim());
  if (exact) return exact;
  const matches = choices.filter(choice => choice.label.toLowerCase().includes(cleaned) || (choice.start ?? "").includes(cleaned) || cleaned.split(/\s+/).some(word => word.length > 2 && choice.label.toLowerCase().includes(word)));
  return matches.length === 1 ? matches[0] : matches.length ? "ambiguous" : null;
}

export const rentalRights = action({
  args: { token: v.string(), booking: v.optional(v.string()) },
  handler: async (ctx, { token, booking }): Promise<{ ok: boolean; spoken: string; memory?: string }> => {
    const session = await ctx.runQuery(internal.voiceParity.voiceSession, { token });
    if (!session) return { ok: false, spoken: "Please sign in so I can check your own rental's options. Until then: refund and change options depend on the rental's stage and its signed terms." };
    const memory = customerMemorySpokenSummary(session.memory);
    const chosen = pickChoice(session.choices, (booking ?? "").slice(0, 120));
    if (chosen === null) return { ok: false, spoken: "I can't see a rental on your account yet. I can help you plan a new one instead.", memory };
    if (chosen === "ambiguous") {
      const list = session.choices.slice(0, 3).map(choice => `${choice.label}${choice.start ? ` from ${choice.start}` : ""}`).join(", or ");
      return { ok: false, spoken: `Which rental do you mean — ${list}?`, memory };
    }
    const cx: any = await ctx.runQuery(internal.chat._gafferContext, { accountId: session.accountId, focusBookingId: chosen.bookingId });
    const spoken = cx?.booking ? gafferSpokenStageRights(cx.booking) : null;
    return spoken
      ? { ok: true, spoken: `For ${chosen.label}: ${spoken} Nothing has been changed.`, memory }
      : { ok: false, spoken: "I couldn't check that rental's options just now. Open its chat from your account, or I can pass you to the team.", memory };
  },
});
