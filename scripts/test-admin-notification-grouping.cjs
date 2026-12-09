const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { adminPushNotice, groupRenterMessageAlerts, categoryAlertGroups, emailAlertReadiness, hideIdentityFailureDuplicates, visibleAdminAlertCount } = load('shared/adminNotificationPresentation.ts');

const failures=[{kind:'identity_match',title:'Identity check needs attention',eventKey:'restricted-identity-check-failed:job:3'},{kind:'identity_match',title:'Restricted identity check needs attention',eventKey:'restricted-account-recheck-failed:accountjob:2'},{kind:'identity_match',title:'Possible match to a restricted account',eventKey:'match'},{kind:'identity_match',title:'Identity check needs attention',eventKey:'restricted-identity-check-failed:job:2'}];
assert.deepEqual(hideIdentityFailureDuplicates(failures,[{id:'job',generation:3}],[{id:'accountjob',generation:2}]),failures.slice(2),'Only failures represented by a current retry card are hidden; actual matches and stale generations remain');
assert.deepEqual(hideIdentityFailureDuplicates(failures,undefined,undefined),failures,'Loading or unavailable retry cards never hide alerts');

const message = (id, extra = {}) => ({ _id: id, kind: 'renter_message', title: 'New rental message', accountId: 'account', bookingId: 'rental', ...extra });
const alerts = [message('new'), message('older'), message('other-rental', { bookingId: 'other' }),
  message('request', { title: 'Rental request · Extension' }),
  message('human', { kind: 'human_request', title: 'Renter needs your team' }),
  message('email', { emailThreadId: 'email' }), message('other-account', { accountId: 'other' })];
const groups = groupRenterMessageAlerts(alerts);
assert.deepEqual(groups[0].ids, ['new', 'older']);
assert.equal(groups[0].alert._id, 'new', 'Newest alert remains the navigation target');
assert.deepEqual(groups.slice(1).map(group => group.ids), [['other-rental'], ['request'], ['human'], ['email'], ['other-account']], 'Requests, handoffs, email and different conversations remain distinct');
assert.equal(alerts.length, 7, 'Grouping does not modify the notification records');
assert.equal(categoryAlertGroups([message('first'), message('second')], 'Messages').length, 1, 'Category count reflects the one visible grouped conversation, not two underlying alerts');
assert.equal(categoryAlertGroups([message('first'), message('other', { bookingId: 'other' })], 'Messages').length, 2, 'Different conversations retain separate visible counts');
assert.equal(categoryAlertGroups([message('first')], 'Verification').length, 0, 'Category grouping keeps unrelated alerts out');
const stockReview = message('stock-review', {kind: 'verification_failure', title: 'Paid booking needs stock review'});
assert.equal(categoryAlertGroups([stockReview], 'Verification').length, 0, 'A stock issue is not described as a verification failure');
assert.equal(categoryAlertGroups([stockReview], 'Bookings & payments').length, 1, 'The booking stock issue appears alongside other booking alerts');
const invoiceReview = message('invoice-review', {kind: 'rental_invoice_review', title: 'Supplementary invoice needs review'});
assert.equal(categoryAlertGroups([invoiceReview], 'Bookings & payments').length, 1);
assert.equal(adminPushNotice(invoiceReview), 'payment_attention', 'An invoice issue is not a failed checkout');
assert.equal(categoryAlertGroups([message('verification', {kind: 'verification_failure', title: 'Verification needs attention'})], 'Verification').length, 1, 'Real verification failures remain under verification');
assert.equal(visibleAdminAlertCount([message('first'), message('second')]), 1, 'Inbox badge counts the same grouped conversation as the visible list');
assert.equal(visibleAdminAlertCount(alerts), 6, 'Separate rentals, requests and email threads remain separate alerts');
assert.equal(visibleAdminAlertCount(Array.from({ length: 30 }, (_, index) => message(String(index)))), 1, 'A full page of messages in one conversation does not become 30 visible alerts');
const pending = { threadId: 'thread-a' };
assert.equal(emailAlertReadiness(pending, true, 'thread-a', undefined), 'waiting');
assert.equal(emailAlertReadiness(pending, true, 'thread-a', { authorized: true, thread: { _id: 'thread-a' } }), 'ready');
assert.equal(emailAlertReadiness(pending, true, 'thread-a', { authorized: true, thread: { _id: 'thread-b' } }), 'waiting', 'A stale response from another thread cannot acknowledge the alert');
assert.equal(emailAlertReadiness(pending, true, 'thread-b', { authorized: true, thread: { _id: 'thread-a' } }), 'cancelled', 'Switching conversations cancels the pending acknowledgement');
assert.equal(emailAlertReadiness(pending, false, 'thread-a', { authorized: true, thread: { _id: 'thread-a' } }), 'cancelled');
assert.equal(emailAlertReadiness(pending, true, 'thread-a', { authorized: false, thread: null }), 'unavailable');
assert.equal(emailAlertReadiness(pending, true, 'thread-a', { authorized: true, thread: null }), 'unavailable');
console.log('PASS admin message alert grouping preserves distinct actions and conversation boundaries.');
