const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const c = load('shared/filmFundChallenge.ts');
const fund = load('shared/filmFund.ts');

const ids = c.FILM_FUND_CHALLENGE_CRITERIA_IDS;
const good = {
  fullName: 'Ada Lovelace', email: 'ada@example.com', projectTitle: 'Night Bus',
  logline: 'A night bus driver finds a lost reel.', synopsis: 'A'.repeat(60),
  criteria: ids, roleCredits: 'Director', portfolioUrl: 'https://example.com/reel',
  instagramHandle: '@ada.films', instagramProofUrl: 'https://www.instagram.com/p/abc/',
  profileImageId: 'img1', rulesAccepted: true,
};
assert.deepEqual(c.challengeApplicationErrors(good), []);
assert.ok(c.challengeApplicationErrors({ ...good, profileImageId: undefined }).some(e => /profile photo/i.test(e)));
assert.ok(c.challengeApplicationErrors({ ...good, instagramHandle: '' }).some(e => /Instagram handle/i.test(e)));
assert.ok(c.challengeApplicationErrors({ ...good, criteria: ids.slice(1) }).some(e => /criterion/i.test(e)));
assert.equal(c.normalizeInstagramHandle('https://www.instagram.com/Ada.Films/'), 'ada.films');
assert.equal(c.namesMatch('Ada Lovelace', 'Ada King Lovelace'), true);
assert.equal(c.namesMatch('Ada Lovelace', 'Grace Hopper'), false);

const none = { membershipActive: false };
const starter = { membershipTier: 'plus', membershipActive: true, membershipStatus: 'active' };
const pro = { membershipTier: 'pro', membershipActive: true, membershipStatus: 'active' };
const ineligible = c.challengeTicketQuote({ account: none, student: false, completedRentals: 0 });
assert.equal(ineligible.eligible, false);
const renter = c.challengeTicketQuote({ account: none, student: true, completedRentals: 1 });
assert.equal(renter.eligible, true);
assert.equal(renter.amountPence, 800);
assert.equal(renter.ticketType, 'student');
assert.equal(renter.eligibilityBasis, 'past_renter');
const included = c.challengeTicketQuote({ account: pro, student: true, completedRentals: 0 });
assert.equal(included.ticketType, 'subscription_included');
assert.equal(included.amountPence, 0);
const sub = c.challengeTicketQuote({ account: starter, student: false, completedRentals: 0 });
assert.equal(sub.eligible, true);
assert.equal(sub.eligibilityBasis, 'subscriber');

const spring = fund.FUND_ROUNDS.find(r => r.slug === 'spring-2027');
assert.equal(spring.state, 'open');
assert.equal(c.challengeRoundOpen({ state: 'coming_soon', deadline: Date.now() + 86400000 }), true);
assert.equal(c.challengeRoundOpen({ state: 'closed', deadline: Date.now() + 86400000 }), false);
assert.equal(c.challengeRoundOpen({ state: 'open', deadline: Date.now() - 1000 }), false);
console.log('DCW-46 film fund challenge helpers passed');
