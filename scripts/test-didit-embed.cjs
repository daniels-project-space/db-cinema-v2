const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ConvexError } = require('convex/values');
const { load } = require('./lib/rentalTestHarness.cjs');
const { getDiditEmbeddedUrl, getDiditStandaloneUrl, getDiditLayoutHeight } = load('src/lib/diditEmbed.ts');
const { diditRenterOpenFailure } = load('src/lib/diditRenterError.ts');
const frameWindow = {};
const message = (origin, source, type, contentHeight) => ({
  origin,
  source,
  data: { type, data: { contentHeight } },
});

assert.equal(
  getDiditEmbeddedUrl('https://verify.didit.me/session/session-123?token=abc'),
  'https://verify.didit.me/session/session-123?token=abc&sdk_presentation=embedded',
);
assert.equal(
  getDiditEmbeddedUrl('https://verify.didit.me/session/session-123?sdk_presentation=standalone'),
  'https://verify.didit.me/session/session-123?sdk_presentation=embedded',
);
assert.equal(
  getDiditStandaloneUrl('https://verify.didit.me/session/session-123?token=abc&sdk_presentation=embedded'),
  'https://verify.didit.me/session/session-123?token=abc',
);
assert.equal(getDiditEmbeddedUrl('javascript:alert(1)'), null);
assert.equal(getDiditEmbeddedUrl('https://verify.didit.me.evil.example/session/session-123'), null);
assert.equal(getDiditEmbeddedUrl('https://user@verify.didit.me/session/session-123'), null);
assert.equal(getDiditLayoutHeight(message('https://verify.didit.me', frameWindow, 'didit:layout', 612), frameWindow), 612);
assert.equal(getDiditLayoutHeight(message('https://verify.didit.me', frameWindow, 'didit:layout', 10000), frameWindow), 1600);
assert.equal(getDiditLayoutHeight(message('https://verify.didit.me', frameWindow, 'didit:layout', 10), frameWindow), 320);
assert.equal(getDiditLayoutHeight(message('https://verify.didit.me.attacker.test', frameWindow, 'didit:layout', 612), frameWindow), null);
assert.equal(getDiditLayoutHeight(message('https://verify.didit.me', {}, 'didit:layout', 612), frameWindow), null);
assert.equal(getDiditLayoutHeight(message('https://verify.didit.me', frameWindow, 'didit:completed', 612), frameWindow), null);
assert.equal(getDiditLayoutHeight(message('https://verify.didit.me', frameWindow, 'didit:layout', Infinity), frameWindow), null);
const closedError = diditRenterOpenFailure(new Error('Uncaught Error: Verification for this rental closed two hours after its scheduled start. This does not affect future rentals.'));
const closingError = diditRenterOpenFailure(new Error('This rental is closing without handover. Verification is unavailable for this rental.'));
assert.equal(closingError.retryable, false);
assert.match(closingError.message, /closing without pickup.*future rentals/);
assert.match(closedError.message, /verification window has closed/);
assert.equal(closedError.retryable, false, 'expired rental checks cannot be retried in a loop');
assert.match(diditRenterOpenFailure(new Error('Complete the rental payment and required card hold before verification.')).message, /Finish payment and card setup/);
assert.match(diditRenterOpenFailure(new Error('Please sign in to verify this booking.')).message, /Sign in to the account used/);
const blockedRetry = diditRenterOpenFailure(new ConvexError({code:'DIDIT_RETRY_TEAM_REVIEW', message:'Internal document evidence that must not appear'}));
assert.equal(blockedRetry.retryable, false, 'a provider review cannot be retried by reopening immediately');
assert.match(blockedRetry.message, /needs the team’s help/);
assert.doesNotMatch(blockedRetry.message, /document evidence/);
assert.deepEqual(diditRenterOpenFailure(new Error('Didit did not confirm renter-actionable steps for another attempt. Contact the team for help.')), blockedRetry, 'older backend messages still offer the correct recovery');
const retrySignIn = diditRenterOpenFailure(new ConvexError({code:'DIDIT_RETRY_SIGN_IN'}));
assert.match(retrySignIn.message, /Sign in to the account used/);
assert.equal(retrySignIn.retryable, false);
assert.equal(retrySignIn.next, 'sign_in');
const protectedSourceError = diditRenterOpenFailure(new Error('This verification protects linked rentals. Contact the team before replacing its session.'));
assert.equal(protectedSourceError.retryable,false,'a protected historical source cannot be fixed by repeatedly retrying');
assert.match(protectedSourceError.message,/linked to another rental.*contact the team/i,'the renter receives actionable guidance rather than a generic provider failure');
const uncertainSessionError = diditRenterOpenFailure(new Error('Your verification is being checked by the team. Please contact us in your rental conversation if you need help.'));
assert.equal(uncertainSessionError.retryable,true,'a renter can check again after automatic provider recovery without waiting for a status change');
assert.match(uncertainSessionError.message,/being checked.*contact the team/i,'uncertain creation is distinguished from a failed upload');
for (const providerMessage of ['Your verification link is being checked. Please do not start another.','Another verification may be in progress. Please try again shortly.']) {
  const pending=diditRenterOpenFailure(new Error(providerMessage));
  assert.equal(pending.message,uncertainSessionError.message,'the dispatched-creation lock is presented as pending, not as an upload failure');
  assert.equal(pending.retryable,true,'checking the existing recovery state remains possible');
}
const unknownError = diditRenterOpenFailure(new Error('Sensitive provider response: raw token and document result'));
const unreadable = diditRenterOpenFailure(new Error('Uncaught Error: Didit returned an unreadable verification result. Refresh the case or contact the team.'));
assert.equal(unreadable.next, 'check_status', 'an unreadable provider result checks existing status before opening another session');
assert.equal(unreadable.retryable, false, 'a malformed provider response cannot initiate a fresh check');
assert.match(unreadable.message, /check verification status/i);
assert.match(unknownError.message, /No new payment was taken/);
assert.equal(unknownError.message.includes('raw token'), false, 'unknown provider details stay hidden from renters');
assert.equal(unknownError.retryable, true, 'unknown transient failures offer a safe retry');

const styles = fs.readFileSync(path.join(__dirname, '../src/components/IdVerify.module.css'), 'utf8');
const component = fs.readFileSync(path.join(__dirname, '../src/components/IdVerify.tsx'), 'utf8');
assert.match(styles, /\.frame\s*\{[^}]*height:\s*700px;/s, 'desktop keeps the existing 700px frame height');
assert.match(styles, /@media\s*\(max-width:\s*540px\)[\s\S]*?\.frameShell\s*\{[^}]*position:\s*fixed;/);
assert.match(styles, /@media\s*\(max-width:\s*540px\)[\s\S]*?\.mobileBar\s*\{[^}]*display:\s*flex;/);
assert.match(styles, /@media\s*\(max-width:\s*540px\)[\s\S]*?\.frameShell\s*\{[^}]*height:\s*100vh;\s*height:\s*100dvh;/s, 'phone shell follows the full dynamic viewport');
assert.match(styles, /@media\s*\(max-width:\s*540px\)[\s\S]*?\.frameShell\s*\{[^}]*grid-template-rows:\s*auto minmax\(0, 1fr\)/);
assert.match(styles, /\.backButton,\s*\.mobileStandaloneLink\s*\{[^}]*min-height:\s*44px;/);
assert.match(component, /allow="camera; microphone; geolocation; clipboard-write; fullscreen; autoplay; encrypted-media; digital-credentials-get"/, 'iframe delegates all capabilities documented by Didit');
assert.match(component, /onClick=\{closeFrame\}[^>]*>Back to rental<\/button>/);
assert.match(component, /catch \(error\) \{\s*if \(isCurrentRequest\(\)\) \{\s*const failure = diditRenterOpenFailure\(error\)/, 'safe current-session server causes are shown while stale errors are ignored');
assert.match(component, /!reused && failure\?\.retryable !== false/, 'terminal errors remove the impossible retry button');
assert.match(component, /waitingForBookingId/, 'a paid booking linked to an in-progress same-account check shows a waiting state');
assert.match(component, /Open that rental’s verification/, 'the renter can open the exact booking that owns the active Didit session');

console.log('PASS Didit embed: mobile presentation URL, trusted responsive-layout messages and bounded iframe sizing.');
