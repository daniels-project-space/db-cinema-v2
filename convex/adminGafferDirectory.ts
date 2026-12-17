import { internalQuery, type QueryCtx } from "./_generated/server";
import { v } from "convex/values";
import { checkAdminToken } from "./adminAuth";
import { adminSessionMigrationReady, assertAdminScopeSession, assertCustomerReadSession } from "./adminAccountSessionV2";
import { rentalOwnedByAccount, hasVerifiedRentalEmail, accountForRental, rentalsForAccount } from "./lib/rentalAccount";
import { emailSafeMessage } from "./lib/emailHistoryDisclosure";
import { redactAdminGafferModelText } from "./lib/adminGafferModelText";

const NAME_SCAN_LIMIT = 500;
const BOOKING_SCAN_LIMIT = 1000;
const ACCOUNT_CANDIDATE_LIMIT = 5;
const RENTAL_CANDIDATE_LIMIT = 4;
const CHAT_MESSAGE_LIMIT = 6;
const EMAIL_THREAD_LIMIT = 2;
const EMAIL_MESSAGE_LIMIT = 4;

type LookupCandidate = {
  accountId: string;
  name: string;
  email: string;
  maskedEmail: string;
  rentals: Array<{ bookingId: string; reference: string; status: string }>;
  moreRentals: boolean;
};

function safeText(value: unknown, limit: number) {
  if (typeof value !== "string") return "";
  // Conversation excerpts must never expose uploaded-document details or
  // authentication/financial credentials. Keep the surrounding message useful.
  const withoutPrivateFields = value
    .replace(/\b(?:date of birth|dob|passport(?: number)?|national id|identity card(?: number)?|identity document(?: number)?|document number|id(?: number)?|driver'?s license(?: number)?|driving licence(?: number)?|account number|card number|security code|one-time code|verification code|password|passcode)\b\s*[:=#-]?\s*[^\n,;]+/gi, "[private detail removed]")
    .replace(/\b(?:home|billing|delivery|pickup)?\s*address\s*[:=#-]\s*[^\n]+/gi, "address: [private detail removed]")
    .replace(/\b(?:postcode|postal code)\s*[:=#-]\s*[A-Z0-9 ]{3,12}/gi, "postcode: [private detail removed]");
  return redactAdminGafferModelText(withoutPrivateFields).replace(/[\r\t]+/g, " ").trim().slice(0, limit);
}

function displayEmail(email: string) {
  const [local = "", domain = ""] = email.split("@");
  return `${local.slice(0, 1)}***@${domain}`;
}

function rentalStatus(status: unknown) {
  return typeof status === "string" && ["pending_payment", "pending_verification", "confirmed", "active", "returned", "cancelled"].includes(status)
    ? status
    : "unknown";
}

function bookingReference(bookingId: unknown) {
  return `DBC-${String(bookingId).slice(-8).toUpperCase()}`;
}

function rentalSummary(booking: any) {
  const items = (Array.isArray(booking.lineItems) ? booking.lineItems : []).slice(0, 8).map((item: any) => ({
    title: safeText(item?.title ?? item?.name, 100) || "Rental item",
    quantity: Number.isSafeInteger(item?.qty) && item.qty > 0 ? item.qty : null,
  }));
  const starts = (Array.isArray(booking.lineItems) ? booking.lineItems : []).map((item: any) => item?.start).filter((value: unknown) => Number.isSafeInteger(value) && (value as number) > 0);
  const ends = (Array.isArray(booking.lineItems) ? booking.lineItems : []).map((item: any) => item?.end).filter((value: unknown) => Number.isSafeInteger(value) && (value as number) > 0);
  const londonTime = (value: number | undefined) => Number.isSafeInteger(value)
    ? new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" }).format(new Date(value!))
    : null;
  return {
    items,
    itemsIncomplete: Array.isArray(booking.lineItems) && booking.lineItems.length > 8,
    pickup: starts.length ? londonTime(Math.min(...starts)) : null,
    return: ends.length ? londonTime(Math.max(...ends)) : null,
    verificationStatus: typeof booking.idVerifyStatus === "string" ? booking.idVerifyStatus.slice(0, 40) : "unknown",
    verificationSource: booking.verificationProvider === "didit" ? "Didit" : booking.verificationProvider === "stripe" ? "Stripe Identity" : "unknown",
    verificationRecordedAt: Number.isSafeInteger(booking.verificationUpdatedAt) ? booking.verificationUpdatedAt : null,
  };
}

async function assertDirectoryRead(ctx: QueryCtx, token: string) {
  // A cross-customer lookup is broader than a selected-rental read. In the
  // scoped-session rollout it therefore requires the explicit customers:read
  // permission; it never falls back to a public or renter identity.
  if (process.env.ADMIN_SESSION_CUSTOMER_READ_V2 === "enabled" || process.env.ADMIN_SESSION_RENTAL_CASES_V2 === "enabled") {
    if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
    await assertCustomerReadSession(ctx, token);
    await assertAdminScopeSession(ctx, token, "rentals:read");
  } else if (!checkAdminToken(token)) throw Error("unauthorized");
}

async function accountRentals(ctx: QueryCtx, account: any) {
  const rows = await rentalsForAccount(ctx, account, RENTAL_CANDIDATE_LIMIT + 1);
  const owned = [];
  for (const booking of rows) {
    if (await rentalOwnedByAccount(ctx, booking, account)) owned.push(booking);
  }
  return {
    rows: owned.slice(0, RENTAL_CANDIDATE_LIMIT),
    more: rows.length > RENTAL_CANDIDATE_LIMIT || owned.length > RENTAL_CANDIDATE_LIMIT,
  };
}

async function candidateForAccount(ctx: QueryCtx, account: any): Promise<LookupCandidate> {
  const { rows, more } = await accountRentals(ctx, account);
  return {
    accountId: String(account._id),
    name: typeof account.name === "string" ? account.name.replace(/[\r\n\t]+/g, " ").trim().slice(0, 100) : "",
    email: account.email,
    maskedEmail: displayEmail(account.email),
    rentals: rows.map(booking => ({ bookingId: String(booking._id), reference: bookingReference(booking._id), status: rentalStatus(booking.status) })),
    moreRentals: more,
  };
}

async function accountByEmail(ctx: QueryCtx, email: string) {
  const [byEmail, byNormalizedEmail] = await Promise.all([
    ctx.db.query("accounts").withIndex("by_email", q => q.eq("email", email)).take(ACCOUNT_CANDIDATE_LIMIT + 1),
    ctx.db.query("accounts").withIndex("by_normalized_email", q => q.eq("normalizedEmail", email)).take(ACCOUNT_CANDIDATE_LIMIT + 1),
  ]);
  return [...new Map([...byEmail, ...byNormalizedEmail]
    .filter(row => typeof row.email === "string" && row.email.trim().toLowerCase() === email)
    .map(row => [String(row._id), row])).values()];
}

async function accountByName(ctx: QueryCtx, name: string) {
  const rows = await ctx.db.query("accounts").order("desc").take(NAME_SCAN_LIMIT + 1);
  const normalized = name.trim().replace(/\s+/g, " ").toLowerCase();
  const candidates = rows.slice(0, NAME_SCAN_LIMIT).filter(row => {
    if (typeof row.name !== "string") return false;
    const accountName = row.name.trim().replace(/\s+/g, " ").toLowerCase();
    return accountName === normalized || accountName.startsWith(`${normalized} `);
  });
  return { candidates: candidates.slice(0, ACCOUNT_CANDIDATE_LIMIT + 1), incomplete: rows.length > NAME_SCAN_LIMIT };
}

async function bookingByReference(ctx: QueryCtx, raw: string) {
  const ref = raw.replace(/^DBC-/i, "").toUpperCase();
  const fullId = ctx.db.normalizeId("bookings", raw);
  if (fullId) {
    const booking = await ctx.db.get(fullId);
    return { bookings: booking ? [booking] : [], incomplete: false };
  }
  const rows = await ctx.db.query("bookings").order("desc").take(BOOKING_SCAN_LIMIT + 1);
  return {
    bookings: rows.slice(0, BOOKING_SCAN_LIMIT).filter(row => String(row._id).slice(-8).toUpperCase() === ref).slice(0, ACCOUNT_CANDIDATE_LIMIT + 1),
    incomplete: rows.length > BOOKING_SCAN_LIMIT,
  };
}

async function conversationForRental(ctx: QueryCtx, account: any, booking: any, includeEmail: boolean) {
  const [chatRows, emailThreads] = await Promise.all([
    ctx.db.query("messages")
      .withIndex("by_booking_account_at", q => q.eq("bookingId", booking._id).eq("accountId", account._id))
      .order("desc")
      .take(CHAT_MESSAGE_LIMIT + 1),
    includeEmail && hasVerifiedRentalEmail(account) && account.blockedAt == null
      ? ctx.db.query("email_threads")
          .withIndex("by_account_booking_updated", q => q.eq("accountId", account._id).eq("bookingId", booking._id))
          .order("desc")
          .take(EMAIL_THREAD_LIMIT + 1)
      : Promise.resolve([]),
  ]);
  const chats = chatRows.filter(row => row.accountId === account._id && row.bookingId === booking._id)
    .slice(0, CHAT_MESSAGE_LIMIT).reverse().map(row => ({
      direction: row.sender === "renter" ? "renter" : "team",
      at: row.at,
      text: safeText(emailSafeMessage(row).text, 420),
    }));
  const linkedThreads = emailThreads.filter(thread =>
    thread.accountId === account._id &&
    thread.bookingId === booking._id &&
    thread.email?.trim().toLowerCase() === account.email.trim().toLowerCase() &&
    thread.verifiedRenterEmail?.trim().toLowerCase() === account.email.trim().toLowerCase() &&
    !thread.quarantineReason,
  ).slice(0, EMAIL_THREAD_LIMIT);
  const emails = await Promise.all(linkedThreads.map(async thread => {
    const rows = await ctx.db.query("email_messages")
      .withIndex("by_thread_at", q => q.eq("threadId", thread._id))
      .order("desc")
      .take(EMAIL_MESSAGE_LIMIT + 1);
    return {
      subject: safeText(thread.subject, 100),
      messages: rows.filter(row => row.threadId === thread._id && row.bookingId === booking._id)
        .slice(0, EMAIL_MESSAGE_LIMIT).reverse().map(row => ({
          direction: row.direction,
          at: row.at,
          subject: safeText(row.subject, 100),
          text: safeText(emailSafeMessage(row).text, 420),
        })),
      incomplete: rows.length > EMAIL_MESSAGE_LIMIT,
    };
  }));
  return {
    chat: { messages: chats, incomplete: chatRows.length > CHAT_MESSAGE_LIMIT },
    email: { threads: emails, incomplete: emailThreads.length > EMAIL_THREAD_LIMIT || emails.some(thread => thread.incomplete) },
  };
}

export const lookup = internalQuery({
  args: { token: v.string(), search: v.string(), readConversation: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    await assertDirectoryRead(ctx, args.token);
    const search = args.search.trim().replace(/[\r\n\t]+/g, " ").slice(0, 200);
    if (search.length < 2) throw Error("Enter a customer name, full email, or DBC rental reference.");

    let accounts: any[] = [];
    let bookings: any[] = [];
    let incomplete = false;
    let duplicateReference = false;
    const email = search.toLowerCase();
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      accounts = await accountByEmail(ctx, email);
      incomplete = accounts.length > ACCOUNT_CANDIDATE_LIMIT;
    } else if (/^(?:DBC-)?[A-Z0-9]{8}$/i.test(search) || ctx.db.normalizeId("bookings", search)) {
      const matched = await bookingByReference(ctx, search);
      bookings = matched.bookings;
      incomplete = matched.incomplete || bookings.length > ACCOUNT_CANDIDATE_LIMIT;
      duplicateReference = bookings.length > 1;
      for (const booking of bookings.slice(0, ACCOUNT_CANDIDATE_LIMIT)) {
        const account = await accountForRental(ctx, booking);
        if (account && await rentalOwnedByAccount(ctx, booking, account)) accounts.push(account);
      }
    } else {
      const result = await accountByName(ctx, search);
      accounts = result.candidates;
      incomplete = result.incomplete || accounts.length > ACCOUNT_CANDIDATE_LIMIT;
    }

    const uniqueAccounts = [...new Map(accounts.map(account => [String(account._id), account])).values()];
    const candidates = await Promise.all(uniqueAccounts.slice(0, ACCOUNT_CANDIDATE_LIMIT).map(account => candidateForAccount(ctx, account)));
    if (incomplete) return { kind: candidates.length ? "ambiguous" as const : "not_found" as const, candidates, incomplete: true };
    if (duplicateReference) return { kind: "ambiguous" as const, candidates, incomplete: true };
    if (bookings.length === 1 && candidates.length === 1) {
      const booking = bookings[0];
      if (!await rentalOwnedByAccount(ctx, booking, uniqueAccounts[0])) return { kind: "not_found" as const, candidates: [], incomplete: false };
      return {
        kind: "rental" as const,
        candidate: candidates[0],
        rental: { bookingId: String(booking._id), reference: bookingReference(booking._id), status: rentalStatus(booking.status), createdAt: booking._creationTime, ...rentalSummary(booking) },
        conversation: args.readConversation ? await conversationForRental(ctx, uniqueAccounts[0], booking, true) : null,
        incomplete,
      };
    }
    if (uniqueAccounts.length === 1 && args.readConversation) {
      const account = uniqueAccounts[0];
      const { rows, more } = await accountRentals(ctx, account);
      if (rows.length === 1 && !more) {
        const booking = rows[0];
        return {
          kind: "rental" as const,
          candidate: candidates[0],
          rental: { bookingId: String(booking._id), reference: bookingReference(booking._id), status: rentalStatus(booking.status), createdAt: booking._creationTime, ...rentalSummary(booking) },
          conversation: await conversationForRental(ctx, account, booking, true),
          incomplete,
        };
      }
    }
    if (candidates.length === 1) return { kind: "customer" as const, candidate: candidates[0], incomplete };
    return { kind: candidates.length ? "ambiguous" as const : "not_found" as const, candidates, incomplete };
  },
});
