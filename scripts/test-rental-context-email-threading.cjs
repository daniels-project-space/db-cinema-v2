const assert = require("node:assert/strict");
const h = require("./lib/rentalTestHarness.cjs");

process.env.ADMIN_TOKEN = "fixture-admin";
process.env.INBOUND_EMAIL_SECRET = "fixture-inbound-secret";
process.env.INBOUND_REPLY_ADDRESS = "support@resend-inbox.example.invalid";

let outcome = "sent";
const sends = [];
h.setMock("./mailer", {
  sendBusinessMailTracked: async mail => {
    sends.push(mail);
    if (outcome === "uncertain") return { sent: false, ambiguous: true };
    if (outcome === "failed") return { sent: false, ambiguous: false };
    return { sent: true, ambiguous: false, resendEmailId: `resend-${mail.deliveryKey}` };
  },
});
h.setMock("./adminAuth", { checkAdminToken: token => token === "fixture-admin", assertAdmin: async () => {} });
h.setMock("./rateLimit", { bump: async () => ({ allowed: true }) });
h.setMock("./lib/adminPush", { queueOwnerNotification: async () => {} });
h.setMock("./lib/rentalChat", {
  postRentalMessage: async (_ctx, message) => h.put("messages", { ...message, at: Date.now() })._id,
  accountForToken: async (_ctx, token) => [...h.docs.values()].find(row => row._id === token) ?? null,
  rentalThread: async () => null,
});

const inbox = h.load("convex/emailInbox.ts");
const mailer = h.load("convex/lib/rentalContextEmail.ts");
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
  runAction:async(ref,args)=>{assert.equal(ref,"gmailTransport.send");gmailSends.push(args.mail);return gmailOutcome==="accepted"?{status:"accepted",providerMessageId:"gmail-direct",providerThreadId:"gmail-thread",messageId:"<gmail-direct@example.invalid>"}:{status:gmailOutcome}},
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

(async () => {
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
  h.put("gmail_connections", { email:"info@dbcinemarentals.com", syncGeneration:7, syncLeaseUntil:Date.now()+60_000, syncPendingMessageIds:["provider-reply-to-rental-context-email"] });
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
  process.env.GMAIL_TRANSACTIONAL_ENABLED="true";
  const retried = await mailer.sendRentalContextEmail(ctx, booking._id, "rental-late:result-fixture-2", {
    ...message,
    subject: "Late rental payment result",
  });
  assert.deepEqual(retried, { sent: true, state: "sent" }, "a definite provider rejection can retry with the same durable key");
  assert.equal(sends.at(-1).deliveryKey, "rental-context:rental-late:result-fixture-2");
  assert.equal(sends.at(-1).replyTo, failedReplyTo, "retries retain the same per-message renter reply route");
  assert.equal(gmailSends.length,0,"a legacy Resend row remains pinned after the Gmail flag changes");
  delete process.env.GMAIL_TRANSACTIONAL_ENABLED;

  outcome = "uncertain";
  const uncertain = await mailer.sendRentalContextEmail(ctx, booking._id, "rental-hold:renewal-fixture-3", {
    ...message,
    subject: "Your rental security hold needs attention",
  });
  assert.deepEqual(uncertain, { sent: false, state: "uncertain" });
  const uncertainOutbound = h.tables.get("email_messages").find(row => row.providerId === "rental-context:rental-hold:renewal-fixture-3");
  assert.equal(uncertainOutbound.state, "uncertain");
  const sentCount = sends.length;
  const uncertainRetry = await mailer.sendRentalContextEmail(ctx, booking._id, "rental-hold:renewal-fixture-3", {
    ...message,
    subject: "Your rental security hold needs attention",
  });
  assert.deepEqual(uncertainRetry, { sent: false, state: "uncertain" }, "an uncertain provider outcome is not sent again automatically");
  assert.equal(sends.length, sentCount);

  for (const transport of ["resend", "gmail"]) {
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

  process.env.GMAIL_TRANSACTIONAL_ENABLED="true";
  const pdf=Buffer.from("%PDF-1.7\nfixture\n%%EOF"),gmailMessage={...message,subject:"Supplementary invoice",text:"View your invoice at https://example.invalid/invoice. Access code: abcd1234",attachments:[{filename:"invoice.pdf",content:pdf.toString("base64")}]};
  assert.deepEqual(await mailer.sendRentalContextEmail(ctx,booking._id,"rental-invoice:gmail-fixture",gmailMessage),{sent:true,state:"sent"});
  assert.deepEqual(Buffer.from(gmailSends.at(-1).attachments[0].content,"base64"),pdf);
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
  await assert.rejects(() => send({ accountId:account._id }), /verified rental email changed/i);
  await assert.rejects(() => send({ expectedEmail:"supplied@example.invalid" }), /verified rental email changed/i);
  await assert.rejects(() => send({ bookingId:guestOnlyBooking._id }), /verified rental email changed/i);
  assert.equal(manualSends.length, 0);

  assert.deepEqual(await send(), { ok:true });
  assert.deepEqual(await send(), { ok:true, duplicate:true });
  assert.equal(manualSends.length, 1, "an exact replay sends no second email");
  assert.equal(manualSends[0].to, draft.expectedEmail);
  assert.match(manualSends[0].html, /&lt;your rental&gt;/);
  assert(manualSends[0].html.includes(`href="https://dbcinemarentals.com/account?rental=${otherBooking._id}#chat"`));
  assert.match(manualSends[0].replyTo, /^gaffer\+[a-f0-9]{24}@resend-inbox\.example\.invalid$/);
  const manualOutbound = h.tables.get("email_messages").find(row => row.providerId === `out:${manualSends[0].deliveryKey}`);
  const manualThread = h.docs.get(manualOutbound.threadId);
  assert.equal(manualThread.bookingId, otherBooking._id);
  assert.equal(manualThread.accountId, otherAccount._id);
  const mirror = h.docs.get(manualOutbound.profileMessageId);
  assert.deepEqual({ sender:mirror.sender, bookingId:mirror.bookingId, text:mirror.text, channel:mirror.meta.channel },
    { sender:"owner", bookingId:otherBooking._id, text:draft.text, channel:"email" });
  await assert.rejects(() => send({ text:"Changed the draft after sending." }), /retry the same/i);

  replaceRecipientBeforeDispatch = true;
  await assert.rejects(() => send({ replyId:crypto.randomUUID(), text:"Address change during reserve." }), /verified rental email changed/i);
  replaceRecipientBeforeDispatch = false;
  assert.equal(manualSends.length, 1, "a recipient change during reservation is caught before provider dispatch");
  await h.db.patch(otherAccount._id, { email:draft.expectedEmail, normalizedEmail:draft.expectedEmail });
  manualResult = "uncertain";
  const uncertainDraft = { replyId:crypto.randomUUID(), text:"Please confirm by Friday." };
  assert.deepEqual(await send(uncertainDraft), { ok:false, uncertain:true });
  assert.deepEqual(await send(uncertainDraft), { ok:false, uncertain:true });
  assert.deepEqual(await send({ ...uncertainDraft, replyId:crypto.randomUUID() }), { ok:false, uncertain:true });
  assert.equal(manualSends.length, 2, "an ambiguous email also fences a new send key");
  assert.equal(manualSends[1].inReplyTo, "<manual-rental@example.invalid>", "follow-ups preserve the tracked email thread");

  console.log("PASS rental-context transactional email: exact booking/address binding, inbound reply routing, retry idempotency, and uncertain-send protection. Mock transport only; no email sent.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
