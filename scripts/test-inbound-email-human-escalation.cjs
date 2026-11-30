const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { load } = require("./lib/rentalTestHarness.cjs");
const { isHumanHandoffRequested, isGmailForwardingConfirmation } = load("src/lib/inboundEmail.ts");

const cases = [
  [true, "Can someone call me?", ""],
  [true, "", "Please contact the owner for me."],
  [true, "", "Could someone from your team call me?"],
  [true, "", "Would your team please contact me directly?"],
  [true, "", "Could you arrange a callback from a real person?"],
  [true, "", "I'd like to speak with a real person about this rental."],
  [true, "", "I need a human, please."],
  [true, "", "I need a human to help me with this booking."],
  [true, "", "I would like a real person to check my booking."],
  [true, "", "Can a human help me with this?"],
  [true, "", "Could someone from your team review my booking?"],
  [true, "", "Could you have someone from your team get back to me?"],
  [true, "", "Can I speak to Daniel about my booking?"],
  [true, "", "Could Leo please help me?"],
  [true, "Please connect me with Dan", "Do you have an update?"],
  [true, "", "Please put me in touch with a human."],
  [true, "", "Can you get a human to contact me?"],
  [true, "", "Could you get a member of the team to email me?"],
  [true, "Please connect me with the owner", "Do you have an update?"],
  [true, "", "Please don't call me but have someone from your team email me."],
  [true, "", "Please don't call me and I'd like to speak with a human by email."],
  [true, "", "I don't need a callback and I would like to speak to a real person."],
  [true, "Re: Please connect me with the owner", "No need for a human about the camera, but please arrange a callback."],
  [false, "", "I'm filming a human interview; can you recommend a mic kit?"],
  [false, "", "I need a human readable invoice."],
  [false, "", "I don't need a human to help me."],
  [false, "", "Please do not put me in touch with a human."],
  [false, "", "Please do not get a human to contact me."],
  [false, "", "A human can help me if needed."],
  [false, "", "The owner of this camera is listed in the product description."],
  [false, "", "I received an email from a person yesterday."],
  [false, "", "You can talk to a human if you need to."],
  [false, "", "Please do not call me; just send the pricing."],
  [false, "", "Please don't call me and I don't need a human."],
  [false, "", "I received an email from a person yesterday."],
  [false, "", "You can talk to a human if you need to."],
  [false, "", "Please do not call me; just send the pricing."],
  [false, "", "No need for a human, your answer solved it."],
  [false, "", "I do not need a human."],
  [false, "", "I don't want to talk to a person; please send the pricing."],
  [false, "Re: Please connect me with the owner", "No need for a human, your answer solved it."],
  [false, "Re: Can someone call me?", "Please don't call me; email is fine."],
  [false, "Re: Please connect me with Dan", "No need to speak to Dan anymore."],
  [false, "", "I don't need Leo to help; please send the pricing."],
  [false, "", "Can you recommend Leo lights for my shoot?"],
];

for (const [expected, subject, body] of cases) {
  assert.equal(isHumanHandoffRequested(subject, body), expected, `${subject} ${body}`.trim());
}
assert.equal(isGmailForwardingConfirmation("forwarding-noreply@google.com", "Gmail Forwarding Confirmation - Receive Mail from you@example.com"), true);
assert.equal(isGmailForwardingConfirmation("someone@google.com", "Gmail Forwarding Confirmation"), false, "Only Google's forwarding sender is treated as a setup challenge");
assert.equal(isGmailForwardingConfirmation("forwarding-noreply@google.com", "A different Gmail message"), false);
const inboundRoute = readFileSync(path.join(__dirname, "../src/app/api/email/inbound/route.ts"), "utf8");
const emailInbox = readFileSync(path.join(__dirname, "../convex/emailInbox.ts"), "utf8");
const emailMailer = readFileSync(path.join(__dirname, "../convex/emailMailer.ts"), "utf8");
const contactPage = readFileSync(path.join(__dirname, "../src/app/contact/page.tsx"), "utf8");
const notify = readFileSync(path.join(__dirname, "../convex/notify.ts"), "utf8");
assert.match(inboundRoute, /claim\.state === "busy"[\s\S]{0,240}status: 503/);
assert.match(inboundRoute, /!delivered\?\.ok[\s\S]{0,240}status: 503/);
assert.doesNotMatch(inboundRoute, /status: 202/);
assert.match(inboundRoute, /const forwardingConfirmation = isGmailForwardingConfirmation\(message\.from, safeSubject\)/, "Gmail's setup challenge is identified by its authenticated sender and subject");
assert.match(inboundRoute, /message\.noAutoReply \|\| forwardingConfirmation \? \{ noAutoReply: true \}/, "forwarding confirmations are stored but excluded from automatic replies");
assert.match(inboundRoute, /if \(message\.noAutoReply \|\| forwardingConfirmation \|\| stored\.quarantined\)[\s\S]{0,180}requiresAdminAction/);
assert.match(inboundRoute, /api\.emailInbox\.resolveReplyKey/);
assert.match(inboundRoute, /api\.followUp\.resolveInbound/);
assert.match(inboundRoute, /priorMessage:[\s\S]{0,180}gaffer-follow-up/);
const automaticReply = emailInbox.split("export const sendAssistantReply = action({")[1]?.split("export const sendOwnerReply = action({")[0] ?? "";
assert.match(automaticReply, /const replyTo = gafferReplyAddress\(thread\.replyKey\)/, "Gaffer replies use the private thread-bound return address");
assert.match(automaticReply, /\n\s+replyTo,\n/);
assert.match(automaticReply, /const humanRequested = claim\.humanRequested;/, "retries use the persisted handoff state");
assert.match(automaticReply, /\.\.\.\(humanRequested && thread\.email !== OWNER_EMAIL \? \{ cc: \[OWNER_EMAIL\] \} : \{\}\)/, "only human handoffs CC the owner on Gaffer's customer reply");
assert.match(emailMailer, /sendBusinessMailTracked\(/);
assert.match(emailMailer, /sendBusinessMailTracked\(\{[\s\S]{0,140}to: args\.to/, "Gaffer replies use the tracked Resend sender so provider outcomes reach the central inbox");
const mailer = readFileSync(path.join(__dirname, "../convex/lib/mailer.ts"), "utf8");
assert.match(mailer, /configuredBusinessSender[\s\S]{0,220}isBusinessSender\(email\)/, "Tracked replies accept only the verified DB Cinema sender domain");
assert.doesNotMatch(mailer, /GMAIL_APP_PASSWORD|nodemailer|smtp\.gmail\.com/i, "The retired Gmail SMTP route stays removed");
assert.match(inboundRoute, /assistant\.humanRequested\s*===\s*true/);
assert.match(inboundRoute, /resolvedInquiry/);
assert.match(emailInbox, /status: humanPending \? "human_requested" : resolved \? "closed" : "open"/);
assert.match(emailInbox, /internal\.notify\.emailResolvedSummary/);
const followUpEmail = notify.split("export const followUpEmail = internalAction({")[1]?.split("/**")[0] ?? "";
assert.match(followUpEmail, /internal\.emailInbox\.sendGafferFollowUp/, "legacy follow-up callers use the centralized, tracked Gaffer email route");
assert.match(followUpEmail, /replyKey: a\.replyKey/);
assert.doesNotMatch(followUpEmail, /sendMail\(|sendBusinessMailTracked\(/, "legacy callers cannot bypass centralized reply threading");
assert.match(notify, /export const emailResolvedSummary/);
assert.match(notify, /gaffer-resolved:/);
assert.match(contactPage, /await submit\(\{ name, email, message, hp, requestId: attempt\.requestId \}\)/, "anonymous contact requests enter the tracked support inbox with an idempotency key");
assert.match(contactPage, /await sendToAccountChat\(\{ token, text: message, requestId: attempt\.requestId \}\)/, "signed-in contact requests stay in the account support chat");
assert.match(inboundRoute, /api\.emailInbox\.markHumanRequested/);
const gafferAt = inboundRoute.indexOf("const assistant = await handleChat");
const urgentAlertAt = inboundRoute.indexOf("api.emailInbox.markHumanRequested", gafferAt);
assert.ok(gafferAt >= 0 && urgentAlertAt > gafferAt, "Gaffer processes the email before an owner alert is scheduled");
const inboundClaim = emailInbox.split("export const claimInbound = mutation({")[1]?.split("async function markEmailHumanRequested")[0] ?? "";
assert.doesNotMatch(inboundClaim, /emailHumanRequestAlert/, "the initial claim does not bypass Gaffer with an owner-only alert");
process.stdout.write("Inbound email human escalation intent checks passed.\n");
