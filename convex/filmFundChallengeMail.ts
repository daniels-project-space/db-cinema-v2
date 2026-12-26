"use node";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { sendMail } from "./lib/mailer";

const IG = "https://www.instagram.com/dbcinemarentalslondon/";
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));

function timelineHtml(timeline: { stage: string; detail: string }[]) {
  return `<ol>${timeline.map((t) => `<li><strong>${esc(t.stage)}</strong>: ${esc(t.detail)}</li>`).join("")}</ol>`;
}

export const confirmation = internalAction({
  args: { applicationId: v.id("film_fund_applications") },
  handler: async (ctx, a): Promise<void> => {
    const c: any = await ctx.runQuery(internal.filmFundChallenge.mailContext, { applicationId: a.applicationId });
    if (!c?.app?.submittedAt) return;
    const app = c.app;
    const origin = new URL(process.env.APP_URL ?? "https://dbcinemarentals.com").origin;
    const student = app.student ? `<p>Student ID check: ${esc(app.studentIdCheck?.verdict ?? "pending")}. Didit name match: ${esc(app.diditNameMatchStatus ?? "pending_didit_verification")}.${app.diditNameMatchStatus === "pending_didit_verification" ? " Didit identity verification is required to qualify." : ""}</p>` : "";
    const html = `<h2>Film Fund Challenge application received</h2><p>Hi ${esc(app.fullName)},</p><p>We received your application for <strong>${esc(app.projectTitle)}</strong>.</p><p>Eligibility: ${esc(app.eligibilityBasis ?? "confirmed")}. Ticket: ${esc(app.ticketType)} (${esc(app.ticketStatus)}).</p>${student}<p>Instagram check: ${esc(app.instagramCheck?.verdict ?? "needs_review")}.</p><h3>Submission timeline</h3>${timelineHtml(c.timeline)}<p>Next, our team reviews complete submissions. We will email you when the status changes.</p><p><a href="${IG}">Follow DB Cinema Rentals on Instagram</a> · <a href="${origin}/film-fund#challenge">View the challenge</a></p>`;
    const ok = await sendMail(ctx, { deliveryKey: `film-fund-challenge-confirm:${app._id}:${app.submittedAt}`, to: app.email, subject: "DB Cinema Film Fund Challenge · application received", html });
    if (ok) await ctx.runMutation(internal.filmFundChallenge.markConfirmation, { applicationId: app._id });
  },
});

const STATUS_COPY: Record<string, string> = {
  under_review: "Your Film Fund Challenge application is now under review.",
  shortlisted: "Your Film Fund Challenge application has been shortlisted.",
  approved_online: "Your Film Fund Challenge application has been approved and published online.",
  rejected: "Your Film Fund Challenge application was not selected this round.",
  info_requested: "We need more information about your Film Fund Challenge application.",
};

export const statusUpdate = internalAction({
  args: { applicationId: v.id("film_fund_applications"), reviewStatus: v.string() },
  handler: async (ctx, a): Promise<void> => {
    const c: any = await ctx.runQuery(internal.filmFundChallenge.mailContext, { applicationId: a.applicationId });
    if (!c?.app) return;
    const app = c.app;
    const origin = new URL(process.env.APP_URL ?? "https://dbcinemarentals.com").origin;
    const note = app.reviewNote ? `<p>Note from the team: ${esc(app.reviewNote)}</p>` : "";
    const html = `<h2>Film Fund Challenge update</h2><p>Hi ${esc(app.fullName)},</p><p>${esc(STATUS_COPY[a.reviewStatus] ?? "Your Film Fund Challenge application status was updated.")}</p>${note}<p>Published online: ${app.publishedOnline ? "yes" : "no"}.</p><h3>Submission timeline</h3>${timelineHtml(c.timeline)}<p><a href="${origin}/film-fund#challenge">View the Film Fund Challenge</a></p>`;
    await sendMail(ctx, { deliveryKey: `film-fund-challenge-status:${app._id}:${a.reviewStatus}:${app.updatedAt}`, to: app.email, subject: "DB Cinema Film Fund Challenge · status update", html });
  },
});
