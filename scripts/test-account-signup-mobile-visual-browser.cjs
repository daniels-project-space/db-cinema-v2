const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const esbuild = require("esbuild");

const membershipSource = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", membershipSource.slice(0, membershipSource.indexOf("const { ConvexHttpClient")) + ";return connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const root = path.resolve(__dirname, "..");
const accountPageSource = fs.readFileSync(path.join(root, "src/app/account/page.tsx"), "utf8");
const contactPageSource = fs.readFileSync(path.join(root, "src/app/contact/page.tsx"), "utf8");
const accountSetupSource = fs.readFileSync(path.join(root, "src/app/account/setup/page.tsx"), "utf8");
assert.match(accountPageSource, /minLength=\{mode === "signup" \? 8 : undefined\}/, "New signup requires eight characters while sign-in preserves legacy passwords");
assert.match(accountPageSource, /<details data-testid="account-verification-retention"[\s\S]*?Verification &amp; file retention[\s\S]*?90 days/i, "Signup keeps the retention notice compact and expandable");
assert.match(accountPageSource, /Didit approval lasts 90 days if your details stay current[\s\S]*?Files stay during rentals and for 90 days after rental closure[\s\S]*?Open cases extend retention to 90 days after closure[\s\S]*?Restrictions do not extend it/i, "Expanded disclosure preserves the complete retention policy");
assert.doesNotMatch(accountPageSource, /restricted accounts'? files may stay indefinitely|verification files? (?:are|may be) retained indefinitely/i, "Signup must not promise indefinite verification-file retention for restricted accounts");
assert.match(accountPageSource, /placeholder="New password \(8\+ chars\)"[\s\S]*?minLength=\{8\}[\s\S]*?maxLength=\{256\}/, "Account security password UI matches the backend range");
assert.match(contactPageSource, /minLength=\{8\} maxLength=\{256\}/, "Contact-to-account signup uses the same password range");
assert.match(accountSetupSource, /minLength=\{8\} maxLength=\{256\}/, "Email setup and reset UI use the same password range");
const common = `
import {useEffect,useState} from 'react';
export const api=new Proxy({}, {get:(_,namespace)=>new Proxy({}, {get:(_,name)=>String(namespace)+'.'+String(name)})});
export const AccountCreditReceipts=()=>null,ReferralPanel=()=>null,EncoreCrest=()=>null,GearCard=()=>null,AccountFrame=({children})=><span>{children}</span>,AccountProfilePill=({children})=><span>{children}</span>,ChatAvatar=()=>null,RenterChat=()=>null,MembershipPlanCard=()=>null,AccentPicker=()=>null,CollectiveProfile=()=>null,CreatorProgramCard=()=>null,RenterNotificationBell=()=>null,GuestChatHandoff=()=>null,GuestRentalRecovery=()=>null,RenterOverview=()=>null,RentalCalendar=()=>null,ShootLists=()=>null,AvatarUpload=()=>null,ManagementShell=({children})=><div>{children}</div>,InvoiceLibrary=()=>null,PrivatePortraitPreference=()=>null,SiteHeader=()=> <header className="border-b border-white/10 bg-black px-4 py-3 text-sm">DB CINEMA <span className="ml-2 text-white/45">/ Account</span></header>;
export const AccountHubTabs=()=>null, hubFromSearch=()=>null, MyShootKits=()=>null, ProductionBillingFields=()=>null, RenterOnboardingCard=()=>null;
export function useCreditBalance(){return null}
export function accountFunnelTarget(){return {}}
export function useAccountFunnelReturn(){}
export const RebookLastKit=()=>null;
export const ManagementProfileMenuTrigger=({children})=><button type="button">{children}</button>;
export const useSearchParams=()=>new URLSearchParams(location.search);
export function useOptionalConvexQuery(){return {data:undefined,failed:false}}
export const formatGbp = value => new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'}).format(value);
export const REVIEW_PRIZE_GBP=100,tierByKey=()=>null,TIERS=[];
export const ACCOUNT_AUTH_MESSAGES={SIGNUP_TERMS_UPDATED:'The Terms and Conditions or Privacy Notice changed. Review the current versions and try again.',ACCOUNT_EXISTS:'An account with that email already exists. Sign in or use Forgot password.'}
export function accountSignInRecoveryCopy(delivery){return delivery==='unavailable'?'We couldn’t start sign-in email delivery just now. Nothing has been changed. Please try again later or contact the team.':'If an account uses this email, we’ll send a private sign-in link. Check your spam folder too. If it doesn’t arrive or has expired, contact the team before requesting another link.'}
export function accountAuthErrorMessage(error,fallback){return ACCOUNT_AUTH_MESSAGES[error?.data?.code]||fallback}
export function legalVersionForPolicy(){return window.__termsVersion||'current-terms-v1'}
export const CURRENT_PRIVACY_NOTICE_VERSION='current-privacy-v1';
export const useConvex=()=>({query:async()=>null});export function useQuery(ref,args){const[,refresh]=useState(0);useEffect(()=>{const update=()=>refresh(value=>value+1);window.addEventListener('synthetic-policy-change',update);return()=>window.removeEventListener('synthetic-policy-change',update)},[]);return args==='skip'?undefined:{}}
export function useAction(ref){return async args=>{window.__requestSignIn=(window.__requestSignIn||0)+1;window.__requestSignInArgs=args;if(window.__stallSignInLink) return new Promise(resolve=>window.__finishSignInLink=resolve);return {ok:true,delivery:'queued'}}}
export function useMutation(){return async()=>{}}
export function usePaginatedQuery(){return{status:'LoadingFirstPage',results:[]}}
export function useAccount(){return{loading:false,me:null,token:null,signUp:async()=>{window.__signupCalled=(window.__signupCalled||0)+1;if(window.__signupFailureCode){const e=new Error('synthetic signup failure');e.data={code:window.__signupFailureCode};throw e}if(window.__signupShouldFail)throw new Error('synthetic signup failure')},signIn:async()=>{window.__signinCalled=(window.__signinCalled||0)+1},signInWithGoogle:async credential=>{if(window.__googleFailureCode){const e=new Error('synthetic Google failure');e.data={code:window.__googleFailureCode};throw e}window.__googleCredential=credential},signOut:async()=>{},acceptSession(){},updateProfile:async()=>{},toggleFavorite:async()=>{}}}
export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}
`;
const googleSvg = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" fill="#3c6073"/><circle cx="40" cy="30" r="16" fill="#d9ad8b"/><path d="M10 80c4-24 16-34 30-34s26 10 30 34" fill="#171a20"/></svg>');

function pluginForAccountPage() {
  return { name: "account-page-fixtures", setup(build) {
    const realGoogleSignIn = path.join(root, "src/components/account/GoogleSignIn.tsx");
    build.onResolve({ filter: /^@\/components\/account\/GoogleSignIn$/ }, () => ({ path: realGoogleSignIn }));
    build.onResolve({ filter: /^@\/lib\/chatSwitchGuard$/ }, () => ({ path: path.join(root, "src/lib/chatSwitchGuard.ts") }));
    build.onResolve({ filter: /^@\/lib\/chatNotificationOffer$/ }, () => ({ path: path.join(root, "src/lib/chatNotificationOffer.ts") }));
    build.onResolve({ filter: /^@\/lib\/siteNavigation$/ }, () => ({ path: path.join(root, "src/lib/siteNavigation.ts") }));
    build.onResolve({ filter: /^@\/lib\/useChatReadTimeout$/ }, () => ({ path: path.join(root, "src/lib/useChatReadTimeout.ts") }));
    build.onResolve({ filter: /^@\/components\/account\/AccountProfileReadRecovery$/ }, () => ({ path: path.join(root, "src/components/account/AccountProfileReadRecovery.tsx") }));
    build.onResolve({ filter: /^\.\.\/\.\.\/\.\.\/shared\/accountAccess$/ }, () => ({ path: path.join(root, "shared/accountAccess.ts") }));
    build.onResolve({ filter: /^\.\/AccountProvider$/ }, () => ({ path: "account-provider", namespace: "fixture" }));
    build.onResolve({ filter: /^convex\/react$|^convex-helpers\/react$|^@cvx\/_generated\/api$/ }, () => ({ path: "shared-stub", namespace: "fixture" }));
    build.onResolve({ filter: /^next\/(?:link|navigation)$/ }, () => ({ path: "shared-stub", namespace: "fixture" }));
    build.onResolve({ filter: /^@\/.*|^\.\.\/\.\.\/\.\.\/shared\/.*|^\.\.\/\.\.\/shared\/.*$/ }, args => args.path === "@/components/account/GoogleSignIn" ? undefined : ({ path: "shared-stub", namespace: "fixture" }));
    build.onLoad({ filter: /^shared-stub$/, namespace: "fixture" }, () => ({ loader: "jsx", resolveDir: root, contents: common }));
    build.onLoad({ filter: /^account-provider$/, namespace: "fixture" }, () => ({ loader: "js", contents: `export function useAccount(){return{loading:false,me:null,token:null,signUp:async()=>{window.__signupCalled=(window.__signupCalled||0)+1;if(window.__signupFailureCode){const e=new Error('synthetic signup failure');e.data={code:window.__signupFailureCode};throw e}if(window.__signupShouldFail)throw new Error('synthetic signup failure')},signIn:async()=>{window.__signinCalled=(window.__signinCalled||0)+1},signInWithGoogle:async credential=>{if(window.__googleFailureCode){const e=new Error('synthetic Google failure');e.data={code:window.__googleFailureCode};throw e}window.__googleCredential=credential},signOut:async()=>{},acceptSession(){},updateProfile:async()=>{},toggleFavorite:async()=>{}}}` }));
  } };
}

function pluginForAvatar() {
  // Keep the mobile visual check fully offline; the backend test separately
  // verifies the exact Google photo URL that is stored and returned.
  const avatarCommon = `import {useEffect,useState} from 'react';export const api=new Proxy({}, {get:(_,namespace)=>new Proxy({}, {get:(_,name)=>String(namespace)+'.'+String(name)})});export const useMutation=()=>async()=>{};export const useAccount=()=>{const [url,setUrl]=useState(${JSON.stringify(googleSvg)});useEffect(()=>{const update=()=>setUrl(window.__avatarUrl);window.addEventListener('fixture-avatar',update);return()=>window.removeEventListener('fixture-avatar',update)},[]);return {token:'synthetic-token',me:{name:'Riley Chen',email:'riley@example.invalid',avatarUrl:url}}};`;
  return { name: "avatar-fixtures", setup(build) {
    build.onResolve({ filter: /^\.\/AccountProvider$|^@\/components\/account\/AccountProvider$/ }, () => ({ path: "avatar-stub", namespace: "fixture" }));
    build.onResolve({ filter: /^convex\/react$|^@cvx\/_generated\/api$/ }, () => ({ path: "avatar-stub", namespace: "fixture" }));
    build.onLoad({ filter: /^avatar-stub$/, namespace: "fixture" }, () => ({ loader: "js", resolveDir: root, contents: avatarCommon }));
  } };
}

function pluginForContactPage() {
  const mocks = `
import React,{useEffect,useState} from "react";
export const api={contact:{submit:"contact"},chat:{send:"chat"},settings:{get:"settings"}};
export function useQuery(_ref,args){
  const [,refresh]=useState(0);
  useEffect(()=>{const update=()=>refresh(n=>n+1);window.addEventListener("synthetic-policy-change",update);return()=>window.removeEventListener("synthetic-policy-change",update)},[]);
  return args==="skip"?undefined:{};
}
export const useMutation=kind=>async fields=>new Promise(resolve=>window.__contactRequests.push({kind,fields,resolve}));
export const useAccount=()=>({
  loading:false,
  me:location.search?{_id:"fixture-account",name:"Riley Chen",email:"riley@example.invalid"}:null,
  token:location.search?"fixture-token":null,
  signUp:(...args)=>new Promise((resolve,reject)=>window.__supportSignupRequests.push({args,resolve,reject})),
});
export const legalVersionForPolicy=()=>window.__termsVersion;
export const CURRENT_PRIVACY_NOTICE_VERSION="current-privacy-v1";
export const SiteHeader=()=>null,PageHero=()=>null,IconCheck=()=>null,IconClock=()=>null,IconPin=()=>null,IconSend=()=>null,IconArrowRight=()=>null,AskGaffer=()=>null,OpenGafferChat=()=>null;
export const useQueries=()=>({});
export const isAdminPath=()=>false;
export const readConsent=()=>null;
export const HOURS_WINDOWS=[],CONTACT_EMAIL="rental-support@example.invalid";
export const ChatErrorBoundary=({children})=>children;
export function trackGenerateLead(){window.__contactConfirmations++;}
export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>;}
`;
  return { name: "contact-page-fixtures", setup(build) {
    build.onResolve({ filter: /^(convex\/react|@cvx\/_generated\/api|next\/link|@\/components\/(account\/AccountProvider|SiteHeader|PageHero|icons|gaffer\/AskGaffer|gaffer\/OpenGafferChat|rentals\/ChatErrorBoundary)|@\/lib\/(site|analytics))$/ }, () => ({ path: "contact-stub", namespace: "fixture" }));
    build.onResolve({ filter: /shared\/legalVersioning$/ }, () => ({ path: "contact-stub", namespace: "fixture" }));
    build.onLoad({ filter: /^contact-stub$/, namespace: "fixture" }, () => ({ loader: "jsx", resolveDir: root, contents: mocks }));
  } };
}

async function build(entry, plugins, define = {}) {
  const result = await esbuild.build({ stdin: { contents: entry, resolveDir: root, loader: "tsx" }, bundle: true, write: false, outdir: "/fixture", platform: "browser", format: "iife", jsx: "automatic", define, plugins });
  return result.outputFiles.find(file => file.path.endsWith(".js")).text;
}

(async () => {
  const contactOnly = process.env.DBC_CONTACT_TIMEOUT_ONLY === "1";
  const accountJs = contactOnly ? await build(`import React from 'react';import{createRoot}from'react-dom/client';import ContactPage from './src/app/contact/page';createRoot(document.getElementById('root')).render(<ContactPage/>);`, [pluginForContactPage()], { "process.env": "{}" }) : await build(`import React from 'react';import{createRoot}from'react-dom/client';import AccountPage from './src/app/account/page';createRoot(document.getElementById('root')).render(<AccountPage/>);`, [pluginForAccountPage()], { "process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID": '"synthetic-client-id"' });
  const avatarJs = contactOnly ? "" : await build(`import React from 'react';import{createRoot}from'react-dom/client';import{AvatarUpload}from'./src/components/account/AvatarUpload';createRoot(document.getElementById('root')).render(<main><AvatarUpload/></main>);`, [pluginForAvatar()], { "process.env.NEXT_PUBLIC_CONVEX_SITE_URL":JSON.stringify(""),"process.env.NEXT_PUBLIC_CONVEX_URL": '"https://synthetic.convex.cloud"' });
  const globalCss = await require("postcss")([require("@tailwindcss/postcss")()]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") });
  let active = accountJs;
  const html = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><style>${globalCss.css}html,body,#root{min-height:100%;margin:0;background:#090909;color:#f6f4f0;font-family:Arial,sans-serif}button{cursor:pointer}input,button{font:inherit}main{padding:24px}</style><div id="root"></div><script>window.__termsVersion='current-terms-v1';window.__gsiWidths=[];window.google={accounts:{id:{initialize:config=>{window.__gsiConfig=config;window.__gsiInit=(window.__gsiInit||0)+1},renderButton:(host,opts)=>{window.__gsiWidths.push(opts.width);const frame=document.createElement('iframe');frame.title='Google Sign In';frame.style.width=opts.width+'px';frame.style.height='40px';frame.srcdoc='<style>body{margin:0;font:14px Arial,sans-serif}.btn{height:40px;width:100%;box-sizing:border-box;border-radius:20px;background:#fff;color:#3c4043;display:flex;align-items:center;justify-content:center;gap:9px}.g{font-weight:700;font-size:17px;color:#4285f4}</style><div class=btn><span class=g>G</span>Continue with Google</div>';host.appendChild(frame)}}}}</script><script src="/bundle.js"></script>`;
  const server = http.createServer((req, res) => { res.setHeader("cache-control", "no-store"); if (req.url === "/bundle.js") { res.setHeader("content-type", "text/javascript"); return res.end(active); } if (req.url === "/avatar.js") { res.setHeader("content-type", "text/javascript"); return res.end(avatarJs); } res.setHeader("content-type", "text/html"); res.end(html); });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-account-mobile-"));
  const chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: "/opt/google/chrome/chrome" })).chrome;
  let browser;
  try {
    let port;
    for (let attempt = 0; attempt < 100; attempt++) { try { port = global.__dbcLaunch0.port; break; } catch { await wait(100); } }
    assert(port, "Synthetic browser starts");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    browser = await connect(); await browser.cmd("Page.enable"); await browser.cmd("Runtime.enable");
    const errors = [];
    browser.on(event => {
      if (event.method !== "Runtime.exceptionThrown") return;
      const { exceptionDetails } = event.params;
      errors.push(exceptionDetails.exception?.description ?? exceptionDetails.text);
    });
    const until = async (expression, label) => { for (let i = 0; i < 100; i++) { if (await browser.evaluate(expression)) return; await wait(50); } throw new Error(`Timed out: ${label}${errors.length ? ` (${errors.join("; ")})` : ""}`); };
    if (contactOnly) {
      for (const [width, signedIn, outcome] of [[320, false, "retry"], [1440, true, "late"], [320, false, "edited"]]) {
        await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 1, mobile: width === 320 });
        await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/contact${signedIn ? "?account" : ""}` });
        await until(`!!document.querySelector('#c-msg')`, "contact form renders");
        await browser.evaluate(`(() => {
          window.__contactRequests=[]; window.__contactConfirmations=0;
          const schedule=window.setTimeout;
          window.setTimeout=(fn,ms,...args)=>schedule(fn,ms===45000?300:ms,...args);
          const set=window.__setContactField=(selector,value)=>{
            const field=document.querySelector(selector);
            Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value').set.call(field,value);
            field.dispatchEvent(new Event('input',{bubbles:true}));
          };
          if(!location.search){set('#c-name','Riley Chen');set('#c-email','riley@example.invalid');}
          set('#c-msg','Please check my rental.');
        })()`);
        const button = label => `[...document.querySelectorAll('button')].find(button=>button.textContent.trim()===${JSON.stringify(label)})`;
        const send = button("Send message"), retry = button("Retry message");
        await until(`(${send})?.disabled===false`, "contact form is valid");
        await browser.evaluate(`(() => {const button=${send};button.click();button.click();})()`);
        await until(`window.__contactRequests.length===1 && !!(${button("Sending…")})`, "the original request starts once");
        await until(`(${retry})?.disabled===false && !!document.querySelector('[role="alert"] a[href^="mailto:"]')`, "a lost response restores retry and email");
        assert.match(await browser.evaluate(`document.querySelector('[role="alert"]').textContent`),/received confirmation yet/);
        assert.equal(await browser.evaluate(`document.querySelector('#c-msg').value`),"Please check my rental.");
        const receipt = signedIn ? { messageId: "chat-original" } : { id: "contact-original" };
        assert.equal(await browser.evaluate(`window.__contactRequests[0].kind`), signedIn ? "chat" : "contact");
        if (outcome === "late") {
          await browser.evaluate(`window.__contactRequests[0].resolve(${JSON.stringify(receipt)})`);
          await until(`document.body.innerText.includes('Message received') && window.__contactConfirmations===1`, "the original receipt confirms without a retry");
          assert.equal(await browser.evaluate(`window.__contactRequests.length`),1);
          continue;
        }
        if (outcome === "edited") {
          await browser.evaluate(`window.__setContactField('#c-msg','Please change my rental time.');`);
          await until(`(${send})?.disabled===false`, "the edited draft is ready to send as a new message");
          await browser.evaluate(`window.__contactRequests[0].resolve(${JSON.stringify(receipt)})`);
          assert.equal(await browser.evaluate(`window.__contactConfirmations`),0);
          assert.equal(await browser.evaluate(`document.querySelector('#c-msg').value`),"Please change my rental time.");
          await browser.evaluate(`(${send}).click()`);
          await until(`window.__contactRequests.length===2`, "the edited message sends separately");
          assert.notEqual(await browser.evaluate(`window.__contactRequests[1].fields.requestId`),await browser.evaluate(`window.__contactRequests[0].fields.requestId`));
          assert.equal(await browser.evaluate(`window.__contactRequests[1].fields.message`),"Please change my rental time.");
          await browser.evaluate(`window.__contactRequests[1].resolve({id:"contact-edited"})`);
          await until(`document.body.innerText.includes('Message received') && window.__contactConfirmations===1`, "the edited message has its own receipt");
          continue;
        }
        await browser.evaluate(`(${retry}).click()`);
        await until(`window.__contactRequests.length===2`, "retry sends the original enquiry");
        const requests = await browser.evaluate(`window.__contactRequests.map(({kind,fields})=>({kind,fields}))`);
        assert.equal(requests[0].kind, signedIn ? "chat" : "contact");
        assert.match(requests[0].fields.requestId,/^[a-zA-Z0-9_-]{16,80}$/);
        assert.deepEqual(requests[0], requests[1]);
        await browser.evaluate(`window.__contactRequests[0].resolve(${JSON.stringify(receipt)})`);
        assert.equal(await browser.evaluate(`window.__contactConfirmations`),0);
        await browser.evaluate(`(() => {
          const oldSubmit=(${button("Sending…")});
          window.__contactRequests[1].resolve(${JSON.stringify({ ...receipt, duplicate: true })});
          queueMicrotask(()=>queueMicrotask(()=>{oldSubmit.disabled=false;oldSubmit.click();}));
        })()`);
        await until(`document.body.innerText.includes('Message received') && window.__contactConfirmations===1`, "the replay acknowledges the original message once");
        assert.equal(await browser.evaluate(`window.__contactRequests.length`),2,"a stale button click cannot submit again on success");
      }
      for (const width of [320, 1440]) {
        await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 1, mobile: width === 320 });
        await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/contact` });
        await until(`!!document.querySelector('#c-msg')`, "guest contact form renders");
        await browser.evaluate(`(() => {
          window.__contactRequests=[]; window.__supportSignupRequests=[]; window.__contactConfirmations=0;
          const schedule=window.setTimeout;
          window.setTimeout=(fn,ms,...args)=>schedule(fn,ms===45000?300:ms,...args);
          const set=window.__setContactField=(selector,value)=>{
            const field=document.querySelector(selector);
            Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value').set.call(field,value);
            field.dispatchEvent(new Event('input',{bubbles:true}));
          };
          set('#c-name','Riley Chen');set('#c-email','riley@example.invalid');set('#c-msg','Please check my rental.');
        })()`);
        await until(`[...document.querySelectorAll('button')].some(b=>b.textContent==='Send message'&&!b.disabled)`, "guest enquiry ready");
        await browser.evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent==='Send message').click()`);
        await until(`window.__contactRequests.length===1`, "guest enquiry sent");
        await browser.evaluate(`window.__contactRequests[0].resolve({id:"contact-signup"})`);
        await until(`document.body.innerText.includes('Message received')`, "guest enquiry confirmed");
        await browser.evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Create an account')).click()`);
        await until(`document.querySelector('form input[type="checkbox"]')?.disabled===false`, "current account terms loaded");
        await browser.evaluate(`window.__setContactField('#contact-account-password','synthetic-pass-123');
          document.querySelector('form input[type="checkbox"]').click()`);
        await until(`document.querySelector('form:has(#contact-account-password) button[type="submit"]')?.disabled===false`, "accepted terms enable signup");
        await browser.evaluate(`window.__termsVersion='updated-terms';window.dispatchEvent(new Event('synthetic-policy-change'))`);
        await until(`document.querySelector('form:has(#contact-account-password) button[type="submit"]')?.disabled===true && !document.querySelector('form input[type="checkbox"]').checked`, "new terms require a new acknowledgement");
        await browser.evaluate(`document.querySelector('form input[type="checkbox"]').click()`);
        await until(`document.querySelector('form:has(#contact-account-password) button[type="submit"]')?.disabled===false`, "reviewed new terms enable signup");
        await browser.evaluate(`const form=document.querySelector('form:has(#contact-account-password)');form.requestSubmit();form.requestSubmit()`);
        await until(`window.__supportSignupRequests.length===1`, "signup dispatch is synchronous and single");
        assert.deepEqual(await browser.evaluate(`window.__supportSignupRequests[0].args[5]`), { termsVersion: "updated-terms", privacyNoticeVersion: "current-privacy-v1" });
        const requestCount = width === 1440 ? 2 : 1;
        if (width === 1440) {
          await browser.evaluate(`window.__supportSignupRequests[0].reject(Object.assign(new Error('private upstream details'),{data:{code:'SIGNUP_TERMS_UPDATED'}}))`);
          await until(`document.querySelector('[role="alert"]')?.textContent.includes('Privacy Notice changed') && !document.querySelector('form input[type="checkbox"]').checked`, "a server terms rejection clears consent and permits a corrected attempt");
          assert.doesNotMatch(await browser.evaluate(`document.querySelector('[role="alert"]').textContent`),/private upstream details/);
          await browser.evaluate(`window.__termsVersion='newest-terms';window.dispatchEvent(new Event('synthetic-policy-change'))`);
          await until(`!!document.querySelector('form a[href*="newest-terms"]')`, "the new agreement is linked");
          await browser.evaluate(`document.querySelector('form input[type="checkbox"]').click()`);
          await until(`document.querySelector('form:has(#contact-account-password) button[type="submit"]')?.disabled===false`, "consent enables the corrected signup");
          await browser.evaluate(`document.querySelector('form:has(#contact-account-password)').requestSubmit()`);
          await until(`window.__supportSignupRequests.length===2`, "one corrected signup follows the server rejection");
          assert.equal(await browser.evaluate(`window.__supportSignupRequests[1].args[5].termsVersion`),"newest-terms");
        }
        await until(`document.body.innerText.includes('couldn’t confirm account setup')`, "stalled signup offers sign-in recovery");
        assert.match(await browser.evaluate(`document.body.innerText`),/Message received/);
        assert.equal(await browser.evaluate(`!!document.querySelector('#contact-account-password')`),false,"a write of uncertain outcome cannot replay");
        assert.equal(await browser.evaluate(`document.querySelector('a[href="/account?conversation=general#chat"]')?.textContent.trim()`),"Sign in or request an email link →");
        await browser.evaluate(`window.__supportSignupRequests[${requestCount - 1}].resolve()`);
        await until(`document.body.innerText.includes('for your confirmation link')`, "original late account receipt replaces uncertain guidance");
        assert.equal(await browser.evaluate(`window.__supportSignupRequests.length`),requestCount);
      }
      console.log("PASS contact reply recovery at 320px and 1440px with guest and signed-in request replay.");
      console.log("PASS contact signup at 320px and 1440px with current terms, single dispatch, stalled recovery and late confirmation.");
      return;
    }
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}` });
    await until(`!!document.querySelector('input[aria-label="Email"]')`, "sign-in form renders");
    assert.equal(await browser.evaluate(`document.querySelector('input[name="password"]').getAttribute('minlength')`), null, "Legacy accounts can still enter passwords created before the new minimum");
    const out = "/tmp/dbc-account-mobile-audit"; fs.mkdirSync(out, { recursive: true });
    await browser.evaluate(`(()=>{const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;for(const [name,value] of [['email','riley@example.invalid'],['password','synthetic-pass-123']]){const input=document.querySelector('input[name="'+name+'"]');set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}))}})()`);
    for (const width of [320, 390, 430, 768, 1440]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 1, mobile: width < 768 }); await wait(80);
      const geometry = await browser.evaluate(`(()=>{const nodes=[...document.querySelectorAll('main,form,input,button,iframe,[role="alert"]')].filter(e=>e.getBoundingClientRect().width>0);return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,outside:nodes.filter(e=>{const r=e.getBoundingClientRect();return r.left < -1 || r.right > innerWidth+1}).map(e=>({tag:e.tagName,text:e.innerText?.slice(0,30),left:e.getBoundingClientRect().left,right:e.getBoundingClientRect().right})).slice(0,6)}})()`);
      assert(geometry.scrollWidth <= width, `Sign-in fits ${width}px: ${JSON.stringify(geometry)}`); assert.deepEqual(geometry.outside, [], `Sign-in controls stay within ${width}px`);
      const labels = await browser.evaluate(`(()=>['email','password'].map(name=>{const input=document.querySelector('input[name="'+name+'"]'),label=input.closest('label'),text=label?.querySelector('span'),a=text?.getBoundingClientRect(),b=input.getBoundingClientRect();return {text:text?.innerText,visible:!!input.value&&!!a&&a.width>0&&a.height>0&&a.bottom<=b.top}}))()`);
      assert.deepEqual(labels,[{text:'Email',visible:true},{text:'Password',visible:true}],`Sign-in labels remain visible at ${width}px`);
      await wait(100); if (width === 320 || width === 1440) { const shot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false }); fs.writeFileSync(path.join(out, `account-${width}-signin.png`), Buffer.from(shot.data, "base64")); }
    }
    await browser.evaluate(`Array.from(document.querySelectorAll('button')).find(b=>b.innerText.trim()==='Create one')?.click()`);
    await until(`!!document.querySelector('input[name="termsAndPrivacyAcknowledged"]')`, "signup form renders");
    assert.match(await browser.evaluate(`document.body.innerText`), /Verification & file retention/i, "The compact retention disclosure is visible on the rendered signup page");
    assert.equal(await browser.evaluate(`document.querySelector('input[name="password"]').minLength`), 8, "New account password field requires eight characters");
    assert.equal(await browser.evaluate(`document.querySelector('input[name="password"]').maxLength`), 256, "New account password field shares the 256-character backend limit");
    const retentionControl = await browser.evaluate(`(()=>{const details=document.querySelector('[data-testid="account-verification-retention"]');return{exists:details instanceof HTMLDetailsElement,open:details?.open,summary:details?.querySelector('summary')?.innerText,full:(details.open=true,details.querySelector('div')?.innerText??'')}})()`);
    assert.equal(retentionControl.exists, true, "Signup has an expandable retention disclosure");
    assert.equal(retentionControl.open, false, "Retention details start collapsed to keep the form compact");
    assert.match(retentionControl.summary, /90 days/i, "The approval period remains visible without expanding the disclosure");
    const retentionCopy = retentionControl.full;
    assert.match(retentionCopy, /Didit approval lasts 90 days/, "Signup explains the 90-day verification reuse period");
    assert.match(retentionCopy, /during rentals/, "Signup explains files remain during rentals");
    assert.match(retentionCopy, /90 days after rental closure/, "Signup explains the post-rental retention period");
    assert.match(retentionCopy, /Open cases extend retention to 90 days after closure/, "Signup explains the open-case retention extension");
    assert.match(retentionCopy, /restrictions do not extend it/i, `Signup explains that account restrictions do not extend file retention: ${retentionCopy}`);
    assert(retentionCopy.length < 230, `Signup retention copy stays concise while preserving the policy: ${retentionCopy}`);
    await browser.evaluate(`document.querySelector('[data-testid="account-verification-retention"]')?.removeAttribute('open')`);
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 844, deviceScaleFactor: 1, mobile: true });
    await browser.evaluate(`document.querySelector('[data-testid="account-verification-retention"]').open=true`);
    const expandedRetention = await browser.evaluate(`(()=>{const details=document.querySelector('[data-testid="account-verification-retention"]');return{width:details.getBoundingClientRect().width,scrollWidth:document.documentElement.scrollWidth,height:details.getBoundingClientRect().height}})()`);
    assert(expandedRetention.width <= 272 && expandedRetention.scrollWidth <= 320 && expandedRetention.height < 190, `Expanded retention remains compact on a 320px phone: ${JSON.stringify(expandedRetention)}`);
    const expandedRetentionShot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false }); fs.writeFileSync(path.join(out, "account-320-retention-expanded.png"), Buffer.from(expandedRetentionShot.data, "base64"));
    await browser.evaluate(`document.querySelector('[data-testid="account-verification-retention"]').open=false`);
    assert.equal(await browser.evaluate(`document.querySelector('button[type="submit"]').disabled`), true, "Account creation waits for current terms acceptance");
    assert.equal(await browser.evaluate(`document.querySelector('iframe[title="Google Sign In"]')?.parentElement.classList.contains('hidden')`), true, "Google signup remains hidden until current terms acceptance");
    for (const width of [320, 390, 430, 768, 1440]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 1, mobile: width < 768 }); await wait(100);
      const geometry = await browser.evaluate(`(()=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,form:document.querySelector('form').getBoundingClientRect().toJSON(),checkbox:document.querySelector('input[name="termsAndPrivacyAcknowledged"]').getBoundingClientRect().toJSON()}))()`);
      assert(geometry.scrollWidth <= width, `Signup fits ${width}px: ${JSON.stringify(geometry)}`);
      const shot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false }); fs.writeFileSync(path.join(out, `account-${width}-signup.png`), Buffer.from(shot.data, "base64"));
    }
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 844, deviceScaleFactor: 1, mobile: true });
    await browser.evaluate(`document.querySelector('input[name="termsAndPrivacyAcknowledged"]').click()`);
    await until(`!!document.querySelector('iframe[title="Google Sign In"]')&&!document.querySelector('iframe[title="Google Sign In"]').parentElement.classList.contains('hidden')`, "Google signup button appears only after consent");
    assert.equal(await browser.evaluate(`document.querySelector('button[type="submit"]').disabled`), false, "Consent enables local signup submit");
    await browser.evaluate(`(()=>{const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;const email=document.querySelector('input[name="email"]'),password=document.querySelector('input[name="password"]'),name=document.querySelector('input[name="name"]');set.call(email,'riley@example.invalid');email.dispatchEvent(new Event('input',{bubbles:true}));set.call(password,'synthetic-pass-123');password.dispatchEvent(new Event('input',{bubbles:true}));set.call(name,'Riley Chen');name.dispatchEvent(new Event('input',{bubbles:true}));window.__signupShouldFail=true;document.querySelector('form').requestSubmit()})()`);
    await until(`!!document.querySelector('[role="alert"]')`, "safe signup error is displayed");
    for (const width of [320, 1440]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 1, mobile: width < 768 });
      const labels=await browser.evaluate(`(()=>['name','email','password'].map(name=>{const input=document.querySelector('input[name="'+name+'"]'),text=input.closest('label')?.querySelector('span'),a=text?.getBoundingClientRect(),b=input.getBoundingClientRect();return {text:text?.innerText,filled:!!input.value,visible:!!a&&a.width>0&&a.height>0&&a.bottom<=b.top&&b.right<=innerWidth}}))()`);
      assert.deepEqual(labels,[{text:'Name',filled:true,visible:true},{text:'Email',filled:true,visible:true},{text:'Password',filled:true,visible:true}],`Filled signup labels remain visible after an error at ${width}px`);
      const shot=await browser.cmd("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});fs.writeFileSync(path.join(out,`account-${width}-filled-error.png`),Buffer.from(shot.data,"base64"));
    }
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 844, deviceScaleFactor: 1, mobile: true });
    assert.equal(await browser.evaluate(`document.querySelector('[role="alert"]').innerText.includes("We couldn't create your account")`), true, "Unexpected signup failures use concise safe copy");
    assert.equal(await browser.evaluate(`window.__signupCalled`), 1, "Synthetic form error reaches only the mocked signup action");
    await browser.evaluate(`window.__signupShouldFail=false;window.__signupFailureCode='SIGNUP_TERMS_UPDATED';document.querySelector('form').requestSubmit()`);
    await until(`!!document.querySelector('[data-testid="signup-terms-reacknowledgement"]')&&!document.querySelector('input[name="termsAndPrivacyAcknowledged"]').checked`, "password signup stale-policy response clears consent");
    const passwordStale = await browser.evaluate(`(()=>({email:document.querySelector('input[name="email"]').value,name:document.querySelector('input[name="name"]').value,password:document.querySelector('input[name="password"]').value,submitDisabled:document.querySelector('button[type="submit"]').disabled,googleHidden:document.querySelector('iframe[title="Google Sign In"]')?.parentElement.classList.contains('hidden'),alert:document.querySelector('[role="alert"]')?.innerText}))()`);
    assert.deepEqual(passwordStale, { email: "riley@example.invalid", name: "Riley Chen", password: "synthetic-pass-123", submitDisabled: true, googleHidden: true, alert: "The Terms and Conditions or Privacy Notice changed. Review the current versions and try again." }, "stale password consent requires re-acknowledgement without clearing entered values");
    await browser.evaluate(`window.__termsVersion='current-terms-v2';window.dispatchEvent(new Event('synthetic-policy-change'))`);
    await until(`!!document.querySelector('a[href*="current-terms-v2"]')`, "new terms version updates in the signup links");
    await browser.evaluate(`document.querySelector('input[name="termsAndPrivacyAcknowledged"]').click()`);
    await until(`!document.querySelector('button[type="submit"]').disabled&&!document.querySelector('iframe[title="Google Sign In"]').parentElement.classList.contains('hidden')`, "re-acknowledging current terms restores both signup choices");
    await browser.evaluate(`window.__googleFailureCode='SIGNUP_TERMS_UPDATED';window.__gsiConfig.callback({credential:'synthetic-stale-google-credential'})`);
    await until(`!!document.querySelector('[data-testid="signup-terms-reacknowledgement"]')&&!document.querySelector('input[name="termsAndPrivacyAcknowledged"]').checked`, "Google signup stale-policy response clears consent");
    const googleStale = await browser.evaluate(`(()=>({email:document.querySelector('input[name="email"]').value,name:document.querySelector('input[name="name"]').value,password:document.querySelector('input[name="password"]').value,submitDisabled:document.querySelector('button[type="submit"]').disabled,googleHidden:document.querySelector('iframe[title="Google Sign In"]').parentElement.classList.contains('hidden'),alert:document.querySelector('[role="alert"]')?.innerText}))()`);
    assert.deepEqual(googleStale, { email: "riley@example.invalid", name: "Riley Chen", password: "synthetic-pass-123", submitDisabled: true, googleHidden: true, alert: "The Terms and Conditions or Privacy Notice changed. Review the current versions and try again." }, "stale Google consent requires re-acknowledgement without clearing entered values");
    await browser.evaluate(`window.__googleFailureCode=null;document.querySelector('input[name="termsAndPrivacyAcknowledged"]').click()`);
    await until(`!document.querySelector('button[type="submit"]').disabled&&!document.querySelector('iframe[title="Google Sign In"]').parentElement.classList.contains('hidden')`, "current-version consent re-enables Google and password signup");
    await browser.evaluate(`window.__signupFailureCode='ACCOUNT_EXISTS';document.querySelector('form').requestSubmit()`);
    await until(`!!document.querySelector('[data-testid="send-existing-account-signin-link"]')`, "existing-account signup error offers a direct sign-in recovery link");
    const duplicateAlert = await browser.evaluate(`document.querySelector('[role="alert"]').innerText`);
    assert.match(duplicateAlert, /account with that email already exists/i, `duplicate email is explained plainly without creating a second account: ${duplicateAlert}`);
    await browser.evaluate(`document.querySelector('[data-testid="send-existing-account-signin-link"]').click()`);
    await until(`!!document.querySelector('[data-testid="existing-account-signin-link-sent"]')`, "one-time sign-in link request gets a clear status");
    assert.equal(await browser.evaluate(`window.__requestSignIn`), 1, "the recovery button sends only a synthetic sign-in link request");
    assert.equal(await browser.evaluate(`window.__requestSignInArgs.email`), "riley@example.invalid", "recovery uses the exact email with the duplicate account");
    assert.match(await browser.evaluate(`document.querySelector('[data-testid="existing-account-signin-link-sent"]').innerText`), /private sign-in link/i, "recovery status stays generic about account existence");
    await browser.evaluate(`window.__signupFailureCode=null;document.querySelector('form').requestSubmit()`);
    await until(`!!document.querySelector('[role="status"]')`, "email verification status appears after synthetic signup");
    assert.match(await browser.evaluate(`document.querySelector('[role="status"]').innerText`), /Check your email to confirm account creation/);
    assert.match(await browser.evaluate(`document.querySelector('[role="status"]').innerText`), /request a private sign-in link below/i, "signup explains how to recover if background confirmation mail does not arrive");
    await until(`!!document.querySelector('[data-testid="send-existing-account-signin-link"]')`, "successful signup exposes a one-hour sign-in recovery path");
    await browser.evaluate(`document.querySelector('[data-testid="send-existing-account-signin-link"]').click()`);
    await until(`!!document.querySelector('[data-testid="existing-account-signin-link-sent"]')`, "signup recovery request gets the same generic delivery status");
    assert.equal(await browser.evaluate(`window.__requestSignIn`), 2, "signup recovery requests only a synthetic sign-in link");
    assert.equal(await browser.evaluate(`window.__requestSignInArgs.email`), "riley@example.invalid", "signup recovery targets the normalized signup email");
    assert.match(await browser.evaluate(`document.querySelector('[data-testid="existing-account-signin-link-sent"]').innerText`), /private sign-in link/i, "signup recovery does not expose account existence");
    assert.equal(await browser.evaluate(`window.__signupCalled`), 4, "Email verification notice is only local synthetic UI; no email service is called");
    await browser.evaluate(`window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'})`);
    const signupBottom = await browser.evaluate(`(()=>{const frame=document.querySelector('iframe[title="Google Sign In"]'),r=frame.getBoundingClientRect();return{scrollY,scrollHeight:document.documentElement.scrollHeight,height:innerHeight,frameBottom:r.bottom,frameWidth:r.width}})()`);
    assert(signupBottom.frameBottom <= signupBottom.height + 1, `Google action remains fully visible after signup confirmation: ${JSON.stringify(signupBottom)}`);
    await browser.evaluate(`window.__gsiConfig.callback({credential:'synthetic-google-credential'})`); await wait(60);
    assert.equal(await browser.evaluate(`window.__googleCredential`), "synthetic-google-credential", "Google credential is handed only to the synthetic account session");
    await browser.evaluate(`window.scrollTo(0,0)`);
    const errorShot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false }); fs.writeFileSync(path.join(out, "account-320-signup-error.png"), Buffer.from(errorShot.data, "base64"));

    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/account#invoices` });
    await until(`!!document.querySelector('input[aria-label="Email"]')`, "sign-in from the invoice destination");
    await browser.evaluate(`(()=>{const input=document.querySelector('input[aria-label="Email"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'riley@example.invalid');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await browser.evaluate(`[...document.querySelectorAll('button')].find(button=>button.innerText==='Email me a sign-in link').click()`);
    await until(`window.__requestSignInArgs?.next==='invoices'`, "email sign-in request retains the invoice destination");
    assert.match(await browser.evaluate(`[...document.querySelectorAll('a')].find(link=>link.innerText.includes('Forgot password'))?.getAttribute('href')||''`),/purpose=reset&next=invoices/);
    await browser.evaluate(`(() => {
      const timer = window.setTimeout;
      window.setTimeout = (callback, delay, ...args) => timer(callback, delay === 45000 ? 150 : delay, ...args);
      window.__stallSignInLink = true;
      const button = [...document.querySelectorAll('button')].find(button=>button.innerText==='Email me a sign-in link');
      button.click();
      button.click();
    })()`);
    await until(`document.body.innerText.includes('couldn’t confirm the email request')`, "a hung request returns the form to the renter");
    assert.equal(await browser.evaluate(`window.__requestSignIn`), 2, "rapid clicks do not send a second request");
    await browser.evaluate(`window.__finishSignInLink({ok:true,delivery:'queued'})`);
    assert.doesNotMatch(await browser.evaluate(`document.body.innerText`),/we’ll send a private sign-in link/i,"a late response does not claim delivery");
    await browser.evaluate(`window.__stallSignInLink=false;[...document.querySelectorAll('button')].find(button=>button.innerText==='Email me a sign-in link').click()`);
    await until(`window.__requestSignIn===3 && document.body.innerText.includes('If an account uses this email')`, "retry sends a new request only after the renter clicks again");
    assert.equal(await browser.evaluate(`window.__requestSignInArgs.next`), "invoices");

    active = avatarJs;
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/avatar` });
    await until(`!!document.querySelector('img[alt="Profile"]')`, "synthetic Google profile photo renders");
    for (const width of [320, 390, 430, 768, 1280]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 1, mobile: width < 768 }); await wait(80);
      const avatar = await browser.evaluate(`(()=>{const image=document.querySelector('img[alt="Profile"]'),r=image.getBoundingClientRect();return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,box:{left:r.left,right:r.right,width:r.width,height:r.height},buttons:[...document.querySelectorAll('button')].map(b=>b.innerText.trim())}})()`);
      assert(avatar.scrollWidth <= width, `Profile avatar stays within ${width}px`); assert(avatar.box.width === 64 && avatar.box.height === 64, "Profile image keeps its 64px crop"); assert(avatar.buttons.includes("Change photo") && avatar.buttons.includes("Remove"), "Google profile image can be changed or removed");
      if (width === 320 || width === 1280) { const position=await browser.evaluate(`(()=>{const r=document.querySelector('[aria-label="Change profile photo"]').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);await browser.cmd('Input.dispatchMouseEvent',{type:'mouseMoved',...position});await wait(200);assert.equal(await browser.evaluate(`!!document.querySelector('img[alt="Profile"]')`),true,'Hover keeps the actual photo visible');const shot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false }); fs.writeFileSync(path.join(out, `account-${width}-avatar.png`), Buffer.from(shot.data, "base64")); }
    }
    await browser.evaluate(`document.querySelector('img[alt="Profile"]').dispatchEvent(new Event('error'))`);
    await until(`!document.querySelector('img[alt="Profile"]')`, 'Failed photo falls back to initials');
    await browser.evaluate(`window.__avatarUrl=${JSON.stringify(googleSvg + '#alternate')};window.dispatchEvent(new Event('fixture-avatar'))`);
    await until(`!!document.querySelector('img[alt="Profile"]')`, 'A replacement photo appears');
    await browser.evaluate(`window.__avatarUrl=${JSON.stringify(googleSvg)};window.dispatchEvent(new Event('fixture-avatar'))`);
    await until(`!!document.querySelector('img[alt="Profile"]')`, 'A previously failed URL is retried after the photo changes');
    console.log(`PASS synthetic account browser: 320/390/430/768px sign-in and signup, password/Google stale-terms re-acknowledgement, consent gating, signup errors, credential handoff, profile-avatar rendering and scrolling. No live auth, email or payment calls. Screenshots: ${out}`);
  } finally {
    if (browser) browser.close();
    if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await done; }
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
