const assert = require('node:assert/strict');
const h = require('./lib/rentalTestHarness.cjs');

process.env.INBOUND_EMAIL_SECRET = 'fixture-secret';
const inbox = h.load('convex/emailInbox.ts');
const { verificationFollowUpMessage } = h.load('shared/gafferVerificationGuidance.ts');
const thread = h.put('email_threads', { email: 'renter@example.invalid', status: 'open' });
const add = (direction, state, text, at) => h.put('email_messages', {
  threadId: thread._id, direction, state, text, at,
  sender: direction === 'in' ? thread.email : 'info@example.invalid',
  recipient: direction === 'in' ? 'info@example.invalid' : thread.email,
  subject: 'Camera enquiry', humanRequested: false,
});
add('in', 'replied', 'Can I hire a camera?', 1);
add('out', 'sent', 'Yes, which dates?', 2);
add('out', 'failed', 'The unsent quote is £200.', 3);
add('out', 'uncertain', 'An uncertain answer.', 4);
add('out', 'processing', 'An in-flight answer.', 5);
const inbound = add('in', 'received', 'What is the price?', 6);
add('in', 'received', 'Actually, I need a different camera.', 6);
const ambiguous = add('in', 'received', 'Later message with identical timestamps.', 6);
ambiguous._creationTime = inbound._creationTime;
// Non-replyable imported messages stay in stored history but cannot supersede
// this synthetic processing attempt. A separate live inbound test covers the
// newer-message supersession guard.
for (const later of h.tables.get('email_messages').filter(row => row.threadId === thread._id && row.direction === 'in' && row._id !== inbound._id)) {
  later.noAutoReply = true;
}
for (let index = 7; index < 70; index += 1) {
  add('in', 'received', `Later follow-up ${index}`, index).noAutoReply = true;
}

const longThread = h.put('email_threads', { email: 'long-renter@example.invalid', status: 'open' });
const addLong = (direction, state, text, at) => h.put('email_messages', {
  threadId: longThread._id, direction, state, text, at,
  sender: direction === 'in' ? longThread.email : 'info@example.invalid',
  recipient: direction === 'in' ? 'info@example.invalid' : longThread.email,
  subject: 'Long camera enquiry', humanRequested: false,
});
addLong('in', 'received', 'Original request: camera for a wedding.', 1);
for (let index = 2; index <= 64; index += 1) {
  addLong(index % 2 === 0 ? 'out' : 'in', index % 2 === 0 ? 'sent' : 'received', index === 21 ? 'Alternatives under £30 per day.' : `Long thread message ${index}.`, index);
}
addLong('out', 'failed', 'Unsent long-thread answer must stay out.', 65);
const longInbound = addLong('in', 'received', 'Long thread latest follow-up.', 66);
const otherThread = h.put('email_threads', { email: 'other-renter@example.invalid', status: 'open' });
h.put('email_messages', {
  threadId: otherThread._id, direction: 'in', state: 'received',
  text: 'OTHER_THREAD_PRIVATE_CONTEXT', at: 19,
  sender: otherThread.email, recipient: 'info@example.invalid',
  subject: 'Unrelated', humanRequested: false,
});

(async () => {
  const result = await inbox.claimInbound.handler({ db: h.db }, {
    secret: process.env.INBOUND_EMAIL_SECRET, inboundId: inbound._id, humanRequested: false,
  });
  assert.equal(result.state, 'claimed');
  assert.deepEqual(result.history.map(item => item.content), [
    'Can I hire a camera?', 'Yes, which dates?', 'What is the price?',
  ], 'Gaffer must not include unsent replies or later inbound messages, even when timestamps tie and later history exceeds the window');

  const longResult = await inbox.claimInbound.handler({ db: h.db }, {
    secret: process.env.INBOUND_EMAIL_SECRET, inboundId: longInbound._id, humanRequested: false,
  });
  const longHistory = longResult.history.map(item => item.content);
  assert.equal(longHistory.length, 50, 'long email context remains bounded for preference checks');
  assert.equal(longHistory[0], 'Original request: camera for a wedding.', 'long email context preserves the renter’s original request');
  assert.deepEqual(longHistory.slice(1), Array.from({ length: 48 }, (_, index) => index + 17 === 21 ? 'Alternatives under £30 per day.' : `Long thread message ${index + 17}.`).concat('Long thread latest follow-up.'));
  assert(longHistory.includes('Alternatives under £30 per day.'), 'an earlier renter budget remains available to the quote guard');
  assert(!longHistory.includes('Unsent long-thread answer must stay out.'), 'failed replies do not enter long-thread context');
  assert(!longHistory.includes('OTHER_THREAD_PRIVATE_CONTEXT'), 'history remains isolated to the claimed email thread');
  const verificationThread = h.put('email_threads', { email: 'verification@example.invalid', status: 'open' });
  const verificationRow = (direction, text, at, chatSender) => h.put('email_messages', { threadId: verificationThread._id, direction, state: direction === 'in' ? 'received' : 'sent', text, at, chatSender, sender: verificationThread.email, recipient: 'info@example.invalid', subject: 'Verification', humanRequested: false });
  verificationRow('in', 'My Didit upload is stuck', 1);
  verificationRow('out', 'Open verification and uploads.', 2, 'bot');
  verificationRow('out', 'I will check verification for you.', 3, 'owner');
  const latestVerification = verificationRow('in', 'It still isn’t working', 4);
  const verificationClaim = await inbox.claimInbound.handler({ db: h.db }, { secret: process.env.INBOUND_EMAIL_SECRET, inboundId: latestVerification._id, humanRequested: false });
  assert.equal(verificationClaim.history[2].role, 'assistant', 'Human email keeps its provider-compatible role');
  assert.equal(verificationClaim.history[2].author, 'owner', 'The actual email claim preserves the human handoff boundary');
  assert.equal(verificationFollowUpMessage(verificationClaim.history), "It still isn't working", 'An earlier verification episode cannot cross a human email reply');
  console.log('PASS email history preserves original request, recent delivered context, and thread isolation');
})().catch(error => { console.error(error); process.exitCode = 1; });
