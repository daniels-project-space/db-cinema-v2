const assert = require("node:assert/strict");
const nodemailer = require("nodemailer");
const h = require("./lib/rentalTestHarness.cjs");

process.env.ADMIN_TOKEN = "fixture-admin";
process.env.INBOUND_EMAIL_SECRET = "fixture-inbound-secret";
process.env.INBOUND_REPLY_ADDRESS = "support@resend-inbox.example.invalid";
process.env.GMAIL_CHAT_REPLY_ENABLED = "false";
process.env.GMAIL_TRANSACTIONAL_ENABLED = "true";
process.env.GMAIL_OUTBOUND_ENABLED = "true";
process.env.GOOGLE_OAUTH_CLIENT_ID = "fixture-client-id";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "fixture-client-secret";
process.env.GMAIL_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.GMAIL_DELIVERY_FINGERPRINT_KEY = Buffer.alloc(32, 9).toString("base64");

let outcome = "sent";
let beforeProviderReply;
const sends = [];
h.setMock("./mailer", {
  sendBusinessMailTracked: async mail => {
    sends.push(mail);
    await beforeProviderReply?.(mail);
    if (outcome === "uncertain") return { sent: false, ambiguous: true };
    if (outcome === "failed") return { sent: false, ambiguous: false };
    return { sent: true, ambiguous: false, resendEmailId: `resend-${mail.deliveryKey}` };
  },
});
h.setMock("./adminAuth", { checkAdminToken: token => token === "fixture-admin", assertAdmin: async () => {} });
h.setMock("./rateLimit", { bump: async () => ({ allowed: true }) });
const notifications = [];
h.setMock("./lib/adminPush", { queueOwnerNotification: async (_ctx, notice) => {
  if (!notifications.some(existing => existing.eventKey === notice.eventKey)) notifications.push(notice);
} });
h.setMock("./lib/rentalChat", {
  postRentalMessage: async (_ctx, message) => h.put("messages", { ...message, at: Date.now() })._id,
  accountForToken: async (_ctx, token) => [...h.docs.values()].find(row => row._id === token) ?? null,
  rentalThread: async () => null,
});

const inbox = h.load("convex/emailInbox.ts");
const mailer = h.load("convex/lib/rentalContextEmail.ts");
const { encryptGmailRefreshToken } = h.load("shared/gmailOAuth.ts");
const account = h.put("accounts", {
  email: "renter@example.invalid",
  normalizedEmail: "renter@example.invalid",
  emailVerifiedAt: Date.now(),
  name: "Verified renter",
});
const booking = h.put("bookings", {
  accountId: account._id,
  guestEmail: account.email,
  status: "returned",
});
const otherAccount = h.put("accounts", {
  email: "another-renter@example.invalid",
  normalizedEmail: "another-renter@example.invalid",
  emailVerifiedAt: Date.now(),
  name: "Another renter",
});
const otherBooking = h.put("bookings", {
  accountId: otherAccount._id,
  guestEmail: otherAccount.email,
  status: "returned",
});
const unverifiedAccount = h.put("accounts", {
  email: "unverified@example.invalid",
  name: "Unverified renter",
});
const unverifiedBooking = h.put("bookings", {
  accountId: unverifiedAccount._id,
  guestEmail: unverifiedAccount.email,
  status: "returned",
});
const guestOnlyBooking = h.put("bookings", {
  guestEmail: "guest-only@example.invalid",
  status: "returned",
});
h.put("normalized_account_email_migrations", {key:"accounts-v1",complete:true});

const ctx = {
  db: h.db,
  runAction:async(ref,args)=>{assert.equal(String(ref),"gmailTransport.send");gmailSends.push(args.mail);return gmailOutcome==="accepted"?{status:"accepted",providerMessageId:"gmail-direct",providerThreadId:"gmail-thread",messageId:"<gmail-direct@example.invalid>"}:{status:gmailOutcome}},
  runMutation: async (ref, args) => {
    if (String(ref) === "emailInbox.prepareRentalContextEmail") return inbox.prepareRentalContextEmail.handler(ctx, args);
    if (String(ref) === "emailInbox.finishRentalContextEmail") return inbox.finishRentalContextEmail.handler(ctx, args);
    throw new Error(`Unexpected mutation ${ref}`);
  },
};
const gmailSends=[];let gmailOutcome="accepted";

const message = {
  to: account.email,
  subject: "Your itemised rental assessment",
  html: "<h2>Rental assessment</h2><p>Review the itemised charge in your rental.</p>",
};

async function assertStaleSecurityReceiptSuppressed() {
  const key = "rental-return:deposit-refund-fixture-stale";
  const calls = sends.length;
  const result = await mailer.sendRentalContextEmail(ctx, booking._id, key, message, account._id, undefined, async () => {
    assert(h.tables.get("email_messages").some(row => row.providerId === `rental-context:${key}` && row.state === "processing"),
      "The live receipt is checked after the registered outbox claim");
    return false;
  });
  assert.deepEqual(result, { sent: false, state: "untracked" });
  assert.equal(sends.length, calls, "A superseded security refund cannot reach the transport");
  assert.match(h.tables.get("email_messages").find(row => row.providerId === `rental-context:${key}`).error, /security refund changed/);
}

(async () => {
  await assertStaleSecurityReceiptSuppressed();
  let result = await mailer.sendRentalContextEmail(ctx, booking._id, "rental-security:charge-fixture-1", message);
  assert.deepEqual(result, { sent: true, state: "sent" });
  assert.equal(sends.length, 1);
  const firstMail = sends[0];
  assert.match(firstMail.replyTo, /^gaffer\+[a-f0-9]{24}@resend-inbox\.example\.invalid$/);
  assert.equal(firstMail.deliveryKey, "rental-context:rental-security:charge-fixture-1");

  const outbound = h.tables.get("email_messages").find(row => row.providerId === firstMail.deliveryKey);
  const thread = h.docs.get(outbound.threadId);
  assert.equal(outbound.bookingId, booking._id);
  assert.equal(thread.bookingId, booking._id);
  assert.equal(thread.accountId, account._id);
  assert.equal(thread.verifiedRenterEmail, account.email);
  assert.equal(outbound.resendEmailId, `resend-${firstMail.deliveryKey}`);

  const inboundArguments = {
    secret: process.env.INBOUND_EMAIL_SECRET,
    providerId: "gmail:provider-reply-to-rental-context-email",
    providerThreadId: "gmail-thread-1",
    references: [],
    replyThreadId: thread._id,
    replyCapabilityKey: thread.replyKey,
    from: account.email,
    to: firstMail.replyTo,
    subject: `Re: ${message.subject}`,
    text: "I have a question about this rental assessment.",
  };
  await assert.rejects(() => inbox.ingest.handler({ db: h.db }, inboundArguments), /Gmail sync lease lost/, "a Gmail inbound without an active lease cannot enter the renter thread");
  h.put("gmail_connections", {
    email:"dbcinemarentals@gmail.com",
    encryptedRefreshToken:encryptGmailRefreshToken("fixture-refresh-token", process.env.GMAIL_TOKEN_ENCRYPTION_KEY),
    senderAliasEmail:"info@dbcinemarentals.com",
    senderAliasVerifiedAt:Date.now(),
    syncGeneration:7,
    syncLeaseUntil:Date.now()+60_000,
    syncPendingMessageIds:["provider-reply-to-rental-context-email"],
  });
  await assert.rejects(() => inbox.ingest.handler({ db: h.db }, { ...inboundArguments, gmailLease:{generation:6,historical:false} }), /Gmail sync lease lost/, "a stale Gmail generation cannot import the message");
  const inbound = await inbox.ingest.handler({ db: h.db }, { ...inboundArguments, gmailLease:{generation:7,historical:false} });
  assert.equal(inbound.threadId, thread._id, "reply alias resolves to its exact transactional email thread");
  assert.equal(inbound.bookingId, booking._id, "inbound reply keeps the exact booking association");
  assert.equal(inbound.accountId, account._id);
  assert.equal(h.docs.get(inbound.inboundId).providerThreadId, "gmail-thread-1", "Gmail thread identity survives the inbound storage boundary");
  const mirroredReply = h.docs.get(h.docs.get(inbound.inboundId).profileMessageId);
  assert.equal(mirroredReply.bookingId, booking._id, "reply is mirrored into the matching renter conversation");

  result = await mailer.sendRentalContextEmail(ctx, booking._id, "rental-security:charge-fixture-1", message);
  assert.deepEqual(result, { sent: true, state: "sent" }, "a sent delivery is idempotent");
  assert.equal(sends.length, 1, "a sent delivery is not resent on retry");

  const unrelatedThread = h.put("email_threads", {
    accountId: account._id, bookingId: otherBooking._id, email: account.email,
    verifiedRenterEmail: account.email, replyKey: "a".repeat(24), updatedAt: Date.now(),
  });
  const quarantinedThread = h.put("email_threads", {
    accountId: account._id, bookingId: booking._id, email: account.email,
    verifiedRenterEmail: account.email, replyKey: "b".repeat(24), quarantineReason: "Fixture", updatedAt: Date.now(),
  });
  result = await mailer.sendRentalContextEmail(ctx, booking._id, "rental-invoice:round-trip", {
    to: account.email, subject: "Supplementary rental invoice", html: "<p>Invoice attached.</p>",
    attachments: [{ filename: "invoice.pdf", content: Buffer.from("%PDF-1.7").toString("base64") }],
  });
  assert.deepEqual(result, { sent: true, state: "sent" });
  const invoiceMail = sends.pop();
  assert.equal(invoiceMail.replyTo, firstMail.replyTo, "The invoice reuses this verified rental’s reply address");
  assert.equal(invoiceMail.attachments[0].filename, "invoice.pdf");
  assert.equal(h.tables.get("email_messages").find(row => row.providerId === invoiceMail.deliveryKey).threadId, thread._id);
  assert.equal(thread.lastText, "Invoice attached.", "The existing inbox displays the latest delivered text");
  await h.db.patch(booking._id, {
    returnStatementEmailStatus: "sending", returnStatementEmailGeneration: 8,
    returnStatement: { customerEmail: account.email },
  });
  const statement = await inbox.prepareReturnStatementEmail.handler(ctx, {
    bookingId: booking._id, generation: 8, recipientEmail: account.email,
    statementSnapshot: (await h.load("convex/lib/returnStatementDelivery.ts").returnStatementDeliverySnapshot(ctx, booking)).snapshot,
    subject: "Return statement", text: "Your return statement is attached.",
  });
  assert.equal(statement.replyTo, firstMail.replyTo, "The return statement shares the verified rental reply address");
  assert.equal(h.tables.get("email_messages").find(row => row.providerId === statement.deliveryKey).threadId, thread._id);
  assert.ok(unrelatedThread._id && quarantinedThread._id);

  const wrongRecipient = await mailer.sendRentalContextEmail(ctx, booking._id, "rental-security:charge-wrong-recipient", {
    ...message,
    to: otherAccount.email,
  });
  assert.deepEqual(wrongRecipient, { sent: false, state: "untracked" }, "a renter address not owned by this booking is never sent");
  assert.equal(sends.length, 1);

  const unverified = await mailer.sendRentalContextEmail(ctx, unverifiedBooking._id, "rental-security:charge-unverified", {
    ...message,
    to: unverifiedAccount.email,
  });
  assert.deepEqual(unverified, { sent: false, state: "untracked" }, "unverified account emails cannot create a renter-linked thread");
  const guestOnly = await mailer.sendRentalContextEmail(ctx, guestOnlyBooking._id, "rental-security:charge-guest-only", {
    ...message,
    to: "guest-only@example.invalid",
  });
  assert.deepEqual(guestOnly, { sent: false, state: "untracked" }, "guest-only address is not treated as a verified renter identity");
  assert.equal(sends.length, 1, "unsafe associations never reach the mail transport");

  await assert.rejects(() => inbox.prepareRentalContextEmail.handler({ db: h.db }, {
    bookingId: otherBooking._id,
    deliveryKey: "rental-security:charge-fixture-1",
    recipientEmail: otherAccount.email,
    subject: message.subject,
    text: "Review the itemised charge in your rental.",
  }), /does not match its original booking message/, "an idempotency key cannot be reassigned to another customer's booking");

  await assert.rejects(() => inbox.ingest.handler({ db: h.db }, {
    secret: process.env.INBOUND_EMAIL_SECRET,
    providerId: "provider-wrong-sender-rental-context",
    references: [],
    replyThreadId: thread._id,
    replyCapabilityKey: thread.replyKey,
    from: otherAccount.email,
    to: firstMail.replyTo,
    subject: "Re: stolen alias",
    text: "Do not associate this sender with the renter.",
  }), /does not match the sender/, "a sender cannot claim another renter's thread from a reply alias");

  outcome = "failed";
  const failed = await mailer.sendRentalContextEmail(ctx, booking._id, "rental-late:result-fixture-2", {
    ...message,
    subject: "Late rental payment result",
  });
  assert.deepEqual(failed, { sent: false, state: "failed" });
  const failedOutbound = h.tables.get("email_messages").find(row => row.providerId === "rental-context:rental-late:result-fixture-2");
  assert.equal(failedOutbound.state, "failed");
  const failedReplyTo = sends.at(-1).replyTo;
  outcome = "sent";
  process.env.GMAIL_CHAT_REPLY_ENABLED = "true";
  process.env.GMAIL_TRANSACTIONAL_ENABLED="true";
  const retried = await mailer.sendRentalContextEmail(ctx, booking._id, "rental-late:result-fixture-2", {
    ...message,
    subject: "Late rental payment result",
  });
  assert.deepEqual(retried, { sent: true, state: "sent" }, "a definite provider rejection can retry with the same durable key");
  assert.equal(sends.at(-1).deliveryKey, "rental-context:rental-late:result-fixture-2");
  assert.equal(sends.at(-1).replyTo, failedReplyTo, "retries retain the same per-message renter reply route");
  assert.equal(gmailSends.length,0,"a legacy Resend row remains pinned after the Gmail flag changes");
  process.env.GMAIL_CHAT_REPLY_ENABLED = "false";

  outcome = "uncertain";
  const uncertain = await mailer.sendRentalContextEmail(ctx, booking._id, "rental-hold:renewal-fixture-3", {
    ...message,
    subject: "Your rental security hold needs attention",
  });
  assert.deepEqual(uncertain, { sent: false, state: "uncertain" });
  const uncertainOutbound = h.tables.get("email_messages").find(row => row.providerId === "rental-context:rental-hold:renewal-fixture-3");
  assert.equal(uncertainOutbound.state, "uncertain");
  const alertKey = `rental-context-email-review:${uncertainOutbound._id}`;
  const alert = notifications.find(notice => notice.eventKey === alertKey);
  assert.equal(alert?.title,"Card hold email delivery unconfirmed");
  assert.equal(alert?.emailThreadId,uncertainOutbound.threadId);
  const sentCount = sends.length;
  const uncertainRetry = await mailer.sendRentalContextEmail(ctx, booking._id, "rental-hold:renewal-fixture-3", {
    ...message,
    subject: "Your rental security hold needs attention",
  });
  assert.deepEqual(uncertainRetry, { sent: false, state: "uncertain" }, "an uncertain provider outcome is not sent again automatically");
  assert.equal(notifications.filter(notice => notice.eventKey === alertKey).length, 1, "an uncertain retry keeps a single receipt-specific bell alert");
  assert.equal(sends.length, sentCount);

  for (const transport of ["resend", "gmail"]) {
    process.env.GMAIL_CHAT_REPLY_ENABLED = transport === "gmail" ? "true" : "false";
    process.env.GMAIL_TRANSACTIONAL_ENABLED = transport === "gmail" ? "true" : "false";
    const deliveryKey = `rental-invoice:interrupted-${transport}`;
    const prepareArgs = { bookingId: booking._id, deliveryKey, recipientEmail: account.email, subject: message.subject, text: mailer.auditMessageText(message) };
    assert.equal((await inbox.prepareRentalContextEmail.handler(ctx, prepareArgs)).state, "claimed");
    const pending = h.tables.get("email_messages").find(row => row.providerId === `rental-context:${deliveryKey}`);
    assert.equal((await mailer.sendRentalContextEmail(ctx, booking._id, deliveryKey, message)).state, "busy", "an active send cannot be claimed by another worker");
    pending.leaseUntil = Date.now() - 1;
    const beforeResend = sends.length, beforeGmailSend = gmailSends.length;
    assert.deepEqual(await mailer.sendRentalContextEmail(ctx, booking._id, deliveryKey, message), { sent: false, state: "uncertain" });
    assert.equal(pending.state, "uncertain", "an expired claim has an unknown provider outcome");
    assert.equal(sends.length, beforeResend);
    assert.equal(gmailSends.length, beforeGmailSend, "a potentially delivered message must not be sent again");
    assert.equal((await mailer.sendRentalContextEmail(ctx, booking._id, deliveryKey, message)).state, "uncertain");
  }

  outcome="sent";
  gmailOutcome="accepted";
  process.env.GMAIL_CHAT_REPLY_ENABLED="true";
  process.env.GMAIL_TRANSACTIONAL_ENABLED="true";
  const pdf=Buffer.from("%PDF-1.7\nfixture\n%%EOF"),gmailMessage={...message,subject:"Supplementary invoice",text:"View your invoice at https://example.invalid/invoice. Access code: abcd1234",attachments:[{filename:"invoice.pdf",content:pdf.toString("base64")}]};
  assert.deepEqual(await mailer.sendRentalContextEmail(ctx,booking._id,"rental-invoice:gmail-fixture",gmailMessage),{sent:true,state:"sent"});
  assert.deepEqual(Buffer.from(gmailSends.at(-1).attachments[0].content,"base64"),pdf);
  assert.equal(gmailSends.at(-1).attachments[0].contentType,"application/pdf","Gmail outbound receives an explicit PDF media type");
  const gmailOutbound=h.tables.get("email_messages").find(row=>row.providerId==="rental-context:rental-invoice:gmail-fixture");
  assert.equal(gmailSends.at(-1).text,gmailMessage.text,"the customer receives the original plain text, including working links and codes");
  assert.doesNotMatch(gmailOutbound.text,/example\.invalid\/invoice|abcd1234/,"stored audit text still redacts links and codes");
  assert.equal(gmailOutbound.transport,"gmail");assert.equal(gmailOutbound.gmailMessageId,"gmail-direct");assert.equal(gmailOutbound.messageId,"<gmail-direct@example.invalid>");assert.equal(gmailOutbound.providerThreadId,"gmail-thread");
  await mailer.sendPinnedBusinessMail(ctx,"gmail",{...message,deliveryKey:"html-only",replyTo:firstMail.replyTo});
  assert.equal(Object.hasOwn(gmailSends.at(-1),"text"),false,"HTML-only messages must not receive a misleading redacted text alternative");
  gmailOutcome="uncertain";const beforeGmail=gmailSends.length;
  assert.deepEqual(await mailer.sendRentalContextEmail(ctx,booking._id,"rental-return:swap-gmail-uncertain",gmailMessage),{sent:false,state:"uncertain"});
  delete process.env.GMAIL_TRANSACTIONAL_ENABLED;
  assert.deepEqual(await mailer.sendRentalContextEmail(ctx,booking._id,"rental-return:swap-gmail-uncertain",gmailMessage),{sent:false,state:"uncertain"});
  assert.equal(gmailSends.length,beforeGmail+1,"an ambiguous Gmail send is never repeated or switched to Resend");
  process.env.GMAIL_CHAT_REPLY_ENABLED = "false";

  process.env.RESEND_API_KEY = "local-fixture";
  process.env.RESEND_FROM = "info@dbcinemarentals.com";
  const manualSends = [];
  let manualResult = "sent";
  let replaceRecipientBeforeDispatch = false;
  const manualCtx = {
    db: h.db,
    scheduler: { runAfter: async () => {} },
    runMutation: (ref, args) => inbox[ref.split(".").at(-1)].handler(manualCtx, args),
    runQuery: async (ref, args) => {
      if (replaceRecipientBeforeDispatch) {
        await h.db.patch(otherAccount._id, { email:"updated@example.invalid", normalizedEmail:"updated@example.invalid" });
      }
      return inbox[ref.split(".").at(-1)].handler(manualCtx, args);
    },
    runAction: async (ref, args) => {
      assert.equal(ref, "emailMailer.sendBusinessReply");
      manualSends.push(args);
      if (manualResult === "uncertain") return { sent:false, ambiguous:true };
      if (manualResult === "inbox-rental") return { sent:true, messageId:"<manual-inbox-rental@example.invalid>" };
      return { sent:true, messageId:"<manual-rental@example.invalid>" };
    },
  };
  const draft = { token:"fixture-admin", bookingId:otherBooking._id, accountId:otherAccount._id, expectedEmail:otherAccount.email, replyId:crypto.randomUUID(), text:"Please call us about <your rental>." };
  const scope = { token:draft.token, bookingId:draft.bookingId, accountId:draft.accountId };
  const send = options => inbox.sendRentalOwnerEmail.handler(manualCtx, { ...draft, ...options });
  assert.deepEqual(await inbox.rentalOwnerEmailTarget.handler(manualCtx, scope), { email:draft.expectedEmail });
  assert.equal(await inbox.rentalOwnerEmailTarget.handler(manualCtx, { ...scope, token:"renter" }), null);
  assert.equal(await inbox.rentalOwnerEmailTarget.handler(manualCtx, { ...scope, accountId:account._id }), null);
  await assert.rejects(() => send({ token:"renter" }), /unauthorized/);
  for (const mismatch of [{ accountId:account._id }, { expectedEmail:"supplied@example.invalid" }, { bookingId:guestOnlyBooking._id }]) {
    assert.deepEqual(await send(mismatch), { ok:false, recipientChanged:true });
  }
  assert.equal(manualSends.length, 0);

  const manualSend = await send();
  assert.equal(manualSend.ok, true);
  assert.ok(manualSend.emailThreadId);
  assert.deepEqual(await send(), { ok:true, duplicate:true, emailThreadId:manualSend.emailThreadId });
  assert.equal(manualSends.length, 1, "an exact replay sends no second email");
  assert.equal(manualSends[0].to, draft.expectedEmail);
  assert.match(manualSends[0].html, /&lt;your rental&gt;/);
  const expectedConversationUrl = `https://dbcinemarentals.com/account?rental=${otherBooking._id}#chat`;
  assert(manualSends[0].html.includes(`href="${expectedConversationUrl}"`));
  assert.equal(manualSends[0].text, `${draft.text}\n\nOpen rental conversation: ${expectedConversationUrl}`);
  const { to, subject, html, text, replyTo } = manualSends[0];
  const smtp = nodemailer.createTransport({ streamTransport: true, buffer: true });
  const rendered = (await smtp.sendMail({ from: "info@dbcinemarentals.com", to, subject, html, text, replyTo, textEncoding: "base64" })).message.toString();
  assert.match(rendered, /Content-Type: multipart\/alternative/i);
  for (const [type, expected] of [["plain", text], ["html", html]]) {
    const part = rendered.match(new RegExp(`Content-Type: text/${type}[^\r\n]*\\r?\\nContent-Transfer-Encoding: base64\\r?\\n\\r?\\n([a-z0-9+/=\r\n]+)`, "i"));
    assert(part, `The manual owner email contains its ${type} MIME part`);
    const decoded = Buffer.from(part[1].replace(/\s/g, ""), "base64").toString("utf8").replace(/\r\n/g, "\n");
    assert.equal(decoded.trimEnd(), expected, `The ${type} part retains the message and exact rental chat link`);
  }
  assert.match(manualSends[0].replyTo, /^gaffer\+[a-f0-9]{24}@resend-inbox\.example\.invalid$/);
  const manualOutbound = h.tables.get("email_messages").find(row => row.providerId === `out:${manualSends[0].deliveryKey}`);
  const manualThread = h.docs.get(manualOutbound.threadId);
  assert.equal(manualThread.bookingId, otherBooking._id);
  assert.equal(manualThread.accountId, otherAccount._id);
  const mirror = h.docs.get(manualOutbound.profileMessageId);
  assert.deepEqual({ sender:mirror.sender, bookingId:mirror.bookingId, text:mirror.text, channel:mirror.meta.channel },
    { sender:"owner", bookingId:otherBooking._id, text:draft.text, channel:"email" });
  const receiptScope = { ...scope, replyId: draft.replyId };
  const getReceipt = overrides => inbox.rentalOwnerEmailReceipt.handler(manualCtx, { ...receiptScope, ...overrides });
  assert.deepEqual(await getReceipt({}), { emailThreadId: manualThread._id, state: "sent", deliveryStatus: "accepted" });
  await h.db.patch(manualOutbound._id, { recipientDeliveryStatuses: [{ recipient: "copied@example.invalid", status: "bounced" }] });
  assert.equal((await getReceipt({})).deliveryStatus, "accepted", "a copied address does not determine delivery to the renter");
  await h.db.patch(manualOutbound._id, { recipientDeliveryStatuses: [{ recipient: otherAccount.email, status: "bounced", reason: "Provider detail" }] });
  assert.deepEqual(await getReceipt({}), { emailThreadId: manualThread._id, state: "sent", deliveryStatus: "bounced" });
  await h.db.patch(manualOutbound._id, { recipientDeliveryStatuses: [{ recipient: otherAccount.email, status: "delivered" }] });
  assert.equal((await getReceipt({})).deliveryStatus, "delivered");
  assert.equal(await getReceipt({ token: "renter" }), null);
  assert.equal(await getReceipt({ bookingId: booking._id, accountId: account._id }), null);
  assert.equal(await getReceipt({ replyId: "another-valid-reply-id" }), null);
  await h.db.patch(otherAccount._id, { email: "renter-updated@example.invalid", normalizedEmail: "renter-updated@example.invalid" });
  assert.equal(await getReceipt({}), null, "an old recipient receipt cannot appear for an account whose address changed");
  await h.db.patch(otherAccount._id, { email: draft.expectedEmail, normalizedEmail: draft.expectedEmail });
  await assert.rejects(() => send({ text:"Changed the draft after sending." }), /retry the same/i);

  const supportMail = await inbox.ingest.handler(manualCtx, {
    secret: process.env.INBOUND_EMAIL_SECRET, providerId: "resend:admin-general-round-trip",
    from: otherAccount.email, to: "info@dbcinemarentals.com", subject: "A question for the team",
    messageId: "<admin-general-inbound@example.invalid>", references: [], text: "Can I ask about collection?",
  });
  const linkedSupportJobs = [];
  const linkSupportCtx = { ...manualCtx, scheduler: { runAfter: async (...job) => linkedSupportJobs.push(job) } };
  await inbox.linkVerifiedHistory.handler(linkSupportCtx, { accountId: otherAccount._id, cursor: null });
  const copySupportJob = linkedSupportJobs.find(job => String(job[1]).endsWith("copyVerifiedHistory") && job[2]?.threadId === supportMail.threadId);
  assert.ok(copySupportJob, "the account ownership flow schedules a copy of the exact email thread");
  await inbox.copyVerifiedHistory.handler(linkSupportCtx, copySupportJob[2]);
  const supportThread = h.docs.get(supportMail.threadId);
  const supportInbox = await inbox.adminThread.handler(manualCtx, { token: draft.token, threadId: supportThread._id });
  assert.equal(supportInbox.authorized, true);
  assert.equal(supportInbox.rentalConversation, null);
  assert.equal(supportInbox.messages[0].text, "Can I ask about collection?");
  const supportAdminReply = { token: draft.token, threadId: supportThread._id, replyId: crypto.randomUUID(), text: "Yes, I’m here to help." };
  const supportSendPosition = manualSends.length;
  assert.deepEqual(await inbox.sendOwnerReply.handler(manualCtx, supportAdminReply), { ok: true });
  assert.deepEqual(await inbox.sendOwnerReply.handler(manualCtx, supportAdminReply), { ok: true, duplicate: true });
  const supportEmail = manualSends[supportSendPosition];
  assert.equal(supportEmail.to, otherAccount.email);
  assert.equal(supportEmail.inReplyTo, "<admin-general-inbound@example.invalid>");
  assert.match(supportEmail.html, /href="https:\/\/dbcinemarentals\.com\/account\?conversation=general#chat"/, "linked support email leads back to support, not another rental");
  assert.match(supportEmail.text, /https:\/\/dbcinemarentals\.com\/account\?conversation=general#chat$/);
  const supportOutbox = h.tables.get("email_messages").find(row => row.providerId === `out:${supportEmail.deliveryKey}`);
  const supportMirror = h.docs.get(supportOutbox.profileMessageId);
  assert.equal(supportMirror.accountId, otherAccount._id);
  assert.equal(supportMirror.bookingId, undefined);
  assert.equal(supportMirror.text, supportAdminReply.text);
  const supportEmailReply = await inbox.ingest.handler(manualCtx, {
    secret: process.env.INBOUND_EMAIL_SECRET, providerId: "resend:admin-general-round-trip-reply",
    from: otherAccount.email, to: supportEmail.replyTo, subject: "Re: A question for the team",
    replyThreadId: supportThread._id, replyCapabilityKey: supportThread.replyKey,
    messageId: "<admin-general-follow-up@example.invalid>", references: [], text: "Thank you.",
  });
  assert.equal(supportEmailReply.threadId, supportThread._id);
  assert.equal(supportEmailReply.accountId, otherAccount._id);
  const supportFollowup = h.docs.get(h.docs.get(supportEmailReply.inboundId).profileMessageId);
  assert.equal(supportFollowup.accountId, otherAccount._id);
  assert.equal(supportFollowup.bookingId, undefined);
  const supportRace = { ...supportAdminReply, replyId: crypto.randomUUID(), text: "One more thing about collection." };
  replaceRecipientBeforeDispatch = true;
  assert.deepEqual(await inbox.sendOwnerReply.handler(manualCtx, supportRace), { ok: false, recipientChanged: true });
  replaceRecipientBeforeDispatch = false;
  assert.deepEqual(await inbox.sendOwnerReply.handler(manualCtx, supportRace), { ok: false, recipientChanged: true });
  assert.equal(manualSends.length, supportSendPosition + 1, "an address change cannot send the stored draft to the previous account address");
  await h.db.patch(otherAccount._id, { email: draft.expectedEmail, normalizedEmail: draft.expectedEmail });

  const rentalIn = await inbox.ingest.handler(manualCtx, {
    secret: process.env.INBOUND_EMAIL_SECRET, providerId: "resend:admin-rental-round-trip",
    from: otherAccount.email, to: manualSends[0].replyTo, subject: "Re: Your rental",
    replyThreadId: manualThread._id, replyCapabilityKey: manualThread.replyKey,
    messageId: "<admin-rental-inbound@example.invalid>", references: [], text: "Where do we meet?",
  });
  assert.equal(rentalIn.threadId, manualThread._id);
  assert.equal(rentalIn.bookingId, otherBooking._id);
  const rentalInbox = await inbox.adminThread.handler(manualCtx, { token: draft.token, threadId: manualThread._id });
  assert.deepEqual(rentalInbox.rentalConversation, { accountId: otherAccount._id, bookingId: otherBooking._id });
  // Use two distinguishable transport receipts so the RFC anchor is unambiguous.
  manualResult = "inbox-rental";
  const rentalAdminReply = { ...supportAdminReply, threadId: manualThread._id, replyId: crypto.randomUUID(), text: "I’ll send the details shortly." };
  assert.deepEqual(await inbox.sendOwnerReply.handler(manualCtx, rentalAdminReply), { ok: true });
  const rentalEmail = manualSends.at(-1);
  assert.equal(rentalEmail.inReplyTo, "<admin-rental-inbound@example.invalid>");
  assert.ok(rentalEmail.html.includes(`href="${expectedConversationUrl}"`));
  const rentalOutbox = h.tables.get("email_messages").find(row => row.providerId === `out:${rentalEmail.deliveryKey}`);
  assert.equal(h.docs.get(rentalOutbox.profileMessageId).bookingId, otherBooking._id);
  // Give the accepted reply and its parent distinct timestamps for the in-memory by_thread_at fixture.
  await h.db.patch(rentalOutbox._id, { at: h.docs.get(rentalIn.inboundId).at + 1 });
  manualSends.splice(supportSendPosition);

  replaceRecipientBeforeDispatch = true;
  assert.deepEqual(await send({ replyId:crypto.randomUUID(), text:"Address change during reserve." }), { ok:false, recipientChanged:true });
  replaceRecipientBeforeDispatch = false;
  assert.equal(manualSends.length, 1, "a recipient change during reservation is caught before provider dispatch");
  await h.db.patch(otherAccount._id, { email:draft.expectedEmail, normalizedEmail:draft.expectedEmail });
  manualResult = "uncertain";
  const uncertainDraft = { replyId:crypto.randomUUID(), text:"Please confirm by Friday." };
  const expectedUncertain = { ok:false, uncertain:true, emailThreadId:manualSend.emailThreadId };
  assert.deepEqual(await send(uncertainDraft), expectedUncertain);
  assert.deepEqual(await send(uncertainDraft), expectedUncertain);
  assert.deepEqual(await send({ ...uncertainDraft, replyId:crypto.randomUUID() }), { ok:false, uncertain:true });
  assert.equal(manualSends.length, 2, "an ambiguous email also fences a new send key");
  assert.equal(manualSends[1].inReplyTo, "<manual-inbox-rental@example.invalid>", "follow-ups preserve the tracked email thread");

  beforeProviderReply = async () => {
    const text = "Please review the new damage evidence I have just received.";
    const inbound = h.put("email_messages", { threadId:thread._id, bookingId:booking._id, direction:"in", sender:account.email, text, state:"received", at:Date.now() });
    await h.db.patch(thread._id,{lastAt:inbound.at,lastText:text,lastDirection:"in",latestInboundMessageId:inbound._id,unreadOwner:1});
  };
  const delayed = await mailer.sendRentalContextEmail(ctx, booking._id, "rental-security:charge-fixture-delayed", message);
  beforeProviderReply = undefined;
  assert.equal(delayed.state, 'sent');
  const inboxPage = await inbox.adminInbox.handler(ctx, { token: "fixture-admin" });
  assert.equal(inboxPage.authorized, true);
  const inboxThread = inboxPage.items.find(row => row._id === thread._id);
  assert.match(inboxThread.lastText,/new damage evidence/,'A provider receipt cannot replace a newer inbound preview');
  assert.equal(inboxThread.lastDirection,'in'); assert.equal(inboxThread.unreadOwner,1);

  console.log("PASS rental-context transactional email: exact booking/address binding, inbound reply routing, retry idempotency, and uncertain-send protection. Mock transport only; no email sent.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
