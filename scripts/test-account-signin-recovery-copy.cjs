const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { accountSignInRecoveryCopy } = load('src/lib/accountSignInRecoveryCopy.ts');

const queued = accountSignInRecoveryCopy('queued');
const unavailable = accountSignInRecoveryCopy('unavailable');
assert.match(queued, /If an account uses this email/);
assert.match(queued, /spam folder/);
assert.match(queued, /contact the team before requesting another link/);
assert.doesNotMatch(queued, /is on its way|was sent/i);
assert.match(unavailable, /couldn’t start sign-in email delivery/);
assert.match(unavailable, /Nothing has been changed/);
assert.match(unavailable, /try again later or contact the team/);
assert.doesNotMatch(unavailable, /account exists|no account/i);
console.log('PASS sign-in recovery messaging stays generic, clear, and avoids unsafe resends');
