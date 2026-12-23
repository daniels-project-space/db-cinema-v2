const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict"), fs = require("node:fs"), http = require("node:http"), os = require("node:os"), path = require("node:path");
const esbuild = require("esbuild"), postcss = require("postcss");
const source = fs.readFileSync("scripts/test-membership-browser.cjs", "utf8");
const connect = new Function("require", source.slice(0, source.indexOf("const { ConvexHttpClient }")) + "\nreturn connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const bundle = await esbuild.build({ stdin: { contents: `import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {RentalVerificationSummary} from './src/components/rentals/RentalVerificationSummary';const params=new URLSearchParams(location.search);const admin=!params.has('renter')&&!params.has('guest');function Fixture(){const [bookingId,setBookingId]=useState('synthetic-rental');const [,setReviewEvent]=useState('fixture-review-event');window.setFixtureBookingId=setBookingId;window.advanceReviewEvent=()=>{window.fixtureReviewEvent=window.fixtureReviewEvent==='new-review-event'?'newer-review-event':'new-review-event';setReviewEvent(window.fixtureReviewEvent);};return <main style={{padding:16,maxWidth:params.has('narrow')?250:440}}><RentalVerificationSummary token="admin-fixture" bookingId={bookingId} admin={admin}/></main>}createRoot(document.getElementById('root')).render(<Fixture/>);`, resolveDir: process.cwd(), loader: "jsx" }, bundle: true, write: false, plugins: [{ name: "verification-fixture", setup(build) {
    build.onResolve({ filter: /^next\/link$|^convex\/react$|_generated\/api$|^\.\/VerificationProgress$|^\.\/useVerificationRefresh$/ }, args => ({ path: args.path, namespace: "fixture" }));
    build.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ loader: "jsx", resolveDir: process.cwd(), contents: args.path === "convex/react" ? `const params=new URLSearchParams(location.search);const approved=params.has('reuse-needs-review')||params.has('approved')||params.has('dates-expired')||params.has('retry-booking');export const useQuery=(_ref,args)=>({status:params.has('reuse-needs-review')||params.has('approved')?'confirmed':params.has('closed-active')?'active':'pending_verification',verificationConfirmationIssue:params.has('dates-expired')?'rental_window_expired':params.has('retry-booking')?'provider_confirmation_failed':null,idVerifyStatus:approved?'verified':params.has('needs-input')?'requires_input':'manual_review',verificationRetryPending:params.has('renter')&&params.has('uncertain-retry'),idVerificationSource:'didit',idVerifiedAt:approved?Date.now()-86400000:undefined,verificationExpiresAt:approved?Date.now()-86400000+90*86400000:undefined,verificationReuseNeedsReview:params.has('reuse-needs-review'),verificationProvider:'didit',diditProviderStatus:params.get('provider')||(approved||params.has('incomplete-approval')?'Approved':'In Review'),verificationNote:params.has('long-finding')?'Check the provider reference ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890.':'A required check needs review.',diditEventId:window.fixtureReviewEvent??'fixture-review-event',diditEventAt:window.fixtureReviewEvent?43:42,diditSessionId:params.has('missing-session')?undefined:args?.bookingId==='second-synthetic-rental'?'synthetic-session-456':'synthetic-session-123',diditCreationUnknown:params.has('unknown'),checkoutPaidAt:params.has('unpaid')?undefined:Date.now()-60000,lineItems:[{start:Date.now()+(params.has('dates-expired')?-86400000:86400000),pickupTime:'12:00'}],cancellationDecision:params.has('cancelling')?{}:undefined,returnDecision:params.has('returning')?{}:undefined,diditReviewClaim:params.has('uncertain-retry')?{outcomeUnknown:true,decision:'renter-resubmit',sessionId:'synthetic-session-123',auditMarker:'private-marker'}:params.has('pending-decision')?{outcomeUnknown:true}:undefined,verificationSyncAvailable:params.has('renter')&&!params.has('missing-session'),lateVerificationApprovalBlocked:params.has('known-late'),verificationWindowClosed:(params.has('closed')||params.has('closed-active'))&&!params.has('override'),verificationLateOverrideAt:params.has('override')?Date.now():undefined,verificationChecks:approved?{identity:'approved',selfie:'approved',address:'approved'}:{identity:'approved',selfie:'approved',address:'review'}});export const useMutation=kind=>async args=>{window.mutationCalls.push(args);if(kind==='restart'&&window.hangNextRestart){window.hangNextRestart=false;return new Promise(resolve=>window.finishOldRestart=resolve);}if(kind==='restart'&&window.finishOldRestart)return {requested:true,alreadyRequested:true};if(window.failOverride)throw Error('Response lost');if(window.holdOverride)return await new Promise(resolve=>window.finishOldOverride=resolve);return {allowed:true,alreadyAllowed:false,requested:true,alreadyRequested:false}};export const useQueries=queries=>Object.fromEntries(Object.entries(queries).map(([key,{query,args}])=>[key,useQuery(query,args)]));export const useAction=action=>async args=>{if(action==='options')return [{node_id:'fixture-ocr',feature:'OCR',label:'photo ID'},{node_id:'fixture-poa',feature:'POA',label:'proof of address'}];if(action==='refresh'){window.refreshCalls.push(args);if(window.hangNextRefresh){window.hangNextRefresh=false;return new Promise(resolve=>window.finishOldRefresh=resolve);}if(params.get('refresh')==='error')throw new Error('[CONVEX A(didit.refreshProgress)] private provider stack trace');return {status:params.get('refresh')||'unchanged',providerStatus:'In Review'}}if(action==='link'){window.linkCalls.push(args);if(window.hangNextLink){window.hangNextLink=false;return new Promise(resolve=>window.finishOldLink=resolve);}const second=args.bookingId==='second-synthetic-rental';return {url:second?'https://verify.didit.me/session/synthetic-session-456':'https://verify.didit.me/session/synthetic-session-123',issues:[{feature:'POA',risk:second?'NEW_CASE':params.has('long-finding')?'PROOF_OF_ADDRESS_DOCUMENT_NAME_VERIFICATION_PROVIDER_REFERENCE':'ADDRESS_MISMATCH',summary:second?'A different case has a new finding.':'The address differs from proof of address.',detail:second?'This finding belongs to the second case.':'Didit found a mismatch.'}]}}window.reviewCalls.push(args);if(window.hangNextReview){window.hangNextReview=false;return new Promise(resolve=>window.finishOldReview=resolve);}if(params.has('stale-review'))throw Object.assign(new Error('[CONVEX Server Error]'),{data:{code:'DIDIT_REVIEW_CASE_CHANGED',message:'This Didit case changed. Refresh the rental and reopen the review.'}});if(params.has('mismatch'))return {status:'verified',providerStatus:'Approved'};return {approve:{status:'verified',providerStatus:'Approved'},resubmit:{status:'requires_input',providerStatus:'Resubmitted'},decline:{status:'rejected',providerStatus:'Declined'}}[args.decision]};` : args.path.endsWith("api") ? `export const api={rentalOperations:{details:'details'},bookings:{verificationProgress:'progress',adminAllowLateVerification:'late',adminRequestDiditRestart:'restart'},didit:{refreshProgress:'refresh',adminReview:'review',adminVerificationLink:'link',adminResubmissionOptions:'options'}};` : args.path === "next/link" ? `import React from 'react';export default function Link({href,children,...rest}){return <a href={href} {...rest}>{children}</a>}` : args.path.includes("useVerificationRefresh") ? `export const useVerificationRefresh=(...args)=>{window.refreshRequest=args;return null;};` : `import React from 'react';export const VerificationBar=()=> <div>Verification progress</div>;` }));
  } }] });
  const css = await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync("src/app/globals.css", "utf8"), { from: path.resolve("src/app/globals.css") });
  const server = http.createServer((request, response) => {
    if (request.url === "/bundle.js") { response.setHeader("content-type", "text/javascript"); return response.end(bundle.outputFiles[0].text); }
    if (request.url === "/style.css") { response.setHeader("content-type", "text/css"); return response.end(css.css); }
    response.setHeader("content-type", "text/html"); response.end('<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body style="background:#111;color:white"><div id="root"></div><script>window.refreshCalls=[];window.reviewCalls=[];window.linkCalls=[];window.mutationCalls=[];window.copyCalls=[];window.openedUrls=[];window.openCalls=[];window.open=(url,target)=>{window.openCalls.push({url,target});return{opener:{},location:{replace:next=>window.openedUrls.push(next)},closed:false,close(){this.closed=true;window.popupClosed=true}}};Object.defineProperty(navigator,"clipboard",{value:{writeText:async value=>window.copyCalls.push(value)}})</script><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-verification-review-"));
  const chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: temporary, binary: "/opt/google/chrome/chrome" })).chrome;
  let client;
  try {
    let port; for (let attempt = 0; attempt < 100; attempt++) { try { port = global.__dbcLaunch0.port; break; } catch { await wait(100); } }
    assert(port); process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`; client = await connect(); await client.cmd("Page.enable");
    let navigationId = 0;
    const navigate = async ({ url }) => {
      const target = new URL(url);
      target.searchParams.set("fixtureNavigation", String(++navigationId));
      await client.cmd("Page.navigate", { url: target.href });
      for (let attempt = 0; attempt < 200; attempt++) {
        try {
          if (await client.evaluate(`location.href === ${JSON.stringify(target.href)} && !!document.querySelector('[aria-label="Rental verification progress"]')`)) return;
        } catch {}
        await wait(100);
      }
      throw new Error(`Verification fixture did not render at ${target.href}: ${await client.evaluate('document.body.innerText')}`);
    };
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 900, deviceScaleFactor: 1, mobile: true });
    await navigate({url:`http://127.0.0.1:${server.address().port}/?reuse-needs-review`});
    fs.writeFileSync("/tmp/dbc-admin-reuse-warning-320.png", Buffer.from((await client.cmd("Page.captureScreenshot", {format:"png"})).data, "base64"));
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="verification-reuse-needs-review"]')`), true, "admin sees an uncertain source warning");
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Document checks"]')`), false, "uncertain source must not appear approved");
    assert.equal(await client.evaluate(`window.mutationCalls.length + window.reviewCalls.length`), 0, "viewing the warning is read only");
    await navigate({url:`http://127.0.0.1:${server.address().port}/?reuse-needs-review&renter`});
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="verification-reuse-needs-review"]')`), false, "admin warning is not shown to renter");
    await navigate({url:`http://127.0.0.1:${server.address().port}/?approved&provider=In%20Review`});
    assert.equal(await client.evaluate('window.refreshRequest[4]'), true, "contradictory provider status remains unproven and is checked");
    assert.doesNotMatch(await client.evaluate('document.body.textContent'), /Retry booking confirmation/, "contradictory provider status cannot offer confirmation retry as an approval");
    if (process.env.DBC_ADMIN_VERIFICATION_TOUCH_ONLY === "1") {
      for (const [width, height] of [[320,420],[390,460],[768,540],[1440,720]]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:width<600});
        await navigate({url:`http://127.0.0.1:${server.address().port}/?narrow`});
        await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Choose steps to redo')).click()`);
        for(let attempt=0;attempt<80&&!await client.evaluate(`!!document.querySelector('fieldset input[type=checkbox]')`);attempt++)await wait(30);
        const layout=await client.evaluate(`(()=>{
          const fieldset=document.querySelector('fieldset'),section=fieldset.closest('[data-testid="didit-review-card"]'),copy=section.querySelector('[aria-label="Copy Didit session ID"]');
          fieldset.scrollIntoView({block:'center',behavior:'instant'});
          const bounds=section.getBoundingClientRect();
          return {
            copy:copy.getBoundingClientRect().height,
            copies:section.querySelectorAll('[aria-label="Copy Didit session ID"]').length,
            rows:[...fieldset.querySelectorAll('label')].map(label=>{const box=label.getBoundingClientRect();return {height:box.height,fits:box.left>=bounds.left&&box.right<=bounds.right&&label.scrollWidth<=label.clientWidth+1}}),
          };
        })()`);
        fs.writeFileSync(`/tmp/dbc-admin-verification-touch-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        assert(layout.copy>=44&&layout.copies===1&&layout.rows.length===2&&layout.rows.every(row=>row.height>=44&&row.fits),`Verification controls have room and touch targets at ${width}×${height}: ${JSON.stringify(layout)}`);
        await client.evaluate(`[...document.querySelectorAll('fieldset label')][1].click()`);
        assert.deepEqual(await client.evaluate(`[...document.querySelectorAll('fieldset input')].map(input=>input.checked)`),[false,true],"The complete proof-of-address row selects only that document");
        assert.equal(await client.evaluate("window.reviewCalls.length"),0,"Choosing a step does not send the review");
      }
      console.log("PASS Didit verification controls fit four short viewport widths with tappable rows.");
      return;
    }
    for (const width of [320, 1440]) {
      await client.cmd('Emulation.setDeviceMetricsOverride', {width, height:900, deviceScaleFactor:1, mobile:width===320});
      await navigate({url:`http://127.0.0.1:${server.address().port}/?narrow=1`});
      const narrowChecks = await client.evaluate(`(()=>[...document.querySelectorAll('[aria-label="Document checks"] [role="listitem"]')].map(row=>{const label=row.querySelector('[data-testid="verification-check-label"]'), badge=label.nextElementSibling, a=label.getBoundingClientRect(), b=badge.getBoundingClientRect(), r=row.getBoundingClientRect();return {fits:row.scrollWidth<=row.clientWidth+1&&a.left>=r.left-1&&a.right<=r.right+1&&b.left>=r.left-1&&b.right<=r.right+1,overlap:a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top,dimensions:[row.scrollWidth,row.clientWidth,a.left,a.right,b.left,b.right,r.left,r.right]}}))()`);
      assert.equal(narrowChecks.length,3,`All document checks render in a narrow account panel at ${width}px`);
      assert(narrowChecks.every(row=>row.fits&&!row.overlap),`Labels and status chips fit without overlap in a narrow account panel at ${width}px: ${JSON.stringify(narrowChecks)}`);
      await navigate({url:`http://127.0.0.1:${server.address().port}/?narrow&long-finding`});
      await client.evaluate(`document.querySelector('[aria-label="Open Didit verification"]').click()`);
      for(let attempt=0;attempt<50&&!await client.evaluate(`!!document.querySelector('[aria-label="Didit findings"]')`);attempt++)await wait(30);
      const overflow = await client.evaluate(`(() => {
        const card=document.querySelector('[data-testid="didit-review-card"]');
        const text=[card.querySelector('[aria-label="Didit review reason"]'),...card.querySelectorAll('[aria-label="Didit findings"] li p')];
        return text.filter(node=>node.scrollWidth>node.clientWidth+1).map(node=>node.textContent);
      })()`);
      assert.deepEqual(overflow, [], `Provider findings and reasons remain readable in the expanded narrow card at ${width}px`);
      assert.equal(await client.evaluate(`(() => {
        const header=document.querySelector('[data-testid="didit-review-card"] > div:first-child');
        const title=header.querySelector('p');
        const badge=header.lastElementChild.getBoundingClientRect();
        const range=document.createRange();range.selectNodeContents(title);
        return Array.from(range.getClientRects()).some(text=>text.left<badge.right&&text.right>badge.left&&text.top<badge.bottom&&text.bottom>badge.top);
      })()`), false, 'The review status badge never covers the heading');
      const findingImage = await client.cmd('Page.captureScreenshot', {format:'png'});
      fs.writeFileSync(`/tmp/dbc-verification-findings-${width}.png`, Buffer.from(findingImage.data,'base64'));
      await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Choose steps to redo').click()`);
      for(let attempt=0;attempt<50&&!await client.evaluate(`!!document.querySelector('[data-testid="didit-review-card"] fieldset')`);attempt++)await wait(30);
      const crampedActions = await client.evaluate(`(() => {
        const card=document.querySelector('[data-testid="didit-review-card"]');
        const actions=Array.from(card.querySelectorAll('button[aria-label]')).filter(button=>button.getAttribute('aria-label')!=='Copy Didit session ID');
        return actions.filter(button=>button.getBoundingClientRect().width<110||button.getBoundingClientRect().height<44||button.scrollWidth>button.clientWidth+1).map(button=>[button.getAttribute('aria-label'), Math.round(button.getBoundingClientRect().width), Math.round(button.getBoundingClientRect().height)]);
      })()`);
      assert.deepEqual(crampedActions, [], `Expanded controls remain touchable and readable in the narrow panel at ${width}px`);
      await client.evaluate(`window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'})`);
      await wait(160);
      const actionsImage = await client.cmd('Page.captureScreenshot', {format:'png'});
      fs.writeFileSync(`/tmp/dbc-verification-actions-${width}.png`, Buffer.from(actionsImage.data,'base64'));
      await navigate({url:`http://127.0.0.1:${server.address().port}/?provider=${width===320?'Expired':'Abandoned'}&needs-input`});
      assert.match(await client.evaluate('document.body.textContent'),/Verification link ended/);
      assert.equal(await client.evaluate(`document.documentElement.scrollWidth > innerWidth`),false);
      await client.evaluate(`Array.from(document.querySelectorAll('summary')).find(element=>element.textContent.includes('Request a fresh verification')).click()`);
      assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('button')).find(element=>element.textContent.includes('Ask renter to restart')).disabled`),true);
      await client.evaluate(`(()=>{const details=Array.from(document.querySelectorAll('details')).find(element=>element.textContent.includes('Request a fresh verification'));const field=details.querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'Provider requires a new verification');field.dispatchEvent(new Event('input',{bubbles:true}));details.scrollIntoView({block:'end'})})()`);
      await wait(80);
      await client.evaluate(`Array.from(document.querySelectorAll('details')).find(element=>element.textContent.includes('Request a fresh verification')).scrollIntoView({block:'end'})`); await wait(80);
      let screenshot=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(`/tmp/dbc-admin-restart-ready-${width}.png`,Buffer.from(screenshot.data,'base64'));
      await client.evaluate(`Array.from(document.querySelectorAll('button')).find(element=>element.textContent.includes('Ask renter to restart')).click()`);
      for(let attempt=0;attempt<40&&!await client.evaluate(`document.body.textContent.includes('Requested · posted in chat and queued for email.')`);attempt++)await wait(20);
      assert.match(await client.evaluate('document.body.textContent'),/Requested · posted in chat and queued for email/);
      assert.equal(await client.evaluate('window.mutationCalls.at(-1)?.reason'),'Provider requires a new verification');
      assert.equal(await client.evaluate('window.mutationCalls.at(-1)?.bookingId'),'synthetic-rental');
      screenshot=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(`/tmp/dbc-admin-restart-success-${width}.png`,Buffer.from(screenshot.data,'base64'));
      await navigate({url:`http://127.0.0.1:${server.address().port}/?unknown`});
      assert.match(await client.evaluate('document.body.textContent'),/on hold for reconciliation/);
      assert.match(await client.evaluate('document.body.textContent'),/Reconcile Didit session/);
      assert.deepEqual(await client.evaluate(`['Approve Didit review','Request Didit resubmission','Decline Didit review'].map(label=>!!document.querySelector('button[aria-label="'+label+'"]'))`),[false,false,false],'uncertain session creation hides provider decisions until reconciled');
      assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('summary')).some(element=>element.textContent.includes('Request a fresh verification'))`),false);
      await client.evaluate(`Array.from(document.querySelectorAll('[role="status"]')).find(element=>element.textContent.includes('on hold for reconciliation')).scrollIntoView({block:'center'})`);
      screenshot=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(`/tmp/dbc-admin-restart-uncertain-${width}.png`,Buffer.from(screenshot.data,'base64'));
    }
    for (const reason of ['unpaid', 'cancelling', 'returning', 'pending-decision', 'closed']) {
      await navigate({url:`http://127.0.0.1:${server.address().port}/?provider=Expired&needs-input&${reason}`});
      assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('summary')).some(element=>element.textContent.includes('Request a fresh verification'))`), false, `An expired session cannot be fully restarted while ${reason}`);
    }
    await navigate({url:`http://127.0.0.1:${server.address().port}/?provider=Expired`});
    await client.evaluate(`(() => {
      const summary = Array.from(document.querySelectorAll('summary')).find(element => element.textContent.includes('Request a fresh verification'));
      summary.click();
      const field = summary.parentElement.querySelector('textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, 'Provider link expired during upload');
      field.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    await client.evaluate(`(() => {
      const original = window.setTimeout;
      window.setTimeout = (fn, delay, ...args) => original(fn, delay === 45000 ? 120 : delay, ...args);
      window.hangNextRestart = true;
      Array.from(document.querySelectorAll('button')).find(element => element.textContent.includes('Ask renter to restart')).click();
      window.setTimeout = original;
    })()`);
    await wait(240);
    assert.match(await client.evaluate('document.body.textContent'), /Couldn’t confirm the restart request/);
    await client.evaluate(`window.finishOldRestart({requested:true,alreadyRequested:false})`);
    await wait(40);
    assert.doesNotMatch(await client.evaluate('document.body.textContent'), /posted in chat and queued for email/);
    await client.evaluate(`Array.from(document.querySelectorAll('button')).find(element => element.textContent.includes('Ask renter to restart')).click()`);
    for(let attempt=0;attempt<40&&!await client.evaluate(`document.body.textContent.includes('Already requested')`);attempt++)await wait(20);
    assert.match(await client.evaluate('document.body.textContent'), /Already requested · the renter can open verification/);
    const [originalRestart, replayRestart] = await client.evaluate('window.mutationCalls');
    assert.deepEqual(replayRestart, originalRestart, 'Retry stays bound to the same rental, provider session and event');
    assert.equal(await client.evaluate('window.reviewCalls.length'), 0, 'A full restart does not send a document-specific decision to Didit');
    for (const width of [320, 1440]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width === 320 });
      await navigate({ url: `http://127.0.0.1:${server.address().port}/?renter` });
      for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[aria-label=\\"Rental verification progress\\"]")'); attempt++) await wait(100);
      assert.equal(await client.evaluate('document.documentElement.scrollWidth > innerWidth'), false, 'renter verification does not overflow');
      assert.equal(await client.evaluate('document.querySelector("[data-testid=\\"renter-verification-summary\\"]")?.open'), false, 'verification starts collapsed');
      assert.equal(await client.evaluate('!!document.querySelector("[data-testid=\\"renter-verification-direct-link\\"]")'),true,'the verification action is available while collapsed');
      await client.evaluate('document.querySelector("[data-testid=\\"renter-verification-summary\\"] > summary").click()');
      assert.equal(await client.evaluate('document.querySelector("[data-testid=\\"renter-verification-summary\\"]")?.open'), true, 'the renter can expand verification');
      assert.deepEqual(await client.evaluate(`Array.from(document.querySelectorAll('[aria-label="Document checks"] > div')).map(row => row.innerText.trim().replace(/\\s+/g,' '))`), ['Photo ID Passed', 'Selfie & face match Passed', 'Proof of address Needs review']);
      assert.deepEqual(await client.evaluate(`(()=>{const link=document.querySelector('[data-testid="renter-verification-direct-link"]');return [link?.getAttribute('href'),link?.getAttribute('aria-label')]})()`), ['/account/verification/synthetic-rental','Open rental verification'], 'the action opens rental progress without promising another upload');
      assert.equal(await client.evaluate(`document.querySelectorAll('a[href="/account/verification/synthetic-rental"]').length`),1,'one accessible action remains when expanded');
      const image = await client.cmd('Page.captureScreenshot', {format:'png'}); fs.writeFileSync(`/tmp/dbc-renter-verification-card-${width}.png`, Buffer.from(image.data,'base64'));
    }
    await client.cmd('Emulation.setEmulatedMedia', {features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    assert.equal(await client.evaluate(`getComputedStyle(document.querySelector('[aria-label="Rental verification progress"] svg[viewBox="0 0 100 100"]')).animationName`), 'none', 'aperture respects reduced motion');
    await client.cmd('Emulation.setEmulatedMedia', {features:[]});
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 900, deviceScaleFactor: 1, mobile: true });
    await navigate({ url: `http://127.0.0.1:${server.address().port}/?dates-expired` });
    assert.match(await client.evaluate('document.body.textContent'), /Rental dates need updating/);
    assert.doesNotMatch(await client.evaluate('document.body.textContent'), /Retry booking confirmation/, 'Admin verification cannot retry a booking awaiting new dates');
    assert.match(await client.evaluate('document.body.textContent'), /Update the rental dates/);
    assert.equal(await client.evaluate('window.refreshRequest[4]'), false, 'The date correction does not poll Didit');
    await navigate({ url: `http://127.0.0.1:${server.address().port}/?dates-expired&renter` });
    assert.match(await client.evaluate('document.body.textContent'), /Message the team to arrange new dates/);
    assert.equal(await client.evaluate('window.refreshRequest[4]'), false);
    await navigate({ url: `http://127.0.0.1:${server.address().port}/?retry-booking` });
    assert.match(await client.evaluate('document.body.textContent'), /Retry booking confirmation/, 'Actual provider failures retain their recovery action');
    await navigate({ url: `http://127.0.0.1:${server.address().port}/?incomplete-approval` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[aria-label=\\"Didit verification status\\"]")'); attempt++) await wait(100);
    assert.equal(await client.evaluate('document.body.textContent.includes("Didit reports approval, but the rental still shows review needed")'), true);
    assert.equal(await client.evaluate('document.body.textContent.includes("Sync Didit approval")'), true, 'the heading does not label a provider-approved rental as needing manual review');
    assert.deepEqual(await client.evaluate(`Array.from(document.querySelectorAll('[aria-label="Document checks"] > div')).map(row=>row.innerText.trim().replace(/\\s+/g,' '))`),['Photo ID Passed','Selfie & face match Passed','Proof of address Passed'],'a final Didit approval overrides stale per-document display rows');
    assert.deepEqual(await client.evaluate(`['Approve Didit review','Request Didit resubmission','Decline Didit review'].map(label=>!!document.querySelector('button[aria-label="'+label+'"]'))`),[false,false,false], 'final provider approval is an evidence-recovery case, not an actionable Didit review');
    assert.ok(await client.evaluate(`!!document.querySelector('[aria-label="Check Didit status"]') && !!document.querySelector('[aria-label="Open Didit verification"]')`), 'recovery actions stay available');
    assert.equal(await client.evaluate(`document.querySelectorAll('[aria-label="Check Didit status"]').length`),1,'an approval mismatch has only one status-refresh action');
    assert.doesNotMatch(await client.evaluate('document.body.textContent'),/Check Didit verification/,'the mismatched approval card does not duplicate its refresh action');
    const incompleteScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-verification-evidence-recovery.png", Buffer.from(incompleteScreenshot.data, "base64"));
    await navigate({ url: `http://127.0.0.1:${server.address().port}/?provider=Declined` });
    assert.equal(await client.evaluate('!!document.querySelector("[aria-label=\\"Didit verification status\\"]")'), true);
    assert.equal(await client.evaluate('document.body.textContent.includes("Didit reports a decline, but this rental still shows review needed")'), true);
    assert.equal(await client.evaluate('document.body.textContent.includes("Check Didit decline")'), true, 'a stale local review label is replaced with the actual provider state');
    assert.equal(await client.evaluate(`(document.body.textContent.match(/Didit reports a decline, but this rental still shows review needed/g)||[]).length`),1,'the status guidance is not repeated in separate cards');
    assert.deepEqual(await client.evaluate(`['Approve Didit review','Request Didit resubmission','Decline Didit review'].map(label=>!!document.querySelector('button[aria-label="'+label+'"]'))`), [false,false,false], 'a declined provider case cannot display manual-review decisions');
    assert.equal(await client.evaluate(`document.querySelectorAll('[aria-label="Check Didit status"]').length`),1,'a declined mismatch has only one status-refresh action');
    assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('summary')).some(element=>element.textContent.includes('Request a fresh verification'))`),false,'a mismatched non-expired status cannot start a second Didit session');
    await navigate({ url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[aria-label=\\"Rental verification progress\\"]")'); attempt++) await wait(100);
    assert.match(await client.evaluate('document.body.textContent'), /Action needed/);
    assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('summary')).some(element=>element.textContent.includes('Request a fresh verification'))`),false,'an active Didit human review cannot be superseded from the summary');
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    assert.equal(await client.evaluate('document.documentElement.scrollWidth > innerWidth'), false, "desktop review layout does not overflow horizontally");
    assert.ok(await client.evaluate(`(()=>{const card=document.querySelector('[aria-label="Didit review"]');return !!card&&card.getBoundingClientRect().width<=480})()`), "desktop review card remains compact rather than stretching across the workspace");
    const desktopScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-verification-review-1440.png", Buffer.from(desktopScreenshot.data, "base64"));
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 900, deviceScaleFactor: 1, mobile: true });
    assert.match(await client.evaluate('document.body.textContent'), /synthetic-session-123/);
    assert.match(await client.evaluate('document.body.textContent'), /Decision updates Didit first, then syncs this rental/);
    assert.equal(await client.evaluate(`document.querySelectorAll('[aria-label="Check Didit status"]').length`), 1, "one manual-review card has a single provider status check");
    assert.doesNotMatch(await client.evaluate('document.body.textContent'), /Check Didit verification/, "manual review does not show a duplicate refresh action");
    assert.ok(await client.evaluate(`!!document.querySelector('[aria-label="Open Didit verification"]')`), "admins can open the provider case");
    assert.match(await client.evaluate(`document.querySelector('[aria-label="Open Didit verification"]').textContent`), /Open case in Didit/, "the visible label identifies the provider destination");
    await client.evaluate(`document.querySelector('[aria-label="Open Didit verification"]').click()`); await wait(80);
    assert.deepEqual(await client.evaluate("window.linkCalls"), [{bookingId:"synthetic-rental",token:"admin-fixture",expectedSessionId:"synthetic-session-123",expectedReviewEvent:{id:"fixture-review-event",at:42}}], "opening the provider case stays bound to the displayed session");
    assert.deepEqual(await client.evaluate("window.openedUrls"), ["https://verify.didit.me/session/synthetic-session-123"], "the UI opens the exact provider-returned verification URL");
    assert.deepEqual(await client.evaluate("window.openCalls"), [{url:"about:blank",target:"_blank"}]);
    assert.match(await client.evaluate("document.body.textContent"), /Didit returned 1 finding/);
    assert.match(await client.evaluate("document.body.textContent"), /Didit findings/);
    assert.match(await client.evaluate("document.body.textContent"), /The address differs from proof of address/);
    assert.match(await client.evaluate("document.body.textContent"), /Didit found a mismatch/);
    await client.evaluate(`window.open=()=>null;document.querySelector('[aria-label="Open Didit verification"]').click()`); await wait(100);
    const directCaseLink = await client.evaluate(`[...document.querySelectorAll('a')].find(link=>link.textContent.includes('Open verified Didit link'))?.href`);
    assert.equal(directCaseLink,"https://verify.didit.me/session/synthetic-session-123","When pop-ups are blocked, the provider-checked direct link stays available");
    assert.equal(await client.evaluate("window.linkCalls.at(-1)?.expectedSessionId"),"synthetic-session-123");
    await client.evaluate(`(() => {
      const original = window.setTimeout;
      window.setTimeout = (fn, delay, ...args) => original(fn, delay === 45000 ? 120 : delay, ...args);
      window.open = () => ({location:{replace:url=>window.openedUrls.push(url)},closed:false,close(){this.closed=true;window.popupClosed=true}});
      window.hangNextLink = true;
      document.querySelector('[aria-label="Open Didit verification"]').click();
      window.setTimeout = original;
    })()`);
    await wait(200);
    assert.equal(await client.evaluate('window.popupClosed'), true, 'A stalled provider link closes its blank tab');
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Open Didit verification"]').disabled`), false, 'The admin can retry a stalled provider link');
    await client.evaluate(`document.querySelector('[aria-label="Open Didit verification"]').click()`);
    await wait(60);
    await client.evaluate(`window.finishOldLink({url:'https://verify.didit.me/session/stale-fixture'})`);
    await wait(60);
    assert.equal(await client.evaluate('window.openedUrls.at(-1)'), 'https://verify.didit.me/session/synthetic-session-123', 'Retry opens the correct case and the prior result cannot redirect');
    await client.evaluate(`document.querySelector('[aria-label="Copy Didit session ID"]').click()`); await wait(30);
    assert.deepEqual(await client.evaluate('window.copyCalls'), ["synthetic-session-123"], "Copy ID saves the exact Didit session ID for its User verifications search");
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Copy Didit session ID"]').textContent`), "Copied");
    assert.deepEqual(await client.evaluate(`["Approve Didit review","Request Didit resubmission","Decline Didit review"].map(label=>!!document.querySelector('button[aria-label="'+label+'"]'))`), [true,true,true], "admins receive the three explicit Didit review decisions");
    assert.match(await client.evaluate(`document.querySelector('[aria-label="Request Didit resubmission"]').textContent`), /Ask renter to redo selected steps/i, "resubmission identifies the recipient and action");
    assert.equal(await client.evaluate(`!!document.querySelector('textarea[id^="didit-review-reason-"]')`), true, "provider decisions include a short reason field");
    assert.match(await client.evaluate('document.body.textContent'), /Reason for decision/);
    assert.doesNotMatch(await client.evaluate('document.body.textContent'), /Reason sent to Didit/, "an unsent reason must not be presented as already sent");
    assert.deepEqual(await client.evaluate(`['Approve in Didit','Ask renter to redo selected steps','Decline in Didit'].map(label=>[...document.querySelectorAll('button')].some(button=>button.textContent===label))`),[true,true,true],"visible labels distinguish provider decisions and resubmission");
    assert.match(await client.evaluate(`document.querySelector('label[for^="didit-review-reason-"]')?.textContent ?? ''`), /at least 5 characters/, 'The reason requirement is clear before submitting a decision');
    assert.equal(await client.evaluate('document.documentElement.scrollWidth > innerWidth'), false);
    assert.equal(await client.evaluate(`(()=>{const labels=[...document.querySelectorAll('[aria-label="Document checks"] [data-testid="verification-check-label"]')].map(node=>node.textContent);return labels.includes('Selfie & face match')&&labels.includes('Proof of address')})()`), true, 'Long check labels remain fully visible');
    assert.equal(await client.evaluate(`(()=>[...document.querySelectorAll('[aria-label="Document checks"] > div')].every(node=>node.scrollWidth<=node.clientWidth))()`), true, 'Check chips do not clip at 320px');
    const checks = await client.evaluate(`(()=>{const list=document.querySelector('[aria-label="Document checks"]');return{role:list.getAttribute('role'),rows:[...list.querySelectorAll('[role="listitem"]')].map(row=>row.innerText),width:document.documentElement.scrollWidth}})()`);
    assert.equal(checks.role,'list');assert.equal(checks.rows.length,3);assert(checks.width<=320&&checks.rows[0].includes('Passed')&&checks.rows[1].includes('Passed')&&checks.rows[2].includes('Needs review'),`Each check keeps its actual state in the accessible list: ${JSON.stringify(checks)}`);
    const screenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-verification-review-320.png", Buffer.from(screenshot.data, "base64"));
    await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Choose steps to redo')).click()`); await wait(80);
    assert.deepEqual(await client.evaluate(`Array.from(document.querySelectorAll('fieldset input[type=checkbox]')).map(input=>input.checked)`),[false,false],"the team must select which documents to redo");
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Request Didit resubmission"]').disabled`),true,"the request is unavailable until a document is selected");
    await client.evaluate(`document.querySelectorAll('fieldset input[type=checkbox]')[1].click()`); await wait(30);
    assert.deepEqual(await client.evaluate(`Array.from(document.querySelectorAll('fieldset input[type=checkbox]')).map(input=>input.checked)`),[false,true],"a proof-of-address request leaves photo ID untouched");
    assert.equal(await client.evaluate('document.documentElement.scrollWidth > innerWidth'),false,"the expanded selector does not overflow the mobile viewport");
    await client.evaluate(`document.querySelector('fieldset').scrollIntoView({block:'center'})`); await wait(30);
    const selectorScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-verification-selected-320.png", Buffer.from(selectorScreenshot.data, "base64"));
    await client.evaluate(`(()=>{const field=document.querySelector('textarea[id^="didit-review-reason-"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'Please replace the proof of address');field.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await client.evaluate(`document.querySelector('[aria-label="Request Didit resubmission"]').click()`); await wait(80);
    assert.deepEqual(await client.evaluate('window.reviewCalls.at(-1)?.resubmissionNodes'),[{node_id:'fixture-poa',feature:'POA'}],"the review request contains only the selected step");
    assert.equal(await client.evaluate('window.reviewCalls.at(-1)?.resubmissionSessionId'),'synthetic-session-123',"the selected steps remain bound to the Didit session they were loaded for");
    assert.equal(await client.evaluate('window.reviewCalls.at(-1)?.expectedSessionId'),'synthetic-session-123',"the review action also binds the displayed case");
    assert.deepEqual(await client.evaluate('window.reviewCalls.at(-1)?.expectedReviewEvent'),{id:'fixture-review-event',at:42},'The decision identifies the displayed review event');
    assert.deepEqual(await client.evaluate(`['Approve Didit review','Request Didit resubmission','Decline Didit review'].map(label=>document.querySelector('[aria-label="'+label+'"]').disabled)`),
      [true,true,true], "a provider-confirmed decision locks the old review card while live booking updates catch up");
    await client.evaluate(`document.querySelector('[aria-label="Approve Didit review"]').click()`);
    assert.equal(await client.evaluate('window.reviewCalls.length'),1,"the stale card cannot trigger a second decision");
    await client.evaluate(`window.advanceReviewEvent()`);await wait(60);
    await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Choose steps to redo')).click()`);await wait(60);
    await client.evaluate(`document.querySelectorAll('fieldset input[type=checkbox]')[1].click();window.advanceReviewEvent();`);await wait(60);
    assert.equal(await client.evaluate(`!!document.querySelector('fieldset input[type=checkbox]')`),false,'A new event in the same session removes the old document selection');
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Request Didit resubmission"]').disabled`),true);

    await client.evaluate(`document.querySelector('[aria-label="Check Didit status"]').click()`); await wait(80);
    assert.deepEqual(await client.evaluate('window.refreshCalls'), [{ bookingId: "synthetic-rental", accountToken: "admin-fixture", admin: true }]);
    assert.match(await client.evaluate('document.body.textContent'), /No change yet/);
    for (const [status, expected] of [
      ["confirmation_retry_queued", "Didit passed · booking confirmation is retrying."],
      ["decision_uncertain", "Decision still uncertain · check the Didit case before taking further action."],
      ["throttled", "Checked recently · try again shortly."],
      ["late", "Verification deadline passed · rental remains pending."],
      ["closed", "Rental closed · status refresh is unavailable."],
      ["not_started", "No Didit session is linked to this rental."],
      ["error", "Couldn’t refresh the verification. Try again or open the case in Didit."],
    ]) {
      await navigate({ url: `http://127.0.0.1:${server.address().port}/?refresh=${status}` });
      for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[aria-label=\\"Didit review\\"]")'); attempt++) await wait(100);
      await client.evaluate(`document.querySelector('[aria-label="Check Didit status"]').click()`);
      for (let attempt = 0; attempt < 40 && !await client.evaluate(`document.body.textContent.includes(${JSON.stringify(expected)})`); attempt++) await wait(20);
      assert.ok(await client.evaluate(`document.body.textContent.includes(${JSON.stringify(expected)})`), `refresh status ${status} has a clear result message`);
      assert.doesNotMatch(await client.evaluate('document.body.textContent'), /private provider stack trace/);
    }
    await client.evaluate(`(() => {
      const original = window.setTimeout;
      window.setTimeout = (fn, delay, ...args) => original(fn, delay === 45000 ? 100 : delay, ...args);
      window.hangNextRefresh = true;
      document.querySelector('[aria-label="Check Didit status"]').click();
      window.setTimeout = original;
    })()`);
    await wait(180);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Check Didit status"]').disabled`), false, "A hung manual status check leaves the recovery button usable");
    await client.evaluate(`window.finishOldRefresh({status:'updated'})`);
    await wait(30);
    assert.doesNotMatch(await client.evaluate('document.body.textContent'), /website sync updated/);
    await client.evaluate(`document.querySelector('[aria-label="Decline Didit review"]').click()`); await wait(30);
    assert.match(await client.evaluate('document.body.textContent'), /Add a short reason first/);
    assert.equal(await client.evaluate('window.reviewCalls.length'),0,"the review decision needs a reason before writing to Didit");
    await client.evaluate(`(()=>{const field=document.querySelector('textarea[id^="didit-review-reason-"]');const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;setter.call(field,'Didit declined after provider review.');field.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await client.evaluate(`document.querySelector('[aria-label="Decline Didit review"]').click()`);
    for (let attempt = 0; attempt < 40 && !await client.evaluate('window.reviewCalls.length'); attempt++) await wait(20);
    assert.deepEqual(await client.evaluate('window.reviewCalls.map(({bookingId,token,decision,note})=>({bookingId,token,decision,note}))'), [{bookingId:"synthetic-rental",token:"admin-fixture",decision:"decline",note:"Didit declined after provider review."}], "the explicit decision is bound to the displayed rental and includes its recorded reason");
    assert.match(await client.evaluate('document.body.textContent'), /Didit declined · rental remains unconfirmed; no bonus credit applies/);
    await navigate({ url: `http://127.0.0.1:${server.address().port}/?approval=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[aria-label=\\"Didit review\\"]")'); attempt++) await wait(100);
    await client.evaluate(`(()=>{const field=document.querySelector('textarea[id^="didit-review-reason-"]');const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;setter.call(field,'Provider approved the complete verification.');field.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await client.evaluate(`document.querySelector('[aria-label="Approve Didit review"]').click()`);
    for (let attempt = 0; attempt < 40 && !await client.evaluate('document.body.textContent.includes("Didit approved · website verification synced")'); attempt++) await wait(20);
    assert.match(await client.evaluate('document.body.textContent'), /Didit approved · website verification synced; booking confirmation may still be pending/,"approval copy separates Didit's result from subsequent rental confirmation");
    await navigate({ url: `http://127.0.0.1:${server.address().port}/?refresh=decision_uncertain` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[data-testid=didit-review-card]")'); attempt++) await wait(100);
    await client.evaluate(`(() => {
      const field = document.querySelector('textarea[id^="didit-review-reason-"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(field, 'Reviewed the provider evidence.');
      field.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    await client.evaluate(`(() => {
      const original = window.setTimeout;
      window.setTimeout = (fn, delay, ...args) => original(fn, delay === 45000 ? 120 : delay, ...args);
      window.hangNextReview = true;
      document.querySelector('[aria-label="Approve Didit review"]').click();
      window.setTimeout = original;
    })()`);
    await wait(240);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Check Didit status"]').disabled`), false, 'A stalled Didit decision leaves status recovery available');
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Approve Didit review"]').disabled`), true, 'An uncertain Didit decision cannot be submitted again before reconciliation');
    await client.evaluate(`window.finishOldReview({status:'verified',providerStatus:'Approved'})`);
    await wait(40);
    assert.doesNotMatch(await client.evaluate('document.body.textContent'), /website verification synced/, 'A late receipt cannot overwrite the timeout state');
    await client.evaluate(`document.querySelector('[aria-label="Check Didit status"]').click()`);
    for (let attempt = 0; attempt < 40 && !await client.evaluate('document.body.textContent.includes("Decision still uncertain")'); attempt++) await wait(20);
    assert.match(await client.evaluate('document.body.textContent'), /Decision still uncertain/);
    assert.equal(await client.evaluate('window.refreshCalls.length'), 1);
    assert.equal(await client.evaluate('window.reviewCalls.length'), 1, 'Reconciliation reads the live Didit state without re-sending the decision');
    await navigate({ url: `http://127.0.0.1:${server.address().port}/?mismatch=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[aria-label=\\"Didit review\\"]")'); attempt++) await wait(100);
    await client.evaluate(`(()=>{const field=document.querySelector('textarea[id^="didit-review-reason-"]');const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;setter.call(field,'Reviewed the provider decision.');field.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await client.evaluate(`document.querySelector('[aria-label="Decline Didit review"]').click()`);
    for (let attempt = 0; attempt < 40 && !await client.evaluate('document.body.textContent.includes("Didit did not confirm this decision")'); attempt++) await wait(20);
    assert.match(await client.evaluate('document.body.textContent'), /Didit did not confirm this decision/);
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=didit-review-card]")'), true, "a mismatched provider receipt does not claim success or dismiss the pending review");
    await navigate({ url: `http://127.0.0.1:${server.address().port}/?stale-review=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[data-testid=didit-review-card]")'); attempt++) await wait(100);
    await client.evaluate(`(()=>{const field=document.querySelector('textarea[id^="didit-review-reason-"]');const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;setter.call(field,'Reviewed the provider decision.');field.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await client.evaluate(`document.querySelector('[aria-label="Approve Didit review"]').click()`);
    for (let attempt = 0; attempt < 40 && !await client.evaluate('document.body.textContent.includes("This Didit case changed.")'); attempt++) await wait(20);
    assert.match(await client.evaluate('document.body.textContent'), /This Didit case changed\. Refresh the rental and reopen the review\./);
    assert.doesNotMatch(await client.evaluate('document.body.textContent'), /CONVEX Server Error/);
    await navigate({ url: `http://127.0.0.1:${server.address().port}/?closed=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[aria-label=\\"Didit review\\"]")'); attempt++) await wait(100);
    assert.match(await client.evaluate('document.body.textContent'), /Window closed · use the one-rental override above to decide/);
    assert.equal(await client.evaluate(`!![...document.querySelectorAll('button')].find(button=>button.textContent.includes('Allow verification for this rental'))`),true,"a pending rental with a closed window shows its available one-rental override");
    assert.equal(await client.evaluate(`document.querySelector('button[data-testid="allow-late-verification"]').disabled`),true,"late verification cannot be reopened without a recorded reason");
    assert.deepEqual(await client.evaluate(`["Approve Didit review","Request Didit resubmission","Decline Didit review"].map(label=>document.querySelector('button[aria-label="'+label+'"]')?.disabled)`), [true,true,true], "a closed rental cannot submit a decision before its one-rental override");
    await client.evaluate(`(()=>{const field=document.querySelector('[data-testid="late-verification-reason"]');const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;setter.call(field,'Renter contacted us and has a live provider case.');field.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await client.evaluate(`document.querySelector('button[data-testid="allow-late-verification"]').click()`);
    for (let attempt = 0; attempt < 40 && !await client.evaluate('document.body.textContent.includes("Allowed for this rental only")'); attempt++) await wait(20);
    assert.deepEqual(await client.evaluate('window.mutationCalls'),[{token:"admin-fixture",bookingId:"synthetic-rental",reason:"Renter contacted us and has a live provider case."}],"the admin action records a reason against only the displayed rental ID");
    assert.match(await client.evaluate('document.body.textContent'),/Allowed for this rental only · Didit sync queued/);
    await client.evaluate(`window.failOverride=true;document.querySelector('[data-testid="allow-late-verification"]').click()`);await wait(80);
    assert.match(await client.evaluate('document.body.textContent'),/couldn’t confirm whether verification was allowed.*check this rental’s current status/i,'A lost response is not reported as an unsuccessful override');
    await client.evaluate(`(() => {
      window.failOverride=false;
      window.holdOverride=true;
      const schedule=window.savedOverrideTimer=window.setTimeout;
      window.setTimeout=(fn, delay, ...args)=>schedule(fn, delay===45000?100:delay, ...args);
      const button=document.querySelector('[data-testid="allow-late-verification"]');
      button.click();
      button.click();
    })()`);
    for (let attempt=0;attempt<80&&!await client.evaluate(`window.finishOldOverride && !document.querySelector('[data-testid="allow-late-verification"]').disabled`);attempt++) await wait(30);
    assert.equal(await client.evaluate('window.mutationCalls.length'),3,'Rapid clicks submit one override');
    assert.match(await client.evaluate('document.body.textContent'),/couldn’t confirm whether verification was allowed/i);
    await client.evaluate(`window.setTimeout=window.savedOverrideTimer;window.holdOverride=false;window.finishOldOverride({allowed:true});document.querySelector('[data-testid="allow-late-verification"]').click()`);
    for (let attempt=0;attempt<40&&!await client.evaluate('document.body.textContent.includes("Allowed for this rental only")');attempt++) await wait(20);
    const replayCalls=await client.evaluate('window.mutationCalls');
    assert.equal(replayCalls.length,4);
    assert.deepEqual(replayCalls[3],replayCalls[2],'Retry uses the same rental and reason');
    assert.equal(await client.evaluate('window.reviewCalls.length'),0,"reopening verification does not itself approve or decline a Didit case");
    const closedWindowScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-verification-review-closed-320.png", Buffer.from(closedWindowScreenshot.data, "base64"));
    for (const closure of ["cancelling", "returning"]) {
      await navigate({url:`http://127.0.0.1:${server.address().port}/?${closure}=1`});
      assert.equal(await client.evaluate('!!document.querySelector("[data-testid=didit-review-card]")'),false,"The active review card closes while a rental closure is pending");
      assert.equal(await client.evaluate('window.reviewCalls.length'),0);
    }
    await navigate({ url: `http://127.0.0.1:${server.address().port}/?closed-active=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[aria-label=\\"Didit review\\"]")'); attempt++) await wait(100);
    assert.match(await client.evaluate('document.body.textContent'), /Window closed · decisions are unavailable for this rental/);
    assert.equal(await client.evaluate(`!![...document.querySelectorAll('button')].find(button=>button.textContent.includes('Allow verification for this rental'))`),false,"a closed active rental does not promise an override button that is unavailable");
    assert.deepEqual(await client.evaluate(`['Approve Didit review','Request Didit resubmission','Decline Didit review'].map(label=>document.querySelector('button[aria-label="'+label+'"]')?.disabled)`),[true,true,true],"closed active rentals keep all Didit decision actions disabled");
    await navigate({ url: `http://127.0.0.1:${server.address().port}/?closed=1&override=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[data-testid=late-verification-override-active]")'); attempt++) await wait(100);
    assert.match(await client.evaluate('document.querySelector("[data-testid=late-verification-override-active]")?.textContent'),/Didit must still pass/);
    assert.match(await client.evaluate('document.querySelector("[data-testid=late-verification-override-active]")?.textContent'),/does not approve the booking/);
    await navigate({ url: `http://127.0.0.1:${server.address().port}/?closed=1` });
    await client.evaluate(`(()=>{const field=document.querySelector('[data-testid="late-verification-reason"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'Reason for the first rental');field.dispatchEvent(new Event('input',{bubbles:true}))})()`);await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="allow-late-verification"]').disabled`),false);
    await client.evaluate(`window.setFixtureBookingId('second-synthetic-rental')`);await wait(80);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="late-verification-reason"]').value`),'','A new rental cannot inherit the previous late override reason');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="allow-late-verification"]').disabled`),true,'The new rental needs its own reason before an override');
    assert.equal(await client.evaluate('window.mutationCalls.length'),0,'Changing rentals never submits an override');
    await navigate({ url: `http://127.0.0.1:${server.address().port}/?closed=1&unpaid=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[aria-label=\\"Rental verification progress\\"]")'); attempt++) await wait(100);
    assert.equal(await client.evaluate(`!!document.querySelector('button[data-testid="allow-late-verification"]')`),false,"an unpaid pending rental never shows the admin override");
    assert.equal(await client.evaluate('window.mutationCalls.length'),0,"unpaid rental state cannot trigger an override mutation");
    await navigate({ url: `http://127.0.0.1:${server.address().port}/?missing-session=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[aria-label=\\"Didit review\\"]")'); attempt++) await wait(100);
    assert.match(await client.evaluate('document.body.textContent'), /Didit case ID missing/);
    assert.deepEqual(await client.evaluate(`['Approve Didit review','Request Didit resubmission','Decline Didit review'].map(label=>document.querySelector('button[aria-label="'+label+'"]')?.disabled)`),[true,true,true],"a review without its Didit session keeps all provider decisions disabled");
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Open Didit verification"]')?.disabled`),true,"a review without its Didit session cannot open an unrelated provider case");
    await client.evaluate(`document.querySelector('[aria-label="Decline Didit review"]').click()`);
    assert.equal(await client.evaluate('window.reviewCalls.length'),0,"a missing provider session cannot submit a decision");
    await navigate({ url: `http://127.0.0.1:${server.address().port}/?renter=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[aria-label=\\"Rental verification progress\\"]")'); attempt++) await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-verification-direct-link"]')?.getAttribute('href')`), '/account/verification/synthetic-rental', 'The renter action opens this rental’s verification');
    assert.equal(await client.evaluate(`document.documentElement.scrollWidth <= innerWidth`), true, 'Renter verification fits on mobile');
    const renterScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-verification-renter-320.png", Buffer.from(renterScreenshot.data, "base64"));
    await navigate({ url: `http://127.0.0.1:${server.address().port}/?renter=1&dates-expired=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[aria-label=\\"Rental verification progress\\"]")'); attempt++) await wait(100);
    await client.evaluate(`document.querySelector('[data-testid="renter-verification-summary"]').open=true`);
    const expiredText = await client.evaluate('document.body.textContent');
    assert.match(expiredText, /pickup time has passed.*confirm any price change before you pay more/s, 'Renter gets a clear next step without a false price promise');
    assert.doesNotMatch(expiredText, /You don.t need to pay again/);
    assert.equal(await client.evaluate('document.documentElement.scrollWidth <= innerWidth'), true, 'Expired pickup explanation fits on mobile');
    fs.writeFileSync('/tmp/dbc-verification-expired-pickup-320.png', Buffer.from((await client.cmd('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    await navigate({ url: `http://127.0.0.1:${server.address().port}/?closed=1&renter=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[aria-label=\\"Rental verification progress\\"]")'); attempt++) await wait(100);
    const closedRenterLink=await client.evaluate(`(() => {const link=document.querySelector('[data-testid="renter-verification-direct-link"]');return link ? {href:link.getAttribute('href'),label:link.getAttribute('aria-label'),copy:link.textContent.trim()} : null})()`);
    assert.deepEqual(closedRenterLink,{href:'/account/verification/synthetic-rental',label:'View verification status',copy:'Status ↗'},'The closed upload window still gives the renter a path to recover a timely review decision');
    assert.equal(await client.evaluate('!!document.querySelector("[aria-label=\\"Didit review\\"]")'),false,"renters do not see the manual-review decision panel");
    assert.equal(await client.evaluate(`[...document.querySelectorAll("button")].some(button => /^Approve|^Decline|^Request Didit resubmission/.test(button.getAttribute('aria-label')||''))`),false,"renters do not receive Didit decision controls");
    assert.equal(await client.evaluate(`!!document.querySelector('button[data-testid="allow-late-verification"]')`),false,"renters cannot access the late-verification override");
    assert.equal(await client.evaluate('window.mutationCalls.length'),0,"renter view cannot invoke the admin override");
    await navigate({ url: `http://127.0.0.1:${server.address().port}/?closed=1&renter=1&needs-input&uncertain-retry` });
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-verification-direct-link"]')?.getAttribute('href')`),'/account/verification/synthetic-rental','A renter can reach the exact pending retry after cutoff without opening an upload');
    await navigate({ url: `http://127.0.0.1:${server.address().port}/?needs-input&uncertain-retry&refresh=decision_uncertain` });
    assert.match(await client.evaluate('document.body.textContent'),/Didit hasn’t confirmed the renter’s retry/);
    assert.doesNotMatch(await client.evaluate('document.body.textContent'),/private-marker|Ask renter to restart/);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Check Didit verification').click()`);
    await wait(100);
    assert.match(await client.evaluate('document.body.textContent'),/retry is still unconfirmed. Keep using this Didit case/);
    assert.deepEqual(await client.evaluate('window.refreshCalls'),[{bookingId:'synthetic-rental',accountToken:'admin-fixture',admin:true}]);
    await navigate({ url: `http://127.0.0.1:${server.address().port}/?closed=1&renter=1` });
    const closedReviewScreenshot=await client.cmd("Page.captureScreenshot",{format:"png"});
    fs.writeFileSync("/tmp/dbc-renter-closed-review-status-320.png",Buffer.from(closedReviewScreenshot.data,"base64"));
    for (const reason of ["missing-session","known-late","unpaid"]) {
      await navigate({ url: `http://127.0.0.1:${server.address().port}/?closed=1&renter=1&${reason}` });
      assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="renter-verification-direct-link"]')`),false,`No redundant status action after the cutoff when ${reason}`);
    }
    await navigate({ url: `http://127.0.0.1:${server.address().port}/?approved=1&renter=1` });
    for (const width of [320,390]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: true });await wait(250);
      const layout=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="renter-verification-summary"]'),link=document.querySelector('[data-testid="renter-verification-direct-link"]'),bounds=card.getBoundingClientRect(),button=link.getBoundingClientRect();return{label:link.getAttribute('aria-label'),width:document.documentElement.scrollWidth,buttonHeight:button.height,buttonLeft:button.left,buttonRight:button.right,cardLeft:bounds.left,cardRight:bounds.right}})()`);
      assert(layout.label==='Open rental verification'&&layout.width<=width&&layout.buttonHeight>=44&&layout.buttonLeft>=layout.cardLeft&&layout.buttonRight<=layout.cardRight,`Approved renter sees a contained progress action at ${width}px: ${JSON.stringify(layout)}`);
      fs.writeFileSync(`/tmp/dbc-renter-approved-verification-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    }
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 900, deviceScaleFactor: 1, mobile: true });
    await navigate({ url: `http://127.0.0.1:${server.address().port}/?closed=1&guest=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[aria-label=\\"Rental verification progress\\"]")'); attempt++) await wait(100);
    assert.equal(await client.evaluate(`!!document.querySelector('button[data-testid="allow-late-verification"]')`),false,"guest view cannot access the late-verification override");
    await navigate({ url: `http://127.0.0.1:${server.address().port}/?approved=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[aria-label=\\"Rental verification progress\\"]")'); attempt++) await wait(100);
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=didit-review-card]")'),false,"an approved verification shows progress without the manual-review panel");
    assert.equal(await client.evaluate('!!document.querySelector("[aria-label=\\"Check Didit status\\"]")'),false,"an approved case does not show a review refresh control");
    assert.equal(await client.evaluate('document.querySelector("[aria-label=\\"Rental verification progress\\"]")?.textContent.includes("Verification approved")'),true,"the normal state shows approval only when the 90-day pass and provider checks are complete");
    const approvedScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-verification-approved-320.png", Buffer.from(approvedScreenshot.data, "base64"));
    await navigate({ url: `http://127.0.0.1:${server.address().port}/?case-switch=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[aria-label=\\"Didit review\\"]")'); attempt++) await wait(100);
    await client.evaluate(`document.querySelector('[aria-label="Open Didit verification"]').click()`); await wait(80);
    assert.match(await client.evaluate('document.body.textContent'), /The address differs from proof of address/);
    await client.evaluate(`(()=>{const field=document.querySelector('textarea[id^="didit-review-reason-"]');const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;setter.call(field,'Reason for the first renter.');field.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await client.evaluate(`window.setFixtureBookingId('second-synthetic-rental')`); await wait(80);
    assert.match(await client.evaluate('document.body.textContent'), /synthetic-session-456/);
    assert.doesNotMatch(await client.evaluate('document.body.textContent'), /The address differs from proof of address|Didit found a mismatch|Reason for the first renter/,'provider findings and typed decisions never carry over to another renter');
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Copy Didit session ID"]').textContent`),"Copy ID","copy feedback resets when the selected case changes");
    await client.evaluate(`document.querySelector('[aria-label="Open Didit verification"]').click()`); await wait(80);
    assert.deepEqual(await client.evaluate('window.linkCalls.map(call=>call.bookingId)'),["synthetic-rental","second-synthetic-rental"],"provider lookups remain bound to the currently selected rental");
    assert.match(await client.evaluate('document.body.textContent'), /A different case has a new finding/);
    assert.doesNotMatch(await client.evaluate('document.body.textContent'), /The address differs from proof of address|Didit found a mismatch/);
    await navigate({ url: `http://127.0.0.1:${server.address().port}/?case-switch-update=1` });
    await client.evaluate(`window.hangNextLink=true;document.querySelector('[aria-label="Open Didit verification"]').click()`);
    for(let attempt=0;attempt<30&&!await client.evaluate('typeof window.finishOldLink==="function"');attempt++)await wait(30);
    assert.deepEqual(await client.evaluate('window.linkCalls.at(-1)?.expectedReviewEvent'),{id:'fixture-review-event',at:42});
    await client.evaluate('window.advanceReviewEvent()');await wait(80);
    assert.equal(await client.evaluate('window.popupClosed'),true,"A newer review event closes the pending case window");
    await client.evaluate(`window.finishOldLink({url:'https://verify.didit.me/session/synthetic-session-123',issues:[]})`);await wait(80);
    assert.deepEqual(await client.evaluate('window.openedUrls'),[],"A late older-case result cannot open Didit after the review changes");
    console.log("PASS verification review, approved no-review state, closed-window actions, provider link, and renter visibility at 320px; synthetic data only.");
  } finally { if (client) client.close(); if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await done; } server.close(); await wait(200); await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
