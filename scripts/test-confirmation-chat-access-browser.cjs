const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const esbuild = require('esbuild');
const h = require('./lib/rentalTestHarness.cjs');
const root = path.resolve(__dirname, '..');
const helper = fs.readFileSync(path.join(root, 'scripts/test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', helper.slice(0, helper.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const fixtureHost = 'https://guest-recovery.example.invalid';
process.env.APP_URL = fixtureHost;

const now = Date.now();
const email = 'renter@example.invalid';
h.put('normalized_account_email_migrations',{key:'accounts-v1',complete:true});
const account = h.put('accounts', {email, normalizedEmail: email, emailVerifiedAt: now - 1000, name: 'Fixture Renter'});
const foreign = h.put('accounts', {email: 'foreign@example.invalid', normalizedEmail: 'foreign@example.invalid', emailVerifiedAt: now - 1000});
const guest = h.put('bookings', {
  accountId: account._id, accountAccessRequired: true, guestEmail: email,
  checkoutRecipientEmail: email, paidCheckoutRecipientEmail: email, checkoutPaidAt: now - 1000,
  stripeCheckoutSessionId: 'cs_test_guest', stripePaymentIntentId: 'pi_guest',
  checkoutExpectedAmountPence: 10000, checkoutPaymentAmountPence: 10000,
  checkoutPaymentStatus: 'paid', checkoutPaymentCurrency: 'GBP', status: 'confirmed',
});
const otherRental = h.put('bookings', { accountId: foreign._id, guestEmail: foreign.email, status: 'confirmed' });
const verifiableRental = h.put('bookings', {
  ...guest, _id: 'paid-pending-verification-fixture', status: 'pending_verification', verificationProvider: 'didit',
  accountAccessEmailVerifiedAt: now - 1000,
  lineItems: [{ start: Math.ceil(now / 86400000) * 86400000 + 86400000, pickupTime: '10:00' }],
});
const expiredVerificationSecret = 'V'.repeat(43);
const expiredVerificationLink = h.put('account_access_links', {
  accountId: account._id, bookingId: verifiableRental._id,
  secretHash: createHash('sha256').update(expiredVerificationSecret).digest('hex'),
  expiresAt: now - 1000, createdAt: now - 3601000,
});
// Recent signed-in bookings and guest bookings that already have proof must
// not exhaust the scan before the older, still-recoverable guest booking.
for (let index = 0; index < 60; index += 1) {
  h.put('bookings', {
    accountId: account._id, guestEmail: email, status: 'returned', _creationTime: now + index,
    ...(index % 2 === 0 ? { accountAccessRequired: true, accountAccessEmailVerifiedAt: now } : {}),
  });
}
h.put('sessions', { accountId: account._id, token: 'fixture-token', expiresAt: now + 600000 });
let mail;
h.setMock('./lib/mailer', {
  sendMailWithOutcome: async (_ctx, envelope) => {
    mail = envelope;
    return { sent: true, provider: 'resend' };
  },
});
const claims = h.load('convex/accountClaims.ts');
const access = h.load('convex/accountAccess.ts');
const {accountForToken, ownedBooking} = h.load('convex/lib/rentalChat.ts');
const context = {db: h.db, scheduler: {runAfter: async () => {}}};
context.runMutation = (ref, args) => {
  assert.match(ref, /^accountClaims\.(prepareGuestRecovery|preparePendingVerification|exchange)$/);
  return claims[ref.split('.')[1]].handler(context, args);
};
context.runQuery = (ref, args) => {
  assert.equal(ref, 'accountClaims.guestRecoveryDeliveryEligible');
  return claims.guestRecoveryDeliveryEligible.handler(context, args);
};

(async () => {
  const bundle = await esbuild.build({
    stdin: {contents: `import React from 'react';import {createRoot} from 'react-dom/client';import AccountAccess from './src/app/account/access/page';import {GuestRentalRecovery} from './src/components/account/GuestRentalRecovery';const root=createRoot(document.getElementById('root'));root.render(location.pathname==='/account/access'?<AccountAccess/>:<GuestRentalRecovery token="fixture-token"/>);`, resolveDir: root, loader: 'jsx'},
    bundle: true, write: false, plugins: [{name: 'fixture', setup(build) {
      build.onResolve({filter: /^(convex\/react|@cvx\/_generated\/api|@\/components\/account\/AccountProvider|next\/link)$/}, args => ({path: args.path, namespace: 'fixture'}));
      build.onLoad({filter: /.*/, namespace: 'fixture'}, args => ({loader: 'jsx', resolveDir: root, contents: {
        'convex/react': `export function useQueries(){return{current:window.pending}} export function useAction(ref){return async args=>{if(window.delayAction===ref){window.fixtureCalls=(window.fixtureCalls||0)+1;return new Promise(resolve=>{window.resolveAction=resolve;(window.linkReplies??=[]).push(resolve)})}if(args.secret)sessionStorage.setItem('exchanged',args.secret);const response=await fetch('/fixture/'+ref,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(args)});const result=await response.json();if(!response.ok)throw result;return result;}}`,
        '@cvx/_generated/api': `export const api={accountClaims:{pendingGuestRecoveries:'pendingGuestRecoveries'},accountAccess:{exchange:'exchange',requestGuestRecovery:'requestGuestRecovery'}}`,
        '@/components/account/AccountProvider': `import {withActionDeadline} from './src/lib/withActionDeadline';export function useAccount(){return{finishSignIn:async (authenticate,timeout,isCurrent)=>{const result=await withActionDeadline(authenticate(),timeout);if(!isCurrent())return null;sessionStorage.setItem('accepted',result.token);return result}}}`,
        'next/link': `import React from 'react';export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}`,
      }[args.path]}));
    }}],
  });
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, fixtureHost);
    if (url.pathname === '/bundle.js') {
      res.setHeader('content-type', 'application/javascript');
      return res.end(bundle.outputFiles[0].text);
    }
    if (req.method === 'POST' && ['/fixture/exchange', '/fixture/requestGuestRecovery', '/fixture/owned'].includes(url.pathname)) {
      res.setHeader('content-type', 'application/json');
      let body = '';
      for await (const chunk of req) body += chunk;
      const args = JSON.parse(body);
      try {
        const method = url.pathname.split('/').at(-1);
        if (method === 'owned') {
          const owner = await accountForToken(context, args.token);
          const booking = owner && await ownedBooking(context, owner, args.bookingId);
          return res.end(JSON.stringify({bookingId: booking?._id ?? null}));
        }
        // Independent legacy routing smoke cases have no booking-bound link.
        if (method === 'exchange' && args.secret === 'M'.repeat(43)) return res.end(JSON.stringify({token: 'b'.repeat(64)}));
        if (method === 'exchange' && args.secret === 'S'.repeat(43)) return res.end(JSON.stringify({token: 'a'.repeat(64)}));
        return res.end(JSON.stringify(await access[method].handler(context, args)));
      } catch (error) {
        res.statusCode = 400;
        return res.end(JSON.stringify({data: error.data}));
      }
    }
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (url.pathname !== '/account/access' && url.pathname !== '/fixture/recovery') return res.end('<main>Account destination</main>');
    const pending = url.pathname === '/fixture/recovery' ? await claims.pendingGuestRecoveries.handler(context,{token:'fixture-token'}) : [];
    res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script>window.pending=${JSON.stringify(pending)};if(location.search.includes('stall=1')){window.delayAction='exchange';const timeout=window.setTimeout;window.setTimeout=(callback,delay,...args)=>timeout(callback,delay===45000?100:delay,...args)}</script><script src="/bundle.js"></script>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-confirm-chat-'));
  const chromePath = process.env.CHROME_BIN || (fs.existsSync('/opt/google/chrome/chrome') ? '/opt/google/chrome/chrome' : 'google-chrome');
  const chrome = spawn(chromePath, ['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${directory}`], {stdio:'ignore'});
  let client;
  try {
    let port;
    for (let attempt = 0; attempt < 100; attempt++) {
      try { port = fs.readFileSync(path.join(directory, 'DevToolsActivePort'), 'utf8').split('\n')[0]; break; }
      catch { await wait(100); }
    }
    assert(port);
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    client = await connect();
    await client.cmd('Page.enable');
    async function until(expression) {
      for (let attempt = 0; attempt < 100; attempt++) {
        if (await client.evaluate(expression)) return;
        await wait(50);
      }
      assert.fail(`Browser condition did not settle: ${expression} | ${await client.evaluate('document.body.innerText')}`);
    }
    for (const [query, expected] of [['?next=chat&rental=synthetic-booking','?rental=synthetic-booking#chat'], ['?next=chat','?conversation=general#chat']]) {
      await client.cmd('Page.navigate', {url: `${origin}/account/access${query}#${'S'.repeat(43)}`});
      await until('location.pathname === "/account"');
      assert.equal(await client.evaluate('location.search+location.hash'), expected);
      assert.equal(await client.evaluate('sessionStorage.getItem("exchanged")'), 'S'.repeat(43));
      assert.equal(await client.evaluate('sessionStorage.getItem("accepted")'), 'a'.repeat(64));
      assert(!await client.evaluate('location.href.includes("synthetic-secret")'), 'private access secret does not persist in destination');
    }

    await client.cmd('Emulation.setDeviceMetricsOverride', {width: 320, height: 760, deviceScaleFactor: 1, mobile: true});
    await client.cmd('Page.navigate', {url: `${origin}/account/access?stall=1#${'T'.repeat(43)}`});
    await until(`document.querySelector('[role=status]')?.innerText.includes('couldn’t open')`);
    assert.equal(await client.evaluate('location.hash'), '');
    assert.equal(await client.evaluate('window.fixtureCalls'), 1);
    await client.evaluate(`window.resolveAction({token:'late-session',bookingId:'${guest._id}'})`);
    assert.equal(await client.evaluate('sessionStorage.getItem("accepted")'), 'a'.repeat(64), 'a response after the deadline cannot open a different session');

    await client.cmd('Page.navigate', {url: `${origin}/account/access?next=chat&purpose=guest-recovery&rental=${guest._id}#${'M'.repeat(43)}`});
    await until(`document.querySelector('[role=status]')?.innerText.includes('couldn’t confirm access to this rental')`);
    assert.equal(await client.evaluate('location.hash'), '');
    assert.equal(await client.evaluate('sessionStorage.getItem("accepted")'), 'a'.repeat(64), 'An incomplete booking receipt cannot replace the accepted session');

    await client.cmd('Page.navigate', {url: `${origin}/account/access?stall=1#${'X'.repeat(43)}`});
    await until('window.fixtureCalls===1');
    await client.evaluate(`(() => {
      history.replaceState(null,'','/account/access#'+'Y'.repeat(43));
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      history.replaceState(null,'','/account/access#'+'X'.repeat(43));
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      window.linkReplies[0]({token:'c'.repeat(64)});
    })()`);
    await until('window.fixtureCalls===3');
    assert.equal(await client.evaluate('location.pathname'), '/account/access', 'An earlier response for the same fragment cannot supersede the latest attempt');
    assert.equal(await client.evaluate('sessionStorage.getItem("accepted")'), 'a'.repeat(64));
    await client.evaluate(`window.linkReplies[2]({token:'d'.repeat(64)})`);
    await until('location.pathname === "/account"');
    assert.equal(await client.evaluate('sessionStorage.getItem("accepted")'), 'd'.repeat(64));

    await client.cmd('Page.navigate', {url: `${origin}/fixture/recovery`});
    await until(`document.querySelector('button')?.innerText === 'Email confirmation link'`);
    assert(!mail, 'showing the recovery prompt does not send anything');
    await client.evaluate(`document.querySelector('button').click()`);
    await until(`document.querySelector('[role=status]')?.innerText.includes('Check your email')`);
    assert.equal(mail.to, email);
    assert.equal(guest.accountAccessEmailVerifiedAt, undefined, 'sending the email grants no rental access');
    assert.match(mail.html, /expires in one hour and works once/);
    const mailedLink = new URL(mail.html.match(/href="([^"]*\/account\/access[^\"]*)"/)[1].replace(/&amp;/g, '&'));
    assert.equal(mailedLink.origin, fixtureHost);
    assert.equal(mailedLink.searchParams.get('rental'), guest._id);
    assert.equal(mailedLink.searchParams.get('purpose'), 'guest-recovery');
    const secret = mailedLink.hash.slice(1);
    assert.match(secret, /^[A-Za-z0-9_-]{43}$/);
    const forwarded = new URL(`${origin}${mailedLink.pathname}${mailedLink.search}${mailedLink.hash}`);
    forwarded.searchParams.set('rental', otherRental._id);
    await client.cmd('Page.navigate', {url: forwarded.href});
    await until('location.pathname === "/account"');
    assert.equal(await client.evaluate('location.search+location.hash'), `?rental=${encodeURIComponent(guest._id)}#chat`, 'a booking-bound link opens its attested rental even when a different rental is in the query');
    assert.equal(await client.evaluate('location.href.includes(sessionStorage.getItem("exchanged"))'), false);
    assert.ok(guest.accountAccessEmailVerifiedAt);
    for (const [bookingId, authorized] of [[guest._id, true], [otherRental._id, false]]) {
      const visible = await client.evaluate(`fetch('/fixture/owned',{method:'POST',body:JSON.stringify({token:sessionStorage.getItem('accepted'),bookingId:${JSON.stringify(bookingId)}})}).then(async response=>({ok:response.ok,...await response.json()}))`);
      assert.equal(visible.ok, authorized);
      if (authorized) assert.equal(visible.bookingId, bookingId);
    }
    await client.cmd('Page.navigate', {url: forwarded.href});
    await until(`document.querySelector('[role=status]')?.innerText.includes('expired or has already been used')`);
    assert.equal(await client.evaluate('location.hash'), '');
    assert.equal(await client.evaluate('document.querySelector("a").getAttribute("href")'), '/account#rentals');
    assert.deepEqual(await client.evaluate(`(() => {
      const link = [...document.querySelectorAll("main a")].find(link => link.textContent === "Contact support");
      return { href: link?.getAttribute("href"), clean: !location.search && !location.hash };
    })()`), { href: "/contact", clean: true }, 'An expired guest link offers support without forwarding the link or booking credentials');
    assert.deepEqual(await claims.pendingGuestRecoveries.handler(context, {token:'fixture-token'}), []);

    delete verifiableRental.accountAccessEmailVerifiedAt;
    const acceptedSession = await client.evaluate('sessionStorage.getItem("accepted")');
    await client.cmd('Page.navigate', {url: `${origin}/account/access?next=verification#${expiredVerificationSecret}`});
    await until(`document.querySelector('[role=status]')?.innerText.includes('expired or has already been used')`);
    assert.equal(await client.evaluate('location.hash'), '');
    assert.equal(await client.evaluate('document.querySelector("a").getAttribute("href")'),
      `/account?rental=${verifiableRental._id}&next=verification`, 'An expired original verification link keeps its exact rental for sign-in recovery');
    assert.equal(await client.evaluate('document.querySelectorAll(\'a[href="/account#rentals"]\').length'), 1,
      'Signed-in renters can also go to My rentals and request a rental-specific confirmation');
    assert.equal(expiredVerificationLink.usedAt, undefined, 'An expiry route hint cannot consume the old link');
    assert.equal(verifiableRental.accountAccessEmailVerifiedAt, undefined, 'The expired link cannot prove booking ownership');
    assert.equal(await client.evaluate('sessionStorage.getItem("accepted")'), acceptedSession, 'An expired bearer does not create a session');
    await client.evaluate('document.querySelector("a").click()');
    await until('location.pathname === "/account"');
    assert.equal(await client.evaluate('location.search'), `?rental=${verifiableRental._id}&next=verification`);
    verifiableRental.accountId = undefined;
    await client.cmd('Page.navigate', {url: `${origin}/account/access?next=verification#${expiredVerificationSecret}`});
    await until(`document.querySelector('[role=status]')?.innerText.includes('expired or has already been used')`);
    assert.equal(await client.evaluate('document.querySelector("a").getAttribute("href")'),`/account?rental=${verifiableRental._id}&next=verification`,
      'A unique verified email can recover the exact routing of an unlinked, paid guest rental');
    assert.equal(verifiableRental.accountId,undefined,'The expired link does not link a guest rental');
    assert.equal(await client.evaluate('sessionStorage.getItem("accepted")'),acceptedSession);
    const duplicate=h.put('accounts',{email,normalizedEmail:email,emailVerifiedAt:now});
    await client.cmd('Page.navigate', {url: `${origin}/account/access?next=verification#${expiredVerificationSecret}`});
    await until(`document.querySelector('[role=status]')?.innerText.includes('expired or has already been used')`);
    assert.equal(await client.evaluate('document.querySelector("a").getAttribute("href")'),'/account#rentals',
      'An ambiguous email cannot resolve an unlinked rental hint');
    await h.db.delete(duplicate._id);
    verifiableRental.accountId = account._id;

    const usedVerificationSecret = 'U'.repeat(43);
    const usedHash = createHash('sha256').update(usedVerificationSecret).digest('hex');
    assert.deepEqual(await claims.preparePendingVerification.handler(context, {bookingId:verifiableRental._id,secretHash:usedHash}),{email});
    const usedVerificationLink = h.tables.get('account_access_links').find(link=>link.secretHash===usedHash);
    const usedUrl = `${origin}/account/access?next=verification#${usedVerificationSecret}`;
    await client.cmd('Page.navigate', {url: usedUrl});
    await until(`location.pathname === '/account/verification/${verifiableRental._id}'`);
    const usedSession = await client.evaluate('sessionStorage.getItem("accepted")');
    const usedAt = usedVerificationLink.usedAt;
    assert(usedAt, "The original verification email was actually redeemed");
    const sessionsAfterFirstUse = h.tables.get('sessions').length;
    await client.cmd('Page.navigate', {url: usedUrl});
    await until(`document.querySelector('[role=status]')?.innerText.includes('expired or has already been used')`);
    assert.equal(await client.evaluate('document.querySelector("a").getAttribute("href")'),`/account?rental=${verifiableRental._id}&next=verification`,
      'A recently used original verification link preserves the exact rental for sign-in');
    assert.equal(await client.evaluate('sessionStorage.getItem("accepted")'), usedSession);
    assert.equal(h.tables.get('sessions').length,sessionsAfterFirstUse,'Replaying the bearer cannot issue a second session');
    assert.equal(usedVerificationLink.usedAt,usedAt);
    usedVerificationLink.usedAt = usedAt - 24 * 60 * 60_000;
    await client.cmd('Page.navigate', {url: usedUrl});
    await until(`document.querySelector('[role=status]')?.innerText.includes('expired or has already been used')`);
    assert.equal(await client.evaluate('document.querySelector("a").getAttribute("href")'),'/account#rentals','A previously redeemed link stops carrying a routing hint after a day');

    usedVerificationLink.usedAt = usedAt;
    await h.db.patch(verifiableRental._id, { noHandoverClosureFence: { decisionId: 'fixture-closure' } });
    await client.cmd('Page.navigate', {url: usedUrl});
    await until(`document.querySelector('[role=status]')?.innerText.includes('expired or has already been used')`);
    assert.equal(await client.evaluate('document.querySelector("a").getAttribute("href")'),'/account#rentals','A closure in progress removes the verification routing hint');
    await h.db.patch(verifiableRental._id, { noHandoverClosureFence: undefined });
    verifiableRental.accountId = foreign._id;
    await client.cmd('Page.navigate', {url: `${origin}/account/access?next=verification#${expiredVerificationSecret}`});
    await until(`document.querySelector('[role=status]')?.innerText.includes('expired or has already been used')`);
    assert.equal(await client.evaluate('document.querySelector("a").getAttribute("href")'), '/account#rentals',
      'An earlier bearer cannot identify a rental rebound to a different owner');
    console.log('PASS guest access browser: actual recovery request, one-use exchange, expired verification routing and rental ownership. No external sends.');
  } finally {
    if (client) client.close();
    server.close();
    if (chrome.exitCode === null && chrome.signalCode === null) {
      const exited = new Promise(resolve => chrome.once('exit', resolve));
      chrome.kill('SIGTERM');
      await exited;
    }
    await fs.promises.rm(directory, {recursive:true, force:true, maxRetries:10, retryDelay:100});
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
