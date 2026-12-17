const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const esbuild = require("esbuild");

const browserSource = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", browserSource.slice(0, browserSource.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function until(page, expression, description) {
  for (let attempt = 0; attempt < 75; attempt++) {
    if (await page.evaluate(expression)) return;
    await wait(50);
  }
  assert.fail(description);
}

(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-account-session-tabs-"));
  const entry = `
    import React from "react";
    import {createRoot} from "react-dom/client";
    import {AccountProvider, useAccount} from "./src/components/account/AccountProvider";
    import AccountSetup from "./src/app/account/setup/page";
    import AccountAccess from "./src/app/account/access/page";
    window.scopeChanges = 0;
    window.addEventListener("dbc:chat-scope-changing", () => window.scopeChanges++);
    function Probe() {
      window.account = useAccount();
      return <output>{window.account.loading ? "loading" : window.account.me?.email ?? "signed out"}</output>;
    }
    createRoot(document.getElementById("root")).render(<AccountProvider><Probe />{location.pathname==="/account/setup" && <AccountSetup />}{location.pathname==="/account/access" && <AccountAccess />}</AccountProvider>);
  `;
  const mocks = {
    "convex/react": `
      export const useQuery = (ref, args) => {
        if (ref !== "accounts.me" || args === "skip") return undefined;
        window.profileArgs=args;
        if (args.token === "profile-read-fails" && !args.readAttempt) throw Error("Synthetic account profile query error");
        if (args.token === "profile-read-hangs" && !args.readAttempt) return undefined;
        if (args.token === "expired-profile-session") return null;
        return {email: args.token + "@fixture.invalid", idVerified: false, referralCode: "fixture"};
      };
      export const useQueries = requests => Object.fromEntries(Object.entries(requests).map(([key,{query,args}]) => {
        try { return [key,useQuery(query,args)] } catch (error) { return [key,error] }
      }));
      export const useMutation = ref => async args => {
        if (ref === "accounts.signOut") await new Promise(resolve => {
          window.signingOutToken = args.token;
          window.finishSignOut = resolve;
        });
      };
      export const useAction = ref => async args => {
        if (ref === "accountAccess.exchange") return await new Promise(resolve => {
          window.finishEmailAccess = () => resolve({token:"a".repeat(64),bookingId:"earlier-booking"});
        });
        if (ref === "accountCodes.request") return {challenge:"fixture",returnBookingId:"booking-fixture"};
        if (ref === "accountCodes.verify") return {setupToken:"fixture-setup"};
        if (ref === "accountCodes.complete") return await new Promise(resolve => {
          window.finishPasswordSetup = () => resolve({token:"renter-from-password-reset"});
        });
        if (ref === "googleAuth.signInWithGoogle") {
          return await new Promise(resolve => { window.finishGoogleSignIn = () => resolve({token: "renter-google"}); });
        }
        if (ref === "accounts.signIn" && (args.email === "stalled@fixture.invalid" || args.email === "slower@fixture.invalid")) {
          return await new Promise(resolve => { window.finishOldSignIn = () => resolve({token: "renter-old"}); });
        }
        return {token: "renter-signed-in"};
      };
    `,
    "@cvx/_generated/api": `export const api = new Proxy({}, {get: (_, group) => new Proxy({}, {get: (_, name) => group + "." + name})});`,
    "./LoyaltyCelebration": `export const LoyaltyCelebration = () => null;`,
    "./PendingCheckoutPhoto": `export const PendingCheckoutPhoto = () => null;`,
    "./PrivatePortraitOnboarding": `export const PrivatePortraitOnboarding = () => null;`,
    "@/components/SiteHeader": `export const SiteHeader = () => null;`,
    "next/link": `import React from "react";export default function Link(props){return React.createElement("a",props)}`,
  };
  const bundle = await esbuild.build({
    stdin: { contents: entry, resolveDir: process.cwd(), loader: "tsx" }, bundle: true,
    write: false, platform: "browser", format: "iife", jsx: "automatic",
    plugins: [{ name: "fixture", setup(build) {
      build.onResolve({ filter: /^(convex\/react|next\/link|@\/components\/SiteHeader|@cvx\/_generated\/api|\.\/(LoyaltyCelebration|PendingCheckoutPhoto|PrivatePortraitOnboarding))$/ },
        args => ({ path: args.path, namespace: "fixture" }));
      build.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: mocks[args.path], resolveDir: process.cwd() }));
    } }],
  });
  const server = http.createServer((request, response) => {
    if (request.url === "/fixture.js") {
      response.setHeader("Content-Type", "application/javascript");
      response.end(bundle.outputFiles[0].text);
      return;
    }
    response.end('<!doctype html><div id="root"></div><script src="/fixture.js"></script>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const chromePath = process.env.DBC_CHROME_PATH ||
    (fs.existsSync("/opt/google/chrome/chrome") ? "/opt/google/chrome/chrome" : "google-chrome");
  const chrome = spawn(chromePath, [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0",
    `--user-data-dir=${directory}/chrome`,
  ], { stdio: "ignore" });
  const pages = [];
  try {
    let port;
    for (let attempt = 0; attempt < 100; attempt++) {
      try { port = fs.readFileSync(`${directory}/chrome/DevToolsActivePort`, "utf8").split("\n")[0]; break; }
      catch { await wait(50); }
    }
    assert.ok(port, "Local Chrome starts");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    const url = `http://127.0.0.1:${server.address().port}/`;
    const first = await connect(url);
    pages.push(first);
    const second = await connect(url);
    pages.push(second);
    for (const page of pages) await until(page, "!!window.account && !window.account.loading", "Account provider mounts");
    await first.evaluate('account.acceptSession("profile-read-fails")');
    await until(first, `account.profileReadFailed === true && account.loading`, "A failed account profile read exposes recovery without assuming guest checkout");
    assert.equal(await first.evaluate('localStorage.getItem("dbc_acct")'), 'profile-read-fails', 'A transport error keeps the existing session');
    await first.evaluate('account.retryProfileRead()');
    await until(first, `account.me?.email === 'profile-read-fails@fixture.invalid'`, "Retry reloads the same signed-in profile");
    assert.equal(await first.evaluate('window.profileArgs.token'), 'profile-read-fails');
    await first.evaluate(`{const original=window.setTimeout;window.setTimeout=(run,delay,...args)=>original(run,delay===15000?100:delay,...args);account.acceptSession("profile-read-hangs");}`);
    await until(first, `account.profileReadFailed === true && account.loading`, "A hung account read exposes the same recovery after its deadline");
    assert.equal(await first.evaluate('window.profileArgs.readAttempt'), undefined, 'Changing sessions does not reuse an old profile retry');
    await first.evaluate('account.retryProfileRead()');
    await until(first, `account.me?.email === 'profile-read-hangs@fixture.invalid'`, "A stalled read retries the current account");
    await first.evaluate('account.acceptSession("expired-profile-session")');
    await until(first, `account.token === null && !account.loading`, "A definitive invalid session is still cleared");
    await first.evaluate('account.acceptSession("renter-a")');
    await until(second, 'account.token === "renter-a"', "Signing in updates the other tab");
    await second.evaluate('void account.signOut().then(result => window.didSignOut = result)');
    await until(second, 'window.signingOutToken === "renter-a"', "Sign-out is waiting for its own session");
    await first.evaluate('account.acceptSession("renter-b")');
    await until(second, 'account.me?.email === "renter-b@fixture.invalid"', "The old tab switches identity");
    await second.evaluate('window.finishSignOut()');
    await until(second, 'window.didSignOut === false', "A late sign-out tells the caller not to redirect");
    await wait(100);
    for (const page of pages) {
      assert.equal(await page.evaluate("account.token"), "renter-b", "Late sign-out leaves the new account signed in");
      assert.equal(await page.evaluate('localStorage.getItem("dbc_acct")'), "renter-b");
      assert.ok(await page.evaluate("window.scopeChanges >= 2"), "Each sign-in transition invalidates the displayed chat scope");
    }
    await first.evaluate("void account.signOut().then(result => window.didSignOut = result)");
    await until(first, 'window.signingOutToken === "renter-b"', "Current account revocation starts");
    await first.evaluate("window.finishSignOut()");
    await until(second, "account.token === null && account.me === null", "Current account sign-out clears the other tab");
    assert.equal(await first.evaluate("window.didSignOut"), true, "Current session sign-out can continue to sign-in");
    await first.evaluate(`const original=window.setTimeout;
      window.originalSignInTimeout=original;
      window.setTimeout=(run,delay,...args)=>original(run,delay===45000?100:delay,...args);
      void account.signIn('stalled@fixture.invalid','fixture password').catch(error=>{window.signInError=error.message});`);
    await until(first, `typeof window.finishOldSignIn === 'function'`, 'Password sign-in started');
    await until(first, `!!window.signInError`, 'A stalled password sign-in returns control');
    assert.match(await first.evaluate('window.signInError'), /sign-in.*didn’t respond/i);
    await first.evaluate(`void account.signIn('fresh@fixture.invalid','fixture password')`);
    await until(second, `account.token === 'renter-signed-in'`, 'A retry establishes the new account');
    await first.evaluate(`window.finishOldSignIn()`);
    await wait(100);
    for (const page of pages) assert.equal(await page.evaluate('account.token'),'renter-signed-in','A late response cannot replace a newer session');
    await first.evaluate(`window.setTimeout=window.originalSignInTimeout;delete window.finishOldSignIn;void account.signIn('slower@fixture.invalid','fixture password').catch(()=>{})`);
    await until(first, `typeof window.finishOldSignIn === 'function'`, 'The old tab has a request in flight');
    await second.evaluate(`account.acceptSession('renter-from-new-link')`);
    await until(first, `account.token === 'renter-from-new-link'`, 'The old tab sees the new link session');
    await first.evaluate(`window.finishOldSignIn()`);
    await wait(100);
    for (const page of pages) assert.equal(await page.evaluate('account.token'),'renter-from-new-link','A password sign-in finishing before timeout cannot undo a new session opened in another tab');
    await first.evaluate(`delete window.finishOldSignIn;void account.signIn('slower@fixture.invalid','fixture password').catch(()=>{})`);
    await until(first, `typeof window.finishOldSignIn === 'function'`, 'The old tab starts another password request');
    await first.evaluate(`void account.signOut()`);
    await until(first, `window.signingOutToken === 'renter-from-new-link'`, 'The current account starts signing out');
    await first.evaluate(`window.finishOldSignIn();window.finishSignOut()`);
    await until(second, 'account.token === null', 'Password completion cannot undo a pending sign-out');
    await first.evaluate(`void account.signInWithGoogle('synthetic credential').catch(()=>{})`);
    await until(first, `typeof window.finishGoogleSignIn === 'function'`, 'The old tab starts Google sign-in');
    await second.evaluate(`account.acceptSession('renter-from-new-link')`);
    await until(first, `account.token === 'renter-from-new-link'`, 'The old tab sees the new link session while Google is pending');
    await first.evaluate(`window.finishGoogleSignIn()`);
    await wait(100);
    for (const page of pages) assert.equal(await page.evaluate('account.token'),'renter-from-new-link','Google sign-in cannot undo a new session opened in another tab');
    await first.cmd("Page.navigate", {url: url + "account/setup?purpose=reset&rental=booking-fixture&next=verification"});
    await until(first, `!!document.querySelector('[aria-label="Email"]') && account.token === "renter-from-new-link"`, "Password reset mounts with the existing session");
    const fillAndSubmit = fields => first.evaluate(`(() => {
      for (const [label, value] of Object.entries(${JSON.stringify(fields)})) {
        const input = document.querySelector('[aria-label="' + label + '"]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
        input.dispatchEvent(new Event('input',{bubbles:true}));
      }
      document.querySelector('form').requestSubmit();
    })()`);
    await fillAndSubmit({Email:"renter@fixture.invalid"});
    await until(first, `!!document.querySelector('[aria-label="One-time code"]')`, "The reset code is requested");
    await fillAndSubmit({"One-time code":"123456"});
    await until(first, `!!document.querySelector('[aria-label="New password"]')`, "The password fields appear after code verification");
    await fillAndSubmit({"New password":"synthetic password","Confirm password":"synthetic password"});
    await until(first, `typeof window.finishPasswordSetup === "function"`, "The reset request is waiting");
    await second.evaluate(`account.acceptSession("renter-newer-verification")`);
    await until(first, `account.token === "renter-newer-verification"`, "The newer verification session reaches the reset tab");
    await first.evaluate(`window.finishPasswordSetup()`);
    await wait(150);
    for (const page of pages) assert.equal(await page.evaluate('localStorage.getItem("dbc_acct")'),"renter-newer-verification","A delayed password reset cannot replace a newer verification session");
    assert.equal(await first.evaluate("location.pathname"),"/account/setup","Superseded reset must not redirect to its old rental");
    assert.equal(await first.evaluate(`[...document.querySelectorAll('a[href="/account"]')].some(link=>link.textContent==='Open my account')`),true,"The interrupted reset offers a route to the current account");
    await first.cmd("Page.navigate", {url: url + "account/access?next=verification#" + "b".repeat(43)});
    await until(first, `typeof window.finishEmailAccess === "function" && account.token === "renter-newer-verification"`, "The older verification email is exchanging its link");
    await second.evaluate(`account.acceptSession("renter-latest-sign-in")`);
    await until(first, `account.token === "renter-latest-sign-in"`, "A later sign-in is installed while the email link is pending");
    await first.evaluate(`window.finishEmailAccess()`);
    await wait(150);
    for (const page of pages) assert.equal(await page.evaluate('localStorage.getItem("dbc_acct")'),"renter-latest-sign-in","A delayed verification email response cannot replace a newer session");
    assert.equal(await first.evaluate("location.pathname"),"/account/access","The superseded email link cannot navigate to its older rental");
    assert.equal(await first.evaluate(`[...document.querySelectorAll('a[href="/account"]')].some(link=>link.textContent==='Open my account')`),true,"The interrupted email shows how to continue with the current account");
    console.log("PASS renter account session sync, delayed sign-out fencing, and chat-scope reset in two Chrome tabs.");
  } finally {
    for (const page of pages) page.close();
    if (chrome.exitCode === null) {
      const exited = new Promise(resolve => chrome.once("close", resolve));
      chrome.kill();
      await exited;
    }
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
