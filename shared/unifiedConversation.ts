/** One customer, one general conversation (plus one per rental): labels, routing and card rules shared by Convex and the UI. */

export const CONVERSATION_LABELS = {
  general: "General conversation",
  rental: "Rental conversation",
} as const;

export type ConversationChannel = "web_chat" | "email" | "contact_form" | "guest_chat";
export const CHANNEL_LABELS: Record<ConversationChannel, string> = {
  web_chat: "via web chat",
  email: "via email",
  contact_form: "via contact form",
  guest_chat: "via guest chat",
};

/** Legacy labels that all meant "the customer's general conversation". */
const LEGACY_GENERAL_LABELS = ["contact us", "account support", "general support", "support", "email", "website contact", "website enquiry", "other request"];

export function unifiedConversationLabel(input: { bookingId?: string | null; legacyLabel?: string | null }) {
  if (input.bookingId) return CONVERSATION_LABELS.rental;
  return CONVERSATION_LABELS.general;
}

export function isLegacyGeneralLabel(label: string) {
  return LEGACY_GENERAL_LABELS.includes(label.trim().toLowerCase());
}

/** Subject used for every new general email thread, whichever channel opened it. */
export function generalConversationSubject(name?: string | null) {
  const clean = String(name ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 80);
  return clean ? `DB Cinema Rentals · ${clean}` : "DB Cinema Rentals · General conversation";
}

export const SITE_ORIGIN = "https://dbcinemarentals.com";

/** The exact website chat a renter should land in (sign-in keeps the destination). */
export function chatConversationHref(bookingId?: string | null, origin = SITE_ORIGIN) {
  const path = bookingId ? `/account?rental=${encodeURIComponent(bookingId)}#chat` : "/account?conversation=general#chat";
  return new URL(path, origin).toString();
}

/** A renter counts as "in chat" when the chat was open and visible within this window. */
export const RENTER_CHAT_ACTIVE_MS = 5 * 60 * 1000;
/** Wait before nudging so a renter who is reading anyway never gets an email. */
export const CHAT_REPLY_NUDGE_DELAY_MS = 10 * 60 * 1000;
/** At most one unread-reply email per conversation in this window. */
export const CHAT_REPLY_NUDGE_COOLDOWN_MS = 12 * 60 * 60 * 1000;

export type ChatPresenceThread = {
  renterActiveAt?: number | null;
  renterReadAt?: number | null;
};

export function renterLastActiveAt(thread: ChatPresenceThread | null | undefined) {
  if (!thread) return null;
  const values = [thread.renterActiveAt, thread.renterReadAt].filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  return values.length ? Math.max(...values) : null;
}

export function renterActiveInChat(thread: ChatPresenceThread | null | undefined, now: number) {
  const last = renterLastActiveAt(thread);
  return last !== null && now - last >= -60_000 && now - last <= RENTER_CHAT_ACTIVE_MS;
}

export type EmailReplyRouting =
  | { sendEmail: true; includeChatLink: boolean; reason: "not_linked" | "linked_inactive" }
  | { sendEmail: false; includeChatLink: false; reason: "active_in_chat" };

/**
 * Reply emails that mirror a chat reply: send with a deep link while the renter is away,
 * pause while they are active in the chat (the chat message already reaches them).
 * Unlinked email-only customers always get the email; a chat link is added only when an account exists.
 */
export function emailReplyRouting(input: { linkedAccount: boolean; thread: ChatPresenceThread | null; now: number }): EmailReplyRouting {
  if (!input.linkedAccount) return { sendEmail: true, includeChatLink: false, reason: "not_linked" };
  if (renterActiveInChat(input.thread, input.now)) return { sendEmail: false, includeChatLink: false, reason: "active_in_chat" };
  return { sendEmail: true, includeChatLink: true, reason: "linked_inactive" };
}

export type NudgeDecision =
  | { send: true }
  | { send: false; reason: "read" | "active_in_chat" | "cooldown" | "already_nudged" | "no_email" | "superseded" | "not_reply" };

export function chatReplyNudgeDecision(input: {
  message: { sender: string; at: number; _creationTime: number } | null;
  latestStaffMessageAt?: number | null;
  thread: (ChatPresenceThread & { renterReadCreationTime?: number | null; renterChatNudgedAt?: number | null }) | null;
  alreadyNudgedForMessage: boolean;
  email?: string | null;
  now: number;
}): NudgeDecision {
  const { message, thread, now } = input;
  if (!message || (message.sender !== "owner" && message.sender !== "bot")) return { send: false, reason: "not_reply" };
  if (input.alreadyNudgedForMessage) return { send: false, reason: "already_nudged" };
  if (!input.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(input.email)) return { send: false, reason: "no_email" };
  // Only the newest staff reply in a burst sends the nudge.
  if (input.latestStaffMessageAt != null && input.latestStaffMessageAt > message.at) return { send: false, reason: "superseded" };
  const readCreation = thread?.renterReadCreationTime;
  if (typeof readCreation === "number" && readCreation >= message._creationTime) return { send: false, reason: "read" };
  if (typeof thread?.renterReadAt === "number" && thread.renterReadAt >= message.at) return { send: false, reason: "read" };
  if (renterActiveInChat(thread, now)) return { send: false, reason: "active_in_chat" };
  if (typeof thread?.renterChatNudgedAt === "number" && now - thread.renterChatNudgedAt < CHAT_REPLY_NUDGE_COOLDOWN_MS) return { send: false, reason: "cooldown" };
  return { send: true };
}

export function chatReplyNudgeEmail(input: { name?: string | null; bookingId?: string | null; sender: "owner" | "bot"; preview: string; origin?: string }) {
  const href = chatConversationHref(input.bookingId, input.origin);
  const who = input.sender === "owner" ? "The DB Cinema team" : "Gaffer, our rental assistant,";
  const where = input.bookingId ? "your rental conversation" : "your conversation";
  const preview = input.preview.replace(/\s+/g, " ").trim().slice(0, 240);
  const greeting = input.name?.trim() ? `Hi ${input.name.trim().split(/\s+/)[0]},` : "Hi,";
  const subject = input.bookingId ? "New reply in your DB Cinema rental chat" : "New reply in your DB Cinema chat";
  const esc = (text: string) => text.replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));
  const text = `${greeting}\n\n${who} replied in ${where}:\n\n"${preview}"\n\nOpen the chat to reply: ${href}\n\nYou'll get at most one of these emails while a reply is waiting. DB Cinema Rentals`;
  const html = `<div style="font-family:system-ui,-apple-system,sans-serif;line-height:1.55;color:#17120f;max-width:520px"><p>${esc(greeting)}</p><p>${esc(who)} replied in ${esc(where)}:</p><blockquote style="margin:0 0 16px;border-left:3px solid #e0992f;padding:8px 12px;color:#3d342c;background:#fbf5ec">${esc(preview)}</blockquote><p><a href="${esc(href)}" style="display:inline-block;background:#c18c62;color:#17120f;text-decoration:none;font-weight:600;padding:11px 16px;border-radius:8px">Open the chat</a></p><p style="font-size:12px;color:#6b6158">You'll get at most one of these emails while a reply is waiting.</p></div>`;
  return { subject, text, html, href };
}

/** Pick the customer's existing general email thread instead of opening a duplicate. */
export const GENERAL_THREAD_REUSE_MS = 30 * 24 * 60 * 60 * 1000;
export function pickReusableGeneralEmailThread<T extends { _id: string; email: string; bookingId?: unknown; quarantineReason?: string; status: string; updatedAt: number; accountId?: unknown }>(threads: T[], email: string, now: number, accountId?: unknown): T | null {
  const wanted = email.trim().toLowerCase();
  const candidates = threads.filter(thread => thread.email.trim().toLowerCase() === wanted && !thread.bookingId && !thread.quarantineReason &&
    (thread.accountId == null || (accountId != null && thread.accountId === accountId)) &&
    (thread.status !== "closed" || now - thread.updatedAt <= GENERAL_THREAD_REUSE_MS));
  candidates.sort((left, right) => right.updatedAt - left.updatedAt);
  return candidates[0] ?? null;
}

export type GuestMessage = { role: "user" | "assistant"; content: string };
export const GUEST_TRANSCRIPT_MAX = 8000;

/** Keep the most recent turns that fit, oldest dropped first, with an honest marker. */
export function buildGuestTranscript(messages: GuestMessage[], max = GUEST_TRANSCRIPT_MAX) {
  const lines = messages.filter(message => message.content?.trim())
    .map(message => `${message.role === "user" ? "Guest" : "Gaffer (guest chat)"}: ${message.content.trim()}`);
  const kept: string[] = [];
  let size = 0;
  for (let index = lines.length - 1; index >= 0; index--) {
    const cost = lines[index].length + 2;
    if (size + cost > max - 60) break;
    kept.unshift(lines[index]);
    size += cost;
  }
  if (!kept.length && lines.length) kept.push(lines[lines.length - 1].slice(0, max - 60));
  const dropped = lines.length - kept.length;
  return (dropped > 0 ? `[${dropped} earlier message${dropped === 1 ? "" : "s"} not included]\n\n` : "") + kept.join("\n\n");
}

export function parseGuestTranscript(transcript: string) {
  return transcript.split(/\n\n(?=(?:Guest|Gaffer \(guest chat\)|Guest-recorded assistant reply): )/).map(block => {
    const match = /^(Guest|Gaffer \(guest chat\)|Guest-recorded assistant reply): ([\s\S]*)$/.exec(block.trim());
    return match ? { role: match[1] === "Guest" ? "renter" as const : "gaffer" as const, text: match[2].trim() } : null;
  }).filter((entry): entry is { role: "renter" | "gaffer"; text: string } => !!entry && !!entry.text);
}

export const DETAILS_CARD_FILE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf"] as const;
export const DETAILS_CARD_MAX_BYTES = 8 * 1024 * 1024;

export type DetailsCardInput = { name: string; email: string; phone?: string; shootDates?: string; notes?: string; file?: { contentType: string; size: number; name: string } | null };
export type DetailsCardValue = { name: string; email: string; phone: string; shootDates: string; notes: string; file: { contentType: string; size: number; name: string } | null };

export function validateDetailsCard(input: DetailsCardInput): { ok: true; value: DetailsCardValue } | { ok: false; errors: Partial<Record<keyof DetailsCardInput, string>> } {
  const errors: Partial<Record<keyof DetailsCardInput, string>> = {};
  const name = String(input.name ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  const email = String(input.email ?? "").trim().toLowerCase().slice(0, 200);
  const phone = String(input.phone ?? "").replace(/[^\d+()\s-]/g, "").replace(/\s+/g, " ").trim().slice(0, 32);
  const shootDates = String(input.shootDates ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  const notes = String(input.notes ?? "").trim().slice(0, 1000);
  if (name.length < 2) errors.name = "Add your full name.";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errors.email = "Add a valid email address.";
  if (phone && phone.replace(/\D/g, "").length < 7) errors.phone = "Check your phone number.";
  let file: DetailsCardValue["file"] = null;
  if (input.file) {
    const type = String(input.file.contentType ?? "").toLowerCase();
    if (!(DETAILS_CARD_FILE_TYPES as readonly string[]).includes(type)) errors.file = "Upload a JPG, PNG, WebP, HEIC photo or a PDF.";
    else if (!(input.file.size > 0) || input.file.size > DETAILS_CARD_MAX_BYTES) errors.file = "Files can be up to 8 MB.";
    else file = { contentType: type, size: input.file.size, name: String(input.file.name ?? "upload").replace(/[\\/\r\n\t]+/g, " ").trim().slice(0, 120) || "upload" };
  }
  if (!phone && !shootDates && !notes && !file && !errors.name && !errors.email) errors.notes = "Add your shoot dates, a note or a photo so we can help.";
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value: { name, email, phone, shootDates, notes, file } };
}

export function detailsCardMessage(value: DetailsCardValue) {
  return [
    "Shared my details:",
    `Name: ${value.name}`,
    `Email: ${value.email}`,
    value.phone ? `Phone: ${value.phone}` : "",
    value.shootDates ? `Shoot dates: ${value.shootDates}` : "",
    value.notes ? `Notes: ${value.notes}` : "",
    value.file ? `Attached: ${value.file.name}` : "",
  ].filter(Boolean).join("\n");
}

export type SignupCardInput = { name: string; email: string; password: string; acceptedTerms: boolean };
export function validateSignupCard(input: SignupCardInput): { ok: true; value: { name: string; email: string; password: string } } | { ok: false; errors: Partial<Record<keyof SignupCardInput, string>> } {
  const errors: Partial<Record<keyof SignupCardInput, string>> = {};
  const name = String(input.name ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  const email = String(input.email ?? "").trim().toLowerCase().slice(0, 200);
  const password = String(input.password ?? "");
  if (name.length < 2) errors.name = "Add your name.";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errors.email = "Add a valid email address.";
  if (password.length < 8) errors.password = "Use at least 8 characters.";
  else if (password.length > 256) errors.password = "Use 256 characters or fewer.";
  if (!input.acceptedTerms) errors.acceptedTerms = "Accept the terms and privacy notice to continue.";
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value: { name, email, password } };
}

/** Which card a renter message naturally calls for. */
export function suggestedChatCard(text: string, signedIn: boolean): "details" | "signup" | null {
  const t = text.toLowerCase();
  if (!signedIn && /\b(save (this|my) chat|create (an )?account|sign ?up|register|keep (this|my) (chat|conversation)|see my (chats|messages))\b/.test(t)) return "signup";
  if (/\b(upload|attach|send (you )?(a |my )?(photo|picture|image|pic|file|document|id)|my details|contact details|phone number|share (my )?details)\b/.test(t)) return signedIn ? "details" : "signup";
  return null;
}

export type CustomerConversationRow =
  | { kind: "chat"; accountId: string; email?: string | null; name?: string | null; bookingId?: string | null; updatedAt: number; unread: number; lastMessage?: string | null }
  | { kind: "email"; threadId: string; accountId?: string | null; email: string; name?: string | null; bookingId?: string | null; updatedAt: number; unread: number; lastMessage?: string | null };

export type CustomerConversationGroup = {
  key: string;
  name: string;
  email: string | null;
  accountId: string | null;
  updatedAt: number;
  unread: number;
  conversations: (CustomerConversationRow & { label: string; channel: string })[];
};

/** Group chat and email threads by customer (account first, then normalised email). */
export function groupConversationsByCustomer(rows: CustomerConversationRow[], accountEmails: Record<string, string> = {}): CustomerConversationGroup[] {
  const emailToAccount = new Map<string, string>();
  for (const [accountId, email] of Object.entries(accountEmails)) emailToAccount.set(email.trim().toLowerCase(), accountId);
  const groups = new Map<string, CustomerConversationGroup>();
  for (const row of rows) {
    const email = (row.email ?? (row.accountId ? accountEmails[row.accountId] : null))?.trim().toLowerCase() || null;
    const accountId = row.accountId ?? (email ? emailToAccount.get(email) ?? null : null);
    const key = accountId ? `account:${accountId}` : `email:${email ?? "unknown"}`;
    const group = groups.get(key) ?? { key, name: "", email, accountId, updatedAt: 0, unread: 0, conversations: [] };
    if (!group.name && row.name?.trim()) group.name = row.name.trim();
    if (!group.email && email) group.email = email;
    group.updatedAt = Math.max(group.updatedAt, row.updatedAt);
    group.unread += Math.max(0, row.unread || 0);
    group.conversations.push({ ...row, label: unifiedConversationLabel({ bookingId: row.bookingId ?? null }), channel: row.kind === "email" ? CHANNEL_LABELS.email : CHANNEL_LABELS.web_chat });
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    if (!group.name) group.name = group.email ?? "Customer";
    group.conversations.sort((left, right) => Number(!!left.bookingId) - Number(!!right.bookingId) || right.updatedAt - left.updatedAt);
  }
  return [...groups.values()].sort((left, right) => Number(right.unread > 0) - Number(left.unread > 0) || right.updatedAt - left.updatedAt);
}
