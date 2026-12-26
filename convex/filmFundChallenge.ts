import { mutation, query, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { accountForToken } from "./lib/rentalChat";
import { assertAdmin, checkAdminToken } from "./adminAuth";
import { bump } from "./rateLimit";
import { rounds } from "./filmFund";
import { FILM_FUND_TERMS_VERSION } from "../shared/filmFund";
import { membershipActiveNow } from "../shared/membership";
import {
  FILM_FUND_CHALLENGE_RULES_VERSION, FILM_FUND_CHALLENGE_STUDENT_PENCE, FILM_FUND_CHALLENGE_CRITERIA,
  challengeApplicationErrors, challengeRoundOpen, challengeTicketQuote, normalizeInstagramHandle,
  timelineFor, FILM_FUND_CHALLENGE_STATUSES,
} from "../shared/filmFundChallenge";

const RENTED = new Set(["confirmed", "active", "returned"]);
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

export async function challengeRound(ctx: any) {
  const list = await rounds(ctx);
  return list.find((r: any) => r.slug === "spring-2027") ?? list[0];
}

export async function rentedCount(ctx: any, account: any) {
  if (account.firstCleanRentalCompletedAt || account.firstRentalPaidAt) return 1;
  let count = 0;
  for (const status of RENTED) {
    const rows = await ctx.db.query("bookings").withIndex("by_account_status", (q: any) => q.eq("accountId", account._id).eq("status", status)).take(5);
    count += rows.length;
    if (count) return count;
  }
  return 0;
}

async function imageOk(ctx: any, id: any) {
  if (!id) return false;
  const meta = await ctx.db.system.get(id);
  return !!meta && !!meta.size && meta.size <= 20 * 1024 * 1024 && IMAGE_TYPES.includes(meta.contentType ?? "");
}

async function applicationFor(ctx: any, accountId: any, roundSlug: string) {
  const rows = await ctx.db.query("film_fund_applications").withIndex("by_account", (q: any) => q.eq("accountId", accountId)).collect();
  return rows.find((r: any) => r.roundSlug === roundSlug) ?? null;
}

async function withUrls(ctx: any, app: any) {
  if (!app) return null;
  const url = async (id: any) => (id ? await ctx.storage.getUrl(id) : null);
  return {
    ...app,
    profileImageUrl: await url(app.profileImageId),
    studentIdImageUrl: await url(app.studentIdImageId),
    instagramProofImageUrl: await url(app.instagramProofImageId),
  };
}

export const eligibility = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, a) => {
    const round = await challengeRound(ctx);
    const base = {
      submissionsOpen: challengeRoundOpen(round),
      round: round ? { slug: round.slug, name: round.name, state: round.state, opensAt: round.opensAt, deadline: round.deadline, announcementAt: round.announcementAt } : null,
      timeline: round ? timelineFor(round) : [],
      criteria: FILM_FUND_CHALLENGE_CRITERIA,
      studentPence: FILM_FUND_CHALLENGE_STUDENT_PENCE,
      rulesVersion: FILM_FUND_CHALLENGE_RULES_VERSION,
    };
    const account = a.token ? await accountForToken(ctx, a.token) : null;
    if (!account) return { ...base, signedIn: false, eligible: false, eligibilityBasis: null, subscriber: false, completedRentals: 0, subscriptionIncludesTicket: false, standardPence: 3000, standardQuote: null, studentQuote: null };
    const completedRentals = await rentedCount(ctx, account);
    const standardQuote = challengeTicketQuote({ account, student: false, completedRentals });
    const studentQuote = challengeTicketQuote({ account, student: true, completedRentals });
    return {
      ...base, signedIn: true, eligible: standardQuote.eligible, eligibilityBasis: standardQuote.eligibilityBasis,
      subscriber: membershipActiveNow(account), completedRentals,
      subscriptionIncludesTicket: standardQuote.ticketType === "subscription_included",
      standardPence: standardQuote.ticketType === "subscription_included" ? 0 : standardQuote.amountPence,
      standardQuote, studentQuote, accountName: account.name ?? "", accountEmail: account.email ?? "",
    };
  },
});

export const uploadUrl = mutation({
  args: { token: v.string() },
  handler: async (ctx, a) => {
    const account = await accountForToken(ctx, a.token);
    if (!account) throw Error("Sign in to upload files.");
    if (!(await bump(ctx, `fund-challenge-upload:${account._id}`, 40, 3600000)).allowed) throw Error("Too many uploads. Please try again later.");
    return await ctx.storage.generateUploadUrl();
  },
});

const saveArgs = {
  token: v.string(),
  fullName: v.string(), email: v.string(), projectTitle: v.string(), logline: v.string(), synopsis: v.string(),
  criteria: v.array(v.string()), roleCredits: v.string(), portfolioUrl: v.string(), instagramHandle: v.string(),
  instagramProofUrl: v.optional(v.string()), instagramProofImageId: v.optional(v.id("_storage")),
  profileImageId: v.id("_storage"), rulesAccepted: v.boolean(),
  student: v.boolean(), studentIdImageId: v.optional(v.id("_storage")),
};

export const saveApplication = mutation({
  args: saveArgs,
  handler: async (ctx, a) => {
    const account = await accountForToken(ctx, a.token);
    if (!account) throw Error("Sign in to start your Film Fund Challenge application.");
    const round = await challengeRound(ctx);
    if (!challengeRoundOpen(round)) throw Error("Film Fund Challenge submissions are closed.");
    const errors = challengeApplicationErrors(a);
    if (errors.length) throw Error(errors.join(" "));
    if (!(await imageOk(ctx, a.profileImageId))) throw Error("Upload a JPG, PNG or WebP profile photo under 20 MB.");
    if (a.instagramProofImageId && !(await imageOk(ctx, a.instagramProofImageId))) throw Error("Instagram screenshot must be a JPG, PNG or WebP under 20 MB.");
    if (a.student && !a.studentIdImageId) throw Error("Upload your Student ID to use the £8 student ticket.");
    if (a.studentIdImageId && !(await imageOk(ctx, a.studentIdImageId))) throw Error("Student ID must be a JPG, PNG or WebP image under 20 MB.");
    const completedRentals = await rentedCount(ctx, account);
    const quote = challengeTicketQuote({ account, student: a.student, completedRentals });
    if (!quote.eligible) throw Error("Film Fund Challenge entry needs an active subscription or at least one completed rental.");
    const existing = await applicationFor(ctx, account._id, round.slug);
    if (existing?.submittedAt) throw Error("Your Film Fund Challenge application is already submitted.");
    const included = quote.ticketType === "subscription_included";
    const paidAlready = existing?.ticketStatus === "paid";
    const now = Date.now();
    const data: any = {
      accountId: account._id, roundSlug: round.slug,
      fullName: a.fullName.trim(), email: a.email.trim().toLowerCase(), projectTitle: a.projectTitle.trim(),
      logline: a.logline.trim(), synopsis: a.synopsis.trim(), criteria: a.criteria, roleCredits: a.roleCredits.trim(),
      portfolioUrl: a.portfolioUrl.trim(), instagramHandle: normalizeInstagramHandle(a.instagramHandle),
      instagramProofUrl: a.instagramProofUrl?.trim() || undefined, instagramProofImageId: a.instagramProofImageId,
      profileImageId: a.profileImageId, rulesAccepted: true, rulesVersion: FILM_FUND_TERMS_VERSION,
      eligibilityBasis: quote.eligibilityBasis ?? undefined,
      ticketType: paidAlready ? existing.ticketType : quote.ticketType,
      amountPence: paidAlready ? existing.amountPence : quote.amountPence,
      ticketStatus: included ? "covered" : paidAlready ? "paid" : existing?.ticketStatus === "pending" ? "pending" : "unpaid",
      student: a.student, studentIdImageId: a.studentIdImageId,
      diditNameMatchStatus: a.student ? (existing?.diditNameMatchStatus ?? "pending_didit_verification") : "not_required",
      reviewStatus: existing?.reviewStatus ?? "draft", publishedOnline: existing?.publishedOnline ?? false,
      updatedAt: now,
    };
    if (existing && a.studentIdImageId !== existing.studentIdImageId) { data.studentIdCheck = undefined; }
    if (existing) { await ctx.db.patch(existing._id, data); return existing._id; }
    return await ctx.db.insert("film_fund_applications", { ...data, createdAt: now });
  },
});

export const mine = query({
  args: { token: v.string() },
  handler: async (ctx, a) => {
    const account = await accountForToken(ctx, a.token);
    if (!account) return null;
    const round = await challengeRound(ctx);
    return await withUrls(ctx, await applicationFor(ctx, account._id, round.slug));
  },
});

export const submit = mutation({
  args: { token: v.string(), applicationId: v.id("film_fund_applications") },
  handler: async (ctx, a) => {
    const account = await accountForToken(ctx, a.token);
    const app = await ctx.db.get(a.applicationId);
    if (!account || !app || app.accountId !== account._id) throw Error("Application not found.");
    if (app.submittedAt) return { submitted: true, already: true };
    const round = await challengeRound(ctx);
    if (!challengeRoundOpen(round)) throw Error("Film Fund Challenge submissions are closed.");
    const errors = challengeApplicationErrors(app);
    if (errors.length) throw Error(errors.join(" "));
    if (!(await imageOk(ctx, app.profileImageId))) throw Error("Upload a profile photo.");
    const completedRentals = await rentedCount(ctx, account);
    const quote = challengeTicketQuote({ account, student: app.student, completedRentals });
    if (!quote.eligible) throw Error("Film Fund Challenge entry needs an active subscription or at least one completed rental.");
    const covered = app.ticketStatus === "covered" || quote.ticketType === "subscription_included";
    if (!covered && app.ticketStatus !== "paid") throw Error("Pay your entry ticket before submitting.");
    if (app.student || app.ticketType === "student") {
      if (!app.studentIdImageId) throw Error("Upload your Student ID.");
      if (!app.studentIdCheck) throw Error("Run the Student ID check before submitting.");
      if (app.studentIdCheck.verdict === "failed" || app.studentIdCheck.nameMatchesAccount !== true) throw Error("Your Student ID must be valid and match your account name.");
    }
    const now = Date.now();
    await ctx.db.patch(app._id, {
      reviewStatus: "submitted", submittedAt: now, updatedAt: now,
      ticketStatus: covered ? "covered" : app.ticketStatus,
      instagramCheck: app.instagramCheck ?? { verdict: "needs_review", details: "Instagram check was not completed before submission.", checkedAt: now },
    });
    await ctx.scheduler.runAfter(0, internal.filmFundChallengeMail.confirmation, { applicationId: app._id });
    return { submitted: true, already: false };
  },
});

export const checkContext = internalQuery({
  args: { token: v.string(), applicationId: v.id("film_fund_applications") },
  handler: async (ctx, a) => {
    const account = await accountForToken(ctx, a.token);
    const app = await ctx.db.get(a.applicationId);
    if (!account || !app || app.accountId !== account._id) throw Error("Application not found.");
    return {
      app,
      accountName: account.name ?? app.fullName,
      idVerified: account.idVerified === true,
      diditName: account.rentalVerification?.name ?? null,
      studentIdUrl: app.studentIdImageId ? await ctx.storage.getUrl(app.studentIdImageId) : null,
      proofUrl: app.instagramProofImageId ? await ctx.storage.getUrl(app.instagramProofImageId) : null,
    };
  },
});

export const saveStudentIdCheck = internalMutation({
  args: { applicationId: v.id("film_fund_applications"), check: v.any(), diditNameMatchStatus: v.string() },
  handler: async (ctx, a) => {
    await ctx.db.patch(a.applicationId, { studentIdCheck: a.check, diditNameMatchStatus: a.diditNameMatchStatus as any, updatedAt: Date.now() });
  },
});

export const saveInstagramCheck = internalMutation({
  args: { applicationId: v.id("film_fund_applications"), check: v.object({ verdict: v.union(v.literal("verified"), v.literal("needs_review"), v.literal("failed")), details: v.string(), checkedAt: v.number() }) },
  handler: async (ctx, a) => { await ctx.db.patch(a.applicationId, { instagramCheck: a.check, updatedAt: Date.now() }); },
});

export const mailContext = internalQuery({
  args: { applicationId: v.id("film_fund_applications") },
  handler: async (ctx, a) => {
    const app = await ctx.db.get(a.applicationId);
    if (!app) return null;
    const round = await challengeRound(ctx);
    return { app, timeline: round ? timelineFor(round) : [], roundName: round?.name ?? "Film Fund Challenge" };
  },
});

export const markConfirmation = internalMutation({
  args: { applicationId: v.id("film_fund_applications") },
  handler: async (ctx, a) => { await ctx.db.patch(a.applicationId, { confirmationEmailAt: Date.now() }); },
});

export const showcase = query({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("film_fund_applications").withIndex("by_published", (q: any) => q.eq("publishedOnline", true)).take(60);
    const out = [];
    for (const app of rows) {
      if (app.reviewStatus !== "approved_online") continue;
      out.push({ id: app._id, fullName: app.fullName, projectTitle: app.projectTitle, logline: app.logline, instagramHandle: app.instagramHandle, profileImageUrl: await ctx.storage.getUrl(app.profileImageId) });
    }
    return out;
  },
});

export const adminApplications = query({
  args: { token: v.string(), status: v.optional(v.string()), ticketType: v.optional(v.string()) },
  handler: async (ctx, a) => {
    if (!checkAdminToken(a.token)) return null;
    let rows = await ctx.db.query("film_fund_applications").collect();
    rows = rows.filter((r: any) => r.submittedAt);
    if (a.status) rows = rows.filter((r: any) => r.reviewStatus === a.status);
    if (a.ticketType) rows = rows.filter((r: any) => r.ticketType === a.ticketType);
    rows.sort((x: any, y: any) => (y.submittedAt ?? 0) - (x.submittedAt ?? 0));
    const tiles = [];
    for (const app of rows.slice(0, 200)) {
      tiles.push({
        id: app._id, profileImageUrl: await ctx.storage.getUrl(app.profileImageId), fullName: app.fullName, projectTitle: app.projectTitle,
        ticketType: app.ticketType, ticketStatus: app.ticketStatus, eligibilityBasis: app.eligibilityBasis ?? null,
        studentIdVerdict: app.studentIdCheck?.verdict ?? null, diditNameMatchStatus: app.diditNameMatchStatus ?? null,
        instagramVerdict: app.instagramCheck?.verdict ?? null, reviewStatus: app.reviewStatus, publishedOnline: app.publishedOnline, submittedAt: app.submittedAt,
      });
    }
    return tiles;
  },
});

export const adminApplication = query({
  args: { token: v.string(), applicationId: v.id("film_fund_applications") },
  handler: async (ctx, a) => {
    if (!checkAdminToken(a.token)) return null;
    return await withUrls(ctx, await ctx.db.get(a.applicationId));
  },
});

const REVIEW = new Set(["under_review", "shortlisted", "approved_online", "rejected", "info_requested"]);

export const reviewApplication = mutation({
  args: { token: v.string(), applicationId: v.id("film_fund_applications"), reviewStatus: v.string(), note: v.optional(v.string()) },
  handler: async (ctx, a) => {
    await assertAdmin(ctx, a.token, "filmFundChallenge.reviewApplication", { entityId: a.applicationId });
    if (!REVIEW.has(a.reviewStatus)) throw Error("Unknown review status.");
    const app = await ctx.db.get(a.applicationId);
    if (!app || !app.submittedAt) throw Error("Only submitted applications can be reviewed.");
    const now = Date.now();
    const publishedOnline = a.reviewStatus === "approved_online" ? true : a.reviewStatus === "rejected" ? false : app.publishedOnline;
    await ctx.db.patch(app._id, { reviewStatus: a.reviewStatus, reviewNote: a.note?.slice(0, 2000), publishedOnline, publishedAt: publishedOnline ? (app.publishedAt ?? now) : undefined, updatedAt: now });
    await ctx.scheduler.runAfter(0, internal.filmFundChallengeMail.statusUpdate, { applicationId: app._id, reviewStatus: a.reviewStatus });
    return { ok: true };
  },
});

export const setPublished = mutation({
  args: { token: v.string(), applicationId: v.id("film_fund_applications"), published: v.boolean() },
  handler: async (ctx, a) => {
    await assertAdmin(ctx, a.token, "filmFundChallenge.setPublished", { entityId: a.applicationId });
    const app = await ctx.db.get(a.applicationId);
    if (!app || !app.submittedAt) throw Error("Only submitted applications can be published.");
    if (a.published && !["approved_online", "shortlisted"].includes(app.reviewStatus)) throw Error("Approve or shortlist the application before publishing it online.");
    const now = Date.now();
    await ctx.db.patch(app._id, {
      publishedOnline: a.published,
      publishedAt: a.published ? now : undefined,
      reviewStatus: a.published ? "approved_online" : app.reviewStatus,
      updatedAt: now,
    });
    await ctx.scheduler.runAfter(0, internal.filmFundChallengeMail.statusUpdate, { applicationId: app._id, reviewStatus: a.published ? "approved_online" : app.reviewStatus });
    return { ok: true };
  },
});

export const ticketContext = internalQuery({
  args: { token: v.string(), applicationId: v.id("film_fund_applications") },
  handler: async (ctx, a) => {
    const account = await accountForToken(ctx, a.token);
    const app = await ctx.db.get(a.applicationId);
    if (!account || !app || app.accountId !== account._id) throw Error("Application not found.");
    const round = await challengeRound(ctx);
    const completedRentals = await rentedCount(ctx, account);
    const quote = challengeTicketQuote({ account, student: app.student, completedRentals });
    const tickets = await ctx.db.query("film_fund_challenge_tickets").withIndex("by_application", (q: any) => q.eq("applicationId", app._id)).collect();
    return { app, email: account.email, quote, open: challengeRoundOpen(round), tickets, deadline: round?.deadline ?? Date.now() };
  },
});

export const reserveTicket = internalMutation({
  args: { applicationId: v.id("film_fund_applications"), amountPence: v.number() },
  handler: async (ctx, a) => {
    const app = await ctx.db.get(a.applicationId);
    if (!app) throw Error("Application not found.");
    if (app.ticketStatus === "paid" || app.ticketStatus === "covered") return { paid: true as const, ticket: null };
    const tickets = await ctx.db.query("film_fund_challenge_tickets").withIndex("by_application", (q: any) => q.eq("applicationId", app._id)).collect();
    const existing = tickets.find((t: any) => ["creating", "open"].includes(t.state) && t.amountPence === a.amountPence);
    if (existing) return { paid: false as const, ticket: existing };
    const id = await ctx.db.insert("film_fund_challenge_tickets", { applicationId: app._id, accountId: app.accountId, amountPence: a.amountPence, state: "creating", createdAt: Date.now(), expiresAt: Date.now() + 31 * 60000 });
    await ctx.db.patch(app._id, { ticketStatus: "pending", amountPence: a.amountPence, updatedAt: Date.now() });
    return { paid: false as const, ticket: (await ctx.db.get(id))! };
  },
});

export const markCovered = internalMutation({
  args: { applicationId: v.id("film_fund_applications") },
  handler: async (ctx, a) => { await ctx.db.patch(a.applicationId, { ticketStatus: "covered", ticketType: "subscription_included", amountPence: 0, updatedAt: Date.now() }); },
});

export const saveTicketParams = internalMutation({
  args: { id: v.id("film_fund_challenge_tickets"), sessionParams: v.string() },
  handler: async (ctx, a) => {
    const t = await ctx.db.get(a.id);
    if (!t) throw Error("Ticket checkout is unavailable.");
    if (t.sessionParams && t.sessionParams !== a.sessionParams) return;
    await ctx.db.patch(t._id, { sessionParams: a.sessionParams });
  },
});

export const bindTicket = internalMutation({
  args: { id: v.id("film_fund_challenge_tickets"), sessionId: v.string() },
  handler: async (ctx, a) => {
    const t = await ctx.db.get(a.id);
    if (!t || (t.sessionId && t.sessionId !== a.sessionId)) throw Error("Ticket checkout mismatch.");
    await ctx.db.patch(t._id, { sessionId: a.sessionId, state: t.state === "creating" ? "open" : t.state });
    await ctx.db.patch(t.applicationId, { ticketSessionId: a.sessionId });
  },
});

export const ticketBySession = internalQuery({
  args: { sessionId: v.string() },
  handler: async (ctx, a) => await ctx.db.query("film_fund_challenge_tickets").withIndex("by_session", (q: any) => q.eq("sessionId", a.sessionId)).unique(),
});

export const markTicketPaid = internalMutation({
  args: { ticketId: v.id("film_fund_challenge_tickets"), sessionId: v.string(), paymentIntentId: v.string(), amountPence: v.number() },
  handler: async (ctx, a) => {
    const t = await ctx.db.get(a.ticketId);
    if (!t || t.sessionId !== a.sessionId) return { paid: false };
    if (t.amountPence !== a.amountPence) throw Error("Ticket amount mismatch.");
    if (t.state !== "paid") await ctx.db.patch(t._id, { state: "paid", paymentIntentId: a.paymentIntentId });
    const app = await ctx.db.get(t.applicationId);
    if (app && app.ticketStatus !== "paid") await ctx.db.patch(app._id, { ticketStatus: "paid", ticketPaymentIntentId: a.paymentIntentId, ticketPaidAt: Date.now(), ticketSessionId: a.sessionId, amountPence: a.amountPence, updatedAt: Date.now() });
    return { paid: true };
  },
});

export const markTicketRefunded = internalMutation({
  args: { paymentIntentId: v.string() },
  handler: async (ctx, a) => {
    const apps = await ctx.db.query("film_fund_applications").collect();
    const app = apps.find((r: any) => r.ticketPaymentIntentId === a.paymentIntentId);
    if (app) await ctx.db.patch(app._id, { ticketStatus: "refunded", updatedAt: Date.now() });
  },
});

void FILM_FUND_CHALLENGE_STATUSES;
